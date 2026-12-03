-- Track each Planning Order by its source job text so added/removed note lines
-- cannot shift a different order onto the wrong preview row. A single PENDING
-- job can return to draft while the other jobs in its team remain active.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.schedule_note_blocks
  ADD COLUMN IF NOT EXISTS planning_job_links jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $backfill$
DECLARE
  note_row public.schedule_note_blocks%ROWTYPE;
  linked_id text;
  source_notes text;
  source_raw text;
  source_block text;
  normalized_content text;
  raw_position integer;
  heading text;
  links jsonb;
BEGIN
  FOR note_row IN SELECT * FROM public.schedule_note_blocks
    WHERE cardinality(planning_order_ids) > 0 AND planning_job_links = '[]'::jsonb
    FOR UPDATE
  LOOP
    links := '[]'::jsonb;
    normalized_content := regexp_replace(btrim(note_row.content), '[[:space:]]+', ' ', 'g');
    FOREACH linked_id IN ARRAY note_row.planning_order_ids LOOP
      SELECT coalesce(note_row.planning_order_snapshot -> linked_id ->> 'notes', o.notes)
        INTO source_notes FROM public.orders o WHERE o.id = linked_id;
      IF source_notes IS NULL THEN
        source_notes := note_row.planning_order_snapshot -> linked_id ->> 'notes';
      END IF;
      source_raw := CASE WHEN left(source_notes, length(note_row.group_name) + 3) = note_row.group_name || ' — '
        THEN regexp_replace(substr(source_notes, length(note_row.group_name) + 4), '[[:space:]]+', ' ', 'g')
        ELSE NULL END;
      raw_position := strpos(normalized_content, coalesce(source_raw, ''));
      heading := CASE WHEN raw_position > 0 THEN substring(left(normalized_content, raw_position - 1)
        from '(?i)(?:jam|pukul)[[:space:]]+[0-9]{1,2}(?:[.:][0-9]{1,2})?[[:space:]]*[:：-][[:space:]]*$') END;
      source_block := CASE WHEN heading IS NOT NULL THEN heading || source_raw END;
      links := links || jsonb_build_array(jsonb_build_object(
        'order_id', linked_id, 'raw', source_raw, 'source_block', source_block, 'entry_id', NULL
      ));
    END LOOP;
    UPDATE public.schedule_note_blocks SET planning_job_links = links WHERE id = note_row.id;
  END LOOP;
END;
$backfill$;

CREATE OR REPLACE FUNCTION public.guard_schedule_note_linked_content()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  link jsonb;
  normalized_content text;
BEGIN
  IF cardinality(OLD.planning_order_ids) = 0 THEN RETURN NEW; END IF;
  IF NEW.week_start IS DISTINCT FROM OLD.week_start
     OR NEW.day_date IS DISTINCT FROM OLD.day_date
     OR NEW.is_deleted IS DISTINCT FROM OLD.is_deleted THEN
    RAISE EXCEPTION 'Tim yang masih ON tidak dapat dipindah atau dihapus; OFF-kan job terkait dahulu' USING ERRCODE = '55000';
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content THEN
    IF jsonb_array_length(OLD.planning_job_links) <> cardinality(OLD.planning_order_ids) THEN
      RAISE EXCEPTION 'Tautan job belum lengkap; OFF-kan job terkait sebelum mengubah teks' USING ERRCODE = '55000';
    END IF;
    normalized_content := regexp_replace(btrim(NEW.content), '[[:space:]]+', ' ', 'g');
    FOR link IN SELECT value FROM jsonb_array_elements(OLD.planning_job_links) LOOP
      IF nullif(link ->> 'source_block', '') IS NULL
         OR strpos(normalized_content, link ->> 'source_block') = 0 THEN
        RAISE EXCEPTION 'Teks job yang sudah ON berubah; OFF-kan job itu lebih dulu, lalu edit catatan' USING ERRCODE = '55000';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_schedule_note_linked_content() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS schedule_note_confirmed_immutable ON public.schedule_note_blocks;
CREATE TRIGGER schedule_note_confirmed_immutable
  BEFORE UPDATE ON public.schedule_note_blocks
  FOR EACH ROW EXECUTE FUNCTION public.guard_schedule_note_linked_content();

