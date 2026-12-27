import { SectionHeading } from "../components/WorkspaceUI.jsx";
import { memo, useState, useEffect, useRef } from "react";
import { cs } from "../theme/cs.js";
import { statusColor, statusLabel, ORDER_DONE_STATUSES } from "../constants/status.js";
import { fetchDashboardSnapshot, fetchDashboardSnapshotV2, fetchDashboardMonthlyWorkSummary } from "../data/reads.js";
import { displayStock } from "../lib/inventory.js";
import { flushPerfMetrics, measureAsync } from "../lib/perfMetrics.js";
import AbsenBanner from "./AbsenBanner.jsx";
import { useAppContext } from "../context/AppContext.js";
import { isFieldOrderAssigned } from "../lib/fieldReportWorkflow.js";
import { dashboardReadError } from "../lib/dashboardReadError.js";

// Biaya dihitung ke total/chart HANYA bila sudah final: bukan menunggu approval Admin
// (≥500rb) dan bukan draft AI belum di-review (PENDING_AI). Konsisten dgn ExpensesView,
// FinanceView, ReportsView — kalau tidak, angka Dashboard tak sinkron dgn menu lain.
const countsAsExpense = (e) => e?.approval_status !== "PENDING_APPROVAL" && e?.validation_status !== "PENDING_AI";

const WEEK_CONFIRMED_STATUSES = new Set([
  "CONFIRMED", "DISPATCHED", "ON_SITE", "WORKING", "IN_PROGRESS",
  "REPORT_SUBMITTED", "INVOICE_CREATED", "INVOICE_APPROVED", "COMPLETED", "PAID", "CONTINUED",
]);

// Ringkasan card harus memakai himpunan status yang sama untuk jumlah dan nominal.
// PARTIAL_PAID tetap ditangani di layar Invoice; card lama memang khusus UNPAID/OVERDUE.
export function dashboardUnpaidSummary(invoices = []) {
  const rows = invoices.filter(invoice => ["UNPAID", "OVERDUE"].includes(invoice?.status));
  return {
    count: rows.length,
    total: rows.reduce((sum, invoice) => sum + (Number(invoice?.total) || 0), 0),
  };
}

export function dashboardWeekConfirmedCount(orders = [], today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today || ""))) return 0;
  const base = new Date(`${today}T12:00:00`);
  if (Number.isNaN(base.getTime())) return 0;
  const monday = new Date(base);
  monday.setDate(base.getDate() - ((base.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const start = toISOLocal(monday);
  const end = toISOLocal(sunday);
  return orders.filter(order =>
    order?.date >= start && order?.date <= end && WEEK_CONFIRMED_STATUSES.has(order?.status)
  ).length;
}

// ── Rekap Jenis Pekerjaan (Dashboard) ──────────────────────────────
const toISOLocal = (d) => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); };
const fmtDayMon = (d) => d.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
// Rentang periode dari mode ("minggu"/"bulan") + offset (0=sekarang, -1=sebelumnya).
function workPeriodRange(mode, offset) {
  const now = new Date();
  if (mode === "bulan") {
    const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
    return { start: toISOLocal(first), end: toISOLocal(last), label: first.toLocaleDateString("id-ID", { month: "long", year: "numeric" }) };
  }
  const dow = now.getDay();                       // 0=Minggu
  const mon = new Date(now); mon.setDate(now.getDate() - ((dow + 6) % 7) + offset * 7);
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  return { start: toISOLocal(mon), end: toISOLocal(sun), label: `${fmtDayMon(mon)} – ${fmtDayMon(sun)} ${sun.getFullYear()}` };
}
// Hitung agregat jenis pekerjaan dari laporan VERIFIED (units jsonb per unit).
// cleaning/install = per UNIT, kapasitor = per unit (pcs), freon = per JOB (split bayar/free via invoice gratis).
export function computeWorkStats(reports, invMap) {
  const s = { cleaning: 0, install: 0, kapasitor: 0, freonJobs: 0, freonAddJobs: 0, freonVacJobs: 0, freonPaid: 0, freonFree: 0 };
  for (const r of reports) {
    if (r.dashboard_aggregated) {
      s.cleaning += Number(r.cleaning_count) || 0;
      s.install += Number(r.install_count) || 0;
      s.kapasitor += Number(r.kapasitor_count) || 0;
      const hasFreonAdd = r.has_freon_add === true;
      const hasFreonVac = r.has_freon_vac === true;
      if (hasFreonAdd) s.freonAddJobs++;
      if (hasFreonVac) s.freonVacJobs++;
      if (hasFreonAdd || hasFreonVac) {
        s.freonJobs++;
        const inv = invMap[r.job_id];
        const gratis = inv && (inv.repair_gratis === true || inv.repair_gratis === "true" || inv.repair_gratis === "t" || Number(inv.total) === 0);
        if (gratis) s.freonFree++; else s.freonPaid++;
      }
      continue;
    }
    const svc = String(r.service || "");
    const units = Array.isArray(r.units) ? r.units : [];
    const nUnits = units.length || Number(r.total_units) || 0;
    if (svc === "Cleaning") s.cleaning += nUnits;
    if (svc === "Install") s.install += nUnits;
    let hasFreonAdd = false, hasFreonVac = false;
    for (const u of units) {
      const p = (Array.isArray(u?.pekerjaan) ? u.pekerjaan : []).join(" | ");
      if (svc !== "Cleaning" && /cleaning/i.test(p)) s.cleaning++;
      if (svc !== "Install" && (/bongkar pasang/i.test(p) || (/(pemasangan|pasang)/i.test(p) && /(unit|bracket|indoor|outdoor)/i.test(p)))) s.install++;
      if (/kapasitor/i.test(p)) s.kapasitor++;
      if (/penambahan freon/i.test(p)) hasFreonAdd = true;
      if (/kuras vacum|jasa vacum/i.test(p)) hasFreonVac = true;
    }
    if (hasFreonAdd) s.freonAddJobs++;
    if (hasFreonVac) s.freonVacJobs++;
    if (hasFreonAdd || hasFreonVac) {
      s.freonJobs++;
      const inv = invMap[r.job_id];
      // repair_gratis = kolom TEXT → nilainya string "true"/"false"; total 0 = gratis juga.
      const gratis = inv && (inv.repair_gratis === true || inv.repair_gratis === "true" || inv.repair_gratis === "t" || Number(inv.total) === 0);
      if (gratis) s.freonFree++; else s.freonPaid++;
    }
  }
  return s;
}

const EMPTY_MONTHLY_WORK = Object.freeze({
  cleaning_total: 0,
  cleaning_split_wall: 0,
  cleaning_cassette: 0,
  cleaning_split_duct: 0,
  cleaning_standing: 0,
  cleaning_other: 0,
  installation_units: 0,
  capacitor_units: 0,
  freon_total: 0,
  freon_paid: 0,
  freon_warranty: 0,
  freon_free: 0,
  freon_unclassified: 0,
});

const monthPeriod = (offset = 0) => {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return {
    start: toISOLocal(first),
    label: first.toLocaleDateString("id-ID", { month: "long", year: "numeric" }),
  };
};

const normalizeMonthlyWorkSummary = (payload) => {
  const raw = payload?.counts || payload || {};
  return Object.fromEntries(Object.keys(EMPTY_MONTHLY_WORK).map(key => [key, Number(raw?.[key]) || 0]));
};

