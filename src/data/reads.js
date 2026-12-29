// Pure Supabase read functions — tidak mengubah state, hanya return { data, error }.
// Caller (App.jsx) yang tangani error handling + state setter.
// LIMIT di-tune supaya page load cepat; reference tables tanpa limit.
// Kolom di-seleksi eksplisit (bukan SELECT *) untuk hemat egress.
import { ORDER_DONE_STATUSES } from "../constants/status.js";

const ORDER_COLS = "id,customer,customer_id,phone,address,area,service,type,units,teknisi,helper,date,time,time_end,status,notes,dispatch,dispatch_at,invoice_id,created_at,updated_at,teknisi_id,helper_id,teknisi2,helper2,teknisi3,helper3,assigned_members,source,team_slot,on_site_at,parent_job_id,is_multi_day,day_number,maintenance_client_id,maintenance_unit_ids,job_group_id,is_team_split,project_id";
export const fetchOrders = (supabase) =>
  supabase.from("orders")
    .select(ORDER_COLS)
    .order("date", { ascending: false }).limit(500);

// Bootstrap login hanya membutuhkan pekerjaan yang masih relevan di layar pertama.
// Riwayat lama tetap tersedia lewat server-side search dan full fetch saat view dibuka.
export const fetchBootstrapOrders = (supabase, sinceDate, untilDate) =>
  supabase.from("orders")
    .select(ORDER_COLS)
    .gte("date", sinceDate)
    .lte("date", untilDate)
    .order("date", { ascending: false })
    .limit(500);

// Incremental: hanya order yang berubah/baru sejak `since` (updated_at).
// Polling live pakai ini agar egress minim — saat idle → 0 baris.
export const fetchOrdersSince = (supabase, since, { signal } = {}) =>
  supabase.from("orders")
    .select(ORDER_COLS)
    .gt("updated_at", since)
    .order("updated_at", { ascending: true }).limit(200).abortSignal(signal);

// Server-side search order — ilike di kolom yang relevan, batas 100 hasil.
export const searchOrdersServer = (supabase, query) => {
  const term = (query || "").trim().replace(/[(),]/g, " ").trim();
  if (term.length < 2) return Promise.resolve({ data: [], error: null });
  const p = `%${term}%`;
  return supabase.from("orders")
    .select(ORDER_COLS)
    .or(`customer.ilike.${p},id.ilike.${p},phone.ilike.${p},teknisi.ilike.${p},helper.ilike.${p},address.ilike.${p},service.ilike.${p}`)
    .order("date", { ascending: false })
    .limit(100);
};

const INVOICE_COLS = "voucher_id,voucher_code,voucher_discount,voucher_manual_discount,id,job_id,customer,phone,address,service,units,labor,material,discount,trade_in,trade_in_amount,total,pph23,pph23_amount,status,due,paid_at,sent,sent_at,created_at,updated_at,follow_up,teknisi,garansi_days,garansi_expires,paid_method,paid_notes,materials_detail,payment_proof_url,repair_gratis,invoice_type,unit_ac_amount,paket_pasang,paid_amount,remaining_amount,withheld_amount,wa_sent_count,wa_last_sent_at,wa_last_sent_mode,wa_last_sent_by,wa_last_sent_method,pdf_url,pdf_generated_at,quotation_id";
const ACTIONABLE_INVOICE_STATUSES = ["PENDING_APPROVAL", "APPROVED", "UNPAID", "OVERDUE", "PARTIAL_PAID"];
const INVOICE_ACTION_PAGE = 500;

// Invoice lama yang masih butuh tindakan harus tetap ada setelah menu Invoice
// melakukan full reload. PostgREST membatasi hasil per request, jadi lanjutkan
// halaman sampai habis alih-alih mengambil hanya 300 invoice terbaru.
const fetchActionableInvoices = async (supabase) => {
  const rows = [];
  for (let from = 0;; from += INVOICE_ACTION_PAGE) {
    const { data, error } = await supabase.from("invoices").select(INVOICE_COLS)
      .in("status", ACTIONABLE_INVOICE_STATUSES)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + INVOICE_ACTION_PAGE - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < INVOICE_ACTION_PAGE) break;
  }
  return { data: rows, error: null };
};

export const fetchInvoices = async (supabase) => {
  const [recent, actionable] = await Promise.all([
    supabase.from("invoices").select(INVOICE_COLS)
      .order("created_at", { ascending: false }).limit(300),
    fetchActionableInvoices(supabase),
  ]);
  const error = recent.error || actionable.error;
  return { data: error ? null : mergeRowsById(recent.data, actionable.data), error };
};

const mergeRowsById = (...groups) => {
  const map = new Map();
  groups.flat().filter(Boolean).forEach(row => map.set(row.id, row));
  return Array.from(map.values());
};