CREATE OR REPLACE FUNCTION public.save_schedule_note_review_rows_flexible(
  p_note_id text, p_expected_version integer, p_review_rows jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  note_row public.schedule_note_blocks%ROWTYPE;
  actor_name text;
  actor_role text;
  actor_active boolean;
  link jsonb;
  entry_id text;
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
     OR octet_length(p_review_rows::text) > 50000
     OR (SELECT count(*) FROM jsonb_object_keys(p_review_rows)) > 100
     OR EXISTS (SELECT 1 FROM jsonb_each(p_review_rows) AS item(key, value)
       WHERE length(item.key) > 200
          OR left(item.key, length(p_note_id) + 1) <> p_note_id || '-'
          OR jsonb_typeof(item.value) IS DISTINCT FROM 'object') THEN
    RAISE EXCEPTION 'Koreksi catatan tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO note_row FROM public.schedule_note_blocks WHERE id = p_note_id FOR UPDATE;
  IF NOT FOUND OR note_row.is_deleted THEN
    RAISE EXCEPTION 'Tim tidak ditemukan' USING ERRCODE = '55000';
  END IF;
  IF note_row.version <> p_expected_version THEN
    RAISE EXCEPTION 'Catatan berubah oleh admin lain; muat ulang sebelum menyimpan koreksi' USING ERRCODE = '40001';
  END IF;
  -- Corrections for linked jobs stay frozen; draft jobs may still be reviewed.
  FOR link IN SELECT value FROM jsonb_array_elements(note_row.planning_job_links) LOOP
    entry_id := link ->> 'entry_id';
    IF entry_id IS NOT NULL
       AND (note_row.review_rows -> entry_id) IS DISTINCT FROM (p_review_rows -> entry_id) THEN
      RAISE EXCEPTION 'Koreksi job yang sudah ON tidak dapat diubah; OFF-kan job itu dahulu' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF note_row.review_rows IS NOT DISTINCT FROM p_review_rows THEN
    RETURN jsonb_build_object('row', to_jsonb(note_row), 'replayed', true);
  END IF;
  UPDATE public.schedule_note_blocks SET review_rows = p_review_rows,
    version = note_row.version + 1, updated_at = now(),
    updated_by = coalesce(nullif(actor_name, ''), actor_role), updated_by_id = (SELECT auth.uid()),
    last_mutation_id = NULL, last_mutation_hash = NULL
  WHERE id = p_note_id RETURNING * INTO note_row;
  RETURN jsonb_build_object('row', to_jsonb(note_row), 'replayed', false);
END;
$$;
REVOKE ALL ON FUNCTION public.save_schedule_note_review_rows_flexible(text,integer,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.save_schedule_note_review_rows_flexible(text,integer,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_schedule_note_jobs_flexible(
  p_note_id text, p_expected_version integer, p_orders jsonb, p_actor_name text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  note_row public.schedule_note_blocks%ROWTYPE;
  actor_name text;
  actor_role text;
  actor_active boolean;
  item jsonb;
  order_payload jsonb;
  order_result jsonb;
  saved_order public.orders%ROWTYPE;
  created_orders jsonb := '[]'::jsonb;
  created_customers jsonb := '[]'::jsonb;
  created_links jsonb := '[]'::jsonb;
  created_snapshot jsonb := '{}'::jsonb;
  created_ids text[] := '{}'::text[];
  normalized_content text;
  source_raw text;
  source_block text;
  normalized_phone text;
  item_count integer;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sesi login diperlukan' USING ERRCODE = '42501';
  END IF;
  SELECT p.name, p.role, p.active INTO actor_name, actor_role, actor_active
    FROM public.user_profiles p WHERE p.id = (SELECT auth.uid());
  IF NOT FOUND OR actor_active IS DISTINCT FROM TRUE OR actor_role NOT IN ('Owner','Admin') THEN
    RAISE EXCEPTION 'Hanya Owner/Admin aktif yang dapat membuat Planning Order dari catatan' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO note_row FROM public.schedule_note_blocks WHERE id = p_note_id FOR UPDATE;
  IF NOT FOUND OR note_row.is_deleted THEN
    RAISE EXCEPTION 'Tim catatan tidak ditemukan' USING ERRCODE = '55000';
  END IF;
  IF p_expected_version IS NULL OR note_row.version <> p_expected_version THEN
    RAISE EXCEPTION 'Catatan berubah sejak pratinjau dibuka; muat ulang lalu periksa lagi' USING ERRCODE = '40001';
  END IF;
  IF cardinality(note_row.planning_order_ids) <> jsonb_array_length(note_row.planning_job_links)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(note_row.planning_job_links) AS link(value)
       WHERE nullif(link.value ->> 'source_block', '') IS NULL) THEN
    RAISE EXCEPTION 'Tautan job lama belum lengkap; OFF-kan job terkait sebelum konfirmasi ulang' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p_orders) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Daftar job tidak valid' USING ERRCODE = '22023';
  END IF;
  item_count := jsonb_array_length(p_orders);
  IF item_count NOT BETWEEN 1 AND 30
     OR (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_orders)) <> item_count
     OR (SELECT count(DISTINCT value->>'source_block') FROM jsonb_array_elements(p_orders)) <> item_count THEN
    RAISE EXCEPTION 'Konfirmasi harus berisi 1 sampai 30 job yang berbeda' USING ERRCODE = '22023';
  END IF;
  normalized_content := regexp_replace(btrim(note_row.content), '[[:space:]]+', ' ', 'g');

  FOR item IN SELECT value FROM jsonb_array_elements(p_orders) LOOP
    source_raw := regexp_replace(btrim(coalesce(item->>'source_raw', '')), '[[:space:]]+', ' ', 'g');
    source_block := regexp_replace(btrim(coalesce(item->>'source_block', '')), '[[:space:]]+', ' ', 'g');
    normalized_phone := regexp_replace(coalesce(item->>'phone', ''), '[^0-9]', '', 'g');
    IF normalized_phone LIKE '0%' THEN normalized_phone := '62' || substr(normalized_phone, 2); END IF;
    IF nullif(item->>'id', '') IS NULL
       OR length(coalesce(item->>'customer', '')) NOT BETWEEN 2 AND 100
       OR normalized_phone !~ '^[0-9]{8,15}$'
       OR length(coalesce(item->>'address', '')) NOT BETWEEN 5 AND 255
       OR item->>'date' IS DISTINCT FROM note_row.day_date::text
       OR coalesce(item->>'service', '') NOT IN ('Cleaning','Repair','Install','Complain','Maintenance')
       OR coalesce(item->>'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       OR coalesce(item->>'time_end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       OR coalesce((item->>'units')::integer, 0) NOT BETWEEN 1 AND 100
       OR nullif(btrim(item->>'team_slot'), '') IS NULL
       OR nullif(btrim(item->>'teknisi'), '') IS NULL
       OR source_raw = '' OR length(source_raw) > 30000
       OR source_block = '' OR length(source_block) > 30050
       OR right(source_block, length(source_raw)) <> source_raw
       OR strpos(normalized_content, source_block) = 0
       OR nullif(item->>'entry_id', '') IS NULL
       OR length(item->>'entry_id') > 200
       OR left(item->>'entry_id', length(p_note_id) + 1) <> p_note_id || '-'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(note_row.planning_job_links) AS link(value)
          WHERE link.value ->> 'source_block' = source_block) THEN
      RAISE EXCEPTION 'Job belum lengkap, sudah ON, atau teks asalnya berubah; periksa pratinjau' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.user_profiles p
      WHERE p.name = item->>'teknisi' AND p.role = 'Teknisi' AND p.active IS TRUE) THEN
      RAISE EXCEPTION 'Teknisi % tidak aktif atau tidak ditemukan', item->>'teknisi';
    END IF;

    order_payload := jsonb_build_object(
      'id', item->>'id', 'customer', btrim(item->>'customer'), 'phone', normalized_phone,
      'address', btrim(item->>'address'), 'area', coalesce(item->>'area', ''),
      'service', item->>'service', 'type', coalesce(nullif(item->>'type', ''), 'AC Split 0.5-1PK'),
      'units', (item->>'units')::integer, 'teknisi', btrim(item->>'teknisi'),
      'helper', nullif(btrim(item->>'helper'), ''), 'date', item->>'date',
      'time', item->>'time', 'time_end', item->>'time_end',
      'team_slot', btrim(item->>'team_slot'), 'notes', coalesce(item->>'notes', ''),
      'source', 'schedule_note'
    );
    order_result := public.create_order_workflow_atomic(
      order_payload, false, coalesce(nullif(btrim(actor_name), ''), nullif(btrim(p_actor_name), ''), actor_role),
      'schedule-note:' || p_note_id || ':' || (item->>'id')
    );
    UPDATE public.orders SET status = 'PENDING'
      WHERE id = order_result->'order'->>'id' AND source = 'schedule_note'
        AND status = 'CONFIRMED' AND dispatch IS FALSE
      RETURNING * INTO saved_order;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Status Planning Order tidak cocok; seluruh konfirmasi dibatalkan' USING ERRCODE = '55000';
    END IF;
    created_orders := created_orders || jsonb_build_array(to_jsonb(saved_order));
    IF order_result->'customer' IS NOT NULL AND order_result->'customer' <> 'null'::jsonb THEN
      created_customers := created_customers || jsonb_build_array(order_result->'customer');
    END IF;
    created_ids := array_append(created_ids, saved_order.id);
    created_snapshot := created_snapshot || jsonb_build_object(saved_order.id, to_jsonb(saved_order));
    created_links := created_links || jsonb_build_array(jsonb_build_object(
      'order_id', saved_order.id, 'raw', source_raw, 'source_block', source_block,
      'entry_id', item->>'entry_id'
    ));
  END LOOP;

  UPDATE public.schedule_note_blocks SET
    planning_order_ids = note_row.planning_order_ids || created_ids,
    planning_job_links = note_row.planning_job_links || created_links,
    planning_order_snapshot = note_row.planning_order_snapshot || created_snapshot,
    planning_synced_at = now(), planning_synced_by_id = (SELECT auth.uid()),
    version = note_row.version + 1, updated_at = now(),
    updated_by = coalesce(nullif(btrim(actor_name), ''), nullif(btrim(p_actor_name), ''), actor_role),
    updated_by_id = (SELECT auth.uid()), last_mutation_id = NULL, last_mutation_hash = NULL
  WHERE id = p_note_id RETURNING * INTO note_row;
  RETURN jsonb_build_object('note', to_jsonb(note_row), 'orders', created_orders,
    'customers', created_customers, 'order_ids', to_jsonb(created_ids), 'already_confirmed', false);
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_schedule_note_jobs_flexible(text,integer,jsonb,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_schedule_note_jobs_flexible(text,integer,jsonb,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_schedule_note_job(p_order_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  note_row public.schedule_note_blocks%ROWTYPE;
  linked public.orders%ROWTYPE;
  actor_name text;
  actor_role text;
  actor_active boolean;
  cancelled jsonb := '[]'::jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sesi login diperlukan' USING ERRCODE = '42501';
  END IF;
  SELECT p.name, p.role, p.active INTO actor_name, actor_role, actor_active
    FROM public.user_profiles p WHERE p.id = (SELECT auth.uid());
  IF NOT FOUND OR actor_active IS DISTINCT FROM TRUE OR actor_role NOT IN ('Owner','Admin') THEN
    RAISE EXCEPTION 'Hanya Owner/Admin aktif yang dapat mematikan job catatan' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(p_order_id), '') IS NULL THEN
    RAISE EXCEPTION 'ID order wajib diisi' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO note_row FROM public.schedule_note_blocks n
    WHERE p_order_id = ANY(n.planning_order_ids) FOR UPDATE;
  IF NOT FOUND OR note_row.is_deleted THEN
    RAISE EXCEPTION 'Tautan order ke Papan Catatan tidak ditemukan; muat ulang sebelum menghapus' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO linked FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF FOUND THEN
    IF linked.status <> 'PENDING' OR linked.source <> 'schedule_note'
       OR linked.dispatch IS DISTINCT FROM FALSE OR linked.dispatch_at IS NOT NULL
       OR linked.invoice_id IS NOT NULL OR linked.project_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.service_reports r WHERE r.job_id = linked.id)
       OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.job_id = linked.id)
       OR EXISTS (SELECT 1 FROM public.orders child WHERE child.parent_job_id = linked.id) THEN
      RAISE EXCEPTION 'Job sudah diproses; tidak dapat di-OFF dari Papan Catatan' USING ERRCODE = '55000';
    END IF;
    UPDATE public.orders SET status = 'CANCELLED',
      last_changed_by = coalesce(nullif(actor_name, ''), actor_role)
      WHERE id = p_order_id RETURNING * INTO linked;
    cancelled := jsonb_build_array(to_jsonb(linked));
  ELSE
    -- Repair a link left by the old Planning Order hard-delete route only when
    -- no dependent business records remain for that missing order ID.
    IF EXISTS (SELECT 1 FROM public.service_reports WHERE job_id = p_order_id)
       OR EXISTS (SELECT 1 FROM public.invoices WHERE job_id = p_order_id)
       OR EXISTS (SELECT 1 FROM public.orders WHERE parent_job_id = p_order_id) THEN
      RAISE EXCEPTION 'Order hilang tetapi masih punya data bisnis; tautan perlu ditinjau manual' USING ERRCODE = '55000';
    END IF;
  END IF;
  DELETE FROM public.technician_schedule WHERE order_id = p_order_id AND status = 'ACTIVE';
  UPDATE public.schedule_note_blocks SET
    planning_order_ids = array_remove(note_row.planning_order_ids, p_order_id),
    planning_job_links = coalesce((SELECT jsonb_agg(value)
      FROM jsonb_array_elements(note_row.planning_job_links) AS link(value)
      WHERE link.value ->> 'order_id' IS DISTINCT FROM p_order_id), '[]'::jsonb),
    planning_order_snapshot = note_row.planning_order_snapshot - p_order_id,
    planning_synced_at = CASE WHEN cardinality(array_remove(note_row.planning_order_ids, p_order_id)) = 0
      THEN NULL ELSE note_row.planning_synced_at END,
    planning_synced_by_id = CASE WHEN cardinality(array_remove(note_row.planning_order_ids, p_order_id)) = 0
      THEN NULL ELSE note_row.planning_synced_by_id END,
    version = note_row.version + 1, updated_at = now(),
    updated_by = coalesce(nullif(actor_name, ''), actor_role), updated_by_id = (SELECT auth.uid()),
    last_mutation_id = NULL, last_mutation_hash = NULL
  WHERE id = note_row.id RETURNING * INTO note_row;
  RETURN jsonb_build_object('note', to_jsonb(note_row), 'orders', cancelled,
    'order_ids', jsonb_build_array(p_order_id), 'already_withdrawn', false);
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_schedule_note_job(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.withdraw_schedule_note_job(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_schedule_note_team_flexible(
  p_note_id text, p_expected_version integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  note_row public.schedule_note_blocks%ROWTYPE;
  linked_id text;
  cancelled jsonb := '[]'::jsonb;
  result_value jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.can_access_schedule_note_blocks() THEN
    RAISE EXCEPTION 'Hanya Owner/Admin aktif yang dapat mematikan tim' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO note_row FROM public.schedule_note_blocks WHERE id = p_note_id FOR UPDATE;
  IF NOT FOUND OR note_row.is_deleted THEN
    RAISE EXCEPTION 'Tim catatan tidak ditemukan' USING ERRCODE = '55000';
  END IF;
  IF cardinality(note_row.planning_order_ids) = 0 THEN
    RETURN jsonb_build_object('note', to_jsonb(note_row), 'orders', cancelled, 'already_withdrawn', true);
  END IF;
  IF p_expected_version IS NULL OR note_row.version <> p_expected_version THEN
    RAISE EXCEPTION 'Catatan berubah; muat ulang sebelum OFF' USING ERRCODE = '40001';
  END IF;
  FOREACH linked_id IN ARRAY note_row.planning_order_ids LOOP
    result_value := public.withdraw_schedule_note_job(linked_id);
    cancelled := cancelled || coalesce(result_value->'orders', '[]'::jsonb);
  END LOOP;
  SELECT * INTO note_row FROM public.schedule_note_blocks WHERE id = p_note_id;
  RETURN jsonb_build_object('note', to_jsonb(note_row), 'orders', cancelled, 'already_withdrawn', false);
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_schedule_note_team_flexible(text,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.withdraw_schedule_note_team_flexible(text,integer) TO authenticated;

-- Cached application versions must not create untracked links or clear only
-- the legacy ID array. Refreshing the application activates the new RPCs.
REVOKE EXECUTE ON FUNCTION public.confirm_schedule_note_team(text,integer,jsonb,text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.confirm_schedule_note_team_pending(text,integer,jsonb,text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.withdraw_schedule_note_team(text,integer) FROM authenticated;

CREATE OR REPLACE FUNCTION public.prevent_linked_schedule_note_order_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.source = 'schedule_note' AND EXISTS (
    SELECT 1 FROM public.schedule_note_blocks n WHERE OLD.id = ANY(n.planning_order_ids)
  ) THEN
    RAISE EXCEPTION 'Job Papan Catatan masih ON; gunakan OFF job dari Planning Order agar tautannya ikut diperbarui' USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_linked_schedule_note_order_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS schedule_note_order_delete_guard ON public.orders;
CREATE TRIGGER schedule_note_order_delete_guard BEFORE DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.prevent_linked_schedule_note_order_delete();

COMMIT;
