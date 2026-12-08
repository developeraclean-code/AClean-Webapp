import { describe, it, expect } from "vitest";
import { loadJobHistory } from "../../../api/_customer-job-history.js";

const actor = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const job = { id: "JOB-NOW", customer: "Customer", customer_id: "C1", phone: "628123456789", address: "Jalan Satu", date: "2026-12-08", teknisi: "Ari", status: "CONFIRMED" };
const old = { ...job, id: "JOB-OLD", date: "2025-01-01", teknisi: "Budi", status: "COMPLETED" };
function dbFor(overrides = {}) {
  const data = { user_profiles: [{ id: actor, name: "Ari", role: "Teknisi", active: true }], orders: [job, old], customers: [{ id: "C1", phone: job.phone, address: job.address }], maintenance_clients: [], maintenance_logs: [], service_reports: [{ id: "R1", job_id: old.id, units: [{ tipe: "Split" }], submitted_at: "2025-01-01" }], ...overrides };
  return { from(table) {
    let found = [...(data[table] || [])]; let from = 0; let to = Infinity;
    const query = { select() { return this; }, eq(k, v) { found = found.filter(x => x[k] === v); return this; }, is(k, v) { found = found.filter(x => (x[k] ?? null) === v); return this; }, in(k, v) { found = found.filter(x => v.includes(x[k])); return this; }, order(k) { found.sort((a, b) => String(a[k]).localeCompare(String(b[k]))); return this; }, range(a, b) { from = a; to = b; return this; }, limit(n) { to = n - 1; return this; }, then(resolve) { return Promise.resolve({ data: found.slice(from, to + 1), error: null }).then(resolve); } };
    return query;
  } };
}