// Gabungkan invoice terbaru dengan semua invoice yang masih butuh tindakan. Dengan
// demikian badge/pelunasan tetap akurat tanpa mengunduh 300 invoice lengkap saat login.
export const fetchBootstrapInvoices = async (supabase, sinceIso) => {
  const [recent, actionable] = await Promise.all([
    supabase.from("invoices").select(INVOICE_COLS)
      .gte("created_at", sinceIso).order("created_at", { ascending: false }).limit(150),
    fetchActionableInvoices(supabase),
  ]);
  const error = recent.error || actionable.error;
  return { data: error ? null : mergeRowsById(recent.data, actionable.data), error };
};

// Invoice outstanding (UNPAID/OVERDUE/PARTIAL_PAID) TANPA cap tanggal — dipakai untuk
// merge ke invoicesData di App.jsx supaya tab Overdue/Unpaid & badge hitung tidak
// kehilangan invoice lama yang jatuh di luar limit 300 baris terbaru fetchInvoices()
// (invoice overdue justru cenderung LAMA — paling rawan kepotong limit itu).
export const fetchOutstandingInvoices = (supabase) =>
  supabase.from("invoices")
    .select(INVOICE_COLS)
    .in("status", ["UNPAID", "OVERDUE", "PARTIAL_PAID"])
    .order("due", { ascending: true });

// Fetch SEMUA baris tanpa cap (paginated via .range(), PostgREST batas 1000/request) —
// untuk fitur yang butuh akurasi historis penuh (Statistik, History Customer). Bukan
// dipakai di bootstrap awal app (tetap pakai fetchOrders/fetchInvoices capped demi speed
// login) — hanya di-panggil sekali per buka view yang butuhnya.
const FULL_FETCH_PAGE = 1000;
export const fetchAllOrders = async (supabase) => {
  let all = [];
  let from = 0;
  for (;;) {
    const { data, error } = await supabase.from("orders").select(ORDER_COLS)
      .order("date", { ascending: false }).range(from, from + FULL_FETCH_PAGE - 1);
    if (error) return { data: all, error };
    all = all.concat(data || []);
    if (!data || data.length < FULL_FETCH_PAGE) break;
    from += FULL_FETCH_PAGE;
  }
  return { data: all, error: null };
};

export const fetchAllInvoices = async (supabase) => {
  let all = [];
  let from = 0;
  for (;;) {
    const { data, error } = await supabase.from("invoices").select(INVOICE_COLS)
      .order("created_at", { ascending: false }).range(from, from + FULL_FETCH_PAGE - 1);
    if (error) return { data: all, error };
    all = all.concat(data || []);
    if (!data || data.length < FULL_FETCH_PAGE) break;
    from += FULL_FETCH_PAGE;
  }
  return { data: all, error: null };
};

// Satu baris segar by id — dipakai sebelum generate/download PDF agar tidak
// memakai pdf_url/updated_at basi dari state lokal (cache PDF salah versi).
export const fetchInvoiceById = (supabase, id) =>
  supabase.from("invoices")
    .select(INVOICE_COLS)
    .eq("id", id).maybeSingle();

// Batch segar by ids — jalur merged PDF (cache key & render dari updated_at terkini).
export const fetchInvoicesByIds = (supabase, ids) =>
  supabase.from("invoices")
    .select(INVOICE_COLS)
    .in("id", ids);

// Incremental: hanya invoice yang berubah/baru sejak `since` (updated_at, set on insert & update).
// Dipakai polling live agar egress minim — saat tak ada perubahan → 0 baris.
export const fetchInvoicesSince = (supabase, since, { signal } = {}) =>
  supabase.from("invoices")
    .select(INVOICE_COLS)
    .gt("updated_at", since)
    .order("updated_at", { ascending: true }).limit(300).abortSignal(signal);

// Server-side search invoice — multi-kolom: identitas + tim + layanan + bayar + status.
// Karakter spesial (koma, kurung) di-strip untuk hindari masalah parser .or() Supabase.
export const searchInvoicesServer = (supabase, query) => {
  const term = (query || "").trim().replace(/[(),]/g, " ").trim();
  if (term.length < 2) return Promise.resolve({ data: [], error: null });
  const p = `%${term}%`;
  return supabase.from("invoices")
    .select(INVOICE_COLS)
    .or([
      `customer.ilike.${p}`,
      `id.ilike.${p}`,
      `phone.ilike.${p}`,
      `job_id.ilike.${p}`,
      `teknisi.ilike.${p}`,
    ].join(","))
    .order("created_at", { ascending: false })
    .limit(100);
};

const CUSTOMER_COLS = "id,name,phone,address,area,email,is_vip,notes,joined_date,total_orders,last_service,last_rating_request,membership_tier,total_units_serviced";
// Bootstrap capped (hemat egress) — PostgREST batas keras 1000 baris/request. Customer di
// atas 1000 (urut nama) TIDAK ter-load; pencarian ke sana ditembus server-side via
// searchCustomersServer (pola sama order/invoice/laporan). Lookup presisi per-phone tetap
// pakai lookupCustomersByPhone (dipakai saat buat/enrich order).
export const fetchCustomers = (supabase) =>
  supabase.from("customers")
    .select(CUSTOMER_COLS)
    .order("name").limit(1000);

