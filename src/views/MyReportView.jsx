import { FilterPanel } from "../components/WorkspaceUI.jsx";
import { memo, useState } from "react";
import { cs } from "../theme/cs.js";
import { canOriginalReporterEdit, isFieldOrderAssigned, isFieldReportAssigned, isOldUnreportedFieldOrder, isReportableFieldOrder } from "../lib/fieldReportWorkflow.js";
import { findInstallItemForMaterial } from "../lib/laporanConstants.js";

function MyReportView({ laporanReports, projectDailyReports, ordersData, invoicesData, currentUser, searchLaporan, setSearchLaporan, setSelectedLaporan, setEditLaporanMode, setModalLaporanDetail, setEditLaporanForm, setLaporanBarangItems, setEditRepairType, setEditGratisAlasan, setActiveEditUnitIdx, setEditPhotoMode, setEditLaporanFotos, setEditStockMats, setLaporanInstallItems, openLaporanModal, openBAPModal, bapEnabled, safeArr, TODAY, INSTALL_ITEMS, downloadServiceReportPDF }) {
const [showOldJobs, setShowOldJobs] = useState(false);
const [reportQueueFilter, setReportQueueFilter] = useState("Semua");
const myName = currentUser?.name || "";
const orderById = new Map(ordersData.map(order => [order.id, order]));
// Get all submitted reports (service_reports → order biasa)
const submittedReps = laporanReports.filter(r =>
  isFieldReportAssigned(r, orderById.get(r.job_id), myName) &&
  !["CANCELLED", "RESCHEDULED"].includes(String(orderById.get(r.job_id)?.status || "").toUpperCase())
);
// Get my ORDERS_DATA jobs — include all teknisi/helper slots (teknisi2/3, helper2/3 for multi-person teams)
const myJobs = ordersData.filter(o => isFieldOrderAssigned(o, myName) && isReportableFieldOrder(o));
// Job IDs yang sudah dilaporkan: service_reports (order biasa) + project_daily_reports (order project)
const pdrByOrderId = new Set((projectDailyReports || []).map(r => r.order_id).filter(Boolean));
// Job dianggap "sudah dilaporkan" bila ADA laporan dari SIAPA PUN (1 laporan/job).
// Pakai semua laporanReports, bukan hanya milik user — kalau cuma milik user, job
// yang laporannya diisi teknisi akan nyangkut sebagai "Belum Dibuat" di daftar
// helper (dan menumpuk tanpa batas tanggal). Lihat audit: 15 orang kena.
const reportedJobIds = new Set(
  laporanReports.filter(r => (r.status || "").toUpperCase() !== "PENDING").map(r => r.job_id)
);
const pendingJobs = myJobs.filter(o =>
  !reportedJobIds.has(o.id) &&
  !(o.project_id && pdrByOrderId.has(o.id)) && // project order sudah punya laporan harian → skip
  (o.date || "") <= TODAY
);
const pendingAsDraft = pendingJobs.map(o => ({
  id: "PENDING_" + o.id, job_id: o.id, teknisi: o.teknisi, helper: o.helper || null,
  customer: o.customer, service: o.service, date: o.date, submitted: "Belum dibuat",
  status: "PENDING", kondisi_sebelum: "", kondisi_setelah: "", pekerjaan: [],
  rekomendasi: "", catatan: "", freon: "0", ampere: "", editLog: []
}));
const oldPendingIds = new Set(pendingJobs.filter(o => isOldUnreportedFieldOrder(o, TODAY)).map(o => o.id));
const activePendingCount = pendingJobs.length - oldPendingIds.size;
let myReps = [...submittedReps, ...pendingAsDraft]
  .sort((a, b) => {
    const da = a.date || a.submitted?.slice(0, 10) || "";
    const db = b.date || b.submitted?.slice(0, 10) || "";
    if (da === TODAY && db !== TODAY) return -1;
    if (db === TODAY && da !== TODAY) return 1;
    return db.localeCompare(da);
  });

// ── AUTO-HIDE VERIFIED untuk Teknisi & Helper ──
// Laporan VERIFIED hari ini tetap muncul (untuk keperluan edit/revisi).
// Laporan VERIFIED hari lain disembunyikan agar tidak menumpuk.
const userRole = currentUser?.role?.toLowerCase() || "";
const isTeknisiOrHelper = userRole === "teknisi" || userRole === "helper";
if (isTeknisiOrHelper) {
  myReps = myReps.filter(r => {
    if ((r.status || "").toUpperCase() !== "VERIFIED") return true;
    const repDate = (r.date || r.submitted_at || "").slice(0, 10);
    return repDate === TODAY;
  });
}

// CUTOFF_DATE dihapus — tampilkan semua belum-laporan yang real, tanpa filter tanggal.
// Auto-hide VERIFIED untuk teknisi/helper tetap berlaku (laporan selesai tidak menumpuk).

const matchingReps = myReps.filter(r =>
  !searchLaporan ||
  (r.customer || "").toLowerCase().includes(searchLaporan.toLowerCase()) ||
  (r.job_id || "").toLowerCase().includes(searchLaporan.toLowerCase())
);
const filtReps = matchingReps.filter(r => (reportQueueFilter === "Semua" || r.status === reportQueueFilter) && (
  !isTeknisiOrHelper || showOldJobs || searchLaporan || !oldPendingIds.has(r.job_id)
));

const sMap = { SUBMITTED: [cs.accent, "Submitted"], VERIFIED: [cs.green, "Terverifikasi"], REVISION: [cs.yellow, "Perlu Revisi"], REJECTED: [cs.red, "Ditolak"], PENDING: [cs.muted, "Belum Dibuat"] };
const badge = (s) => {
  // Make badge case-insensitive for status lookup
  const normalizedStatus = (s || "").toUpperCase();
  const [col, lbl] = sMap[normalizedStatus] || [cs.muted, s];
  return <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, background: col + "22", color: col, border: "1px solid " + col + "44", fontWeight: 700 }}>{lbl}</span>;
};