function DashboardView({ ordersData, invoicesData, inventoryData, teknisiData, omsetView, setOmsetView, waConversations, bulanIni, setActiveMenu, setInvoiceFilter, openInvoiceQueue, setModalOrder, setWaPanel, setWaTekTarget, setModalWaTek, getTechColor, triggerRekapHarian, openLaporanModal, openBAPModal, openMaterialBringModal, openJobReport, materialsBroughtMap, sendWA, dispatchWA, setSelectedInvoice, setModalPDF, customersData, laporanReports, findCustomer, setSelectedCustomer, setCustomerTab, setHistoryPreview, expensesData, apiHeaders, bapEnabled, bootstrapReady = true }) {
  // Fase 1: primitif global dari AppContext.
  const { currentUser, isMobile, fmt, showNotif, TODAY, addAgentLog, supabase } = useAppContext();
const role = currentUser?.role || "Admin";
// Dashboard difokuskan untuk operasional. Seluruh angka keuangan tersedia di
// menu Statistik dan sengaja tidak dimuat/ditampilkan di halaman ini.
const showFinancialDashboard = false;
const [gridDate, setGridDate] = useState(TODAY);
const [dashboardDay, setDashboardDay] = useState(null);
const hariIni = new Date(TODAY + "T00:00:00+07:00").toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

// ── Data untuk Analitik Keuangan (Owner) — WAJIB dipanggil sebelum early-return
// dashboard Teknisi/Helper di bawah supaya urutan hook konsisten tiap render.
//
// Kenapa fetch terpisah: props `invoicesData`/`ordersData` sengaja di-cap 300/500 baris
// TERBARU (reads.js) demi speed login. Untuk grafik tren 6 bulan itu fatal — per 11 Agu
// 2026 cap 300 hanya menjangkau invoice sejak 20 Juli, jadi Apr–Jun tampil Rp 0 padahal
// nyatanya 141jt/179jt/189jt, dan Juli tampil 69jt dari 201jt yang sebenarnya.
// Pola sama dengan ReportsView (Statistik) — biar dua halaman ini tidak lagi beda angka.
const [finOrders, setFinOrders] = useState(null);
const [finInvoices, setFinInvoices] = useState(null);
const [finPayroll, setFinPayroll] = useState(null);
const [finReports, setFinReports] = useState(null);
const [finExpenses, setFinExpenses] = useState(null);
// Rekap jenis pekerjaan: mode ("minggu"/"bulan") + offset (0=periode berjalan, geser prev/next)
const [workMode, setWorkMode] = useState("bulan");
const [workOffset, setWorkOffset] = useState(0);
const [workMonthOffset, setWorkMonthOffset] = useState(0);
const [monthlyWork, setMonthlyWork] = useState(EMPTY_MONTHLY_WORK);
const [monthlyWorkLoading, setMonthlyWorkLoading] = useState(false);
const [monthlyWorkError, setMonthlyWorkError] = useState("");
const [monthlyWorkRetry, setMonthlyWorkRetry] = useState(0);
const monthlyWorkCache = useRef(new Map());
useEffect(() => {
  if (!bootstrapReady || !["Owner", "Admin"].includes(role) || !supabase) return;
  let cancelled = false;
  // Jangan tampilkan snapshot tanggal sebelumnya selama request tanggal baru berjalan.
  // Data bootstrap lokal menjadi fallback sementara dan mencegah baris/tanggal tertukar.
  setDashboardDay(null);
  (async () => {
    const { data, error } = await measureAsync(
      "dashboard.snapshot_v2",
      () => fetchDashboardSnapshotV2(supabase, gridDate),
      { role, date: gridDate },
    );
    if (cancelled) return;
    if (error) {
      // Migration 178 belum aktif saat local trial: grid lama tetap berfungsi.
      console.warn("[DASHBOARD_V2] fallback data bootstrap:", error.message);
      setDashboardDay(null);
      return;
    }
    setDashboardDay(data || null);
    void flushPerfMetrics(supabase, role);
  })();
  return () => { cancelled = true; };
}, [bootstrapReady, gridDate, role, supabase]);
useEffect(() => {
  if (!bootstrapReady || !["Owner", "Admin"].includes(role) || !supabase) return;
  const { start } = monthPeriod(workMonthOffset);
  const cached = monthlyWorkCache.current.get(start);
  if (cached) {
    setMonthlyWork(cached);
    setMonthlyWorkError("");
    setMonthlyWorkLoading(false);
    return;
  }

  let cancelled = false;
  setMonthlyWorkLoading(true);
  setMonthlyWorkError("");
  (async () => {
    try {
      const { data, error } = await measureAsync(
        "dashboard.monthly_work_summary",
        () => fetchDashboardMonthlyWorkSummary(supabase, start),
        { role, month: start },
      );
      if (error) throw error;
      const normalized = normalizeMonthlyWorkSummary(data);
      monthlyWorkCache.current.set(start, normalized);
      if (!cancelled) setMonthlyWork(normalized);
      void flushPerfMetrics(supabase, role);
    } catch (error) {
      console.error("[DASHBOARD_WORK_SUMMARY] gagal memuat agregasi:", error);
      if (!cancelled) {
        setMonthlyWork(EMPTY_MONTHLY_WORK);
        setMonthlyWorkError(dashboardReadError(error));
      }
    } finally {
      if (!cancelled) setMonthlyWorkLoading(false);
    }
  })();
  return () => { cancelled = true; };
}, [bootstrapReady, role, supabase, workMonthOffset, monthlyWorkRetry]);
useEffect(() => {
  if (!showFinancialDashboard || !bootstrapReady || !["Owner", "Admin"].includes(role) || !supabase) return;
  let cancelled = false;
  (async () => {
    const sinceReports = toISOLocal(new Date(new Date().getFullYear(), new Date().getMonth() - 6, 1));
    try {
      const snapshot = await measureAsync(
        "dashboard.snapshot_rpc",
        async () => {
          const { data, error } = await fetchDashboardSnapshot(supabase, sinceReports);
          if (error) throw error;
          return data;
        },
        { role },
      );
      if (cancelled) return;
      setFinOrders(snapshot?.orders || []);
      setFinInvoices(snapshot?.invoices || []);
      setFinPayroll(snapshot?.payroll || []);
      setFinReports(snapshot?.reports || []);
      setFinExpenses(snapshot?.expenses || []);
    } catch (e) {
      // Jangan kembali mengunduh seluruh tabel. Panel finansial memang nonaktif dan
      // Statistik/Finance sudah punya RPC khusus. Nilai null mempertahankan fallback
      // bootstrap ringan bila panel ini suatu hari diaktifkan kembali.
      console.warn("[DASHBOARD_RPC] snapshot finansial tidak tersedia:", e?.message || e);
    }
  })();
  return () => { cancelled = true; };
}, [bootstrapReady, role, supabase]);

// ── TEKNISI & HELPER DASHBOARD ─────────────────────────────
if (role === "Teknisi" || role === "Helper") {
  const myName = currentUser?.name || "";
  const techColors = Object.fromEntries([...new Set(ordersData.map(o => o.teknisi).filter(Boolean))].map(n => [n, getTechColor(n, teknisiData)]))
  const myColor = techColors[myName] || cs.accent;
  const myJobs = ordersData.filter(o => isFieldOrderAssigned(o, myName));
  const todayJobs = myJobs.filter(o => o.date === TODAY);
  // "Selesai" = ORDER_DONE_STATUSES (sumber bersama dgn Statistik/reports), BUKAN hanya
  // status literal COMPLETED. Order yang sudah maju ke REPORT_SUBMITTED/INVOICE_APPROVED/
  // PAID tetap pekerjaan yang selesai — dulu dihitung 0 dan bikin Dashboard terlihat
  // "tidak update" padahal datanya sudah benar (temuan 11 Agu 2026).
  const doneCount = myJobs.filter(o => ORDER_DONE_STATUSES.includes(o.status)).length;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Greeting */}
      <div style={{ background: "linear-gradient(135deg," + myColor + "18," + cs.card + ")", border: "1px solid " + myColor + "33", borderRadius: 16, padding: 20, display: "flex", alignItems: "center", gap: 16 }}>
        <div style={{ width: 52, height: 52, borderRadius: 14, background: "linear-gradient(135deg," + myColor + "," + myColor + "88)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 900, fontSize: 22, color: "#fff" }}>{currentUser?.avatar}</div>
        <div>
          <div style={{ fontWeight: 800, fontSize: 20, color: cs.text }}>Halo, {myName} 👋</div>
          <div style={{ fontSize: 12, color: cs.muted, marginTop: 2 }}>{hariIni} · Teknisi AClean</div>
        </div>
      </div>

      {/* Absen mandiri — hanya Teknisi & Helper */}
      <AbsenBanner currentUser={currentUser} supabase={supabase} TODAY={TODAY} showNotif={showNotif} apiHeaders={apiHeaders} />

      {/* My stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: isMobile ? 10 : 12 }}>
        {[
          { icon: "📋", label: "Job Hari Ini", value: todayJobs.length, color: cs.accent },
          { icon: "✅", label: "Total Selesai", value: doneCount, color: cs.green },
        ].map(k => (
          <div key={k.label} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 12, padding: 16, textAlign: "center" }}>
            <div style={{ fontSize: 24, marginBottom: 6 }}>{k.icon}</div>
            <div style={{ fontWeight: 800, fontSize: 24, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: 11, color: cs.muted, marginTop: 3 }}>{k.label}</div>
          </div>
        ))}
      </div>

      {/* Today jobs */}
      <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 18 }}>
        <div style={{ fontWeight: 700, color: cs.text, fontSize: 14, marginBottom: 12 }}>📅 Jadwal Hari Ini</div>
        {todayJobs.length === 0
          ? <div style={{ color: cs.muted, fontSize: 13, textAlign: "center", padding: "20px 0" }}>Tidak ada jadwal hari ini</div>
          : todayJobs.map(o => {
            return (
              <div key={o.id} style={{ background: cs.surface, border: "1px solid " + myColor + "33", borderRadius: 10, marginBottom: 8, overflow: "hidden" }}>
                <div style={{ padding: "12px 14px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontWeight: 800, color: myColor, fontSize: 16 }}>{o.time}</span>
                    <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, background: (statusColor[o.status] || cs.muted) + "22", color: statusColor[o.status] || cs.muted, border: "1px solid " + (statusColor[o.status] || cs.muted) + "33", fontWeight: 700 }}>{statusLabel[o.status] || (o.status || "").replace(/_/g, " ")}</span>
                  </div>
                  <div style={{ fontWeight: 700, color: cs.text, fontSize: 13, marginBottom: 3 }}>{o.customer}</div>
                  <div style={{ fontSize: 12, color: cs.muted, marginBottom: 4 }}>🔧 {o.service} · {o.units} unit</div>
                  <div style={{ fontSize: 11, color: cs.muted }}>📍 {o.address}</div>
                  {o.helper && <div style={{ fontSize: 11, color: cs.accent, marginTop: 3 }}>🤝 Helper: {o.helper}</div>}
                  <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <button onClick={() => { setWaTekTarget({ phone: o.phone, customer: o.customer, service: o.service, time: o.time, address: o.address }); setModalWaTek(true); }}
                      style={{ background: "#25D36622", border: "1px solid #25D36644", color: "#25D366", padding: "7px 14px", borderRadius: 7, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>💬 Chat WA</button>
                    <button onClick={() => { const url = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(o.address); window.open(url, "_blank"); }}
                      style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 7, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>🗺 Maps</button>
                    {(() => {
                      const existingLap = laporanReports.find(lr => lr.job_id === o.id && lr.status !== "PENDING");
                      if (!existingLap && bapEnabled) {
                        return (
                          <button onClick={() => openBAPModal?.(o)}
                            style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 7, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>📋 Buat BAP</button>
                        );
                      }
                      return (
                        <button onClick={() => openLaporanModal(o)}
                          style={{ background: cs.ara + "22", border: "1px solid " + cs.ara + "44", color: cs.ara, padding: "7px 14px", borderRadius: 7, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>📝 Detail Laporan</button>
                      );
                    })()}
                    {(openJobReport || openMaterialBringModal) && (() => {
                      const bCount = (materialsBroughtMap || {})[o.id] || 0;
                      return (
                        <button onClick={() => (openJobReport || openMaterialBringModal)(o)}
                          style={{ background: "#a855f722", border: "1px solid #a855f744", color: "#a855f7", padding: "7px 14px", borderRadius: 7, cursor: "pointer", fontSize: 12, fontWeight: 700, position: "relative" }}>
                          📝 Laporan & Material
                          {bCount > 0 && <span style={{
                            position: "absolute", top: -5, right: -5, background: "#a855f7", color: "#fff",
                            fontSize: 9, fontWeight: 800, padding: "1px 5px", borderRadius: 99,
                          }}>{bCount}</span>}
                        </button>
                      );
                    })()}
                    <button onClick={() => {
                      setHistoryPreview({ jobId: o.id });
                    }}
                      style={{ background: cs.card, border: "1px solid " + cs.border, color: cs.muted, padding: "7px 14px", borderRadius: 7, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>🕐 Riwayat</button>
                  </div>
                </div>
              </div>
            );
          })
        }
      </div>

    </div>
  );
}

// ── OWNER / ADMIN DASHBOARD ────────────────────────────────
// Tanggal pengerjaan = order.date (bukan paid_at). Fallback ke created_at invoice.
const orderDateMap = Object.fromEntries((finOrders || ordersData).map(o => [o.id, o.date]));
// Teknisi utama job = dari ORDER (selalu terisi), bukan invoice.teknisi yang mayoritas NULL.
// invoice.teknisi cuma fallback bila job_id tak ketemu (order terhapus).
const orderTeknisiMap = Object.fromEntries((finOrders || ordersData).filter(o => o.teknisi).map(o => [o.id, o.teknisi]));
function jobDate(inv) {
  return orderDateMap[inv.job_id] || (inv.created_at || "").slice(0, 10) || "";
}

const todayOrders = ordersData.filter(o => o.date === TODAY);
const unpaidSummary = dashboardUnpaidSummary(invoicesData);
const unpaidCount = unpaidSummary.count;
const weekConfirmedCount = dashboardWeekConfirmedCount(ordersData, TODAY);
// Passthrough unit AC: ac_unit_sale & quotation_converted (keduanya jual unit AC, harga unit tidak masuk omset AClean)
const isAcSaleInvoice = (i) => i.invoice_type === "ac_unit_sale" || i.invoice_type === "quotation_converted";
const totalRevBulanIni = (finInvoices || invoicesData).filter(i => i.status === "PAID" && jobDate(i).startsWith(bulanIni)).reduce((a, b) => {
  const passthrough = isAcSaleInvoice(b) ? (b.unit_ac_amount || 0) : 0;
  return a + (b.total || 0) - passthrough;
}, 0);
const lowStock = inventoryData.filter(i => i.status === "CRITICAL" || i.status === "OUT").length;
const garansiKritisD = invoicesData.filter(inv => {
  if (!inv.garansi_expires) return false;
  const d = Math.ceil((new Date(inv.garansi_expires) - new Date()) / 86400000);
  return d >= 0 && d <= 7;
});
const garansiExpireSoon = invoicesData.filter(inv => {
  if (!inv.garansi_expires) return false;
  const d = Math.ceil((new Date(inv.garansi_expires) - new Date()) / 86400000);
  return d >= 0 && d <= 30;
}).sort((a, b) => a.garansi_expires.localeCompare(b.garansi_expires));
// GAP-4: Invoice pending >3 hari
const pendingOldInv = invoicesData.filter(inv => {
  if (inv.status !== "PENDING_APPROVAL") return false;
  const daysPending = Math.ceil((new Date() - new Date(inv.created_at || inv.sent || "")) / 86400000);
  return daysPending > 3;
});
// GAP-6: Approved belum bayar
const approvedUnpaid = invoicesData.filter(inv => inv.status === "APPROVED");
const greeting = role === "Owner" ? "Owner" : "Admin";
// techColors dipakai di omset stats block (IIFE) dan kalender
const techColors = Object.fromEntries(
  [...new Set(ordersData.map(o => o.teknisi).filter(Boolean))].map((n, i) => [
    n, ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#f97316", "#ec4899"][i % 8]
  ])
);

return (
  <div className="workspace-dashboard" style={{ display: "grid", gap: 20 }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: isMobile ? "stretch" : "center", flexDirection: isMobile ? "column" : "row", gap: 14 }}>
      <div>
        <div style={{ fontWeight: 800, fontSize: 22, color: cs.text }}>Selamat pagi, {greeting} 👋</div>
        <div style={{ fontSize: 13, color: cs.muted }}>{hariIni} · ARA aktif memantau</div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {/* Rekap Hari Ini — tombol ringkas di dashboard */}
        {(currentUser?.role === "Owner" || currentUser?.role === "Admin") && (
          <button onClick={() => triggerRekapHarian(TODAY)}
            style={{
              background: cs.surface, border: "1px solid " + cs.border, color: cs.muted,
              padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 13,
              display: "flex", alignItems: "center", gap: 6
            }}>
            📊 Rekap Hari Ini
          </button>
        )}
        <button onClick={() => setModalOrder(true)} style={{ background: "linear-gradient(135deg," + cs.accent + ",#3b82f6)", border: "none", color: "#0a0f1e", padding: "10px 20px", borderRadius: 10, cursor: "pointer", fontWeight: 700, fontSize: 13 }}>+ Order Baru</button>
        <button onClick={() => setWaPanel(true)} style={{ position: "relative", background: cs.card, border: "1px solid #25D36644", color: "#25D366", padding: "10px 16px", borderRadius: 10, cursor: "pointer", fontWeight: 600, fontSize: 13 }}>
          📱 WhatsApp
          {waConversations.filter(wc => wc.unread > 0).length > 0 && (
            <span style={{ position: "absolute", top: -6, right: -6, background: cs.red, color: "#fff", fontSize: 9, fontWeight: 800, borderRadius: "50%", width: 16, height: 16, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {waConversations.filter(wc => wc.unread > 0).reduce((a, b) => a + b.unread, 0)}
            </span>
          )}
        </button>
      </div>
    </div>

    {/* ── GAP-4: Pending invoice >3 hari ── */}
    {pendingOldInv && pendingOldInv.length > 0 && (
      <div style={{ background: "#ef444410", border: "1px solid #ef444440", borderRadius: 14, padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 22 }}>🔴</span>
          <div>
            <div style={{ fontWeight: 800, color: "#ef4444", fontSize: 13 }}>{pendingOldInv.length} Invoice Pending Approval &gt;3 Hari</div>
            <div style={{ fontSize: 11, color: cs.muted }}>Perlu segera diperiksa dan disetujui</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => openInvoiceQueue("PENDING_APPROVAL")} style={{ padding: "7px 14px", borderRadius: 8, background: "#ef444422", border: "1px solid #ef444444", color: "#ef4444", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Lihat Invoice</button>
        </div>
      </div>
    )}
    {/* ── GAP-6: Approved belum bayar ── */}
    {approvedUnpaid && approvedUnpaid.length > 0 && (
      <div style={{ background: cs.yellow + "10", border: "1px solid " + cs.yellow + "40", borderRadius: 14, padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 22 }}>🟡</span>
          <div>
            <div style={{ fontWeight: 800, color: cs.yellow, fontSize: 13 }}>{approvedUnpaid.length} Invoice Approved Belum Dibayar</div>
            <div style={{ fontSize: 11, color: cs.muted }}>Perlu ditindaklanjuti pada menu Invoice</div>
          </div>
        </div>
        <button onClick={() => openInvoiceQueue("APPROVED")} style={{ padding: "7px 14px", borderRadius: 8, background: cs.yellow + "22", border: "1px solid " + cs.yellow + "44", color: cs.yellow, fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Lihat Invoice</button>
      </div>
    )}

    <nav className="workspace-section-nav" aria-label="Bagian dashboard"><a href="#dashboard-overview">Ringkasan</a><a href="#dashboard-work">Kinerja</a><a href="#dashboard-daily">Jadwal harian</a><a href="#dashboard-attention">Tindak lanjut</a></nav>
    <SectionHeading id="dashboard-overview" title="Ringkasan operasional" description="Gambaran pekerjaan dan aktivitas yang perlu dipantau." />
    {/* KPI Cards */}
    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2,1fr)" : "repeat(3,1fr)", gap: 14 }}>
      {[
        { label: "Order Hari Ini", value: todayOrders.length, sub: `${todayOrders.filter(o => o.status === "IN_PROGRESS").length} aktif · ${todayOrders.filter(o => ORDER_DONE_STATUSES.includes(o.status)).length} selesai`, detail: `${weekConfirmedCount} order terkonfirmasi minggu ini`, color: cs.accent, icon: "📋", onClick: () => setActiveMenu("orders") },
        { label: "Invoice Unpaid", value: unpaidCount, sub: "Perlu follow-up", detail: `Estimasi ${fmt(unpaidSummary.total)}`, color: cs.yellow, icon: "🧾", onClick: () => { setActiveMenu("invoice"); setInvoiceFilter("UNPAID"); } },
        { label: "Stok Kritis", value: lowStock, sub: "Perlu restock", color: cs.red, icon: "📦", onClick: () => setActiveMenu("inventory") },
      ].map(kpi => (
        <div key={kpi.label} onClick={kpi.onClick} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 18, cursor: "pointer" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
            <span style={{ fontSize: 24 }}>{kpi.icon}</span>
            <span style={{ fontSize: 11, color: cs.muted }}>{kpi.sub}</span>
          </div>
          <div style={{ fontWeight: 800, fontSize: 26, color: kpi.color, marginBottom: 4 }}>{kpi.value}</div>
          <div style={{ fontSize: 11, color: cs.muted, fontWeight: 600 }}>{kpi.label}</div>
          {kpi.detail && (
            <div style={{ fontSize: 11, color: kpi.color, fontWeight: 700, marginTop: 7 }}>
              {kpi.detail}
            </div>
          )}
        </div>
      ))}
    </div>

    <SectionHeading id="dashboard-work" title="Kinerja pekerjaan" description="Rekap pekerjaan aktual dan tren pada periode yang dipilih." />
    {/* Rekap pekerjaan aktual bulanan — angka unit dari laporan tim VERIFIED. */}
    <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: isMobile ? 14 : 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>🧰 Rekap Pekerjaan Aktual</div>
          <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>Berdasarkan unit pada laporan tim yang sudah terverifikasi</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <button type="button" onClick={() => setWorkMonthOffset(offset => offset - 1)}
            aria-label="Bulan sebelumnya"
            style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid " + cs.border, background: cs.surface, color: cs.text, cursor: "pointer" }}>◀</button>
          <div style={{ minWidth: isMobile ? 118 : 150, textAlign: "center", fontSize: 12, fontWeight: 800, color: cs.text }}>
            {monthPeriod(workMonthOffset).label}
          </div>
          <button type="button" onClick={() => setWorkMonthOffset(offset => Math.min(0, offset + 1))}
            disabled={workMonthOffset >= 0} aria-label="Bulan berikutnya"
            style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid " + cs.border, background: cs.surface, color: cs.text, cursor: workMonthOffset >= 0 ? "default" : "pointer", opacity: workMonthOffset >= 0 ? 0.35 : 1 }}>▶</button>
        </div>
      </div>

      {monthlyWorkError ? (
        <div role="alert" style={{ background: cs.red + "12", border: "1px solid " + cs.red + "44", color: cs.red, borderRadius: 10, padding: "12px 14px", fontSize: 12 }}>
          {monthlyWorkError.message} <span style={{ color: cs.muted }}>Kode: {monthlyWorkError.code}</span>
          <button type="button" disabled={monthlyWorkLoading} onClick={() => { setMonthlyWorkLoading(true); setMonthlyWorkRetry(n => n + 1); }}
            style={{ marginLeft: 12, color: cs.accent, background: cs.surface, border: '1px solid ' + cs.border, borderRadius: 6, padding: '6px 10px' }}>Coba muat rekap</button>
        </div>
      ) : (
        <div style={{ position: "relative", opacity: monthlyWorkLoading ? 0.55 : 1, transition: "opacity .2s" }}>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fit,minmax(190px,1fr))", gap: 10 }}>
            <div style={{ background: cs.surface, border: "1px solid #38bdf844", borderRadius: 11, padding: 13 }}>
              <div style={{ fontSize: 11, color: cs.muted }}>🧼 Cleaning AC</div>
              <div style={{ fontSize: 25, lineHeight: 1.2, fontWeight: 900, color: "#38bdf8", margin: "5px 0 9px" }}>{monthlyWork.cleaning_total}<span style={{ fontSize: 11, color: cs.muted }}> unit</span></div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5, fontSize: 10.5 }}>
                <span style={{ color: cs.muted }}>Split Wall <b style={{ color: cs.text }}>{monthlyWork.cleaning_split_wall}</b></span>
                <span style={{ color: cs.muted }}>Cassette <b style={{ color: cs.text }}>{monthlyWork.cleaning_cassette}</b></span>
                <span style={{ color: cs.muted }}>Split Duct <b style={{ color: cs.text }}>{monthlyWork.cleaning_split_duct}</b></span>
                <span style={{ color: cs.muted }}>Standing <b style={{ color: cs.text }}>{monthlyWork.cleaning_standing}</b></span>
              </div>
              {monthlyWork.cleaning_other > 0 && <div style={{ fontSize: 10, color: cs.yellow, marginTop: 6 }}>Belum dikategorikan: {monthlyWork.cleaning_other}</div>}
            </div>

            {[
              { icon: "🔧", label: "Pemasangan AC (Global)", value: monthlyWork.installation_units, unit: "unit", color: "#a78bfa" },
              { icon: "⚡", label: "Pergantian Kapasitor", value: monthlyWork.capacitor_units, unit: "unit", color: "#f59e0b" },
            ].map(item => (
              <div key={item.label} style={{ background: cs.surface, border: "1px solid " + item.color + "44", borderRadius: 11, padding: 13 }}>
                <div style={{ fontSize: 11, color: cs.muted }}>{item.icon} {item.label}</div>
                <div style={{ fontSize: 25, lineHeight: 1.2, fontWeight: 900, color: item.color, marginTop: 7 }}>{item.value}<span style={{ fontSize: 11, color: cs.muted }}> {item.unit}</span></div>
              </div>
            ))}

            <div style={{ background: cs.surface, border: "1px solid #34d39944", borderRadius: 11, padding: 13 }}>
              <div style={{ fontSize: 11, color: cs.muted }}>❄️ Pekerjaan Freon</div>
              <div style={{ fontSize: 25, lineHeight: 1.2, fontWeight: 900, color: "#34d399", margin: "5px 0 9px" }}>{monthlyWork.freon_total}<span style={{ fontSize: 11, color: cs.muted }}> unit</span></div>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap", fontSize: 10 }}>
                <span style={{ color: cs.green, background: cs.green + "18", padding: "3px 7px", borderRadius: 99 }}>Bayar {monthlyWork.freon_paid}</span>
                <span style={{ color: "#a78bfa", background: "#a78bfa18", padding: "3px 7px", borderRadius: 99 }}>Garansi {monthlyWork.freon_warranty}</span>
                <span style={{ color: cs.accent, background: cs.accent + "18", padding: "3px 7px", borderRadius: 99 }}>Gratis {monthlyWork.freon_free}</span>
                {monthlyWork.freon_unclassified > 0 && <span style={{ color: cs.yellow, background: cs.yellow + "18", padding: "3px 7px", borderRadius: 99 }}>Belum invoice {monthlyWork.freon_unclassified}</span>}
              </div>
            </div>
          </div>
          {monthlyWorkLoading && <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 700, color: cs.accent }}>Memuat rekap…</div>}
        </div>
      )}
    </div>

    {/* ── STATISTIK OMSET PER HARI/MINGGU/BULAN (Owner & Admin) ── */}
    {showFinancialDashboard && (() => {
      const now = new Date();
      const todayStr = TODAY;

      const startOf = (mode) => {
        const d = new Date(now);
        if (mode === "hari") { d.setHours(0, 0, 0, 0); return d; }
        if (mode === "minggu") { d.setDate(d.getDate() - d.getDay()); d.setHours(0, 0, 0, 0); return d; }
        if (mode === "bulan") { d.setDate(1); d.setHours(0, 0, 0, 0); return d; }
        return d;
      };

      // Pendapatan berdasarkan tanggal PENGERJAAN (order.date), bukan tanggal bayar
      const paidInvoices = (finInvoices || invoicesData).filter(i => i.status === "PAID" && jobDate(i));

      // Helper: revenue efektif AClean — skip unit_ac_amount (passthrough) untuk ac_unit_sale & quotation_converted
      const effRev = (i) => (i.total || 0) - (isAcSaleInvoice(i) ? (i.unit_ac_amount || 0) : 0);

      const buildData = (mode) => {
        const start = startOf(mode);
        const filtered = paidInvoices.filter(i => new Date(jobDate(i) + "T00:00:00") >= start);
        if (mode === "hari") {
          // Mode hari: group by jam paid_at (karena job date tidak punya jam)
          const hours = Array.from({ length: 24 }, (_, h) => ({ label: `${String(h).padStart(2, "0")}:00`, total: 0, count: 0 }));
          paidInvoices.filter(i => jobDate(i) === todayStr).forEach(i => {
            const h = i.paid_at ? new Date(i.paid_at).getHours() : new Date().getHours();
            hours[h].total += effRev(i); hours[h].count++;
          });
          return hours.filter((_, h) => h <= new Date().getHours());
        }
        if (mode === "minggu") {
          const days = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
          return Array.from({ length: 7 }, (_, i) => {
            const d = new Date(startOf("minggu")); d.setDate(d.getDate() + i);
            const dStr = d.toISOString().slice(0, 10);
            const dayInv = paidInvoices.filter(inv => jobDate(inv) === dStr);
            return { label: days[d.getDay()], date: dStr, total: dayInv.reduce((s, v) => s + effRev(v), 0), count: dayInv.length };
          });
        }
        if (mode === "bulan") {
          const weeks = [{ label: "Mgg 1", total: 0, count: 0 }, { label: "Mgg 2", total: 0, count: 0 }, { label: "Mgg 3", total: 0, count: 0 }, { label: "Mgg 4+", total: 0, count: 0 }];
          filtered.forEach(i => { const wk = Math.min(Math.floor((new Date(jobDate(i) + "T00:00:00").getDate() - 1) / 7), 3); weeks[wk].total += effRev(i); weeks[wk].count++; });
          return weeks;
        }
        return [];
      };

      const data = buildData(omsetView);
      const maxVal = Math.max(...data.map(d => d.total), 1);
      const totalPeriod = data.reduce((s, d) => s + d.total, 0);
      const totalCount = data.reduce((s, d) => s + d.count, 0);

      // ── Omset per TEKNISI + HELPER (gabung) ──
      const start = startOf(omsetView);
      const paidInPeriod = paidInvoices.filter(i => new Date(jobDate(i) + "T00:00:00") >= start);
      const byPerson = {};

      paidInPeriod.forEach(inv => {
        // Teknisi utama — dari ORDER (reliabel); invoice.teknisi mayoritas NULL → fallback saja.
        // Pakai effRev biar skip unit AC passthrough.
        const tek = orderTeknisiMap[inv.job_id] || inv.teknisi;
        if (tek) {
          if (!byPerson[tek]) byPerson[tek] = { total: 0, count: 0, role: "Teknisi" };
          byPerson[tek].total += effRev(inv);
          byPerson[tek].count++;
        }
      });

      // Job count per orang hari ini (orders, bukan invoice — sudah include helper)
      const todayOrders2 = ordersData.filter(o => o.date === todayStr);
      const jobsToday = {};
      todayOrders2.forEach(o => {
        const crew = o.assigned_members?.length
          ? o.assigned_members
          : [o.teknisi,o.teknisi2,o.teknisi3,o.helper,o.helper2,o.helper3].filter(Boolean);
        [...new Set(crew)].forEach(name => { jobsToday[name] = (jobsToday[name] || 0) + 1; });
      });

      // Semua anggota tim (dari teknisiData)
      const allTeam = teknisiData.filter(t => t.active !== false);

      const teamRanking = Object.entries(byPerson)
        .sort((a, b) => b[1].total - a[1].total);

      return (
        <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 20 }}>

          {/* Header + filter tabs */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>{role === "Owner" ? "📊 Statistik Tim & Omset" : "📊 Statistik Tim"}</div>
              <div style={{ fontSize: 11, color: cs.muted }}>{role === "Owner" ? `${totalCount} transaksi terbayar` : `${todayOrders2.length} order hari ini`}</div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              {["hari", "minggu", "bulan"].map(m => (
                <button key={m} onClick={() => setOmsetView(m)}
                  style={{
                    padding: "5px 12px", borderRadius: 8, fontSize: 12, cursor: "pointer",
                    border: "1px solid " + (omsetView === m ? cs.accent : cs.border),
                    background: omsetView === m ? cs.accent + "22" : cs.surface,
                    color: omsetView === m ? cs.accent : cs.muted, fontWeight: omsetView === m ? 700 : 400
                  }}>
                  {m === "hari" ? "Hari Ini" : m === "minggu" ? "Minggu Ini" : "Bulan Ini"}
                </button>
              ))}
            </div>
          </div>

          {/* Total omset — Owner only; Admin hanya lihat job count */}
          <div style={{ display: "grid", gridTemplateColumns: role === "Owner" ? "1fr 1fr" : "1fr", gap: 10, marginBottom: 14 }}>
            {role === "Owner" && (
              <div style={{ background: cs.green + "18", border: "1px solid " + cs.green + "33", borderRadius: 10, padding: "10px 14px" }}>
                <div style={{ fontSize: 11, color: cs.muted }}>Total Omset</div>
                <div style={{ fontWeight: 800, fontSize: 18, color: cs.green }}>{fmt(totalPeriod)}</div>
              </div>
            )}
            <div style={{ background: cs.accent + "18", border: "1px solid " + cs.accent + "33", borderRadius: 10, padding: "10px 14px" }}>
              <div style={{ fontSize: 11, color: cs.muted }}>Job Hari Ini</div>
              <div style={{ fontWeight: 800, fontSize: 18, color: cs.accent }}>{todayOrders2.length} order</div>
            </div>
          </div>

          {/* Outstanding Invoice Widget — Owner only */}
          {role === "Owner" && (() => {
            const oPending  = invoicesData.filter(i => i.status === "PENDING_APPROVAL");
            const oApproved = invoicesData.filter(i => i.status === "APPROVED");
            const oUnpaid   = invoicesData.filter(i => i.status === "UNPAID");
            const oOverdue  = invoicesData.filter(i => i.status === "OVERDUE");
            const outstandingTotal = [...oPending, ...oApproved, ...oUnpaid, ...oOverdue].reduce((s, i) => s + (i.total || 0), 0);
            const outstandingCount = oPending.length + oApproved.length + oUnpaid.length + oOverdue.length;
            const chips = [
              { label: "Pending Apv", val: oPending.length, amt: oPending.reduce((s,i)=>s+(i.total||0),0), color: cs.accent, filter: "PENDING_APPROVAL" },
              { label: "Approved",    val: oApproved.length, amt: oApproved.reduce((s,i)=>s+(i.total||0),0), color: "#38bdf8", filter: "APPROVED" },
              { label: "Unpaid",      val: oUnpaid.length, amt: oUnpaid.reduce((s,i)=>s+(i.total||0),0), color: cs.yellow, filter: "UNPAID" },
              { label: "Overdue",     val: oOverdue.length, amt: oOverdue.reduce((s,i)=>s+(i.total||0),0), color: cs.red, filter: "OVERDUE" },
            ];
            return (
              <div style={{ background: cs.surface, border: "1px solid " + cs.yellow + "44", borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
                  <div>
                    <div style={{ fontSize: 10, color: cs.muted, marginBottom: 2 }}>⏳ Total Outstanding Invoice</div>
                    <div style={{ fontWeight: 900, fontSize: 22, color: cs.yellow, lineHeight: 1 }}>{fmt(outstandingTotal)}</div>
                    <div style={{ fontSize: 10, color: cs.muted, marginTop: 3 }}>{outstandingCount} invoice belum lunas</div>
                  </div>
                  <button onClick={() => { setActiveMenu("invoice"); setInvoiceFilter("UNPAID"); }}
                    style={{ fontSize: 10, fontWeight: 700, color: cs.accent, background: cs.accent + "18", border: "1px solid " + cs.accent + "33", borderRadius: 6, padding: "4px 10px", cursor: "pointer" }}>
                    Lihat →
                  </button>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 6 }}>
                  {chips.map(c => (
                    <button key={c.label} onClick={() => { setActiveMenu("invoice"); setInvoiceFilter(c.filter); }}
                      style={{ background: c.color + "12", border: "1px solid " + c.color + "33", borderRadius: 8, padding: "6px 8px", cursor: "pointer", textAlign: "left" }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: c.color }}>{c.val}</div>
                      <div style={{ fontSize: 9, color: c.color, fontWeight: 700, marginBottom: 2 }}>{c.label}</div>
                      <div style={{ fontSize: 9, color: cs.muted }}>{fmt(c.amt).replace("Rp ", "")}</div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Rekap Jenis Pekerjaan — per minggu/bulan, geser prev/next */}
          <div style={{ borderTop: "1px solid " + cs.border, paddingTop: 12, marginBottom: 10 }}>
            {(() => {
              const invMap = Object.fromEntries((finInvoices || invoicesData || []).map(i => [i.job_id, i]));
              const { start, end, label } = workPeriodRange(workMode, workOffset);
              const reps = (finReports || laporanReports || []).filter(r => r.status === "VERIFIED" && r.date && r.date >= start && r.date <= end);
              const st = computeWorkStats(reps, invMap);
              const btn = (active) => ({ padding: "3px 10px", borderRadius: 7, fontSize: 11, fontWeight: 700, cursor: "pointer",
                border: "1px solid " + (active ? cs.accent : cs.border), background: active ? cs.accent + "22" : cs.surface, color: active ? cs.accent : cs.muted });
              const nav = (disabled) => ({ padding: "3px 9px", borderRadius: 7, fontSize: 12, border: "1px solid " + cs.border, background: cs.surface, color: cs.text, opacity: disabled ? 0.4 : 1, cursor: disabled ? "default" : "pointer" });
              const Card = ({ icon, label: lb, value, unit, color, extra, sub }) => (
                <div style={{ background: cs.surface, border: "1px solid " + color + "44", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>{icon} {lb}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color, lineHeight: 1 }}>{value}<span style={{ fontSize: 11, color: cs.muted, fontWeight: 600 }}> {unit}</span></div>
                  {extra && <div style={{ fontSize: 10.5, color: cs.muted, marginTop: 5 }}>{extra}</div>}
                  {sub && <div style={{ fontSize: 10, color: cs.muted, marginTop: 2 }}>{sub}</div>}
                </div>
              );
              return (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                    <div style={{ fontSize: 12, fontWeight: 800, color: cs.text }}>🧾 Rekap Jenis Pekerjaan</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <button onClick={() => { setWorkMode("minggu"); setWorkOffset(0); }} style={btn(workMode === "minggu")}>Minggu</button>
                      <button onClick={() => { setWorkMode("bulan"); setWorkOffset(0); }} style={btn(workMode === "bulan")}>Bulan</button>
                      <button onClick={() => setWorkOffset(o => o - 1)} style={nav(false)}>◀</button>
                      <span style={{ minWidth: 120, textAlign: "center", fontSize: 11, fontWeight: 700, color: cs.text }}>{label}</span>
                      <button onClick={() => setWorkOffset(o => Math.min(0, o + 1))} disabled={workOffset >= 0} style={nav(workOffset >= 0)}>▶</button>
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 8 }}>
                    <Card icon="🧼" label="Cleaning" value={st.cleaning} unit="unit" color="#38bdf8" />
                    <Card icon="🔧" label="Pasang AC / Bongkar Pasang" value={st.install} unit="unit" color="#a78bfa" />
                    <Card icon="⚡" label="Ganti Kapasitor" value={st.kapasitor} unit="pcs" color="#f59e0b" />
                    <Card icon="❄️" label="Freon (Tambah + Vacum)" value={st.freonJobs} unit="job" color="#34d399"
                      extra={`💰 ${st.freonPaid} bayar · 🎁 ${st.freonFree} free`} sub={`Penambahan ${st.freonAddJobs} · Kuras Vacum ${st.freonVacJobs}`} />
                  </div>
                  {finReports === null && <div style={{ fontSize: 10, color: cs.muted, marginTop: 6 }}>⏳ Memuat data lengkap…</div>}
                </>
              );
            })()}
          </div>

          {/* Ranking omset per teknisi — Owner only */}
          {role === "Owner" && teamRanking.length > 0 && (
            <div style={{ borderTop: "1px solid " + cs.border, paddingTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: cs.muted, marginBottom: 8 }}>
                🏆 Omset {omsetView === "hari" ? "Hari Ini" : omsetView === "minggu" ? "Minggu Ini" : "Bulan Ini"} per Teknisi
              </div>
              <div style={{ display: "grid", gap: 5 }}>
                {teamRanking.map(([name, stat], idx) => {
                  const col = techColors[name] || cs.accent;
                  const pct = totalPeriod > 0 ? Math.round(stat.total / totalPeriod * 100) : 0;
                  return (
                    <div key={name} style={{
                      display: "flex", alignItems: "center", gap: 10,
                      background: cs.surface, borderRadius: 8, padding: "8px 12px"
                    }}>
                      <div style={{
                        width: 22, height: 22, borderRadius: 6,
                        background: col + "33", display: "flex", alignItems: "center",
                        justifyContent: "center", fontSize: 11, fontWeight: 800, color: col
                      }}>
                        {idx + 1}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: cs.text }}>{name}</div>
                        {/* Progress bar */}
                        <div style={{ height: 3, background: cs.border, borderRadius: 99, marginTop: 3, overflow: "hidden" }}>
                          <div style={{ height: "100%", width: pct + "%", background: col, borderRadius: 99, transition: "width .3s" }} />
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: cs.green }}>{fmt(stat.total)}</div>
                        <div style={{ fontSize: 10, color: cs.muted }}>{stat.count} inv · {pct}%</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      );
    })()}

    {/* ── SLA ALERT WIDGET ── */}
    {(() => {
      const now3 = new Date();
      const slaOrders = ordersData.filter(o => {
        if (o.status !== "DISPATCHED" && o.status !== "CONFIRMED") return false;
        if (!o.date || !o.time || o.date !== TODAY) return false;
        const bMs = (o.date && o.time ? new Date(o.date + "T" + o.time + ":00").getTime() : 0);
        return now3.getTime() > bMs + 30 * 60 * 1000;
      });
      if (slaOrders.length === 0) return null;
      return (
        <div style={{ background: "#ef444412", border: "1px solid #ef444433", borderRadius: 12, padding: "14px 16px", marginBottom: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: "#ef4444", marginBottom: 8 }}>⚠️ SLA Alert — {slaOrders.length} order belum konfirmasi tiba</div>
          {slaOrders.map(o => (
            <div key={o.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 10px", background: "#ef444408", borderRadius: 8, marginBottom: 4 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: cs.text }}>{o.customer}</div>
                <div style={{ fontSize: 11, color: cs.muted }}>👷 {o.teknisi || "-"} · ⏰ booking {o.time}</div>
              </div>
              <span style={{ fontSize: 10, background: "#ef444420", color: "#ef4444", padding: "3px 8px", borderRadius: 99, fontWeight: 700 }}>BELUM TIBA</span>
            </div>
          ))}
        </div>
      );
    })()}


    <SectionHeading id="dashboard-daily" title="Pekerjaan harian" description="Tinjau tim, laporan, dan invoice per pekerjaan." />
    {/* ── GRID ORDER HARIAN ── */}
    {(() => {
      // Semua tanggal unik yang punya order, sorted ascending
      const orderDates = [...new Set(ordersData.map(o => o.date).filter(Boolean))].sort();

      // Navigasi ke tanggal terdekat sebelum/sesudah yang punya order
      const navDate = (current, dir) => {
        if (dir === -1) {
          // Mundur: ambil tanggal terbesar yang < current
          const prev = orderDates.filter(d => d < current);
          return prev.length > 0 ? prev[prev.length - 1] : current;
        } else {
          // Maju: ambil tanggal terkecil yang > current
          const next = orderDates.filter(d => d > current);
          return next.length > 0 ? next[0] : current;
        }
      };

      const hasPrev = dashboardDay ? !!dashboardDay.previous_date : orderDates.some(d => d < gridDate);
      const hasNext = dashboardDay ? !!dashboardDay.next_date : orderDates.some(d => d > gridDate);

      const rpcRows = Array.isArray(dashboardDay?.rows) ? dashboardDay.rows : null;
      const gridOrders = (rpcRows ? rpcRows.map(row => row.order) : ordersData.filter(o => o.date === gridDate)).sort((a, b) => {
        const tekA = (a.teknisi || "").toLowerCase();
        const tekB = (b.teknisi || "").toLowerCase();
        if (tekA !== tekB) return tekA.localeCompare(tekB);
        return (a.time || "").localeCompare(b.time || "");
      });

      // Build lookup: job_id → invoice
      const invByJob = {};
      invoicesData.forEach(i => { if (i.job_id) invByJob[i.job_id] = i; });
      rpcRows?.forEach(row => { if (row.invoice?.job_id) invByJob[row.invoice.job_id] = row.invoice; });

      // Build lookup: job_id → laporan
      const lapByJob = {};
      laporanReports.forEach(r => { if (r.job_id) lapByJob[r.job_id] = r; });
      rpcRows?.forEach(row => { if (row.report?.job_id) lapByJob[row.report.job_id] = row.report; });

      const gridDateLabel = new Date(gridDate + "T00:00:00+07:00").toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
      const isToday = gridDate === TODAY;

      // Summary counts
      const totalOrders   = gridOrders.length;
      const laporanMasuk  = gridOrders.filter(o => lapByJob[o.id]).length;
      const invBelum      = gridOrders.filter(o => !invByJob[o.id]).length;
      const rcTerkirim    = gridOrders.filter(o => !!lapByJob[o.id]?.report_card_sent_at).length;
      const estimasiTotal = gridOrders.reduce((sum, order) => sum + (invByJob[order.id]?.total || 0), 0);

      // Nilai invoice harian tetap terlihat untuk audit cepat Owner/Admin.
      const COLS = "200px 120px 110px 80px 120px 110px 100px 150px";

      const colH = (label, extra = {}) => (
        <div style={{ padding: "10px 12px", fontSize: 10, fontWeight: 700, color: cs.muted, textTransform: "uppercase", letterSpacing: "0.5px", ...extra }}>{label}</div>
      );

      const badge = (txt, color, bg) => (
        <span style={{ display: "inline-flex", alignItems: "center", fontSize: 10, fontWeight: 700, padding: "3px 8px", borderRadius: 99, background: bg || color + "22", color, border: "1px solid " + color + "44", whiteSpace: "nowrap" }}>{txt}</span>
      );

      const invStatusBadge = (inv) => {
        if (!inv) return badge("Belum Ada", cs.muted, cs.muted + "15");
        const map = {
          PAID: [cs.green, "✓ PAID"],
          UNPAID: [cs.yellow, "UNPAID"],
          OVERDUE: [cs.red, "OVERDUE"],
          PENDING_APPROVAL: [cs.accent, "PENDING APV"],
          APPROVED: ["#38bdf8", "APPROVED"],
        };
        const [color, label] = map[inv.status] || [cs.muted, inv.status];
        if (inv.repair_gratis) return badge("Gratis", cs.red, cs.red + "11");
        return badge(label, color);
      };

      const summaryItems = [
        { val: totalOrders,         lbl: "Total Order",          color: cs.accent },
        { val: laporanMasuk,        lbl: "Laporan Masuk",        color: cs.green },
        { val: invBelum,            lbl: "Invoice Belum Dibuat", color: cs.yellow },
        { val: rcTerkirim,          lbl: "Report Card Terkirim", color: "#c084fc" },
        { val: fmt(estimasiTotal),  lbl: "Estimasi Pemasukan",   color: cs.green },
      ];

      return (
        <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, overflow: "hidden" }}>

          {/* Date navigation */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: "1px solid " + cs.border, flexWrap: "wrap" }}>
            <button onClick={() => hasPrev && setGridDate(dashboardDay?.previous_date || navDate(gridDate, -1))}
              style={{ background: cs.surface, border: "1px solid " + cs.border, color: hasPrev ? cs.text : cs.border, padding: "6px 12px", borderRadius: 8, cursor: hasPrev ? "pointer" : "default", fontSize: 12, fontWeight: 600, opacity: hasPrev ? 1 : 0.3 }}>◀</button>
            <div style={{ flex: 1, textAlign: "center" }}>
              <div style={{ fontWeight: 800, fontSize: 14, color: cs.text }}>
                📋 {gridDateLabel}
                {isToday && <span style={{ marginLeft: 8, fontSize: 10, background: cs.accent + "22", color: cs.accent, border: "1px solid " + cs.accent + "44", borderRadius: 99, padding: "2px 8px", fontWeight: 700 }}>Hari Ini</span>}
              </div>
              <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>
                {totalOrders} order · {gridOrders.filter(o => ORDER_DONE_STATUSES.includes(o.status)).length} selesai · {gridOrders.filter(o => o.status === "IN_PROGRESS").length} aktif · {gridOrders.filter(o => o.status === "PENDING").length} pending
              </div>
            </div>
            {!isToday && (
              <button onClick={() => setGridDate(TODAY)}
                style={{ background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "6px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>Hari Ini</button>
            )}
            <button onClick={() => hasNext && setGridDate(dashboardDay?.next_date || navDate(gridDate, 1))}
              style={{ background: cs.surface, border: "1px solid " + cs.border, color: hasNext ? cs.text : cs.border, padding: "6px 12px", borderRadius: 8, cursor: hasNext ? "pointer" : "default", fontSize: 12, fontWeight: 600, opacity: hasNext ? 1 : 0.3 }}>▶</button>
          </div>

          {/* Summary bar */}
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2,minmax(0,1fr))" : `repeat(${summaryItems.length},1fr)`, borderBottom: "1px solid " + cs.border }}>
            {summaryItems.map(s => (
              <div key={s.lbl} style={{ padding: "10px 14px", borderRight: "1px solid " + cs.border }}>
                <div style={{ fontWeight: 800, fontSize: s.lbl === "Estimasi Pemasukan" ? 13 : 20, color: s.color }}>{s.val}</div>
                <div style={{ fontSize: 10, color: cs.muted, marginTop: 2 }}>{s.lbl}</div>
              </div>
            ))}
          </div>

          {isMobile && <div style={{ padding: "8px 14px", color: cs.muted, fontSize: 11 }}>Geser tabel ke samping untuk melihat semua kolom →</div>}
          <div role="region" aria-label="Tabel pekerjaan harian, dapat digeser ke samping" tabIndex={0} style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
          <div style={{ minWidth: isMobile ? 950 : 0 }}>
          {/* Grid header */}
          <div style={{ display: "grid", gridTemplateColumns: COLS, background: cs.surface, borderBottom: "1px solid " + cs.border }}>
            {colH("Detail Job")}
            {colH("Team")}
            {colH("Status", { textAlign: "center" })}
            {colH("Laporan", { textAlign: "center" })}
            {colH("Invoice Value", { textAlign: "right", paddingRight: 14 })}
            {colH("Invoice Status", { textAlign: "center" })}
            {colH("Report Card", { textAlign: "center" })}
            {colH("Aksi", { textAlign: "center" })}
          </div>

          {/* Grid rows */}
          {gridOrders.length === 0 ? (
            <div style={{ padding: "32px 0", textAlign: "center", color: cs.muted, fontSize: 13 }}>
              Tidak ada order pada tanggal ini
            </div>
          ) : gridOrders.map(o => {
            const inv   = invByJob[o.id] || null;
            const lap   = lapByJob[o.id] || null;
            const isGaransi = (o.service || "").toLowerCase().includes("complain") || (o.type || "").toLowerCase().includes("garansi");
            const sc    = statusColor[o.status] || cs.muted;
            const tekCol = techColors[o.teknisi] || cs.accent;

            return (
              <div key={o.id} className="grid-row-dash" style={{
                display: "grid", gridTemplateColumns: COLS,
                borderBottom: "1px solid " + cs.border + "88",
                background: isGaransi ? cs.red + "08" : "transparent",
                transition: "background 0.15s",
              }}
                onMouseEnter={e => e.currentTarget.style.background = isGaransi ? cs.red + "14" : cs.accent + "08"}
                onMouseLeave={e => e.currentTarget.style.background = isGaransi ? cs.red + "08" : "transparent"}
              >
                {/* Detail Job */}
                <div style={{ padding: "11px 12px", display: "flex", flexDirection: "column", justifyContent: "center", gap: 2, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, color: isGaransi ? cs.red : cs.text, fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{o.customer}</div>
                  <div style={{ fontSize: 10, color: cs.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {o.service} · {o.units} unit · {o.time || "—"}
                    {isGaransi && <span style={{ marginLeft: 5, background: cs.red + "22", color: cs.red, borderRadius: 4, padding: "1px 5px", fontSize: 9 }}>Garansi</span>}
                  </div>
                </div>

                {/* Team */}
                <div style={{ padding: "11px 12px", display: "flex", flexDirection: "column", justifyContent: "center", gap: 2, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: tekCol, flexShrink: 0, display: "inline-block" }} />
                    <span style={{ fontSize: 11, color: cs.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 85 }}>{o.teknisi || "—"}</span>
                  </div>
                  <div style={{ fontSize: 10, color: cs.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 110 }}>
                    {o.helper ? "🤝 " + o.helper : "— Tanpa Helper"}
                  </div>
                </div>

                {/* Status */}
                <div style={{ padding: "11px 12px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {badge(statusLabel[o.status] || (o.status || "").replace(/_/g, " "), sc)}
                </div>

                {/* Laporan */}
                <div style={{ padding: "11px 12px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {lap
                    ? badge("✓ Ya", cs.green)
                    : badge("✗ Belum", cs.red)}
                </div>

                {/* Invoice Value — ringkasan harian Owner/Admin */}
                <div style={{ padding: "11px 14px 11px 12px", display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: inv?.total > 0 ? cs.green : cs.muted }}>
                    {inv?.total > 0 ? fmt(inv.total) : "—"}
                  </span>
                </div>

                {/* Invoice Status */}
                <div style={{ padding: "11px 12px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {invStatusBadge(inv)}
                </div>

                {/* Report Card */}
                <div style={{ padding: "11px 12px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {lap?.report_card_sent_at
                    ? badge(`📨 ${lap.report_card_sent_count || 1}x`, "#25d366")
                    : badge("✗ Belum", cs.muted)}
                </div>

                {/* Aksi */}
                <div style={{ padding: "8px 10px", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                  <button
                    onClick={() => { if (inv) { setSelectedInvoice(invoicesData.find(x => x.id === inv.id) || inv); setModalPDF(true); } }}
                    title={inv ? "Buka Invoice" : "Invoice belum ada"}
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 4,
                      fontSize: 10, fontWeight: 700, padding: "4px 8px", borderRadius: 6, cursor: inv ? "pointer" : "not-allowed",
                      background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent,
                      opacity: inv ? 1 : 0.35, whiteSpace: "nowrap",
                    }}>🧾 Invoice</button>
                  <button
                    onClick={() => { if (lap) openLaporanModal(o); }}
                    title={lap ? "Buka Report Card" : "Laporan belum masuk"}
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 4,
                      fontSize: 10, fontWeight: 700, padding: "4px 8px", borderRadius: 6, cursor: lap ? "pointer" : "not-allowed",
                      background: "#25d36622", border: "1px solid #25d36644", color: "#25d366",
                      opacity: lap ? 1 : 0.35, whiteSpace: "nowrap",
                    }}>📄 RC</button>
                </div>
              </div>
            );
          })}

          </div>
          </div>
          {/* Footer operasional — Owner & Admin */}
          {gridOrders.length > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 16px", background: cs.surface, borderTop: "2px solid " + cs.border, gap: 14, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", fontSize: 11, fontWeight: 700, color: cs.muted, gap: 14 }}>
                TOTAL HARI INI
                <span style={{ color: cs.accent }}>{totalOrders} Order</span>
                <span style={{ color: cs.green }}>{laporanMasuk} Laporan</span>
                <span style={{ color: "#25d366" }}>{rcTerkirim} RC Terkirim</span>
                <span style={{ color: cs.yellow }}>{invBelum} Belum Invoice</span>
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, color: cs.green, whiteSpace: "nowrap" }}>
                Total {fmt(estimasiTotal)}
              </div>
            </div>
          )}
        </div>
      );
    })()}

    <SectionHeading id="dashboard-attention" title="Perlu tindak lanjut" description="Antrean invoice dan kondisi stok yang memerlukan perhatian." />
    {/* Invoice + Stok alerts */}
    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 14 }}>

      {/* ── Invoice Perlu Tindakan ── */}
      {(() => {
        const actionInvoices = invoicesData.filter(i => i.status !== "PAID");
        const overdueCount = actionInvoices.filter(i => i.status === "OVERDUE").length;
        const pendingCount = actionInvoices.filter(i => i.status === "PENDING_APPROVAL").length;
        const unpaidCount2 = actionInvoices.filter(i => i.status === "UNPAID").length;
        return (
          <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, overflow: "hidden" }}>
            {/* Header */}
            <div style={{ padding: "14px 16px", borderBottom: "1px solid " + cs.border, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 14, color: cs.text }}>🧾 Invoice Perlu Tindakan</div>
                <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>{actionInvoices.length} invoice perlu diperiksa</div>
              </div>
              <button onClick={() => setActiveMenu("invoice")}
                style={{ fontSize: 11, fontWeight: 700, color: cs.accent, background: cs.accent + "18", border: "1px solid " + cs.accent + "33", borderRadius: 7, padding: "5px 10px", cursor: "pointer" }}>
                Lihat Semua
              </button>
            </div>

            {/* Summary chips */}
            <div style={{ display: "flex", gap: 8, padding: "10px 16px", borderBottom: "1px solid " + cs.border, flexWrap: "wrap" }}>
              {[
                { label: "OVERDUE", val: overdueCount, color: cs.red, filter: "OVERDUE" },
                { label: "PENDING APV", val: pendingCount, color: cs.accent, filter: "PENDING_APPROVAL" },
                { label: "UNPAID", val: unpaidCount2, color: cs.yellow, filter: "UNPAID" },
              ].map(chip => (
                <button key={chip.label} onClick={() => { setActiveMenu("invoice"); setInvoiceFilter(chip.filter); }}
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10, fontWeight: 700,
                    padding: "4px 10px", borderRadius: 99, cursor: "pointer",
                    background: chip.color + "18", border: "1px solid " + chip.color + "44", color: chip.color }}>
                  <span style={{ fontWeight: 900, fontSize: 12 }}>{chip.val}</span> {chip.label}
                </button>
              ))}
            </div>

            {/* Invoice rows */}
            <div style={{ maxHeight: 320, overflowY: "auto" }}>
              {actionInvoices.length === 0 ? (
                <div style={{ padding: "24px 0", textAlign: "center", color: cs.muted, fontSize: 13 }}>✓ Semua invoice sudah terbayar</div>
              ) : actionInvoices.map(inv => {
                const sc = statusColor[inv.status] || cs.muted;
                const isOverdue = inv.status === "OVERDUE";
                return (
                  <div key={inv.id}
                    style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 16px", borderBottom: "1px solid " + cs.border + "60",
                      background: isOverdue ? cs.red + "06" : "transparent", transition: "background .15s", cursor: "pointer" }}
                    onMouseEnter={e => e.currentTarget.style.background = isOverdue ? cs.red + "12" : cs.accent + "08"}
                    onMouseLeave={e => e.currentTarget.style.background = isOverdue ? cs.red + "06" : "transparent"}
                    onClick={() => { setSelectedInvoice(inv); setModalPDF(true); }}
                  >
                    <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 4, background: sc + "22", color: sc, fontWeight: 700, border: "1px solid " + sc + "33", whiteSpace: "nowrap", flexShrink: 0 }}>
                      {inv.status.replace(/_/g, " ")}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: isOverdue ? cs.red : cs.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{inv.customer}</div>
                      <div style={{ fontSize: 10, color: cs.muted }}>{inv.service || "Invoice"}{inv.garansi_expires ? " · 🔒 Garansi" : ""}</div>
                    </div>
                    <button onClick={e => { e.stopPropagation(); setSelectedInvoice(inv); setModalPDF(true); }}
                      style={{ background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "4px 8px", borderRadius: 6, cursor: "pointer", fontSize: 10, fontWeight: 700, flexShrink: 0 }}>
                      Preview
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* ── Stok Perlu Restock ── */}
      {(() => {
        const problemItems = inventoryData.filter(i => i.status !== "OK");
        const outItems = problemItems.filter(i => i.status === "OUT");
        const critItems = problemItems.filter(i => i.status === "CRITICAL");
        const warnItems = problemItems.filter(i => i.status === "WARNING");

        const stockColor = { OUT: cs.red, CRITICAL: "#f97316", WARNING: cs.yellow };

        return (
          <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, overflow: "hidden" }}>
            {/* Header */}
            <div style={{ padding: "14px 16px", borderBottom: "1px solid " + cs.border, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 14, color: cs.text }}>📦 Stok Perlu Restock</div>
                <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>{problemItems.length} item bermasalah</div>
              </div>
              <button onClick={() => setActiveMenu("inventory")}
                style={{ fontSize: 11, fontWeight: 700, color: cs.accent, background: cs.accent + "18", border: "1px solid " + cs.accent + "33", borderRadius: 7, padding: "5px 10px", cursor: "pointer" }}>
                Inventori
              </button>
            </div>

            {/* Summary chips */}
            <div style={{ display: "flex", gap: 8, padding: "10px 16px", borderBottom: "1px solid " + cs.border, flexWrap: "wrap" }}>
              {[
                { label: "OUT", val: outItems.length, color: cs.red },
                { label: "CRITICAL", val: critItems.length, color: "#f97316" },
                { label: "WARNING", val: warnItems.length, color: cs.yellow },
              ].map(chip => (
                <span key={chip.label} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10, fontWeight: 700,
                  padding: "4px 10px", borderRadius: 99,
                  background: chip.color + "18", border: "1px solid " + chip.color + "44", color: chip.color }}>
                  <span style={{ fontWeight: 900, fontSize: 12 }}>{chip.val}</span> {chip.label}
                </span>
              ))}
            </div>

            {/* Stock rows */}
            <div style={{ maxHeight: 320, overflowY: "auto" }}>
              {problemItems.length === 0 ? (
                <div style={{ padding: "24px 0", textAlign: "center", color: cs.muted, fontSize: 13 }}>✓ Semua stok aman</div>
              ) : problemItems.map(item => {
                const sc = stockColor[item.status] || cs.muted;
                const isOut = item.status === "OUT";
                return (
                  <div key={item.code}
                    style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 16px", borderBottom: "1px solid " + cs.border + "60",
                      background: isOut ? cs.red + "06" : "transparent", transition: "background .15s", cursor: "pointer" }}
                    onMouseEnter={e => e.currentTarget.style.background = isOut ? cs.red + "12" : cs.accent + "08"}
                    onMouseLeave={e => e.currentTarget.style.background = isOut ? cs.red + "06" : "transparent"}
                    onClick={() => setActiveMenu("inventory")}
                  >
                    <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 4, background: sc + "22", color: sc, fontWeight: 700, border: "1px solid " + sc + "33", whiteSpace: "nowrap", flexShrink: 0 }}>
                      {item.status}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: isOut ? cs.red : cs.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</div>
                      <div style={{ fontSize: 10, color: cs.muted }}>Stok: {displayStock(item)} {item.unit}</div>
                    </div>
                    {/* Mini stock bar */}
                    <div style={{ width: 40, flexShrink: 0 }}>
                      <div style={{ height: 4, background: cs.border, borderRadius: 99, overflow: "hidden" }}>
                        <div style={{
                          height: "100%", borderRadius: 99, background: sc,
                          width: item.status === "OUT" ? "0%" : item.status === "CRITICAL" ? "20%" : "50%",
                          transition: "width .3s"
                        }} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}
    </div>
    {/* ── FINANCIAL ANALYTICS — Owner only ── */}
    {showFinancialDashboard && currentUser?.role === "Owner" && (() => {
      const [bY, bM] = bulanIni.split("-").map(Number);
      const months = Array.from({ length: 6 }, (_, i) => {
        let m = bM - (5 - i);
        let y = bY;
        while (m <= 0) { m += 12; y--; }
        const prefix = y + "-" + String(m).padStart(2, "0");
        const d = new Date(y, m - 1, 1);
        return {
          prefix,
          label: d.toLocaleDateString("id-ID", { month: "short", year: "2-digit" }),
        };
      });

      // Data historis PENUH (lihat komentar finOrders/finInvoices di atas). Selama fetch
      // belum selesai, fallback ke props ber-cap supaya panel tidak flash kosong.
      const finInv = finInvoices || invoicesData;
      const finOrd = finOrders || ordersData;
      const finOrderDateMap = Object.fromEntries((finOrd || []).filter(o => o.date).map(o => [o.id, o.date]));
      const finJobDate = (inv) => finOrderDateMap[inv.job_id] || (inv.created_at || "").slice(0, 10) || "";

      // ── Biaya gaji per bulan (tabel weekly_payroll — TIDAK ada di `expenses`) ──
      // Basis kas: pakai tanggal dibayar; slip yang belum dibayar dipakai period_end
      // (minggu sudah berjalan = biaya sudah timbul, dan kartunya bernama "Estimasi Profit").
      // Nilai = gaji BERSIH, karena kasbon sudah masuk expenses saat dicairkan.
      const payrollByMonth = {};
      (finPayroll || []).forEach(p => {
        const d = (p.paid_at ? String(p.paid_at).slice(0, 10) : (p.period_end || "")).slice(0, 7);
        if (!d) return;
        const bersih = (Number(p.gross_salary) || 0) + (Number(p.manual_bonus) || 0) - (Number(p.kasbon_deduct) || 0);
        payrollByMonth[d] = (payrollByMonth[d] || 0) + bersih;
      });

      const revenueByMonth = months.map(m => {
        const expLain = (finExpenses || expensesData || []).filter(e => countsAsExpense(e) && (e.date || "").startsWith(m.prefix)).reduce((s, e) => s + (e.amount || 0), 0);
        const gaji = payrollByMonth[m.prefix] || 0;
        return {
          ...m,
          revenue: finInv.filter(i => i.status === "PAID" && finJobDate(i).startsWith(m.prefix)).reduce((s, i) => s + (i.total || 0), 0),
          expenseLain: expLain,
          gaji,
          expenseTotal: expLain + gaji,
        };
      });

      const thisMPrefix = bulanIni;
      const [ty, tm] = bulanIni.split("-").map(Number);
      const lastMPrefix = tm === 1
        ? (ty - 1) + "-12"
        : ty + "-" + String(tm - 1).padStart(2, "0");
      const revThisM = revenueByMonth.find(m => m.prefix === thisMPrefix)?.revenue || 0;
      const revLastM = revenueByMonth.find(m => m.prefix === lastMPrefix)?.revenue || 0;
      const revGrowth = revLastM > 0 ? Math.round(((revThisM - revLastM) / revLastM) * 100) : null;

      const thisM = revenueByMonth.find(m => m.prefix === thisMPrefix);
      const expThisM = thisM?.expenseTotal || 0;
      const gajiThisM = thisM?.gaji || 0;
      const profitThisM = revThisM - expThisM;
      // Outstanding pakai data penuh juga — invoice belum lunas justru cenderung LAMA,
      // paling rawan kepotong cap 300 baris terbaru.
      const unpaidList = finInv.filter(i => i.status === "UNPAID" || i.status === "OVERDUE");
      const unpaidTotal = unpaidList.reduce((s, i) => s + (i.total || 0), 0);

      const byService = {};
      finInv.filter(i => i.status === "PAID" && finJobDate(i).startsWith(thisMPrefix)).forEach(i => {
        const s = i.service || "Lainnya";
        byService[s] = (byService[s] || 0) + (i.total || 0);
      });
      const serviceEntries = Object.entries(byService).sort((a, b) => b[1] - a[1]);
      const svcTotal = serviceEntries.reduce((s, [, v]) => s + v, 0);
      const svcColors = ["#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444", "#06b6d4"];

      const maxBar = Math.max(...revenueByMonth.map(m => Math.max(m.revenue, m.expenseTotal)), 1);

      return (
        <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 20 }}>
          <div style={{ fontWeight: 800, fontSize: 15, color: cs.text, marginBottom: 16 }}>💹 Analitik Keuangan</div>

          {/* KPI Row */}
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4,1fr)", gap: 10, marginBottom: 18 }}>
            {[
              { label: "Revenue Bulan Ini", value: fmt(revThisM), color: cs.green, icon: "💰",
                sub: revGrowth !== null ? (revGrowth >= 0 ? "▲ " : "▼ ") + Math.abs(revGrowth) + "% vs bln lalu" : "Bulan pertama",
                subColor: revGrowth === null ? cs.muted : revGrowth >= 0 ? cs.green : cs.red },
              { label: "Pengeluaran Bln Ini", value: fmt(expThisM), color: cs.yellow, icon: "🧾",
                sub: gajiThisM > 0
                  ? "Termasuk gaji tim " + fmt(gajiThisM)
                  : "Dari " + (finExpenses || expensesData || []).filter(e => countsAsExpense(e) && (e.date || "").startsWith(thisMPrefix)).length + " transaksi",
                subColor: cs.muted },
              { label: "Estimasi Profit", value: fmt(profitThisM), color: profitThisM >= 0 ? cs.green : cs.red, icon: "📈", sub: expThisM > 0 && revThisM > 0 ? "Margin " + Math.round(profitThisM / revThisM * 100) + "%" : "Belum ada pengeluaran", subColor: cs.muted },
              { label: "Outstanding Unpaid", value: fmt(unpaidTotal), color: cs.yellow, icon: "⏳", sub: unpaidList.length + " invoice belum lunas", subColor: cs.muted },
            ].map(k => (
              <div key={k.label} style={{ background: cs.surface, border: "1px solid " + k.color + "33", borderRadius: 12, padding: "12px 14px" }}>
                <div style={{ fontSize: 18, marginBottom: 6 }}>{k.icon}</div>
                <div style={{ fontWeight: 800, fontSize: 17, color: k.color }}>{k.value}</div>
                <div style={{ fontSize: 10, fontWeight: 700, color: cs.muted, marginTop: 2 }}>{k.label}</div>
                <div style={{ fontSize: 10, color: k.subColor, marginTop: 3 }}>{k.sub}</div>
              </div>
            ))}
          </div>

          {/* Revenue vs Expense Bar Chart — 6 bulan */}
          <div style={{ marginBottom: 18 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted, marginBottom: 10 }}>Tren Revenue vs Pengeluaran — 6 Bulan</div>
            <div style={{ display: "flex", gap: 6, alignItems: "flex-end", height: 90 }}>
              {revenueByMonth.map((m, i) => {
                const isThisM = m.prefix === thisMPrefix;
                const revH = Math.max(4, Math.round(m.revenue / maxBar * 75));
                const expH = Math.max(m.expenseTotal > 0 ? 4 : 0, Math.round(m.expenseTotal / maxBar * 75));
                return (
                  <div key={m.prefix} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 1 }}>
                    {m.revenue > 0 && <div style={{ fontSize: 7, color: cs.green, marginBottom: 1 }}>{fmt(m.revenue).replace("Rp ", "").replace(/\.000$/, "rb")}</div>}
                    <div style={{ width: "100%", display: "flex", gap: 2, alignItems: "flex-end", justifyContent: "center" }}>
                      <div title={"Revenue: " + fmt(m.revenue)} style={{ flex: 1, height: revH, background: isThisM ? cs.green : cs.green + "55", borderRadius: "3px 3px 0 0", minHeight: 2 }} />
                      <div title={"Pengeluaran: " + fmt(m.expenseTotal)} style={{ flex: 1, height: expH, background: isThisM ? cs.yellow : cs.yellow + "55", borderRadius: "3px 3px 0 0", minHeight: expH > 0 ? 2 : 0 }} />
                    </div>
                    <div style={{ fontSize: 8, color: isThisM ? cs.accent : cs.muted, fontWeight: isThisM ? 700 : 400, marginTop: 3 }}>{m.label}</div>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", gap: 14, fontSize: 10, color: cs.muted, marginTop: 6 }}>
              <span><span style={{ display: "inline-block", width: 8, height: 8, background: cs.green, borderRadius: 2, marginRight: 4 }} />Revenue</span>
              <span><span style={{ display: "inline-block", width: 8, height: 8, background: cs.yellow, borderRadius: 2, marginRight: 4 }} />Pengeluaran</span>
            </div>
          </div>

          {/* Dua kolom: Breakdown Revenue per Service + Breakdown Pengeluaran per Kategori */}
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 16 }}>

            {/* Kiri: Revenue per service */}
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted, marginBottom: 10 }}>📊 Revenue per Service — Bulan Ini</div>
              {serviceEntries.length > 0 ? (
                <div style={{ display: "grid", gap: 7 }}>
                  {serviceEntries.map(([svc, val], i) => {
                    const pct = svcTotal > 0 ? Math.round(val / svcTotal * 100) : 0;
                    const col = svcColors[i % svcColors.length];
                    return (
                      <div key={svc} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div style={{ width: 28, height: 28, borderRadius: 8, background: col + "22", border: "1px solid " + col + "44", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800, color: col, flexShrink: 0 }}>{svc[0]}</div>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                            <span style={{ fontSize: 12, fontWeight: 600, color: cs.text }}>{svc}</span>
                            <span style={{ fontSize: 11, fontWeight: 700, color: col }}>{fmt(val)} <span style={{ color: cs.muted, fontWeight: 400 }}>({pct}%)</span></span>
                          </div>
                          <div style={{ height: 5, background: cs.border, borderRadius: 99, overflow: "hidden" }}>
                            <div style={{ height: "100%", width: pct + "%", background: col, borderRadius: 99 }} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ color: cs.muted, fontSize: 12, padding: "20px 0", textAlign: "center" }}>Belum ada invoice terbayar bulan ini</div>
              )}
            </div>

            {/* Kanan: Pengeluaran per kategori */}
            {(() => {
              const catLabels = {
                material_purchase: { label: "Pembelian Material", icon: "🔩", color: "#f59e0b" },
                petty_cash:        { label: "Petty Cash / Operasional", icon: "💵", color: "#3b82f6" },
                salary:            { label: "Gaji / Honor", icon: "👷", color: "#10b981" },
                other:             { label: "Lainnya", icon: "📋", color: "#8b5cf6" },
              };

              const allExpThisM = (finExpenses || expensesData || []).filter(e => countsAsExpense(e) && (e.date || e.created_at || "").startsWith(thisMPrefix));
              const byCategory = {};
              allExpThisM.forEach(e => {
                const cat = e.category || "other";
                if (!byCategory[cat]) byCategory[cat] = { total: 0, count: 0, items: [] };
                byCategory[cat].total += (e.amount || 0);
                byCategory[cat].count++;
                byCategory[cat].items.push(e.subcategory || e.item_name || "—");
              });
              // Gaji tim: sumbernya weekly_payroll, bukan tabel expenses — dimasukkan
              // sebagai kategori tersendiri supaya terlihat jelas dan tidak lagi "hilang".
              if (gajiThisM > 0) {
                const slipBln = (finPayroll || []).filter(p =>
                  (p.paid_at ? String(p.paid_at).slice(0, 10) : (p.period_end || "")).startsWith(thisMPrefix));
                const belumBayar = slipBln.filter(p => !p.is_paid).length;
                byCategory.salary = {
                  total: gajiThisM,
                  count: slipBln.length,
                  items: [belumBayar > 0 ? `${belumBayar} slip belum dibayar` : "semua slip terbayar", "net setelah potong kasbon"],
                };
              }

              const catEntries = Object.entries(byCategory).sort((a, b) => b[1].total - a[1].total);
              const expTotal = catEntries.reduce((s, [, v]) => s + v.total, 0);

              return (
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted }}>🧾 Pengeluaran per Kategori — Bulan Ini</div>
                    {expTotal > 0 && <div style={{ fontSize: 11, fontWeight: 700, color: cs.yellow }}>{fmt(expTotal)}</div>}
                  </div>

                  {catEntries.length > 0 ? (
                    <div style={{ display: "grid", gap: 7 }}>
                      {catEntries.map(([cat, stat]) => {
                        const meta = catLabels[cat] || catLabels.other;
                        const pct = expTotal > 0 ? Math.round(stat.total / expTotal * 100) : 0;
                        const pctOfRev = revThisM > 0 ? Math.round(stat.total / revThisM * 100) : 0;
                        return (
                          <div key={cat} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <div style={{ width: 28, height: 28, borderRadius: 8, background: meta.color + "22", border: "1px solid " + meta.color + "44", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0 }}>{meta.icon}</div>
                            <div style={{ flex: 1 }}>
                              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                                <span style={{ fontSize: 12, fontWeight: 600, color: cs.text }}>{meta.label}</span>
                                <span style={{ fontSize: 11, fontWeight: 700, color: meta.color }}>{fmt(stat.total)} <span style={{ color: cs.muted, fontWeight: 400 }}>({pctOfRev}% rev)</span></span>
                              </div>
                              <div style={{ height: 5, background: cs.border, borderRadius: 99, overflow: "hidden" }}>
                                <div style={{ height: "100%", width: pct + "%", background: meta.color, borderRadius: 99 }} />
                              </div>
                              <div style={{ fontSize: 10, color: cs.muted, marginTop: 3 }}>{stat.count} {cat === "salary" ? "slip gaji" : "transaksi"} · {[...new Set(stat.items)].slice(0, 2).join(", ")}{cat !== "salary" && stat.count > 2 ? "..." : ""}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{ background: cs.surface, border: "1px dashed " + cs.border, borderRadius: 10, padding: "18px 14px", textAlign: "center" }}>
                      <div style={{ fontSize: 20, marginBottom: 6 }}>📭</div>
                      <div style={{ fontSize: 12, color: cs.muted }}>Belum ada pengeluaran bulan ini</div>
                      <div style={{ fontSize: 10, color: cs.muted, marginTop: 4 }}>Input via menu <strong style={{ color: cs.accent }}>Biaya</strong></div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      );
    })()}

    {/* ── SIM-9: Performa Tim per Teknisi ── */}
    {showFinancialDashboard && (currentUser?.role === "Owner" || currentUser?.role === "Admin") && (() => {
      const isOwner = currentUser?.role === "Owner";
      // Pakai teknisiData sebagai sumber — filter active saja, bukan dari ordersData
      // (teknisi non-aktif tidak ditampilkan meski masih punya order lama)
      const activeTek = teknisiData.filter(t => t.active !== false && ["Teknisi","Helper"].includes(t.role));
      const allTekNames2 = activeTek.map(t => t.name).filter(Boolean);
      if (allTekNames2.length === 0) return null;
      const bulanIniPfx = new Date().toISOString().slice(0, 7);
      return (
        <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 20 }}>
          <div style={{ fontWeight: 700, color: cs.text, fontSize: 15, marginBottom: 14 }}>
            👥 Performa Tim — {bulanIniPfx.slice(5).padStart(2, "0")}/{bulanIniPfx.slice(0, 4)}
          </div>
          {(() => {
            // Hanya anggota yang MENGHASILKAN omset bulan ini (revenue > 0). Helper & yang 0
            // omset otomatis tersembunyi. Revenue pakai finInvoices/finOrders (uncapped) bila ada.
            const invSrc = finInvoices || invoicesData;
            const ordSrc = finOrders || ordersData;
            const rows = allTekNames2.map(tek => {
              const col = getTechColor(tek, teknisiData);
              const jobsBulan = ordSrc.filter(o => o.teknisi === tek && (o.date || "").startsWith(bulanIniPfx));
              const selesai = jobsBulan.filter(o => ORDER_DONE_STATUSES.includes(o.status)).length;
              const revInvTek = invSrc.filter(i => {
                const invTek = i.teknisi || ordSrc.find(o => o.id === i.job_id)?.teknisi;
                return invTek === tek && i.status === "PAID" && jobDate(i).startsWith(bulanIniPfx);
              }).reduce((a, b) => a + (b.total || 0), 0);
              const reportSrc = finReports || laporanReports;
              const lapVerif = reportSrc.filter(r => r.teknisi === tek && r.status === "VERIFIED" && (r.date || r.submitted_at || "").startsWith(bulanIniPfx)).length;
              const lapRevisi = reportSrc.filter(r => r.teknisi === tek && r.status === "REVISION" && (r.date || r.submitted_at || "").startsWith(bulanIniPfx)).length;
              return { tek, col, jobsBulan: jobsBulan.length, selesai, revInvTek, lapVerif, lapRevisi };
            }).filter(r => r.revInvTek > 0).sort((a, b) => b.revInvTek - a.revInvTek);
            if (rows.length === 0) return <div style={{ fontSize: 12, color: cs.muted }}>Belum ada anggota tim dengan omset bulan ini.</div>;
            return (
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(3,1fr)", gap: 12 }}>
                {rows.map(({ tek, col, jobsBulan, selesai, revInvTek, lapVerif, lapRevisi }) => (
                  <div key={tek} style={{ background: cs.surface, border: "1px solid " + col + "33", borderRadius: 12, padding: "14px 16px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                      <div style={{ width: 36, height: 36, borderRadius: 10, background: col + "22", border: "1px solid " + col + "44", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, color: col, fontSize: 15 }}>
                        {tek.charAt(0)}
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, color: cs.text, fontSize: 13 }}>{tek.split(" ")[0]}</div>
                        <div style={{ fontSize: 10, color: cs.muted }}>{teknisiData.find(t => t.name === tek)?.role || "Teknisi"}</div>
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 12px", fontSize: 11 }}>
                      <div><span style={{ color: cs.muted }}>Job bln ini</span><div style={{ fontWeight: 800, color: cs.text, fontSize: 16 }}>{jobsBulan}</div></div>
                      <div><span style={{ color: cs.muted }}>Selesai</span><div style={{ fontWeight: 800, color: cs.green, fontSize: 16 }}>{selesai}</div></div>
                      <div><span style={{ color: cs.muted }}>Laporan ✓</span><div style={{ fontWeight: 700, color: col }}>{lapVerif}</div></div>
                      <div><span style={{ color: cs.muted }}>Revisi</span><div style={{ fontWeight: 700, color: lapRevisi > 0 ? cs.yellow : cs.muted }}>{lapRevisi}</div></div>
                    </div>
                    {isOwner && (
                      <div style={{ marginTop: 8, fontSize: 11, background: cs.green + "12", border: "1px solid " + cs.green + "22", borderRadius: 7, padding: "4px 8px", color: cs.green, fontWeight: 700 }}>
                        💰 Revenue: {fmt(revInvTek)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      );
    })()}
  </div>
);
}

export default memo(DashboardView);
