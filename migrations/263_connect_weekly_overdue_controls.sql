-- DRAFT: BELUM DITERAPKAN. Jangan jalankan otomatis; uji staging dan review rilis terpisah.
-- Perubahan aplikasi terkait masih di worktree lokal dan belum menjadi bagian main.
-- Bind the two legacy display-only Cron Jobs rows to real scheduler gates.
-- Review actual production schema and migration history before applying.
BEGIN;
DO $$
DECLARE
  jobs jsonb;
  old_weekly jsonb;
  old_overdue jsonb;
  weekly_on boolean;
  overdue_on boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('aclean:automation_settings'));
  SELECT value::jsonb INTO jobs FROM public.app_settings WHERE key = 'cron_jobs' FOR UPDATE;
  jobs := coalesce(jobs, '[]'::jsonb);
  IF jsonb_typeof(jobs) <> 'array' THEN RAISE EXCEPTION 'cron_jobs harus berupa JSON array'; END IF;

  SELECT x INTO old_weekly FROM jsonb_array_elements(jobs) x
    WHERE x->>'backendKey' = 'weekly_report_enabled' OR x->>'id' = '3' LIMIT 1;
  SELECT x INTO old_overdue FROM jsonb_array_elements(jobs) x
    WHERE x->>'backendKey' = 'overdue_detection_enabled' OR x->>'id' = '4' LIMIT 1;

  INSERT INTO public.app_settings(key,value) VALUES
    ('weekly_report_enabled','false'), ('overdue_detection_enabled','false')
    ON CONFLICT(key) DO NOTHING;
  weekly_on := (SELECT value = 'true' FROM public.app_settings WHERE key = 'weekly_report_enabled')
    AND coalesce(old_weekly->>'active', 'true') <> 'false';
  overdue_on := (SELECT value = 'true' FROM public.app_settings WHERE key = 'overdue_detection_enabled')
    AND coalesce(old_overdue->>'active', 'true') <> 'false';

  SELECT coalesce(jsonb_agg(x ORDER BY n), '[]'::jsonb) INTO jobs
    FROM jsonb_array_elements(jobs) WITH ORDINALITY a(x,n)
    WHERE coalesce(x->>'id','') NOT IN ('3','4')
      AND coalesce(x->>'backendKey','') NOT IN ('weekly_report_enabled','overdue_detection_enabled');
  jobs := jobs || jsonb_build_array(
    jsonb_build_object('id',3,'name','Laporan Mingguan','icon','📅','time','08:00','days','Minggu',
      'backendKey','weekly_report_enabled','active',weekly_on,
      'task','Rekap mingguan order & pendapatan ke Owner via WA'),
    jsonb_build_object('id',4,'name','Overdue Detection','icon','🔔','time','17:00','days','Setiap Hari',
      'backendKey','overdue_detection_enabled','active',overdue_on,
      'task','Tandai invoice UNPAID melewati due date menjadi OVERDUE'));
  UPDATE public.app_settings SET value = CASE WHEN weekly_on THEN 'true' ELSE 'false' END
    WHERE key = 'weekly_report_enabled';
  UPDATE public.app_settings SET value = CASE WHEN overdue_on THEN 'true' ELSE 'false' END
    WHERE key = 'overdue_detection_enabled';
  INSERT INTO public.app_settings(key,value) VALUES('cron_jobs',jobs::text)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value;
END $$;
COMMIT;