// Server-side search customer — ilike kolom relevan, batas 100 hasil. Menjangkau customer
// di luar window bootstrap (1000). Query di-normalisasi ringan (buang kurung/koma).
export const searchCustomersServer = (supabase, query) => {
  const term = (query || "").trim().replace(/[(),]/g, " ").trim();
  if (term.length < 2) return Promise.resolve({ data: [], error: null });
  const p = `%${term}%`;
  return supabase.from("customers")
    .select(CUSTOMER_COLS)
    .or(`name.ilike.${p},phone.ilike.${p},address.ilike.${p},area.ilike.${p},notes.ilike.${p}`)
    .order("name")
    .limit(100);
};

// Server-side lookup by phone (anti race condition & tidak terbatas limit fetchCustomers).
// Phone ter-index (unique constraint phone+name) → query cepat walau ribuan customer.
export const lookupCustomersByPhone = (supabase, normalizedPhone) =>
  supabase.from("customers")
    .select("id,name,phone,address,area,total_orders,last_service")
    .eq("phone", normalizedPhone)
    .limit(20);

export const fetchInventory = (supabase) =>
  supabase.from("inventory")
    .select("id,code,name,unit,price,stock,reorder,status,min_alert,material_type,freon_type,purchase_price,purchase_price_updated_at,purchase_price_source,purchase_price_last,pack_size,pack_unit")
    .order("code").limit(500);

// Catatan perf: units_json & materials_json (TEXT) DIBUANG dari kolom ini — keduanya
// duplikat dari units & materials_used (jsonb). Semua 1133 row sudah di-backfill jsonb-nya
// (scripts/backfill-report-jsonb), jadi parseLaporan cukup pakai jsonb. Hemat ~0,9MB payload startup.
const REPORT_COLS = "id,job_id,teknisi,helper,submitted_by_user_id,customer,service,type,date,total_units,total_freon,units,materials_used,foto_urls,fotos,rekomendasi,catatan_global,edit_log,status,submitted_at,updated_at,submitted,unit_mismatch,created_at,is_substitute,is_install,bap_number,bap_statement,bap_recommendation,ttd_customer_url,ttd_customer_name,bap_skipped_reason,bap_signed_at,hasil_survey,catatan_rekomendasi,survey_sent_at,report_card_sent_at,report_card_sent_by,report_card_sent_count,report_card_last_sent_mode,report_card_last_sent_method";
// Bootstrap hanya membawa daftar URL foto, bukan objek `fotos` rinci yang menduplikasi
// URL + label/unit tag. Units/materials/BAP tetap ada karena dipakai langsung untuk
// audit kartu. Detail foto lengkap diambil per-ID ketika modal dibuka/report card dibuat.
const REPORT_SUMMARY_COLS = "id,job_id,teknisi,helper,submitted_by_user_id,customer,service,type,date,total_units,total_freon,units,materials_used,foto_urls,rekomendasi,catatan_global,edit_log,status,submitted_at,updated_at,submitted,unit_mismatch,created_at,is_substitute,is_install,bap_number,bap_statement,bap_recommendation,ttd_customer_url,ttd_customer_name,bap_skipped_reason,bap_signed_at,hasil_survey,catatan_rekomendasi,survey_sent_at,report_card_sent_at,report_card_sent_by,report_card_sent_count,report_card_last_sent_mode,report_card_last_sent_method";
export const fetchServiceReports = async (supabase) => {
  const result = await supabase.from("service_reports")
    .select(REPORT_SUMMARY_COLS)
    .order("submitted_at", { ascending: false }).limit(5000);
  if (result.data) result.data = result.data.map(row => ({ ...row, _detailLoaded: false }));
  return result;
};

// Layar pertama hanya perlu laporan periode berjalan serta antrean audit. Laporan lama
// diambil saat menu Laporan/Statistik benar-benar dibuka.
export const fetchBootstrapServiceReports = async (supabase, sinceDate) => {
  const [recent, actionable] = await Promise.all([
    supabase.from("service_reports").select(REPORT_SUMMARY_COLS)
      .gte("date", sinceDate).order("submitted_at", { ascending: false }).limit(750),
    supabase.from("service_reports").select(REPORT_SUMMARY_COLS)
      .in("status", ["SUBMITTED", "REVISION"])
      .order("submitted_at", { ascending: false }).limit(300),
  ]);
  const error = recent.error || actionable.error;
  const data = error ? null : mergeRowsById(recent.data, actionable.data)
    .map(row => ({ ...row, _detailLoaded: false }));
  return { data, error };
};

// Satu RPC menggantikan full-fetch orders + invoices + payroll + reports + expenses
// yang sebelumnya berjalan bersamaan ketika Dashboard Owner dibuka.
export const fetchDashboardSnapshot = (supabase, sinceDate) =>
  supabase.rpc("get_dashboard_snapshot", { p_since: sinceDate });

