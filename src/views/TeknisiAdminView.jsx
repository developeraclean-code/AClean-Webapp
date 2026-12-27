import { GroupedTabs } from "../components/WorkspaceUI.jsx";
import { memo, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { cs } from "../theme/cs.js";
import { useAppContext } from "../context/AppContext.js";
import { DEFAULT_BONUS_CATEGORIES } from "../constants/bonus.js";
import { ORDER_DONE_STATUSES } from "../constants/status.js";
import { isFieldOrderAssigned, isFieldReportAssigned } from "../lib/fieldReportWorkflow.js";
import { employmentStatus, fmtTenure } from "../lib/employment.js";
import { formatPhone } from "../lib/phone.js";
import { scheduleEndDate } from "../lib/scheduleTime.js";
import {
  detectBonusFromInvoice, bonusCandidateInfo,
  daysSinceBonusDate as daysSinceDate, effBonusStatus,
} from "../lib/bonus.js";
import { buildBonusRekap } from "../lib/bonusRekap.js";
import { buildDailyTeamBonusPreview } from "../lib/dailyTeamBonus.js";
import { scopedBonusInvoice, validateBonusBillingEntries } from "../lib/bonusBilling.js";
import { loadBonusBillingContext, loadBonusHppInventory, loadDailyHistoricalHppSources } from "../lib/bonusBillingReads.js";
import { historicalHppSuggestion } from "../lib/dailyTeamHistoricalHpp.js";
import { chooseDailyHppSuggestion, currentInvoiceHppSuggestion, currentUsageHppSuggestion } from "../lib/dailyTeamHppSuggestion.js";
import { dailyTeamMaterialSummary } from "../lib/dailyTeamBonusMaterials.js";
import { dailyTeamBonusPolicy } from "../lib/dailyTeamBonusPolicy.js";
import { saveDailyTeamBonus } from "../lib/dailyTeamBonusWrites.js";
import { loadDailyTeamRules, saveFutureDailyRule } from "../lib/dailyTeamBonusRulesIO.js";
import { saveScopedOrderBonuses } from "../lib/bonusBillingWrites.js";
import { invoiceMaterialCostHPP } from "../lib/hpp.js";
import { bonusEditChanges, buildBonusEditPayload } from "../lib/bonusEdit.js";
import { buildBonusSettingsPayload, isMarginBonus, marginBonusForProfit, marginBonusLabel, marginBonusTiers, normalizeBonusCategories } from "../lib/bonusSettings.js";
import { downloadCsv, printDocument, htmlTable, rp, fmtTanggal, escapeHtml } from "../lib/exportUtils.js";
import BonusRekapPanel from "./BonusRekapPanel.jsx";
import DailyTeamBonusCard from "./DailyTeamBonusCard.jsx";
import DailyTeamBonusSettings from "./DailyTeamBonusSettings.jsx";
import {
  localDateStr, getMondayOf, getSaturdayOf, addWeeks,
  fullWeekBonusAmt, computeGross, kasbonOwed, kasbonSisa,
} from "../lib/payroll.js";
import {
  fetchWeeklyPayroll, fetchDaysWorkedFromOrders, fetchKasbonByPeriod, fetchAllKasbonByPeriod,
  fetchOrderBonusesByPeriod, fetchOrdersWithoutBonus, fetchKomplainSekitarPeriode, fetchAvailabilityByUserPeriod,
  fetchAssignedDaysFromSlots, fetchWeekAbsences,
} from "../data/reads.js";
import {
  updateUserDailyRate, upsertWeeklyPayroll, updateWeeklyPayroll,
  markPayrollPaid, insertOrderBonus, updateOrderBonus, markBonusesPaidBulkAtomic, voidBonus, voidUnpaidMaterialBonus,
} from "../data/writes.js";

// ── Payroll helpers ──
const STATUS_COLORS = { PENDING: "#f59e0b", ELIGIBLE: "#3b82f6", PAID: "#22c55e", VOID: "#ef4444" };
const STATUS_LABELS = { PENDING: "Dalam Warranty", ELIGIBLE: "Siap Cair", PAID: "Sudah Dibayar", VOID: "Void" };

// Period helpers (localDateStr/getMondayOf/getSaturdayOf/addWeeks) → src/lib/payroll.js
// Helper bulan untuk komisi — "2026-05"
function getMonthStart(ym) { return ym + "-01"; } // "2026-05" → "2026-05-01"
function getMonthEnd(ym) {
  const [y, m] = ym.split("-").map(Number);
  return localDateStr(new Date(y, m, 0)); // hari terakhir bulan
}
function addMonths(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function fmtMonth(ym) {
  const [y, m] = ym.split("-");
  return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" });
}
function todayYearMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function fmtRp(n) {
  if (!n && n !== 0) return "-";
  const abs = Math.abs(Number(n));
  const str = abs.toLocaleString("id-ID");
  return (Number(n) < 0 ? "-" : "") + "Rp " + str;
}
function fmtDate(d) {
  if (!d) return "-";
  return new Date(d + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

// Akun yang dinonaktifkan (resign) tetap dipertahankan untuk histori order,
// tetapi tidak boleh ikut KPI/SLA karyawan aktif.
function isActiveFieldEmployee(employee) {
  return employee?.active !== false && employee?.status !== "inactive";
}
// fullWeekBonusAmt/computeGross/kasbonOwed/kasbonSisa → src/lib/payroll.js
// daysSinceDate/effBonusStatus (PENDING → ELIGIBLE otomatis 30 hari) → src/lib/bonus.js

function TeknisiAdminView({ teknisiData, setTeknisiData, ordersData, laporanReports, setEditTeknisi, setNewTeknisiForm, setModalTeknisi, openWA, invoicesData, bonusCategories = [], setBonusCategories, BONUS_LABELS = {}, BONUS_DEFAULTS = {} }) {
  // Fase 1: primitif global dari AppContext.
  const { currentUser, supabase, showConfirm, showNotif, addAgentLog, TODAY } = useAppContext();
const [activeTab, setActiveTab] = useState("tim"); // "tim" | "sla" | "gaji"
// GAP-11: Rekap performa per teknisi
const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const orderById = new Map(ordersData.map(order => [order.id, order]));
const perfMap = {};
teknisiData.forEach(t => {
  const jobsMinggu = ordersData.filter(o =>
    isFieldOrderAssigned(o, t.name) && (o.date || "") >= weekAgo
  );
  const jobsBulan = ordersData.filter(o =>
    isFieldOrderAssigned(o, t.name) && (o.date || "") >= monthAgo
  );
  const laporanMinggu = laporanReports.filter(r =>
    isFieldReportAssigned(r, orderById.get(r.job_id), t.name) && (r.submitted_at || r.submitted || "") >= weekAgo
  );
  const revisi = laporanReports.filter(r =>
    isFieldReportAssigned(r, orderById.get(r.job_id), t.name) && r.status === "REVISION"
  ).length;
  // Job stuck: DISPATCHED/ON_SITE tapi belum ada laporan & sudah lewat jam selesai
  const stuck = ordersData.filter(o =>
    isFieldOrderAssigned(o, t.name) &&
    ["DISPATCHED", "ON_SITE"].includes(o.status) &&
    o.date < TODAY &&
    !laporanReports.some(r => r.job_id === o.id) &&
    !invoicesData.some(i => i.job_id === o.id)
  ).length;
  const selesai = jobsMinggu.filter(o =>
    ["COMPLETED", "REPORT_SUBMITTED", "INVOICE_APPROVED", "INVOICE_CREATED", "PAID"].includes(o.status)
  ).length;
  // GAP-11: Hitung laporan terlambat (ada laporan tapi > 2 jam setelah time_end)
  const laporanTerlambat = laporanMinggu.filter(r => {
    const order = ordersData.find(o => o.id === r.job_id || o.id === r.order_id);
    if (!order || !order.time_end || !r.submitted_at) return false;
    const endDate = scheduleEndDate(order.date, order.time, order.time_end) || order.date;
    const endMs = new Date((endDate || "") + "T" + (order.time_end || "17:00") + ":00").getTime();
    const subMs = new Date(r.submitted_at).getTime();
    return subMs > (endMs + 2 * 60 * 60 * 1000); // > 2 jam setelah selesai
  }).length;
  perfMap[t.name] = {
    jobsMinggu: jobsMinggu.length, selesai, revisi, stuck,
    jobsBulan: jobsBulan.length,
    laporanMinggu: laporanMinggu.length,
    onTime: laporanMinggu.length - laporanTerlambat,
    terlambat: laporanTerlambat,
    avgJobPerDay: +(jobsMinggu.length / 7).toFixed(1),
  };
});

// ── SLA Calculations (dipakai di tab SLA) ──
const slaData = teknisiData.filter(isActiveFieldEmployee).map(t => {
  const allOrders = ordersData.filter(o => isFieldOrderAssigned(o, t.name));
  const completed = allOrders.filter(o => ["COMPLETED","REPORT_SUBMITTED","INVOICE_APPROVED","INVOICE_CREATED","PAID"].includes(o.status));
  const thisMonth = new Date().toISOString().slice(0, 7);
  const completedThisM = completed.filter(o => (o.date || "").startsWith(thisMonth));

  // Avg waktu submit laporan (submitted_at - order.date) dalam jam
  const laporanWithTime = laporanReports.filter(r => {
    const o = allOrders.find(o => o.id === r.job_id || o.id === r.order_id);
    return o && r.submitted_at && o.date;
  });
  const avgSubmitHours = laporanWithTime.length > 0
    ? laporanWithTime.reduce((s, r) => {
        const o = allOrders.find(o => o.id === r.job_id || o.id === r.order_id);
        const diffH = (new Date(r.submitted_at) - new Date(o.date + "T08:00:00")) / 3600000;
        return s + Math.max(0, diffH);
      }, 0) / laporanWithTime.length
    : null;

  // Komplain rate: order status COMPLAINT / total
  const komplainCount = allOrders.filter(o => o.status === "COMPLAINT" || o.service === "Complain").length;
  const komplainRate = allOrders.length > 0 ? Math.round(komplainCount / allOrders.length * 100) : 0;

  // Free repair rate (invoice gratis / total invoice)
  const allInv = (invoicesData || []).filter(i => i.teknisi === t.name);
  const freeInv = allInv.filter(i => i.status === "GRATIS" || i.gratis === true || (i.total || 0) === 0);
  const freeRate = allInv.length > 0 ? Math.round(freeInv.length / allInv.length * 100) : 0;

  // On-time laporan: submit < 24 jam setelah order.date
  const onTimeCount = laporanWithTime.filter(r => {
    const o = allOrders.find(o => o.id === r.job_id || o.id === r.order_id);
    const diffH = (new Date(r.submitted_at) - new Date(o.date + "T08:00:00")) / 3600000;
    return diffH <= 24;
  }).length;
  const onTimeRate = laporanWithTime.length > 0 ? Math.round(onTimeCount / laporanWithTime.length * 100) : null;

  // Skor SLA (0-100): komponen weighted
  const completionRate = allOrders.length > 0 ? Math.round(completed.length / allOrders.length * 100) : 0;
  const slaScore = Math.round(
    (completionRate * 0.4) +
    ((onTimeRate ?? 50) * 0.3) +
    (Math.max(0, 100 - komplainRate * 5) * 0.2) +
    (Math.max(0, 100 - freeRate * 4) * 0.1)
  );

  return {
    name: t.name, role: t.role, id: t.id, status: t.status,
    totalOrders: allOrders.length,
    completedThisM: completedThisM.length,
    completionRate,
    avgSubmitHours,
    onTimeRate,
    komplainRate,
    freeRate,
    slaScore,
    laporanCount: laporanWithTime.length,
  };
}).sort((a, b) => b.slaScore - a.slaScore);

return (
  <div style={{ display: "grid", gap: 16 }}>
    {/* Tab Navigation */}
    <div className="workspace-tabs" style={{ display: "flex", gap: 8, borderBottom: "1px solid " + cs.border, paddingBottom: 0 }}>
      {[{ key: "tim", label: "👷 Tim & Performa" }, { key: "sla", label: "📊 SLA Tracking" }, { key: "gaji", label: "💰 Pengelolaan Gaji" }].map(tab => (
        <button key={tab.key} onClick={() => setActiveTab(tab.key)} style={{
          padding: "10px 20px", borderRadius: "10px 10px 0 0", cursor: "pointer", fontWeight: 700, fontSize: 13,
          border: "1px solid " + (activeTab === tab.key ? cs.accent : cs.border),
          borderBottom: activeTab === tab.key ? "1px solid " + cs.card : "1px solid " + cs.border,
          background: activeTab === tab.key ? cs.card : cs.surface,
          color: activeTab === tab.key ? cs.accent : cs.muted,
          marginBottom: activeTab === tab.key ? -1 : 0,
        }}>{tab.label}</button>
      ))}
    </div>

    {/* ── TAB: SLA TRACKING ── */}
    {activeTab === "sla" && (() => {
      const getScoreColor = s => s >= 80 ? cs.green : s >= 60 ? cs.yellow : cs.red;
      const getScoreBadge = s => s >= 80 ? "🏆 Excellent" : s >= 60 ? "👍 Good" : s >= 40 ? "⚠️ Perlu Perhatian" : "🚨 Kritis";

      // Summary stats
      const avgScore = slaData.length > 0 ? Math.round(slaData.reduce((s, d) => s + d.slaScore, 0) / slaData.length) : 0;
      const topPerformer = slaData[0];
      const needAttention = slaData.filter(d => d.slaScore < 60);

      return (
        <div style={{ display: "grid", gap: 14 }}>
          {/* Summary Banner */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10 }}>
            {[
              { icon: "⭐", label: "Avg SLA Score", value: avgScore + "/100", color: getScoreColor(avgScore) },
              { icon: "🏆", label: "Top Performer", value: topPerformer?.name?.split(" ")[0] || "—", color: cs.green },
              { icon: "⚠️", label: "Perlu Perhatian", value: needAttention.length + " teknisi", color: needAttention.length > 0 ? cs.red : cs.muted },
            ].map(k => (
              <div key={k.label} style={{ background: cs.card, border: "1px solid " + k.color + "33", borderRadius: 12, padding: "14px 16px", textAlign: "center" }}>
                <div style={{ fontSize: 22, marginBottom: 6 }}>{k.icon}</div>
                <div style={{ fontWeight: 800, fontSize: 18, color: k.color }}>{k.value}</div>
                <div style={{ fontSize: 10, color: cs.muted, marginTop: 3 }}>{k.label}</div>
              </div>
            ))}
          </div>

          {/* SLA Cards per Teknisi */}
          {slaData.map((d, idx) => {
            const scoreCol = getScoreColor(d.slaScore);
            const badge = getScoreBadge(d.slaScore);
            const circumference = 2 * Math.PI * 20;
            const strokeDash = (d.slaScore / 100) * circumference;

            return (
              <div key={d.id} style={{ background: cs.card, border: "1px solid " + scoreCol + "44", borderRadius: 14, padding: 18, position: "relative", overflow: "hidden" }}>
                {/* Rank badge */}
                <div style={{ position: "absolute", top: 14, right: 14, fontSize: 11, background: scoreCol + "22", color: scoreCol, border: "1px solid " + scoreCol + "44", padding: "3px 10px", borderRadius: 99, fontWeight: 700 }}>
                  #{idx + 1} {badge}
                </div>

                {/* Header */}
                <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 16 }}>
                  {/* Score Ring */}
                  <div style={{ position: "relative", flexShrink: 0 }}>
                    <svg width={52} height={52} style={{ transform: "rotate(-90deg)" }}>
                      <circle cx={26} cy={26} r={20} fill="none" stroke={cs.border} strokeWidth={4} />
                      <circle cx={26} cy={26} r={20} fill="none" stroke={scoreCol} strokeWidth={4}
                        strokeDasharray={`${strokeDash} ${circumference}`} strokeLinecap="round" style={{ transition: "stroke-dasharray 0.6s ease" }} />
                    </svg>
                    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 13, color: scoreCol }}>{d.slaScore}</div>
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>{d.name}</div>
                    <div style={{ fontSize: 11, color: cs.muted }}>{d.role} · {d.totalOrders} total order</div>
                    <div style={{ fontSize: 11, color: scoreCol, fontWeight: 700, marginTop: 2 }}>SLA Score: {d.slaScore}/100</div>
                  </div>
                </div>

                {/* Metrics Grid */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 8 }}>
                  {/* Completion Rate */}
                  <div style={{ background: cs.surface, borderRadius: 10, padding: "10px 12px" }}>
                    <div style={{ fontSize: 10, color: cs.muted, marginBottom: 4 }}>✅ Completion Rate</div>
                    <div style={{ fontWeight: 800, fontSize: 18, color: d.completionRate >= 80 ? cs.green : d.completionRate >= 50 ? cs.yellow : cs.red }}>{d.completionRate}%</div>
                    <div style={{ height: 4, background: cs.border, borderRadius: 99, marginTop: 6, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: d.completionRate + "%", background: d.completionRate >= 80 ? cs.green : d.completionRate >= 50 ? cs.yellow : cs.red, borderRadius: 99 }} />
                    </div>
                    <div style={{ fontSize: 10, color: cs.muted, marginTop: 4 }}>{d.completedThisM} selesai bulan ini</div>
                  </div>

                  {/* On-time Laporan */}
                  <div style={{ background: cs.surface, borderRadius: 10, padding: "10px 12px" }}>
                    <div style={{ fontSize: 10, color: cs.muted, marginBottom: 4 }}>⏱ Laporan Tepat Waktu</div>
                    {d.onTimeRate !== null ? (
                      <>
                        <div style={{ fontWeight: 800, fontSize: 18, color: d.onTimeRate >= 80 ? cs.green : d.onTimeRate >= 50 ? cs.yellow : cs.red }}>{d.onTimeRate}%</div>
                        <div style={{ height: 4, background: cs.border, borderRadius: 99, marginTop: 6, overflow: "hidden" }}>
                          <div style={{ height: "100%", width: d.onTimeRate + "%", background: d.onTimeRate >= 80 ? cs.green : d.onTimeRate >= 50 ? cs.yellow : cs.red, borderRadius: 99 }} />
                        </div>
                        <div style={{ fontSize: 10, color: cs.muted, marginTop: 4 }}>
                          {d.avgSubmitHours !== null ? "Avg " + Math.round(d.avgSubmitHours) + "j setelah order" : d.laporanCount + " laporan"}
                        </div>
                      </>
                    ) : (
                      <div style={{ fontSize: 13, color: cs.muted, marginTop: 4 }}>Belum ada data</div>
                    )}
                  </div>

                  {/* Komplain Rate */}
                  <div style={{ background: cs.surface, borderRadius: 10, padding: "10px 12px" }}>
                    <div style={{ fontSize: 10, color: cs.muted, marginBottom: 4 }}>😤 Komplain Rate</div>
                    <div style={{ fontWeight: 800, fontSize: 18, color: d.komplainRate === 0 ? cs.green : d.komplainRate <= 5 ? cs.yellow : cs.red }}>{d.komplainRate}%</div>
                    <div style={{ fontSize: 10, color: cs.muted, marginTop: 6 }}>{d.komplainRate === 0 ? "Tidak ada komplain 🎉" : "Perlu monitoring"}</div>
                  </div>

                  {/* Free Repair Rate */}
                  <div style={{ background: cs.surface, borderRadius: 10, padding: "10px 12px" }}>
                    <div style={{ fontSize: 10, color: cs.muted, marginBottom: 4 }}>🔧 Free Repair Rate</div>
                    <div style={{ fontWeight: 800, fontSize: 18, color: d.freeRate === 0 ? cs.green : d.freeRate <= 10 ? cs.yellow : cs.red }}>{d.freeRate}%</div>
                    <div style={{ fontSize: 10, color: cs.muted, marginTop: 6 }}>{d.freeRate === 0 ? "Tidak ada garansi klaim 🎉" : d.freeRate + "% invoice gratis"}</div>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Metodologi */}
          <div style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 10, padding: "12px 16px" }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: cs.muted, marginBottom: 6 }}>ℹ️ Metodologi Skor SLA</div>
            <div style={{ fontSize: 10, color: cs.muted, lineHeight: 1.7 }}>
              Skor 0–100 dihitung dari: <strong style={{ color: cs.text }}>Completion Rate</strong> (40%) + <strong style={{ color: cs.text }}>Laporan Tepat Waktu</strong> (30%) + <strong style={{ color: cs.text }}>Komplain Rate</strong> (20%) + <strong style={{ color: cs.text }}>Free Repair Rate</strong> (10%).
              Tepat waktu = laporan disubmit dalam 24 jam sejak order dibuat.
            </div>
          </div>
        </div>
      );
    })()}

    {/* ── TAB: TIM & PERFORMA ── */}
    {activeTab === "tim" && <>
    {/* GAP-7: Banner stuck jobs */}
    {(() => {
      const stuckList = ordersData.filter(o =>
        ["DISPATCHED", "ON_SITE"].includes(o.status) &&
        o.date < TODAY &&
        !laporanReports.some(r => r.job_id === o.id) &&
        !invoicesData.some(i => i.job_id === o.id)
      );
      if (stuckList.length === 0) return null;
      return (
        <div style={{ background: cs.red + "15", border: "1px solid " + cs.red + "33", borderRadius: 10, padding: "10px 14px", display: "flex", gap: 10, alignItems: "center" }}>
          <span style={{ fontSize: 16 }}>⚠️</span>
          <div>
            <div style={{ fontWeight: 700, color: cs.red, fontSize: 13 }}>{stuckList.length} job belum ada laporan (sudah lewat hari)</div>
            <div style={{ fontSize: 11, color: cs.muted }}>{stuckList.map(o => `${o.id} (${o.teknisi})`).join(", ")}</div>
          </div>
        </div>
      );
    })()}
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <div style={{ fontWeight: 700, fontSize: 18, color: cs.text }}>👷 Tim Teknisi</div>
      <button onClick={() => { setEditTeknisi(null); setNewTeknisiForm({ name: "", role: "Teknisi", phone: "", skills: [] }); setModalTeknisi(true); }} style={{ background: "linear-gradient(135deg," + cs.green + ",#059669)", border: "none", color: "#fff", padding: "9px 18px", borderRadius: 9, cursor: "pointer", fontWeight: 700, fontSize: 13 }}>+ Tambah Anggota</button>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(240px,1fr))", gap: 12 }}>
      {teknisiData.map(t => {
        const stC = t.status === "on-job" ? cs.green : t.status === "active" ? cs.accent : cs.muted;
        const perf = perfMap[t.name] || {};
        return (
          <div key={t.id} style={{ background: cs.card, border: "1px solid " + stC + "33", borderRadius: 14, padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <div style={{ width: 44, height: 44, borderRadius: "50%", background: "linear-gradient(135deg," + cs.accent + ",#3b82f6)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, fontWeight: 700, color: "#fff", flexShrink: 0 }}>{t.name.charAt(0)}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, color: cs.text, fontSize: 14 }}>{t.name}</div>
                <div style={{ fontSize: 11, color: cs.muted }}>{t.role} · {t.id}</div>
              </div>
              <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 99, background: stC + "22", color: stC, border: "1px solid " + stC + "44", fontWeight: 700 }}>{t.status}</span>
            </div>
            <div style={{ fontSize: 11, color: cs.muted, marginBottom: 10 }}>
              <div>📱 {formatPhone(t.phone)}</div>
              {(() => {
                const emp = employmentStatus(t.work_start_date);
                const tenure = fmtTenure(t.work_start_date);
                return (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 9, fontWeight: 700, padding: "2px 7px", borderRadius: 99, background: emp.color + "22", color: emp.color, border: "1px solid " + emp.color + "55" }}>
                      🪪 {emp.label}
                    </span>
                    <span style={{ fontSize: 10, color: cs.muted }}>
                      {tenure ? `${tenure} kerja` : "isi tgl mulai kerja di Edit"}
                    </span>
                  </div>
                );
              })()}
              <div>🔧 {ordersData.filter(o => isFieldOrderAssigned(o, t.name) && o.date === TODAY).length} job hari ini</div>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
                {t.skills.map(s => <span key={s} style={{ background: cs.accent + "18", color: cs.accent, fontSize: 9, padding: "2px 6px", borderRadius: 4, fontWeight: 600 }}>{s}</span>)}
              </div>
            </div>
            {/* GAP-11: Rekap performa minggu ini */}
            <div style={{ borderTop: "1px solid " + cs.border, paddingTop: 8, marginBottom: 10, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
              <div style={{ fontSize: 10, color: cs.muted }}>📅 7 hari</div>
              <div style={{ fontSize: 10, color: cs.muted }}>📅 30 hari</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: cs.text }}>{perf.jobsMinggu || 0} job</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: cs.text }}>{perf.jobsBulan || 0} job</div>
              <div style={{ fontSize: 10, color: cs.green }}>✅ {perf.selesai || 0} selesai</div>
              <div style={{ fontSize: 10, color: perf.revisi > 0 ? cs.yellow : cs.muted }}>🔄 {perf.revisi || 0} revisi</div>
              {(perf.stuck || 0) > 0 && (
                <div style={{ fontSize: 10, color: cs.red, gridColumn: "1/-1" }}>⚠️ {perf.stuck} job stuck (laporan belum masuk)</div>
              )}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={() => { setEditTeknisi(t); setNewTeknisiForm({ ...t }); setModalTeknisi(true); }} style={{ flex: 1, background: cs.accent + "18", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "6px", borderRadius: 7, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>✏️ Edit</button>
              <button onClick={() => { if (t.phone) openWA(t.phone, "Halo " + (t.name || "Teknisi") + ", ada info dari AClean:"); else showNotif("❌ No. HP teknisi tidak ada"); }} style={{ flex: 1, background: "#25D36622", border: "1px solid #25D36644", color: "#25D366", padding: "6px", borderRadius: 7, cursor: "pointer", fontSize: 11 }}>📱 WA</button>
              {currentUser?.role === "Owner" && (
                <button onClick={() => { setEditTeknisi(t); setNewTeknisiForm({ ...t }); setModalTeknisi(true); }}
                  title="Buka Edit untuk hapus anggota"
                  style={{ background: cs.red + "18", border: "1px solid " + cs.red + "33", color: cs.red, padding: "6px 8px", borderRadius: 7, cursor: "pointer", fontSize: 11 }}>🗑️</button>
              )}
            </div>
          </div>
        );
      })}
    </div>

    {/* GAP-11: Tabel Rekap Performa Mingguan — Enhanced */}
    {(() => {
      // Hitung ranking: siapa top performer minggu ini
      const perfList = teknisiData.map(t => ({ ...t, p: perfMap[t.name] || {} }));
      const maxJobs = Math.max(...perfList.map(t => t.p.jobsMinggu || 0), 1);
      const rankedByJob = [...perfList].sort((a, b) => (b.p.jobsMinggu || 0) - (a.p.jobsMinggu || 0));
      const topName = rankedByJob[0]?.name;
      return (
        <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 16, marginTop: 4 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: cs.text }}>📊 Rekap Performa Tim — 7 Hari Terakhir</div>
            <div style={{ fontSize: 11, color: cs.muted }}>
              Total job: <strong style={{ color: cs.accent }}>{perfList.reduce((a, t) => a + (t.p.jobsMinggu || 0), 0)}</strong>
              &nbsp;·&nbsp;Stuck: <strong style={{ color: cs.red }}>{perfList.reduce((a, t) => a + (t.p.stuck || 0), 0)}</strong>
            </div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ background: cs.surface }}>
                  {["#", "Teknisi", "Role", "Job 7hr", "Selesai", "Rate", "Bar", "Revisi", "Laporan", "Stuck", "Status"].map(h => (
                    <th key={h} style={{ padding: "8px 10px", textAlign: "left", fontSize: 10, fontWeight: 700, color: cs.muted, borderBottom: "1px solid " + cs.border }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rankedByJob.map((t, i) => {
                  const p = t.p;
                  const completionRate = (p.jobsMinggu || 0) > 0 ? Math.round(((p.selesai || 0) / (p.jobsMinggu || 1)) * 100) : 0;
                  const barPct = maxJobs > 0 ? Math.round(((p.jobsMinggu || 0) / maxJobs) * 100) : 0;
                  const isTop = t.name === topName && (p.jobsMinggu || 0) > 0;
                  const hasIssue = (p.stuck || 0) > 0 || (p.revisi || 0) > 2;
                  const rowBg = isTop ? cs.green + "0d" : hasIssue ? cs.red + "0d" : "transparent";
                  const rateColor = completionRate >= 80 ? cs.green : completionRate >= 50 ? cs.yellow : cs.red;
                  return (
                    <tr key={t.id} style={{ borderBottom: "1px solid " + cs.border + "55", background: rowBg }}>
                      <td style={{ padding: "8px 10px", color: cs.muted, fontWeight: 700 }}>
                        {isTop ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : (i + 1)}
                      </td>
                      <td style={{ padding: "8px 10px", fontWeight: 700, color: cs.text }}>
                        {t.name}
                        {isTop && <span style={{ fontSize: 9, background: cs.green + "22", color: cs.green, borderRadius: 99, padding: "1px 6px", marginLeft: 4, fontWeight: 700 }}>TOP</span>}
                      </td>
                      <td style={{ padding: "8px 10px", color: cs.muted, fontSize: 11 }}>{t.role}</td>
                      <td style={{ padding: "8px 10px", fontWeight: 700, color: cs.accent, fontSize: 14 }}>{p.jobsMinggu || 0}</td>
                      <td style={{ padding: "8px 10px", color: cs.green }}>{p.selesai || 0}</td>
                      <td style={{ padding: "8px 10px" }}>
                        <span style={{ fontWeight: 700, color: rateColor }}>{completionRate}%</span>
                      </td>
                      <td style={{ padding: "8px 10px", minWidth: 80 }}>
                        <div style={{ background: cs.surface, borderRadius: 99, height: 6, overflow: "hidden" }}>
                          <div style={{ height: "100%", width: barPct + "%", background: isTop ? cs.green : cs.accent, borderRadius: 99, transition: "width 0.5s" }} />
                        </div>
                      </td>
                      <td style={{ padding: "8px 10px", color: (p.revisi || 0) > 0 ? cs.yellow : cs.muted }}>
                        {(p.revisi || 0) > 0 ? "🔄 " + (p.revisi || 0) : "—"}
                      </td>
                      <td style={{ padding: "8px 10px", color: cs.muted }}>{p.laporanMinggu || 0}</td>
                      <td style={{ padding: "8px 10px", color: (p.stuck || 0) > 0 ? cs.red : cs.muted, fontWeight: (p.stuck || 0) > 0 ? 700 : 400 }}>
                        {(p.stuck || 0) > 0 ? <span style={{ background: cs.red + "22", color: cs.red, borderRadius: 99, padding: "2px 7px", fontSize: 10 }}>⚠️ {p.stuck} stuck</span> : "—"}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        {(p.stuck || 0) > 0
                          ? <span style={{ fontSize: 10, color: cs.red, fontWeight: 700 }}>⚡ Perlu Perhatian</span>
                          : completionRate >= 80
                            ? <span style={{ fontSize: 10, color: cs.green }}>✅ Baik</span>
                            : completionRate > 0
                              ? <span style={{ fontSize: 10, color: cs.yellow }}>📈 Berkembang</span>
                              : <span style={{ fontSize: 10, color: cs.muted }}>—</span>
                        }
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Legend */}
          <div style={{ marginTop: 10, display: "flex", gap: 14, fontSize: 10, color: cs.muted, flexWrap: "wrap" }}>
            <span>🥇 Top performer</span>
            <span style={{ color: cs.green }}>■ Rate ≥80% = Baik</span>
            <span style={{ color: cs.yellow }}>■ Rate 50-79% = Berkembang</span>
            <span style={{ color: cs.red }}>■ Rate &lt;50% atau ada stuck</span>
          </div>
        </div>
      );
    })()}
    </>}

    {/* ── TAB: PENGELOLAAN GAJI ── */}
    {activeTab === "gaji" && <GajiTab
      teknisiData={teknisiData}
      setTeknisiData={setTeknisiData}
      ordersData={ordersData}
      invoicesData={invoicesData}
      currentUser={currentUser}
      supabase={supabase}
      showNotif={showNotif}
      showConfirm={showConfirm}
      addAgentLog={addAgentLog}
      openWA={openWA}
      TODAY={TODAY}
      bonusCategories={bonusCategories}
      setBonusCategories={setBonusCategories}
      BONUS_LABELS={BONUS_LABELS}
      BONUS_DEFAULTS={BONUS_DEFAULTS}
    />}
  </div>
);
}

