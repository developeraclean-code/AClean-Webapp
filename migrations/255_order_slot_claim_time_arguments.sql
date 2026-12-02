-- The order creation RPC passes orders.time/time_end (time) to a slot claim
-- function whose public contract takes text. This affects schedule-note ON
-- and every other caller of create_order_workflow_atomic with a technician.
-- Patch only that call in the currently installed definition. Any drift stops
-- the migration before it can overwrite newer order-creation behavior.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $fix$
DECLARE
  target regprocedure := to_regprocedure('public.create_order_workflow_atomic(jsonb,boolean,text,text)');
  slot_claim regprocedure := to_regprocedure('public.try_claim_teknisi_slot(text,date,text,text,text)');
  definition text;
  old_call constant text := 'public[.]try_claim_teknisi_slot[[:space:]]*[(][[:space:]]*ord[.]teknisi[[:space:]]*,[[:space:]]*ord[.]date[[:space:]]*,[[:space:]]*ord[.]id[[:space:]]*,[[:space:]]*ord[.]time[[:space:]]*,[[:space:]]*ord[.]time_end[[:space:]]*[)]';
  fixed_call constant text := 'public[.]try_claim_teknisi_slot[[:space:]]*[(][[:space:]]*ord[.]teknisi[[:space:]]*,[[:space:]]*ord[.]date[[:space:]]*,[[:space:]]*ord[.]id[[:space:]]*,[[:space:]]*ord[.]time::text[[:space:]]*,[[:space:]]*ord[.]time_end::text[[:space:]]*[)]';
  old_count integer;
  fixed_count integer;
BEGIN
  IF target IS NULL OR slot_claim IS NULL THEN
    RAISE EXCEPTION 'Order creation or text slot-claim function is missing; review the installed schema' USING ERRCODE = '55000';
  END IF;

  definition := pg_get_functiondef(target::oid);
  SELECT count(*) INTO old_count FROM regexp_matches(definition, old_call, 'g');
  SELECT count(*) INTO fixed_count FROM regexp_matches(definition, fixed_call, 'g');
  IF old_count = 0 AND fixed_count = 1 THEN
    RETURN;
  END IF;
  IF old_count <> 1 OR fixed_count <> 0 THEN
    RAISE EXCEPTION 'Order creation definition has changed; review its slot-claim call before applying this fix' USING ERRCODE = '55000';
  END IF;

  definition := regexp_replace(
    definition, old_call,
    'public.try_claim_teknisi_slot(ord.teknisi, ord.date, ord.id, ord.time::text, ord.time_end::text)'
  );
  EXECUTE definition;
END;
$fix$;

COMMIT;