export const fetchDashboardSnapshotV2 = (supabase, date) =>
  supabase.rpc("get_dashboard_snapshot_v2", { p_date: date });

// Rekap pekerjaan aktual bulanan untuk Dashboard. RPC hanya mengirim angka agregat
// (tanpa foto/JSON laporan) agar perpindahan bulan tetap ringan di free tier.
export const fetchDashboardMonthlyWorkSummary = (supabase, monthStart) =>
  supabase.rpc("get_dashboard_monthly_work_summary", { p_month: monthStart }).abortSignal(AbortSignal.timeout(12_000));

// Statistik dihitung penuh di PostgreSQL. Browser hanya menerima agregat dan maksimal
// 50 invoice overdue untuk tindakan cepat, bukan ribuan baris transaksi historis.
export const fetchStatisticsSnapshot = (supabase, dateFrom = null, dateTo = null) =>
  supabase.rpc("get_statistics_snapshot", {
    p_from: dateFrom || null,
    p_to: dateTo || null,
  });

// Finance read-model: ringkasan all-time + rincian bulan/tanggal yang sedang dilihat.
export const fetchFinanceSnapshot = (supabase, day, monthStart, monthEnd) =>
  supabase.rpc("get_finance_snapshot", {
    p_day: day,
    p_month_start: monthStart,
    p_month_end: monthEnd,
  });

export const fetchFinanceSummaryV2 = (supabase, day, monthStart, monthEnd) =>
  supabase.rpc("get_finance_summary_v2", {
    p_day: day,
    p_month_start: monthStart,
    p_month_end: monthEnd,
  });

export const fetchFinanceMonthDetails = (supabase, monthStart, monthEnd) =>
  supabase.rpc("get_finance_month_details", {
    p_month_start: monthStart,
    p_month_end: monthEnd,
  });

// Laporan Tim memakai pagination server-side agar tidak terpotong hard-cap 1000 row.
export const fetchServiceReportsPage = (supabase, {
  dateFrom = null, dateTo = null, service = null, status = null,
  team = null, search = null, page = 1, pageSize = 20,
} = {}) => supabase.rpc("get_service_reports_page", {
  p_date_from: dateFrom || null,
  p_date_to: dateTo || null,
  p_service: service || null,
  p_status: status || null,
  p_team: team || null,
  p_search: search || null,
  p_page: page,
  p_page_size: pageSize,
});

export const fetchServiceReportById = (supabase, id) =>
  supabase.from("service_reports")
    .select(REPORT_COLS)
    .eq("id", id)
    .maybeSingle();

// Detail Customer tidak membawa seluruh laporan historis saat halaman dibuka.
// Ambil tepat satu laporan ketika kartu riwayat diexpand agar payload JSON dan foto
// laporan lama tidak ikut membebani bootstrap/menu Customer.
export const fetchServiceReportByJobId = (supabase, jobId) =>
  supabase.from("service_reports")
    .select(REPORT_COLS)
    .eq("job_id", jobId)
    .order("submitted_at", { ascending: false })
    .limit(1)
    .maybeSingle();

// Rekap jenis pekerjaan (Dashboard) — proyeksi RINGAN (tanpa kolom foto/bap berat).
// Hanya VERIFIED sejak `sinceDate` (YYYY-MM-DD) untuk navigasi minggu/bulan prev/next.
// WAJIB paginate: PostgREST cap 1000 baris/response → tanpa .range() bulan-bulan
// lama (mis. April/Mei) ter-cut diam-diam & tampil kosong. .limit(5000) TIDAK cukup.
export const fetchReportWorkStats = async (supabase, sinceDate) => {
  let all = [];
  let from = 0;
  for (;;) {
    const { data, error } = await supabase.from("service_reports")
      .select("job_id,service,date,status,units,total_units")
      .eq("status", "VERIFIED")
      .gte("date", sinceDate)
      .order("date", { ascending: false })
      .range(from, from + FULL_FETCH_PAGE - 1);
    if (error) return { data: all, error };
    all = all.concat(data || []);
    if (!data || data.length < FULL_FETCH_PAGE) break;
    from += FULL_FETCH_PAGE;
  }
  return { data: all, error: null };
};

// Incremental: hanya laporan yang berubah/baru sejak `since` (updated_at, set on insert & update).
// Polling live pakai ini agar egress minim — payload berat (foto/json) hanya saat ada perubahan.
export const fetchServiceReportsSince = (supabase, since, { signal } = {}) =>
  supabase.from("service_reports")
    .select(REPORT_COLS)
    .gt("updated_at", since)
    .order("updated_at", { ascending: true }).limit(500).abortSignal(signal);

