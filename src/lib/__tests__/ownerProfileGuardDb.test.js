import { it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

it("protects Owner on direct Data API writes and preserves permitted crew status updates", async () => {
  const db = new PGlite();
  try {
    const sql = await readFile(new URL("../../../migrations/274_protect_owner_profile.sql", import.meta.url), "utf8");
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('test.uid')::uuid $$;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('test.role') $$;
      CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,role text,active boolean,name text,status text,updated_at timestamptz);
      GRANT USAGE ON SCHEMA public,auth TO authenticated;
      GRANT SELECT,INSERT,UPDATE,DELETE ON public.user_profiles TO authenticated;
      INSERT INTO user_profiles VALUES ('00000000-0000-4000-8000-000000000001','Owner',true,'Owner','active',now()),
        ('00000000-0000-4000-8000-000000000002','Admin',true,'Admin','active',now());
      SET test.uid='00000000-0000-4000-8000-000000000002'; SET test.role='authenticated';`);
    await db.exec(sql); await db.exec(sql);
    await db.exec("SET ROLE authenticated");
    for (const statement of [
      "UPDATE user_profiles SET role='Helper' WHERE role='Owner'",
      "UPDATE user_profiles SET active=false WHERE role='Owner'",
      "UPDATE user_profiles SET name='changed' WHERE role='Owner'",
      "DELETE FROM user_profiles WHERE role='Owner'"
    ]) await expect(db.exec(statement)).rejects.toMatchObject({code:"42501"});
    await db.exec("UPDATE user_profiles SET status='active' WHERE role='Owner'");
    await db.exec("SET test.uid='00000000-0000-4000-8000-000000000001'; UPDATE user_profiles SET name='Updated' WHERE role='Owner'");
    expect((await db.query("SELECT name,active FROM user_profiles WHERE role='Owner'")).rows).toEqual([{name:"Updated",active:true}]);
  } finally { await db.close(); }
});
