-- Restrict only the daily bonus rule key while leaving reads and unrelated
-- application settings untouched. Requires the existing active-profile role helper.
BEGIN;

CREATE POLICY daily_bonus_rules_owner_insert
  ON public.app_settings AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (key <> 'daily_team_bonus_rules_v1' OR
    (auth.uid() IS NOT NULL AND (SELECT public.get_my_role()) = 'Owner'));

CREATE POLICY daily_bonus_rules_owner_update
  ON public.app_settings AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (key <> 'daily_team_bonus_rules_v1' OR
    (auth.uid() IS NOT NULL AND (SELECT public.get_my_role()) = 'Owner'))
  WITH CHECK (key <> 'daily_team_bonus_rules_v1' OR
    (auth.uid() IS NOT NULL AND (SELECT public.get_my_role()) = 'Owner'));

CREATE POLICY daily_bonus_rules_owner_delete
  ON public.app_settings AS RESTRICTIVE FOR DELETE TO authenticated
  USING (key <> 'daily_team_bonus_rules_v1' OR
    (auth.uid() IS NOT NULL AND (SELECT public.get_my_role()) = 'Owner'));

-- The UI fails closed until this migration is installed.
CREATE FUNCTION public.daily_bonus_rules_guard_ready() RETURNS boolean
  LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
  AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION public.daily_bonus_rules_guard_ready() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_bonus_rules_guard_ready() TO authenticated, service_role;

COMMIT;