// Server-side search laporan — jangkau report lama di luar cap startup (PostgREST max 1000 row).
// Pola sama searchInvoicesServer/searchOrdersServer (sudah terbukti). Multi-kolom identitas + tim.
export const searchServiceReportsServer = (supabase, query) => {
  const term = (query || "").trim().replace(/[(),]/g, " ").trim();
  if (term.length < 2) return Promise.resolve({ data: [], error: null });
  const p = `%${term}%`;
  return supabase.from("service_reports")
    .select(REPORT_COLS)
    .or(`customer.ilike.${p},id.ilike.${p},job_id.ilike.${p},teknisi.ilike.${p},helper.ilike.${p}`)
    .order("submitted_at", { ascending: false })
    .limit(100);
};

export const fetchAgentLogs = (supabase) =>
  supabase.from("agent_logs").select("*").order("created_at", { ascending: false }).limit(100);

// ───── OBSERVABILITY (Mission Control) ─────
// Filter agent_logs by severity/category — untuk audit log viewer
export const fetchAgentLogsFiltered = (supabase, { severity, category, since, limit = 100 } = {}) => {
  let q = supabase.from("agent_logs")
    .select("id,action,severity,category,status,detail,metadata,user_name,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (severity) q = q.eq("severity", severity);
  if (category) q = q.eq("category", category);
  if (since) q = q.gte("created_at", since);
  return q;
};

// Cron runs — last N executions, optionally per task
export const fetchCronRuns = (supabase, { taskName, since, limit = 100 } = {}) => {
  let q = supabase.from("cron_runs")
    .select("id,task_name,status,duration_ms,items_processed,error_message,metadata,started_at,finished_at")
    .order("started_at", { ascending: false })
    .limit(limit);
  if (taskName) q = q.eq("task_name", taskName);
  if (since) q = q.gte("started_at", since);
  return q;
};

// AI usage — untuk cost tracking dashboard
export const fetchAiUsage = (supabase, { since, provider, feature, limit = 200 } = {}) => {
  let q = supabase.from("ai_usage")
    .select("id,provider,model,feature,input_tokens,output_tokens,cost_usd,duration_ms,error,user_name,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (since) q = q.gte("created_at", since);
  if (provider) q = q.eq("provider", provider);
  if (feature) q = q.eq("feature", feature);
  return q;
};

// WA delivery summary view — 30 hari last
export const fetchWaDeliverySummary = (supabase) =>
  supabase.from("wa_delivery_summary").select("*").order("day", { ascending: false }).limit(30);

// Mission Control — ketiganya read-only dari sisi browser. Rekonsiliasi dan
// retensi selalu dipanggil dengan dry-run agar halaman audit tidak mengubah data.
export const fetchQueryHealthSnapshot = (supabase) =>
  supabase.rpc("get_query_health_snapshot");

export const previewOrderInvoiceReconciliation = (supabase) =>
  supabase.rpc("reconcile_order_invoice_links", { p_apply: false });

export const previewOperationalLogRetention = (supabase, batchSize = 2000) =>
  supabase.rpc("cleanup_operational_logs", {
    p_apply: false,
    p_batch_size: batchSize,
  });

export const fetchTeamInvoiceReconciliationPreview = (supabase) =>
  supabase.rpc("get_team_invoice_reconciliation_preview");

export const fetchPerformanceDaily = (supabase, days = 14) => {
  const since = new Date(Date.now() - Math.max(1, days) * 86400000).toISOString().slice(0, 10);
  return supabase.from("performance_daily")
    .select("day,metric,role,samples,successes,errors,duration_sum_ms,duration_min_ms,duration_max_ms,bucket_le_500,bucket_le_1000,bucket_le_3000,bucket_le_5000,bucket_gt_5000")
    .gte("day", since).order("day", { ascending: false });
};

// Deployment gate untuk workflow invoice multi-team. Bila migration 179 belum
// tersedia, verifikasi grup harus berhenti (jangan jatuh ke RPC versi lama).
export const probeTeamInvoiceWorkflow = (supabase) =>
  supabase.from("team_invoice_parts")
    .select("report_id", { head: true, count: "exact" })
    .limit(1);

// Dispatch logs detail dengan delivery status
export const fetchDispatchLogsDetailed = (supabase, { since, limit = 100 } = {}) => {
  let q = supabase.from("dispatch_logs")
    .select("id,order_id,teknisi,assigned_by_name,status,delivered_at,failed_reason,retry_count,sent_at")
    .order("sent_at", { ascending: false })
    .limit(limit);
  if (since) q = q.gte("sent_at", since);
  return q;
};

export const fetchInventoryTransactions = (supabase) =>
  supabase.from("inventory_transactions")
    .select("id,inventory_code,inventory_name,qty,qty_actual,type,order_id,report_id,notes,created_at,customer_name,teknisi_name,job_date,unit_label,unit_id,unit_cost,total_cost,expense_id")
    .order("created_at", { ascending: false }).limit(500);

// Sumber biaya material SATU job — untuk autosum "Biaya Material Aktual" di modal Komisi.
// Sengaja query langsung per job (bukan menyaring state global): state inventory/expenses
// di App.jsx di-cap baris terbaru, sedangkan bonus sering dinilai untuk job bulan lalu.
export const fetchJobMaterialSources = async (supabase, orderId) => {
  const [txRes, expRes, invRes] = await Promise.all([
    supabase.from("inventory_transactions")
      .select("inventory_code,inventory_name,qty,qty_actual,type,unit_cost,total_cost")
      .eq("order_id", orderId).limit(500),
    supabase.from("expenses")
      .select("id,date,amount,item_name,description,qty,unit,unit_cost,inventory_code,stock_linked_at")
      .eq("order_id", orderId).is("deleted_at", null).limit(200),
    supabase.from("inventory")
      .select("code,name,unit,purchase_price").limit(500),
  ]);
  return {
    txs: txRes.data || [],
    expenses: expRes.data || [],
    inventory: invRes.data || [],
    error: txRes.error || expRes.error || invRes.error || null,
  };
};

export const fetchInventoryUnits = (supabase) =>
  supabase.from("inventory_units")
    .select("id,inventory_code,unit_label,stock,capacity,min_visible,is_active,archived,archived_at,archived_reason,purchase_date,notes,created_at")
    .order("inventory_code").order("unit_label").limit(2000);

export const fetchExpenses = (supabase) =>
  supabase.from("expenses")
    .select("id,date,amount,category,subcategory,description,teknisi_name,item_name,freon_type,created_at,inventory_code,qty,unit,unit_cost,order_id,stock_linked_at,stock_linked_by,approval_status,validation_status,created_by")
    .is("deleted_at", null)
    .order("date", { ascending: false }).limit(2000);

// Semua expense tanpa cap (paginate .range() — PostgREST batas 1000/request; limit(2000)
// di atas diam-diam ter-cut ke 1000). Untuk total finansial all-time/bulanan yang akurat.
export const fetchAllExpenses = async (supabase) => {
  let all = [];
  let from = 0;
  for (;;) {
    const { data, error } = await supabase.from("expenses")
      .select("id,date,amount,category,subcategory,description,teknisi_name,item_name,freon_type,created_at,inventory_code,qty,unit,unit_cost,order_id,stock_linked_at,stock_linked_by,approval_status,validation_status,created_by")
      .is("deleted_at", null)
      .order("date", { ascending: false }).range(from, from + FULL_FETCH_PAGE - 1);
    if (error) return { data: all, error };
    all = all.concat(data || []);
    if (!data || data.length < FULL_FETCH_PAGE) break;
    from += FULL_FETCH_PAGE;
  }
  return { data: all, error: null };
};

// Migration 168: halaman Biaya hanya mengambil satu page + agregat exact.
// Caller wajib menyediakan fallback selama migration belum diterapkan.
export const fetchExpenseWorkspace = (supabase, {
  dateFrom = null, dateTo = null, category = null, subcategory = null,
  search = null, page = 1, pageSize = 20,
} = {}) => supabase.rpc("get_expense_workspace", {
  p_date_from: dateFrom || null,
  p_date_to: dateTo || null,
  p_category: category || null,
  p_subcategory: subcategory || null,
  p_search: search || null,
  p_page: page,
  p_page_size: pageSize,
});

export const fetchExpenseBudgets = (supabase, periodMonth) => supabase
  .from("expense_budgets")
  .select("id,period_month,category,subcategory,amount,updated_at")
  .eq("period_month", periodMonth)
  .order("category").order("subcategory");

// Recycle bin — expenses yang sudah di-soft-delete (untuk tab "Dihapus")
export const fetchDeletedExpenses = (supabase) =>
  supabase.from("expenses")
    .select("id,date,amount,category,subcategory,description,teknisi_name,item_name,freon_type,created_at,deleted_at,deleted_by")
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false }).limit(500);

