import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const fixture = vi.hoisted(() => ({ db: null }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => fixture.db }));
vi.mock("../../../api/sentry-init.js", () => ({ initSentry() {} }));
import handler from "../../../api/[route].js";
import { signAppToken } from "../../../api/_auth.js";

const actor = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const current = { id: "JOB-NOW", customer: "Customer", customer_id: "C1", phone: "628123456789", address: "Site", date: "2026-12-08", teknisi: "Ari", status: "CONFIRMED" };
const older = { ...current, id: "JOB-OLD", date: "2025-01-01", teknisi: "Budi" };
function makeDb(profile) {
  const tables = { user_profiles: profile ? [{ id: actor, ...profile }] : [], orders: [current, older], customers: [{ id: "C1", phone: current.phone, address: current.address }], maintenance_clients: [], maintenance_logs: [], service_reports: [] };
  return { from(table) {
    let items = [...tables[table]], from = 0, to = Infinity;
    return { select() { return this; }, eq(k, v) { items = items.filter(x => x[k] === v); return this; }, is(k, v) { items = items.filter(x => (x[k] ?? null) === v); return this; }, in(k, v) { items = items.filter(x => v.includes(x[k])); return this; }, order(k) { items.sort((a, b) => String(a[k]).localeCompare(String(b[k]))); return this; }, range(a, b) { from = a; to = b; return this; }, limit(n) { to = n - 1; return this; }, then(resolve) { return Promise.resolve({ data: items.slice(from, to + 1), error: null }).then(resolve); } };
  } };
}
const response = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; }, end() { return this; } });
const request = token => ({ method: "POST", query: { route: "customer-job-history" }, headers: token ? { "x-internal-token": token } : {}, body: { jobId: current.id } });
beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://db.invalid");
  vi.stubEnv("SUPABASE_SERVICE_KEY", "service-key-fixture");
  vi.stubEnv("INTERNAL_API_SECRET", "history-test-signing-secret");
  fixture.db = makeDb({ name: "Ari", role: "Teknisi", active: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("protected customer History route", () => {
  it("rejects missing, tampered and machine-only credentials before exposing History", async () => {
    for (const token of [null, "fake.fake.fake", "history-test-signing-secret"]) {
      const res = response(); await handler(request(token), res);
      expect([400, 401, 403]).toContain(res.code);
      expect(res.body.history).toBeUndefined();
    }
  });
  it("checks the current profile and assignment even when a valid token has a stale role", async () => {
    const token = signAppToken({ userId: actor, role: "Owner", name: "Old Name" });
    const allowed = response(); await handler(request(token), allowed);
    expect(allowed.code).toBe(200);
    expect(allowed.body.history.map(x => x.id)).toEqual(["JOB-OLD"]);
    expect(allowed.headers["Cache-Control"]).toBe("private, no-store");
    fixture.db = makeDb({ name: "Other", role: "Teknisi", active: true });
    const unassigned = response(); await handler(request(token), unassigned);
    expect(unassigned.code).toBe(404);
    fixture.db = makeDb({ name: "Ari", role: "Teknisi", active: false });
    const inactive = response(); await handler(request(token), inactive);
    expect(inactive.code).toBe(403);
  });
});
