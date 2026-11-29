-- Five editable quick estimates per category and per signed-in Owner/Admin.
-- Keep this migration local until the database release is explicitly authorized.
BEGIN;

CREATE TABLE public.quick_estimate_history (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('install', 'pipe', 'sparepart', 'otherService')),
  customer_name text NOT NULL DEFAULT '' CHECK (length(customer_name) <= 200),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 100000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX quick_estimate_history_recent
  ON public.quick_estimate_history (user_id, category, updated_at DESC, id DESC);

ALTER TABLE public.quick_estimate_history ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.can_manage_quick_estimate_history()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.active IS TRUE
      AND p.role IN ('Owner', 'Admin')
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_quick_estimate_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_quick_estimate_history() TO authenticated;

CREATE POLICY quick_estimate_history_select ON public.quick_estimate_history
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.can_manage_quick_estimate_history()));
CREATE POLICY quick_estimate_history_insert ON public.quick_estimate_history
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.can_manage_quick_estimate_history()));
CREATE POLICY quick_estimate_history_update ON public.quick_estimate_history
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.can_manage_quick_estimate_history()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.can_manage_quick_estimate_history()));
CREATE POLICY quick_estimate_history_delete ON public.quick_estimate_history
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.can_manage_quick_estimate_history()));

CREATE FUNCTION public.maintain_quick_estimate_history()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.category IS DISTINCT FROM OLD.category THEN
      RAISE EXCEPTION 'Identitas penawaran tidak dapat diubah' USING ERRCODE = '22023';
    END IF;
    NEW.created_at := OLD.created_at;
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := 1;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.maintain_quick_estimate_history() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER quick_estimate_history_timestamp
  BEFORE INSERT OR UPDATE ON public.quick_estimate_history
  FOR EACH ROW EXECUTE FUNCTION public.maintain_quick_estimate_history();

CREATE FUNCTION public.trim_quick_estimate_history()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.quick_estimate_history h
  WHERE h.user_id = NEW.user_id
    AND h.category = NEW.category
    AND h.id <> NEW.id
    AND h.id NOT IN (
      SELECT recent.id FROM public.quick_estimate_history recent
      WHERE recent.user_id = NEW.user_id AND recent.category = NEW.category AND recent.id <> NEW.id
      ORDER BY recent.updated_at DESC, recent.id DESC
      LIMIT 4
    );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.trim_quick_estimate_history() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER quick_estimate_history_limit
  AFTER INSERT ON public.quick_estimate_history
  FOR EACH ROW EXECUTE FUNCTION public.trim_quick_estimate_history();

REVOKE ALL ON public.quick_estimate_history FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.quick_estimate_history TO authenticated;
GRANT INSERT (id, user_id, category, customer_name, payload) ON public.quick_estimate_history TO authenticated;
GRANT UPDATE (customer_name, payload) ON public.quick_estimate_history TO authenticated;
GRANT ALL ON public.quick_estimate_history TO service_role;

COMMIT;
