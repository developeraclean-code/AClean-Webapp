import { FilterPanel } from "../components/WorkspaceUI.jsx";
import { memo, useState, useEffect, useCallback, useRef } from "react";
import { cs } from "../theme/cs.js";
import { fetchDeletedAudit } from "../data/reads.js";
import { manageDeletedAudit } from "../data/writes.js";

const PAGE_SIZE = 25;

const HIGH_RISK_ACTIONS = [
  "ADMIN_EDIT_GRATIS_APPROVED",
  "INVOICE_DELETED",
  "REPAIR_GRATIS_REJECTED",
  "INVOICE_EDITED",
];

function fmtRupiah(v) {
  if (v == null) return "-";
  const n = Number(v);
  if (isNaN(n)) return String(v);
  return "Rp " + n.toLocaleString("id-ID");
}

function fmtDate(str) {
  if (!str) return "-";
  return new Date(str).toLocaleString("id-ID", {
    day: "2-digit", month: "2-digit", year: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

// Parse reason dari changed_by format "Nama::REASON"
function parseReason(changedBy) {
  if (!changedBy) return null;
  const i = changedBy.indexOf("::");
  return i !== -1 ? changedBy.slice(i + 2) : null;
}

function parseUserName(changedBy) {
  if (!changedBy) return changedBy;
  const i = changedBy.indexOf("::");
  return i !== -1 ? changedBy.slice(0, i) : changedBy;
}

const REASON_META = {
  TEKNISI_REWRITE_LAPORAN: { label: "Teknisi tulis ulang laporan", color: "#38bdf8", risk: false },
  ADMIN_EDIT_LAPORAN:      { label: "Admin edit laporan",          color: "#a78bfa", risk: false },
  ADMIN_EDIT_GRATIS:       { label: "Admin ubah ke Gratis",        color: "#f59e0b", risk: true  },
  REPAIR_GRATIS_REJECTED:  { label: "Gratis ditolak Owner",        color: "#f59e0b", risk: true  },
  OWNER_HAPUS_MANUAL:      { label: "Owner hapus manual",          color: "#ef4444", risk: true  },
  LAPORAN_DIHAPUS:         { label: "Laporan dihapus",             color: "#ef4444", risk: true  },
  MANUAL_DELETE:           { label: "Hapus manual",                color: "#ef4444", risk: true  },
};

function ReasonBadge({ reason, C }) {
  const meta = REASON_META[reason];
  if (!meta) return <span style={{ color: C.muted, fontSize: 11 }}>{reason || "-"}</span>;
  return (
    <span style={{
      fontSize: 10, padding: "2px 8px", borderRadius: 4, whiteSpace: "nowrap",
      background: meta.color + "22", color: meta.color,
      border: "1px solid " + meta.color + "44", fontWeight: 700,
    }}>{meta.label}</span>
  );
}

// Parse "Customer: Nama | ..." format dari detail string
function parseCustomerFromDetail(detail) {
  if (!detail) return null;
  const m = detail.match(/Customer:\s*([^|]+)/i);
  return m ? m[1].trim() : null;
}

// Parse invoice ID dari detail string
function parseInvoiceFromDetail(detail) {
  if (!detail) return null;
  const m = detail.match(/Invoice\s+(INV-[^\s|]+)/i);
  return m ? m[1].trim() : null;
}

// Parse alasan dari detail string
function parseAlasanFromDetail(detail) {
  if (!detail) return null;
  const m = detail.match(/Alasan:\s*(.+)$/i);
  return m ? m[1].trim() : null;
}

function SnapshotModal({ row, onClose }) {
  if (!row) return null;
  const data = row.before_data || row.after_data || {};
  const C = cs;
  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.8)", zIndex: 9999,
      display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: C.bg, border: "1px solid " + C.border, borderRadius: 14,
        maxWidth: 680, width: "100%", maxHeight: "88vh", overflow: "auto", padding: 22,
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 800, color: C.red }}>🗑 Snapshot Data Sebelum Dihapus</div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>
              Invoice ID: {row.row_id} · Dihapus: {fmtDate(row.changed_at)} · Oleh: {row.changed_by || "-"}
            </div>
          </div>
          <button onClick={onClose} style={{
            background: "transparent", border: "1px solid " + C.border, color: C.text,
            padding: "6px 14px", borderRadius: 8, cursor: "pointer", fontSize: 13,
          }}>Tutup</button>
        </div>

        <div style={{ background: C.surface, borderRadius: 10, padding: "14px 18px", marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.red, marginBottom: 10 }}>Data Invoice (sebelum dihapus)</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 20px" }}>
            {[
              ["No. Invoice", data.invoice_number || data.id],
              ["Pelanggan", data.customer || data.customer_name],
              ["Total", fmtRupiah(data.total)],
              ["Status", data.status],
              ["Tipe Repair", data.repair_type],
              ["Teknisi", data.teknisi_name || data.technician_name],
              ["Dibuat", fmtDate(data.created_at)],
              ["Catatan", data.notes],
            ].map(([label, val]) => (
              <div key={label} style={{ borderBottom: "1px solid " + C.border, paddingBottom: 6 }}>
                <div style={{ fontSize: 10, color: C.muted, marginBottom: 2 }}>{label}</div>
                <div style={{ fontSize: 12, color: C.text, fontWeight: 600 }}>{val ?? <span style={{ color: C.muted }}>∅</span>}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, marginBottom: 8 }}>Raw Data Lengkap</div>
        <pre style={{
          background: C.surface, border: "1px solid " + C.border, borderRadius: 8,
          padding: 14, fontSize: 10, color: C.muted, overflow: "auto", maxHeight: 300,
          fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-all",
        }}>
          {JSON.stringify(data, null, 2)}
        </pre>
      </div>
    </div>
  );
}

