import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

describe('automation setting migrations', () => {
  it('backfills real cron gates and enforces Material Harian OFF for staff', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        CREATE SCHEMA auth;
        CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('app.role',true) $$;
        CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('app.user_role',true) $$;
        CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
        CREATE TABLE public.teknisi_material_checkout(id integer PRIMARY KEY,teknisi_name text);
        INSERT INTO public.app_settings(key,value) VALUES
          ('cron_jobs','[{"id":3,"name":"Laporan Mingguan","active":true},{"id":4,"name":"Overdue Detection","active":true},{"id":99,"name":"Catatan"}]'),
          ('weekly_report_enabled','true'),('material_harian_teknisi_enabled','false');
      `);
      await db.exec(readFileSync(new URL('../../../migrations/263_connect_weekly_overdue_controls.sql', import.meta.url), 'utf8'));
      const rows = (await db.query('SELECT key,value FROM app_settings')).rows;
      const settings = Object.fromEntries(rows.map(row => [row.key, row.value]));
      const jobs = JSON.parse(settings.cron_jobs);
      expect(jobs.find(job => job.id === 3)).toMatchObject({ backendKey: 'weekly_report_enabled', active: true, time: '08:00' });
      expect(jobs.find(job => job.id === 4)).toMatchObject({ backendKey: 'overdue_detection_enabled', active: false, time: '17:00' });
      expect(jobs.find(job => job.id === 99)).toMatchObject({ name: 'Catatan' });
      expect(settings.overdue_detection_enabled).toBe('false');

      await db.exec(readFileSync(new URL('../../../migrations/264_material_harian_off_write_guard.sql', import.meta.url), 'utf8'));
      await db.exec("SELECT set_config('app.role','authenticated',false),set_config('app.user_role','Teknisi',false)");
      await expect(db.exec("INSERT INTO teknisi_material_checkout(id,teknisi_name) VALUES(1,'Staf')"))
        .rejects.toThrow('Material Harian untuk Teknisi/Helper sedang OFF');
      await db.exec("SELECT set_config('app.user_role','Admin',false)");
      await db.exec("INSERT INTO teknisi_material_checkout(id,teknisi_name) VALUES(2,'Staf')");
      await db.exec("SELECT set_config('app.user_role','Teknisi',false)");
      await db.exec("UPDATE app_settings SET value='true' WHERE key='material_harian_teknisi_enabled'");
      await db.exec("INSERT INTO teknisi_material_checkout(id,teknisi_name) VALUES(3,'Staf')");
      expect((await db.query('SELECT count(*)::integer AS count FROM teknisi_material_checkout')).rows[0].count).toBe(2);
    } finally {
      await db.close();
    }
  });
});