// ═══════════════════════════════════════════════════════════════
// GAJI TAB — Payroll + Komisi Order
// ═══════════════════════════════════════════════════════════════
// Stable defaults keep the Finance entry from reloading bonus data on every render.
const EMPTY_BONUS_CATEGORIES = Object.freeze([]);

function GajiTab({ teknisiData, setTeknisiData, ordersData, invoicesData, currentUser, supabase, showNotif, showConfirm, addAgentLog, openWA, TODAY, bonusCategories = EMPTY_BONUS_CATEGORIES, setBonusCategories, BONUS_LABELS = {}, BONUS_DEFAULTS = {} }) {
  const [subTab, setSubTab]         = useState("payroll"); // "payroll" | "komisi" | "rekap" | "setting"
  const [periodStart, setPeriodStart] = useState(() => getMondayOf(TODAY));
  const periodEnd = getSaturdayOf(periodStart);

  // ── Payroll state ──
  const [payrollRows, setPayrollRows] = useState([]);
  const [loadingPayroll, setLoadingPayroll] = useState(false);
  const [liveKasbonMap, setLiveKasbonMap] = useState({}); // { namaLowercase: totalKasbonLive }
  const [editingRate, setEditingRate] = useState({}); // { userId: draftValue }
  const [localRates, setLocalRates]   = useState({}); // { userId: savedRate }
  const [rateErrors, setRateErrors]   = useState({}); // { userId: pesan gagal yang tetap terlihat }
  const [savingRateId, setSavingRateId] = useState(null);
  const [slipPreview, setSlipPreview] = useState(null);
  // localBonus: { rowId: [{label, amount}] } — local buffer, no DB call on each keystroke
  const [localBonus, setLocalBonus]   = useState({});
  // Rekening tujuan transfer per user — di-fetch scoped di panel gaji (hanya Owner/Admin/Finance
  // yang bisa buka GajiTab), bukan ditaruh di teknisiData global. { userId: {bank_name, bank_account_no, bank_holder} }
  const [bankMap, setBankMap]         = useState({});
  const [weekAbsences, setWeekAbsences] = useState([]); // [{teknisi, date, status, reason}]
  useEffect(() => {
    let alive = true;
    supabase.from("user_profiles").select("id,bank_name,bank_account_no,bank_holder")
      .then(({ data }) => { if (alive && data) setBankMap(Object.fromEntries(data.map(u => [u.id, u]))); });
    return () => { alive = false; };
  }, [supabase]);

  // ── Komisi state (periode BULANAN — terpisah dari payroll mingguan) ──
  const [bonusMonth, setBonusMonth]     = useState(() => todayYearMonth()); // "2026-05"
  const bonusStart = getMonthStart(bonusMonth);
  const bonusEnd   = getMonthEnd(bonusMonth);
  const [bonuses, setBonuses]           = useState([]);
  const [ordersNoBonus, setOrdersNoBonus] = useState([]);
  const [periodInvMap, setPeriodInvMap] = useState({}); // { invoiceId: { id, total, materials_detail } }
  const [periodBillingBases, setPeriodBillingBases] = useState({});
  const [bonusLoadError, setBonusLoadError] = useState("");
  const bonusLoadGeneration = useRef(0);
  const savingBonusJobs = useRef(new Set());
  const retryBonusJobs = useRef(new Set());
  const [savingBonusIds, setSavingBonusIds] = useState(() => new Set());
  const [periodOrders, setPeriodOrders] = useState([]);  // SEMUA order selesai bulan itu — sumber rekap cetak
  // Order Complain periode + 30 hari sesudahnya — bahan peringatan "ada komplain setelah job".
  const [periodKomplain, setPeriodKomplain] = useState([]);
  const [loadingBonus, setLoadingBonus] = useState(false);
  const [payingBonusBulk, setPayingBonusBulk] = useState(false);
  const [openBonusIds, setOpenBonusIds] = useState(() => new Set()); // order2 yg panel input bonusnya terbuka (multi, inline)
  const [voidForm, setVoidForm]         = useState(null); // { id, reason }
  const [editBonusForm, setEditBonusForm] = useState(null);
  const [editBonusSaving, setEditBonusSaving] = useState(false);
  const [dismissForm, setDismissForm]   = useState(null); // { orderId, reason } — tandai order tidak dapat bonus
  const [bonusFilter, setBonusFilter]   = useState("ALL"); // ALL|PENDING|ELIGIBLE|PAID|VOID

  const isOwner = currentUser?.role === "Owner";
  const canConfigureRate = isOwner || currentUser?.role === "Admin";
  const bolehEditBonus = currentUser?.role === "Owner" || currentUser?.role === "Admin";
  // Uang keluar (mark gaji/komisi dibayar) & pembatalan (void) = Admin DIBLOK (anti-fraud).
  // Owner & Finance tetap boleh (peran keuangan sah). Admin lihat penanda 🔒.
  const bolehBayar = currentUser?.role === "Owner" || currentUser?.role === "Finance";
  const lockChip = { fontSize: 11, color: cs.muted, border: "1px dashed " + cs.border, borderRadius: 7, padding: "6px 12px", whiteSpace: "nowrap" };

  // ── Load payroll ──
  const loadPayroll = useCallback(async () => {
    setLoadingPayroll(true);
    // Paralel: snapshot payroll + live kasbon dari expenses (untuk deteksi staleness)
    const [{ data }, kasbonRes, absRes] = await Promise.all([
      fetchWeeklyPayroll(supabase, periodStart),
      fetchAllKasbonByPeriod(supabase, periodStart, periodEnd),
      fetchWeekAbsences(supabase, periodStart, periodEnd),
    ]);
    setPayrollRows(data || []);
    setWeekAbsences(absRes.data || []);
    // Group live kasbon per nama (case/space-insensitive, mirror fetchKasbonByPeriod)
    const map = {};
    for (const e of (kasbonRes.data || [])) {
      const k = (e.teknisi_name || "").trim().toLowerCase();
      if (!k) continue;
      map[k] = (map[k] || 0) + Number(e.amount || 0);
    }
    setLiveKasbonMap(map);
    setLoadingPayroll(false);
  }, [supabase, periodStart, periodEnd]);

  // Live kasbon per nama (lowercase) — dibandingkan dgn snapshot kasbon_total tiap row.
  const liveKasbon = (row) => Number(liveKasbonMap[(row.user_name || "").trim().toLowerCase()] || 0);
  const kasbonIsStale = (row) =>
    Object.keys(liveKasbonMap).length > 0 && !row.is_paid && liveKasbon(row) !== Number(row.kasbon_total || 0);

  // Sinkronkan kasbon_total satu row ke nilai live + sesuaikan potongan secara aman.
  const syncKasbonRow = async (row) => {
    const live = liveKasbon(row);
    const carry = Number(row.kasbon_carryover || 0);
    const oldOwed = Number(row.kasbon_total || 0) + carry;
    const newOwed = live + carry;
    const oldDeduct = Number(row.kasbon_deduct || 0);
    // Jika admin sebelumnya potong PENUH → tetap potong penuh dgn nilai baru.
    // Selain itu, pertahankan keputusan potong admin tapi clamp ke owed baru.
    const newDeduct = oldDeduct >= oldOwed && oldOwed > 0 ? newOwed : Math.min(oldDeduct, newOwed);
    const fields = { kasbon_total: live, kasbon_deduct: newDeduct };
    const { error } = await updateWeeklyPayroll(supabase, row.id, fields);
    if (error) { showNotif?.("❌ Gagal sinkron kasbon: " + error.message); return; }
    setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, ...fields } : r));
    showNotif?.(`🔄 Kasbon ${row.user_name} disinkronkan → ${fmtRp(live)}`);
  };

  // ── Export rekap Payroll Mingguan (CSV + PDF) — periode aktif ──
  const periodeLabelPay = `${fmtDate(periodStart)} – ${fmtDate(periodEnd)}`;
  const payComponents = (r) => {
    const pokok = Number(r.days_worked || 0) * Number(r.daily_rate || 0);
    const fullWk = r.full_week_bonus ? fullWeekBonusAmt(r.role) : 0;
    const potTelat = Number(r.late_days || 0) * 10000;
    const kasbonPot = Number(r.kasbon_deduct || 0);
    const manual = Number(r.manual_bonus || 0);
    return { pokok, fullWk, potTelat, kasbonPot, manual, owed: kasbonOwed(r), sisa: kasbonSisa(r), gross: computeGross(r) };
  };
  const exportPayrollCsv = () => {
    if (payrollRows.length === 0) { showNotif?.("Belum ada data payroll periode ini — klik Generate dulu."); return; }
    const headers = ["Nama", "Role", "Periode", "Hari Masuk", "Rate/Hari", "Gaji Pokok", "Bonus Full Week", "Telat (hari)", "Potongan Telat", "Kasbon Terutang", "Kasbon Dipotong", "Sisa Kasbon", "Bonus Manual", "Total Gaji Bersih", "Status", "Dibayar Oleh", "Dibayar Pada"];
    const rows = payrollRows.map(r => {
      const c = payComponents(r);
      return [
        r.user_name || "", r.role || "", periodeLabelPay, Number(r.days_worked || 0), Number(r.daily_rate || 0),
        c.pokok, c.fullWk, Number(r.late_days || 0), c.potTelat, c.owed, c.kasbonPot, c.sisa, c.manual, c.gross,
        r.is_paid ? "DIBAYAR" : "BELUM", r.paid_by || "", r.paid_at ? String(r.paid_at).slice(0, 10) : "",
      ];
    });
    downloadCsv(headers, rows, `payroll_${periodStart}.csv`);
    showNotif?.("✅ CSV payroll diunduh");
  };
  const exportPayrollPdf = () => {
    if (payrollRows.length === 0) { showNotif?.("Belum ada data payroll periode ini — klik Generate dulu."); return; }
    const tot = payrollRows.reduce((a, r) => {
      const c = payComponents(r);
      a.pokok += c.pokok; a.fullWk += c.fullWk; a.potTelat += c.potTelat; a.kasbonPot += c.kasbonPot; a.manual += c.manual; a.gross += c.gross;
      return a;
    }, { pokok: 0, fullWk: 0, potTelat: 0, kasbonPot: 0, manual: 0, gross: 0 });
    const rows = payrollRows.map(r => {
      const c = payComponents(r);
      return [
        escapeHtml(r.user_name || "-"), escapeHtml(r.role || "-"), String(r.days_worked || 0),
        rp(c.pokok), c.fullWk ? rp(c.fullWk) : "—", c.potTelat ? `<span class="neg">− ${rp(c.potTelat)}</span>` : "—",
        c.kasbonPot ? `<span class="neg">− ${rp(c.kasbonPot)}</span>` : "—", c.manual ? rp(c.manual) : "—",
        `<b>${rp(c.gross)}</b>`, r.is_paid ? "✅" : "⏳",
      ];
    });
    const table = htmlTable(
      ["Nama", "Role", "Hari", "Gaji Pokok", "Full Week", "Pot. Telat", "Kasbon", "Bonus Manual", "Gaji Bersih", "Bayar"],
      rows,
      { colClass: ["", "", "c", "r", "r", "r", "r", "r", "r", "c"],
        footer: ["TOTAL", "", "", rp(tot.pokok), rp(tot.fullWk), `− ${rp(tot.potTelat)}`, `− ${rp(tot.kasbonPot)}`, rp(tot.manual), rp(tot.gross), ""] }
    );
    printDocument({
      title: "Rekap Payroll Mingguan — AClean",
      subtitle: `Periode: ${periodeLabelPay} · ${payrollRows.length} orang · Dicetak ${fmtTanggal(new Date())}`,
      legend: "Gaji Bersih = Gaji Pokok + Full Week − Potongan Telat − Kasbon Dipotong + Bonus Manual. Komisi order dibayar terpisah (lihat tab Rekap & Cetak).",
      bodyHtml: `<h2 class="sec">Daftar Gaji Tim</h2>${table}`,
      signature: true,
      showNotif,
    });
    showNotif?.("🖨️ Menyiapkan PDF payroll…");
  };

  // ── Load bonuses (periode BULANAN) ──
  const loadBonuses = useCallback(async () => {
    const generation = ++bonusLoadGeneration.current;
    setLoadingBonus(true);
    setBonusLoadError("");
    try {
      const [bonRes, ordRes, kompRes] = await Promise.all([
      fetchOrderBonusesByPeriod(supabase, bonusStart, bonusEnd),
      fetchOrdersWithoutBonus(supabase, bonusStart, bonusEnd),
      fetchKomplainSekitarPeriode(supabase, bonusStart, bonusEnd),
      ]);
      for (const result of [bonRes, ordRes, kompRes]) if (result.error) throw new Error(result.error.message);
      const orders = ordRes.data || [], komplain = kompRes.data || [];
      const billing = await loadBonusBillingContext(supabase, orders);
      if (generation !== bonusLoadGeneration.current) return;
      const existingOrderIds = new Set((bonRes.data || []).map(b => b.order_id));
      const konteks = [...orders, ...komplain];
      const eligible = orders.filter(o => {
        if (existingOrderIds.has(o.id) && !retryBonusJobs.current.has(o.id)) return false;
        // Survey is excluded from new bonus review; previously recorded bonus
        // rows remain visible in the saved-bonus audit list.
        if (String(o.service || '').trim().toLowerCase() === 'survey') return false;
        const basis = billing.bases[o.id], inv = scopedBonusInvoice(basis);
        const det = detectBonusFromInvoice(inv.materials_detail, o.service, bonusCategories);
        return (basis?.invoiceId && !basis.resolved) ||
          bonusCandidateInfo(o, Number(inv.total), det.detected, konteks, bonusCategories).eligible;
      });
      setBonuses(bonRes.data || []);
      setPeriodKomplain(komplain);
      setPeriodInvMap(billing.invMap);
      setPeriodBillingBases(billing.bases);
      setPeriodOrders(orders);
      setOrdersNoBonus(eligible);
    } catch (error) {
      if (generation !== bonusLoadGeneration.current) return;
      setBonusLoadError(error?.message || "Koneksi pembacaan bonus bermasalah");
      setBonuses([]); setOrdersNoBonus([]); setPeriodOrders([]); setPeriodInvMap({}); setPeriodBillingBases({});
    } finally {
      if (generation === bonusLoadGeneration.current) setLoadingBonus(false);
    }
  }, [supabase, bonusStart, bonusEnd, bonusCategories]);

  useEffect(() => { if (subTab === "payroll") loadPayroll(); }, [subTab, loadPayroll]);
  useEffect(() => { if (subTab === "komisi" || subTab === "rekap") loadBonuses(); }, [subTab, loadBonuses]);

  const [dailyHistorical, setDailyHistorical] = useState({ loading: false, suggestions: {}, error: "" });
  const [dailyRules, setDailyRules] = useState(null);
  const [dailyRulesError, setDailyRulesError] = useState('');
  useEffect(() => {
    if (subTab !== 'komisi' && subTab !== 'setting') return;
    let cancelled = false;
    setDailyRules(null); setDailyRulesError('');
    loadDailyTeamRules(supabase).then(value => { if (!cancelled) setDailyRules(value); }).catch(error => { if (!cancelled) setDailyRulesError(error?.message || 'Tarif bonus gagal dimuat'); });
    return () => { cancelled = true; };
  }, [subTab, supabase]);
  useEffect(() => {
    if (subTab !== "komisi" || bonusMonth < "2026-11" || !periodOrders.length) {
      setDailyHistorical({ loading: false, suggestions: {}, error: "" }); return;
    }
    let cancelled = false;
    setDailyHistorical({ loading: true, suggestions: {}, error: "" });
    Promise.allSettled([loadDailyHistoricalHppSources(supabase, periodOrders), loadBonusHppInventory(supabase)]).then(([historicalResult, inventoryResult]) => {
      if (cancelled) return;
      const source = historicalResult.status === 'fulfilled' ? historicalResult.value : null;
      const inventory = inventoryResult.status === 'fulfilled' ? inventoryResult.value : null;
      const suggestions = Object.fromEntries(periodOrders.map(order => {
        const historical = source ? historicalHppSuggestion({ jobId:order.id, transactions:source.transactions.filter(tx => tx.order_id === order.id), expenses:source.expenses.filter(expense => expense.order_id === order.id) }) : { available:false, blocksCurrentEstimate:true, reason:'Sumber historis tidak dapat dibaca' };
        const current = currentInvoiceHppSuggestion(periodBillingBases[order.id], inventory);
        const usage = source ? currentUsageHppSuggestion({jobId:order.id,transactions:source.transactions.filter(tx => tx.order_id === order.id),expenses:source.expenses.filter(expense => expense.order_id === order.id),inventory,invoiceEstimate:current}) : null;
        return [order.id, chooseDailyHppSuggestion(historical, current, usage)];
      }));
      setDailyHistorical({ loading: false, suggestions, error: historicalResult.status === 'rejected' && inventoryResult.status === 'rejected' ? 'Sumber HPP tidak dapat dibaca' : '' });
    }).catch(error => { if (!cancelled) setDailyHistorical({ loading: false, suggestions: {}, error: error?.message || "Sumber HPP tidak dapat dibaca" }); });
    return () => { cancelled = true; };
  }, [subTab, bonusMonth, periodOrders, periodBillingBases, supabase]);

  // Review-only HPP inputs never write financial data and reset with the month.
  const [dailyReviewHpp, setDailyReviewHpp] = useState({});
  const [dailyHppOrigins, setDailyHppOrigins] = useState({});
  const [savingDailyKey, setSavingDailyKey] = useState(null);
  const [dailySaveReady, setDailySaveReady] = useState(false);
  useEffect(() => {
    if (subTab !== "komisi") return;
    let cancelled = false;
    supabase.rpc("daily_team_bonus_save_ready").then(({data,error}) => { if (!cancelled) setDailySaveReady(!error && data === true); }).catch(() => { if (!cancelled) setDailySaveReady(false); });
    return () => { cancelled = true; };
  }, [subTab,supabase]);
  const savingDailyRef = useRef(false);
  useEffect(() => { setDailyReviewHpp({}); setDailyHppOrigins({}); }, [bonusMonth]);
  const dailyPreview = useMemo(() => dailyRules ? buildDailyTeamBonusPreview({
    orders: periodOrders, bases: periodBillingBases, invoices: periodInvMap, rules: dailyRules.rules,
    excludedOrderIds: bonuses.filter(bonus => bonus.bonus_type === 'dismissed').map(bonus => bonus.order_id),
    costForInvoice: ({ order }) => {
      const raw = dailyReviewHpp[order.id];
      const value = Number(raw);
      if (raw !== undefined && raw !== '') {
        if (!Number.isFinite(value) || value < 0) return { total:0, missing:[{reason:'HPP input tidak valid'}] };
        if (dailyHppOrigins[order.id] === 'current') {
          const reviewed = dailyHistorical.suggestions[order.id]?.reviewEstimate;
          if (!reviewed?.available || Math.abs(Number(reviewed.total)-value)>0.005) return { total:0, missing:[{reason:'Estimasi HPP berubah; periksa kembali'}] };
        }
        return { total:value, missing:[] };
      }
      const suggestion = dailyHistorical.suggestions[order.id];
      return suggestion?.available ? { total:suggestion.total, missing:[] } : { total:0, missing:[{ reason:'HPP belum tersedia' }] };
    },
  }) : null, [periodOrders, periodBillingBases, periodInvMap, dailyReviewHpp, dailyHppOrigins, dailyRules, dailyHistorical, bonuses]);

  const handleDailyMaterialVoid = async (entry, reason) => {
    if (!bolehBayar || !entry?.id || !reason?.trim()) throw new Error('Akses atau alasan pembatalan tidak valid');
    const { data, error } = await voidUnpaidMaterialBonus(supabase, entry.id, reason.trim(), currentUser?.name || '');
    if (error) throw new Error('Hasil pembatalan belum dapat dipastikan. Refresh sebelum mencoba lagi.');
    if (!data || data.status !== 'VOID') throw new Error('Bonus sudah berubah atau tidak dapat diakses. Refresh dan periksa statusnya.');
    await loadBonuses();
    showNotif?.('Bonus material dibatalkan.');
  };

  const handleSaveDaily = group => {
    if (!bolehEditBonus || savingDailyRef.current || loadingBonus || bonusLoadError) return;
    showConfirm?.({ message: `Simpan bonus omzet ${fmtRp(group.amount)} untuk ${group.members.join(', ')} pada ${fmtDate(group.date)}? HPP dan invoice harus sudah diperiksa. Bonus freon yang tercakup tidak ditambahkan.`, confirmText: 'Simpan Bonus Grup', onConfirm: async () => {
      if (savingDailyRef.current) return;
      savingDailyRef.current = true; setSavingDailyKey(group.key);
      try { const sources = Object.fromEntries(group.jobs.map(job => [job.id, dailyReviewHpp[job.id] !== undefined && dailyReviewHpp[job.id] !== '' ? (dailyHppOrigins[job.id] || 'manual') : dailyHistorical.suggestions[job.id]?.kind])); const result = await saveDailyTeamBonus(supabase, group, bonuses, dailyRules, periodBillingBases, sources); await loadBonuses(); showNotif?.(result.replayed ? 'Bonus grup sudah tercatat; rekap dimuat ulang.' : 'Bonus grup tersimpan. Periksa statusnya di rekap.'); }
      catch (error) { showNotif?.(error.message); await loadBonuses(); }
      finally { savingDailyRef.current = false; setSavingDailyKey(null); }
    }});
  };
  const savedForGroup = group => bonuses.find(b => b.bonus_type === 'daily_team' && b.order_date === group.date && (b.status !== 'VOID' || b.paid_at != null) && JSON.stringify([group.date,...(b.team_members || []).map(n=>String(n).trim().toLocaleLowerCase('id-ID')).sort((a,b)=>a.localeCompare(b,'id-ID'))]) === group.key);
  const renderDailyGroup = group => <DailyTeamBonusCard key={group.key} group={group} bases={periodBillingBases} bonuses={bonuses} categories={bonusCategories} hpp={dailyReviewHpp} hppOrigins={dailyHppOrigins} historical={dailyHistorical} canVoidMaterial={bolehBayar} onVoidMaterial={handleDailyMaterialVoid} onHppChange={(id, value, origin) => { setDailyReviewHpp(previous => ({ ...previous, [id]: value })); setDailyHppOrigins(previous => ({ ...previous, [id]: origin || null })); }} renderJobReview={id => { const order = ordersNoBonus.find(item => item.id === id); return order ? renderOrderBonusReview(order, dailySaveReady && (Boolean(savedForGroup(group)) || dailyTeamBonusPolicy(group) !== 'material')) : null; }} renderJobBonuses={id => filteredBonuses.filter(bonus => bonus.order_id === id).map(renderSavedBonus)} savedDaily={savedForGroup(group)} canSaveDaily={dailySaveReady && bolehEditBonus && !loadingBonus && !bonusLoadError} savingDaily={savingDailyKey === group.key} policyEnabled={dailySaveReady} onSaveDaily={handleSaveDaily} />;

  // Rekap bulanan siap-cetak (dibangun dari data yang sama dengan tab Komisi).
  const bonusRekap = useMemo(() => buildBonusRekap({
    month: bonusMonth, bonuses, orders: periodOrders, invMap: periodInvMap, bonusCategories, billingBases: periodBillingBases,
  }), [bonusMonth, bonuses, periodOrders, periodInvMap, bonusCategories, periodBillingBases]);

  // Sync localBonus dari payrollRows setiap kali rows berubah
  useEffect(() => {
    const parsed = {};
    payrollRows.forEach(row => {
      try {
        const arr = JSON.parse(row.manual_bonus_note || "[]");
        if (Array.isArray(arr) && arr.length > 0 && arr[0] && typeof arr[0] === "object") {
          parsed[row.id] = arr;
        } else throw new Error();
      } catch {
        parsed[row.id] = Number(row.manual_bonus) > 0
          ? [{ label: (row.manual_bonus_note && !row.manual_bonus_note.startsWith("[")) ? row.manual_bonus_note : "Bonus Manual", amount: Number(row.manual_bonus) }]
          : [];
      }
    });
    setLocalBonus(prev => ({ ...prev, ...parsed }));
  }, [payrollRows]);

  // ── Generate payroll untuk semua aktif teknisi/helper ──
  const handleGenerate = async () => {
    setLoadingPayroll(true);
    const aktif = teknisiData.filter(t => t.active && ["Teknisi","Helper"].includes(t.role));

    // Ambil payroll minggu lalu → hitung sisa kasbon yang di-carry ke minggu ini
    const { data: prevRows } = await fetchWeeklyPayroll(supabase, addWeeks(periodStart, -1));
    const prevMap = Object.fromEntries((prevRows || []).map(r => [r.user_id, r]));

    const results = await Promise.all(aktif.map(async (t) => {
      // Hari masuk dari orders + kotak Team + kasbon + availability override (paralel)
      const [oRes, sRes, kRes, aRes] = await Promise.all([
        fetchDaysWorkedFromOrders(supabase, t.name, periodStart, periodEnd),
        fetchAssignedDaysFromSlots(supabase, t.name, periodStart, periodEnd),
        fetchKasbonByPeriod(supabase, t.name, periodStart, periodEnd),
        fetchAvailabilityByUserPeriod(supabase, t.name, periodStart, periodEnd),
      ]);
      // Hybrid: auto dari orders + kotak Team (confirmed), +STANDBY, −IJIN/SAKIT/ALPA
      // Terassign di kotak Team dihitung masuk walau job kosong (order bisa berubah).
      const orderDates = new Set((oRes.data || []).map(o => o.date));
      for (const s of (sRes.data || [])) orderDates.add(s.date);
      for (const a of (aRes.data || [])) {
        if (a.status === "STANDBY") orderDates.add(a.date);
        else if (["IJIN","SAKIT","ALPA"].includes(a.status)) orderDates.delete(a.date);
      }
      const daysWorked = orderDates.size;
      const kasbonTotal = (kRes.data || []).reduce((s, e) => s + Number(e.amount), 0);

      const existing = payrollRows.find(r => r.user_id === t.id);
      const prev = prevMap[t.id];
      const carryIn = prev ? kasbonSisa(prev) : 0;        // sisa kasbon minggu lalu
      const owed = kasbonTotal + carryIn;

      return upsertWeeklyPayroll(supabase, {
        user_id:        t.id,
        user_name:      t.name,
        role:           t.role,
        period_start:   periodStart,
        period_end:     periodEnd,
        days_worked:    existing?.days_override ? existing.days_worked : daysWorked,
        days_override:  existing?.days_override || false,
        daily_rate:     localRates[t.id] ?? t.daily_rate ?? 0,
        late_days:      existing?.late_days || 0,
        full_week_bonus: existing?.full_week_bonus || false,
        kasbon_total:   kasbonTotal,
        kasbon_carryover: carryIn,
        // Pertahankan keputusan potong admin kalau row sudah ada; default potong penuh
        kasbon_deduct:  existing ? Number(existing.kasbon_deduct || 0) : owed,
        manual_bonus:   existing?.manual_bonus || 0,
        manual_bonus_note: existing?.manual_bonus_note || null,
        is_paid:        existing?.is_paid || false,
        created_by:     currentUser?.name,
      });
    }));

    const failed = results.find(r => r.error);
    if (failed) { showNotif?.("❌ Gagal generate: " + failed.error.message); setLoadingPayroll(false); return; }
    await loadPayroll();
    showNotif?.("✅ Slip gaji minggu ini berhasil di-generate");
  };

  // ── Update field satu row ──
  const handleUpdateField = async (row, field, value) => {
    const update = { [field]: value };
    if (field === "days_worked") update.days_override = true;
    const { error } = await updateWeeklyPayroll(supabase, row.id, update);
    if (error) { showNotif?.("❌ Gagal update: " + error.message); return; }
    setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, ...update } : r));
  };

  // ── Simpan bonus manual ke DB (dipanggil onBlur / on add / on delete) ──
  const saveManualBonus = async (rowId, entries) => {
    const total = entries.reduce((s, e) => s + Number(e.amount || 0), 0);
    const note  = JSON.stringify(entries);
    const { error } = await updateWeeklyPayroll(supabase, rowId, { manual_bonus: total, manual_bonus_note: note });
    if (error) { showNotif?.("❌ Gagal simpan bonus manual: " + error.message); return; }
    setPayrollRows(prev => prev.map(r => r.id === rowId ? { ...r, manual_bonus: total, manual_bonus_note: note } : r));
  };

  // ── Tandai bayar ──
  const handlePaid = async (row) => {
    showConfirm?.({
      message: `Tandai payroll ${row.user_name} (${fmtDate(row.period_start)} – ${fmtDate(row.period_end)}) sebagai DIBAYAR?`,
      confirmText: "Ya, Tandai Dibayar",
      onConfirm: async () => {
        const { error } = await markPayrollPaid(supabase, row.id, currentUser?.name);
        if (error) { showNotif?.("❌ Gagal tandai bayar: " + error.message); return; }
        setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, is_paid: true, paid_at: new Date().toISOString(), paid_by: currentUser?.name } : r));
        showNotif?.("✅ Payroll " + row.user_name + " ditandai dibayar");
      }
    });
  };

  // ── Buka kunci slip yang sudah dibayar (Owner only) ──
  const handleUnlock = async (row) => {
    const { error } = await updateWeeklyPayroll(supabase, row.id, { is_paid: false, paid_at: null, paid_by: null });
    if (error) { showNotif?.("❌ Gagal buka kunci: " + error.message); return; }
    setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, is_paid: false, paid_at: null, paid_by: null } : r));
    showNotif?.("🔓 Slip " + row.user_name + " dibuka — bisa diedit lagi");
  };

  // ── Simpan satu field ke DB (dipanggil onBlur input bebas, anti-lag) ──
  const saveField = async (rowId, fields) => {
    const { error } = await updateWeeklyPayroll(supabase, rowId, fields);
    if (error) showNotif?.("❌ Gagal simpan: " + error.message);
  };

  // ── Build slip message ──
  const buildSlipMsg = (row, bonusMinggu = []) => {
    const totalBonus = bonusMinggu.reduce((s, b) => s + Number(b.amount_per_person || 0), 0);
    const late     = row.late_days > 0 ? `\nTelat Masuk : ${row.late_days} hari × -Rp 10.000 = -Rp ${(row.late_days * 10000).toLocaleString("id-ID")}` : "";
    const deducted = Number(row.kasbon_deduct || 0);
    const sisa     = kasbonSisa(row);
    const kasbon   = deducted > 0 ? `\nKasbon Dipotong : -${fmtRp(deducted)}` : "";
    const kasbonSisaLine = sisa > 0 ? `\n_Sisa kasbon dikreditkan minggu depan: ${fmtRp(sisa)}_` : "";
    const fullWeek = row.full_week_bonus ? `\nBonus Full Week : +${fmtRp(fullWeekBonusAmt(row.role))}` : "";
    // Parse multi-entry bonus manual
    let manualEntries = localBonus[row.id] || [];
    if (manualEntries.length === 0 && Number(row.manual_bonus) > 0) {
      manualEntries = [{ label: row.manual_bonus_note || "Bonus Manual", amount: Number(row.manual_bonus) }];
    }
    const manLines = manualEntries.filter(e => Number(e.amount) > 0)
      .map(e => `\nBonus Manual : +${fmtRp(e.amount)}${e.label ? " (" + e.label + ")" : ""}`)
      .join("");
    const bonusLines = bonusMinggu.map(b => `[${b.order_id || "-"}] ${BONUS_LABELS[b.bonus_type] || b.bonus_type} : +${fmtRp(b.amount_per_person)}`).join("\n");
    const gross = computeGross(row);
    return `📋 *SLIP GAJI MINGGUAN*\n━━━━━━━━━━━━━━━━━━━━━\n👷 *${row.user_name}* | ${row.role}\nPeriode: ${fmtDate(row.period_start)} – ${fmtDate(row.period_end)}\n━━━━━━━━━━━━━━━━━━━━━\n*GAJI POKOK*\nHari Masuk : ${row.days_worked} hari × ${fmtRp(row.daily_rate)}\n             = ${fmtRp(row.days_worked * row.daily_rate)}${fullWeek}${late}${kasbon}${manLines}${kasbonSisaLine}\n━━━━━━━━━━━━━━━━━━━━━\n*KOMISI ORDER*\n${bonusLines || "Belum ada komisi dibayar minggu ini"}\nTotal Komisi : ${fmtRp(totalBonus)}\n━━━━━━━━━━━━━━━━━━━━━\n*TOTAL GAJI : ${fmtRp(gross)}*\nStatus : ${row.is_paid ? "✅ SUDAH DIBAYAR" : "⏳ BELUM DIBAYAR"}\n━━━━━━━━━━━━━━━━━━━━━`;
  };

  // ── Kirim WA slip ──
  const handleSendWA = async (row) => {
    const t = teknisiData.find(x => x.id === row.user_id);
    if (!t?.phone) { showNotif?.("❌ Nomor HP " + row.user_name + " tidak ditemukan"); return; }
    // Komisi yang DIBAYAR dalam rentang periode gaji ini — filter by paid_at, BUKAN order_date
    // (komisi cair 30–45 hari setelah order_date, jadi order_date pasti di luar minggu ini).
    // Fetch langsung dari DB agar tak bergantung state `bonuses` yang cuma terisi di tab Komisi.
    const { data: paidBonuses } = await supabase.from("order_bonuses")
      .select("bonus_type,total_amount,amount_per_person,order_id")
      .eq("status", "PAID")
      .gte("paid_at", row.period_start)
      .lte("paid_at", row.period_end + "T23:59:59")
      .contains("team_members", [row.user_name]);
    const bonusMinggu = paidBonuses || [];
    const msg = buildSlipMsg(row, bonusMinggu);
    openWA?.(t.phone, msg);
    await updateWeeklyPayroll(supabase, row.id, { wa_sent_at: new Date().toISOString() });
    showNotif?.("📤 WA slip dikirim ke " + row.user_name);
  };

  // ── Update daily_rate dari UI ──
  const handleSaveRate = async (t, forcedRate) => {
    if (!canConfigureRate || savingRateId) return;
    const rawRate = forcedRate ?? editingRate[t.id];
    const newRate = Number(rawRate);
    if (rawRate === undefined || rawRate === "" || !Number.isSafeInteger(newRate) || newRate < 0) {
      setRateErrors(prev => ({ ...prev, [t.id]: "Masukkan nominal rupiah bulat, minimal 0." }));
      return;
    }
    setSavingRateId(t.id);
    setRateErrors(prev => ({ ...prev, [t.id]: "" }));
    try {
      const { data, error } = await updateUserDailyRate(supabase, t.id, newRate);
      if (error || !data || Number(data.daily_rate) !== newRate) {
        throw new Error(error?.code === "PGRST116" ? "Data karyawan tidak ditemukan atau akses simpan ditolak. Muat ulang data lalu coba lagi." : error?.message || "Database belum mengonfirmasi perubahan gaji. Muat ulang data lalu coba lagi.");
      }
      setLocalRates(prev => ({ ...prev, [t.id]: newRate }));
      setTeknisiData?.(prev => prev.map(employee => employee.id === t.id ? { ...employee, daily_rate: newRate } : employee));
      setEditingRate(prev => { const next = { ...prev }; delete next[t.id]; return next; });
      // Slip yang sudah dibayar tetap memakai snapshot lama.
      const openRow = payrollRows.find(row => row.user_id === t.id && !row.is_paid);
      if (openRow && Number(openRow.daily_rate) !== newRate) {
        const { data: updatedPayroll, error: payrollError } = await updateWeeklyPayroll(supabase, openRow.id, { daily_rate: newRate });
        if (payrollError || !updatedPayroll || Number(updatedPayroll.daily_rate) !== newRate) {
          throw new Error("Gaji harian tersimpan, tetapi slip minggu ini belum tersinkron. Periksa slip sebelum pembayaran. " + (payrollError?.message || "Database tidak mengonfirmasi perubahan slip."));
        }
        setPayrollRows(prev => prev.map(row => row.id === openRow.id ? { ...row, daily_rate: newRate } : row));
      }
      showNotif?.(`✅ Gaji harian ${t.name} tersimpan: ${fmtRp(newRate)}`);
    } catch (error) {
      setRateErrors(prev => ({ ...prev, [t.id]: error.message || "Gagal menyimpan gaji. Coba lagi." }));
      showNotif?.("❌ " + (error.message || "Gagal menyimpan gaji."));
    } finally {
      setSavingRateId(null);
    }
  };

  // Buka/tutup panel input bonus inline per kartu (boleh beberapa terbuka sekaligus)
  const toggleBonusCard = (id) => setOpenBonusIds(prev => {
    const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n;
  });
  const closeBonusCard = (id) => setOpenBonusIds(prev => {
    const n = new Set(prev); n.delete(id); return n;
  });

  // ── Tandai order TIDAK dapat bonus (pembatalan manual / hangus karena complain) ──
  // Simpan baris sentinel order_bonuses (bonus_type='dismissed', status VOID, tim kosong) →
  // order hilang permanen dari daftar "belum di-review", tapi bisa Dikembalikan (hapus baris).
  const handleDismissOrder = async (order) => {
    const reason = (dismissForm?.reason || "").trim();
    if (!reason) { showNotif?.("❌ Isi alasan tidak mendapat bonus"); return; }
    // Idempoten: jangan buat baris dismissed ganda (juga dijaga unique index DB).
    const { data: exist, error: checkError } = await supabase.from("order_bonuses")
      .select("id").eq("order_id", order.id).eq("bonus_type", "dismissed").limit(1);
    if (checkError) { showNotif?.("⚠️ Status bonus belum dapat diperiksa. Muat ulang sebelum mencoba lagi."); return; }
    if (exist && exist.length > 0) {
      setDismissForm(null); closeBonusCard(order.id); loadBonuses();
      showNotif?.("ℹ️ Order ini sudah ditandai tidak dapat bonus.");
      return;
    }
    const { error } = await insertOrderBonus(supabase, {
      order_id:      order.id,
      order_date:    order.date,
      bonus_type:    "dismissed",
      gross_revenue: null,
      material_cost: null,
      team_members:  [],                       // kosong → tak muncul di komisi teknisi mana pun
      total_amount:  0,
      note:          reason || "Ditandai tidak dapat bonus",
      status:        "VOID",
      void_reason:   reason || "Tidak dapat bonus (manual)",
      voided_by:     currentUser?.name,
      voided_at:     new Date().toISOString(),
    }, currentUser?.name);
    // Selalu tutup & refresh dulu (hindari klik-ulang bikin duplikat kalau ada error non-fatal).
    setDismissForm(null);
    closeBonusCard(order.id);
    loadBonuses();
    if (error) { showNotif?.("⚠️ " + error.message); return; }
    addAgentLog?.("BONUS_DISMISS", `Order ${order.id} ditandai tidak dapat bonus oleh ${currentUser?.name}${reason ? " — " + reason : ""}`, "INFO");
    showNotif?.("🚫 Order ditandai tidak dapat bonus");
  };

  // ── Kembalikan order yang ter-dismiss → hapus SEMUA baris dismissed order itu (jaga2 sisa duplikat) ──
  const handleRestoreDismissed = async (bonus) => {
    await supabase.from("order_bonuses").delete().eq("order_id", bonus.order_id).eq("bonus_type", "dismissed");
    addAgentLog?.("BONUS_UNDISMISS", `Order ${bonus.order_id} dikembalikan ke daftar review bonus oleh ${currentUser?.name}`, "INFO");
    loadBonuses();
    showNotif?.("↩️ Order dikembalikan ke daftar review bonus");
  };

  // ── Simpan bonus order (multi-kategori) ──
  // entries: [{ bonus_type, total_amount, gross_revenue, material_cost, note }]
  // 1 order boleh punya beberapa bonus (Freon + Kapasitor, dst) — tapi tak boleh tipe sama dobel.
  const handleSaveBonus = async (orderRow, entries, teamMembers, billingSignature) => {
    if (!Array.isArray(entries) || entries.length === 0) { showNotif?.("❌ Pilih minimal satu kategori bonus"); return; }
    if (loadingBonus || bonusLoadError || savingBonusJobs.current.has(orderRow.id)) return;
    savingBonusJobs.current.add(orderRow.id);
    setSavingBonusIds(new Set(savingBonusJobs.current));
    try {
      const { saved, skipped, failed, errors } = await saveScopedOrderBonuses({
        supabase, orderRow, entries, teamMembers, billingSignature, createdBy: currentUser?.name,
      });
      if (failed) retryBonusJobs.current.add(orderRow.id); else retryBonusJobs.current.delete(orderRow.id);
      if (!failed) closeBonusCard(orderRow.id);
      loadBonuses();
      showNotif?.(`${failed ? "⚠️" : saved ? "✅" : "ℹ️"} ${saved} bonus terkonfirmasi disimpan${skipped ? `, ${skipped} dilewati (sudah ada)` : ""}${failed ? `, ${failed} belum berhasil: ${errors[0]} — refresh sebelum mencoba lagi` : ". Status: PENDING"}`);
    } catch (error) {
      showNotif?.("❌ Bonus tidak disimpan: " + (error?.message || "koneksi bermasalah"));
    } finally {
      savingBonusJobs.current.delete(orderRow.id);
      setSavingBonusIds(new Set(savingBonusJobs.current));
    }
  };

  // ── Revisi bonus yang sudah diinput — khusus Owner/Admin ──
  // Status PAID/paid_at sengaja tidak disentuh: revisi memperbaiki detail bonus,
  // bukan membatalkan pembayaran. Perubahan sesudah bayar diberi warning + audit.
  const openBonusEdit = (bonus) => {
    if (!bolehEditBonus || bonus?.bonus_type === "daily_team" || bonus?.bonus_type === "dismissed" || bonus?.status === "VOID") return;
    setEditBonusForm({
      id: bonus.id,
      bonus_type: bonus.bonus_type,
      total_amount: String(bonus.total_amount ?? ""),
      team_members: [...(bonus.team_members || [])],
      note: bonus.note || "",
      gross_revenue: bonus.gross_revenue == null ? "" : String(bonus.gross_revenue),
      material_cost: bonus.material_cost == null ? "" : String(bonus.material_cost),
      material_cost_source: bonus.material_cost_source || "manual",
    });
  };

  const handleSaveBonusEdit = async () => {
    const before = bonuses.find(b => b.id === editBonusForm?.id);
    if (!before || !bolehEditBonus) return;

    let payload;
    try {
      payload = buildBonusEditPayload(editBonusForm);
    } catch (error) {
      showNotif?.("❌ " + error.message);
      return;
    }

    const changes = bonusEditChanges(before, payload);
    if (changes.length === 0) {
      setEditBonusForm(null);
      showNotif?.("ℹ️ Tidak ada perubahan bonus");
      return;
    }

    const save = async () => {
      setEditBonusSaving(true);
      try {
        const { error } = await updateOrderBonus(supabase, before.id, payload);
        if (error) throw error;
        addAgentLog?.(
          "BONUS_EDIT",
          `Bonus [${before.order_id || "-"}] direvisi oleh ${currentUser?.name || "-"}: ${changes.join("; ")}`,
          before.status === "PAID" ? "WARNING" : "INFO",
        );
        setEditBonusForm(null);
        await loadBonuses();
        showNotif?.("✅ Bonus berhasil direvisi");
      } catch (error) {
        const duplicate = String(error?.message || "").toLowerCase().includes("duplicate");
        showNotif?.(duplicate
          ? "❌ Jenis bonus tersebut sudah ada untuk order ini"
          : "❌ Gagal revisi bonus: " + (error?.message || "unknown error"));
      } finally {
        setEditBonusSaving(false);
      }
    };

    if (before.status === "PAID" && showConfirm) {
      showConfirm({
        message: `Bonus ini sudah dibayar. Revisi akan mengubah rekap historis dan pembagian per orang, tetapi tidak melakukan transfer/klaim balik otomatis.\n\nLanjutkan revisi?`,
        confirmText: "Ya, Simpan Revisi",
        onConfirm: save,
      });
      return;
    }
    await save();
  };

  // ── Void bonus ──
  const handleVoid = async () => {
    if (!voidForm?.reason?.trim()) { showNotif?.("❌ Isi alasan void"); return; }
    const {data,error} = await voidBonus(supabase, voidForm.id, voidForm.reason, currentUser?.name, Boolean(voidForm.wasPaid));
    if (error || data?.status !== "VOID") { showNotif?.("❌ Pembatalan belum dapat dipastikan. Refresh dan periksa status bonus sebelum mencoba lagi."); await loadBonuses(); return; }
    setVoidForm(null);
    await loadBonuses();
    showNotif?.("✅ Bonus di-void: " + voidForm.reason);
  };

  // ── Mark bonus PAID ──
  const handleMarkBonusPaid = async (bonus) => {
    showConfirm?.({
      message: `Tandai bonus ${BONUS_LABELS[bonus.bonus_type]} [${bonus.order_id}] sebagai DIBAYAR?\nTotal: ${fmtRp(bonus.total_amount)} dibagi ${bonus.member_count} orang = ${fmtRp(bonus.amount_per_person)}/orang`,
      confirmText: "Ya, Tandai Dibayar",
      onConfirm: async () => {
        const mutationKey = `bonus-single:${bonus.id}:${globalThis.crypto?.randomUUID?.() || Date.now()}`;
        const {data,error} = await markBonusesPaidBulkAtomic(supabase, [bonus.id], currentUser?.name, mutationKey);
        if (error || !data || Number(data.updated_count) !== 1) {
          showNotif?.("❌ Pembayaran belum dapat dipastikan. Refresh dan periksa status sebelum mencoba lagi.");
          await loadBonuses(); return;
        }
        await loadBonuses();
        showNotif?.("✅ Bonus ditandai dibayar");
      }
    });
  };

  const handleMarkAllReadyBonusesPaid = () => {
    const ids = bonusRekap.summary.readyBonusIds || [];
    if (!bolehBayar || ids.length === 0 || payingBonusBulk) return;
    showConfirm?.({
      title: "Bayarkan Semua Bonus Siap Cair",
      message: `Tandai ${ids.length} bonus siap cair pada ${bonusRekap.monthLabel} sebagai SUDAH DIBAYAR?\n\nTotal: ${fmtRp(bonusRekap.summary.totalSiapCair)}. Bonus dalam masa warranty, void, dan yang sudah dibayar tidak akan disentuh.`,
      confirmText: "Ya, Sudah Dibayarkan Semua",
      onConfirm: async () => {
        setPayingBonusBulk(true);
        try {
          const mutationKey = `bonus-bulk:${bonusMonth}:${globalThis.crypto?.randomUUID?.() || Date.now()}`;
          const { data, error } = await markBonusesPaidBulkAtomic(
            supabase, ids, currentUser?.name, mutationKey,
          );
          if (error) throw error;
          await loadBonuses();
          addAgentLog?.(
            "BONUS_BULK_PAID",
            `${data?.updated_count || ids.length} bonus ${bonusRekap.monthLabel} ditandai dibayar (${fmtRp(data?.total_paid || bonusRekap.summary.totalSiapCair)}) oleh ${currentUser?.name || "-"}`,
            "SUCCESS",
          );
          showNotif?.(`✅ ${data?.updated_count || ids.length} bonus ditandai sudah dibayar`);
        } catch (error) {
          showNotif?.("❌ Pembayaran bonus dibatalkan: " + (error?.message || "gagal menyimpan ke database"));
          await loadBonuses();
        } finally {
          setPayingBonusBulk(false);
        }
      },
    });
  };

  const fmt = n => Number(n || 0).toLocaleString("id-ID");

  // "dismissed" = order ditandai tak dapat bonus (sentinel VOID). Sembunyikan dari "Semua",
  // tetap tampil di filter Void (untuk audit + tombol Kembalikan).
  const filteredBonuses = bonusFilter === "ALL"
    ? bonuses.filter(b => b.bonus_type !== "dismissed")
    : bonuses.filter(b => effBonusStatus(b) === bonusFilter);

  // ── WA bubble renderer (shared) ──
  const renderWABubble = (msg, row) => {
    const lines = msg.split("\n").map((line, i) => {
      const parts = line.split(/(\*[^*]+\*)/g);
      return (
        <div key={i} style={{ minHeight: "1.2em" }}>
          {parts.map((p, j) =>
            p.startsWith("*") && p.endsWith("*")
              ? <strong key={j}>{p.slice(1, -1)}</strong>
              : <span key={j}>{p}</span>
          )}
        </div>
      );
    });
    return (
      <div style={{ background: "#0b1c0b", borderRadius: 10, padding: "4px 8px 8px", marginTop: 4 }}>
        {/* Chat header */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 6px 10px", borderBottom: "1px solid #1a3a1a" }}>
          <div style={{ width: 28, height: 28, borderRadius: "50%", background: "#25d366", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, flexShrink: 0 }}>
            {row.role === "Teknisi" ? "🔧" : "🤝"}
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 12, color: "#e9edef" }}>{row.user_name}</div>
            <div style={{ fontSize: 10, color: "#8696a0" }}>{row.role}</div>
          </div>
          <div style={{ marginLeft: "auto", fontSize: 10, color: "#8696a0" }}>AClean</div>
        </div>
        {/* Bubble */}
        <div style={{ padding: "8px 8px 4px" }}>
          <div style={{ background: "#025c4c", borderRadius: "0 10px 10px 10px", padding: "10px 12px", maxWidth: "90%", marginLeft: 6, position: "relative" }}>
            <div style={{ position: "absolute", top: 0, left: -6, width: 0, height: 0, borderRight: "8px solid #025c4c", borderBottom: "8px solid transparent" }} />
            <div style={{ fontFamily: "monospace", fontSize: 11.5, lineHeight: 1.6, color: "#e9edef", wordBreak: "break-word" }}>
              {lines}
            </div>
            <div style={{ fontSize: 10, color: "#8696a0", textAlign: "right", marginTop: 6 }}>
              {new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })} ✓✓
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderOrderBonusReview = (o, blockFreon = false) => {
                    const team = [o.teknisi, o.teknisi2, o.teknisi3, o.helper, o.helper2, o.helper3].filter(Boolean);
                    const basis = periodBillingBases[o.id];
                    const inv = scopedBonusInvoice(basis);
                    const isComplain = o.service === "Complain";
                    const detected = detectBonusFromInvoice(inv?.materials_detail, o.service, bonusCategories);
                    const invTotal = Number(inv?.total || 0);
                    const isInstallMulti = o.service === "Install" && Number(o.units) >= 2;
                    const isOpen = openBonusIds.has(o.id);
                    // Peringatan (bukan penghalang): komplain 30 hari & kemungkinan job bersambung.
                    const cand = bonusCandidateInfo(o, invTotal, detected.detected, [...periodOrders, ...periodKomplain], bonusCategories);
                    return (
                      <div key={o.id} style={{ background: cs.card, borderRadius: 8, padding: "10px 12px", border: "1px solid " + (isOpen ? cs.accent : (isComplain ? cs.red + "66" : cs.border)) }}>
                        <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                              {isComplain && <span style={{ fontSize: 10, fontWeight: 700, background: cs.red, color: "#fff", borderRadius: 4, padding: "1px 6px" }}>🔴 COMPLAIN</span>}
                              <span style={{ fontWeight: 700, fontSize: 13, color: cs.text }}>[{o.id}] {o.customer}</span>
                            </div>
                            <div style={{ fontSize: 11, color: cs.muted }}>{fmtDate(o.date)} · {o.service} · {o.units} unit · {team.join(", ")}</div>
                            <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                              {basis?.resolved && <span style={{ fontSize: 11, color: cs.accent }}>Nilai job: {fmtRp(inv.total)}{basis.shared ? ` · dari ${basis.invoiceId}` : ""}</span>}
                              {detected.detected.map(cid => (
                                <span key={cid} style={{ fontSize: 10, background: "#1e3a5f", color: "#93c5fd", borderRadius: 4, padding: "1px 6px" }}>✨ {BONUS_LABELS[cid] || cid}</span>
                              ))}
                              {cand.isOmsetBesar && <span style={{ fontSize: 10, background: "#14532d", color: "#86efac", borderRadius: 4, padding: "1px 6px" }}>💰 Omset {cand.omsetComparison}{fmtRp(cand.omsetThreshold)}</span>}
                              {isInstallMulti && <span style={{ fontSize: 10, background: "#422006", color: "#fcd34d", borderRadius: 4, padding: "1px 6px" }}>🔩 Install {o.units} unit</span>}
                            </div>
                            {basis?.shared && <div style={{ fontSize: 11, color: cs.muted, marginTop: 4 }}>Invoice bersama {fmtRp(basis.invoiceTotal)} · {basis.peerOrderIds.length} job. Hanya nilai/item milik pekerjaan ini yang dipakai.</div>}
                            {!basis?.resolved && <div style={{ fontSize: 11, color: cs.yellow, marginTop: 6 }}>⚠️ {basis?.reason || "Dasar bonus belum tersedia"}. Bonus berbasis invoice tidak diisi otomatis.</div>}
                            {basis?.warnings?.map(warning => <div key={warning} style={{ fontSize: 11, color: cs.yellow, marginTop: 4 }}>ℹ️ {warning}</div>)}
                            {cand.warnings.length > 0 && (
                              <div style={{ display: "grid", gap: 4, marginTop: 6 }}>
                                {cand.komplain.length > 0 && (
                                  <div style={{ fontSize: 11, color: "#fca5a5", background: "#3f1515", border: "1px solid " + cs.red + "66", borderRadius: 6, padding: "5px 8px" }}>
                                    ⚠️ <b>Komplain {cand.komplain[0].jarakHari} hari setelah job</b> ({fmtDate(cand.komplain[0].date)}
                                    {cand.komplain.length > 1 ? ` +${cand.komplain.length - 1} lagi` : ""}) — periksa dulu sebelum bayar.
                                    Pakai 🚫 Tidak Ada Bonus kalau memang tidak layak.
                                  </div>
                                )}
                                {cand.bersambung.length > 0 && (
                                  <div style={{ fontSize: 11, color: "#fcd34d", background: "#422006", border: "1px solid #a16207", borderRadius: 6, padding: "5px 8px" }}>
                                    ⚠️ Pelanggan sama ada job di {cand.bersambung.map(b => fmtDate(b.date)).join(", ")} — pastikan ini bukan satu pekerjaan bersambung (job lintas hari tidak dapat bonus).
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <button onClick={() => toggleBonusCard(o.id)} style={{ padding: "6px 14px", borderRadius: 7, background: isOpen ? cs.surface : (isComplain ? "#6b7280" : cs.accent), border: isOpen ? "1px solid " + cs.border : "none", color: isOpen ? cs.muted : "#fff", cursor: "pointer", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>
                              {isOpen ? "✕ Tutup" : "+ Input Bonus"}
                            </button>
                            <button onClick={() => setDismissForm(dismissForm?.orderId === o.id ? null : { orderId: o.id, reason: "" })} style={{ padding: "5px 14px", borderRadius: 7, background: "transparent", border: "1px solid " + cs.red + "88", color: cs.red, cursor: "pointer", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
                              🚫 Tidak Ada Bonus
                            </button>
                          </div>
                        </div>
                        {dismissForm?.orderId === o.id && (
                          <div style={{ marginTop: 10, background: "#3f1515", border: "1px solid " + cs.red, borderRadius: 8, padding: 12 }}>
                            <div style={{ fontSize: 12, color: "#fca5a5", fontWeight: 700, marginBottom: 4 }}>🚫 Tandai order ini TIDAK dapat bonus?</div>
                            <div style={{ fontSize: 11, color: cs.muted, marginBottom: 8 }}>Order hilang dari daftar review. Bisa dikembalikan lewat filter <strong>Void</strong>.</div>
                            <input value={dismissForm.reason} onChange={e => setDismissForm(f => ({ ...f, reason: e.target.value }))}
                              placeholder="Alasan (wajib) — mis. pasang 1 unit / complain"
                              style={{ width: "100%", padding: "7px 9px", borderRadius: 6, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12, boxSizing: "border-box", marginBottom: 8 }} />
                            <div className="workspace-tabs" style={{ display: "flex", gap: 8 }}>
                              <button disabled={!dismissForm.reason.trim()} onClick={() => handleDismissOrder(o)} style={{ padding: "6px 14px", borderRadius: 7, background: cs.red, border: "none", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 700, opacity: dismissForm.reason.trim() ? 1 : 0.5 }}>Ya, Tidak Ada Bonus</button>
                              <button onClick={() => setDismissForm(null)} style={{ padding: "6px 14px", borderRadius: 7, background: cs.surface, border: "1px solid " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 12 }}>Batal</button>
                            </div>
                          </div>
                        )}
                        {isOpen && (
                          <div style={{ marginTop: 10 }}>
                            <BonusInputForm
                              key={basis?.signature || `${o.id}:unresolved`}
                              orderRow={o} inv={inv} team={team} ordersData={ordersData}
                              onSave={handleSaveBonus} onCancel={() => closeBonusCard(o.id)} blockFreon={blockFreon}
                              billingBasis={basis} saving={savingBonusIds.has(o.id) || loadingBonus}
                              bonusCategories={bonusCategories} BONUS_LABELS={BONUS_LABELS} BONUS_DEFAULTS={BONUS_DEFAULTS}
                            />
                          </div>
                        )}
                      </div>
                    );
  };

  const renderSavedBonus = b => { const est = effBonusStatus(b); return (
              <div key={b.id} style={{ background: cs.card, borderRadius: 12, padding: 14, border: "1px solid " + (STATUS_COLORS[est] || cs.border), opacity: est === "VOID" ? 0.6 : 1 }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                      <span style={{ background: STATUS_COLORS[est], color: "#fff", borderRadius: 5, padding: "2px 8px", fontSize: 11, fontWeight: 700 }}>{STATUS_LABELS[est]}</span>
                      <span style={{ fontWeight: 700, fontSize: 14, color: cs.text }}>{b.bonus_type === "dismissed" ? "🚫 Tidak Dapat Bonus" : (b.bonus_type === "daily_team" ? "Bonus Omzet Harian Tim" : BONUS_LABELS[b.bonus_type] || b.bonus_type)}</span>
                    </div>
                    <div style={{ fontSize: 12, color: cs.muted }}>
                      [{b.order_id || "-"}] · {fmtDate(b.order_date)} · {(b.team_members || []).join(", ")}
                    </div>
                    {b.profit != null && (
                      <div style={{ fontSize: 12, color: cs.muted }}>
                        Omset: {fmtRp(b.gross_revenue)} · Material: {fmtRp(b.material_cost)}
                        {b.material_cost_source && (
                          <span style={{ color: b.material_cost_source === "manual" ? cs.muted : cs.accent }}>
                            {" "}({b.material_cost_source === "auto" ? "auto" : b.material_cost_source === "auto_edited" ? "auto, diubah" : "manual"})
                          </span>
                        )} · Profit: <strong style={{ color: cs.green }}>{fmtRp(b.profit)}</strong>
                      </div>
                    )}
                    {b.note && <div style={{ fontSize: 11, color: cs.muted, fontStyle: "italic", marginTop: 2 }}>{b.note}</div>}
                    {b.void_reason && <div style={{ fontSize: 11, color: cs.red, marginTop: 2 }}>Void: {b.void_reason}</div>}
                  </div>
                  {b.bonus_type !== "dismissed" && (
                    <div style={{ textAlign: "right", minWidth: 120 }}>
                      <div style={{ fontSize: 11, color: cs.muted }}>Total Tim</div>
                      <div style={{ fontWeight: 800, fontSize: 16, color: cs.accent }}>{fmtRp(b.total_amount)}</div>
                      <div style={{ fontSize: 11, color: cs.muted }}>÷{b.member_count || 1} = {fmtRp(b.amount_per_person)}/org</div>
                      {bolehEditBonus && b.bonus_type !== "daily_team" && est !== "VOID" && (
                        <button onClick={() => editBonusForm?.id === b.id ? setEditBonusForm(null) : openBonusEdit(b)}
                          style={{ marginTop: 7, padding: "5px 12px", borderRadius: 7, background: editBonusForm?.id === b.id ? cs.surface : cs.yellow + "18", border: "1px solid " + cs.yellow + "66", color: cs.yellow, cursor: "pointer", fontSize: 11, fontWeight: 700 }}>
                          {editBonusForm?.id === b.id ? "✕ Tutup Edit" : "✏️ Edit Bonus"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {editBonusForm?.id === b.id && (
                  <BonusEditForm
                    form={editBonusForm}
                    setForm={setEditBonusForm}
                    memberOptions={[...new Set([...(teknisiData || []).map(t => t.name), ...(b.team_members || [])])].filter(Boolean)}
                    bonusCategories={bonusCategories}
                    bonusLabels={BONUS_LABELS}
                    saving={editBonusSaving}
                    paid={b.status === "PAID"}
                    onSave={handleSaveBonusEdit}
                    onCancel={() => setEditBonusForm(null)}
                  />
                )}
                {/* Actions */}
                {(est === "PENDING" || est === "ELIGIBLE") && (
                  <div style={{ display: "flex", gap: 8, marginTop: 10, borderTop: "1px solid " + cs.border, paddingTop: 10, alignItems: "center" }}>
                    {est === "ELIGIBLE" && (
                      bolehBayar ? (
                        <button onClick={() => handleMarkBonusPaid(b)} style={{ padding: "6px 14px", borderRadius: 7, background: cs.green, border: "none", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                          ✓ Tandai Dibayar
                        </button>
                      ) : (
                        <span title="Cairkan komisi hanya Owner/Finance (anti-fraud)" style={lockChip}>🔒 Cair: Owner</span>
                      )
                    )}
                    {est === "PENDING" && <span style={{ fontSize: 11, color: cs.yellow, padding: "6px 0" }}>⏳ Warranty — siap cair {30 - daysSinceDate(b.order_date)} hari lagi</span>}
                    {bolehBayar ? (
                      <button onClick={() => setVoidForm({ id: b.id, reason: "" })} style={{ padding: "6px 14px", borderRadius: 7, background: "transparent", border: "1px solid " + cs.red, color: cs.red, cursor: "pointer", fontSize: 12 }}>
                        🚫 Void
                      </button>
                    ) : (
                      <span title="Void komisi hanya Owner/Finance (anti-fraud)" style={lockChip}>🔒 Void: Owner</span>
                    )}
                  </div>
                )}
                {est === "PAID" && (
                  <div style={{ display: "flex", gap: 8, marginTop: 6, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                    <div style={{ fontSize: 11, color: cs.muted }}>Dibayar oleh {b.paid_by} · {b.paid_at ? new Date(b.paid_at).toLocaleString("id-ID") : "-"}</div>
                    {bolehBayar && (
                      <button onClick={() => setVoidForm({ id: b.id, reason: "", wasPaid: true })} style={{ padding: "5px 12px", borderRadius: 7, background: "transparent", border: "1px solid " + cs.red, color: cs.red, cursor: "pointer", fontSize: 11 }}>
                        🚫 Void (klaim balik)
                      </button>
                    )}
                  </div>
                )}
                {est === "VOID" && b.bonus_type === "dismissed" && (
                  <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", justifyContent: "flex-end" }}>
                    <button onClick={() => handleRestoreDismissed(b)} style={{ padding: "5px 14px", borderRadius: 7, background: "transparent", border: "1px solid " + cs.accent, color: cs.accent, cursor: "pointer", fontSize: 11, fontWeight: 700 }}>
                      ↩️ Kembalikan ke Daftar Review
                    </button>
                  </div>
                )}
              </div>
  ); };

  const candidateKeys = new Set([...(dailyPreview?.groups || []), ...(dailyPreview?.reviewGroups || [])].map(group => group.key));
  const visibleDailyGroups = (dailyPreview?.allGroups || []).filter(group => candidateKeys.has(group.key) || group.jobs.some(job => ordersNoBonus.some(order => order.id === job.id) || bonuses.some(bonus => bonus.order_id === job.id)) || dailyTeamMaterialSummary(group, periodBillingBases, bonuses, bonusCategories).length > 0);
  const displayedJobIds = new Set(visibleDailyGroups.flatMap(group => group.jobs.map(job => job.id)));
  const ungroupedOrders = ordersNoBonus.filter(order => !displayedJobIds.has(order.id));
  const ungroupedBonuses = filteredBonuses.filter(bonus => !displayedJobIds.has(bonus.order_id));

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Sub-tab */}
      <GroupedTabs label="Bagian pengelolaan gaji" value={subTab} onChange={setSubTab} groups={[
        { label: "Pembayaran tim", items: [{ id: "payroll", label: "Payroll Mingguan" }, { id: "komisi", label: "Komisi Order" }] },
        { label: "Rekap", items: [{ id: "rekap", label: "Rekap & Cetak" }] },
        ...(isOwner ? [{ label: "Konfigurasi", items: [{ id: "setting", label: "Setting Bonus" }] }] : []),
      ]} />

      {/* ── PAYROLL ── */}
      {subTab === "payroll" && (() => {
        const aktif = teknisiData.filter(t => t.active && ["Teknisi","Helper"].includes(t.role));
        return (
          <div style={{ display: "grid", gap: 14 }}>
            {/* Period selector + actions */}
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={() => setPeriodStart(addWeeks(periodStart, -1))} style={{ padding: "6px 12px", borderRadius: 6, background: cs.surface, border: "1px solid " + cs.border, color: cs.text, cursor: "pointer", fontSize: 13 }}>← Minggu Lalu</button>
              <div style={{ fontWeight: 700, color: cs.text, fontSize: 14 }}>
                📅 {fmtDate(periodStart)} — {fmtDate(periodEnd)}
              </div>
              <button onClick={() => setPeriodStart(addWeeks(periodStart, 1))} style={{ padding: "6px 12px", borderRadius: 6, background: cs.surface, border: "1px solid " + cs.border, color: cs.text, cursor: "pointer", fontSize: 13 }}>Minggu Depan →</button>
              <button onClick={() => setPeriodStart(getMondayOf(TODAY))} style={{ padding: "6px 12px", borderRadius: 6, background: cs.surface, border: "1px solid " + cs.border, color: cs.accent, cursor: "pointer", fontSize: 13 }}>Minggu Ini</button>
              <button onClick={handleGenerate} style={{ padding: "6px 16px", borderRadius: 6, background: cs.accent, border: "none", color: "#fff", cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
                🔄 Generate / Refresh
              </button>
              <span style={{ flex: 1 }} />
              <button onClick={exportPayrollPdf} title="Cetak / simpan PDF rekap payroll periode ini"
                style={{ padding: "6px 12px", borderRadius: 6, background: cs.card, border: "1px solid " + cs.border, color: cs.text, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                🖨️ PDF
              </button>
              <button onClick={exportPayrollCsv} title="Unduh CSV rekap payroll periode ini (buka di Excel)"
                style={{ padding: "6px 12px", borderRadius: 6, background: cs.card, border: "1px solid " + cs.border, color: cs.text, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                ⬇️ CSV
              </button>
            </div>

            {/* Konfigurasi gaji harian */}
            <div style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 10, padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: cs.muted, marginBottom: 4 }}>⚙️ Konfigurasi Gaji Harian</div>
              <div style={{ fontSize: 11, color: cs.muted, marginBottom: 10 }}>{canConfigureRate ? "Ketik nominal → klik ✓ Simpan. Nominal tersimpan dikonfirmasi oleh database." : "Hanya Owner/Admin yang dapat mengubah gaji harian."}</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px,1fr))", gap: 10 }}>
                {aktif.map(t => {
                  const savedRate = localRates[t.id] ?? t.daily_rate ?? 0;
                  const isDirty   = editingRate[t.id] !== undefined;
                  const isEditing = isDirty;
                  return (
                    <div key={t.id} style={{ background: cs.card, borderRadius: 8, padding: "10px 12px", border: "1px solid " + (isEditing ? cs.accent : savedRate > 0 ? cs.green + "55" : cs.border) }}>
                      {/* Nama + role */}
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                        <span style={{ fontSize: 13 }}>{t.role === "Teknisi" ? "🔧" : "🤝"}</span>
                        <span style={{ fontWeight: 700, fontSize: 13, color: cs.text, flex: 1 }}>{t.name}</span>
                        <span style={{ fontSize: 10, color: cs.muted, background: cs.surface, borderRadius: 4, padding: "1px 5px" }}>{t.role}</span>
                      </div>
                      {/* Input + actions */}
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 11, color: cs.muted }}>Rp</span>
                        <input
                          type="number"
                          aria-label={`Gaji harian ${t.name}`}
                          min="0"
                          step="1"
                          disabled={!canConfigureRate || !!savingRateId}
                          value={isDirty ? editingRate[t.id] : savedRate}
                          onChange={e => { setEditingRate(prev => ({ ...prev, [t.id]: e.target.value })); setRateErrors(prev => ({ ...prev, [t.id]: "" })); }}
                          placeholder="0"
                          style={{ flex: 1, padding: "5px 8px", borderRadius: 6, border: "1px solid " + (isEditing ? cs.accent : cs.border), background: cs.surface, color: cs.text, fontSize: 13, textAlign: "right" }}
                        />
                        {canConfigureRate && isDirty ? (
                          <>
                            <button onClick={() => handleSaveRate(t)} disabled={!!savingRateId} title="Simpan" style={{ padding: "4px 10px", borderRadius: 5, background: cs.accent, border: "none", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>{savingRateId === t.id ? "Menyimpan…" : "✓ Simpan"}</button>
                            <button onClick={() => setEditingRate(prev => { const p={...prev}; delete p[t.id]; return p; })} title="Batal" style={{ padding: "4px 8px", borderRadius: 5, background: cs.surface, border: "1px solid " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 11 }}>✕</button>
                          </>
                        ) : canConfigureRate && savedRate > 0 ? (
                          <button onClick={() => handleSaveRate(t, 0)} disabled={!!savingRateId} title="Reset ke 0" style={{ padding: "4px 8px", borderRadius: 5, background: "transparent", border: "1px solid " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 10 }}>🗑</button>
                        ) : null}
                      </div>
                      {/* Saved indicator */}
                      {savedRate > 0 && !isDirty && (
                        <div style={{ fontSize: 10, color: cs.green, marginTop: 4 }}>✅ Tersimpan: Rp {Number(savedRate).toLocaleString("id-ID")}/hari</div>
                      )}
                      {rateErrors[t.id] && <div role="alert" style={{ fontSize: 11, color: cs.red, marginTop: 6 }}>{rateErrors[t.id]}</div>}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* ── Kehadiran minggu ini (ijin/sakit/alpa via apps) ── */}
            {(() => {
              const HARI = ["Min","Sen","Sel","Rab","Kam","Jum","Sab"];
              const statusCfg = {
                IJIN:  { label: "Ijin",  bg: "#b45309", color: "#fef3c7" },
                SAKIT: { label: "Sakit", bg: "#1d4ed8", color: "#dbeafe" },
                ALPA:  { label: "Alpa",  bg: "#991b1b", color: "#fee2e2" },
              };
              // Group by nama
              const byName = {};
              for (const a of weekAbsences) {
                if (!byName[a.teknisi]) byName[a.teknisi] = [];
                byName[a.teknisi].push(a);
              }
              const names = Object.keys(byName).sort();
              return (
                <div style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 10, padding: 14 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: cs.muted, marginBottom: 4 }}>
                    📋 Kehadiran Minggu Ini
                    <span style={{ fontWeight: 400, fontSize: 11, marginLeft: 8 }}>— Ijin / Sakit / Alpa yang diinput via Apps</span>
                  </div>
                  {names.length === 0 ? (
                    <div style={{ fontSize: 12, color: cs.muted, fontStyle: "italic" }}>Tidak ada ketidakhadiran yang tercatat minggu ini ✅</div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                      {names.map(nama => {
                        const entries = byName[nama];
                        const payRow = payrollRows.find(r => r.user_name === nama);
                        return (
                          <div key={nama} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "7px 10px", background: cs.card, borderRadius: 7, border: "1px solid " + cs.border }}>
                            <div style={{ fontWeight: 700, fontSize: 12, color: cs.text, minWidth: 90 }}>
                              {nama}
                              {payRow && <span style={{ fontWeight: 400, fontSize: 10, color: cs.muted, marginLeft: 5 }}>({payRow.days_worked} hari)</span>}
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 5, flex: 1 }}>
                              {entries.map((e, i) => {
                                const d = new Date(e.date + "T00:00:00");
                                const cfg = statusCfg[e.status] || { label: e.status, bg: "#444", color: "#fff" };
                                return (
                                  <span key={i} title={e.reason || ""} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, padding: "2px 7px", borderRadius: 12, background: cfg.bg + "33", border: "1px solid " + cfg.bg + "88", color: cs.text }}>
                                    <span style={{ color: cfg.color, fontWeight: 700, fontSize: 10 }}>{cfg.label}</span>
                                    <span>{HARI[d.getDay()]} {d.getDate()}</span>
                                    {e.reason && <span style={{ color: cs.muted, fontSize: 10 }}>— {e.reason}</span>}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* ── Ringkasan total payroll minggu ini ── */}
            {payrollRows.length > 0 && (() => {
              const totalGross   = payrollRows.reduce((s, r) => s + computeGross(r), 0);
              const totalPokok   = payrollRows.reduce((s, r) => s + Number(r.days_worked || 0) * Number(r.daily_rate || 0), 0);
              const totalFullWk  = payrollRows.reduce((s, r) => s + (r.full_week_bonus ? fullWeekBonusAmt(r.role) : 0), 0);
              const totalPotongan= payrollRows.reduce((s, r) => s + Number(r.late_days || 0) * 10000 + Number(r.kasbon_deduct || 0), 0);
              const totalManual  = payrollRows.reduce((s, r) => s + Number(r.manual_bonus || 0), 0);
              const totalSisaKasbon = payrollRows.reduce((s, r) => s + kasbonSisa(r), 0);
              const sudahBayar   = payrollRows.filter(r => r.is_paid);
              const belumBayar   = payrollRows.filter(r => !r.is_paid);
              const totalSudah   = sudahBayar.reduce((s, r) => s + computeGross(r), 0);
              const totalBelum   = belumBayar.reduce((s, r) => s + computeGross(r), 0);
              const teknisiRows  = payrollRows.filter(r => r.role === "Teknisi");
              const helperRows   = payrollRows.filter(r => r.role === "Helper");
              return (
                <div style={{ background: cs.surface, border: "1px solid " + cs.accent + "55", borderRadius: 12, padding: 16 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: cs.accent, marginBottom: 12 }}>
                    📊 Ringkasan Payroll — {fmtDate(periodStart)} s/d {fmtDate(periodEnd)}
                  </div>
                  {/* Total besar */}
                  <div style={{ display: "flex", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
                    <div style={{ flex: 1, minWidth: 140, background: cs.card, borderRadius: 10, padding: "12px 16px", textAlign: "center" }}>
                      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>TOTAL GAJI KESELURUHAN</div>
                      <div style={{ fontWeight: 900, fontSize: 22, color: cs.accent }}>{fmtRp(totalGross)}</div>
                      <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>{payrollRows.length} orang</div>
                    </div>
                    <div style={{ flex: 1, minWidth: 120, background: cs.card, borderRadius: 10, padding: "12px 16px", textAlign: "center" }}>
                      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>✅ SUDAH DIBAYAR</div>
                      <div style={{ fontWeight: 800, fontSize: 18, color: cs.green }}>{fmtRp(totalSudah)}</div>
                      <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>{sudahBayar.length} orang</div>
                    </div>
                    <div style={{ flex: 1, minWidth: 120, background: cs.card, borderRadius: 10, padding: "12px 16px", textAlign: "center" }}>
                      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>⏳ BELUM DIBAYAR</div>
                      <div style={{ fontWeight: 800, fontSize: 18, color: cs.yellow }}>{fmtRp(totalBelum)}</div>
                      <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>{belumBayar.length} orang</div>
                    </div>
                  </div>
                  {/* Breakdown komponen */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(160px,1fr))", gap: 8, marginBottom: 12 }}>
                    {[
                      { label: "Gaji Pokok", val: totalPokok, color: cs.text },
                      { label: "Bonus Full Week", val: totalFullWk, color: cs.green },
                      { label: "Bonus Manual", val: totalManual, color: cs.accent },
                      { label: "Potongan (telat+kasbon)", val: -totalPotongan, color: cs.red },
                      { label: "Sisa Kasbon → mgg depan", val: totalSisaKasbon, color: cs.yellow },
                    ].map(item => (
                      <div key={item.label} style={{ background: cs.card, borderRadius: 8, padding: "8px 12px" }}>
                        <div style={{ fontSize: 10, color: cs.muted }}>{item.label}</div>
                        <div style={{ fontWeight: 700, fontSize: 13, color: item.color }}>
                          {item.val < 0 ? "-" : ""}{fmtRp(Math.abs(item.val))}
                        </div>
                      </div>
                    ))}
                  </div>
                  {/* Per role */}
                  <div className="workspace-tabs" style={{ display: "flex", gap: 8 }}>
                    <div style={{ flex: 1, background: cs.card, borderRadius: 8, padding: "8px 12px" }}>
                      <div style={{ fontSize: 10, color: cs.muted, marginBottom: 2 }}>🔧 Teknisi ({teknisiRows.length})</div>
                      <div style={{ fontWeight: 700, fontSize: 13, color: cs.text }}>{fmtRp(teknisiRows.reduce((s,r)=>s+computeGross(r),0))}</div>
                    </div>
                    <div style={{ flex: 1, background: cs.card, borderRadius: 8, padding: "8px 12px" }}>
                      <div style={{ fontSize: 10, color: cs.muted, marginBottom: 2 }}>🤝 Helper ({helperRows.length})</div>
                      <div style={{ fontWeight: 700, fontSize: 13, color: cs.text }}>{fmtRp(helperRows.reduce((s,r)=>s+computeGross(r),0))}</div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Slip cards */}
            {/* Banner: ada row yang kasbon-nya stale (expenses berubah setelah generate) */}
            {!loadingPayroll && payrollRows.some(kasbonIsStale) && (
              <div style={{ background: cs.yellow + "12", border: "1px solid " + cs.yellow + "44", borderRadius: 10, padding: "10px 14px", marginBottom: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ fontSize: 16 }}>⚠️</span>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ fontWeight: 700, fontSize: 12, color: cs.yellow }}>
                    {payrollRows.filter(kasbonIsStale).length} slip punya kasbon kedaluwarsa
                  </div>
                  <div style={{ fontSize: 11, color: cs.muted }}>Data kasbon di menu Biaya berubah setelah slip di-generate. Sinkronkan agar total benar.</div>
                </div>
                <button
                  onClick={async () => { for (const r of payrollRows.filter(kasbonIsStale)) { await syncKasbonRow(r); } }}
                  style={{ padding: "6px 14px", borderRadius: 7, background: cs.yellow + "22", border: "1px solid " + cs.yellow + "66", color: cs.yellow, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                  🔄 Sinkronkan Semua
                </button>
              </div>
            )}
            {loadingPayroll ? (
              <div style={{ color: cs.muted, fontSize: 13, padding: 20, textAlign: "center" }}>Memuat data...</div>
            ) : payrollRows.length === 0 ? (
              <div style={{ background: cs.surface, borderRadius: 10, padding: 24, textAlign: "center" }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>📋</div>
                <div style={{ color: cs.muted, fontSize: 14 }}>Belum ada slip minggu ini.</div>
                <div style={{ color: cs.muted, fontSize: 12, marginTop: 4 }}>Klik "Generate / Refresh" untuk membuat otomatis dari data order.</div>
              </div>
            ) : payrollRows.map(row => {
              const gross = computeGross(row);
              const fullBonus = fullWeekBonusAmt(row.role);
              const locked = row.is_paid;          // slip dibayar → terkunci
              const owed   = kasbonOwed(row);
              const sisaKasbon = kasbonSisa(row);
              return (
                <div key={row.id} style={{ background: cs.card, border: "1px solid " + (row.is_paid ? cs.green : cs.border), borderRadius: 12, padding: 16, position: "relative", opacity: locked ? 0.92 : 1 }}>
                  {row.is_paid && <span style={{ position: "absolute", top: 12, right: 12, background: cs.green, color: "#fff", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 700 }}>✅ DIBAYAR</span>}

                  {/* Header */}
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                    <span style={{ fontSize: 20 }}>{row.role === "Helper" ? "🤝" : "🔧"}</span>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>{row.user_name}</div>
                      <div style={{ fontSize: 11, color: cs.muted }}>{row.role} · {fmtRp(row.daily_rate)}/hari</div>
                    </div>
                  </div>

                  {/* Rekening tujuan transfer — biar Finance proses pembayaran langsung dari panel ini */}
                  {(() => {
                    const bank = bankMap[row.user_id] || {};
                    const isDana = (bank.bank_name || "").toUpperCase() === "DANA";
                    const bankCol = isDana ? "#118eea" : "#2563eb";
                    if (!bank.bank_account_no) {
                      return (
                        <div style={{ background: cs.surface, borderRadius: 8, padding: "8px 10px", marginBottom: 14, fontSize: 11, color: cs.muted }}>
                          💳 Rekening belum diisi — lengkapi di profil {row.user_name} (Tim Teknisi → Edit).
                        </div>
                      );
                    }
                    return (
                      <div style={{ background: cs.surface, borderRadius: 8, padding: "8px 10px", marginBottom: 14, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 11, color: cs.muted }}>💳 Transfer ke</span>
                        <span style={{ fontSize: 11, fontWeight: 700, color: bankCol, background: bankCol + "22", padding: "2px 8px", borderRadius: 5 }}>{bank.bank_name || "-"}</span>
                        <span style={{ fontSize: 14, fontWeight: 800, color: cs.text, fontVariantNumeric: "tabular-nums", letterSpacing: "0.03em" }}>{bank.bank_account_no}</span>
                        {bank.bank_holder && <span style={{ fontSize: 11, color: cs.muted }}>a.n. {bank.bank_holder}</span>}
                        <button onClick={() => { navigator.clipboard?.writeText(bank.bank_account_no); showNotif?.("📋 No. rekening " + row.user_name + " disalin"); }}
                          title="Salin no. rekening"
                          style={{ marginLeft: "auto", padding: "4px 9px", borderRadius: 6, background: cs.card, border: "1px solid " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 11, fontWeight: 700 }}>📋 Salin</button>
                      </div>
                    );
                  })()}

                  {/* Grid detail */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
                    {/* Hari masuk */}
                    <div style={{ background: cs.surface, borderRadius: 8, padding: 10 }}>
                      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>Hari Masuk {row.days_override ? "✏️" : "(auto)"}</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input type="number" min={0} max={6} value={row.days_worked} disabled={locked}
                          onChange={e => {
                            const v = Math.max(0, Math.min(6, Number(e.target.value)));
                            setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, days_worked: v, days_override: true } : r));
                          }}
                          onBlur={e => saveField(row.id, { days_worked: Math.max(0, Math.min(6, Number(e.target.value))), days_override: true })}
                          style={{ width: 50, padding: "4px 6px", borderRadius: 6, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 14, fontWeight: 700, textAlign: "center" }}
                        />
                        <span style={{ fontSize: 12, color: cs.muted }}>hari = {fmtRp(row.days_worked * row.daily_rate)}</span>
                      </div>
                    </div>

                    {/* Telat */}
                    <div style={{ background: cs.surface, borderRadius: 8, padding: 10 }}>
                      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>Telat Masuk (×-Rp 10.000)</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {[0,1,2,3,4,5].map(n => (
                          <button key={n} disabled={locked} onClick={() => handleUpdateField(row, "late_days", n)}
                            style={{ padding: "3px 8px", borderRadius: 5, fontSize: 12, fontWeight: 600, cursor: locked ? "not-allowed" : "pointer", border: "1px solid",
                              background: row.late_days === n ? cs.red : cs.card,
                              borderColor: row.late_days === n ? cs.red : cs.border,
                              color: row.late_days === n ? "#fff" : cs.muted }}>
                            {n}
                          </button>
                        ))}
                      </div>
                      {row.late_days > 0 && <div style={{ fontSize: 11, color: cs.red, marginTop: 4 }}>-{fmtRp(row.late_days * 10000)}</div>}
                    </div>

                    {/* Full week bonus */}
                    <div style={{ background: cs.surface, borderRadius: 8, padding: 10 }}>
                      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>Bonus Full Week (Senin–Sabtu)</div>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: locked ? "not-allowed" : "pointer" }}>
                        <input type="checkbox" checked={row.full_week_bonus} disabled={locked}
                          onChange={e => handleUpdateField(row, "full_week_bonus", e.target.checked)}
                          style={{ width: 16, height: 16 }}
                        />
                        <span style={{ fontWeight: 700, fontSize: 13, color: row.full_week_bonus ? cs.green : cs.muted }}>
                          {row.full_week_bonus ? "✅ +" + fmtRp(fullBonus) : "Belum dapat"}
                        </span>
                      </label>
                    </div>

                    {/* Kasbon — bisa dipotong sebagian, sisa carryover */}
                    <div style={{ background: cs.surface, borderRadius: 8, padding: 10 }}>
                      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>
                        Kasbon Terutang: <strong style={{ color: owed > 0 ? cs.red : cs.muted }}>{fmtRp(owed)}</strong>
                        {Number(row.kasbon_carryover) > 0 && <span style={{ color: cs.yellow }}> (incl. sisa lalu {fmtRp(row.kasbon_carryover)})</span>}
                      </div>
                      {/* Staleness: snapshot kasbon_total beda dgn data expenses live → tawarkan sync */}
                      {kasbonIsStale(row) && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", background: cs.yellow + "14", border: "1px solid " + cs.yellow + "44", borderRadius: 7, padding: "5px 8px", marginBottom: 6 }}>
                          <span style={{ fontSize: 11, color: cs.yellow, flex: 1, minWidth: 140 }}>
                            ⚠️ Kasbon di Biaya berubah: live <strong>{fmtRp(liveKasbon(row))}</strong> vs tersimpan <strong>{fmtRp(row.kasbon_total)}</strong>
                          </span>
                          {!locked && (
                            <button onClick={() => syncKasbonRow(row)}
                              style={{ padding: "3px 10px", borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: "pointer", border: "1px solid " + cs.yellow + "66", background: cs.yellow + "22", color: cs.yellow }}>
                              🔄 Sinkronkan
                            </button>
                          )}
                        </div>
                      )}
                      {owed > 0 ? (
                        <>
                          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                            <span style={{ fontSize: 11, color: cs.muted }}>Potong:</span>
                            <input type="number" min={0} max={owed} value={row.kasbon_deduct} disabled={locked}
                              onChange={e => {
                                const v = Math.max(0, Math.min(owed, Number(e.target.value)));
                                setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, kasbon_deduct: v } : r));
                              }}
                              onBlur={e => saveField(row.id, { kasbon_deduct: Math.max(0, Math.min(owed, Number(e.target.value))) })}
                              style={{ width: 90, padding: "4px 6px", borderRadius: 6, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 13, fontWeight: 700, textAlign: "right" }}
                            />
                            {!locked && (
                              <>
                                <button onClick={() => { const v = Math.round(owed / 2); setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, kasbon_deduct: v } : r)); saveField(row.id, { kasbon_deduct: v }); }}
                                  style={{ padding: "3px 8px", borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: "pointer", border: "1px solid " + cs.border, background: cs.card, color: cs.muted }}>50%</button>
                                <button onClick={() => { setPayrollRows(prev => prev.map(r => r.id === row.id ? { ...r, kasbon_deduct: owed } : r)); saveField(row.id, { kasbon_deduct: owed }); }}
                                  style={{ padding: "3px 8px", borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: "pointer", border: "1px solid " + cs.border, background: cs.card, color: cs.muted }}>Penuh</button>
                              </>
                            )}
                          </div>
                          {sisaKasbon > 0 && (
                            <div style={{ fontSize: 11, color: cs.yellow, marginTop: 4 }}>
                              ↪ Sisa {fmtRp(sisaKasbon)} dikreditkan ke minggu depan
                            </div>
                          )}
                        </>
                      ) : (
                        <div style={{ fontWeight: 700, fontSize: 13, color: cs.muted }}>Rp 0</div>
                      )}
                    </div>
                  </div>

                  {/* Bonus manual — multi entry */}
                  <div style={{ background: cs.surface, borderRadius: 8, padding: 10, marginBottom: 14 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                      <div style={{ fontSize: 11, color: cs.muted }}>Bonus Manual (Lembur / Lainnya)</div>
                      {!locked && <button onClick={() => {
                        const entries = [...(localBonus[row.id] || []), { label: "", amount: "" }];
                        setLocalBonus(prev => ({ ...prev, [row.id]: entries }));
                      }} style={{ padding: "2px 10px", borderRadius: 5, background: cs.accent, border: "none", color: "#fff", cursor: "pointer", fontSize: 11, fontWeight: 700 }}>+ Tambah</button>}
                    </div>
                    {(localBonus[row.id] || []).length === 0 && (
                      <div style={{ fontSize: 11, color: cs.muted, fontStyle: "italic" }}>Belum ada — klik + Tambah</div>
                    )}
                    {(localBonus[row.id] || []).map((entry, idx) => (
                      <div key={idx} style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center" }}>
                        <input type="number" placeholder="Nominal" value={entry.amount} disabled={locked}
                          onChange={e => {
                            const entries = (localBonus[row.id] || []).map((en, i) => i === idx ? { ...en, amount: e.target.value } : en);
                            setLocalBonus(prev => ({ ...prev, [row.id]: entries }));
                          }}
                          onBlur={() => saveManualBonus(row.id, localBonus[row.id] || [])}
                          style={{ width: 110, padding: "5px 8px", borderRadius: 6, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12 }}
                        />
                        <input type="text" placeholder="Keterangan (mis: lembur)"
                          value={entry.label} disabled={locked}
                          onChange={e => {
                            const entries = (localBonus[row.id] || []).map((en, i) => i === idx ? { ...en, label: e.target.value } : en);
                            setLocalBonus(prev => ({ ...prev, [row.id]: entries }));
                          }}
                          onBlur={() => saveManualBonus(row.id, localBonus[row.id] || [])}
                          style={{ flex: 1, padding: "5px 8px", borderRadius: 6, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12 }}
                        />
                        {!locked && <button onClick={() => {
                          const entries = (localBonus[row.id] || []).filter((_, i) => i !== idx);
                          setLocalBonus(prev => ({ ...prev, [row.id]: entries }));
                          saveManualBonus(row.id, entries);
                        }} title="Hapus" style={{ padding: "4px 8px", borderRadius: 5, background: "transparent", border: "1px solid " + cs.border, color: cs.red, cursor: "pointer", fontSize: 12 }}>✕</button>}
                      </div>
                    ))}
                    {(localBonus[row.id] || []).some(e => Number(e.amount) > 0) && (
                      <div style={{ fontSize: 11, color: cs.accent, marginTop: 4, fontWeight: 700 }}>
                        Total: {fmtRp((localBonus[row.id] || []).reduce((s, e) => s + Number(e.amount || 0), 0))}
                        <span style={{ color: cs.muted, fontWeight: 400, marginLeft: 8 }}>(tersimpan saat keluar dari kolom)</span>
                      </div>
                    )}
                  </div>

                  {/* Total + Actions */}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, paddingTop: 12, borderTop: "1px solid " + cs.border }}>
                    <div>
                      <div style={{ fontSize: 11, color: cs.muted }}>TOTAL GAJI</div>
                      <div style={{ fontWeight: 800, fontSize: 20, color: cs.accent }}>{fmtRp(gross)}</div>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button onClick={() => setSlipPreview(prev => prev === row.user_id ? null : row.user_id)}
                        style={{ padding: "7px 14px", borderRadius: 8, background: slipPreview === row.user_id ? cs.accent : cs.surface, border: "1px solid " + (slipPreview === row.user_id ? cs.accent : cs.border), color: slipPreview === row.user_id ? "#fff" : cs.text, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>
                        {slipPreview === row.user_id ? "▲ Tutup Preview" : "👁 Preview Slip"}
                      </button>
                      {!row.is_paid ? (
                        bolehBayar ? (
                          <button onClick={() => handlePaid(row)} style={{ padding: "7px 14px", borderRadius: 8, background: cs.green, border: "none", color: "#fff", cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                            ✓ Tandai Dibayar
                          </button>
                        ) : (
                          <span title="Tandai gaji dibayar hanya Owner/Finance (anti-fraud)" style={lockChip}>🔒 Bayar: Owner</span>
                        )
                      ) : isOwner && (
                        <button onClick={() => handleUnlock(row)} style={{ padding: "7px 14px", borderRadius: 8, background: cs.surface, border: "1px solid " + cs.yellow, color: cs.yellow, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                          🔓 Buka Kunci
                        </button>
                      )}
                      <button onClick={() => handleSendWA(row)} style={{ padding: "7px 14px", borderRadius: 8, background: "#25d366", border: "none", color: "#fff", cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                        📤 Kirim WA
                      </button>
                    </div>
                  </div>
                  {row.is_paid && <div style={{ fontSize: 11, color: cs.muted, marginTop: 6 }}>Dibayar oleh {row.paid_by} · {row.paid_at ? new Date(row.paid_at).toLocaleString("id-ID") : "-"}</div>}

                  {/* ── Inline slip preview ── */}
                  {slipPreview === row.user_id && (() => {
                    const bonusMinggu = bonuses.filter(b =>
                      b.status === "PAID" && (b.team_members || []).includes(row.user_name) &&
                      b.order_date >= bonusStart && b.order_date <= bonusEnd
                    );
                    const msg = buildSlipMsg(row, bonusMinggu);
                    return (
                      <div style={{ marginTop: 14, borderTop: "1px solid " + cs.border, paddingTop: 14 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted, marginBottom: 8 }}>
                          📱 Preview WA Slip — {row.user_name}
                        </div>
                        {renderWABubble(msg, row)}
                        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                          <button onClick={() => handleSendWA(row)}
                            style={{ flex: 1, padding: "9px 0", borderRadius: 8, background: "#25d366", border: "none", color: "#fff", cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
                            📤 Kirim Slip via WA
                          </button>
                          <button onClick={() => { navigator.clipboard?.writeText(msg); showNotif?.("📋 Teks slip disalin"); }}
                            style={{ padding: "9px 14px", borderRadius: 8, background: cs.surface, border: "1px solid " + cs.border, color: cs.text, cursor: "pointer", fontSize: 12 }}>
                            📋 Copy Teks
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        );
      })()}

      {(subTab === "komisi" || subTab === "rekap") && bonusLoadError && (
        <div role="alert" style={{ padding: 12, background: "#3f1515", color: "#fca5a5", borderRadius: 8, marginBottom: 12 }}>
          ❌ Data bonus belum dapat dimuat: {bonusLoadError}. Perhitungan/pembayaran tidak dijalankan dari data yang tidak lengkap.
          <button onClick={loadBonuses} style={{ marginLeft: 10, padding: "6px 12px", cursor: "pointer" }}>Coba muat ulang</button>
        </div>
      )}
      {/* ── KOMISI ORDER ── */}
      {subTab === "komisi" && (() => {
        return (
          <div style={{ display: "grid", gap: 14 }}>
            {/* Info */}
            <div style={{ background: "#1e3a5f", borderRadius: 10, padding: 12, fontSize: 12, color: "#93c5fd" }}>
              ℹ️ Komisi dibayar <strong>terpisah</strong> dari payroll, setelah 30–45 hari warranty. Status otomatis berubah ke <strong>Siap Cair</strong> setelah 30 hari. Bisa di-<strong>Void</strong> jika customer complain kasus yang sama.
            </div>

            {/* Period selector */}
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={() => setBonusMonth(addMonths(bonusMonth, -1))} style={{ padding: "6px 12px", borderRadius: 6, background: cs.surface, border: "1px solid " + cs.border, color: cs.text, cursor: "pointer", fontSize: 13 }}>← Bulan Lalu</button>
              <div style={{ fontWeight: 700, color: cs.text, fontSize: 14 }}>📅 {fmtMonth(bonusMonth)}</div>
              <button onClick={() => setBonusMonth(addMonths(bonusMonth, 1))} style={{ padding: "6px 12px", borderRadius: 6, background: cs.surface, border: "1px solid " + cs.border, color: cs.text, cursor: "pointer", fontSize: 13 }}>Bulan Depan →</button>
              <button onClick={() => setBonusMonth(todayYearMonth())} style={{ padding: "6px 12px", borderRadius: 6, background: cs.surface, border: "1px solid " + cs.border, color: cs.accent, cursor: "pointer", fontSize: 13 }}>Bulan Ini</button>
              <button onClick={loadBonuses} disabled={loadingBonus} style={{ padding: "6px 12px", borderRadius: 6, background: cs.surface, border: "1px solid " + cs.border, color: cs.accent, cursor: "pointer", fontSize: 13 }}>🔄 Refresh</button>
            </div>

            {bonusMonth >= "2026-11" && <section style={{ background: cs.surface, borderRadius: 10, padding: 14, border: "1px solid " + cs.border }}>
              <div style={{ fontWeight: 800, fontSize: 14, color: cs.accent }}>Bonus omzet bersih harian tim — pratinjau</div>
              {dailyRulesError && <div role="alert" style={{color:cs.red}}>Tarif bonus tidak dapat dibaca: {dailyRulesError}. Perhitungan dihentikan.</div>}
              {!dailyRules && !dailyRulesError && <div>Memuat tarif bonus…</div>}
              <p style={{ fontSize: 11, color: cs.muted }}>Satu kartu per tanggal dan susunan tim. HPP yang tersedia adalah usulan untuk ditinjau. Bonus hanya tercatat setelah disimpan dan dikonfirmasi di rekap; pencatatan tidak melakukan pembayaran.</p>
              {!dailySaveReady && <div style={{color:cs.yellow,fontSize:11}}>Penyimpanan bonus grup belum tersedia; kartu masih berupa simulasi.</div>}
              {dailyHistorical.loading && <div style={{fontSize:11,color:cs.muted}}>Menghitung HPP material…</div>}
              {dailyHistorical.error && <div role="alert" style={{fontSize:11,color:cs.yellow}}>Sumber HPP tidak dapat dimuat: {dailyHistorical.error}. Tidak dianggap nol.</div>}
              {loadingBonus && <div>Memuat dasar perhitungan…</div>}
              {!loadingBonus && !bonusLoadError && dailyPreview && <>
                {dailyPreview.issues.map(issue => <div key={issue.orderId} style={{color:cs.yellow,fontSize:11}}>{issue.orderId}: {issue.reason}</div>)}
                <div style={{fontWeight:700,marginBottom:8}}>Grup dengan kandidat atau bonus: {visibleDailyGroups.length}</div>
                {visibleDailyGroups.length === 0 && <div style={{color:cs.muted,fontSize:12}}>Tidak ada kandidat bonus dalam periode ini.</div>}
                {visibleDailyGroups.map(renderDailyGroup)}
              </>}
            </section>}

            {/* Filter status */}
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {["ALL","PENDING","ELIGIBLE","PAID","VOID"].map(s => (
                <button key={s} onClick={() => setBonusFilter(s)} style={{
                  padding: "5px 12px", borderRadius: 16, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1px solid",
                  background: bonusFilter === s ? (STATUS_COLORS[s] || cs.accent) : cs.surface,
                  borderColor: bonusFilter === s ? (STATUS_COLORS[s] || cs.accent) : cs.border,
                  color: bonusFilter === s ? "#fff" : cs.muted,
                }}>
                  {s === "ALL" ? "Semua" : STATUS_LABELS[s]} {s !== "ALL" && `(${bonuses.filter(b => effBonusStatus(b) === s).length})`}
                </button>
              ))}
            </div>

            {/* Orders belum di-review */}
            {ungroupedOrders.length > 0 && (
              <div style={{ background: cs.surface, borderRadius: 10, padding: 14, border: "1px solid " + cs.yellow }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: cs.yellow, marginBottom: 10 }}>⚠️ {ungroupedOrders.length} Order Bulan {fmtMonth(bonusMonth)} Belum Di-review Bonus</div>
                <div style={{ display: "grid", gap: 8 }}>
                  {ungroupedOrders.map(order => renderOrderBonusReview(order, dailySaveReady && order.date >= '2026-11-01'))}
                </div>
              </div>
            )}

            {/* Void form modal */}
            {voidForm && (
              <div style={{ background: "#3f1515", border: "1px solid " + cs.red, borderRadius: 10, padding: 16 }}>
                <div style={{ fontWeight: 700, color: cs.red, marginBottom: 10 }}>🚫 Void Bonus</div>
                {voidForm.wasPaid && (
                  <div style={{ fontSize: 11, color: "#fca5a5", marginBottom: 10, lineHeight: 1.5 }}>
                    ⚠️ Komisi ini <strong>sudah DIBAYAR</strong>. Void hanya membatalkan catatan komisi — <strong>tidak</strong> menarik uang otomatis. Lakukan klaim balik / potong manual di gaji jika perlu.
                  </div>
                )}
                <input value={voidForm.reason} onChange={e => setVoidForm(f => ({ ...f, reason: e.target.value }))}
                  placeholder="Alasan void (wajib) — contoh: Customer complain freon bocor lagi"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1px solid " + cs.red, background: cs.card, color: cs.text, fontSize: 13, boxSizing: "border-box" }}
                />
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button onClick={handleVoid} style={{ padding: "7px 16px", borderRadius: 7, background: cs.red, border: "none", color: "#fff", cursor: "pointer", fontWeight: 700, fontSize: 12 }}>Void</button>
                  <button onClick={() => setVoidForm(null)} style={{ padding: "7px 16px", borderRadius: 7, background: cs.surface, border: "1px solid " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 12 }}>Batal</button>
                </div>
              </div>
            )}

            {/* Daftar bonus */}
            {loadingBonus ? (
              <div style={{ color: cs.muted, fontSize: 13, padding: 20, textAlign: "center" }}>Memuat data...</div>
            ) : ungroupedBonuses.length === 0 && filteredBonuses.length > 0 ? null : ungroupedBonuses.length === 0 ? (
              <div style={{ background: cs.surface, borderRadius: 10, padding: 24, textAlign: "center" }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>🎯</div>
                <div style={{ color: cs.muted, fontSize: 14 }}>Belum ada komisi di filter ini.</div>
              </div>
            ) : ungroupedBonuses.map(renderSavedBonus)}
          </div>
        );
      })()}

      {/* ── REKAP & CETAK BONUS ── */}
      {subTab === "rekap" && (
        <BonusRekapPanel
          rekap={bonusRekap}
          bonusMonth={bonusMonth}
          setBonusMonth={setBonusMonth}
          addMonths={addMonths}
          todayYearMonth={todayYearMonth}
          loading={loadingBonus}
          onReload={loadBonuses}
          showNotif={showNotif}
          addAgentLog={addAgentLog}
          currentUser={currentUser}
          canBulkPay={bolehBayar && !bonusLoadError}
          bulkPaying={payingBonusBulk}
          onMarkAllPaid={handleMarkAllReadyBonusesPaid}
        />
      )}

      {/* ── SETTING BONUS (Owner only) ── */}
      {subTab === "setting" && isOwner && (
        <><BonusSettingPanel
          bonusCategories={bonusCategories}
          setBonusCategories={setBonusCategories}
          supabase={supabase}
          showNotif={showNotif}
          showConfirm={showConfirm}
        />
        {dailyRulesError && <div role="alert" style={{color:cs.red}}>Tarif harian tidak dapat dibaca: {dailyRulesError}</div>}
        {dailyRules && <DailyTeamBonusSettings snapshot={dailyRules} today={TODAY} onSave={async rule => { const next = await saveFutureDailyRule(supabase, dailyRules, rule, TODAY); setDailyRules(next); }} />}</>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SETTING BONUS — kelola kategori bonus (label, nominal, keyword deteksi)
// Disimpan ke app_settings.bonus_categories (JSON). Owner only.
// ═══════════════════════════════════════════════════════════════
export function BonusSettingPanel({ bonusCategories, setBonusCategories, supabase, showNotif, showConfirm }) {
  const [rows, setRows]     = useState(() => normalizeBonusCategories(bonusCategories).map(c => ({
    ...c,
    detection_keywords: Array.isArray(c.detection_keywords) ? [...c.detection_keywords] : (c.detection_keywords || ""),
    exclude_keywords: Array.isArray(c.exclude_keywords) ? [...c.exclude_keywords] : (c.exclude_keywords || ""),
  })));
  const [saving, setSaving] = useState(false);

  const updateRow = (idx, field, val) => setRows(prev => prev.map((r, i) => i === idx ? {
    ...r, [field]: val,
    ...(field === "threshold" && Number(val) > 0 ? { label: marginBonusLabel(val) } : {}),
  } : r));
  const addRow    = () => setRows(prev => [...prev, { id: "", label: "", amount: 0, detection_keywords: "", exclude_keywords: "" }]);
  const removeRow = (idx) => setRows(prev => prev.filter((_, i) => i !== idx));

  const handleSave = async () => {
    if (saving) return;
    let cleaned;
    try {
      cleaned = buildBonusSettingsPayload(rows);
    } catch (error) {
      showNotif?.("❌ " + error.message);
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.from("app_settings")
        .upsert({ key: "bonus_categories", value: JSON.stringify(cleaned) }, { onConflict: "key" });
      if (error) throw error;
      setBonusCategories?.(cleaned);
      setRows(cleaned.map(c => ({ ...c, detection_keywords: [...c.detection_keywords], exclude_keywords: [...c.exclude_keywords] })));
      showNotif?.("✅ Kategori bonus tersimpan");
    } catch (error) {
      showNotif?.("❌ Gagal simpan: " + (error?.message || "koneksi bermasalah"));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    showConfirm?.({
      message: "Kembalikan kategori bonus ke setelan bawaan? Klik Simpan setelahnya untuk menyimpan.",
      confirmText: "Ya, Reset",
      onConfirm: () => setRows(DEFAULT_BONUS_CATEGORIES.map(c => ({ ...c, detection_keywords: [...c.detection_keywords], exclude_keywords: [...(c.exclude_keywords || [])] }))),
    });
  };

  const inputStyle = { background: cs.card, border: "1px solid " + cs.border, borderRadius: 6, padding: "7px 9px", color: cs.text, fontSize: 13, outline: "none", boxSizing: "border-box", width: "100%" };
  const columns = "1.2fr 0.8fr 0.9fr 1.2fr 1.1fr 36px";

  return (
    <div style={{ background: cs.surface, borderRadius: 12, padding: 16, border: "1px solid " + cs.border }}>
      <div style={{ fontWeight: 800, fontSize: 14, color: cs.text, marginBottom: 4 }}>⚙️ Setting Kategori Bonus</div>
      <div style={{ fontSize: 12, color: cs.muted, marginBottom: 14 }}>
        Atur tipe bonus, nominal default per tim, dan keyword auto-deteksi dari invoice. Pisahkan dengan koma.
        <br /><b>Keyword Deteksi</b> = logika <b>DAN</b> — semua kata harus muncul di nama item, jadi menambah kata justru <b>mempersempit</b>.
        <br /><b>Kecuali</b> = logika <b>ATAU</b> — satu kata cocok, item langsung dibuang. Pakai ini kalau mau mempersempit.
        <br />Kosongkan keduanya untuk kategori yang ditentukan manual/threshold (margin, install).
        <br /><b>Batas Margin (Rp)</b> dapat diubah, misalnya 1.500.000 menjadi 2.000.000. Label margin mengikuti batasnya.
        <br />Margin harus <b>lebih besar (&gt;)</b> dari batas; nilai yang tepat sama belum mendapat bonus tingkat tersebut.
        <br />Bonus dipilih dari tingkat tertinggi yang tercapai. Setting berlaku untuk bonus yang baru diinput, termasuk pekerjaan lama yang belum diinput; nominal bonus yang sudah tercatat tetap tersimpan.
      </div>

      <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: 840 }}>
      {/* Header kolom */}
      <div style={{ display: "grid", gridTemplateColumns: columns, gap: 8, fontSize: 11, color: cs.muted, fontWeight: 700, marginBottom: 6, padding: "0 2px" }}>
        <div>Label</div><div>Nominal/tim (Rp)</div><div>Batas Margin (Rp)</div><div>Keyword Deteksi (DAN)</div><div>Kecuali (ATAU)</div><div></div>
      </div>

      <div style={{ display: "grid", gap: 8 }}>
        {rows.map((r, idx) => {
          const margin = isMarginBonus({ id: r.id || String(r.label || "").trim().toLowerCase() });
          return (
          <div key={idx} style={{ display: "grid", gridTemplateColumns: columns, gap: 8, alignItems: "center" }}>
            <input value={r.label} readOnly={margin} title={margin ? "Label mengikuti batas margin" : undefined} placeholder="cth: Isi Freon" onChange={e => updateRow(idx, "label", e.target.value)} style={inputStyle} />
            <input type="number" min="0" value={r.amount} placeholder="0" onChange={e => updateRow(idx, "amount", e.target.value)} style={inputStyle} />
            {margin ? (
              <input type="number" min="1" step="100000" value={r.threshold ?? ""}
                aria-label={`Batas ${r.label}`} placeholder="cth: 1500000"
                onChange={e => updateRow(idx, "threshold", e.target.value)} style={inputStyle} />
            ) : <div style={{ color: cs.muted, textAlign: "center" }}>—</div>}
            <input
              value={Array.isArray(r.detection_keywords) ? r.detection_keywords.join(", ") : (r.detection_keywords || "")}
              placeholder="cth: kuras vacum, freon"
              // Simpan string MENTAH saat mengetik — biar spasi & koma tidak "dimakan".
              // Normalisasi (split koma → trim → lowercase) dilakukan sekali saat handleSave.
              onChange={e => updateRow(idx, "detection_keywords", e.target.value)}
              style={inputStyle}
            />
            <input
              value={Array.isArray(r.exclude_keywords) ? r.exclude_keywords.join(", ") : (r.exclude_keywords || "")}
              placeholder="cth: pengisian"
              onChange={e => updateRow(idx, "exclude_keywords", e.target.value)}
              style={inputStyle}
            />
            <button onClick={() => removeRow(idx)} title="Hapus" style={{ padding: "7px 0", borderRadius: 6, background: cs.card, border: "1px solid " + cs.red + "66", color: cs.red, cursor: "pointer", fontSize: 13 }}>🗑</button>
          </div>
        );})}
      </div>
      </div>
      </div>

      <button onClick={addRow} style={{ marginTop: 10, padding: "7px 14px", borderRadius: 7, background: cs.card, border: "1px dashed " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>＋ Tambah Kategori</button>

      <div style={{ display: "flex", gap: 8, marginTop: 16, borderTop: "1px solid " + cs.border, paddingTop: 14 }}>
        <button onClick={handleSave} disabled={saving} style={{ padding: "9px 20px", borderRadius: 8, background: cs.accent, border: "none", color: "#fff", cursor: saving ? "not-allowed" : "pointer", fontWeight: 700, fontSize: 13, opacity: saving ? 0.6 : 1 }}>
          {saving ? "Menyimpan…" : "💾 Simpan"}
        </button>
        <button onClick={handleReset} style={{ padding: "9px 16px", borderRadius: 8, background: "transparent", border: "1px solid " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 13 }}>↺ Reset Default</button>
      </div>
    </div>
  );
}

// ── Helpers: install kumulatif ──
// detectBonusFromInvoice() → src/lib/bonus.js (dipakai bersama lib/bonusRekap.js)

// Status "pekerjaan selesai" — pakai ORDER_DONE_STATUSES bersama (constants/status.js)
// supaya konsisten dgn ReportsView/reads.js/lib/reports.js, bukan didefinisikan ulang lokal.
const DONE_STATUSES = ORDER_DONE_STATUSES;

function getInstallCumulative(ordersData, date, teamMembers) {
  const sameDay = (ordersData || []).filter(o =>
    o.date === date && o.service === "Install" && DONE_STATUSES.includes(o.status)
  );
  const relevant = sameDay.filter(o => {
    const ot = [o.teknisi, o.teknisi2, o.teknisi3, o.helper, o.helper2, o.helper3].filter(Boolean);
    return teamMembers.some(m => ot.includes(m));
  });
  const totalUnits = relevant.reduce((s, o) => s + (Number(o.units) || 0), 0);
  const tier = totalUnits >= 4 ? "install_4" : totalUnits >= 3 ? "install_3" : totalUnits >= 2 ? "install_2" : null;
  return { totalUnits, tier, orderIds: relevant.map(o => o.id) };
}

function BonusEditForm({ form, setForm, memberOptions, bonusCategories, bonusLabels, saving, paid, onSave, onCancel }) {
  const typeOptions = [...new Set([
    form.bonus_type,
    ...(bonusCategories || []).map(category => category.id),
  ].filter(type => type && type !== "dismissed"))];
  const isMargin = String(form.bonus_type || "").startsWith("margin_");
  const memberCount = form.team_members.length;
  const amountPerPerson = memberCount > 0 ? Number(form.total_amount || 0) / memberCount : 0;
  const update = (fields) => setForm(previous => ({ ...previous, ...fields }));
  const toggleMember = (name) => update({
    team_members: form.team_members.includes(name)
      ? form.team_members.filter(member => member !== name)
      : [...form.team_members, name],
  });

  return (
    <div style={{ marginTop: 12, padding: 14, background: cs.surface, border: "1px solid " + cs.yellow + "66", borderRadius: 10 }}>
      <div style={{ fontWeight: 800, fontSize: 13, color: cs.yellow, marginBottom: 4 }}>✏️ Revisi Bonus</div>
      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 12 }}>
        UUID bonus dan status pembayaran tetap dipertahankan. Nilai per orang dihitung ulang otomatis.
      </div>

      {paid && (
        <div style={{ padding: "8px 10px", marginBottom: 10, borderRadius: 7, background: cs.red + "14", border: "1px solid " + cs.red + "55", color: "#fca5a5", fontSize: 11, lineHeight: 1.5 }}>
          ⚠️ Bonus ini sudah dibayar. Revisi mengubah rekap historis, tetapi tidak mengirim atau menarik uang otomatis.
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(170px,1fr) minmax(150px,1fr)", gap: 10 }}>
        <label style={{ fontSize: 11, color: cs.muted }}>
          Jenis Bonus
          <select value={form.bonus_type} onChange={event => update({ bonus_type: event.target.value })}
            style={{ width: "100%", marginTop: 4, padding: "7px 9px", borderRadius: 7, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12 }}>
            {typeOptions.map(type => <option key={type} value={type}>{bonusLabels[type] || type}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 11, color: cs.muted }}>
          Total Bonus Tim (Rp)
          <input type="number" min="1" step="1000" value={form.total_amount}
            onChange={event => update({ total_amount: event.target.value })}
            style={{ width: "100%", marginTop: 4, padding: "7px 9px", borderRadius: 7, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12, boxSizing: "border-box" }} />
        </label>
      </div>

      {isMargin && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
          <label style={{ fontSize: 11, color: cs.muted }}>
            Omset / Invoice (Rp)
            <input type="number" min="0" value={form.gross_revenue} onChange={event => update({ gross_revenue: event.target.value })}
              style={{ width: "100%", marginTop: 4, padding: "7px 9px", borderRadius: 7, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12, boxSizing: "border-box" }} />
          </label>
          <label style={{ fontSize: 11, color: cs.muted }}>
            Biaya Material (Rp)
            <input type="number" min="0" value={form.material_cost} onChange={event => update({ material_cost: event.target.value, material_cost_source: "manual" })}
              style={{ width: "100%", marginTop: 4, padding: "7px 9px", borderRadius: 7, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12, boxSizing: "border-box" }} />
          </label>
        </div>
      )}

      <div style={{ marginTop: 10 }}>
        <div style={{ fontSize: 11, color: cs.muted, marginBottom: 6 }}>Tim yang menerima bonus</div>
        <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
          {memberOptions.map(name => {
            const selected = form.team_members.includes(name);
            return (
              <label key={name} style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer", background: selected ? cs.accent + "18" : cs.card, border: "1px solid " + (selected ? cs.accent : cs.border), borderRadius: 6, padding: "5px 9px", fontSize: 11, color: cs.text }}>
                <input type="checkbox" checked={selected} onChange={() => toggleMember(name)} />
                {name}
              </label>
            );
          })}
        </div>
      </div>

      <label style={{ display: "block", fontSize: 11, color: cs.muted, marginTop: 10 }}>
        Catatan
        <input value={form.note} onChange={event => update({ note: event.target.value })}
          placeholder="Alasan/keterangan revisi"
          style={{ width: "100%", marginTop: 4, padding: "7px 9px", borderRadius: 7, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12, boxSizing: "border-box" }} />
      </label>

      <div style={{ marginTop: 10, padding: "7px 10px", borderRadius: 7, background: cs.card, color: cs.muted, fontSize: 11 }}>
        Preview: {fmtRp(Number(form.total_amount || 0))} ÷ {memberCount || 0} orang = <strong style={{ color: cs.accent }}>{memberCount ? fmtRp(amountPerPerson) : "pilih tim"}/orang</strong>
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button onClick={onSave} disabled={saving}
          style={{ padding: "7px 16px", borderRadius: 7, background: cs.yellow, border: "none", color: "#111827", cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.6 : 1, fontSize: 12, fontWeight: 800 }}>
          {saving ? "Menyimpan…" : "💾 Simpan Revisi"}
        </button>
        <button onClick={onCancel} disabled={saving}
          style={{ padding: "7px 14px", borderRadius: 7, background: "transparent", border: "1px solid " + cs.border, color: cs.muted, cursor: saving ? "not-allowed" : "pointer", fontSize: 12 }}>
          Batal
        </button>
      </div>
    </div>
  );
}

// Form input bonus per order — MULTI-KATEGORI (1 order bisa dapat >1 bonus, mis. Freon + Kapasitor).
// Centang kategori yang berlaku, isi nominal, pilih tim sekali → simpan beberapa baris komisi sekaligus.
export function BonusInputForm({ orderRow, inv, billingBasis, saving = false, team, ordersData, onSave, onCancel, bonusCategories = [], BONUS_LABELS = {}, BONUS_DEFAULTS = {}, blockFreon = false }) {
  const isComplain = orderRow.service === "Complain";
  const detected   = detectBonusFromInvoice(inv?.materials_detail, orderRow.service, bonusCategories);
  const installInfo = orderRow.service === "Install"
    ? getInstallCumulative(ordersData, orderRow.date, team) : null;

  // Kategori "per-item" (nominal tetap): semua kategori KECUALI margin_*/install_*/manual.
  const fixedCats = bonusCategories.filter(c =>
    !String(c.id).startsWith("margin") && !String(c.id).startsWith("install") && c.id !== "manual"
  );

  // State: enable + nominal per kategori tetap (+install). Pra-centang yang terdeteksi.
  const [enabled, setEnabled] = useState(() => {
    const e = {};
    detected.detected.forEach(cid => { if (fixedCats.some(c => c.id === cid)) e[cid] = true; });
    if (installInfo?.tier) e[installInfo.tier] = true;
    return e;
  });
  const [amounts, setAmounts] = useState(() => {
    const a = {};
    fixedCats.forEach(c => { a[c.id] = Number(c.amount) || 0; });
    if (installInfo?.tier) a[installInfo.tier] = Number(BONUS_DEFAULTS[installInfo.tier]) || 0;
    return a;
  });
  const grossRevenue = billingBasis?.resolved ? String(inv.total) : "";
  const [materialCost, setMaterialCost] = useState("");
  const [costEdited, setCostEdited] = useState(false);
  const [marginOn, setMarginOn]         = useState(false);

  // ── Autosum biaya material (Tahap 3 HPP) ──
  // Sebelum 28 Agu 2026 field "Biaya Material Aktual" 100% ketik tangan → dari 95 baris
  // order_bonuses cuma 18 yang terisi. Sekarang dihitung dari data nyata: stok terpakai
  // × HPP + nota yang ditautkan ke job. Tetap bisa dioverride — angka auto hanya usulan.
  const { supabase: sb } = useAppContext();
  const [matAuto, setMatAuto]       = useState(null);
  const [matLoading, setMatLoading] = useState(false);
  const [pakaiAuto, setPakaiAuto]   = useState(false);
  const [confirmMissing, setConfirmMissing] = useState(false); // (A) gate simpan saat ada item tanpa HPP

  // PENTING: JANGAN taruh matLoading/matAuto di deps. Dulu begitu → setMatLoading(true)
  // memicu effect jalan ulang → cleanup menandai batal=true → async membatalkan dirinya
  // sendiri sebelum setMatLoading(false) → "Menghitung…" nyangkut selamanya. Cukup depend
  // ke marginOn + identitas job/invoice; effect jalan sekali tiap Bonus Margin dicentang.
  useEffect(() => {
    if (!marginOn || !orderRow?.id) return;
    let batal = false;
    setMatLoading(true);
    (async () => {
      try {
        // Quick count: biaya material = rincian INVOICE (materials_detail) × HPP.
        // Tak bergantung ke stok tertaut job — rincian invoice selalu lengkap.
        const invRows = await loadBonusHppInventory(sb);
        if (batal) return;
        const hasil = invoiceMaterialCostHPP({ materialsDetail: inv?.materials_detail, inventory: invRows || [] });
        setMatAuto(hasil);
        // Auto-isi biaya material dari HPP supaya Owner tak hitung manual. Termasuk Rp 0 bila
        // invoice tak menagih material. Hanya mengisi bila field masih kosong (jaga edit manual).
        setMaterialCost((prev) => (prev === "" ? String(hasil.total) : prev));
      } catch (e) {
        if (!batal) setMatAuto({ total: 0, lines: [], missing: [], error: e?.message || "gagal memuat" });
      } finally {
        if (!batal) setMatLoading(false);
      }
    })();
    return () => { batal = true; };
  }, [marginOn, orderRow?.id, sb, inv?.materials_detail]);

  // Uncheck Bonus Margin → reset cache hitung, supaya saat dicentang lagi ia menghitung
  // ULANG & mengisi otomatis. Nilai materialCost yang sudah ada TIDAK dihapus (jaga edit manual).
  useEffect(() => {
    if (!marginOn) { setMatAuto(null); setMatLoading(false); }
  }, [marginOn]);

  const [manualOn, setManualOn]         = useState(isComplain);
  const [customAmount, setCustomAmount] = useState("");
  const [manualLabel, setManualLabel]   = useState("");
  const [note, setNote]                 = useState(isComplain ? "Order Complain — cek ada pekerjaan berbayar" : "");
  const [selectedTeam, setSelectedTeam] = useState(team);
  const fmt = n => Number(n || 0).toLocaleString("id-ID");

  const toggle = (id) => setEnabled(prev => ({ ...prev, [id]: !prev[id] }));
  const setAmt = (id, v) => setAmounts(prev => ({ ...prev, [id]: Number(v) || 0 }));

  const profit = grossRevenue && materialCost ? Number(grossRevenue) - Number(materialCost) : null;
  const marginTiers = marginBonusTiers(bonusCategories);
  const minimumMargin = marginTiers[0]?.threshold;
  const matchedMargin = marginBonusForProfit(profit, bonusCategories);
  const marginTier = matchedMargin?.id || null;
  const marginAmount = Number(matchedMargin?.amount) || 0;
  const marginRequirement = minimumMargin
    ? `margin harus lebih dari Rp ${fmt(minimumMargin)}`
    : "kategori bonus margin belum diaktifkan di Setting Bonus";

  // Kumpulkan entri bonus terpilih → tiap entri jadi 1 baris order_bonuses.
  const entries = [];
  const blockedCategory = id => (id === 'freon' && blockFreon) || !billingBasis?.resolved || (billingBasis.shared && !detected.detected.includes(id));
  fixedCats.forEach(c => { if (!blockedCategory(c.id) && enabled[c.id] && amounts[c.id] > 0) entries.push({ bonus_type: c.id, total_amount: amounts[c.id], gross_revenue: null, material_cost: null }); });
  if (installInfo?.tier && enabled[installInfo.tier] && amounts[installInfo.tier] > 0)
    entries.push({ bonus_type: installInfo.tier, total_amount: amounts[installInfo.tier], gross_revenue: null, material_cost: null });
  // Jejak asal angka: 'auto' (dipakai apa adanya), 'auto_edited' (auto lalu diubah),
  // 'manual' (diketik dari nol) — supaya rekap bonus bisa diaudit belakangan.
  const matSource = !materialCost ? null
    : (matAuto && !matAuto.error && Number(materialCost) === matAuto.total) ? "auto"
    : pakaiAuto ? "auto_edited" : "manual";
  if (marginOn && marginTier && marginAmount > 0)
    entries.push({ bonus_type: marginTier, total_amount: marginAmount, gross_revenue: grossRevenue || null, material_cost: materialCost || null, material_cost_source: matSource });
  if (manualOn && Number(customAmount) > 0)
    entries.push({ bonus_type: "manual", total_amount: Number(customAmount), gross_revenue: null, material_cost: null, note: manualLabel || null });

  const totalTim = entries.reduce((s, e) => s + Number(e.total_amount || 0), 0);
  const marginInvalid = marginOn && marginTier === null;
  // (C) marginInvalid TIDAK lagi memblok simpan — margin sekadar dilewati; bonus lain tetap tersimpan.
  const canSave = entries.length > 0 && selectedTeam.length > 0 && !saving && !matLoading &&
    !(marginOn && matAuto?.error && !costEdited);
  // (A) material tanpa HPP saat margin disimpan → wajib konfirmasi (profit bisa terlalu tinggi → tier kelebihan).
  const missingHppItems = (marginOn && marginTier && matAuto && !matAuto.error) ? (matAuto.missing || []) : [];

  const doSave = () => {
    const finalEntries = entries.map(e => ({ ...e, note: e.note ?? (note || null) }));
    if (!canSave) return;
    try { validateBonusBillingEntries(finalEntries, billingBasis, bonusCategories); }
    catch (error) { setFormError(error.message); return; }
    setFormError("");
    onSave(orderRow, finalEntries, selectedTeam, billingBasis?.signature);
  };
  const handleSubmit = () => {
    if (!canSave) return;
    if (missingHppItems.length > 0 && !confirmMissing) { setConfirmMissing(true); return; }
    doSave();
  };
  const [formError, setFormError] = useState("");

  const rowStyle = (on) => ({ display: "flex", alignItems: "center", gap: 10, padding: "7px 9px", borderRadius: 7, background: on ? "#0c2d4a" : "#1e293b", border: "1px solid " + (on ? "#3b82f6" : "#334155"), marginBottom: 6 });
  const amtInput = (id, on) => (
    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
      <span style={{ fontSize: 11, color: "#64748b" }}>Rp</span>
      <input type="number" value={amounts[id] ?? 0} onChange={e => setAmt(id, e.target.value)} disabled={!on}
        style={{ width: 92, padding: "4px 6px", borderRadius: 5, border: "1px solid #334155", background: on ? "#0f172a" : "#1e293b", color: "#e2e8f0", fontSize: 12, opacity: on ? 1 : 0.5 }} />
    </div>
  );

  return (
    <div style={{ background: "#0f2d4a", border: "1px solid " + (isComplain ? "#ef4444" : "#3b82f6"), borderRadius: 12, padding: 16 }}>
      {/* Header */}
      <div style={{ fontWeight: 800, fontSize: 14, color: isComplain ? "#fca5a5" : "#93c5fd", marginBottom: 4 }}>
        ➕ Input Bonus — [{orderRow.id}] {orderRow.customer}
      </div>
      <div style={{ fontSize: 12, color: "#64748b", marginBottom: isComplain ? 8 : 12 }}>
        {fmtDate(orderRow.date)} · {orderRow.service} · {orderRow.units} unit
      </div>
      {!billingBasis?.resolved && <div role="alert" style={{ padding: 10, background: "#422006", color: "#fcd34d", borderRadius: 7, marginBottom: 10 }}>
        ⚠️ {billingBasis?.reason || "Nilai/item pekerjaan belum dapat dipastikan"}. Jangan memakai total invoice bersama.
        Bonus margin/item dinonaktifkan. Bonus manual tetap bisa dicatat dengan nominal dan alasan yang diverifikasi admin.
      </div>}
      {billingBasis?.warnings?.map(warning => <div key={warning} style={{ color: "#fcd34d", fontSize: 11, marginBottom: 8 }}>{warning}</div>)}

      {blockFreon && <div role="status" style={{color:cs.yellow,fontSize:11,marginBottom:8}}>Bonus freon tidak dapat dicatat saat bonus grup memenuhi syarat atau belum pasti. Periksa HPP grup terlebih dahulu.</div>}
      {/* Peringatan Complain */}
      {isComplain && (
        <div style={{ background: "#3f1515", border: "1px solid #ef4444", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: "#fca5a5", marginBottom: 12 }}>
          🔴 <strong>Order Complain</strong> — defaultnya tidak ada bonus. Centang hanya jika ada pekerjaan/part berbayar di dalamnya.
        </div>
      )}

      <div style={{ fontSize: 11, color: "#64748b", marginBottom: 6, fontWeight: 700 }}>
        ✅ Centang semua kategori bonus yang berlaku (boleh lebih dari satu)
      </div>

      {/* Kategori nominal-tetap (Freon, Kapasitor, Thermis, dst) */}
      {fixedCats.map(c => {
        const on = !!enabled[c.id];
        const isDet = detected.detected.includes(c.id);
        return (
          <div key={c.id} style={rowStyle(on)}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", flex: 1, minWidth: 0 }}>
              <input type="checkbox" checked={on && !blockedCategory(c.id)} disabled={blockedCategory(c.id)} onChange={() => toggle(c.id)} />
              <span style={{ fontSize: 12, color: "#e2e8f0", fontWeight: 600 }}>{c.label}</span>
              {isDet && <span style={{ fontSize: 9, background: "#1e3a5f", color: "#93c5fd", borderRadius: 4, padding: "1px 5px" }}>✨ terdeteksi</span>}
            </label>
            {amtInput(c.id, on && !blockedCategory(c.id))}
          </div>
        );
      })}

      {/* Install kumulatif (jika berlaku) */}
      {installInfo?.tier && (
        <div style={rowStyle(!!enabled[installInfo.tier])}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", flex: 1, minWidth: 0 }}>
            <input type="checkbox" checked={!!enabled[installInfo.tier]} onChange={() => toggle(installInfo.tier)} />
            <span style={{ fontSize: 12, color: "#e2e8f0", fontWeight: 600 }}>🔩 {BONUS_LABELS[installInfo.tier] || installInfo.tier}</span>
            <span style={{ fontSize: 9, background: "#422006", color: "#fcd34d", borderRadius: 4, padding: "1px 5px" }}>{installInfo.totalUnits} unit/hari</span>
          </label>
          {amtInput(installInfo.tier, !!enabled[installInfo.tier])}
        </div>
      )}
      {installInfo?.tier && (installInfo.orderIds?.length || 0) > 1 && (
        <div style={{ background: "#422006", border: "1px solid #a16207", borderRadius: 7, padding: "6px 10px", fontSize: 11, color: "#fcd34d", marginBottom: 8 }}>
          ⚠️ Tier Install ini dihitung dari <b>{installInfo.totalUnits} unit di {installInfo.orderIds.length} order</b> tim ini hari yang sama. Input bonus Install <b>HANYA di 1 order</b> agar tidak dobel.
        </div>
      )}

      {/* Margin (butuh omset & biaya material) */}
      <div style={rowStyle(marginOn)}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", flex: 1, minWidth: 0 }}>
          <input type="checkbox" checked={marginOn} disabled={!billingBasis?.resolved || marginTiers.length === 0} onChange={() => setMarginOn(v => !v)} />
          <span style={{ fontSize: 12, color: "#e2e8f0", fontWeight: 600 }}>💰 Bonus Margin</span>
        </label>
        {marginOn && marginTier && <span style={{ fontSize: 11, color: "#22c55e", fontWeight: 700 }}>Rp {fmt(marginAmount)}/tim</span>}
      </div>
      {marginOn && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, margin: "0 0 6px", padding: "0 2px" }}>
          <div>
            <div style={{ fontSize: 11, color: "#64748b", marginBottom: 4 }}>Omset Pekerjaan Ini (Rp) <span style={{ color: "#3b82f6" }}>auto per job</span></div>
            <input aria-label="Omset pekerjaan ini" type="number" value={grossRevenue} readOnly title="Nilai berasal dari alokasi pekerjaan ini; ubah invoice sumber bila nilai pekerjaan perlu diperbaiki"
              style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid " + (inv?.total ? "#3b82f6" : "#334155"), background: "#1e293b", color: "#e2e8f0", fontSize: 13, boxSizing: "border-box" }} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: "#64748b", marginBottom: 4 }}>
              Biaya Material Aktual (Rp)
              {matAuto && !matAuto.error && <span style={{ color: "#3b82f6" }}> · auto dari HPP (bisa diubah)</span>}
            </div>
            <input aria-label="Biaya material pekerjaan ini" type="number" min="0" value={materialCost} onChange={e => { setMaterialCost(e.target.value); setCostEdited(true); setConfirmMissing(false); }}
              placeholder="yg AClean bayar ke supplier" style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", fontSize: 13, boxSizing: "border-box" }} />
          </div>

          {/* Rincian biaya material dari data nyata — stok terpakai × HPP + nota tertaut job */}
          <div style={{ gridColumn: "1/-1", background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8, padding: "8px 10px" }}>
            {matLoading && <div style={{ fontSize: 11, color: "#64748b" }}>Menghitung biaya material job…</div>}

            {!matLoading && matAuto?.error && (
              <div style={{ fontSize: 11, color: "#fca5a5" }}>
                ⚠️ Gagal menghitung biaya material otomatis ({matAuto.error}) — isi manual.
              </div>
            )}

            {!matLoading && matAuto && !matAuto.error && matAuto.lines.length === 0 && (
              <div style={{ fontSize: 11, color: "#64748b" }}>
                ✅ Rincian job ini tak menagih material (hanya jasa) → biaya material otomatis <b style={{ color: "#22c55e" }}>Rp 0</b>.
              </div>
            )}

            {!matLoading && matAuto && matAuto.lines.length > 0 && (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8" }}>Hitungan sistem</span>
                  <span style={{ fontSize: 13, fontWeight: 800, color: "#22c55e", fontFamily: "monospace" }}>
                    Rp {fmt(matAuto.total)}
                  </span>
                  <button type="button" onClick={() => { setMaterialCost(String(matAuto.total)); setCostEdited(false); setConfirmMissing(false); setPakaiAuto(true); }}
                    style={{ marginLeft: "auto", padding: "4px 10px", borderRadius: 6, border: "1px solid #3b82f6", background: "#3b82f622", color: "#93c5fd", cursor: "pointer", fontSize: 11, fontWeight: 700 }}>
                    Pakai angka ini
                  </button>
                </div>

                <div style={{ display: "grid", gap: 2 }}>
                  {matAuto.lines.map((l, idx) => (
                    <div key={idx} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 11, color: "#94a3b8" }}>
                      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {l.source === "nota" ? "🧾" : "📦"} {l.name}
                        {l.qty ? ` · ${l.qty} ${l.unit}` : ""}
                        {l.unit_cost ? ` × Rp${Number(l.unit_cost).toLocaleString("id-ID")}` : ""}
                        {l.estimated ? " (HPP kini)" : ""}
                      </span>
                      <span style={{ fontFamily: "monospace", color: l.subtotal > 0 ? "#e2e8f0" : "#ef4444", whiteSpace: "nowrap" }}>
                        Rp {fmt(l.subtotal)}
                      </span>
                    </div>
                  ))}
                </div>

                {matAuto.missing.length > 0 && (
                  <div style={{ marginTop: 8, padding: "9px 12px", borderRadius: 8, background: "#78350f", border: "2px solid #f59e0b", fontSize: 12, color: "#fde68a", fontWeight: 600 }}>
                    ⚠️ <b>{matAuto.missing.length} material belum ada HPP</b> — biayanya dihitung <b>Rp 0</b>, jadi <b>profit bisa terlalu tinggi → tier kelebihan bayar</b>.
                    <div style={{ marginTop: 3, fontWeight: 400, color: "#fcd34d" }}>{matAuto.missing.map(m => m.name).join(", ")}</div>
                    <div style={{ marginTop: 3, fontWeight: 400, fontSize: 11, color: "#fbbf24" }}>Isi HPP-nya dulu di <b>Inventori → Harga Beli</b> agar hitungan akurat.</div>
                  </div>
                )}
              </>
            )}
          </div>
          {profit !== null && (
            <div style={{ gridColumn: "1/-1", padding: "6px 10px", borderRadius: 6, background: marginTier ? "#052e16" : "#3f1515", fontSize: 13, fontWeight: 700, color: marginTier ? "#22c55e" : "#fca5a5" }}>
              Profit: Rp {fmt(profit)}
              {matchedMargin ? ` → ${matchedMargin.label} ✅ Rp ${fmt(marginAmount)}/tim` : ` → ${marginRequirement}`}
            </div>
          )}
        </div>
      )}

      {/* Manual */}
      <div style={rowStyle(manualOn)}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", flex: 1, minWidth: 0 }}>
          <input type="checkbox" checked={manualOn} onChange={() => setManualOn(v => !v)} />
          <span style={{ fontSize: 12, color: "#e2e8f0", fontWeight: 600 }}>✍️ Bonus Manual</span>
        </label>
      </div>
      {manualOn && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, margin: "0 0 6px", padding: "0 2px" }}>
          <input type="number" value={customAmount} onChange={e => setCustomAmount(e.target.value)}
            placeholder="Nominal (Rp)" style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", fontSize: 13, boxSizing: "border-box" }} />
          <input value={manualLabel} onChange={e => setManualLabel(e.target.value)}
            placeholder="Alasan bonus manual (wajib)" style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", fontSize: 13, boxSizing: "border-box" }} />
        </div>
      )}

      {/* Tim checklist */}
      <div style={{ margin: "12px 0" }}>
        <div style={{ fontSize: 11, color: "#64748b", marginBottom: 6 }}>Tim yang Dapat Bonus (dibagi rata ke tiap bonus)</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {team.map(name => (
            <label key={name} style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer", background: "#1e293b", borderRadius: 6, padding: "5px 10px", border: "1px solid " + (selectedTeam.includes(name) ? "#3b82f6" : "#334155") }}>
              <input type="checkbox" checked={selectedTeam.includes(name)}
                onChange={e => setSelectedTeam(prev => e.target.checked ? [...prev, name] : prev.filter(n => n !== name))}
              />
              <span style={{ fontSize: 12, color: "#e2e8f0" }}>{name}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Catatan umum */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11, color: "#64748b", marginBottom: 4 }}>Catatan umum (opsional — dipakai bonus tanpa keterangan sendiri)</div>
        <input value={note} onChange={e => setNote(e.target.value)}
          style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", fontSize: 13, boxSizing: "border-box" }} />
      </div>

      {/* Preview */}
      <div style={{ background: "#1e293b", borderRadius: 8, padding: 10, marginBottom: 14 }}>
        <div style={{ fontSize: 11, color: "#64748b", marginBottom: 6 }}>Preview ({entries.length} bonus)</div>
        {entries.length === 0 ? (
          <div style={{ fontSize: 12, color: "#64748b" }}>Belum ada kategori dipilih.</div>
        ) : (
          <div style={{ display: "grid", gap: 4 }}>
            {entries.map((e, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                <span style={{ color: "#94a3b8" }}>
                  {BONUS_LABELS[e.bonus_type] || (e.bonus_type === "manual" ? "Bonus Manual" : e.bonus_type)}
                  <span style={{ color: "#475569" }}> · {selectedTeam.length > 0 ? `Rp ${fmt(Math.round(e.total_amount / selectedTeam.length))}/org` : "pilih tim"}</span>
                </span>
                <span style={{ color: "#e2e8f0", fontWeight: 600 }}>Rp {fmt(e.total_amount)}</span>
              </div>
            ))}
            <div style={{ borderTop: "1px solid #334155", marginTop: 4, paddingTop: 4, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "#64748b" }}>Dibagi {selectedTeam.length} orang · PENDING (cair 30 hari)</span>
              <span style={{ fontWeight: 800, fontSize: 18, color: "#22c55e" }}>Rp {fmt(totalTim)}</span>
            </div>
          </div>
        )}
      </div>

      {marginInvalid && (
        entries.length > 0 ? (
          <div style={{ background: "#422006", border: "1px solid #a16207", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: "#fcd34d", marginBottom: 10 }}>
            ℹ️ Bonus Margin belum memenuhi syarat ({profit === null ? "Omset/Biaya Material belum diisi" : marginRequirement}) → <b>margin akan DILEWATI</b>. {entries.length} bonus lain tetap bisa disimpan.
          </div>
        ) : (
          <div style={{ background: "#3f1515", border: "1px solid #ef4444", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: "#fca5a5", marginBottom: 10 }}>
            ⚠️ Bonus margin dicentang tapi <strong>{profit === null ? "Omset/Biaya Material belum diisi" : marginRequirement}</strong>. Belum ada bonus valid untuk disimpan.
          </div>
        )
      )}
      {confirmMissing && missingHppItems.length > 0 && (
        <div style={{ background: "#78350f", border: "2px solid #f59e0b", borderRadius: 8, padding: "10px 12px", marginBottom: 10 }}>
          <div style={{ fontSize: 12, color: "#fde68a", fontWeight: 700, marginBottom: 6 }}>
            ⚠️ {missingHppItems.length} material tanpa HPP dihitung Rp 0 → profit (Rp {fmt(profit)}) bisa TERLALU TINGGI. Yakin simpan bonus ini?
          </div>
          <div className="workspace-tabs" style={{ display: "flex", gap: 8 }}>
            <button onClick={doSave} disabled={!canSave} style={{ padding: "6px 14px", borderRadius: 6, background: "#f59e0b", border: "none", color: "#1a1a1a", cursor: "pointer", fontWeight: 800, fontSize: 12 }}>Ya, tetap simpan</button>
            <button onClick={() => setConfirmMissing(false)} style={{ padding: "6px 14px", borderRadius: 6, background: "transparent", border: "1px solid #a16207", color: "#fcd34d", cursor: "pointer", fontWeight: 700, fontSize: 12 }}>Batal, cek dulu</button>
          </div>
        </div>
      )}
      <div className="workspace-tabs" style={{ display: "flex", gap: 8 }}>
        <button
          onClick={handleSubmit}
          disabled={!canSave}
          style={{ padding: "8px 18px", borderRadius: 7, background: !canSave ? "#334155" : "#3b82f6", border: "none", color: "#fff", cursor: canSave ? "pointer" : "not-allowed", fontWeight: 700, fontSize: 13 }}>
          {saving ? "⏳ Menyimpan…" : `💾 Simpan ${entries.length > 0 ? `${entries.length} ` : ""}Bonus`}
        </button>
        <button onClick={onCancel} style={{ padding: "8px 16px", borderRadius: 7, background: "transparent", border: "1px solid #334155", color: "#64748b", cursor: "pointer", fontSize: 13 }}>
          Batal
        </button>
      </div>
      {formError && <div role="alert" style={{ color: "#fca5a5", marginTop: 8 }}>{formError}</div>}
    </div>
  );
}

export { GajiTab };
export default memo(TeknisiAdminView);
