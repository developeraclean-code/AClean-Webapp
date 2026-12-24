BEGIN;

CREATE OR REPLACE FUNCTION public.apply_wa_payment_reviewed(p_id uuid,p_suggestion_id uuid,p_allocations jsonb,p_amount numeric,p_method text,p_note text, p_review_reason text, p_expected_sender text, p_expected_customer text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog AS $$
DECLARE sug public.payment_suggestions%ROWTYPE; receipt public.wa_payment_receipts%ROWTYPE; inv public.invoices%ROWTYPE;
  payload_value jsonb; part jsonb; result_value jsonb:='[]'; actor text; total_value numeric; count_value integer; proof_url text;
BEGIN
  IF coalesce(public.get_my_role(),'') NOT IN ('Owner','Admin') THEN RAISE EXCEPTION 'Akses pembayaran ditolak' USING ERRCODE='42501'; END IF;
  IF p_id IS NULL OR p_suggestion_id IS NULL OR p_amount IS NULL OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<=0 OR p_method IS NULL OR p_method NOT IN ('transfer','cash','qris','card','other')
    OR length(trim(coalesce(p_review_reason,''))) < 10 OR jsonb_typeof(p_allocations) IS DISTINCT FROM 'array' OR jsonb_array_length(p_allocations) <> 1 THEN RAISE EXCEPTION 'Data pembayaran tidak valid'; END IF;
  payload_value:=jsonb_build_object('suggestion',p_suggestion_id,'allocations',p_allocations,'amount',p_amount,'method',p_method,'note',coalesce(p_note,''),'review_reason',trim(p_review_reason),'expected_sender',p_expected_sender,'expected_customer',p_expected_customer);
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,1));
  SELECT * INTO receipt FROM public.wa_payment_receipts WHERE id=p_id;
  IF FOUND THEN
    IF receipt.payload IS DISTINCT FROM payload_value THEN RAISE EXCEPTION 'ID pembayaran dipakai untuk data berbeda'; END IF;
    RETURN receipt.result;
  END IF;
  SELECT image_url INTO proof_url FROM public.payment_suggestions WHERE id=p_suggestion_id;
  IF nullif(proof_url,'') IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(proof_url,2)); END IF;
  -- Same invoice -> suggestion lock order as the merge and single-proof RPCs.
  PERFORM 1 FROM public.invoices WHERE id IN (SELECT value->>'invoice_id' FROM jsonb_array_elements(p_allocations)) ORDER BY id FOR UPDATE;
  SELECT * INTO sug FROM public.payment_suggestions WHERE id=p_suggestion_id FOR UPDATE;
  IF NOT FOUND OR coalesce(sug.status,'') NOT IN ('PENDING','DISMISSED') OR coalesce(sug.validation_status,'PENDING')<>'PENDING' OR sug.image_url IS DISTINCT FROM proof_url THEN RAISE EXCEPTION 'Bukti sudah diproses atau berubah'; END IF;
  IF sug.amount IS DISTINCT FROM p_amount OR nullif(trim(coalesce(sug.image_url,'')),'') IS NULL THEN RAISE EXCEPTION 'Nominal atau gambar bukti tidak cocok'; END IF;
  IF nullif(sug.image_url,'') IS NOT NULL AND (
    EXISTS(SELECT 1 FROM public.invoices i WHERE i.payment_proof_url=sug.image_url
      AND (i.status IN ('PAID','PARTIAL_PAID') OR coalesce(i.paid_amount,0)>0 OR EXISTS(SELECT 1 FROM public.invoice_payments ip WHERE ip.invoice_id=i.id)))
    OR EXISTS(SELECT 1 FROM public.payment_suggestions WHERE id<>sug.id AND image_url=sug.image_url AND status='CONFIRMED' AND validation_status='LINKED')
  ) THEN RAISE EXCEPTION 'Bukti ini sudah digunakan. Periksa riwayat pembayaran'; END IF;
  SELECT sum((value->>'amount')::numeric),count(DISTINCT value->>'invoice_id') INTO total_value,count_value FROM jsonb_array_elements(p_allocations);
  IF total_value IS DISTINCT FROM p_amount OR count_value<>jsonb_array_length(p_allocations) THEN RAISE EXCEPTION 'Alokasi harus unik dan sama dengan nominal transfer'; END IF;
  IF sug.status='DISMISSED' AND sug.invoice_id IS NULL THEN RAISE EXCEPTION 'Bukti yang diabaikan harus tertaut ke invoice'; END IF;
  IF sug.invoice_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations) a WHERE a->>'invoice_id'=public.payment_review_invoice_target(sug.invoice_id)) THEN RAISE EXCEPTION 'Bukti tertaut ke invoice lain'; END IF;
  SELECT name INTO actor FROM public.user_profiles WHERE id=auth.uid(); actor:=coalesce(actor,'Admin');
  INSERT INTO public.wa_payment_receipts(id,suggestion_id,payload,actor) VALUES(p_id,p_suggestion_id,payload_value,actor);
  FOR part IN SELECT value FROM jsonb_array_elements(p_allocations) ORDER BY value->>'invoice_id' LOOP
    SELECT * INTO inv FROM public.invoices WHERE id=part->>'invoice_id';
    IF NOT FOUND OR coalesce(inv.status,'') NOT IN ('UNPAID','OVERDUE','PARTIAL_PAID') THEN RAISE EXCEPTION 'Invoice tidak tersedia untuk pembayaran'; END IF;
    IF inv.phone IS DISTINCT FROM p_expected_customer OR sug.phone IS DISTINCT FROM p_expected_sender OR nullif(trim(coalesce(inv.phone,'')),'') IS NULL OR nullif(trim(coalesce(sug.phone,'')),'') IS NULL THEN RAISE EXCEPTION 'Nomor pengirim atau pelanggan tidak tersedia'; END IF;
    IF coalesce(inv.withheld_amount,0) <> 0 THEN RAISE EXCEPTION 'Invoice memiliki potongan'; END IF;
    IF (part->>'amount') IS NULL OR (part->>'amount')::numeric<=0 THEN RAISE EXCEPTION 'Alokasi harus positif'; END IF;
    PERFORM public.record_invoice_partial_payment_atomic(gen_random_uuid(),inv.id,(part->>'amount')::numeric,p_method,
      'Bukti WA '||sug.id::text||' · '||coalesce(p_note,'')||' · Pengirim: '||sug.phone||' · Customer: '||inv.phone||' · Alasan: '||trim(p_review_reason),(now() AT TIME ZONE 'Asia/Jakarta')::date,actor);
    UPDATE public.invoices SET payment_proof_url=coalesce(nullif(sug.image_url,''),payment_proof_url),paid_method=p_method WHERE id=inv.id RETURNING * INTO inv;
    IF inv.status='PAID' THEN UPDATE public.orders SET status='PAID' WHERE (id=inv.job_id OR invoice_id=inv.id) AND status NOT IN ('CANCELLED'); END IF;
    result_value:=result_value||jsonb_build_array(to_jsonb(inv));
  END LOOP;
  UPDATE public.payment_suggestions SET status='CONFIRMED',validation_status='LINKED',
    invoice_id=CASE WHEN count_value=1 THEN p_allocations->0->>'invoice_id' ELSE NULL END,
    order_id=CASE WHEN count_value=1 THEN inv.job_id ELSE NULL END,
    matched_at=now(),match_source='manual_allocation',resolved_at=now(),resolved_by=actor WHERE id=sug.id;
  UPDATE public.wa_payment_receipts SET result=result_value WHERE id=p_id;
  RETURN result_value;
