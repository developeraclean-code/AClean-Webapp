// PostgreSQL fixture only. No network, production data or secret credentials.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const oldMigration = readFileSync('migrations/186_workflow_hardening_and_performance.sql', 'utf8');
const start = oldMigration.indexOf('CREATE OR REPLACE FUNCTION public.link_order_maintenance_atomic(');
const end = oldMigration.indexOf('-- ── C. Finance', start);
if (start < 0 || end < 0) throw new Error('Fixture function not found');
const patch = readFileSync('migrations/259_maintenance_link_role_guard.sql', 'utf8');
const id = '11111111-1111-1111-1111-111111111111';
const count = async sql => Number((await db.query(sql)).rows[0].n);
async function role(role, appRole) {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('test.auth_role',$1,false), set_config('test.app_role',$2,false)", [role, appRole || '']);
  await db.exec(`SET ROLE ${role}`);
}
async function denied(roleName, appRole, reason) {
  await role(roleName, appRole);
  await assert.rejects(db.query('SELECT public.link_order_maintenance_atomic($1,$2,false,$3)', ['JOB-TEST', id, 'fixture']), reason);
  await db.exec('RESET ROLE');
  assert.equal(await count("SELECT count(*)::int n FROM orders WHERE maintenance_client_id IS NOT NULL"), 0);
  assert.equal(await count("SELECT count(*)::int n FROM invoices WHERE maintenance_client_id IS NOT NULL"), 0);
}
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.auth_role',true),'') $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.app_role',true),'') $$;
    CREATE TABLE public.user_profiles(id uuid, name text);
    CREATE TABLE public.maintenance_clients(id uuid PRIMARY KEY);
    CREATE TABLE public.orders(id text PRIMARY KEY, maintenance_client_id uuid, last_changed_by text, is_team_split bool, job_group_id text);
    CREATE TABLE public.invoices(id text PRIMARY KEY, job_id text, maintenance_client_id uuid, last_changed_by text, pdf_url text, pdf_generated_at timestamptz, status text);
    INSERT INTO public.maintenance_clients VALUES ('${id}');
    INSERT INTO public.orders VALUES ('JOB-TEST',NULL,NULL,false,NULL);
    INSERT INTO public.invoices VALUES ('INV-TEST','JOB-TEST',NULL,NULL,NULL,NULL,'UNPAID');`);
  await db.exec(oldMigration.slice(start, end));
  // Simulate the overly broad default grants actually observed on the target.
  await db.exec('GRANT EXECUTE ON FUNCTION public.link_order_maintenance_atomic(text,uuid,boolean,text) TO PUBLIC, anon');
  await db.exec(patch); await db.exec(patch);
  await denied('anon', null, /permission denied/i);
  await denied('authenticated', null, /Akses link maintenance ditolak/);
  await denied('authenticated', 'Helper', /Akses link maintenance ditolak/);
  await denied('authenticated', 'Teknisi', /Akses link maintenance ditolak/);
  for (const [roleName, appRole] of [['authenticated','Owner'], ['authenticated','Admin'], ['service_role',null]]) {
    await role(roleName, appRole);
    const result = await db.query('SELECT public.link_order_maintenance_atomic($1,$2,false,$3) result', ['JOB-TEST', id, 'fixture']);
    assert.equal(result.rows[0].result.invoice_linked, 1);
    await db.exec('RESET ROLE');
    assert.equal(await count('SELECT count(*)::int n FROM invoices WHERE maintenance_client_id IS NOT NULL'), 1);
    await db.exec('UPDATE invoices SET maintenance_client_id=NULL; UPDATE orders SET maintenance_client_id=NULL');
  }
  // Refuse unexpected installed definitions instead of replacing newer behavior.
  await db.exec(`CREATE OR REPLACE FUNCTION public.link_order_maintenance_atomic(p_order_id text,p_client_id uuid,p_force_relink boolean DEFAULT false,p_actor_name text DEFAULT NULL)
    RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT '{}'::jsonb $$`);
  await assert.rejects(db.exec(patch), /guard has changed/);
  await db.exec('ROLLBACK');
  const drift = await db.query("SELECT prosrc FROM pg_proc WHERE oid='public.link_order_maintenance_atomic(text,uuid,boolean,text)'::regprocedure");
  assert.match(drift.rows[0].prosrc, /SELECT '\{\}'::jsonb/);
  console.log('PASS anon, no-profile, helper and teknisi denied; Owner, Admin and service role succeed; migration repeatable; drift rejected; no production writes');
} finally { await db.close(); }
