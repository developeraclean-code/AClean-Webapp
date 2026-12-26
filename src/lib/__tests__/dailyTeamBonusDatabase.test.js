import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

let db;
const owner = '00000000-0000-0000-0000-000000000001';
const jobs = [{id:'J1',invoiceId:'I1',revenue:800000,cost:0,costSource:'manual',materials:[]},{id:'J2',invoiceId:'I2',revenue:730000,cost:0,costSource:'manual',materials:[]}];
const args = ['2026-11-06',['Boim','Mulyadi'],JSON.stringify(jobs),null,50000];
const save = (values=args) => db.query('SELECT public.save_daily_team_bonus($1,$2,$3::jsonb,$4,$5) result',values);
const query = sql => db.query(sql);
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
 CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('test.role',true) $$;
 CREATE TABLE user_profiles (id uuid,name text); CREATE TABLE app_settings (key text PRIMARY KEY,value text);
 CREATE TABLE orders (id text PRIMARY KEY,date date,status text,service text,invoice_id text,is_team_split boolean,assigned_members text[],teknisi text,teknisi2 text,teknisi3 text,helper text,helper2 text,helper3 text);
 CREATE TABLE invoices (id text PRIMARY KEY,job_id text,status text,total numeric,materials_detail text DEFAULT '[]');
 CREATE TABLE order_bonuses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_id text,order_date date NOT NULL,bonus_type text NOT NULL,team_members text[] NOT NULL DEFAULT '{}',total_amount numeric NOT NULL DEFAULT 0,status text NOT NULL DEFAULT 'PENDING',paid_at timestamptz,gross_revenue numeric,material_cost numeric,material_cost_source text,created_by text,note text);
 ALTER TABLE order_bonuses ENABLE ROW LEVEL SECURITY; CREATE POLICY base ON order_bonuses TO authenticated USING (true) WITH CHECK (true);
 GRANT USAGE ON SCHEMA auth TO authenticated; GRANT ALL ON order_bonuses TO authenticated;
 INSERT INTO user_profiles VALUES ('${owner}','Owner');
 INSERT INTO invoices(id,job_id,status,total) VALUES ('I1','J1','PAID',800000),('I2','J2','PAID',730000);
 INSERT INTO orders(id,date,status,service,invoice_id,assigned_members) VALUES ('J1','2026-11-06','PAID','Cleaning','I1',ARRAY['Mulyadi','Boim']),('J2','2026-11-06','PAID','Repair','I2',ARRAY['Boim','Mulyadi']);
 SELECT set_config('test.uid','${owner}',false),set_config('test.role','Owner',false);`);
 await db.exec(await readFile(new URL('../../../migrations/269_daily_team_bonus_records.sql',import.meta.url),'utf8'));
});
afterAll(async()=>{ await db?.close(); });
describe('daily team bonus database guard',()=>{
 it('rejects wrong roles and direct ledger insertion',async()=>{
  for (const role of ['Teknisi','Helper','Finance','']) {
   await db.query("SELECT set_config('test.role',$1,false)",[role]);
   await expect(save()).rejects.toThrow(/Owner\/Admin/);
  }
  await query("SELECT set_config('test.role','Admin',false)");
  await expect(save([...args.slice(0,4),0])).rejects.toThrow(/Bonus berubah/);
  await query("SELECT set_config('test.role','Owner',false),set_config('test.uid','',false)");
  await expect(save()).rejects.toThrow(/Owner\/Admin/);
  await db.query("SELECT set_config('test.uid',$1,false)",[owner]);
  await query('SET ROLE authenticated');
  await expect(query("INSERT INTO order_bonuses(order_date,bonus_type,team_members,total_amount,daily_team_key,daily_team_jobs,daily_team_snapshot) VALUES ('2026-11-06','daily_team',ARRAY['Boim','Mulyadi'],50000,public.daily_team_members_key(ARRAY['Boim','Mulyadi']),ARRAY['J1','J2'],'{}'::jsonb)")).rejects.toThrow(/row-level security/);
  await query('RESET ROLE');
 });
 it('rejects invoice changes, missing jobs and incorrect tier',async()=>{
  await expect(save([...args.slice(0,4),100000])).rejects.toThrow(/Bonus berubah/);
  await expect(save([args[0],args[1],JSON.stringify([jobs[0]]),null,50000])).rejects.toThrow(/Daftar job tim berubah/);
  await query("UPDATE invoices SET total=810000 WHERE id='I1'");
  await expect(save()).rejects.toThrow(/Job\/invoice berubah/);
  await query("UPDATE invoices SET total=800000,materials_detail='[{\"nama\":\"Berubah\"}]' WHERE id='I1'");
  await expect(save()).rejects.toThrow(/Job\/invoice berubah/);
  await query("UPDATE invoices SET materials_detail='[]' WHERE id='I1'");
  await query("INSERT INTO app_settings VALUES ('daily_team_bonus_rules_v1','[]')");
  await expect(save()).rejects.toThrow(/Aturan bonus berubah/);
  await query("DELETE FROM app_settings WHERE key='daily_team_bonus_rules_v1'");
 });
 it('rejects a previously recorded freon bonus',async()=>{
  await query("INSERT INTO order_bonuses(order_id,order_date,bonus_type,status) VALUES ('J2','2026-11-06','freon','PENDING')");
  await expect(save()).rejects.toThrow(/Bonus freon sudah tercatat/);
  await query("UPDATE order_bonuses SET status='VOID' WHERE order_id='J2'");
 });
 it('saves once, replays identical requests, and rejects changed snapshots',async()=>{
  const first=(await save()).rows[0].result, replay=(await save()).rows[0].result;
  expect(first.replayed).toBe(false); expect(replay).toEqual({id:first.id,replayed:true});
  const changed=jobs.map(j=>({...j})); changed[0].cost=1;
  await expect(save([args[0],args[1],JSON.stringify(changed),null,50000])).rejects.toThrow(/sudah tercatat/);
  expect((await query("SELECT count(*)::int AS n FROM order_bonuses WHERE bonus_type='daily_team'")).rows[0].n).toBe(1);
 });
 it('blocks subsequent freon and prevents editing stored group amounts',async()=>{
  await expect(query("INSERT INTO order_bonuses(order_id,order_date,bonus_type) VALUES ('J1','2026-11-06','freon')")).rejects.toThrow(/tercakup bonus omzet grup/);
  await expect(query("UPDATE order_bonuses SET total_amount=100000 WHERE bonus_type='daily_team'")).rejects.toThrow(/tidak dapat diedit/);
  await query("SELECT set_config('test.role','Admin',false)");
  await expect(query("UPDATE order_bonuses SET status='PAID',paid_at=now() WHERE bonus_type='daily_team'")).rejects.toThrow(/Owner\/Finance/);
  await query("SELECT set_config('test.role','Owner',false)");
  await query("UPDATE order_bonuses SET status='PAID',paid_at=now() WHERE bonus_type='daily_team'");
  await expect(query("UPDATE order_bonuses SET status='PENDING',paid_at=NULL WHERE bonus_type='daily_team'")).rejects.toThrow(/tidak valid/);
  await query('SET ROLE authenticated');
  const deleted=await query("DELETE FROM order_bonuses WHERE bonus_type='daily_team' RETURNING id");
  expect(deleted.rows).toHaveLength(0);
  await query('RESET ROLE');
  await query("UPDATE order_bonuses SET status='VOID' WHERE bonus_type='daily_team'");
  await expect(query("UPDATE order_bonuses SET status='PENDING' WHERE bonus_type='daily_team'")).rejects.toThrow(/tidak valid/);
  await expect(query("INSERT INTO order_bonuses(order_id,order_date,bonus_type) VALUES ('J1','2026-11-06','freon')")).rejects.toThrow(/tercakup bonus omzet grup/);
  await query("INSERT INTO orders(id,date,status,service,invoice_id,assigned_members) VALUES ('J3','2026-11-06','PAID','Repair',NULL,ARRAY['Mulyadi','Boim'])");
  await expect(query("INSERT INTO order_bonuses(order_id,order_date,bonus_type) VALUES ('J3','2026-11-06','freon')")).rejects.toThrow(/tercakup bonus omzet grup/);
 });
});
