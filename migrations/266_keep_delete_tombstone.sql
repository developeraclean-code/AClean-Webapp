-- Delete Keep content only after an explicit, version-checked request from trash.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.guard_deleted_keep_note()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.body->>'section' = 'deleted' THEN
    RAISE EXCEPTION 'Catatan telah dihapus' USING ERRCODE = '40001';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS keep_deleted_guard ON public.keep_notes;
CREATE TRIGGER keep_deleted_guard BEFORE UPDATE ON public.keep_notes
  FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_keep_note();

CREATE OR REPLACE FUNCTION public.delete_keep_note(p_id uuid, p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved public.keep_notes%ROWTYPE;
  actor_name text;
  marker jsonb := '{"section":"deleted"}'::jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.can_access_schedule_note_blocks() THEN
    RAISE EXCEPTION 'Hanya Owner/Admin aktif yang dapat menghapus Keep' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'Data penghapusan tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO saved FROM public.keep_notes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan tidak ditemukan' USING ERRCODE = '40001'; END IF;
  IF saved.version <> p_expected_version THEN
    RAISE EXCEPTION 'Catatan telah berubah; muat ulang sebelum menghapus' USING ERRCODE = '40001';
  END IF;
  IF saved.body->>'section' IS DISTINCT FROM 'trash' THEN
    RAISE EXCEPTION 'Hanya catatan di Sampah yang dapat dihapus' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(nullif(p.name, ''), p.role) INTO actor_name FROM public.user_profiles p WHERE p.id = (SELECT auth.uid());
  DELETE FROM public.keep_note_history WHERE note_id = p_id;
  UPDATE public.keep_notes SET body = marker, version = saved.version + 1, updated_at = now(),
    updated_by_id = (SELECT auth.uid()), updated_by = actor_name,
    last_mutation_id = gen_random_uuid(), last_mutation_hash = md5(marker::text)
    WHERE id = p_id RETURNING * INTO saved;
  RETURN jsonb_build_object('row', to_jsonb(saved));
END;
$$;
REVOKE ALL ON FUNCTION public.delete_keep_note(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_keep_note(uuid,integer) TO authenticated;
COMMIT;
