import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../migrations/250_shared_weekly_schedule_notes.sql', import.meta.url), 'utf8');
const planningMigration = await readFile(new URL('../migrations/253_schedule_note_planning_confirmation.sql', import.meta.url), 'utf8');
const reviewMigration = await readFile(new URL('../migrations/254_schedule_note_shared_review_and_withdrawal.sql', import.meta.url), 'utf8');
const slotClaimFixMigration = await readFile(new URL('../migrations/255_order_slot_claim_time_arguments.sql', import.meta.url), 'utf8');
const db = new PGlite();
const uid = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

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
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY, name text, role text, active boolean);
    INSERT INTO public.user_profiles VALUES
      ('${uid(1)}', 'Owner Fixture', 'Owner', true),
      ('${uid(2)}', 'Admin Satu', 'Admin', true),
      ('${uid(3)}', 'Admin Dua', 'Admin', true),
      ('${uid(4)}', 'Finance Fixture', 'Finance', true),
      ('${uid(5)}', 'Admin Nonaktif', 'Admin', false),
      ('${uid(6)}', 'Teknisi QA', 'Teknisi', true);
  `);
  await db.exec(migration);
  await db.exec(migration); // Production already has this table and RPC; reapplying must preserve rows.
  await db.exec(`
    CREATE TABLE public.orders (
      id text PRIMARY KEY, customer text, phone text, address text, area text,
      service text, type text, units integer, teknisi text, helper text,
      date date, time time, time_end time, status text, team_slot text,
      notes text, source text, dispatch boolean NOT NULL DEFAULT false,
      dispatch_at timestamptz, invoice_id text, project_id uuid, parent_job_id text,
      last_changed_by text
    );
    GRANT SELECT ON public.orders TO authenticated;
    CREATE TABLE public.service_reports(job_id text);
    CREATE TABLE public.invoices(job_id text);
    CREATE TABLE public.technician_schedule(order_id text, status text);
    CREATE TABLE public.slot_claims(order_id text);
    CREATE FUNCTION public.try_claim_teknisi_slot(text, date, text, text, text)
    RETURNS boolean LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO public.slot_claims(order_id) VALUES ($3);
      RETURN true;
    END $$;
    REVOKE ALL ON FUNCTION public.try_claim_teknisi_slot(text,date,text,text,text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.try_claim_teknisi_slot(text,date,text,text,text) TO authenticated, service_role;
    CREATE FUNCTION public.create_order_workflow_atomic(jsonb, boolean, text, text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
    DECLARE ord public.orders%ROWTYPE; slot_ok boolean;
    BEGIN
      IF $2 THEN RAISE EXCEPTION 'schedule notes must not auto-dispatch'; END IF;
      INSERT INTO public.orders(id,customer,phone,address,area,service,type,units,teknisi,helper,date,time,time_end,status,team_slot,notes,source,dispatch)
      VALUES($1->>'id',$1->>'customer',$1->>'phone',$1->>'address',$1->>'area',$1->>'service',$1->>'type',($1->>'units')::integer,
        $1->>'teknisi',$1->>'helper',($1->>'date')::date,($1->>'time')::time,($1->>'time_end')::time,'CONFIRMED',$1->>'team_slot',$1->>'notes',$1->>'source',false)
      RETURNING * INTO ord;
      SELECT public.try_claim_teknisi_slot(ord.teknisi,ord.date,ord.id,ord.time,ord.time_end) INTO slot_ok;
      IF slot_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Slot teknisi tidak tersedia'; END IF;
      RETURN jsonb_build_object('order',to_jsonb(ord),'customer',NULL,'replayed',false);
    END $$;
    REVOKE ALL ON FUNCTION public.create_order_workflow_atomic(jsonb,boolean,text,text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.create_order_workflow_atomic(jsonb,boolean,text,text) TO authenticated, service_role;
  `);
  await db.exec(planningMigration);
  await db.exec(planningMigration); // Production already has these columns; reapplying must be safe.
  await db.exec(reviewMigration);
  await db.exec(reviewMigration);

  const actAs = async id => db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub', '${id || ''}', false); SET ROLE authenticated;`);
  const reset = async () => db.exec('RESET ROLE;');

  const preFixOrder = { id: 'JOB-SN-TYPE-CHECK', customer: 'Pelanggan QA', phone: '628123456789',
    address: 'Alamat QA blok A', service: 'Install', units: 3, teknisi: 'Teknisi QA',
    date: '2026-11-24', time: '09:00', time_end: '16:30', team_slot: 'Team 01', source: 'schedule_note' };
  await actAs(uid(1));
  await assert.rejects(
    db.query('SELECT public.create_order_workflow_atomic($1::jsonb,false,$2,$3)',
      [JSON.stringify(preFixOrder), 'Owner Fixture', 'schedule-note:type-check']),
    /try_claim_teknisi_slot.*does not exist/,
    'the old time arguments must reproduce the reported database error',
  );
  await reset();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.orders WHERE id='JOB-SN-TYPE-CHECK'")).rows[0].n, 0,
    'failed RPC must roll back its order');
  await db.exec(slotClaimFixMigration);
  await db.exec(slotClaimFixMigration);
  const fixedDefinition = (await db.query("SELECT pg_get_functiondef('public.create_order_workflow_atomic(jsonb,boolean,text,text)'::regprocedure) AS definition")).rows[0].definition;
  assert.match(fixedDefinition, /ord\.time::text, ord\.time_end::text/, 'migration must cast both time arguments');
  assert.equal((await db.query("SELECT has_function_privilege('anon','public.create_order_workflow_atomic(jsonb,boolean,text,text)','EXECUTE') AS allowed")).rows[0].allowed, false,
    'migration must preserve the anonymous EXECUTE denial');
  assert.equal((await db.query("SELECT has_function_privilege('authenticated','public.create_order_workflow_atomic(jsonb,boolean,text,text)','EXECUTE') AS allowed")).rows[0].allowed, true,
    'migration must preserve authenticated EXECUTE');

  const save = async ({ id = '2026-11-23-team-1', actor = 1, expected = 0, name = 'Team 1', text = 'Jam 9: Pelanggan / 628123456789 / Cleaning', mutation = crypto.randomUUID(), deleted = false, date = '2026-11-23', week = '2026-11-23' } = {}) => {
    await actAs(uid(actor));
    try {
      const result = await db.query(`SELECT public.save_schedule_note_block($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result`, [id, week, date, name, text, 0, expected, mutation, deleted]);
      return result.rows[0].result;
    } finally { await reset(); }
  };
  const firstMutation = crypto.randomUUID();
  const first = await save({ mutation: firstMutation });
  assert.equal(first.row.version, 1, 'initial note should persist with version 1');
  assert.equal(first.row.updated_by, 'Owner Fixture');
  const replay = await save({ expected: 0, mutation: firstMutation });
  assert.equal(replay.replayed, true, 'retry with same mutation should be idempotent');
  assert.equal(replay.row.version, 1);
  await assert.rejects(save({ mutation: firstMutation, text: 'payload berbeda' }), /digunakan untuk perubahan yang berbeda/);

  await actAs(uid(2));
  await assert.rejects(
    db.query(`SELECT public.save_schedule_note_block($1,$2,$3,$4,$5,$6,$7,$8,$9)`, ['2026-11-23-team-1', '2026-11-23', '2026-11-23', 'Team 1', 'admin dua stale', 0, 0, crypto.randomUUID(), false]),
    /diubah oleh/,
    'stale second admin must not overwrite the first admin',
  );
  await reset();
  const second = await save({ actor: 3, expected: 1, text: 'Perubahan Admin Dua', name: 'Team Operasional' });
  assert.equal(second.row.version, 2);
  assert.equal(second.row.updated_by, 'Admin Dua');

  await actAs(uid(1));
  const read = await db.query('SELECT id, content, version FROM public.schedule_note_blocks');
  assert.equal(read.rows[0].content, 'Perubahan Admin Dua');
  await reset();

  await actAs(uid(4));
  assert.equal((await db.query('SELECT * FROM public.schedule_note_blocks')).rows.length, 0, 'Finance must not read schedule notes');
  await assert.rejects(db.query(`SELECT public.save_schedule_note_block('x','2026-11-23','2026-11-23','T','x',0,0,gen_random_uuid(),false)`), /Hanya Owner\/Admin/);
  await reset();
  await actAs(uid(5));
  await assert.rejects(db.query(`SELECT public.save_schedule_note_block('x','2026-11-23','2026-11-23','T','x',0,0,gen_random_uuid(),false)`), /Hanya Owner\/Admin/);
  await reset();
  await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM public.schedule_note_blocks'), /permission denied/);
  await reset();

  await assert.rejects(save({ id: 'bad-date', date: '2026-11-29', week: '2026-11-23' }), /Data catatan jadwal tidak valid/);
  await assert.rejects(save({ id: 'too-long', text: 'x'.repeat(30001) }), /Data catatan jadwal tidak valid/);
  const tombstone = await save({ expected: 2, deleted: true });
  assert.equal(tombstone.row.is_deleted, true, 'deletion should be a retained soft-delete row');
  assert.equal(tombstone.row.version, 3);

  await save({ id: '2026-11-24-team-1', date: '2026-11-24', expected: 0, text: 'Jam 9: Pelanggan QA / Cleaning / 628123456789 / Alamat QA' });
  const job = (id, time) => ({ id, customer: 'Pelanggan QA', phone: '628123456789', address: 'Alamat QA blok A',
    area: '', service: 'Cleaning', type: 'AC Split 0.5-1PK', units: 1, teknisi: 'Teknisi QA', helper: null,
    date: '2026-11-24', time, time_end: time === '09:00' ? '10:30' : '12:30', team_slot: 'Team 01', notes: 'Job QA' });
  await actAs(uid(1));
  const confirmed = await db.query('SELECT public.confirm_schedule_note_team($1,$2,$3,$4) AS result', [
    '2026-11-24-team-1', 1, [job('JOB-SN-QA-1', '09:00'), job('JOB-SN-QA-2', '11:00')], 'Owner Fixture',
  ]);
  const confirmation = confirmed.rows[0].result;
  assert.equal(confirmation.orders.length, 2, 'confirm creates every valid job in the team');
  assert.equal(confirmation.already_confirmed, false);
  assert.equal(confirmation.note.planning_order_ids.length, 2);
  assert.equal(confirmation.note.version, 2, 'confirmation advances the note version');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.orders WHERE source='schedule_note' AND status='CONFIRMED' AND dispatch=false")).rows[0].n, 2);
  await reset();
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.slot_claims')).rows[0].n, 2,
    'both confirmed jobs must reserve a technician slot');

  await actAs(uid(3));
  const replayedConfirmation = await db.query('SELECT public.confirm_schedule_note_team($1,$2,$3,$4) AS result', [
    '2026-11-24-team-1', 1, [job('JOB-SN-RETRY-1', '09:00'), job('JOB-SN-RETRY-2', '11:00')], 'Admin Dua',
  ]);
  assert.equal(replayedConfirmation.rows[0].result.already_confirmed, true, 'second admin loads existing order IDs instead of inserting duplicates');
  assert.deepEqual(replayedConfirmation.rows[0].result.order_ids, confirmation.order_ids);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.orders WHERE source='schedule_note'")).rows[0].n, 2);
  await assert.rejects(
    db.query("SELECT public.save_schedule_note_block($1,$2,$3,$4,$5,$6,$7,$8,$9)", ['2026-11-24-team-1','2026-11-23','2026-11-24','Team 1','Jam 10: edit setelah dibuat',0,2,crypto.randomUUID(),false]),
    /sudah menjadi Planning Order/,
    'confirmed schedule groups must be edited through Planning Order',
  );
  await reset();

  const beforeInvalidBatch = (await db.query('SELECT count(*)::int AS n FROM public.orders')).rows[0].n;
  await save({ id: '2026-11-25-team-1', date: '2026-11-25', expected: 0, text: 'Jam 9: Pelanggan QA / Cleaning / 628123456789 / Alamat QA' });
  await actAs(uid(1));
  await assert.rejects(
    db.query('SELECT public.confirm_schedule_note_team($1,$2,$3,$4)', [
      '2026-11-25-team-1', 1, [job('JOB-SN-ROLLBACK-1', '09:00'), { ...job('JOB-SN-ROLLBACK-2', '11:00'), teknisi: '' }], 'Owner Fixture',
    ]),
    /belum lengkap atau tidak valid/,
    'one invalid job must reject the complete team batch',
  );
  await reset();
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.orders')).rows[0].n, beforeInvalidBatch, 'failed batches leave no partial orders');

  const sharedId = '2026-11-26-team-2';
  await save({ id: sharedId, date: '2026-11-26', text: 'Jam 9: Pelanggan QA / Cleaning 1 unit / Alamat QA blok A' });
  await actAs(uid(1));
  const reviewed = await db.query('SELECT public.save_schedule_note_review_rows($1,$2,$3) AS result', [
    sharedId, 1, { [`${sharedId}-0-sample`]: { customer: 'Pelanggan hasil koreksi', units: 1 } },
  ]);
  assert.equal(reviewed.rows[0].result.row.version, 2);
  await reset();
  await actAs(uid(3));
  const sharedRead = await db.query('SELECT review_rows, version FROM public.schedule_note_blocks WHERE id=$1', [sharedId]);
  assert.equal(sharedRead.rows[0].review_rows[`${sharedId}-0-sample`].customer, 'Pelanggan hasil koreksi', 'second admin sees saved corrections');
  await assert.rejects(db.query('SELECT public.save_schedule_note_review_rows($1,$2,$3)', [sharedId, 1, {}]), /berubah oleh admin lain/);
  await reset();
  await actAs(uid(4));
  await assert.rejects(db.query('SELECT public.save_schedule_note_review_rows($1,$2,$3)', [sharedId, 2, {}]), /Hanya Owner\/Admin/);
  await reset();

  const pendingJob = (id, time) => ({ ...job(id, time), date: '2026-11-26' });
  await actAs(uid(1));
  const pendingConfirmation = await db.query('SELECT public.confirm_schedule_note_team_pending($1,$2,$3,$4) AS result', [
    sharedId, 2, [pendingJob('JOB-SN-PENDING-1', '09:00'), pendingJob('JOB-SN-PENDING-2', '11:00')], 'Owner Fixture',
  ]);
  assert.deepEqual(pendingConfirmation.rows[0].result.orders.map(order => order.status), ['PENDING', 'PENDING']);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.orders WHERE source='schedule_note' AND status='PENDING'")).rows[0].n, 2);
  await reset();

  await db.exec("UPDATE public.orders SET status='CONFIRMED' WHERE id='JOB-SN-PENDING-2'");
  await actAs(uid(1));
  await assert.rejects(db.query('SELECT public.withdraw_schedule_note_team($1,$2)', [sharedId, 3]), /sudah diproses/);
  await reset();
  assert.equal((await db.query("SELECT status FROM public.orders WHERE id='JOB-SN-PENDING-1'")).rows[0].status, 'PENDING', 'failed OFF must not partially cancel');
  await db.exec("UPDATE public.orders SET status='PENDING' WHERE id='JOB-SN-PENDING-2'");
  await db.exec("UPDATE public.orders SET time='10:00' WHERE id='JOB-SN-PENDING-2'");
  await actAs(uid(1));
  await assert.rejects(db.query('SELECT public.withdraw_schedule_note_team($1,$2)', [sharedId, 3]), /sudah diproses/,
    'OFF must reject a Planning Order that was edited while still PENDING');
  await reset();
  await db.exec("UPDATE public.orders SET time='11:00' WHERE id='JOB-SN-PENDING-2'");
  await db.exec("INSERT INTO public.invoices(job_id) VALUES('JOB-SN-PENDING-2')");
  await actAs(uid(1));
  await assert.rejects(db.query('SELECT public.withdraw_schedule_note_team($1,$2)', [sharedId, 3]), /sudah diproses/);
  await reset();
  await db.exec("DELETE FROM public.invoices WHERE job_id='JOB-SN-PENDING-2'");
  await actAs(uid(1));
  const withdrawn = await db.query('SELECT public.withdraw_schedule_note_team($1,$2) AS result', [sharedId, 3]);
  assert.equal(withdrawn.rows[0].result.note.version, 4);
  assert.deepEqual(withdrawn.rows[0].result.orders.map(order => order.status), ['CANCELLED', 'CANCELLED']);
  const replayedWithdrawal = await db.query('SELECT public.withdraw_schedule_note_team($1,$2) AS result', [sharedId, 3]);
  assert.equal(replayedWithdrawal.rows[0].result.already_withdrawn, true);
  const reconfirmed = await db.query('SELECT public.confirm_schedule_note_team_pending($1,$2,$3,$4) AS result', [
    sharedId, 4, [pendingJob('JOB-SN-REON-1', '09:00'), pendingJob('JOB-SN-REON-2', '11:00')], 'Owner Fixture',
  ]);
  assert.deepEqual(reconfirmed.rows[0].result.orders.map(order => order.status), ['PENDING', 'PENDING'], 'OFF then ON creates new pending orders');
  assert.deepEqual(reconfirmed.rows[0].result.note.planning_order_ids, ['JOB-SN-REON-1', 'JOB-SN-REON-2']);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.orders WHERE id LIKE 'JOB-SN-PENDING-%' AND status='CANCELLED'")).rows[0].n, 2,
    'reconfirmation preserves cancelled order history');
  await reset();

  const legacyStatus = (await db.query("SELECT status FROM public.orders WHERE id='JOB-SN-QA-1'")).rows[0].status;
  assert.equal(legacyStatus, 'CONFIRMED', 'migration must not rewrite historical confirmations');

  const noteCountBeforeReapply = (await db.query('SELECT count(*)::int AS n FROM public.schedule_note_blocks')).rows[0].n;
  const orderCountBeforeReapply = (await db.query('SELECT count(*)::int AS n FROM public.orders')).rows[0].n;
  await db.exec(migration);
  await db.exec(planningMigration);
  await db.exec(reviewMigration);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.schedule_note_blocks')).rows[0].n, noteCountBeforeReapply);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.orders')).rows[0].n, orderCountBeforeReapply);

  console.log('PASS: slot-claim type regression, shared review corrections, role/version guards, PENDING team confirmation, safe atomic OFF, legacy preservation, and migration reapply.');
} finally {
  await db.close();
}
