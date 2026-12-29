-- Migration 273: Owner review/archive and explicit permanent audit deletion.
-- Pending production application. Does not delete existing data on installation.
-- Archive keeps snapshots; purge requires archived entries and a typed count.
-- Business records/media are never touched. Small action receipts survive purge.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.deleted_audit_reviews (
  source text NOT NULL CHECK (source IN ('audit_log','agent_logs')),
  source_id text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid NOT NULL,
  PRIMARY KEY (source, source_id)
);
CREATE TABLE IF NOT EXISTS public.deleted_audit_events (
  request_id uuid PRIMARY KEY,
  source text NOT NULL,
  source_ids text[] NOT NULL,
  operation text NOT NULL CHECK (operation IN ('archive','unarchive','delete')),
  affected integer NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.can_manage_deleted_audit()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_profiles
    WHERE id = (SELECT auth.uid()) AND active IS TRUE AND role = 'Owner');
$$;
REVOKE ALL ON FUNCTION public.can_manage_deleted_audit() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_deleted_audit() TO authenticated;

ALTER TABLE public.deleted_audit_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deleted_audit_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deleted_audit_reviews_read ON public.deleted_audit_reviews;
CREATE POLICY deleted_audit_reviews_read ON public.deleted_audit_reviews FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_deleted_audit()));
DROP POLICY IF EXISTS deleted_audit_events_read ON public.deleted_audit_events;
CREATE POLICY deleted_audit_events_read ON public.deleted_audit_events FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_deleted_audit()));
REVOKE ALL ON public.deleted_audit_reviews, public.deleted_audit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.deleted_audit_reviews, public.deleted_audit_events TO authenticated;
GRANT ALL ON public.deleted_audit_reviews, public.deleted_audit_events TO service_role;