describe("customer job history", () => {
  it("loads old jobs and reports by customer ID even when another technician did the work", async () => {
    const result = await loadJobHistory(dbFor(), actor, job.id);
    expect(result.status).toBe(200);
    expect(result.history.map(x => x.id)).toEqual([old.id]);
    expect(result.history[0].unit_detail).toEqual([{ tipe: "Split" }]);
  });
  it("rejects inactive and unrelated staff", async () => {
    expect((await loadJobHistory(dbFor({ user_profiles: [{ id: actor, name: "Ari", role: "Teknisi", active: false }] }), actor, job.id)).status).toBe(403);
    expect((await loadJobHistory(dbFor({ user_profiles: [{ id: actor, name: "Other", role: "Teknisi", active: true }] }), actor, job.id)).status).toBe(404);
    expect((await loadJobHistory(dbFor(), "", job.id)).status).toBe(400);
  });
  it("includes only unambiguous legacy phone and address, never another linked customer", async () => {
    const legacy = { ...old, id: "LEGACY", customer_id: null, maintenance_client_id: null, phone: "08123456789" };
    const other = { ...old, id: "OTHER", customer_id: "C2" };
    const wrongAddress = { ...legacy, id: "WRONG", address: "Jalan Dua" };
    const result = await loadJobHistory(dbFor({ orders: [job, old, legacy, other, wrongAddress] }), actor, job.id);
    expect(result.history.map(x => x.id).sort()).toEqual(["JOB-OLD", "LEGACY"]);
    const ambiguous = await loadJobHistory(dbFor({ orders: [job, legacy], customers: [{ id: "C1", phone: job.phone, address: job.address }, { id: "C2", phone: job.phone, address: job.address }] }), actor, job.id);
    expect(ambiguous.history).toEqual([]);
  });
  it("includes maintenance contract jobs and standalone logs without mixing another site or duplicating a job", async () => {
    const contract = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const otherContract = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const current = { ...job, customer_id: null, maintenance_client_id: contract };
    const contractJob = { ...old, customer_id: null, maintenance_client_id: contract };
    const result = await loadJobHistory(dbFor({ orders: [current, contractJob, { ...old, id: "WRONG", customer_id: null, maintenance_client_id: otherContract }], maintenance_clients: [{ id: contract, customer_id: "C1" }], maintenance_logs: [
      { id: "L1", client_id: contract, order_id: old.id, service_date: "2025-01-01" },
      { id: "L2", client_id: contract, order_id: null, service_date: "2024-01-01", service_type: "Cleaning", description: "Catatan" },
      { id: "L3", client_id: otherContract, service_date: "2024-01-01" },
    ] }), actor, job.id);
    expect(result.history.map(x => x.id)).toEqual(["JOB-OLD", "log:L2"]);
    expect(result.history[1].catatan).toBe("Catatan");
  });
  it("fails closed when contract and customer disagree or identity is unknown", async () => {
    const contract = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    expect((await loadJobHistory(dbFor({ orders: [{ ...job, maintenance_client_id: contract }], maintenance_clients: [{ id: contract, customer_id: "C2" }] }), actor, job.id)).status).toBe(409);
    expect((await loadJobHistory(dbFor({ orders: [{ ...job, customer_id: null }], customers: [] }), actor, job.id)).status).toBe(409);
  });
  it("paginates old jobs and fails rather than inventing an empty result on database errors", async () => {
    const many = Array.from({ length: 215 }, (_, i) => ({ ...old, id: `OLD-${String(i).padStart(3, "0")}` }));
    const result = await loadJobHistory(dbFor({ orders: [job, ...many] }), actor, job.id);
    expect(result.history).toHaveLength(215);
    const broken = { from() { return { select() { return this; }, eq() { return this; }, limit() { return Promise.resolve({ data: null, error: { message: "offline" } }); } }; } };
    await expect(loadJobHistory(broken, actor, job.id)).rejects.toThrow("History database query failed");
  });

  it("does not guess a maintenance location when a customer has multiple contracts", async () => {
    const one = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const two = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const result = await loadJobHistory(dbFor({
      orders: [job, { ...old, maintenance_client_id: one }, { ...old, id: "SITE-TWO", maintenance_client_id: two }],
      maintenance_clients: [{ id: one, customer_id: "C1" }, { id: two, customer_id: "C1" }],
    }), actor, job.id);
    expect(result.history).toEqual([]);
    expect(result.warning).toMatch(/lokasi maintenance/);
  });

  it.each(["Owner", "Admin", "Finance"])("permits active %s to view a job without field assignment", async role => {
    const result = await loadJobHistory(dbFor({ user_profiles: [{ id: actor, name: "Office", role, active: true }] }), actor, job.id);
    expect(result.status).toBe(200);
    expect(result.history.map(x => x.id)).toEqual([old.id]);
  });
  it.each(["Teknisi", "Helper"])("keeps old team history available for an assigned %s", async role => {
    const current = { ...job, teknisi: "Other", assigned_members: ["Ari"] };
    const result = await loadJobHistory(dbFor({ user_profiles: [{ id: actor, name: "Ari", role, active: true }], orders: [current, old] }), actor, job.id);
    expect(result.status).toBe(200);
    expect(result.history.map(x => x.id)).toEqual([old.id]);
  });
  it.each(["Teknisi", "Helper"])("removes History access immediately when %s is no longer assigned", async role => {
    const current = { ...job, teknisi: "Other", assigned_members: [] };
    const result = await loadJobHistory(dbFor({ user_profiles: [{ id: actor, name: "Ari", role, active: true }], orders: [current, old] }), actor, job.id);
    expect(result.status).toBe(404);
  });
  it.each([null, "", "unknown", "Owner "])("fails closed for an unsupported or absent role %s", async role => {
    const result = await loadJobHistory(dbFor({ user_profiles: [{ id: actor, name: "Ari", role, active: true }] }), actor, job.id);
    expect(result.status).toBe(403);
  });
  it("denies access to accounts with no profile even when their name matches a field assignment", async () => {
    expect((await loadJobHistory(dbFor({ user_profiles: [] }), actor, job.id)).status).toBe(403);
  });

});
