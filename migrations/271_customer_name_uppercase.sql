-- Default untuk semua jalur INSERT / perubahan nama customer.
-- Tidak mengubah massal nama lama atau menyimpulkan sapaan/jenis pelanggan.
CREATE OR REPLACE FUNCTION public.normalize_customer_name_271()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.name := upper(btrim(NEW.name));
  -- Nama lama dapat masih mixed-case. Hindari membuat salinan kapitalnya
  -- pada nomor HP yang sama; jangan menggabungkan customer otomatis.
  IF EXISTS (
    SELECT 1 FROM public.customers c
    WHERE c.id IS DISTINCT FROM NEW.id
      AND c.phone = NEW.phone
      AND upper(btrim(c.name)) = NEW.name
      AND c.name IS DISTINCT FROM NEW.name
  ) THEN
    RAISE EXCEPTION 'Nama customer dengan nomor HP ini sudah terdaftar; pilih customer yang ada.'
      USING ERRCODE = '23505';
  END IF;
  -- Pasangan yang sudah kapital tetap memakai UNIQUE(phone,name), sehingga
  -- INSERT ... ON CONFLICT yang idempoten tetap berfungsi seperti semula.
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customer_name_uppercase_271 ON public.customers;
CREATE TRIGGER trg_customer_name_uppercase_271
BEFORE INSERT OR UPDATE OF name ON public.customers
FOR EACH ROW EXECUTE FUNCTION public.normalize_customer_name_271();
