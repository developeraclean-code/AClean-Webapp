// Run after a fixture frontend build. The server uses only in-memory data.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright";
import sharp from "sharp";
import { createAppServer } from "../server/http-app.mjs";

const staticDir = process.argv[2];
assert(staticDir, "Pass the directory of a local fixture Vite build");
const token = "ptk_" + "a".repeat(40);
const key = "laporan/proj-JOB-A/sample.png";
const profile = { id: "00000000-0000-4000-8000-000000000011", name: "Staf Uji", role: "Owner", active: true };
const project = { id: "PROJECT-A", nama: "Proyek Uji", token_active: true, status: "BERJALAN" };
const report = { id: "A", project_id: project.id, order_id: "JOB-A", tanggal: "2026-12-30", pekerjaan: "Perawatan", foto_urls: [key] };
const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
Object.assign(process.env, { SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_KEY: "fixture", SUPABASE_ANON_KEY: "fixture",
  INTERNAL_API_SECRET: "local-fixture", R2_ACCOUNT_ID: "local", R2_ACCESS_KEY: "fixture", R2_SECRET_KEY: "fixture", R2_BUCKET_NAME: "test" });
const rows = { user_profiles: [profile], project_projects: [project], project_daily_reports: [report], project_documents: [], project_usage: [] };
globalThis.fetch = async input => {
  const url = new URL(input);
  if (url.host === "local.r2.cloudflarestorage.com" && url.pathname === "/test/" + key) return new Response(png);
  assert.equal(url.host, "db.invalid");
  if (url.pathname === "/auth/v1/user") return Response.json({ id: profile.id });
  if (url.pathname === "/rest/v1/rpc/rl_hit") return Response.json(1);
  const table = url.pathname.split("/").at(-1);
  assert.ok(Object.hasOwn(rows, table), "Unexpected fixture table " + table);
  return Response.json(rows[table]);
};
const { default: unifiedHandler } = await import("../api/[route].js");
const server = createAppServer({ unifiedHandler, staticDir });
server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  const base = "http://127.0.0.1:" + server.address().port;
  process.env.APP_URL = base;
  browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: base, serviceWorkers: "block" });
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto("/" + token);
  const photo = page.locator('img[src*="portal-foto"]').first();
  await photo.scrollIntoViewIfNeeded({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('img[src*="portal-foto"]')?.naturalWidth === 2);
  const src = await photo.getAttribute("src");
  await page.goto("/status/" + token);
  await page.locator('img[src*="portal-foto"]').first().waitFor();
  assert.equal(new URL(src, base).searchParams.get("key"), key);
  assert.ok(!src.includes(token));
  const jar = await context.cookies();
  assert.ok(jar.some(c => c.name.startsWith("aclean_portal_") && c.httpOnly && c.secure && c.path === "/api/portal-foto"));
  const anonymous = await browser.newContext({ baseURL: base });
  assert.equal((await anonymous.request.get(src)).status(), 404);
  const status = (url, options) => page.evaluate(async ([path, init]) => (await fetch(path, init)).status, [url, options]);
  project.token_active = false;
  assert.equal(await status(src), 403);
  const staffUrl = "/api/foto?" + new URLSearchParams({ key });
  assert.equal(await status(staffUrl), 401);
  const session = await status("/api/get-api-token", { method: "POST", headers: { authorization: "Bearer fixture" } });
  assert.equal(session, 200);
  assert.ok((await context.cookies()).some(c => c.name === "aclean_media" && c.httpOnly && c.secure && c.path === "/api/foto"));
  assert.equal(await page.evaluate(url => new Promise(resolve => {
    const img = new Image(); img.onload = () => resolve(img.naturalWidth); img.onerror = () => resolve(0); img.src = url;
  }), staffUrl), 2);
  profile.active = false;
  assert.equal(await status(staffUrl), 403);
  profile.active = true;
  assert.equal(await status("/api/get-api-token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "clear-media-session" }) }), 204);
  assert.equal(await status(staffUrl), 401);
  await page.route("**/api/m-portal?*", route => route.fulfill({ json: { client: { name: "Klien Uji" }, units: [], logs: [], followups: [], summary: {} } }));
  for (const prefix of ["/", "/m/", "/status/"]) {
    await page.goto(prefix + "mtk_" + "b".repeat(40));
    await page.getByText("Klien Uji").first().waitFor();
  }
  await page.route("**/api/customer-status?*", route => route.fulfill({ json: { customer_name: "Pelanggan Uji", orders: [], invoices: [], reports: [] } }));
  await page.route("**/api/customer-vouchers?*", route => route.fulfill({ json: { vouchers: [] } }));
  for (const prefix of ["/", "/status/"]) {
    await page.goto(prefix + "c".repeat(48));
    await page.getByText("Pelanggan Uji").first().waitFor();
  }
  console.log("PASS Chromium: portal baru dan lama, isolasi media, penonaktifan dan logout.");
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
