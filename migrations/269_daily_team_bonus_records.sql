-- Daily team bonuses are stored in the existing bonus ledger. No historic rows
-- are converted. A date-scoped lock serializes the old per-job freon path with
-- the new group path, including simultaneous requests from different browsers.
BEGIN;
ALTER TABLE public.order_bonuses ADD COLUMN IF NOT EXISTS daily_team_key text;
ALTER TABLE public.order_bonuses ADD COLUMN IF NOT EXISTS daily_team_jobs text[];
ALTER TABLE public.order_bonuses ADD COLUMN IF NOT EXISTS daily_team_snapshot jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS uq_daily_team_bonus_active
  ON public.order_bonuses(order_date,daily_team_key)
  WHERE bonus_type='daily_team' AND (status <> 'VOID' OR paid_at IS NOT NULL);

CREATE OR REPLACE FUNCTION public.daily_team_members_key(p_members text[])
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT array_to_json(coalesce(array_agg(DISTINCT lower(btrim(member)) ORDER BY lower(btrim(member))), '{}'::text[]))::text
 FROM unnest(coalesce(p_members,'{}'::text[])) member WHERE nullif(btrim(member),'') IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.guard_daily_team_bonus_overlap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog AS $$
DECLARE d date; j text;
BEGIN
  IF TG_OP='UPDATE' AND (OLD.bonus_type='daily_team' OR NEW.bonus_type='daily_team') THEN
    IF (OLD.status='VOID' AND NEW.status<>'VOID')
       OR (OLD.status='PAID' AND NEW.status NOT IN ('PAID','VOID'))
       OR (OLD.paid_at IS NOT NULL AND NEW.paid_at IS DISTINCT FROM OLD.paid_at)
       OR (OLD.status<>'PAID' AND NEW.status<>'PAID' AND NEW.paid_at IS DISTINCT FROM OLD.paid_at)
       OR (NEW.status='ELIGIBLE' AND OLD.status<>'ELIGIBLE' AND NEW.order_date > current_date-30)
       OR (NEW.status='PAID' AND OLD.status='PENDING' AND NEW.order_date > current_date-30)
       OR (NEW.status='PAID' AND NEW.paid_at IS NULL) THEN
      RAISE EXCEPTION 'Perubahan status bonus grup tidak valid';
    END IF;
    IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('PAID','VOID')
       AND auth.uid() IS NOT NULL AND coalesce(public.get_my_role(),'') NOT IN ('Owner','Finance') THEN
      RAISE EXCEPTION 'Hanya Owner/Finance dapat membayar atau membatalkan bonus' USING ERRCODE='42501';
    END IF;
    IF OLD.bonus_type IS DISTINCT FROM NEW.bonus_type OR OLD.order_date IS DISTINCT FROM NEW.order_date
      OR OLD.team_members IS DISTINCT FROM NEW.team_members OR OLD.daily_team_jobs IS DISTINCT FROM NEW.daily_team_jobs
      OR OLD.daily_team_key IS DISTINCT FROM NEW.daily_team_key OR OLD.daily_team_snapshot IS DISTINCT FROM NEW.daily_team_snapshot
      OR OLD.total_amount IS DISTINCT FROM NEW.total_amount OR OLD.order_id IS DISTINCT FROM NEW.order_id
      OR OLD.gross_revenue IS DISTINCT FROM NEW.gross_revenue OR OLD.material_cost IS DISTINCT FROM NEW.material_cost
      OR OLD.material_cost_source IS DISTINCT FROM NEW.material_cost_source OR OLD.created_by IS DISTINCT FROM NEW.created_by THEN
      RAISE EXCEPTION 'Bonus grup tersimpan tidak dapat diedit; tinjau pembatalan terlebih dahulu';
    END IF;
  END IF;
  IF NEW.bonus_type='daily_team' THEN
    IF NEW.order_id IS NOT NULL OR NEW.daily_team_jobs IS NULL OR cardinality(NEW.daily_team_jobs)=0
      OR NEW.daily_team_key IS DISTINCT FROM public.daily_team_members_key(NEW.team_members)
      OR NEW.daily_team_snapshot IS NULL OR NEW.total_amount <= 0 THEN
      RAISE EXCEPTION 'Data bonus grup tidak lengkap';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('daily-bonus:'||NEW.order_date::text,0));
    IF (NEW.status <> 'VOID' OR NEW.paid_at IS NOT NULL) AND EXISTS (SELECT 1 FROM public.order_bonuses b
      WHERE b.bonus_type='freon' AND (b.status <> 'VOID' OR b.paid_at IS NOT NULL) AND (
        b.order_id=ANY(NEW.daily_team_jobs) OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id=b.order_id AND o.date=NEW.order_date
          AND public.daily_team_members_key(coalesce(o.assigned_members,'{}'::text[]) || ARRAY[o.teknisi,o.teknisi2,o.teknisi3,o.helper,o.helper2,o.helper3])=NEW.daily_team_key))) THEN
      RAISE EXCEPTION 'Bonus freon sudah tercatat pada job grup; tinjau sebelum menyimpan';
    END IF;
    IF (NEW.status <> 'VOID' OR NEW.paid_at IS NOT NULL) AND EXISTS (SELECT 1 FROM public.order_bonuses b
      WHERE b.bonus_type='daily_team' AND (b.status <> 'VOID' OR b.paid_at IS NOT NULL) AND b.id IS DISTINCT FROM NEW.id
        AND b.daily_team_jobs && NEW.daily_team_jobs) THEN
      RAISE EXCEPTION 'Ada job yang sudah tercakup bonus grup lain';
    END IF;
  ELSIF NEW.bonus_type='freon' AND NEW.order_id IS NOT NULL AND NEW.status <> 'VOID'
    AND (TG_OP='INSERT' OR OLD.bonus_type IS DISTINCT FROM NEW.bonus_type OR OLD.order_id IS DISTINCT FROM NEW.order_id OR OLD.status='VOID') THEN
    SELECT date,public.daily_team_members_key(coalesce(assigned_members,'{}'::text[]) || ARRAY[teknisi,teknisi2,teknisi3,helper,helper2,helper3])
      INTO d,j FROM public.orders WHERE id=NEW.order_id;
    IF d IS NULL OR NEW.order_date IS DISTINCT FROM d THEN RAISE EXCEPTION 'Tanggal job bonus freon tidak sesuai'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('daily-bonus:'||d::text,0));
    IF EXISTS (SELECT 1 FROM public.order_bonuses b WHERE b.bonus_type='daily_team'
      AND (b.status <> 'VOID' OR b.paid_at IS NOT NULL) AND (NEW.order_id=ANY(b.daily_team_jobs) OR (b.order_date=d AND b.daily_team_key=j))) THEN
      RAISE EXCEPTION 'Job sudah tercakup bonus omzet grup';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_daily_team_bonus_overlap ON public.order_bonuses;