-- Private normalized source. Text IDs preserve bigint precision in JavaScript.
CREATE OR REPLACE FUNCTION public.deleted_audit_rows()
RETURNS TABLE(kind text, id text, event_at timestamptz, actor text, customer text,
  reason text, action text, archived boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN a.table_name = 'invoices' THEN 'deleted' ELSE 'orders_deleted' END,
    a.id::text, a.changed_at, split_part(a.changed_by,'::',1),
    coalesce(a.before_data->>'customer', a.before_data->>'customer_name',''),
    split_part(a.changed_by,'::',2), a.action,
    r.source_id IS NOT NULL
  FROM public.audit_log a LEFT JOIN public.deleted_audit_reviews r
    ON r.source = 'audit_log' AND r.source_id = a.id::text
  WHERE a.action = 'DELETE' AND a.table_name IN ('invoices','orders')
  UNION ALL
  SELECT 'highrisk', a.id::text, a.created_at, coalesce(a.user_name,'system'),
    coalesce(substring(a.detail FROM '(?i)Customer:[[:space:]]*([^|]+)'),''), '', a.action,
    r.source_id IS NOT NULL
  FROM public.agent_logs a LEFT JOIN public.deleted_audit_reviews r
    ON r.source = 'agent_logs' AND r.source_id = a.id::text
  WHERE a.action IN ('ADMIN_EDIT_GRATIS_APPROVED','INVOICE_DELETED','REPAIR_GRATIS_REJECTED','INVOICE_EDITED');
$$;
REVOKE ALL ON FUNCTION public.deleted_audit_rows() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_deleted_audit(
  p_kind text DEFAULT 'deleted', p_archived boolean DEFAULT false,
  p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_customer text DEFAULT '',
  p_actor text DEFAULT '', p_action text DEFAULT '', p_reason text DEFAULT '', p_page integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT public.can_manage_deleted_audit() THEN
    RAISE EXCEPTION 'Hanya Owner aktif dapat membaca Deleted Audit' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('deleted','orders_deleted','gratis','highrisk') OR p_archived IS NULL
    OR p_page IS NULL OR p_page < 1 OR p_page > 1000000 OR p_from > p_to THEN
    RAISE EXCEPTION 'Filter audit tidak valid' USING ERRCODE = '22023';
  END IF;
  WITH scoped AS MATERIALIZED (
    SELECT * FROM public.deleted_audit_rows() r WHERE r.archived = p_archived
      AND (p_from IS NULL OR r.event_at >= (p_from::timestamp AT TIME ZONE 'Asia/Jakarta'))
      AND (p_to IS NULL OR r.event_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
      AND strpos(lower(r.customer), lower(coalesce(p_customer,''))) > 0
      AND strpos(lower(coalesce(r.actor,'')), lower(coalesce(p_actor,''))) > 0
  ), filtered AS (
    SELECT * FROM scoped r
    WHERE (r.kind = p_kind OR (p_kind = 'gratis' AND r.kind = 'highrisk' AND r.action = 'ADMIN_EDIT_GRATIS_APPROVED'))
      AND (coalesce(p_action,'') = '' OR r.action = p_action)
      AND (coalesce(p_reason,'') = '' OR r.reason = p_reason)
  ), page AS (
    SELECT kind, id, event_at FROM filtered ORDER BY event_at DESC, id DESC LIMIT 25 OFFSET ((p_page - 1) * 25)
  ), snapshots AS (
    SELECT p.event_at, p.id, to_jsonb(a) || jsonb_build_object('id',a.id::text) AS payload
      FROM page p JOIN public.audit_log a ON a.id = (jsonb_populate_record(NULL::public.audit_log,jsonb_build_object('id',p.id))).id WHERE p.kind IN ('deleted','orders_deleted')
    UNION ALL
    SELECT p.event_at, p.id, to_jsonb(a) || jsonb_build_object('id',a.id::text)
      FROM page p JOIN public.agent_logs a ON a.id = (jsonb_populate_record(NULL::public.agent_logs,jsonb_build_object('id',p.id))).id WHERE p.kind = 'highrisk'
  ) SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(payload ORDER BY event_at DESC, id DESC) FROM snapshots),'[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'counts', (SELECT jsonb_build_object(
      'deleted',count(*) FILTER (WHERE kind = 'deleted'),
      'orders_deleted',count(*) FILTER (WHERE kind = 'orders_deleted'),
      'gratis',count(*) FILTER (WHERE kind = 'highrisk' AND action = 'ADMIN_EDIT_GRATIS_APPROVED'),
      'highrisk',count(*) FILTER (WHERE kind = 'highrisk')) FROM scoped)
  ) INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.list_deleted_audit(text,boolean,date,date,text,text,text,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_deleted_audit(text,boolean,date,date,text,text,text,text,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.manage_deleted_audit(
  p_source text, p_ids text[], p_operation text, p_request_id uuid, p_confirmation text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  ids text[]; matched integer; archived_count integer; affected integer;
  receipt public.deleted_audit_events%ROWTYPE;
BEGIN
  IF NOT public.can_manage_deleted_audit() THEN
    RAISE EXCEPTION 'Hanya Owner aktif dapat mengelola Deleted Audit' USING ERRCODE = '42501';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('audit_log','agent_logs') OR p_operation IS NULL
    OR p_operation NOT IN ('archive','unarchive','delete') OR p_request_id IS NULL
    OR coalesce(cardinality(p_ids),0) NOT BETWEEN 1 AND 100 OR array_position(p_ids,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Pilihan audit tidak valid (maksimal 100)' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO ids FROM unnest(p_ids) x;
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE x = '' OR x <> btrim(x)) THEN
    RAISE EXCEPTION 'ID audit tidak valid' USING ERRCODE = '22023';
  END IF;
  IF p_operation = 'delete' AND p_confirmation IS DISTINCT FROM ('HAPUS ' || cardinality(ids)) THEN
    RAISE EXCEPTION 'Konfirmasi jumlah hapus tidak sesuai' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
  SELECT * INTO receipt FROM public.deleted_audit_events WHERE request_id = p_request_id;
  IF FOUND THEN
    IF receipt.actor_id <> (SELECT auth.uid()) OR receipt.source <> p_source
      OR receipt.source_ids <> ids OR receipt.operation <> p_operation THEN
      RAISE EXCEPTION 'ID tindakan dipakai untuk pilihan berbeda' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('affected',receipt.affected,'replayed',true);
  END IF;
  -- Lock source rows: concurrent operations/retention cannot silently change the batch.
  IF p_source = 'audit_log' THEN
    PERFORM a.id FROM unnest(ids) x JOIN public.audit_log a
      ON a.id = (jsonb_populate_record(NULL::public.audit_log,jsonb_build_object('id',x))).id
      WHERE a.id::text = x ORDER BY a.id FOR UPDATE OF a;
    SELECT count(*), count(*) FILTER (WHERE r.source_id IS NOT NULL) INTO matched, archived_count
      FROM unnest(ids) x JOIN public.audit_log a
        ON a.id = (jsonb_populate_record(NULL::public.audit_log,jsonb_build_object('id',x))).id
      LEFT JOIN public.deleted_audit_reviews r ON r.source = p_source AND r.source_id = a.id::text
      WHERE a.id::text = x AND a.action = 'DELETE' AND a.table_name IN ('invoices','orders');
  ELSE
    PERFORM a.id FROM unnest(ids) x JOIN public.agent_logs a
      ON a.id = (jsonb_populate_record(NULL::public.agent_logs,jsonb_build_object('id',x))).id
      WHERE a.id::text = x ORDER BY a.id FOR UPDATE OF a;
    SELECT count(*), count(*) FILTER (WHERE r.source_id IS NOT NULL) INTO matched, archived_count
      FROM unnest(ids) x JOIN public.agent_logs a
        ON a.id = (jsonb_populate_record(NULL::public.agent_logs,jsonb_build_object('id',x))).id
      LEFT JOIN public.deleted_audit_reviews r ON r.source = p_source AND r.source_id = a.id::text
      WHERE a.id::text = x AND a.action IN ('ADMIN_EDIT_GRATIS_APPROVED','INVOICE_DELETED','REPAIR_GRATIS_REJECTED','INVOICE_EDITED');
  END IF;
  IF matched <> cardinality(ids) OR (p_operation = 'archive' AND archived_count <> 0)
    OR (p_operation IN ('unarchive','delete') AND archived_count <> matched) THEN
    RAISE EXCEPTION 'Pilihan audit berubah. Refresh dan periksa kembali sebelum melanjutkan' USING ERRCODE = 'PT409';
  END IF;
  IF p_operation = 'archive' THEN
    INSERT INTO public.deleted_audit_reviews(source, source_id, reviewed_by)
      SELECT p_source, x, (SELECT auth.uid()) FROM unnest(ids) x;
  ELSIF p_operation = 'unarchive' THEN
    DELETE FROM public.deleted_audit_reviews WHERE source = p_source AND source_id = ANY(ids);
  ELSIF p_source = 'audit_log' THEN
    DELETE FROM public.audit_log a USING unnest(ids) x
      WHERE a.id = (jsonb_populate_record(NULL::public.audit_log,jsonb_build_object('id',x))).id;
  ELSE
    DELETE FROM public.agent_logs a USING unnest(ids) x
      WHERE a.id = (jsonb_populate_record(NULL::public.agent_logs,jsonb_build_object('id',x))).id;
  END IF;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> cardinality(ids) THEN
    RAISE EXCEPTION 'Jumlah audit berubah. Refresh sebelum melanjutkan' USING ERRCODE = 'PT409';
  END IF;
  INSERT INTO public.deleted_audit_events(request_id,source,source_ids,operation,affected,actor_id)
    VALUES(p_request_id,p_source,ids,p_operation,affected,(SELECT auth.uid()));
  RETURN jsonb_build_object('affected',affected,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.manage_deleted_audit(text,text[],text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_deleted_audit(text,text[],text,uuid,text) TO authenticated;

-- Retention and explicit purge both remove orphaned review markers.
CREATE OR REPLACE FUNCTION public.cleanup_deleted_audit_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.deleted_audit_reviews WHERE source = TG_TABLE_NAME AND source_id = OLD.id::text;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.cleanup_deleted_audit_review() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS deleted_audit_review_cleanup ON public.audit_log;
CREATE TRIGGER deleted_audit_review_cleanup AFTER DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_deleted_audit_review();
DROP TRIGGER IF EXISTS deleted_audit_review_cleanup ON public.agent_logs;
CREATE TRIGGER deleted_audit_review_cleanup AFTER DELETE ON public.agent_logs
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_deleted_audit_review();
COMMIT;