// Bulk kasbon untuk satu periode (semua orang) — untuk deteksi staleness payroll.
// Hanya yang aktif (deleted_at NULL) agar konsisten dengan total live.
export const fetchAllKasbonByPeriod = (supabase, periodStart, periodEnd) =>
  supabase.from("expenses")
    .select("teknisi_name,amount,date")
    .eq("subcategory", "Kasbon Karyawan")
    .is("deleted_at", null)
    .gte("date", periodStart)
    .lte("date", periodEnd);

export const fetchPayments = (supabase) =>
  supabase.from("payments").select("invoice_id,amount,method,paid_at").order("paid_at", { ascending: false }).limit(20);

export const fetchDispatchLogs = (supabase) =>
  supabase.from("dispatch_logs").select("order_id,teknisi,status,sent_at").order("sent_at", { ascending: false }).limit(30);

export const fetchAppSettings = (supabase) =>
  supabase.from("app_settings").select("*").limit(100);

export const fetchUserProfiles = (supabase) =>
  supabase.from("user_profiles")
    .select("id,name,email,phone,role,status,active,color,avatar,skills,last_login,daily_rate,work_start_date")
    .order("name").limit(100);

export const fetchUserAccounts = (supabase) =>
  supabase.from("user_profiles")
    .select("id,name,email,phone,role,status,active,color,avatar,skills,last_login,daily_rate,work_start_date")
    .order("name").limit(200);

