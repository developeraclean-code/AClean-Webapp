-- Migration 274: protect Owner profiles on direct Data API writes.
-- Account management also checks the target before invoking GoTrue. Keep
-- operational status-only crew updates supported by the report transaction.
BEGIN;
CREATE OR REPLACE FUNCTION public.protect_owner_profile_274()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF auth.role() IN ('authenticated','anon') AND OLD.role = 'Owner'
     AND NOT EXISTS (SELECT 1 FROM public.user_profiles
                     WHERE id = auth.uid() AND active IS TRUE AND role = 'Owner') THEN
    IF TG_OP = 'DELETE' OR
       (to_jsonb(NEW) - 'status' - 'updated_at') IS DISTINCT FROM
       (to_jsonb(OLD) - 'status' - 'updated_at') THEN
      RAISE EXCEPTION 'Akun Owner dilindungi' USING ERRCODE='42501';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.protect_owner_profile_274() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_protect_owner_profile_274 ON public.user_profiles;
CREATE TRIGGER trg_protect_owner_profile_274 BEFORE UPDATE OR DELETE ON public.user_profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_owner_profile_274();
COMMIT;
