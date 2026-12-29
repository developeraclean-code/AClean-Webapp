// Isolated PostgreSQL/WASM. No network, credentials, or production mutations.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const agentType = process.env.AUDIT_AGENT_ID_TYPE === 'bigint' ? 'bigint' : 'uuid';
const agentId = n => agentType === 'bigint' ? String(n) : uid(n);
const uid = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
let checks = 0;
const equal = (a,b) => { assert.deepEqual(a,b); checks++; };
const denied = async (promise, code) => { await assert.rejects(promise, e => e.code === code); checks++; };
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE user_profiles(id uuid PRIMARY KEY, role text, active boolean);
    INSERT INTO user_profiles VALUES ('${uid(1)}','Owner',true),('${uid(2)}','Admin',true),
      ('${uid(3)}','Finance',true),('${uid(4)}','Teknisi',true),('${uid(5)}','Helper',true),('${uid(6)}','Owner',false);
    CREATE TABLE audit_log(id bigint PRIMARY KEY, table_name text, row_id text, action text,
      changed_by text, changed_at timestamptz, before_data jsonb, after_data jsonb, diff_keys text[]);
    CREATE TABLE agent_logs(id ${agentType} PRIMARY KEY, action text, user_name text, created_at timestamptz, detail text, status text);
    CREATE TABLE invoices(id text PRIMARY KEY, total integer);
    CREATE TABLE orders(id text PRIMARY KEY, status text);
    CREATE TABLE invoice_payments(id text PRIMARY KEY, amount integer);
    INSERT INTO invoices VALUES ('LIVE',100); INSERT INTO orders VALUES ('LIVE','PAID');
    INSERT INTO invoice_payments VALUES ('LIVE',100);
    INSERT INTO audit_log(id,table_name,row_id,action,changed_by,changed_at,before_data)
      SELECT n,'invoices','INV-'||n,'DELETE','Owner::MANUAL_DELETE','2026-12-28 17:00:00+00',
      jsonb_build_object('id','INV-'||n,'customer','Customer '||n,'total',100) FROM generate_series(1,531) n;
    INSERT INTO audit_log VALUES (9007199254740993,'orders','ORD','DELETE','Admin','2026-12-29 16:59:59+00',
      '{"id":"ORD","customer":"Customer 100%"}',NULL,NULL),
      (600,'invoices','INV-U','UPDATE','Admin','2026-12-29 17:00:00+00','{}',NULL,NULL),
      (601,'expenses','EXP','DELETE','Admin','2026-12-29 17:00:00+00','{}',NULL,NULL);
    INSERT INTO agent_logs VALUES ('${agentId(100)}','INVOICE_DELETED','Owner','2026-12-29 05:00:00+00','Customer: Tes | Invoice INV-1','WARNING'),
      ('${agentId(101)}','ADMIN_EDIT_GRATIS_APPROVED','Admin','2026-12-29 05:00:00+00','Customer: Gratis | Alasan: Normal','WARNING'),
      ('${agentId(102)}','TECHNICAL','System','2026-12-29 05:00:00+00','Customer: Rahasia','SUCCESS');`);
  const migration = await readFile(new URL('../migrations/273_deleted_audit_review_and_purge.sql',import.meta.url),'utf8');
  await db.exec(migration); await db.exec(migration);
  const act = async (id,role='authenticated') => db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub','${id || ''}',false); SET ROLE ${role};`);
  const list = async (kind='deleted', archived=false, from=null, to=null, customer='', actor='', action='', reason='', page=1) =>
    (await db.query('SELECT public.list_deleted_audit($1,$2,$3,$4,$5,$6,$7,$8,$9) r', [kind,archived,from,to,customer,actor,action,reason,page])).rows[0].r;
  const manage = async (ids, operation, source='audit_log', key=randomUUID(), confirmation='') =>
    (await db.query('SELECT public.manage_deleted_audit($1,$2,$3,$4,$5) r',[source,ids,operation,key,confirmation])).rows[0].r;
  for (const n of [2,3,4,5,6,7,null]) {
    await act(n ? uid(n) : null);
    await denied(list(),'42501'); await denied(manage(['1'],'archive'),'42501');
    equal((await db.query('SELECT * FROM deleted_audit_reviews')).rows,[]);
    equal((await db.query('SELECT * FROM deleted_audit_events')).rows,[]);
  }
  await act(null,'anon'); await denied(list(),'42501'); await denied(manage(['1'],'archive'),'42501');
  await act(null,'service_role'); await denied(list(),'42501');
  await act(uid(1));
  const first = await list(); equal(first.total,531); equal(first.rows.length,25);
  equal(first.counts,{deleted:531,orders_deleted:1,highrisk:2,gratis:1});
  equal((await list('deleted',false,null,null,'','','','',22)).rows.length,6);
  equal((await list('orders_deleted')).rows[0].id,'9007199254740993');
  equal((await list('deleted',false,'2026-12-29','2026-12-29')).total,531);
  equal((await list('deleted',false,'2026-12-30','2026-12-30')).total,0);
  equal((await list('orders_deleted',false,'2026-12-29','2026-12-29','100%')).total,1);
  equal((await list('orders_deleted',false,null,null,'100_')).total,0);
  equal((await list('gratis',false,null,null,'gratis','admin')).total,1);
  equal((await list('deleted',false,null,null,'','','','MANUAL_DELETE')).total,531);
  await denied(list('deleted',false,'2026-12-30','2026-12-29'),'22023');
  await denied(list(null),'22023');
  await denied(list('deleted',false,null,null,'','','','',0),'22023');
  await denied(manage(['1'],'delete','audit_log',randomUUID(),'HAPUS 1'),'PT409');
  for (const ids of [[],[null],Array(101).fill('1')]) await denied(manage(ids,'archive'),'22023');
  await denied(manage(['1'],'archive','orders'),'22023');
  await denied(manage(['1'],'typo'),'22023');
  await denied(manage(['1','600'],'archive'),'PT409'); // reject whole batch, including valid ID
  await denied(manage(['601'],'archive'),'PT409');
  await denied(manage(['01'],'archive'),'PT409');
  await denied(manage([' 1'],'archive'),'22023');
  equal((await list('deleted',true)).total,0);
  const key = randomUUID();
  equal(await manage(['1','2','2'],'archive','audit_log',key),{affected:2,replayed:false});
  equal(await manage(['2','1'],'archive','audit_log',key),{affected:2,replayed:true});
  await denied(manage(['3'],'archive','audit_log',key),'22023');
  equal((await list()).total,529); equal((await list('deleted',true)).total,2);
  equal((await list('deleted',true)).rows[0].before_data.total,100);
  await denied(manage(['1'],'archive'),'PT409');
  equal((await manage(['1'],'unarchive')).affected,1);
  await denied(manage(['1'],'unarchive'),'PT409');
  await manage(['1'],'archive');
  await denied(manage(['1','2'],'delete','audit_log',randomUUID(),'HAPUS 1'),'22023');
  const purgeKey = randomUUID();
  equal(await manage(['1','2'],'delete','audit_log',purgeKey,'HAPUS 2'),{affected:2,replayed:false});
  equal(await manage(['1','2'],'delete','audit_log',purgeKey,'HAPUS 2'),{affected:2,replayed:true});
  equal((await list('deleted',true)).total,0);
  equal((await db.query('SELECT * FROM deleted_audit_reviews')).rows.length,0);
  await denied(db.query("INSERT INTO deleted_audit_reviews VALUES ('audit_log','3',now(),$1)",[uid(1)]),'42501');
  await denied(db.query('DELETE FROM deleted_audit_events'),'42501');
  await denied(db.query('SELECT * FROM public.deleted_audit_rows()'),'42501');
  await manage([agentId(100)],'archive','agent_logs');
  await manage([agentId(100)],'delete','agent_logs',randomUUID(),'HAPUS 1');
  await denied(manage([agentId(102)],'archive','agent_logs'),'PT409');
  await manage(['3'],'archive');
  // Ordinary source retention must remove the review marker; it must not leave growing orphan rows.
  await db.exec('RESET ROLE; DELETE FROM audit_log WHERE id=3;');
  equal((await db.query('SELECT * FROM deleted_audit_reviews')).rows.length,0);
  equal((await db.query('SELECT * FROM invoices')).rows,[{id:'LIVE',total:100}]);
  equal((await db.query('SELECT * FROM orders')).rows,[{id:'LIVE',status:'PAID'}]);
  equal((await db.query('SELECT * FROM invoice_payments')).rows,[{id:'LIVE',amount:100}]);
  equal((await db.query('SELECT count(*)::int n FROM agent_logs WHERE action=\'TECHNICAL\'')).rows[0].n,1);
  equal((await db.query('SELECT count(*)::int n FROM audit_log WHERE id IN (600,601)')).rows[0].n,2);
  equal((await db.query("SELECT count(*)::int n FROM deleted_audit_events WHERE operation='delete'")).rows[0].n,2);
  // A UUID request cannot impersonate another Owner's successful receipt.
  await db.exec(`INSERT INTO user_profiles VALUES ('${uid(8)}','Owner',true)`);
  await act(uid(8));
  await denied(manage(['1','2'],'delete','audit_log',purgeKey,'HAPUS 2'),'22023');
  // Review/unarchive transactions serialize on source-row locks (real multi-session check is a deployment gate).
  console.log(`PASS ${checks} assertions: role/RLS/grants, repeated migration, >500 paging, WIB filters, precise IDs, archive/undo, scoped purge, receipts/replay, retention cleanup, untouched business data`);
} finally { await db.close(); }
