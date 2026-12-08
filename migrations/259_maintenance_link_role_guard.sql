-- Reject missing application roles before any maintenance relink. Preserve the
-- deployed implementation; stop on definition drift instead of overwriting it.
-- Existing anonymous EXECUTE grants observed on production are revoked.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $fix$
DECLARE
  target regprocedure := to_regprocedure('public.link_order_maintenance_atomic(text,uuid,boolean,text)');
  definition text;
  old_guard constant text := 'IF role_name NOT IN (''Owner'',''Admin'',''service_role'') THEN';
  new_guard constant text := 'IF role_name IS NULL OR role_name NOT IN (''Owner'',''Admin'',''service_role'') THEN';
  old_count int;
  new_count int;
BEGIN
  IF target IS NULL THEN
    RAISE EXCEPTION 'link_order_maintenance_atomic is missing; inspect installed schema' USING ERRCODE='55000';
  END IF;
  definition := pg_get_functiondef(target::oid);
  old_count := (length(definition)-length(replace(definition, old_guard, ''))) / length(old_guard);
  new_count := (length(definition)-length(replace(definition, new_guard, ''))) / length(new_guard);
  IF old_count = 1 AND new_count = 0 THEN
    EXECUTE replace(definition, old_guard, new_guard);
  ELSIF old_count <> 0 OR new_count <> 1 THEN
    RAISE EXCEPTION 'Maintenance link guard has changed; inspect installed function before patching' USING ERRCODE='55000';
  END IF;
END;
$fix$;
REVOKE ALL ON FUNCTION public.link_order_maintenance_atomic(text,uuid,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_order_maintenance_atomic(text,uuid,boolean,text) TO authenticated, service_role;
COMMIT;
