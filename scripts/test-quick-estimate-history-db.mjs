import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const migration = await readFile(new URL('../migrations/251_quick_estimate_history.sql', import.meta.url), 'utf8');
const cleaningMigration = await readFile(new URL('../migrations/252_quick_estimate_cleaning_category.sql', import.meta.url), 'utf8');
const uid = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const offerId = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

try {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY, role text, active boolean);
    INSERT INTO auth.users VALUES ('${uid(1)}'),('${uid(2)}'),('${uid(3)}'),('${uid(4)}');
    INSERT INTO public.user_profiles VALUES
      ('${uid(1)}','Owner',true),('${uid(2)}','Admin',true),
      ('${uid(3)}','Finance',true),('${uid(4)}','Admin',false);
  `);
  await db.exec(migration);
  await db.exec(cleaningMigration);

  const actAs = async n => db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub', '${n ? uid(n) : ''}', false); SET ROLE authenticated;`);
  const reset = async () => db.exec('RESET ROLE;');
  const insert = async (id, user, category = 'install') => db.query(
    'INSERT INTO public.quick_estimate_history(id,user_id,category,customer_name,payload) VALUES ($1,$2,$3,$4,$5::jsonb)',
    [offerId(id), uid(user), category, `Pelanggan ${id}`, JSON.stringify({ customer: `Pelanggan ${id}` })],
  );

  await actAs(1);
  for (let id = 1; id <= 6; id++) await insert(id, 1);
  let rows = (await db.query("SELECT id FROM public.quick_estimate_history WHERE category='install' ORDER BY updated_at DESC")).rows;
  assert.equal(rows.length, 5, 'only five latest offers should remain');
  assert.ok(!rows.some(row => row.id === offerId(1)), 'the oldest offer should be trimmed');
  await insert(7, 1, 'pipe');
  assert.equal((await db.query("SELECT count(*)::int AS count FROM public.quick_estimate_history WHERE category='pipe'")).rows[0].count, 1);
  await insert(12, 1, 'otherService');
  for (let id = 13; id <= 18; id++) await insert(id, 1, 'cleaning');
  assert.equal((await db.query("SELECT count(*)::int AS count FROM public.quick_estimate_history WHERE category='cleaning'")).rows[0].count, 5);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM public.quick_estimate_history WHERE category='otherService'")).rows[0].count, 1);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM public.quick_estimate_history WHERE category='install'")).rows[0].count, 5);
  await db.query('UPDATE public.quick_estimate_history SET customer_name=$1 WHERE id=$2', ['Revisi', offerId(6)]);
  assert.equal((await db.query('SELECT customer_name FROM public.quick_estimate_history WHERE id=$1', [offerId(6)])).rows[0].customer_name, 'Revisi');
  assert.equal((await db.query('SELECT revision FROM public.quick_estimate_history WHERE id=$1', [offerId(6)])).rows[0].revision, 2);
  const stale = await db.query('UPDATE public.quick_estimate_history SET customer_name=$1 WHERE id=$2 AND revision=$3', ['Penimpa stale', offerId(6), 1]);
  assert.equal(stale.affectedRows, 0, 'stale revision must not overwrite the saved offer');
  await assert.rejects(db.query('UPDATE public.quick_estimate_history SET category=$1 WHERE id=$2', ['pipe', offerId(6)]), /permission denied|Identitas penawaran/);
  await reset();

  await actAs(2);
  assert.equal((await db.query('SELECT * FROM public.quick_estimate_history')).rows.length, 0, 'Admin cannot read Owner history');
  await insert(8, 2);
  assert.equal((await db.query('SELECT * FROM public.quick_estimate_history')).rows.length, 1, 'Admin can save own history');
  await assert.rejects(insert(9, 1), /row-level security/);
  await reset();

  await actAs(3);
  assert.equal((await db.query('SELECT * FROM public.quick_estimate_history')).rows.length, 0);
  await assert.rejects(insert(10, 3), /row-level security/);
  await reset();
  await actAs(4);
  await assert.rejects(insert(11, 4), /row-level security/);
  await reset();
  await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM public.quick_estimate_history'), /permission denied/);
  await reset();

  console.log('PASS: five-per-category retention including separate cleaning history, revision, Owner/Admin ownership, inactive/Finance/anon denial.');
} finally {
  await db.close();
}