END $$;
REVOKE ALL ON FUNCTION public.apply_wa_payment_reviewed(uuid,uuid,jsonb,numeric,text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.apply_wa_payment_reviewed(uuid,uuid,jsonb,numeric,text,text,text,text,text) TO authenticated;

-- Preserve a previous WA proof only where its linked suggestion and allocation
-- receipt establish the association, and recorded ledger covers the prior cash.
DO $patch$
DECLARE name text; definition text; old_guard text; new_guard text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'public.confirm_invoice_wa_withholding_atomic(uuid,text,uuid,text,jsonb,date,text,boolean)',
    'public.confirm_invoice_wa_combined_transfer_atomic(uuid,text,uuid,text,jsonb,date,text,boolean)'
  ] LOOP
    definition:=pg_get_functiondef(name::regprocedure);
    old_guard:=CASE WHEN name LIKE '%withholding%' THEN
      'AND inv.payment_proof_url IS DISTINCT FROM proof.image_url THEN RAISE EXCEPTION ''Invoice sudah memiliki bukti berbeda; periksa pembayaran terdahulu''; END IF;'
    ELSE
      'AND inv.payment_proof_url IS DISTINCT FROM proof.image_url THEN RAISE EXCEPTION ''Invoice sudah memiliki bukti berbeda''; END IF;'
    END;
    new_guard:='AND inv.payment_proof_url IS DISTINCT FROM proof.image_url AND NOT (inv.status=''PARTIAL_PAID'' AND EXISTS (SELECT 1 FROM public.payment_suggestions previous JOIN public.wa_payment_receipts r ON r.suggestion_id=previous.id WHERE previous.invoice_id=inv.id AND previous.status=''CONFIRMED'' AND previous.validation_status=''LINKED'' AND previous.image_url=inv.payment_proof_url AND r.result IS NOT NULL) AND (SELECT coalesce(sum(ip.amount+coalesce(ip.withheld_amount,0)),0) FROM public.invoice_payments ip WHERE ip.invoice_id=inv.id)=coalesce(inv.paid_amount,0)) THEN RAISE EXCEPTION ''Bukti sebelumnya belum terverifikasi dalam riwayat pembayaran''; END IF;';
    IF position(new_guard in definition)>0 AND position(old_guard in definition)=0 THEN CONTINUE; END IF;
    IF length(definition)-length(replace(definition,old_guard,''))<>length(old_guard) THEN
      RAISE EXCEPTION 'Definisi fungsi % berbeda; periksa sebelum migrasi',name;
    END IF;
    EXECUTE replace(definition,old_guard,new_guard);
  END LOOP;