export const WA_CONVERSATION_LIMIT = 200;

export const fetchWaConversations = (supabase, limit = WA_CONVERSATION_LIMIT) => {
  const q = supabase.from("wa_conversations").select("*").order("updated_at", { ascending: false });
  return limit ? q.limit(limit) : q;
};

export const fetchPriceList = (supabase) =>
  supabase.from("price_list").select("*").order("service").order("type").limit(200);

export const fetchAraBrain = (supabase) =>
  supabase.from("ara_brain").select("key,value").limit(50);

// Bukti bayar WA yang belum ditutup — dipakai picker "Lampirkan Bukti" di InvoiceView.
// Batasnya dulu 20 (audit 29 Agu 2026): dengan antrean 341 baris, bukti yang lebih tua
// dari ±10 hari tidak pernah masuk daftar dan jadi tak bisa dipilih walau datanya ada.
// 200 memberi ruang berbulan-bulan pada volume nyata (13-22 bukti/hari, mayoritas
// langsung tertutup saat invoicenya dilunasi).
export const fetchPendingPaymentSuggestions = (supabase) =>
  supabase.from("payment_suggestions").select("*").eq("status","PENDING")
    .order("created_at",{ascending:false}).limit(200);

// Kehadiran teknisi — ambil 14 hari ke depan dari today
export const fetchTechAvailability = (supabase, fromDate) =>
  supabase.from("technician_availability").select("*")
    .gte("date", fromDate).order("date").limit(200);

// Availability override per orang per periode (payroll) — hanya yang punya status non-null
export const fetchAvailabilityByUserPeriod = (supabase, userName, periodStart, periodEnd) =>
  supabase.from("technician_availability")
    .select("date,status,reason")
    .eq("teknisi", userName)
    .gte("date", periodStart)
    .lte("date", periodEnd)
    .not("status", "is", null);

// Semua ketidakhadiran (IJIN/SAKIT/ALPA) seluruh tim untuk satu periode payroll
export const fetchWeekAbsences = (supabase, periodStart, periodEnd) =>
  supabase.from("technician_availability")
    .select("teknisi,date,status,reason")
    .gte("date", periodStart)
    .lte("date", periodEnd)
    .in("status", ["IJIN", "SAKIT", "ALPA"])
    .order("date").order("teknisi");

// ───── PAYROLL ─────
export const fetchWeeklyPayroll = (supabase, periodStart) =>
  supabase.from("weekly_payroll")
    .select("*")
    .eq("period_start", periodStart)
    .order("user_name");

// Biaya gaji seluruh periode — untuk Analitik Keuangan (Dashboard Owner), yang sebelumnya
// HANYA membaca tabel `expenses` sehingga gaji (pos biaya terbesar) tidak pernah ikut
// terhitung & margin tampak jauh lebih tinggi dari sebenarnya.
//
// PENTING — pakai gaji BERSIH: gross_salary + manual_bonus − kasbon_deduct.
// Kasbon karyawan SUDAH dicatat di `expenses` (petty_cash / "Kasbon Karyawan") saat
// dicairkan; memakai gross_salary mentah akan menghitung kasbon dua kali.
export const fetchPayrollCost = (supabase) =>
  supabase.from("weekly_payroll")
    .select("period_start,period_end,gross_salary,manual_bonus,kasbon_deduct,is_paid,paid_at")
    .order("period_start", { ascending: false });

export const fetchWeeklyPayrollByUser = (supabase, userId, limit = 12) =>
  supabase.from("weekly_payroll")
    .select("*")
    .eq("user_id", userId)
    .order("period_start", { ascending: false })
    .limit(limit);

// Auto-hitung hari masuk dari orders untuk satu periode (Senin–Sabtu)
export const fetchDaysWorkedFromOrders = (supabase, userName, periodStart, periodEnd) =>
  supabase.from("orders")
    .select("date,teknisi,teknisi2,teknisi3,helper,helper2,helper3")
    .gte("date", periodStart)
    .lte("date", periodEnd)
    .or(`teknisi.eq.${userName},teknisi2.eq.${userName},teknisi3.eq.${userName},helper.eq.${userName},helper2.eq.${userName},helper3.eq.${userName}`);

// Auto-hitung hari masuk dari kotak Team (daily_team_slots) untuk satu periode.
// Hanya slot CONFIRMED yang dihitung — begitu terassign di kotak & di-confirm,
// orang dianggap masuk walau job-nya kosong (order belum ada / masih bisa berubah).
// Kapasitas tim 8 orang (migrasi 127, naik dari 4) — member5-8 WAJIB ikut di-cek,
// kalau tidak 4 anggota tambahan per tim tak dapat kredit hari-masuk payroll.
export const fetchAssignedDaysFromSlots = (supabase, userName, periodStart, periodEnd) =>
  supabase.from("daily_team_slots")
    .select("date,member1,member2,member3,member4,member5,member6,member7,member8")
    .eq("confirmed", true)
    .gte("date", periodStart)
    .lte("date", periodEnd)
    .or(`member1.eq.${userName},member2.eq.${userName},member3.eq.${userName},member4.eq.${userName},member5.eq.${userName},member6.eq.${userName},member7.eq.${userName},member8.eq.${userName}`);