return (
  <div className="workspace-field-reports" style={{ display: "grid", gap: 16 }}>
    <div>
      <div style={{ fontWeight: 800, fontSize: 18, color: cs.text }}>Laporan Saya</div>
      <div style={{ fontSize: 12, color: cs.muted, marginTop: 3 }}>
        {isTeknisiOrHelper ? "📋 Job batal tidak perlu laporan. Laporan terverifikasi hari ini masih tampil; hari sebelumnya disembunyikan. " : ""}
        {!isTeknisiOrHelper ? "Semua job kamu — buat laporan untuk job yang belum dilaporkan, edit yang sudah masuk" : ""}
      </div>
    </div>

    {/* Stats */}
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${isTeknisiOrHelper ? 2 : 3},1fr)`, gap: 10 }}>
      {(isTeknisiOrHelper
        ? [["Belum Laporan", activePendingCount, cs.muted], ["Submitted", submittedReps.filter(r => (r.status || "").toUpperCase() === "SUBMITTED").length, cs.accent]]
        : [["Belum Laporan", pendingAsDraft.length, cs.muted], ["Submitted", submittedReps.filter(r => (r.status || "").toUpperCase() === "SUBMITTED").length, cs.accent], ["Terverifikasi", submittedReps.filter(r => (r.status || "").toUpperCase() === "VERIFIED").length, cs.green]]
      ).map(([lbl, val, col]) => (
        <div key={lbl} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 12, padding: 16, textAlign: "center" }}>
          <div style={{ fontWeight: 800, fontSize: 26, color: col }}>{val}</div>
          <div style={{ fontSize: 11, color: cs.muted, marginTop: 4 }}>{lbl}</div>
        </div>
      ))}
    </div>

    {isTeknisiOrHelper && oldPendingIds.size > 0 && (
      <button type="button" onClick={() => setShowOldJobs(value => !value)}
        aria-expanded={showOldJobs}
        style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px", color: cs.muted, textAlign: "left", cursor: "pointer", fontSize: 12 }}>
        {showOldJobs ? "▾" : "▸"} {oldPendingIds.size} pekerjaan lama belum dilaporkan · {showOldJobs ? "Sembunyikan" : "Tinjau"}
        <span style={{ display: "block", marginTop: 3 }}>Jika pekerjaan dibatalkan, minta Admin ubah status order. Data tidak dihapus otomatis.</span>
      </button>
    )}

    {/* Search */}
    <div style={{ position: "relative" }}>
      <span style={{ position: "absolute", left: 13, top: "50%", transform: "translateY(-50%)", color: cs.muted, fontSize: 14, pointerEvents: "none" }}>&#128269;</span>
      <input id="searchLaporan" value={searchLaporan} onChange={e => setSearchLaporan(e.target.value)}
        placeholder="Cari customer atau ID job..."
        style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px 10px 38px", color: cs.text, fontSize: 13, outline: "none", boxSizing: "border-box" }} />
      {searchLaporan && <button onClick={() => setSearchLaporan("")} style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: cs.muted, cursor: "pointer", fontSize: 20, lineHeight: 1 }}>x</button>}
    </div>

    <FilterPanel title="Filter antrean laporan" onReset={() => { setReportQueueFilter("Semua"); setSearchLaporan(""); }}>
      <label className="workspace-select-field">Status pekerjaan<select aria-label="Status laporan saya" value={reportQueueFilter} onChange={e => setReportQueueFilter(e.target.value)}>{[["Semua", "Semua yang ditampilkan"], ["PENDING", "Perlu diisi"], ["REVISION", "Perlu revisi"], ["SUBMITTED", "Sudah dikirim"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </FilterPanel>
    {/* List */}
    {filtReps.length === 0
      ? <div style={{ background: cs.card, borderRadius: 14, padding: 40, textAlign: "center", color: cs.muted }}>
        {oldPendingIds.size > 0 && isTeknisiOrHelper && !showOldJobs && !searchLaporan
          ? "Tidak ada laporan aktif. Pekerjaan lama dapat dibuka melalui tombol Tinjau di atas."
          : "Tidak ada laporan yang perlu ditindaklanjuti."}
      </div>
      : filtReps.map(r => {
        const isPending = r.status === "PENDING";
        const assignedOrder = orderById.get(r.job_id);
        const isManager = currentUser?.role === "Owner" || currentUser?.role === "Admin";
        const canEdit = (isManager && ["SUBMITTED", "REVISION"].includes(r.status)) ||
          canOriginalReporterEdit(r, currentUser);
        const isReadOnly = !isPending && !canEdit;
        const isHelper = currentUser?.role === "Helper" ||
          [assignedOrder?.helper, assignedOrder?.helper2, assignedOrder?.helper3, r.helper]
            .some(name => String(name || "").trim().toLowerCase() === myName.trim().toLowerCase());
        return (
          <div key={r.id} style={{ background: cs.card, border: "1px solid " + (r.status === "REVISION" ? cs.yellow : r.status === "VERIFIED" ? cs.green : cs.border) + "44", borderRadius: 14, padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ fontFamily: "monospace", fontWeight: 800, color: cs.accent }}>{r.job_id}</span>
                {badge(r.status)}
                {isHelper && <span style={{ fontSize: 10, color: cs.muted, background: cs.surface, padding: "1px 7px", borderRadius: 99 }}>Helper</span>}
                {safeArr(r.editLog).length > 0 && <span style={{ fontSize: 10, color: cs.muted }}>Diedit {safeArr(r.editLog).length}x</span>}
              </div>
              <span style={{ fontSize: 11, color: cs.muted }}>{r.submitted}</span>
            </div>
            <div style={{ fontWeight: 700, color: cs.text, fontSize: 14, marginBottom: 4 }}>{r.customer}</div>
            <div style={{ fontSize: 12, color: cs.muted, marginBottom: 8 }}>{r.service} — {r.date}</div>

            {r.status === "REVISION" && (
              <div style={{ background: cs.yellow + "12", border: "1px solid " + cs.yellow + "33", borderRadius: 8, padding: "10px 14px", marginBottom: 12, fontSize: 12, color: cs.yellow }}>
                {canEdit ? "Laporan diminta revisi oleh Owner/Admin. Silakan edit dan simpan ulang." :
                  "Laporan diminta revisi. Hanya pengirim awal yang dapat mengubahnya; hubungi Admin/Owner bila perlu dialihkan."}
              </div>
            )}

            {/* Edit log visible to teknisi */}
            {safeArr(r.editLog).length > 0 && (
              <div style={{ background: cs.surface, borderRadius: 8, padding: "10px 12px", marginBottom: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: cs.muted, marginBottom: 6 }}>Riwayat Perubahan</div>
                {safeArr(r.editLog).map((log, li) => (
                  <div key={li} style={{ fontSize: 10, color: cs.muted, marginBottom: 4, display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span style={{ color: cs.accent, fontWeight: 600 }}>{log.by}</span>
                    <span>{log.at}</span>
                    <span>ubah {log.field}:</span>
                    <span style={{ color: cs.red, textDecoration: "line-through" }}>{log.old}</span>
                    <span>→</span>
                    <span style={{ color: cs.green, fontWeight: 600 }}>{log.new}</span>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: "flex", gap: 8 }}>
              {isPending && (() => {
                // Cek apakah teknisi lain sudah mengisi laporan untuk job ini
                const jobReport = laporanReports.find(lr => lr.job_id === r.job_id && lr.status !== "PENDING");
                if (jobReport && jobReport.teknisi !== myName) {
                  return (
                    <div style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 8, padding: "8px 14px", fontSize: 12, color: cs.muted }}>
                      🔒 Laporan sudah diisi oleh <b style={{ color: cs.accent }}>{jobReport.teknisi}</b>
                    </div>
                  );
                }
                const srcOrder = ordersData.find(o => o.id === r.job_id) || { id: r.job_id, customer: r.customer, service: r.service, date: r.date, teknisi: r.teknisi, helper: r.helper, units: 1 };
                if (!bapEnabled) return (
                  <button onClick={() => openLaporanModal?.(srcOrder)}
                    style={{ background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "8px 16px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                    📝 Buat Laporan
                  </button>
                );
                return (
                  <button onClick={() => openBAPModal?.(srcOrder)}
                    style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "8px 16px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                    📋 Buat BAP
                  </button>
                );
              })()}
              {isReadOnly && (
                <div style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 8, padding: "8px 14px", fontSize: 12, color: cs.muted, display: "flex", alignItems: "center", gap: 6 }}>
                  🔒 {r.status === "VERIFIED" ? "Laporan sudah diverifikasi dan terkunci." :
                    r.status === "REVISION" ? "Hanya pengirim awal yang dapat mengerjakan revisi ini." :
                      "Laporan terkunci setelah dikirim. Perubahan perlu revisi dari Owner/Admin."}
                </div>
              )}
              {canEdit && (
                <>
                  {/* Tulis Ulang — buka form laporan dari awal, hapus data lama */}
                  <button onClick={() => {
                    const srcOrder = ordersData.find(o => o.id === r.job_id) || {
                      id: r.job_id, customer: r.customer, service: r.service,
                      type: r.type || "AC Split 0.5-1PK", units: r.total_units || (r.units || []).length || 1,
                      teknisi: r.teknisi, helper: r.helper, date: r.date, time: r.time || "09:00"
                    };
                    openLaporanModal({ ...srcOrder, _rewriteId: r.id });
                  }}
                    style={{ background: cs.yellow + "22", border: "1px solid " + cs.yellow + "44", color: cs.yellow, padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                    🔄 Tulis Ulang
                  </button>
                  {/* Edit biasa — edit catatan/rekomendasi saja */}
                  <button onClick={() => {
                    const mats = JSON.parse(JSON.stringify(r.materials || []));
                    // ✨ PHASE 2: Load barang items separately from existing laporan
                    const barangFromMats = mats.filter(m => m.keterangan === "barang").map(b => ({
                      id: Date.now() + Math.random(),
                      nama: b.nama,
                      jumlah: b.jumlah,
                      satuan: b.satuan || "pcs",
                      harga_satuan: b.harga_satuan || 0,
                      _isManual: false
                    }));
                    setLaporanBarangItems(barangFromMats);
                    setEditLaporanForm({ rekomendasi: r.rekomendasi || "", catatan_global: r.catatan_global || r.catatan || "", editUnits: JSON.parse(JSON.stringify(r.units || [])), editJasaItems: mats.filter(m => m.keterangan === "jasa"), editMatItems: mats.filter(m => m.keterangan !== "jasa" && m.keterangan !== "barang") });
                    // ✨ Load repair type from existing invoice
                    const existInvForEdit = invoicesData.find(i => i.job_id === r.job_id);
                    setEditRepairType(existInvForEdit?.repair_gratis || "berbayar");
                    setEditGratisAlasan("");
                    setActiveEditUnitIdx(0);
                    setEditPhotoMode(false); // Reset photo mode
                    setEditLaporanFotos([]); // Clear any previous photo uploads
                    setEditStockMats([]); // Clear stock-linked material picker
                    // ── Install: rebuild laporanInstallItems from existing materials ──
                    if (r.service === "Install") {
                      const installMap = {};
                      (r.materials || []).forEach(mat => {
                        const ii = findInstallItemForMaterial(mat);
                        if (ii) installMap[ii.key] = String(mat.jumlah || 0);
                      });
                      setLaporanInstallItems(installMap);
                    }
                    setSelectedLaporan(r); setEditLaporanMode(true); setModalLaporanDetail(true);
                  }}
                    style={{ background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                    ✏️ Edit
                  </button>
                </>
              )}
              {!isPending && (
                <button onClick={() => { setSelectedLaporan(r); setEditLaporanMode(false); setModalLaporanDetail(true); }}
                  style={{ background: cs.surface, border: "1px solid " + cs.border, color: cs.muted, padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>
                  Lihat Detail
                </button>
              )}
              {!isPending && downloadServiceReportPDF && (
                <button onClick={() => {
                  const relInv = invoicesData.find(i => i.job_id === r.job_id) || {};
                  downloadServiceReportPDF(r, relInv);
                }}
                  style={{ background: "#1e3a5f22", border: "1px solid #1e3a5f44", color: "#93c5fd", padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                  📋 Report Card
                </button>
              )}
            </div>
          </div>
        );
      })
    }
  </div>
);
}

export default memo(MyReportView);