END $patch$;
-- Explicit receipt for a manual final proof, retained even if the invoice later changes.
CREATE TABLE IF NOT EXISTS public.invoice_manual_proof_receipts (
  id uuid PRIMARY KEY,
  invoice_id text NOT NULL REFERENCES public.invoices(id),
  proof_url text NOT NULL UNIQUE,
  previous_proof_url text NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  actor text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.invoice_manual_proof_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_manual_proof_receipts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.invoice_manual_proof_receipts TO authenticated;
DROP POLICY IF EXISTS invoice_manual_proof_receipts_read ON public.invoice_manual_proof_receipts;
CREATE POLICY invoice_manual_proof_receipts_read ON public.invoice_manual_proof_receipts FOR SELECT TO authenticated
  USING (public.get_my_role() IN ('Owner','Admin'));

-- The same proof must not later be consumed by another WA payment flow.
CREATE OR REPLACE FUNCTION public.guard_manual_proof_reuse_268()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog AS $$
BEGIN
  IF NEW.status='CONFIRMED' AND NEW.validation_status='LINKED' AND nullif(NEW.image_url,'') IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.invoice_manual_proof_receipts r WHERE r.proof_url=NEW.image_url) THEN
    RAISE EXCEPTION 'Bukti manual sudah digunakan untuk pembayaran';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_manual_proof_reuse_268() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS trg_guard_manual_proof_reuse_268 ON public.payment_suggestions;
CREATE TRIGGER trg_guard_manual_proof_reuse_268 BEFORE INSERT OR UPDATE OF status,validation_status,image_url
  ON public.payment_suggestions FOR EACH ROW EXECUTE FUNCTION public.guard_manual_proof_reuse_268();

