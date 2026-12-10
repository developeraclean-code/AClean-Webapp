-- Local candidate only: Keep shared storage. Apply only after deployment review.
-- Requires migration 250 and active Owner/Admin profiles.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.keep_notes (
  id uuid PRIMARY KEY,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_id uuid NOT NULL,
  updated_by text NOT NULL,
  last_mutation_id uuid NOT NULL,
  last_mutation_hash text NOT NULL
);
CREATE INDEX IF NOT EXISTS keep_notes_updated ON public.keep_notes(updated_at DESC, id);
ALTER TABLE public.keep_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS keep_notes_read ON public.keep_notes;
CREATE POLICY keep_notes_read ON public.keep_notes FOR SELECT TO authenticated
  USING ((SELECT public.can_access_schedule_note_blocks()));
REVOKE ALL ON public.keep_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.keep_notes TO authenticated;
GRANT ALL ON public.keep_notes TO service_role;

CREATE TABLE IF NOT EXISTS public.keep_note_history (
  history_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES public.keep_notes(id) ON DELETE CASCADE,
  body jsonb NOT NULL,
  version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  changed_by_id uuid NOT NULL,
  changed_by text NOT NULL,
  UNIQUE(note_id, version)
);
CREATE INDEX IF NOT EXISTS keep_note_history_note_version ON public.keep_note_history(note_id, version DESC);
ALTER TABLE public.keep_note_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS keep_note_history_read ON public.keep_note_history;
CREATE POLICY keep_note_history_read ON public.keep_note_history FOR SELECT TO authenticated
  USING ((SELECT public.can_access_schedule_note_blocks()));
REVOKE ALL ON public.keep_note_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.keep_note_history TO authenticated;
GRANT ALL ON public.keep_note_history TO service_role;

CREATE OR REPLACE FUNCTION public.save_keep_note(p_id uuid, p_body jsonb, p_expected_version integer, p_mutation_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved public.keep_notes%ROWTYPE;
  actor_name text;
  payload_hash text;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.can_access_schedule_note_blocks() THEN
    RAISE EXCEPTION 'Hanya Owner/Admin aktif yang dapat mengubah Keep' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_mutation_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 0
    OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Data Keep tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(nullif(p.name, ''), p.role) INTO actor_name FROM public.user_profiles p WHERE p.id = (SELECT auth.uid());
  payload_hash := md5(p_body::text);
  SELECT * INTO saved FROM public.keep_notes WHERE id = p_id FOR UPDATE;
  IF FOUND THEN
    IF saved.last_mutation_id = p_mutation_id THEN
      IF saved.last_mutation_hash IS DISTINCT FROM payload_hash THEN
        RAISE EXCEPTION 'ID simpan dipakai ulang untuk isi berbeda' USING ERRCODE = '22023';
      END IF;
      RETURN jsonb_build_object('row', to_jsonb(saved), 'replayed', true);
    END IF;
    IF saved.version <> p_expected_version THEN
      RAISE EXCEPTION 'Catatan diubah oleh pengguna lain; muat versi terbaru sebelum menyimpan' USING ERRCODE = '40001';
    END IF;
    INSERT INTO public.keep_note_history(note_id, body, version, changed_by_id, changed_by)
      VALUES(saved.id, saved.body, saved.version, saved.updated_by_id, saved.updated_by);
    UPDATE public.keep_notes SET body = p_body, version = saved.version + 1,
      updated_at = now(), updated_by_id = (SELECT auth.uid()), updated_by = actor_name,
      last_mutation_id = p_mutation_id, last_mutation_hash = payload_hash
      WHERE id = p_id RETURNING * INTO saved;
    DELETE FROM public.keep_note_history WHERE note_id = p_id AND version NOT IN
      (SELECT version FROM public.keep_note_history WHERE note_id = p_id ORDER BY version DESC LIMIT 5);
  ELSE
    IF p_expected_version <> 0 THEN
      RAISE EXCEPTION 'Catatan tidak ditemukan; muat ulang sebelum menyimpan' USING ERRCODE = '40001';
    END IF;
    BEGIN
      INSERT INTO public.keep_notes(id, body, updated_by_id, updated_by, last_mutation_id, last_mutation_hash)
        VALUES(p_id, p_body, (SELECT auth.uid()), actor_name, p_mutation_id, payload_hash) RETURNING * INTO saved;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Catatan dibuat pengguna lain; muat ulang sebelum menyimpan' USING ERRCODE = '40001';
    END;
  END IF;
  RETURN jsonb_build_object('row', to_jsonb(saved), 'replayed', false);
END;
$$;
REVOKE ALL ON FUNCTION public.save_keep_note(uuid,jsonb,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_keep_note(uuid,jsonb,integer,uuid) TO authenticated;
COMMIT;