CREATE TRIGGER guard_daily_team_bonus_overlap BEFORE INSERT OR UPDATE ON public.order_bonuses
  FOR EACH ROW EXECUTE FUNCTION public.guard_daily_team_bonus_overlap();
REVOKE ALL ON FUNCTION public.guard_daily_team_bonus_overlap() FROM PUBLIC,anon,authenticated;

-- Only the validating RPC may create a daily ledger row; existing per-job
-- policies remain in force. The RPC is SECURITY DEFINER and authorizes itself.
DROP POLICY IF EXISTS daily_team_bonus_no_direct_insert ON public.order_bonuses;
CREATE POLICY daily_team_bonus_no_direct_insert ON public.order_bonuses AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (bonus_type <> 'daily_team');
DROP POLICY IF EXISTS daily_team_bonus_no_direct_delete ON public.order_bonuses;
CREATE POLICY daily_team_bonus_no_direct_delete ON public.order_bonuses AS RESTRICTIVE
  FOR DELETE TO authenticated USING (bonus_type <> 'daily_team');

CREATE OR REPLACE FUNCTION public.save_daily_team_bonus(
  p_date date, p_members text[], p_jobs jsonb, p_rules_raw text, p_expected_amount numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog AS $$
DECLARE
  r record; j jsonb; rules text; tiers jsonb; tier jsonb; team_key text; ids text[];
  revenue numeric:=0; costs numeric:=0; cost numeric; amount numeric:=0; actor text; result_row public.order_bonuses%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR coalesce(public.get_my_role(),'') NOT IN ('Owner','Admin') THEN
    RAISE EXCEPTION 'Hanya Owner/Admin dapat mencatat bonus grup' USING ERRCODE='42501';
  END IF;
  IF p_date IS NULL OR p_date < DATE '2026-11-01' OR jsonb_typeof(p_jobs) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_jobs)=0 OR cardinality(p_members)=0 OR p_expected_amount IS NULL THEN
    RAISE EXCEPTION 'Data bonus grup belum lengkap';
  END IF;
  team_key:=public.daily_team_members_key(p_members);
  IF jsonb_array_length(team_key::jsonb) <> cardinality(p_members) THEN RAISE EXCEPTION 'Anggota tim duplikat atau kosong'; END IF;
  SELECT array_agg(DISTINCT value->>'id' ORDER BY value->>'id') INTO ids FROM jsonb_array_elements(p_jobs);
  IF cardinality(ids) <> jsonb_array_length(p_jobs) OR array_position(ids,NULL) IS NOT NULL THEN RAISE EXCEPTION 'Daftar job tidak valid'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('daily-bonus:'||p_date::text,0));
  SELECT value INTO rules FROM public.app_settings WHERE key='daily_team_bonus_rules_v1';
  IF rules IS DISTINCT FROM p_rules_raw THEN RAISE EXCEPTION 'Aturan bonus berubah; muat ulang'; END IF;
  IF rules IS NULL THEN rules:='[{"effective":"2026-11-01","tiers":[{"minimum":1250000,"amount":50000},{"minimum":1750000,"amount":100000},{"minimum":2500000,"amount":150000}]}]'; END IF;
  SELECT value->'tiers' INTO tiers FROM jsonb_array_elements(rules::jsonb)
    WHERE value->>'effective'<=p_date::text ORDER BY value->>'effective' DESC LIMIT 1;
  IF jsonb_typeof(tiers) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Aturan bonus tidak tersedia'; END IF;
  -- Lock the rows so a concurrent invoice or assignment change cannot be
  -- committed between validation and creation of the bonus record.
  PERFORM 1 FROM public.orders WHERE id=ANY(ids) ORDER BY id FOR SHARE;
  PERFORM 1 FROM public.invoices WHERE id IN (SELECT value->>'invoiceId' FROM jsonb_array_elements(p_jobs)) ORDER BY id FOR SHARE;
  FOR j IN SELECT value FROM jsonb_array_elements(p_jobs) LOOP
    SELECT o.id,o.date,o.status,o.service,o.invoice_id,o.is_team_split,
      public.daily_team_members_key(coalesce(o.assigned_members,'{}'::text[]) || ARRAY[o.teknisi,o.teknisi2,o.teknisi3,o.helper,o.helper2,o.helper3]) AS actual_team,
      i.status AS invoice_status,i.total,i.job_id AS invoice_job,i.materials_detail
    INTO r FROM public.orders o LEFT JOIN public.invoices i ON i.id=o.invoice_id WHERE o.id=j->>'id';
    IF NOT FOUND OR r.date IS DISTINCT FROM p_date OR r.actual_team IS DISTINCT FROM team_key
      OR r.status NOT IN ('COMPLETED','REPORT_SUBMITTED','INVOICE_APPROVED','INVOICE_CREATED','PAID')
      OR lower(trim(coalesce(r.service,''))) IN ('survey','complain')
      OR r.invoice_id IS DISTINCT FROM j->>'invoiceId' OR r.invoice_status IS DISTINCT FROM 'PAID'
      OR r.invoice_job IS DISTINCT FROM r.id OR coalesce(r.is_team_split,false)
      OR (SELECT count(*) FROM public.orders peer WHERE peer.invoice_id=r.invoice_id AND peer.status<>'CANCELLED') <> 1
      OR r.total IS DISTINCT FROM (j->>'revenue')::numeric
      OR coalesce(nullif(r.materials_detail,''),'[]')::jsonb IS DISTINCT FROM j->'materials' THEN
      RAISE EXCEPTION 'Job/invoice berubah atau invoice gabungan perlu ditinjau: %',j->>'id';
    END IF;
    IF EXISTS(SELECT 1 FROM public.order_bonuses WHERE order_id=r.id AND bonus_type='dismissed') THEN RAISE EXCEPTION 'Job dikecualikan dari bonus: %',r.id; END IF;
    cost:=(j->>'cost')::numeric;
    IF cost IS NULL OR cost::text IN ('NaN','Infinity','-Infinity') OR cost<0 OR coalesce(j->>'costSource','') NOT IN ('manual','historical','current') THEN RAISE EXCEPTION 'HPP belum valid: %',r.id; END IF;
    revenue:=revenue+r.total; costs:=costs+cost;
  END LOOP;
  -- The preview must not omit another paid order for the same team and day.
  IF EXISTS (SELECT 1 FROM public.orders o LEFT JOIN public.invoices i ON i.id=o.invoice_id
    WHERE o.date=p_date AND o.status IN ('COMPLETED','REPORT_SUBMITTED','INVOICE_APPROVED','INVOICE_CREATED','PAID')
      AND lower(trim(coalesce(o.service,''))) NOT IN ('survey','complain') AND (i.status='PAID' OR i.id IS NULL)
      AND public.daily_team_members_key(coalesce(o.assigned_members,'{}'::text[]) || ARRAY[o.teknisi,o.teknisi2,o.teknisi3,o.helper,o.helper2,o.helper3])=team_key
      AND NOT o.id=ANY(ids) AND NOT EXISTS(SELECT 1 FROM public.order_bonuses b WHERE b.order_id=o.id AND b.bonus_type='dismissed')) THEN
    RAISE EXCEPTION 'Daftar job tim berubah; muat ulang';
  END IF;
  FOR tier IN SELECT value FROM jsonb_array_elements(tiers) ORDER BY (value->>'minimum')::numeric LOOP
    IF revenue-costs >= (tier->>'minimum')::numeric THEN amount:=(tier->>'amount')::numeric; END IF;
  END LOOP;
  IF amount<=0 OR amount IS DISTINCT FROM p_expected_amount THEN RAISE EXCEPTION 'Bonus berubah atau belum memenuhi syarat'; END IF;
  SELECT * INTO result_row FROM public.order_bonuses WHERE order_date=p_date AND bonus_type='daily_team'
    AND daily_team_key=team_key AND (status<>'VOID' OR paid_at IS NOT NULL);
  IF FOUND THEN
    IF result_row.daily_team_snapshot IS DISTINCT FROM jsonb_build_object('jobs',p_jobs,'rules',p_rules_raw,'amount',amount) THEN
      RAISE EXCEPTION 'Bonus grup sudah tercatat dengan data berbeda; periksa rekap';
    END IF;
    RETURN jsonb_build_object('id',result_row.id,'replayed',true);
  END IF;
  SELECT name INTO actor FROM public.user_profiles WHERE id=auth.uid();
  INSERT INTO public.order_bonuses(order_date,bonus_type,team_members,total_amount,status,created_by,
    gross_revenue,material_cost,material_cost_source,daily_team_key,daily_team_jobs,daily_team_snapshot,note)
  VALUES(p_date,'daily_team',p_members,amount,'PENDING',actor,revenue,costs,'manual',team_key,ids,
    jsonb_build_object('jobs',p_jobs,'rules',p_rules_raw,'amount',amount),'Bonus omzet harian tim; HPP diperiksa saat pencatatan')
  RETURNING * INTO result_row;
  RETURN jsonb_build_object('id',result_row.id,'replayed',false);
END $$;
CREATE OR REPLACE FUNCTION public.daily_team_bonus_save_ready() RETURNS boolean
  LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION public.daily_team_bonus_save_ready() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.daily_team_bonus_save_ready() TO authenticated;
REVOKE ALL ON FUNCTION public.save_daily_team_bonus(date,text[],jsonb,text,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_daily_team_bonus(date,text[],jsonb,text,numeric) TO authenticated;
COMMIT;
