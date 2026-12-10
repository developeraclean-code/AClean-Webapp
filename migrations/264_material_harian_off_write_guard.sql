-- DRAFT: BELUM DITERAPKAN. Jangan jalankan otomatis; uji staging dan review rilis terpisah.
-- Perubahan aplikasi terkait masih di worktree lokal dan belum menjadi bagian main.
-- Enforce the Material Harian switch at the database boundary for staff writes.
-- Confirm the current production schema, grants and RLS before applying.
BEGIN;
CREATE OR REPLACE FUNCTION public.guard_material_harian_switch_258()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  enabled text;
BEGIN
  -- Owner/Admin may enter material on behalf of staff while the switch is OFF.
  -- Service role powers the separate WA/admin fallback and is unaffected.
  IF auth.role() = 'service_role' OR public.get_my_role() IN ('Owner', 'Admin') THEN
    RETURN NEW;
  END IF;
  SELECT value INTO enabled FROM public.app_settings WHERE key = 'material_harian_teknisi_enabled';
  IF coalesce(enabled, 'true') <> 'true' THEN
    RAISE EXCEPTION 'Material Harian untuk Teknisi/Helper sedang OFF' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_material_harian_switch_258() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_material_harian_switch_258 ON public.teknisi_material_checkout;
CREATE TRIGGER trg_material_harian_switch_258
  BEFORE INSERT OR UPDATE ON public.teknisi_material_checkout
  FOR EACH ROW EXECUTE FUNCTION public.guard_material_harian_switch_258();
COMMIT;
