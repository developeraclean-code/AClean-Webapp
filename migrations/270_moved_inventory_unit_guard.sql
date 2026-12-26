-- Unit arsip yang saldonya telah dipindahkan tidak boleh dikembalikan atau
-- diubah diam-diam oleh koreksi transaksi lama. Seluruh transaksi koreksi
-- dibatalkan, sehingga Owner dapat meninjau dan mengoreksi unit tujuan.
CREATE OR REPLACE FUNCTION public.guard_moved_inventory_unit_270()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.archived IS TRUE
     AND starts_with(OLD.archived_reason, 'DIPINDAHKAN_DSP_270:')
     AND (NEW.stock IS DISTINCT FROM OLD.stock
       OR NEW.archived IS DISTINCT FROM OLD.archived
       OR NEW.archived_reason IS DISTINCT FROM OLD.archived_reason
       OR NEW.inventory_code IS DISTINCT FROM OLD.inventory_code
       OR NEW.unit_label IS DISTINCT FROM OLD.unit_label) THEN
    RAISE EXCEPTION 'Unit sudah dipindahkan ke stok DSP; koreksi riwayat dibatalkan. Periksa unit tujuan bersama Owner.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_moved_inventory_unit_270 ON public.inventory_units;
CREATE TRIGGER trg_guard_moved_inventory_unit_270
BEFORE UPDATE OF stock, archived, archived_reason, inventory_code, unit_label
ON public.inventory_units
FOR EACH ROW EXECUTE FUNCTION public.guard_moved_inventory_unit_270();
