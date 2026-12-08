-- Atomic maintenance history and follow-up creation for verified orders.
-- Legacy duplicates are not silently removed; index creation fails closed.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE UNIQUE INDEX IF NOT EXISTS idx_maintenance_logs_order_unit_260
  ON public.maintenance_logs(order_id,unit_id) WHERE order_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.maintenance_autolog_atomic_260(
  p_order_id text, p_order_updated_at timestamptz, p_report_units jsonb, p_report_updated_at timestamptz, p_rows jsonb, p_actor text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $fn$
DECLARE
  ord public.orders%ROWTYPE;
  report_units jsonb;
  report_updated_at timestamptz;
  unit_ids uuid[];
  expected_ids uuid[];
  existing_ids uuid[];
  entry jsonb;
  created_log public.maintenance_logs%ROWTYPE;
  issue text;
  created integer := 0;
  opened integer := 0;
  closed integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Akses autolog ditolak' USING ERRCODE='42501';
  END IF;
  IF nullif(btrim(p_order_id),'') IS NULL OR p_order_updated_at IS NULL OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_report_units) IS DISTINCT FROM 'array' OR p_report_updated_at IS NULL
    OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 200
    OR jsonb_array_length(p_rows) <> jsonb_array_length(p_report_units) THEN
    RAISE EXCEPTION 'Unit atau laporan tidak lengkap' USING ERRCODE='22023';
  END IF;
  SELECT * INTO ord FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND OR ord.maintenance_client_id IS NULL OR lower(coalesce(ord.service,''))='survey' OR ord.updated_at IS DISTINCT FROM p_order_updated_at THEN
    RAISE EXCEPTION 'Order maintenance tidak tersedia' USING ERRCODE='55000';
  END IF;
  SELECT r.units_json::jsonb,r.updated_at INTO report_units,report_updated_at FROM public.service_reports r
    WHERE r.job_id=ord.id AND r.status='VERIFIED' ORDER BY r.updated_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR report_units IS DISTINCT FROM p_report_units OR report_updated_at IS DISTINCT FROM p_report_updated_at THEN
    RAISE EXCEPTION 'Laporan berubah atau belum diverifikasi; muat ulang' USING ERRCODE='40001';
  END IF;
  SELECT array_agg((r->>'maint_unit_id')::uuid ORDER BY (r->>'maint_unit_id')::uuid) INTO expected_ids FROM jsonb_array_elements(report_units) r;
  SELECT array_agg((r->>'unit_id')::uuid ORDER BY (r->>'unit_id')::uuid) INTO unit_ids FROM jsonb_array_elements(p_rows) r;
  IF array_position(expected_ids,NULL) IS NOT NULL OR array_position(unit_ids,NULL) IS NOT NULL
    OR unit_ids IS DISTINCT FROM expected_ids
    OR cardinality(unit_ids) <> (SELECT count(DISTINCT id) FROM unnest(unit_ids) id) THEN
    RAISE EXCEPTION 'ID unit tidak lengkap, berbeda atau ganda' USING ERRCODE='22023';
  END IF;
  -- Stable lock order prevents concurrent jobs locking the same assets backwards.
  PERFORM u.id FROM public.maintenance_units u WHERE u.id=ANY(unit_ids) ORDER BY u.id FOR UPDATE;
  IF (SELECT count(*) FROM public.maintenance_units u WHERE u.id=ANY(unit_ids) AND u.client_id=ord.maintenance_client_id) <> cardinality(unit_ids) THEN
    RAISE EXCEPTION 'Unit bukan milik perusahaan order' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(l.unit_id ORDER BY l.unit_id) INTO existing_ids FROM public.maintenance_logs l WHERE l.order_id=ord.id;
  IF existing_ids IS NOT NULL THEN
    IF existing_ids = unit_ids THEN RETURN jsonb_build_object('skipped',true,'reason','sudah ter-log lengkap'); END IF;
    RETURN jsonb_build_object('skipped',true,'needs_manual_review',true,'reason','log lama berbeda; audit manual diperlukan');
  END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_rows) ORDER BY (value->>'unit_id')::uuid LOOP
    issue := nullif(entry->>'followup_issue','');
    IF issue IS NOT NULL AND issue NOT IN ('bocor_freon','kapasitor_rusak','kompresor_lemah','drain_tersumbat','pcb_rusak','filter_buntu','fan_motor_lemah','lainnya') THEN
      RAISE EXCEPTION 'Jenis temuan tidak valid' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.maintenance_logs(unit_id,client_id,service_date,service_type,service_category,technician,description,materials,measurements,photos,order_id,cost,created_by)
    VALUES ((entry->>'unit_id')::uuid,ord.maintenance_client_id,coalesce(ord.date,CURRENT_DATE),entry->>'service_type',entry->>'service_category',ord.teknisi,
      entry->>'description',coalesce(entry->'materials','[]'::jsonb),entry->'measurements',coalesce(entry->'photos','[]'::jsonb),ord.id,NULL,coalesce(nullif(p_actor,''),'auto-verify'))
    RETURNING * INTO created_log;
    created := created+1;
    IF issue IS NOT NULL THEN
      INSERT INTO public.maintenance_followups(unit_id,client_id,log_id,issue_type,description,found_date,found_by,status,priority)
      VALUES (created_log.unit_id,created_log.client_id,created_log.id,issue,created_log.description,created_log.service_date,created_log.technician,'open',
        CASE WHEN issue IN ('bocor_freon','kapasitor_rusak','kompresor_lemah','pcb_rusak') THEN 'high' ELSE 'normal' END);
      opened := opened+1;
    END IF;
  END LOOP;
  UPDATE public.maintenance_followups SET status='done',resolved_date=coalesce(ord.date,CURRENT_DATE),resolved_by=coalesce(ord.teknisi,'auto-verify'),
    resolution='Selesai via order '||ord.id||' (laporan terverifikasi)'
    WHERE order_id=ord.id AND status IN ('open','scheduled','in_progress');
  GET DIAGNOSTICS closed = ROW_COUNT;
  RETURN jsonb_build_object('created',created,'followups_created',opened,'followups_closed',closed);
END;
$fn$;
REVOKE ALL ON FUNCTION public.maintenance_autolog_atomic_260(text,timestamptz,jsonb,timestamptz,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maintenance_autolog_atomic_260(text,timestamptz,jsonb,timestamptz,jsonb,text) TO service_role;
COMMIT;