// Kasbon periode — sum dari expenses kasbon per orang
// PENTING: ilike untuk match case-insensitive (mitigasi data lama "putra" / "Putra" / dll)
// Trailing space dimitigasi di entry point ExpensesView (trim saat insert)
export const fetchKasbonByPeriod = (supabase, userName, periodStart, periodEnd) =>
  supabase.from("expenses")
    .select("amount,date,description")
    .eq("subcategory", "Kasbon Karyawan")
    .is("deleted_at", null)
    .ilike("teknisi_name", (userName || "").trim())
    .gte("date", periodStart)
    .lte("date", periodEnd);

// ───── KASBON REQUESTS ─────
export const fetchKasbonRequests = (supabase) =>
  supabase.from("kasbon_requests")
    .select("id,teknisi_name,teknisi_phone,amount,reason,status,requested_at,reviewed_at,reviewed_by,review_notes,expense_id,job_id,created_at")
    .order("requested_at", { ascending: false }).limit(500);

// ───── ORDER BONUSES ─────
export const fetchOrderBonuses = (supabase, { status, orderDate, limit = 100 } = {}) => {
  let q = supabase.from("order_bonuses").select("*").order("order_date", { ascending: false }).limit(limit);
  if (status) q = q.eq("status", status);
  if (orderDate) q = q.eq("order_date", orderDate);
  return q;
};

const fetchBonusPeriodPages = async query => {
  const rows = [];
  for (let from = 0; from < 20000; from += FULL_FETCH_PAGE) {
    const { data, error } = await query().range(from, from + FULL_FETCH_PAGE - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if ((data || []).length < FULL_FETCH_PAGE) return { data: rows, error: null };
  }
  return { data: null, error: { message: "Data bonus melebihi batas pembacaan aman; persempit periode" } };
};

export const fetchOrderBonusesByPeriod = (supabase, from, to) => fetchBonusPeriodPages(() =>
  supabase.from("order_bonuses")
    .select("*")
    .gte("order_date", from)
    .lte("order_date", to)
    .order("order_date", { ascending: false }).order("id"));

// Bonus milik satu user (by name dalam team_members array)
export const fetchMyBonuses = (supabase, userName, limit = 50) =>
  supabase.from("order_bonuses")
    .select("*")
    .contains("team_members", [userName])
    .order("order_date", { ascending: false })
    .limit(limit);

// Orders minggu ini yang belum punya bonus entry (untuk admin review).
// Status "selesai" mencakup pekerjaan yang sudah kelar tapi invoice belum PAID —
// kalau cuma COMPLETED/PAID, order di INVOICE_APPROVED/REPORT_SUBMITTED hilang dari review komisi.
// customer_id + penanda multi-hari WAJIB ikut: bonusCandidateInfo() memakainya untuk
// menggugurkan job lintas hari dan mencocokkan komplain per pelanggan.
export const fetchOrdersWithoutBonus = (supabase, periodStart, periodEnd) => fetchBonusPeriodPages(() =>
  supabase.from("orders")
    .select("id,date,customer,customer_id,service,units,teknisi,teknisi2,teknisi3,helper,helper2,helper3,invoice_id,status,is_multi_day,parent_job_id,day_number,is_team_split,job_group_id,assigned_members")
    .gte("date", periodStart)
    .lte("date", periodEnd)
    .in("status", ORDER_DONE_STATUSES)
    .order("date").order("id"));

// Order Complain di sekitar periode — dipakai untuk memperingatkan bonus yang diikuti
// komplain dalam 30 hari. Jendelanya sengaja melewati periodEnd sebanyak KOMPLAIN_VOID_HARI,
// karena komplain atas job akhir bulan baru muncul di bulan berikutnya.
// TIDAK disaring status: komplain yang masih PENDING pun tetap sinyal yang perlu dilihat.
export const fetchKomplainSekitarPeriode = (supabase, periodStart, periodEnd, hari = 30) => {
  const akhir = new Date(periodEnd + "T00:00:00");
  akhir.setDate(akhir.getDate() + hari);
  return supabase.from("orders")
    .select("id,date,customer,customer_id,service")
    .eq("service", "Complain")
    .gte("date", periodStart)
    .lte("date", akhir.toISOString().slice(0, 10))
    .order("date");
};

// Deleted Audit: Owner-only RPC, exact counts and pagination before snapshots are sent.
export const fetchDeletedAudit = (supabase, filters) =>
  supabase.rpc("list_deleted_audit", filters);