function GratisDetailModal({ log, onClose }) {
  if (!log) return null;
  const C = cs;
  const customer = parseCustomerFromDetail(log.detail);
  const invoiceId = parseInvoiceFromDetail(log.detail);
  const alasan = parseAlasanFromDetail(log.detail);
  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.8)", zIndex: 9999,
      display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: C.bg, border: "1px solid " + C.border, borderRadius: 14,
        maxWidth: 520, width: "100%", padding: 22,
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: C.yellow }}>⚠ Detail Aksi High-Risk</div>
          <button onClick={onClose} style={{
            background: "transparent", border: "1px solid " + C.border, color: C.text,
            padding: "6px 14px", borderRadius: 8, cursor: "pointer", fontSize: 13,
          }}>Tutup</button>
        </div>
        <div style={{ display: "grid", gap: 8 }}>
          {[
            ["Waktu", fmtDate(log.created_at)],
            ["Admin / User", log.user_name || "-"],
            ["Action", log.action],
            ["Invoice ID", invoiceId || "-"],
            ["Pelanggan", customer || "-"],
            ["Alasan", alasan || "-"],
            ["Status Log", log.status],
            ["Detail Lengkap", log.detail],
          ].map(([label, val]) => (
            <div key={label} style={{
              background: C.surface, borderRadius: 8, padding: "10px 14px",
              display: "grid", gridTemplateColumns: "130px 1fr", gap: 8, alignItems: "start",
            }}>
              <span style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>{label}</span>
              <span style={{ fontSize: 12, color: label === "Alasan" ? C.yellow : C.text, wordBreak: "break-word" }}>{val}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const selectStyle = {
  background: cs.card, border: "1px solid " + cs.border, borderRadius: 8,
  color: cs.text, padding: "5px 10px", fontSize: 12, cursor: "pointer",
};

function DeletedAuditView({ supabase, currentUser, showNotif, setOrdersData, setInvoicesData }) {
  const [tab, setTab] = useState("deleted"); // "deleted" | "orders_deleted" | "gratis" | "highrisk"
  const isOwner = currentUser?.role === "Owner";
  const [pageRows, setPageRows] = useState([]);
  const [counts, setCounts] = useState({ deleted: 0, orders_deleted: 0, gratis: 0, highrisk: 0 });
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [restoring, setRestoring] = useState(null);
  const [archived, setArchived] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [reasonFilter, setReasonFilter] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [page, setPage] = useState(1);
  const [snapshotRow, setSnapshotRow] = useState(null);
  const [detailLog, setDetailLog] = useState(null);
  const [selected, setSelected] = useState([]);
  const [pendingAction, setPendingAction] = useState(null);
  const [confirmation, setConfirmation] = useState("");
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const mutationLock = useRef(false);
  const C = cs;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const curPage = page;
  const deletedCount = counts.deleted;
  const deletedOrdersCount = counts.orders_deleted;
  const gratisCount = counts.gratis;
  const highRiskCount = counts.highrisk;

  const loadData = useCallback(async () => {
    const request = ++generation.current;
    if (!isOwner) return;
    setLoading(true); setError(null); setSelected([]);
    try {
      if (dateFrom && dateTo && dateFrom > dateTo) throw new Error("Tanggal mulai harus sebelum tanggal akhir.");
      const { data, error: readError } = await fetchDeletedAudit(supabase, {
        p_kind: tab, p_archived: archived, p_from: dateFrom || null, p_to: dateTo || null,
        p_customer: customerSearch.trim(), p_actor: userFilter.trim(),
        p_action: actionFilter, p_reason: reasonFilter, p_page: page,
      });
      if (readError) throw readError;
      if (!data || !Array.isArray(data.rows) || !data.counts || !Number.isSafeInteger(data.total)) {
        throw new Error("Respons audit tidak lengkap.");
      }
      if (request !== generation.current) return;
      if (page > 1 && data.total <= (page - 1) * PAGE_SIZE) {
        setPage(Math.max(1, Math.ceil(data.total / PAGE_SIZE))); return;
      }
      setPageRows(data.rows); setTotal(data.total); setCounts(data.counts);
    } catch (e) {
      if (request !== generation.current) return;
      setPageRows([]); setTotal(0); setCounts({ deleted: 0, orders_deleted: 0, gratis: 0, highrisk: 0 });
      setError(e.code === "PGRST202"
        ? "Fitur pengelolaan audit belum siap. Migrasi database 273 perlu diterapkan sebelum halaman ini digunakan."
        : e.message || "Gagal memuat audit.");
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [supabase, isOwner, tab, archived, dateFrom, dateTo, customerSearch, userFilter, actionFilter, reasonFilter, page]);

  useEffect(() => {
    // Invalidate immediately: a late response must not enable deletion of stale rows.
    ++generation.current; setSelected([]); setLoading(true);
    const timer = setTimeout(loadData, 250);
    return () => { clearTimeout(timer); ++generation.current; };
  }, [loadData]);

  const resetFilters = () => {
    setDateFrom(""); setDateTo(""); setUserFilter(""); setActionFilter("");
    setReasonFilter(""); setCustomerSearch(""); setPage(1);
  };
  const changeTab = t => { setTab(t); setSelected([]); resetFilters(); };
  const tabStyle = t => ({
    padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer",
    border: "1px solid " + (tab === t ? C.accent : C.border),
    background: tab === t ? C.accent + "22" : C.surface, color: tab === t ? C.accent : C.muted,
  });
  const toggleSelected = id => setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const selectionProps = { selected, onSelect: toggleSelected };
  const openAction = operation => {
    if (loading || busy || restoring || !selected.length) return;
    setPendingAction({ p_operation: operation, p_source: ["deleted", "orders_deleted"].includes(tab) ? "audit_log" : "agent_logs",
      p_ids: [...selected], p_request_id: crypto.randomUUID() });
    setConfirmation(""); setActionError(null);
  };
  const runAction = async () => {
    if (!pendingAction || mutationLock.current) return;
    mutationLock.current = true; setBusy(true); setActionError(null);
    try {
      const { data, error: writeError } = await manageDeletedAudit(supabase, {
        ...pendingAction, p_confirmation: confirmation,
      });
      if (writeError) throw writeError;
      if (data?.affected !== pendingAction.p_ids.length) throw new Error("Jumlah hasil belum terkonfirmasi. Refresh untuk memeriksa hasil.");
      const verb = pendingAction.p_operation === "delete" ? "dihapus permanen"
        : pendingAction.p_operation === "archive" ? "ditandai diperiksa dan diarsipkan" : "dikembalikan ke daftar aktif";
      showNotif?.(`✅ ${data.affected} entri audit ${verb}.`);
      setPendingAction(null); setSelected([]); setSnapshotRow(null); setDetailLog(null);
      await loadData();
    } catch (e) {
      setActionError((e.message || "Tindakan gagal.") + " Tidak ada pengulangan otomatis. Bila respons terputus, periksa lewat Refresh atau coba kembali dengan pilihan yang sama.");
    } finally {
      mutationLock.current = false; setBusy(false);
    }
  };

  const restore = async (row, table, updateRows) => {
    if (!isOwner || mutationLock.current || restoring || busy || loading) return;
    const d = row.before_data;
    if (!d?.id) { showNotif?.("❌ Data tidak lengkap untuk restore"); return; }
    mutationLock.current = true; setRestoring(row.id);
    try {
      const { error: restoreError } = await supabase.from(table).insert(d);
      if (restoreError) throw restoreError;
      updateRows?.(prev => [d, ...prev]);
      showNotif?.(`✅ ${d.id} berhasil di-restore`);
    } catch (e) {
      showNotif?.(e.code === "23505" ? `⚠️ ${d.id} sudah ada (mungkin sudah di-restore)` : `❌ Gagal restore: ${e.message}`);
    } finally { mutationLock.current = false; setRestoring(null); }
  };
  const handleRestoreInvoice = row => restore(row, "invoices", setInvoicesData);
  const handleRestoreOrder = row => restore(row, "orders", setOrdersData);
  if (!isOwner) return <div role="alert">Hanya Owner dapat membuka Deleted Audit.</div>;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {snapshotRow && <SnapshotModal row={snapshotRow} onClose={() => setSnapshotRow(null)} />}
      {detailLog && <GratisDetailModal log={detailLog} onClose={() => setDetailLog(null)} />}

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 18, color: C.text }}>🗑 Deleted & High-Risk Audit</div>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>
            Tinjau riwayat, arsipkan yang sudah diperiksa, lalu hapus permanen bila tidak diperlukan. Ini data database, bukan cache browser.
          </div>
        </div>
        <button onClick={loadData} disabled={loading || busy || Boolean(restoring)} style={{
          padding: "8px 16px", borderRadius: 8, border: "1px solid " + C.border,
          background: C.card, color: loading ? C.muted : C.text, cursor: loading ? "not-allowed" : "pointer",
          fontSize: 12, fontWeight: 600,
        }}>
          {loading ? "Memuat..." : "⟳ Refresh"}
        </button>
      </div>

      {/* Stats Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))", gap: 10 }}>
        {[
          { label: "Invoice Dihapus", value: deletedCount, color: C.red, icon: "🗑" },
          { label: "Order Dihapus", value: deletedOrdersCount, color: C.red, icon: "📋" },
          { label: "Edit Gratis (WARNING)", value: gratisCount, color: C.yellow, icon: "⚠" },
          { label: "Total High-Risk Actions", value: highRiskCount, color: C.accent, icon: "🔴" },
        ].map(({ label, value, color, icon }) => (
          <div key={label} style={{
            background: C.card, border: "1px solid " + color + "44", borderRadius: 12,
            padding: "14px 18px",
          }}>
            <div style={{ fontSize: 22, fontWeight: 800, color }}>{icon} {value}</div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>{label}</div>
          </div>
        ))}
      </div>

      {isOwner && (
        <div style={{ fontSize: 11, color: "#f97316", background: "#f9731610", border: "1px solid #f9731633", borderRadius: 8, padding: "6px 12px" }}>
          Arsip mempertahankan snapshot untuk Restore dan tidak mengurangi penyimpanan. Hapus permanen hanya tersedia di Arsip; snapshot yang dihapus tidak bisa dipulihkan lewat halaman ini. Retensi otomatis tetap berlaku.
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button disabled={busy || Boolean(restoring)} style={tabStyle("deleted")} onClick={() => changeTab("deleted")}>
          🗑 Invoice Dihapus ({deletedCount})
        </button>
        <button disabled={busy || Boolean(restoring)} style={tabStyle("orders_deleted")} onClick={() => changeTab("orders_deleted")}>
          📋 Order Dihapus ({deletedOrdersCount})
        </button>
        <button disabled={busy || Boolean(restoring)} style={tabStyle("gratis")} onClick={() => changeTab("gratis")}>
          ⚠ Edit Gratis ({gratisCount})
        </button>
        <button disabled={busy || Boolean(restoring)} style={tabStyle("highrisk")} onClick={() => changeTab("highrisk")}>
          🔴 Semua High-Risk ({highRiskCount})
        </button>
      </div>

      <fieldset disabled={busy || Boolean(restoring)} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <FilterPanel title="Cari & filter audit" description="Hitungan dan pencarian mencakup seluruh data, dengan 25 entri per halaman." onReset={resetFilters}>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
            <label>Status<br /><select aria-label="Status audit" value={archived ? "archived" : "active"} onChange={e => { setArchived(e.target.value === "archived"); setPage(1); }} style={selectStyle}>
              <option value="active">Belum diperiksa</option><option value="archived">Arsip / sudah diperiksa</option>
            </select></label>
            <label>Dari tanggal (WIB)<br /><input aria-label="Dari tanggal" type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPage(1); }} style={selectStyle} /></label>
            <label>Sampai tanggal (WIB)<br /><input aria-label="Sampai tanggal" type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPage(1); }} style={selectStyle} /></label>
            <label>User<br /><input aria-label="Cari user" value={userFilter} onChange={e => { setUserFilter(e.target.value); setPage(1); }} placeholder="Cari user..." style={{ ...selectStyle, width: 140 }} /></label>
            <label>Customer<br /><input aria-label="Cari customer" value={customerSearch} onChange={e => { setCustomerSearch(e.target.value); setPage(1); }} placeholder="Cari nama..." style={{ ...selectStyle, width: 160 }} /></label>
            {tab === "deleted" && <label>Penyebab<br /><select aria-label="Penyebab" value={reasonFilter} onChange={e => { setReasonFilter(e.target.value); setPage(1); }} style={selectStyle}>
              <option value="">Semua</option>{Object.entries(REASON_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
            </select></label>}
            {tab === "highrisk" && <label>Action<br /><select aria-label="Action" value={actionFilter} onChange={e => { setActionFilter(e.target.value); setPage(1); }} style={selectStyle}>
              <option value="">Semua</option>{HIGH_RISK_ACTIONS.map(action => <option key={action}>{action}</option>)}
            </select></label>}
          </div>
        </FilterPanel>
      </fieldset>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", color: C.muted, fontSize: 12 }}>
        <span>{loading ? "Memuat..." : `${total} entri ditemukan`} · {selected.length} dipilih</span>
        <button disabled={loading || busy || Boolean(restoring) || !pageRows.length} style={selectStyle}
          onClick={() => setSelected(selected.length === pageRows.length ? [] : pageRows.map(r => r.id))}>
          {selected.length && selected.length === pageRows.length ? "Batal pilih halaman" : "Pilih halaman ini"}
        </button>
        {!archived ? <button disabled={!selected.length || loading || busy || Boolean(restoring)} style={selectStyle} onClick={() => openAction("archive")}>Sudah diperiksa / Arsipkan</button>
          : <><button disabled={!selected.length || loading || busy || Boolean(restoring)} style={selectStyle} onClick={() => openAction("unarchive")}>Kembalikan ke aktif</button>
            <button disabled={!selected.length || loading || busy || Boolean(restoring)} style={{ ...selectStyle, color: C.red }} onClick={() => openAction("delete")}>Hapus permanen</button></>}
      </div>
      {pendingAction && <div style={{ position: "fixed", inset: 0, background: "#000b", zIndex: 10000, display: "grid", placeItems: "center", padding: 16 }}>
        <div role="dialog" aria-modal="true" aria-label="Konfirmasi pengelolaan audit" style={{ background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: 14, padding: 24, maxWidth: 520, width: "100%", boxSizing: "border-box", maxHeight: "90vh", overflowY: "auto" }}>
          <h3>{pendingAction.p_operation === "delete" ? "Hapus audit permanen" : pendingAction.p_operation === "archive" ? "Tandai sudah diperiksa" : "Kembalikan audit ke aktif"}</h3>
          <p>{pendingAction.p_ids.length} entri audit yang dipilih pada halaman ini akan {pendingAction.p_operation === "delete" ? "dihapus permanen" : pendingAction.p_operation === "archive" ? "diarsipkan" : "dikembalikan ke daftar aktif"}.</p>
          <p>Invoice, order, pembayaran, dan file foto asli tidak ikut dihapus.</p>
          {pendingAction.p_operation === "delete" && <><p style={{ color: C.yellow }}>Snapshot ini tidak bisa lagi digunakan untuk Restore. Salinan backup yang sudah ada mengikuti jadwal retensinya sendiri.</p>
            <label>Ketik HAPUS {pendingAction.p_ids.length}<input autoFocus aria-label="Konfirmasi hapus" disabled={busy} value={confirmation} onChange={e => setConfirmation(e.target.value)} style={{ ...selectStyle, display: "block", margin: "8px 0", width: "100%", boxSizing: "border-box" }} /></label></>}
          {actionError && <p role="alert" style={{ color: C.red }}>{actionError}</p>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 20 }}>
            <button disabled={busy} style={selectStyle} onClick={() => setPendingAction(null)}>Batal</button>
            <button disabled={busy || (pendingAction.p_operation === "delete" && confirmation !== `HAPUS ${pendingAction.p_ids.length}`)} style={{ ...selectStyle, color: pendingAction.p_operation === "delete" ? C.red : C.green }} onClick={runAction}>
              {busy ? "Memproses..." : "Konfirmasi"}
            </button>
          </div>
        </div>
      </div>}

      {error && (
        <div style={{ background: C.red + "15", border: "1px solid " + C.red + "44", borderRadius: 10, padding: "12px 16px", color: C.red, fontSize: 12 }}>
          Error: {error}
        </div>
      )}

      {/* Table */}
      <div style={{ background: C.card, border: "1px solid " + C.border, borderRadius: 14, overflow: "hidden", overflowX: "auto" }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: "center", color: C.muted, fontSize: 13 }}>Memuat data audit...</div>
        ) : pageRows.length === 0 ? (
          <div style={{ padding: 40, textAlign: "center", color: C.muted, fontSize: 13 }}>
            Tidak ada data untuk filter ini.
          </div>
        ) : tab === "deleted" ? (
          <DeletedTable rows={pageRows} onViewSnapshot={setSnapshotRow} C={C}
            isOwner={isOwner && !busy} onRestore={handleRestoreInvoice} restoring={restoring} {...selectionProps} />
        ) : tab === "orders_deleted" ? (
          <DeletedOrdersTable rows={pageRows} onViewSnapshot={setSnapshotRow} C={C}
            isOwner={isOwner && !busy} onRestore={handleRestoreOrder} restoring={restoring} {...selectionProps} />
        ) : (
          <HighRiskTable rows={pageRows} onViewDetail={setDetailLog} isGratis={tab === "gratis"} C={C} {...selectionProps} />
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "8px 0" }}>
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={curPage === 1 || loading || busy || Boolean(restoring)}
            style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + C.border, background: curPage === 1 ? C.surface : C.card, color: curPage === 1 ? C.muted : C.text, cursor: curPage === 1 ? "not-allowed" : "pointer", fontSize: 12 }}>← Prev</button>
          <span style={{ fontSize: 12, color: C.text }}>Hal {curPage}/{totalPages}</span>
          <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={curPage === totalPages || loading || busy || Boolean(restoring)}
            style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + C.border, background: curPage === totalPages ? C.surface : C.card, color: curPage === totalPages ? C.muted : C.text, cursor: curPage === totalPages ? "not-allowed" : "pointer", fontSize: 12 }}>Next →</button>
          <span style={{ fontSize: 11, color: C.muted }}>{total} total</span>
        </div>
      )}

      <div style={{ fontSize: 10, color: C.muted, textAlign: "center", paddingBottom: 8 }}>
        Data audit mengikuti retensi database. Pengarsipan dan hapus permanen hanya untuk Owner aktif; setiap tindakan dicatat. Menghapus audit tidak otomatis mengecilkan file database di disk.
      </div>
    </div>
  );
}

