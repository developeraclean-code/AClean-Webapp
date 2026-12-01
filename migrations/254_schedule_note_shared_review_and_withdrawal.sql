-- Forward-only schedule-note review and reversible PENDING confirmation.
-- Existing confirmed schedule-note orders are intentionally left unchanged.
BEGIN;

ALTER TABLE public.schedule_note_blocks
  ADD COLUMN IF NOT EXISTS review_rows jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS planning_order_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.save_schedule_note_review_rows(
  p_note_id text,
  p_expected_version integer,
  p_review_rows jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  note_row public.schedule_note_blocks%ROWTYPE;
  actor_name text;
  actor_role text;
  actor_active boolean;
  bad_row boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sesi login diperlukan' USING ERRCODE = '42501';
  END IF;
  SELECT p.name, p.role, p.active INTO actor_name, actor_role, actor_active
    FROM public.user_profiles p WHERE p.id = (SELECT auth.uid());
  IF NOT FOUND OR actor_active IS DISTINCT FROM TRUE OR actor_role NOT IN ('Owner','Admin') THEN
    RAISE EXCEPTION 'Hanya Owner/Admin aktif yang dapat mengoreksi catatan' USING ERRCODE = '42501';
  END IF;
  IF p_note_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 0
     OR jsonb_typeof(p_review_rows) IS DISTINCT FROM 'object'
     OR octet_length(p_review_rows::text) > 50000 THEN
    RAISE EXCEPTION 'Koreksi catatan tidak valid' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_review_rows)) > 100 THEN
    RAISE EXCEPTION 'Terlalu banyak koreksi dalam satu tim' USING ERRCODE = '22023';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM jsonb_each(p_review_rows) AS item(key, value)
    WHERE length(item.key) > 200
       OR left(item.key, length(p_note_id) + 1) <> p_note_id || '-'
       OR jsonb_typeof(item.value) IS DISTINCT FROM 'object'
  ) INTO bad_row;
  IF bad_row THEN
    RAISE EXCEPTION 'Isi koreksi catatan tidak valid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO note_row FROM public.schedule_note_blocks WHERE id = p_note_id FOR UPDATE;
  IF NOT FOUND OR note_row.is_deleted OR cardinality(note_row.planning_order_ids) > 0 THEN
    RAISE EXCEPTION 'Tim tidak ditemukan atau sudah menjadi Planning Order' USING ERRCODE = '55000';
  END IF;
  IF note_row.version <> p_expected_version THEN
    RAISE EXCEPTION 'Catatan berubah oleh admin lain; muat ulang sebelum menyimpan koreksi' USING ERRCODE = '40001';
  END IF;
  IF note_row.review_rows IS NOT DISTINCT FROM p_review_rows THEN
    RETURN jsonb_build_object('row', to_jsonb(note_row), 'replayed', true);
  END IF;
  UPDATE public.schedule_note_blocks SET review_rows = p_review_rows,
    version = note_row.version + 1, updated_at = now(),
    updated_by = coalesce(nullif(actor_name, ''), actor_role),
    updated_by_id = (SELECT auth.uid()),
    last_mutation_id = NULL, last_mutation_hash = NULL
  WHERE id = p_note_id RETURNING * INTO note_row;
  RETURN jsonb_build_object('row', to_jsonb(note_row), 'replayed', false);
