import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const uid = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const sql = await readFile(new URL('../migrations/262_shared_keep_notes.sql', import.meta.url), 'utf8');
try {
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY, name text, role text, active boolean);
    INSERT INTO public.user_profiles VALUES ('${uid(1)}','Owner','Owner',true), ('${uid(2)}','Admin','Admin',true), ('${uid(3)}','Finance','Finance',true), ('${uid(4)}','Inactive','Admin',false);
    CREATE FUNCTION public.can_access_schedule_note_blocks() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = (SELECT auth.uid()) AND active IS TRUE AND role IN ('Owner','Admin')) $$;
    REVOKE ALL ON FUNCTION public.can_access_schedule_note_blocks() FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.can_access_schedule_note_blocks() TO authenticated;`);
  await db.exec(sql); await db.exec(sql);
  const act = async id => db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub','${id || ''}',false); SET ROLE authenticated;`);
  const save = (id, body, version, mutation) => db.query('SELECT public.save_keep_note($1,$2::jsonb,$3,$4) AS result', [id, JSON.stringify(body), version, mutation]);
  const id = randomUUID(), firstMutation = randomUUID();
  await act(uid(1));
  assert.equal((await save(id, {title:'A'}, 0, firstMutation)).rows[0].result.row.version, 1);
  assert.equal((await save(id, {title:'A'}, 0, firstMutation)).rows[0].result.replayed, true);
  await assert.rejects(save(id, {title:'B'}, 0, firstMutation), /isi berbeda/);
  await act(uid(2));
  assert.equal((await db.query('SELECT * FROM public.keep_notes')).rows.length, 1);
  assert.equal((await save(id, {title:'B'}, 1, randomUUID())).rows[0].result.row.version, 2);
  await act(uid(1));
  await assert.rejects(save(id, {title:'stale'}, 1, randomUUID()), /pengguna lain/);
  for (let v = 2; v <= 8; v++) await save(id, {title:`version ${v}`}, v, randomUUID());
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.keep_note_history')).rows[0].n, 5);
  await assert.rejects(db.query('UPDATE public.keep_notes SET version=1'), /permission denied/);
  await act(uid(3)); assert.equal((await db.query('SELECT * FROM public.keep_notes')).rows.length, 0);
  await assert.rejects(save(id, {title:'finance'}, 9, randomUUID()), /Owner\/Admin/);
  await act(uid(4)); assert.equal((await db.query('SELECT * FROM public.keep_notes')).rows.length, 0);
  await act(null); assert.equal((await db.query('SELECT * FROM public.keep_notes')).rows.length, 0);
  const deletionSql = await readFile(new URL('../migrations/266_keep_delete_tombstone.sql', import.meta.url), 'utf8');
  await db.exec('RESET ROLE'); await db.exec(deletionSql); await db.exec(deletionSql);
  // Exercise both ERRCODE spellings and ensure unrelated functions are untouched.
  await db.exec(`CREATE FUNCTION public.approve_invoice_atomic(text,timestamptz) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Invoice berubah' USING ERRCODE='40001'; END $$;
    CREATE FUNCTION public.unrelated_serialization_fixture() RETURNS void LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'unrelated' USING ERRCODE='40001'; END $$;`);
  const metadata = () => db.query(`SELECT oid,proowner,proacl,prosecdef,proconfig FROM pg_proc
    WHERE pronamespace='public'::regnamespace AND proname IN ('save_keep_note','delete_keep_note','guard_deleted_keep_note','approve_invoice_atomic') ORDER BY oid`);
  const before = await metadata();
  const conflictSql = await readFile(new URL('../migrations/272_business_conflict_no_transaction_retry.sql', import.meta.url), 'utf8');
  await db.exec(conflictSql); await db.exec(conflictSql);
  assert.deepEqual((await metadata()).rows, before.rows);
  const conflict = promise => assert.rejects(promise, error => error.code === 'PT409');
  await conflict(db.query('SELECT public.approve_invoice_atomic(NULL,NULL)'));
  await assert.rejects(db.query('SELECT public.unrelated_serialization_fixture()'), error => error.code === '40001');
  const remove = (noteId, version) => db.query('SELECT public.delete_keep_note($1,$2) AS result', [noteId, version]);
  await act(uid(3)); await assert.rejects(remove(id, 9), /Owner\/Admin/);
  await act(uid(1)); await assert.rejects(remove(id, 9), /Sampah/);
  await save(id, {title:'Hapus', section:'trash'}, 9, randomUUID());
  await conflict(remove(id, 9));
  assert.equal((await remove(id, 10)).rows[0].result.row.body.section, 'deleted');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.keep_note_history WHERE note_id=$1', [id])).rows[0].n, 0);
  await conflict(save(id, {title:'stale'}, 10, randomUUID()));
  await conflict(save(id, {title:'revived'}, 11, randomUUID()));
  await conflict(save(randomUUID(), {title:'missing'}, 1, randomUUID()));
  await conflict(remove(randomUUID(), 1));
  console.log('PASS: role, save/replay, PT409 conflicts, unchanged ACL/security, idempotent migration, deletion and anti-resurrect');
} finally { await db.close(); }