function DeletedTable({ rows, onViewSnapshot, C, isOwner, onRestore, restoring, selected, onSelect }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
      <thead>
        <tr style={{ background: C.surface }}>
          <th style={{ padding: 10 }}>Pilih</th>
          {["Waktu Hapus", "Penyebab", "Invoice ID", "Pelanggan", "Total", "Status Lama", "Oleh", "Aksi"].map(h => (
            <th key={h} style={{ padding: "10px 14px", textAlign: "left", color: C.muted, fontWeight: 600, fontSize: 11, borderBottom: "1px solid " + C.border, whiteSpace: "nowrap" }}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => {
          const d = row.before_data || {};
          const reason = parseReason(row.changed_by);
          const userName = parseUserName(row.changed_by);
          const meta = REASON_META[reason];
          const isRisky = meta?.risk ?? true;
          const isRestoring = restoring === row.id;
          return (
            <tr key={row.id} style={{
              borderBottom: "1px solid " + C.border,
              background: i % 2 === 0 ? "transparent" : C.surface + "44",
            }}>
              <td style={{ padding: 10 }}><input type="checkbox" aria-label={`Pilih audit ${row.id}`} checked={selected.includes(row.id)} onChange={() => onSelect(row.id)} /></td>
              <td style={{ padding: "10px 14px", color: C.muted, whiteSpace: "nowrap", fontSize: 11 }}>{fmtDate(row.changed_at)}</td>
              <td style={{ padding: "10px 14px" }}><ReasonBadge reason={reason} C={C} /></td>
              <td style={{ padding: "10px 14px", fontFamily: "monospace", color: C.accent, fontSize: 11, whiteSpace: "nowrap" }}>{d.invoice_number || row.row_id}</td>
              <td style={{ padding: "10px 14px", color: C.text, fontWeight: 600 }}>{d.customer || d.customer_name || <span style={{ color: C.muted }}>-</span>}</td>
              <td style={{ padding: "10px 14px", color: isRisky ? C.red : C.green, fontWeight: 700, whiteSpace: "nowrap" }}>{fmtRupiah(d.total)}</td>
              <td style={{ padding: "10px 14px" }}>
                <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 4, background: C.yellow + "22", color: C.yellow, border: "1px solid " + C.yellow + "44", fontFamily: "monospace", fontWeight: 700 }}>{d.status || "-"}</span>
              </td>
              <td style={{ padding: "10px 14px", color: isRisky ? C.red : C.muted, fontWeight: isRisky ? 600 : 400 }}>{userName || "system"}</td>
              <td style={{ padding: "10px 14px", display: "flex", gap: 6, whiteSpace: "nowrap" }}>
                <button onClick={() => onViewSnapshot(row)} style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid " + C.border, background: C.surface, color: C.muted, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>Lihat</button>
                {isOwner && (
                  <button onClick={() => onRestore(row)} disabled={isRestoring} style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #22c55e66", background: isRestoring ? C.surface : "#22c55e18", color: isRestoring ? C.muted : "#22c55e", cursor: isRestoring ? "not-allowed" : "pointer", fontSize: 11, fontWeight: 700 }}>
                    {isRestoring ? "..." : "↩ Restore"}
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function DeletedOrdersTable({ rows, onViewSnapshot, C, isOwner, onRestore, restoring, selected, onSelect }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
      <thead>
        <tr style={{ background: C.surface }}>
          <th style={{ padding: 10 }}>Pilih</th>
          {["Waktu Hapus", "Order ID", "Pelanggan", "Service", "Tanggal", "Status Lama", "Dihapus Oleh", "Aksi"].map(h => (
            <th key={h} style={{ padding: "10px 14px", textAlign: "left", color: C.muted, fontWeight: 600, fontSize: 11, borderBottom: "1px solid " + C.border, whiteSpace: "nowrap" }}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => {
          const d = row.before_data || {};
          const userName = parseUserName(row.changed_by);
          const isRestoring = restoring === row.id;
          return (
            <tr key={row.id} style={{ borderBottom: "1px solid " + C.border, background: i % 2 === 0 ? "transparent" : C.surface + "44" }}>
              <td style={{ padding: 10 }}><input type="checkbox" aria-label={`Pilih audit ${row.id}`} checked={selected.includes(row.id)} onChange={() => onSelect(row.id)} /></td>
              <td style={{ padding: "10px 14px", color: C.muted, whiteSpace: "nowrap", fontSize: 11 }}>{fmtDate(row.changed_at)}</td>
              <td style={{ padding: "10px 14px", fontFamily: "monospace", color: C.accent, fontSize: 11 }}>{row.row_id}</td>
              <td style={{ padding: "10px 14px", color: C.text, fontWeight: 600 }}>{d.customer || "-"}</td>
              <td style={{ padding: "10px 14px", color: C.muted }}>{d.service}{d.type ? " - " + d.type : ""}</td>
              <td style={{ padding: "10px 14px", color: C.muted, whiteSpace: "nowrap" }}>{d.date || "-"}</td>
              <td style={{ padding: "10px 14px" }}>
                <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 4, background: C.red + "22", color: C.red, border: "1px solid " + C.red + "44", fontFamily: "monospace", fontWeight: 700 }}>{d.status || "-"}</span>
              </td>
              <td style={{ padding: "10px 14px", color: C.muted }}>{userName || "system"}</td>
              <td style={{ padding: "10px 14px", display: "flex", gap: 6, whiteSpace: "nowrap" }}>
                <button onClick={() => onViewSnapshot(row)} style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid " + C.border, background: C.surface, color: C.muted, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>Lihat</button>
                {isOwner && (
                  <button onClick={() => onRestore(row)} disabled={isRestoring} style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #22c55e66", background: isRestoring ? C.surface : "#22c55e18", color: isRestoring ? C.muted : "#22c55e", cursor: isRestoring ? "not-allowed" : "pointer", fontSize: 11, fontWeight: 700 }}>
                    {isRestoring ? "..." : "↩ Restore"}
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function HighRiskTable({ rows, onViewDetail, isGratis, C, selected, onSelect }) {
  const actionColor = (action) => {
    if (action === "INVOICE_DELETED") return C.red;
    if (action === "ADMIN_EDIT_GRATIS_APPROVED") return C.yellow;
    if (action === "REPAIR_GRATIS_REJECTED") return C.muted;
    return C.accent;
  };

  const headers = isGratis
    ? ["Waktu", "Invoice ID", "Pelanggan", "Alasan", "Admin", "Status", ""]
    : ["Waktu", "Action", "Invoice ID", "Pelanggan", "Admin", "Status", ""];

  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
      <thead>
        <tr style={{ background: C.surface }}>
          <th style={{ padding: 10 }}>Pilih</th>
          {headers.map(h => (
            <th key={h} style={{ padding: "10px 14px", textAlign: "left", color: C.muted, fontWeight: 600, fontSize: 11, borderBottom: "1px solid " + C.border, whiteSpace: "nowrap" }}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => {
          const aC = actionColor(row.action);
          const statusC = row.status === "ERROR" ? C.red : row.status === "WARNING" ? C.yellow : C.green;
          const customer = parseCustomerFromDetail(row.detail);
          const invoiceId = parseInvoiceFromDetail(row.detail);
          const alasan = parseAlasanFromDetail(row.detail);
          return (
            <tr key={row.id || i} style={{ borderBottom: "1px solid " + C.border, background: i % 2 === 0 ? "transparent" : C.surface + "44" }}>
              <td style={{ padding: 10 }}><input type="checkbox" aria-label={`Pilih audit ${row.id}`} checked={selected.includes(row.id)} onChange={() => onSelect(row.id)} /></td>
              <td style={{ padding: "10px 14px", color: C.muted, whiteSpace: "nowrap", fontSize: 11 }}>{fmtDate(row.created_at)}</td>
              {!isGratis && (
                <td style={{ padding: "10px 14px" }}>
                  <span style={{
                    fontSize: 10, padding: "2px 8px", borderRadius: 4,
                    background: aC + "22", color: aC, border: "1px solid " + aC + "44",
                    fontFamily: "monospace", fontWeight: 700, whiteSpace: "nowrap",
                  }}>{row.action}</span>
                </td>
              )}
              <td style={{ padding: "10px 14px", fontFamily: "monospace", color: C.accent, fontSize: 11, whiteSpace: "nowrap" }}>
                {invoiceId || "-"}
              </td>
              <td style={{ padding: "10px 14px", color: C.text, fontWeight: 600 }}>
                {customer || <span style={{ color: C.muted }}>-</span>}
              </td>
              {isGratis ? (
                <td style={{ padding: "10px 14px", color: C.yellow, maxWidth: 220 }}>
                  <span style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                    {alasan || <span style={{ color: C.muted }}>-</span>}
                  </span>
                </td>
              ) : null}
              <td style={{ padding: "10px 14px", color: C.text }}>{row.user_name || "-"}</td>
              <td style={{ padding: "10px 14px" }}>
                <span style={{
                  fontSize: 10, padding: "2px 6px", borderRadius: 4,
                  background: statusC + "22", color: statusC, border: "1px solid " + statusC + "44",
                  fontFamily: "monospace", fontWeight: 700,
                }}>{row.status}</span>
              </td>
              <td style={{ padding: "10px 14px" }}>
                <button onClick={() => onViewDetail(row)} style={{
                  padding: "4px 12px", borderRadius: 6, border: "1px solid " + aC + "66",
                  background: aC + "15", color: aC, cursor: "pointer", fontSize: 11, fontWeight: 600,
                  whiteSpace: "nowrap",
                }}>Detail</button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default memo(DeletedAuditView);