CREATE OR REPLACE FUNCTION public.confirm_invoice_manual_followup_atomic(
  p_id uuid, p_invoice_id text, p_proof_url text, p_previous_proof_url text, p_expected_amount numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog AS $$
DECLARE inv public.invoices%ROWTYPE; receipt public.invoice_manual_proof_receipts%ROWTYPE;
  actor text; outcome jsonb; payment_value jsonb; remaining numeric;
BEGIN
  IF coalesce(public.get_my_role(),'') NOT IN ('Owner','Admin') THEN RAISE EXCEPTION 'Akses pembayaran ditolak' USING ERRCODE='42501'; END IF;
  IF p_id IS NULL OR nullif(trim(p_invoice_id),'') IS NULL OR nullif(trim(p_proof_url),'') IS NULL
    OR p_proof_url !~ '^(https://|/api/foto)' OR p_previous_proof_url IS NULL
    OR p_expected_amount IS NULL OR p_expected_amount::text IN ('NaN','Infinity','-Infinity') OR p_expected_amount<=0
    THEN RAISE EXCEPTION 'Data bukti atau pembayaran tidak valid'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,1));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_proof_url,2));
  SELECT * INTO receipt FROM public.invoice_manual_proof_receipts WHERE id=p_id;
  IF FOUND THEN
    IF receipt.invoice_id IS DISTINCT FROM p_invoice_id OR receipt.proof_url IS DISTINCT FROM p_proof_url
      OR receipt.previous_proof_url IS DISTINCT FROM p_previous_proof_url OR receipt.amount IS DISTINCT FROM p_expected_amount
      THEN RAISE EXCEPTION 'ID pembayaran dipakai untuk data berbeda'; END IF;
    RETURN receipt.result;
  END IF;
  SELECT * INTO inv FROM public.invoices WHERE id=p_invoice_id FOR UPDATE;
  IF NOT FOUND OR inv.status IS DISTINCT FROM 'PARTIAL_PAID' OR inv.payment_proof_url IS DISTINCT FROM p_previous_proof_url
    THEN RAISE EXCEPTION 'Status atau bukti sebelumnya berubah'; END IF;
  remaining:=coalesce(inv.total,0)-coalesce(inv.paid_amount,0);
  IF remaining IS DISTINCT FROM p_expected_amount OR remaining<=0 OR coalesce(inv.withheld_amount,0)<>0
    THEN RAISE EXCEPTION 'Saldo invoice berubah'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payment_suggestions s JOIN public.wa_payment_receipts r ON r.suggestion_id=s.id
    WHERE s.invoice_id=inv.id AND s.status='CONFIRMED' AND s.validation_status='LINKED'
      AND s.image_url=p_previous_proof_url AND r.result IS NOT NULL)
    OR (SELECT coalesce(sum(ip.amount+coalesce(ip.withheld_amount,0)),0) FROM public.invoice_payments ip WHERE ip.invoice_id=inv.id) IS DISTINCT FROM coalesce(inv.paid_amount,0)
    THEN RAISE EXCEPTION 'Bukti atau riwayat pembayaran sebelumnya belum terverifikasi'; END IF;
  IF EXISTS (SELECT 1 FROM public.orders o WHERE (o.id=inv.job_id OR o.invoice_id=inv.id) AND o.status='CANCELLED') THEN RAISE EXCEPTION 'Job terkait dibatalkan'; END IF;
  IF p_proof_url=p_previous_proof_url OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.payment_proof_url=p_proof_url AND (i.status IN ('PAID','PARTIAL_PAID') OR coalesce(i.paid_amount,0)>0))
    OR EXISTS (SELECT 1 FROM public.payment_suggestions s WHERE s.image_url=p_proof_url AND s.status='CONFIRMED' AND s.validation_status='LINKED')
    OR EXISTS (SELECT 1 FROM public.invoice_manual_proof_receipts WHERE proof_url=p_proof_url)
    THEN RAISE EXCEPTION 'Bukti ini sudah digunakan'; END IF;
  SELECT name INTO actor FROM public.user_profiles WHERE id=auth.uid(); actor:=coalesce(actor,public.get_my_role());
  payment_value:=public.record_invoice_partial_payment_atomic(p_id,inv.id,remaining,'transfer','Pelunasan dengan bukti manual diperiksa', (now() AT TIME ZONE 'Asia/Jakarta')::date,actor);
  UPDATE public.invoices SET payment_proof_url=p_proof_url, paid_method='transfer',pdf_url=NULL,pdf_generated_at=NULL WHERE id=inv.id RETURNING * INTO inv;
  UPDATE public.orders SET status='PAID' WHERE (id=inv.job_id OR invoice_id=inv.id) AND status NOT IN ('CANCELLED');
  outcome:=jsonb_build_object('invoice',to_jsonb(inv),'payment',payment_value->'payment','proof_url',p_proof_url);
  INSERT INTO public.invoice_manual_proof_receipts(id,invoice_id,proof_url,previous_proof_url,amount,actor,result)
    VALUES(p_id,inv.id,p_proof_url,p_previous_proof_url,remaining,actor,outcome);
  RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.confirm_invoice_manual_followup_atomic(uuid,text,text,text,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_invoice_manual_followup_atomic(uuid,text,text,text,numeric) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