END;
$$;
REVOKE ALL ON FUNCTION public.save_schedule_note_review_rows(text,integer,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.save_schedule_note_review_rows(text,integer,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_schedule_note_team_pending(
  p_note_id text,
  p_expected_version integer,
  p_orders jsonb,
  p_actor_name text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  result_value jsonb;
  ids text[];
  updated_orders jsonb;
  order_snapshot jsonb;
  updated_count integer;
BEGIN
  -- The existing RPC performs role, version, payload, and atomic order checks.
  result_value := public.confirm_schedule_note_team(p_note_id, p_expected_version, p_orders, p_actor_name);
  IF coalesce((result_value->>'already_confirmed')::boolean, false) THEN
    RETURN result_value;
  END IF;
  SELECT array_agg(value) INTO ids FROM jsonb_array_elements_text(result_value->'order_ids');
  UPDATE public.orders SET status = 'PENDING'
  WHERE id = ANY(ids) AND source = 'schedule_note' AND status = 'CONFIRMED' AND dispatch IS FALSE;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> cardinality(ids) THEN
    RAISE EXCEPTION 'Status Planning Order tidak cocok; seluruh konfirmasi dibatalkan' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY array_position(ids, o.id)), '[]'::jsonb)
    INTO updated_orders FROM public.orders o WHERE o.id = ANY(ids);
  SELECT coalesce(jsonb_object_agg(o.id, to_jsonb(o)), '{}'::jsonb)
    INTO order_snapshot FROM public.orders o WHERE o.id = ANY(ids);
  UPDATE public.schedule_note_blocks SET planning_order_snapshot = order_snapshot
    WHERE id = p_note_id;
  result_value := jsonb_set(result_value, '{note}', (
    SELECT to_jsonb(n) FROM public.schedule_note_blocks n WHERE n.id = p_note_id
  ));
  RETURN jsonb_set(result_value, '{orders}', updated_orders);
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_schedule_note_team_pending(text,integer,jsonb,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_schedule_note_team_pending(text,integer,jsonb,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_schedule_note_team(
  p_note_id text,
  p_expected_version integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  note_row public.schedule_note_blocks%ROWTYPE;
  actor_name text;
  actor_role text;
  actor_active boolean;
  linked public.orders%ROWTYPE;
  locked_count integer := 0;
  ids text[];
  cancelled_orders jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sesi login diperlukan' USING ERRCODE = '42501';
  END IF;
  SELECT p.name, p.role, p.active INTO actor_name, actor_role, actor_active
    FROM public.user_profiles p WHERE p.id = (SELECT auth.uid());
  IF NOT FOUND OR actor_active IS DISTINCT FROM TRUE OR actor_role NOT IN ('Owner','Admin') THEN
    RAISE EXCEPTION 'Hanya Owner/Admin aktif yang dapat mencabut tim' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO note_row FROM public.schedule_note_blocks WHERE id = p_note_id FOR UPDATE;
  IF NOT FOUND OR note_row.is_deleted THEN
    RAISE EXCEPTION 'Grup catatan tidak ditemukan' USING ERRCODE = '55000';
  END IF;
  IF cardinality(note_row.planning_order_ids) = 0 THEN
    RETURN jsonb_build_object('note', to_jsonb(note_row), 'orders', '[]'::jsonb, 'already_withdrawn', true);
  END IF;
  IF p_expected_version IS NULL OR note_row.version <> p_expected_version THEN
    RAISE EXCEPTION 'Catatan berubah; muat ulang sebelum OFF' USING ERRCODE = '40001';
  END IF;
  ids := note_row.planning_order_ids;
  FOR linked IN SELECT * FROM public.orders WHERE id = ANY(ids) ORDER BY id FOR UPDATE LOOP
    locked_count := locked_count + 1;
    IF linked.status <> 'PENDING' OR linked.source <> 'schedule_note'
       OR (note_row.planning_order_snapshot -> linked.id) IS DISTINCT FROM to_jsonb(linked)
       OR linked.dispatch IS DISTINCT FROM FALSE OR linked.dispatch_at IS NOT NULL
       OR linked.invoice_id IS NOT NULL OR linked.project_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.service_reports r WHERE r.job_id = linked.id)
       OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.job_id = linked.id)
       OR EXISTS (SELECT 1 FROM public.orders child WHERE child.parent_job_id = linked.id) THEN
      RAISE EXCEPTION 'Ada order yang sudah diproses; batalkan lewat Planning Order' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF locked_count <> cardinality(ids) THEN
    RAISE EXCEPTION 'Tautan order tidak lengkap; OFF dibatalkan' USING ERRCODE = '55000';
  END IF;
  UPDATE public.orders SET status = 'CANCELLED', last_changed_by = coalesce(nullif(actor_name, ''), actor_role)
  WHERE id = ANY(ids) AND status = 'PENDING';
  DELETE FROM public.technician_schedule WHERE order_id = ANY(ids) AND status = 'ACTIVE';
  UPDATE public.schedule_note_blocks SET planning_order_ids = '{}'::text[],
    planning_order_snapshot = '{}'::jsonb,
    planning_synced_at = NULL, planning_synced_by_id = NULL,
    version = note_row.version + 1, updated_at = now(),
    updated_by = coalesce(nullif(actor_name, ''), actor_role), updated_by_id = (SELECT auth.uid()),
    last_mutation_id = NULL, last_mutation_hash = NULL
  WHERE id = p_note_id RETURNING * INTO note_row;
  SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY array_position(ids, o.id)), '[]'::jsonb)
    INTO cancelled_orders FROM public.orders o WHERE o.id = ANY(ids);
  RETURN jsonb_build_object('note', to_jsonb(note_row), 'orders', cancelled_orders, 'already_withdrawn', false);
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_schedule_note_team(text,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.withdraw_schedule_note_team(text,integer) TO authenticated;

COMMIT;
