import { createClient } from "@supabase/supabase-js";
import { isFieldOrderAssigned } from "../src/lib/fieldReportWorkflow.js";
import { validateAndNormalizePhone, buildPhoneVariants } from "./_validate.js";

const ORDER_FIELDS = "id,customer,customer_id,maintenance_client_id,phone,address,date,service,type,units,teknisi,helper,status";
const normAddress = value => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
const safeId = value => /^[a-zA-Z0-9_-]{1,100}$/.test(String(value || ""));
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ""));

async function rows(query) {
  const result = await query;
  if (result.error || !Array.isArray(result.data)) throw new Error("History database query failed");
  return result.data;
}
async function pages(build) {
  const result = [];
  for (let from = 0; ; from += 200) {
    const batch = await rows(build().order("id").range(from, from + 199));
    result.push(...batch);
    if (batch.length < 200) return result;
    if (from >= 9800) throw new Error("History exceeds safe limit");
  }
}

// Every query is anchored to a server-read job, never to a client-supplied customer.
export async function loadJobHistory(db, actorId, jobId) {
  if (!uuid(actorId) || !safeId(jobId)) return { status: 400, error: "Identitas job tidak valid" };
  const profiles = await rows(db.from("user_profiles").select("name,role,active").eq("id", actorId).limit(1));
  const profile = profiles[0];
  if (profile?.active !== true || !["Owner", "Admin", "Finance", "Teknisi", "Helper"].includes(profile.role)) return { status: 403, error: "Akses tidak tersedia" };
  const jobs = await rows(db.from("orders").select(`${ORDER_FIELDS},teknisi2,teknisi3,helper2,helper3,assigned_members`).eq("id", jobId).limit(1));
  const job = jobs[0];
  if (!job || (["Teknisi", "Helper"].includes(profile.role) && !isFieldOrderAssigned(job, profile.name))) return { status: 404, error: "Job tidak ditemukan atau tidak dapat diakses" };

  let customerId = job.customer_id || null;
  let contractId = job.maintenance_client_id || null;
  if (contractId) {
    const contracts = await rows(db.from("maintenance_clients").select("id,customer_id").eq("id", contractId).limit(1));
    if (!contracts[0] || (customerId && contracts[0].customer_id && customerId !== contracts[0].customer_id)) {
      return { status: 409, error: "Hubungan customer dan lokasi maintenance perlu diperiksa admin" };
    }
    customerId ||= contracts[0].customer_id || null;
  }

  // Legacy fallback is allowed only for one unambiguous customer at the exact site.
  const phone = validateAndNormalizePhone(job.phone);
  const address = normAddress(job.address);
  let legacySafe = false;
  let variants = [];
  if (phone && address) {
    variants = [...new Set([...buildPhoneVariants(phone), job.phone])];
    const candidates = await pages(() => db.from("customers").select("id,phone,address"));
    const matches = candidates.filter(c => validateAndNormalizePhone(c.phone) === phone && normAddress(c.address) === address);
    if (matches.length === 1 && (!customerId || matches[0].id === customerId)) {
      customerId ||= matches[0].id;
      legacySafe = true;
    }
  }
  if (!customerId && !contractId) return { status: 409, error: "Customer belum tertaut dengan pasti. Minta admin memeriksa data job." };
  // A customer can only imply a maintenance site when the relationship is unique.
  let ambiguousContracts = false;
  if (!contractId && customerId) {
    const linked = await pages(() => db.from("maintenance_clients").select("id,customer_id").eq("customer_id", customerId));
    if (linked.length === 1) contractId = linked[0].id;
    else if (linked.length > 1) ambiguousContracts = true;
  }

  const sources = [];
  if (customerId) sources.push(await pages(() => db.from("orders").select(ORDER_FIELDS).eq("customer_id", customerId)));
  if (contractId) sources.push(await pages(() => db.from("orders").select(ORDER_FIELDS).eq("maintenance_client_id", contractId)));
  if (legacySafe) sources.push(await pages(() => db.from("orders").select(ORDER_FIELDS).is("customer_id", null).is("maintenance_client_id", null).in("phone", variants)));
  const byId = new Map();
  for (const order of sources.flat()) {
    if (order.id === job.id || !order.date || order.date > job.date || String(order.status || "").toUpperCase() === "CANCELLED") continue;
    if (order.customer_id && order.customer_id !== customerId) continue;
    if (ambiguousContracts && order.maintenance_client_id) continue;
    if (order.maintenance_client_id && contractId && order.maintenance_client_id !== contractId) continue;
    if (!order.customer_id && !order.maintenance_client_id && (!legacySafe || validateAndNormalizePhone(order.phone) !== phone || normAddress(order.address) !== address)) continue;
    byId.set(order.id, order);
  }
  const orders = [...byId.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)));
  const reports = [];
  for (let start = 0; start < orders.length; start += 100) {
    const ids = orders.slice(start, start + 100).map(order => order.id);
    reports.push(...await pages(() => db.from("service_reports").select("id,job_id,units,materials_used,rekomendasi,catatan_global,foto_urls,status,submitted_at").in("job_id", ids)));
  }
  reports.sort((a, b) => String(b.submitted_at || "").localeCompare(String(a.submitted_at || "")));
  const reportsByJob = new Map();
  for (const report of reports) if (!reportsByJob.has(report.job_id)) reportsByJob.set(report.job_id, report);
  const history = orders.map(order => {
    const report = reportsByJob.get(order.id);
    return { id: order.id, date: order.date, service: order.service, type: order.type, units: order.units, teknisi: order.teknisi, status: order.status,
      unit_detail: Array.isArray(report?.units) ? report.units : [], rekomendasi: report?.rekomendasi || "", catatan: report?.catatan_global || "", foto_urls: Array.isArray(report?.foto_urls) ? report.foto_urls : [] };
  });
  if (contractId) {
    const logs = await pages(() => db.from("maintenance_logs").select("id,client_id,order_id,unit_id,service_date,service_type,technician,description").eq("client_id", contractId));
    const historyById = new Map(history.map(item => [item.id, item]));
    const groups = new Map();
    for (const log of logs) {
      if (!log.service_date || log.service_date > job.date || log.order_id === job.id) continue;
      const existing = historyById.get(log.order_id);
      if (existing) {
        if (!reportsByJob.has(log.order_id) && log.description) existing.catatan += `${existing.catatan ? "; " : ""}${log.description}`;
        continue;
      }
      const key = log.order_id || `log:${log.id}`;
      if (!groups.has(key)) groups.set(key, { id: key, date: log.service_date, service: log.service_type || "Maintenance", units: 0, teknisi: log.technician || "", status: "COMPLETED", unit_detail: [], catatan: "", foto_urls: [] });
      const item = groups.get(key);
      item.units++;
      if (log.description) item.catatan += `${item.catatan ? "; " : ""}${log.description}`;
    }
    history.push(...groups.values());
    history.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)));
  }
  return { status: 200, customer: { name: job.customer, address: job.address }, history, warning: !legacySafe || ambiguousContracts ? "Sebagian riwayat lama atau lokasi maintenance mungkin belum tertaut. Minta admin memeriksa data customer dan lokasi." : "" };
}

export async function customerJobHistory(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  res.setHeader("Cache-Control", "private, no-store");
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return res.status(503).json({ error: "Riwayat belum tersedia" });
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const result = await loadJobHistory(db, req.appClaims?.userId || req.authUser?.id, req.body?.jobId);
    return res.status(result.status).json(result.status === 200 ? { customer: result.customer, history: result.history, warning: result.warning } : { error: result.error });
  } catch {
    return res.status(503).json({ error: "Riwayat gagal dimuat. Coba lagi." });
  }
}
