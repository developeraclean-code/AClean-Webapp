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
  IF NOT FOUND OR sug.status IS DISTINCT FROM 'PENDING' OR coalesce(sug.validation_status,'PENDING')<>'PENDING' OR sug.image_url IS DISTINCT FROM proof_url THEN RAISE EXCEPTION 'Bukti sudah diproses atau berubah'; END IF;
  IF sug.amount IS DISTINCT FROM p_amount OR nullif(trim(coalesce(sug.image_url,'')),'') IS NULL THEN RAISE EXCEPTION 'Nominal atau gambar bukti tidak cocok'; END IF;
  IF nullif(sug.image_url,'') IS NOT NULL AND (
    EXISTS(SELECT 1 FROM public.invoices i WHERE i.payment_proof_url=sug.image_url
      AND (i.status IN ('PAID','PARTIAL_PAID') OR coalesce(i.paid_amount,0)>0 OR EXISTS(SELECT 1 FROM public.invoice_payments ip WHERE ip.invoice_id=i.id)))
    OR EXISTS(SELECT 1 FROM public.payment_suggestions WHERE id<>sug.id AND image_url=sug.image_url AND status='CONFIRMED' AND validation_status='LINKED')
  ) THEN RAISE EXCEPTION 'Bukti ini sudah digunakan. Periksa riwayat pembayaran'; END IF;
  SELECT sum((value->>'amount')::numeric),count(DISTINCT value->>'invoice_id') INTO total_value,count_value FROM jsonb_array_elements(p_allocations);
  IF total_value IS DISTINCT FROM p_amount OR count_value<>jsonb_array_length(p_allocations) THEN RAISE EXCEPTION 'Alokasi harus unik dan sama dengan nominal transfer'; END IF;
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

NOTIFY pgrst,'reload schema';
COMMIT;
