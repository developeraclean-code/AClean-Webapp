import { afterAll, beforeAll, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

let db;
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated,anon;
  CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'') $$;
  CREATE TABLE public.user_profiles(id text PRIMARY KEY, role text, active boolean);
  INSERT INTO public.user_profiles VALUES ('owner','Owner',true),('finance','Finance',true),('inactive','Owner',false);
  CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_catalog AS $$ SELECT role FROM public.user_profiles WHERE id=auth.uid() AND active IS TRUE $$;
  CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
  ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
  GRANT SELECT,INSERT,UPDATE,DELETE ON public.app_settings TO authenticated,anon;
  CREATE POLICY baseline_read ON public.app_settings FOR SELECT TO authenticated,anon USING (true);
  CREATE POLICY baseline_write ON public.app_settings FOR ALL TO authenticated USING (true) WITH CHECK (true);
  INSERT INTO public.app_settings VALUES ('unrelated','ok');`);
 await db.exec(await readFile(new URL('../../../migrations/261_daily_team_bonus_owner_guard.sql',import.meta.url),'utf8'));
});
afterAll(async()=>{await db?.close();});
async function asUser(id) { await db.exec(`RESET ROLE; SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${id}',false);`); }
it('allows an active Owner to create and modify the protected setting',async()=>{
 await asUser('owner');
 await db.exec("INSERT INTO public.app_settings VALUES ('daily_team_bonus_rules_v1','one')");
 const result=await db.query("UPDATE public.app_settings SET value='two' WHERE key='daily_team_bonus_rules_v1' RETURNING value");
 expect(result.rows).toEqual([{value:'two'}]);
});
it('allows staff to read but prevents changing, renaming into, or deleting the key',async()=>{
 await asUser('finance');
 expect((await db.query("SELECT value FROM public.app_settings WHERE key='daily_team_bonus_rules_v1'")).rows).toEqual([{value:'two'}]);
 expect((await db.query("UPDATE public.app_settings SET value='bad' WHERE key='daily_team_bonus_rules_v1' RETURNING key")).rows).toEqual([]);
 expect((await db.query("DELETE FROM public.app_settings WHERE key='daily_team_bonus_rules_v1' RETURNING key")).rows).toEqual([]);
 await expect(db.query("UPDATE public.app_settings SET key='daily_team_bonus_rules_v1' WHERE key='unrelated'")).rejects.toThrow();
 expect((await db.query("UPDATE public.app_settings SET value='still allowed' WHERE key='unrelated' RETURNING value")).rows).toEqual([{value:'still allowed'}]);
});
it('rejects inactive or missing profiles and does not grant anonymous execution',async()=>{
 for (const id of ['inactive','missing']) { await asUser(id); expect((await db.query("UPDATE public.app_settings SET value='bad' WHERE key='daily_team_bonus_rules_v1' RETURNING key")).rows).toEqual([]); }
 await db.exec('RESET ROLE; SET ROLE anon');
 await expect(db.query('SELECT public.daily_bonus_rules_guard_ready()')).rejects.toThrow();
});
