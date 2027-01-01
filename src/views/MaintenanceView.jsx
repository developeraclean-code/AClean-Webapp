import qrcode from "qrcode-generator";
import { GroupedTabs } from "../components/WorkspaceUI.jsx";
import { useEffect, useState, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { cs } from "../theme/cs.js";
import { unitHealth, borosRanking, BOROS_LEVEL_GANTI, HEALTH_META } from "../lib/maintenanceHealth.js";
import { daysUntil } from "../lib/dateTime.js";
import { parseMaintenanceCsv } from "../lib/maintenanceCsv.js";
import { checkMaintenanceOrderOverlap, formatOverlapWarning } from "../lib/checkMaintenanceOrderOverlap.js";
import UnitTrendModal from "./UnitTrendModal.jsx";
import { MAINT_AC_TYPES, MAINT_AC_TYPE_LABELS, normalizeMaintenanceAcType, isVrvType, capacityPkNumber } from "../lib/maintenanceAcTypes.js";
import { maintenanceLogInvoiceLine, buildMaintenanceInvoiceQuote } from "../lib/maintenanceInvoice.js";

// Pill styles — didefinisikan di atas karena dirujuk oleh const module-level
// INV_STATUS_STYLE (TDZ: dev/esbuild eval source-order, beda dari Rollup build).
const pillGreen = { background: cs.green + "22", color: cs.green, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 };
const pillGray = { background: cs.muted + "22", color: cs.muted, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 };
const pillBlue = { background: cs.accent + "22", color: cs.accent, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 };
const pillYellow = { background: (cs.yellow || "#eab308") + "22", color: cs.yellow || "#eab308", padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 };

const QuotationModal = lazy(() => import("./QuotationModal.jsx"));
const MaintenanceDocsView = lazy(() => import("./MaintenanceDocsView.jsx"));

// ── Laporan Kesehatan Aset PDF — lazy (react-pdf berat, jangan masuk bundle utama) ──
const AssetHealthPDFModule = lazy(() =>
  Promise.all([
    import("@react-pdf/renderer"),
    import("../components/AssetHealthPDF.jsx"),
    import("../lib/maintenanceHealth.js"),
  ]).then(([renderer, pdf, mh]) => {
    const AssetHealthModal = ({ sel, units, logs, call, onClose }) => {
      const { BlobProvider } = renderer;
      const AssetHealthPDF = pdf.default;
      // Follow-up ikut dimuat supaya kandidat di PDF = kandidat di tab Statistik.
      // Tanpa ini, skor kehilangan komponen temuan (s/d +24) → dokumen ke klien
      // bisa beda rekomendasi dgn layar internal (temuan review 18 Jul 2026).
      const [fu, setFu] = useState(null); // null = masih dimuat
      const [fuErr, setFuErr] = useState(false);
      useEffect(() => {
        let alive = true;
        if (!call || !sel?.id) { setFu([]); return; }
        call("list-followups", { client_id: sel.id })
          .then(j => { if (alive) setFu(j.followups || []); })
          .catch(() => { if (alive) { setFu([]); setFuErr(true); } });
        return () => { alive = false; };
        // Deps sel?.id saja — `call` tidak stabil antar render App (lihat loadClients)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [sel?.id]);

      // Semua data PDF dihitung SEKALI per (units, logs, fu) — bukan tiap render:
      // rows sudah memuat health per unit, summary DITALLY dari rows (tanpa pass ke-2).
      const data = useMemo(() => {
        if (fu === null) return null;
        const rows = (units || []).map(u => {
          const health = mh.unitHealth(u, logs);
          const note = health.key === "SEHAT" || health.key === "NO_DATA" ? "" : health.reasons[0] || "";
          return { unit: u, health, lastService: u.last_service_date ? fmtDate(u.last_service_date) : "", note };
        }).sort((a, b) => {
          const rank = { BERMASALAH: 0, PERHATIAN: 1, SEHAT: 2, NO_DATA: 3 };
          return rank[a.health.key] - rank[b.health.key] || String(a.unit.unit_code).localeCompare(String(b.unit.unit_code));
        });
        const summary = { SEHAT: 0, PERHATIAN: 0, BERMASALAH: 0, NO_DATA: 0 };
        rows.forEach(r => { summary[r.health.key]++; });
        const kandidat = mh.borosRanking(units, logs, fu);
        const dates = (logs || []).map(l => l.service_date).filter(Boolean).sort();
        const periode = dates.length ? `${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}` : "-";
        return { rows, summary, kandidat, periode };
      }, [units, logs, fu]);

      const generatedAt = fmtDate(new Date());
      const fileName = `Kesehatan-Aset-${(sel?.name || "klien").replace(/[^a-zA-Z0-9]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.pdf`;
      // Elemen document di-memo — BlobProvider regenerasi blob tiap identitas
      // `document` berubah; tanpa memo, tiap render modal = render ulang PDF penuh.
      const doc = useMemo(() => data
        ? <AssetHealthPDF client={sel} rows={data.rows} summary={data.summary} kandidat={data.kandidat} periode={data.periode} generatedAt={generatedAt} />
        : null,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [data, sel]);

      if (!data) {
        return (
          <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "#000d", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", color: cs.muted }}>
            Memuat data temuan…
          </div>
        );
      }
      const { rows, summary, kandidat } = data;
      return (
        <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "#000d", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: cs.surface, borderRadius: 16, padding: 16, width: "100%", maxWidth: 540 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>📄 Laporan Kesehatan Aset — {sel?.name}</div>
              <button onClick={onClose} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
            </div>
            <div style={{ fontSize: 12, color: cs.muted, marginBottom: 10 }}>
              {rows.length} unit · 🟢 {summary.SEHAT} · 🟡 {summary.PERHATIAN} · 🔴 {summary.BERMASALAH} · ⚪ {summary.NO_DATA}
              {kandidat.length > 0 && ` · ${kandidat.length} rekomendasi tindakan`}
              {fuErr && <span style={{ color: cs.yellow || "#eab308" }}> · ⚠️ data temuan gagal dimuat — rekomendasi tanpa komponen follow-up</span>}
            </div>
            <BlobProvider document={doc}>
              {({ url, loading, error }) => {
                if (loading) return <div style={{ textAlign: "center", padding: 24, color: cs.muted }}>Membuat PDF…</div>;
                if (error) return <div style={{ textAlign: "center", padding: 24, color: cs.red }}>Gagal buat PDF — coba lagi / laporkan bila berulang.</div>;
                return (
                  <div style={{ display: "flex", gap: 10 }}>
                    <a href={url} target="_blank" rel="noreferrer" style={{ flex: 1, padding: "12px 0", borderRadius: 10, background: cs.accent, color: "#04121f", fontWeight: 700, fontSize: 13, textAlign: "center", textDecoration: "none" }}>🔗 Buka PDF</a>
                    <a href={url} download={fileName} style={{ flex: 1, padding: "12px 0", borderRadius: 10, background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, fontWeight: 700, fontSize: 13, textAlign: "center", textDecoration: "none" }}>⬇️ Download</a>
                  </div>
                );
              }}
            </BlobProvider>
          </div>
        </div>
      );
    };
    return { default: AssetHealthModal };
  })
);
const QuotationPDFModule = lazy(() =>
  Promise.all([
    import("./QuotationModal.jsx"),
    import("@react-pdf/renderer"),
    import("../components/QuotationPDF.jsx"),
  ]).then(([, renderer, pdf]) => ({
    default: ({ quo, appSettings, logoUrl, onClose }) => {
      const { BlobProvider } = renderer;
      const QuotationPDF = pdf.default;
      const fmt = (n) => "Rp " + (Number(n) || 0).toLocaleString("id-ID");
      return (
        <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "#000d", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: cs.surface, borderRadius: 16, padding: 16, width: "100%", maxWidth: 540 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>👁 Preview PDF — {quo.id}</div>
              <button onClick={onClose} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
            </div>
            <BlobProvider document={<QuotationPDF quo={quo} appSettings={appSettings || {}} logoUrl={logoUrl} />}>
              {({ url, loading, error }) => {
                if (loading) return <div style={{ textAlign: "center", padding: 24, color: cs.muted }}>Membuat PDF…</div>;
                if (error) return <div style={{ textAlign: "center", padding: 24, color: cs.red }}>Gagal buat PDF</div>;
                return (
                  <div style={{ display: "flex", gap: 10 }}>
                    <a href={url} target="_blank" rel="noreferrer" style={{ flex: 1, padding: "12px 0", borderRadius: 10, background: cs.accent, color: "#04121f", fontWeight: 700, fontSize: 13, textAlign: "center", textDecoration: "none" }}>🔗 Buka PDF</a>
                    <a href={url} download={`${quo.id}.pdf`} style={{ flex: 1, padding: "12px 0", borderRadius: 10, background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, fontWeight: 700, fontSize: 13, textAlign: "center", textDecoration: "none" }}>⬇️ Download</a>
                  </div>
                );
              }}
            </BlobProvider>
            <div style={{ marginTop: 10, padding: "8px 12px", background: cs.card, borderRadius: 8, fontSize: 12, color: cs.muted }}>
              Customer: <strong style={{ color: cs.text }}>{quo.customer}</strong> · Total: <strong style={{ color: cs.accent }}>{fmt(quo.total)}</strong>
            </div>
          </div>
        </div>
      );
    }
  }))
);

const PORTAL_BASE = "https://app.aclean.id/status/";
const AC_TYPES = MAINT_AC_TYPES;
const AC_TYPE_LABELS = MAINT_AC_TYPE_LABELS;
const REFRIGERANTS = ["R32", "R410A", "R22"];
const STATUSES = ["active", "baru", "perlu_perbaikan", "dalam_perbaikan", "nonaktif", "rusak", "retired"];
// Pengelompokan unit di tampilan (SMA/SMK/SMP/SD/Other). NULL/nilai lain → "Other".
const UNIT_GROUPS = ["SMA", "SMK", "SMP", "SD", "Other"];
const groupOf = (u) => (UNIT_GROUPS.includes(u.unit_group) ? u.unit_group : "Other");
// Pecah list unit jadi [ [grup, unitArr], ... ] mengikuti urutan UNIT_GROUPS; grup kosong dibuang.
const groupUnits = (list) => UNIT_GROUPS.map(g => [g, list.filter(u => groupOf(u) === g)]).filter(([, arr]) => arr.length);
const SERVICE_TYPES_LOG = ["Cuci Rutin", "Cuci Besar", "Perbaikan", "Isi Freon", "Ganti Sparepart", "Instalasi", "Cek & Check-Up", "Lainnya"];
const SERVICE_CATEGORY_LABELS = { cuci_rutin: "Cuci Rutin", inspeksi: "Inspeksi", perbaikan: "Perbaikan", pengecekan: "Cek Saja" };
const MATERIAL_UNITS = ["kg", "gram", "liter", "pcs", "meter", "set"];

function fmtRp(n) { return n == null ? "—" : "Rp " + Number(n).toLocaleString("id-ID"); }
function intervalLabel(m) {
  if (m == null || m === "") return "—";
  const n = Number(m);
  if (n === 0.5) return "2 minggu";
  if (n === 1.5) return "6 minggu";
  if (Number.isInteger(n)) return n + " bulan";
  return n + " bulan";
}
function fmtDate(d) { if (!d) return "—"; try { return new Date(d).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }); } catch { return d; } }

// Generator id order PENDING — SATU sumber (sebelumnya literal yang sama dicopy di
// 3 titik file ini + src/lib/createOrder.js; ubah skema id = ubah di sini saja).
function newJobId() {
  return "JOB-" + Date.now().toString(36).toUpperCase().slice(-6) + "-" + Math.random().toString(36).slice(2, 5).toUpperCase();
}

function statusPill(s) {
  const map = {
    active:          [cs.green,              "Aktif"],
    baru:            [cs.accent,             "AC Baru"],
    perlu_perbaikan: [cs.red,                "Perlu Perbaikan"],
    dalam_perbaikan: [cs.yellow || "#eab308","Dikerjakan"],
    nonaktif:        [cs.muted,              "Nonaktif"],
    rusak:           [cs.red,                "Rusak"],
    retired:         [cs.muted,              "Retired"],
  };
  const [c, l] = map[s] || [cs.muted, s];
  return <span style={{ background: c + "22", color: c, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 }}>{l}</span>;
}

// daysUntil dipindah ke src/lib/dateTime.js (dipakai bareng MaintUnitPickerStep) —
// diimpor di atas, definisi lokal dihapus supaya tidak ada dua sumber kebenaran.

export default function MaintenanceView({
  monitorFocus = null,
  currentUser, apiFetch, showNotif, showConfirm,
  quotationsData, setQuotationsData, setOrdersData, ordersData,
  teknisiData, createOrderFn, createTeamSplitFn,
  supabase, customersData, priceListData, getLocalDate,
  appSettings, sendWAFn, uploadQuotationPDFFn,
}) {
  const isOwner = currentUser?.role === "Owner";
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sel, setSel] = useState(null);
  const [tab, setTab] = useState("unit");
  const [units, setUnits] = useState([]);
  const [logs, setLogs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [docsMode, setDocsMode] = useState(false);
  const [ppmMode, setPpmMode] = useState(false);
  // Jembatan Statistik → Quotasi: kandidat "ganti unit" (StatsTab) lompat ke tab
  // Quotasi dengan form penawaran sudah terisi — dulu insight ini buntu (cuma
  // ditampilkan, harus input ulang manual dari nol di tab lain).
  const [quotaPrefill, setQuotaPrefill] = useState(null); // { unit, reasons } | null

  const call = useCallback(async (action, payload = {}) => {
    const r = await apiFetch("/api/maintenance", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Gagal");
    return j;
  }, [apiFetch]);

  // T3: overview lintas-klien — { [client_id]: {units, overdue, followups, tunggakan, tunggakan_n} }
  const [overview, setOverview] = useState(null);
  const loadClients = useCallback(async () => {
    setLoading(true);
    setOverview(null);
    try {
      const [j, ov] = await Promise.all([
        call("list-clients"),
        call("overview").catch(() => null), // overview opsional — daftar klien tetap tampil
      ]);
      setClients(j.clients || []);
      if (ov?.overview) setOverview(ov.overview);
    }
    catch (e) { showNotif("❌ " + e.message); }
    finally { setLoading(false); }
  }, [call, showNotif]);

  // Load SEKALI saat mount. Sengaja deps kosong: `loadClients` bergantung pada
  // `apiFetch` (dibuat ulang tiap render App) — kalau dijadikan dep, efek jalan
  // tiap render → spam /api/maintenance (loop, terlihat saat token gagal 401).
  // loadClients baca ref token saat call-time, jadi capture render pertama aman.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadClients(); }, []);

  const openClient = useCallback(async (c) => {
    setSel(c); setTab("unit"); setUnits([]); setLogs([]);
    try {
      const [u, l, access] = await Promise.all([call("list-units", { client_id: c.id }), call("list-logs", { client_id: c.id }), call("client-portal-access", { id: c.id })]);
      setSel(prev => prev?.id === c.id ? { ...prev, ...access.client } : prev);
      setUnits(u.units || []); setLogs(l.logs || []);
    } catch (e) { showNotif("❌ " + e.message); }
  }, [call, showNotif]);

  const openedMonitorFocus = useRef("");
  useEffect(() => {
    const id = monitorFocus?.clientId;
    const key = `${id || ""}:${monitorFocus?.orderId || ""}:${monitorFocus?.tab || ''}:${monitorFocus?.unitCode || ''}`;
    if (!id || !clients.length || openedMonitorFocus.current === key) return;
    const client = clients.find(c => String(c.id) === String(id));
    if (!client) return;
    openedMonitorFocus.current = key;
    openClient(client);
    setTab(monitorFocus?.tab === 'unit' ? 'unit' : 'link');
  }, [clients, monitorFocus, openClient]);

  const [clientModal, setClientModal] = useState(null);

  const saveClient = async (form) => {
    if (!form.name?.trim()) { showNotif("❌ Nama perusahaan wajib"); return; }
    setBusy(true);
    try {
      if (form.id) {
        const j = await call("update-client", { ...form });
        setClients(prev => prev.map(c => c.id === j.client.id ? j.client : c));
        if (sel?.id === j.client.id) setSel(j.client);
        showNotif("✅ Data perusahaan diperbarui");
      } else {
        const j = await call("create-client", form);
        setClientModal(null);
        await loadClients();
        openClient(j.client);
        showNotif("✅ Klien dibuat");
      }
      setClientModal(null);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setBusy(false); }
  };

  const deleteClient = async (c) => {
    const ok = await showConfirm({ title: "Nonaktifkan perusahaan?", message: `Nonaktifkan kontrak ${c.name}? Data unit dan riwayat tetap tersimpan. Akses portal dikelola terpisah.` });
    if (!ok) return;
    try { await call("update-client", { id: c.id, contract_status: "inactive" }); await loadClients(); setSel(null); showNotif("✅ Perusahaan dinonaktifkan"); }
    catch (e) { showNotif("❌ " + e.message); }
  };

  if (docsMode) {
    return (
      <Suspense fallback={<div style={{ color: cs.muted, padding: 40, textAlign: "center" }}>Memuat dokumen…</div>}>
        <MaintenanceDocsView
          clients={clients} call={call} apiFetch={apiFetch} showNotif={showNotif} showConfirm={showConfirm}
          isOwner={isOwner} canManage={isOwner || currentUser?.role === "Admin"} appSettings={appSettings} onBack={() => setDocsMode(false)}
        />
      </Suspense>
    );
  }

  if (ppmMode) {
    return <PPMCalendar call={call} showNotif={showNotif} onBack={() => setPpmMode(false)}
      onOpenClient={(clientId) => {
        const c = clients.find(x => x.id === clientId);
        if (!c) { showNotif("❌ Klien tidak ditemukan di daftar — coba refresh"); return; }
        setPpmMode(false);
        openClient(c);
      }} />;
  }

  if (!sel) {
    return (
      <div style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          <h2 style={{ color: cs.text, margin: 0 }}>🏢 Maintenance — Customer Korporat</h2>
          <button onClick={() => setPpmMode(true)} style={{ ...btnGhost }}>📅 PPM Calendar</button>
          <button onClick={() => setDocsMode(true)} style={{ ...btnGhost }}>📄 Dokumen</button>
          <button onClick={() => setClientModal({})} style={btn}>+ Tambah Perusahaan</button>
        </div>
        {loading ? <div style={{ color: cs.muted }}>Memuat…</div> :
          clients.length === 0 ? <div style={{ color: cs.muted }}>Belum ada perusahaan. Klik "+ Tambah Perusahaan".</div> :
            <ClientListGrouped clients={clients} overview={overview} openClient={openClient}
              setClientModal={setClientModal} deleteClient={deleteClient} isOwner={isOwner} />}
        {clientModal !== null && (
          <ClientFormModal client={clientModal} onClose={() => setClientModal(null)} onSave={saveClient} busy={busy} />
        )}
      </div>
    );
  }

  return (
    <div style={{ padding: 18 }}>
      <button onClick={() => { setSel(null); loadClients(); }} style={{ ...btnGhost, marginBottom: 12 }}>← Semua Perusahaan</button>
      <ClientHeader sel={sel} units={units} logs={logs} call={call} showNotif={showNotif} isOwner={isOwner}
        onEdit={() => setClientModal(sel)}
        onLinked={(custId) => { setSel(s => s ? { ...s, customer_id: custId } : s); loadClients(); }}
        onDelete={() => deleteClient(sel).then(() => setSel(null)).catch(() => {})} />
      {clientModal !== null && (
        <ClientFormModal client={clientModal} onClose={() => setClientModal(null)} onSave={saveClient} busy={busy} />
      )}
      {(() => {
        const clientQuotations = (quotationsData || []).filter(q =>
          q.maintenance_client_id === sel.id ||
          (sel.pic_phone && (q.phone === sel.pic_phone || q.phone === sel.pic_phone?.replace(/^62/, "0")))
        );
        return (
          <>
            <div style={{ margin: "14px 0" }}><GroupedTabs label="Bagian perusahaan maintenance" value={tab} onChange={setTab} groups={[
              { label: "Operasional", items: [{ id: "unit", label: "Unit", count: units.length }, { id: "manifest", label: "Manifest" }, { id: "workorder", label: "Work Order" }, { id: "followup", label: "Follow-up" }] },
              { label: "Riwayat & analisis", items: [{ id: "history", label: "History" }, { id: "svchistory", label: "History Service" }, { id: "stats", label: "Statistik" }] },
              { label: "Kontrak & tagihan", items: [{ id: "contract", label: "Kontrak" }, { id: "price", label: "Harga" }, { id: "quotation", label: "Quotasi", count: clientQuotations.length }, { id: "invoice", label: "Invoice B2B" }] },
              { label: "Akses & tautan", items: [{ id: "link", label: "Cek Link" }, { id: "portal", label: "Portal & Akses" }] },
            ]} /></div>
            {tab === "unit"     && <UnitsTab focusCode={monitorFocus?.clientId === sel.id ? monitorFocus?.unitCode : ''} sel={sel} units={units} setUnits={setUnits} logs={logs} call={call} showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner} apiFetch={apiFetch} supabase={supabase} setOrdersData={setOrdersData} getLocalDate={getLocalDate} teknisiData={teknisiData} createOrderFn={createOrderFn} createTeamSplitFn={createTeamSplitFn} />}
            {tab === "history"  && <HistoryTab units={units} logs={logs} setLogs={setLogs} sel={sel} call={call} showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner} apiFetch={apiFetch} />}
            {tab === "followup" && <FollowupTab sel={sel} units={units} logs={logs} call={call} showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner} currentUser={currentUser} supabase={supabase} setOrdersData={setOrdersData} getLocalDate={getLocalDate} />}
            {tab === "manifest"  && <ManifestTab sel={sel} units={units} call={call} showNotif={showNotif} showConfirm={showConfirm} teknisiData={teknisiData} supabase={supabase} setOrdersData={setOrdersData} getLocalDate={getLocalDate} createOrderFn={createOrderFn} createTeamSplitFn={createTeamSplitFn} />}
            {tab === "contract"  && <ContractTab sel={sel} units={units} call={call} showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner} currentUser={currentUser} />}
            {tab === "workorder" && <WorkOrderTab sel={sel} units={units} call={call} showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner} currentUser={currentUser} teknisiData={teknisiData} />}
            {tab === "svchistory" && <HistoryServiceTab sel={sel} call={call} showNotif={showNotif} />}
            {tab === "stats"    && <StatsTab units={units} logs={logs} sel={sel} call={call}
              onSuggestReplace={(unit, reasons) => { setQuotaPrefill({ unit, reasons }); setTab("quotation"); }} />}
            {tab === "quotation" && (
              <QuotasiTab
                sel={sel} quotations={clientQuotations} call={call}
                quotationsData={quotationsData} setQuotationsData={setQuotationsData}
                setOrdersData={setOrdersData} ordersData={ordersData}
                supabase={supabase} customersData={customersData}
                priceListData={priceListData} getLocalDate={getLocalDate}
                showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner}
                appSettings={appSettings} sendWAFn={sendWAFn}
                uploadQuotationPDFFn={uploadQuotationPDFFn}
                quotaPrefill={quotaPrefill} setQuotaPrefill={setQuotaPrefill}
              />
            )}
            {tab === "price"   && <PriceTab sel={sel} units={units} call={call} showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner} />}
            {tab === "invoice" && <InvoiceTab key={sel.id} sel={sel} units={units} logs={logs} setLogs={setLogs} priceListData={priceListData} call={call} showNotif={showNotif} />}
            {tab === "link"    && <LinkTab sel={sel} units={units} call={call} showNotif={showNotif} showConfirm={showConfirm} focusOrderId={monitorFocus?.orderId} />}
            {tab === "portal" && <PortalTab sel={sel} setSel={setSel} call={call} showNotif={showNotif} showConfirm={showConfirm} isOwner={isOwner} onChanged={loadClients} />}
          </>
        );
      })()}
    </div>
  );
}

// ─────────── DAFTAR KLIEN — dikelompokkan per status, kartu konsisten ───────────
// Redesign 20 Jul 2026: sebelumnya semua badge (kontrak/portal/nilai/PM-lewat/
// temuan/tunggakan) numpuk di satu baris wrap per kartu → tinggi kartu beda-beda
// & warna saling tumpuk, terlihat berantakan. Sekarang: info statis jadi teks
// polos satu baris, badge warna HANYA untuk masalah nyata (dipisah garis), dan
// klien dikelompokkan "Perlu Tindakan" (ada masalah, diurutkan makin genting)
// vs "Kondisi Baik" (alfabetis) — jadi Owner langsung tahu mana yang harus dicek.
function clientEllipsis(extra) {
  return { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...extra };
}

function IssueChip({ icon, text, color }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, background: color + "18", border: "1px solid " + color + "44", color, padding: "3px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
      {icon} {text}
    </span>
  );
}

function ClientCard({ c, ov, contractDays, contractWarn, hasIssue, incomplete, openClient, setClientModal, deleteClient, isOwner }) {
  return (
    <div style={{ ...card, padding: 14, cursor: "pointer" }} onClick={() => openClient(c)}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, color: cs.text, fontSize: 15, ...clientEllipsis() }}>🏢 {c.name}</div>
          <div style={{ color: cs.muted, fontSize: 12, marginTop: 3, ...clientEllipsis() }}>
            {c.pic_name ? `PIC: ${c.pic_name}` : "PIC belum diisi"}{c.pic_phone ? ` · ${c.pic_phone}` : ""}
          </div>
          {c.address && <div style={{ color: cs.muted, fontSize: 11, marginTop: 2, ...clientEllipsis() }}>📍 {c.address}</div>}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 }}>
          <button onClick={e => { e.stopPropagation(); setClientModal(c); }} style={miniBtn} title="Edit perusahaan">✏️</button>
          {isOwner && <button onClick={e => { e.stopPropagation(); deleteClient(c); }} style={{ ...miniBtn, color: cs.red }} title="Nonaktifkan perusahaan">⏸</button>}
        </div>
      </div>

      {/* Info statis — teks polos, bukan pill berwarna, biar tak bersaing dgn badge masalah */}
      <div style={{ color: cs.muted, fontSize: 11, marginTop: 9, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ color: c.contract_status === "active" ? cs.green : cs.muted, fontWeight: 600 }}>
          {c.contract_status === "active" ? "● Aktif" : "○ Nonaktif"}
        </span>
        <span>{c.token_active ? "🔓 Portal aktif" : "🔒 Portal off"}</span>
        {c.contract_value && <span>{fmtRp(c.contract_value)}/thn</span>}
      </div>

      {incomplete && <div style={{ color: cs.yellow || "#eab308", fontSize: 11, marginTop: 8 }}>⚠ {!ov ? "Ringkasan tidak tersedia" : [ov.missing_schedule ? `${ov.missing_schedule} unit tanpa jadwal` : "", !c.pic_name ? "PIC belum diisi" : ""].filter(Boolean).join(" · ")}</div>}
      {/* Badge masalah */}
      {hasIssue && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 9, paddingTop: 9, borderTop: "1px solid " + cs.border }}>
          {ov?.overdue > 0 && <IssueChip icon="🔴" text={`${ov.overdue} PM lewat`} color={cs.red} />}
          {ov?.followups > 0 && <IssueChip icon="🔧" text={`${ov.followups} temuan`} color={cs.yellow || "#eab308"} />}
          {ov?.tunggakan_n > 0 && <IssueChip icon="💰" text={fmtRp(ov.tunggakan)} color={cs.accent} />}
          {contractWarn && <IssueChip icon="⚠️" text={contractDays <= 0 ? "Kontrak expired" : `Kontrak ${contractDays}h lagi`} color={cs.yellow || "#eab308"} />}
        </div>
      )}
    </div>
  );
}

export function ClientListGrouped({ clients, overview, openClient, setClientModal, deleteClient, isOwner }) {
  const rows = useMemo(() => clients.map(c => {
    const ov = overview ? (overview[c.id] || {}) : null;
    const contractDays = daysUntil(c.contract_end_date);
    const contractWarn = contractDays !== null && contractDays <= 30;
    const overdue = ov?.overdue || 0, followups = ov?.followups || 0, tunggakanN = ov?.tunggakan_n || 0;
    const incomplete = !overview || (ov?.missing_schedule || 0) > 0 || !c.pic_name;
    // Skor urutan urgensi — bukan nilai bisnis, cuma penentu tampil paling atas.
    const score = overdue * 3 + followups * 2 + tunggakanN * 2 + (contractWarn ? 1 : 0);
    return { c, ov, contractDays, contractWarn, incomplete, hasIssue: score > 0, score };
  }), [clients, overview]);

  const perluTindakan = rows.filter(r => r.hasIssue).sort((a, b) => b.score - a.score);
  const incompleteRows = rows.filter(r => !r.hasIssue && r.incomplete);
  const kondisiBaik = rows.filter(r => !r.hasIssue && !r.incomplete).sort((a, b) => a.c.name.localeCompare(b.c.name));

  const totOverdue = perluTindakan.reduce((s, r) => s + (r.ov?.overdue || 0), 0);
  const totFu = perluTindakan.reduce((s, r) => s + (r.ov?.followups || 0), 0);
  const totTun = perluTindakan.reduce((s, r) => s + (r.ov?.tunggakan || 0), 0);
  const totTunN = perluTindakan.reduce((s, r) => s + (r.ov?.tunggakan_n || 0), 0);

  const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(290px,1fr))", gap: 12 };

  return (
    <div>
      {/* ── Cockpit lintas-klien — total masalah sekali pandang ── */}
      {(totOverdue > 0 || totFu > 0 || totTunN > 0) && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
          {totOverdue > 0 && <IssueChip icon="🔴" text={`${totOverdue} unit PM terlewat`} color={cs.red} />}
          {totFu > 0 && <IssueChip icon="🔧" text={`${totFu} temuan belum tuntas`} color={cs.yellow || "#eab308"} />}
          {totTunN > 0 && <IssueChip icon="💰" text={`${fmtRp(totTun)} tunggakan (${totTunN} inv)`} color={cs.accent} />}
        </div>
      )}

      {perluTindakan.length > 0 && (
        <div style={{ marginBottom: 22 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: cs.red, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
            🔴 Perlu Tindakan <span style={{ color: cs.muted, fontWeight: 400 }}>({perluTindakan.length})</span>
          </div>
          <div style={grid}>
            {perluTindakan.map(r => (
              <ClientCard key={r.c.id} {...r} openClient={openClient} setClientModal={setClientModal} deleteClient={deleteClient} isOwner={isOwner} />
            ))}
          </div>
        </div>
      )}

      {incompleteRows.length > 0 && <div style={{ marginBottom: 22 }}>
        <div style={{ color: cs.yellow || "#eab308", fontWeight: 700, marginBottom: 10 }}>⚠ Data perlu dilengkapi / diperiksa ({incompleteRows.length})</div>
        <div style={grid}>{incompleteRows.map(r => <ClientCard key={r.c.id} {...r} openClient={openClient} setClientModal={setClientModal} deleteClient={deleteClient} isOwner={isOwner} />)}</div>
      </div>}
      {kondisiBaik.length > 0 && (
        <div>
          <div style={{ fontSize: 13, fontWeight: 800, color: cs.green, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
            🟢 Tidak Ada Indikator Masalah <span style={{ color: cs.muted, fontWeight: 400 }}>({kondisiBaik.length})</span>
          </div>
          <div style={grid}>
            {kondisiBaik.map(r => (
              <ClientCard key={r.c.id} {...r} openClient={openClient} setClientModal={setClientModal} deleteClient={deleteClient} isOwner={isOwner} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────── CLIENT HEADER ───────────
function ClientHeader({ sel, units, logs, call, showNotif, isOwner, onEdit, onDelete, onLinked }) {
  const active = units.filter(u => u.status === "active").length;
  const rusak = units.filter(u => u.status === "rusak").length;
  const contractDays = daysUntil(sel.contract_end_date);
  const contractWarn = contractDays !== null && contractDays <= 30;
  const [exporting, setExporting] = useState(false);

  const exportExcel = async () => {
    setExporting(true);
    try {
      if (!window.XLSX) {
        await new Promise((res, rej) => {
          const s = document.createElement("script");
          s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
          s.onload = res; s.onerror = rej;
          document.head.appendChild(s);
        });
      }
      const XLSX = window.XLSX;
      let invoices = [];
      try { const j = await call("list-invoices", { client_id: sel.id }); invoices = j.invoices || []; }
      catch { /* tetap lanjut export tanpa sheet invoice penuh */ }

      const unitRows = units.map((u, i) => ({
        "No": i + 1, "Kode Unit": u.unit_code || "-", "Lokasi": u.location || "-",
        "Brand": u.brand || "-", "Tipe AC": u.ac_type || "-", "Kapasitas (PK)": u.capacity_pk || "-",
        "Refrigerant": u.refrigerant || "-", "Status": u.status || "-",
        "Tahun Instalasi": u.year_installed || "-", "No Seri": u.serial_no || "-",
        "Interval Servis (bulan)": u.service_interval_months || "-",
        "Servis Terakhir": fmtDate(u.last_service_date), "Servis Berikutnya": fmtDate(u.next_service_date),
        "Catatan": u.notes || "-",
      }));

      const unitById = Object.fromEntries(units.map(u => [u.id, u]));
      const logRows = [...logs]
        .sort((a, b) => (b.service_date || "").localeCompare(a.service_date || ""))
        .map((l, i) => {
          const u = unitById[l.unit_id];
          return {
            "No": i + 1, "Kode Unit": u?.unit_code || "-", "Lokasi": u?.location || "-",
            "Tanggal Servis": fmtDate(l.service_date), "Jenis Servis": l.service_type || "-",
            "Teknisi": l.technician || "-", "Biaya (Rp)": l.cost || 0,
            "Invoiced": l.invoiced ? "Ya" : "Belum", "Order/Job ID": l.order_id || "-",
            "Deskripsi": l.description || "-",
          };
        });

      const invoiceRows = invoices.map((iv, i) => ({
        "No": i + 1, "ID Invoice": iv.id || "-", "Tanggal": fmtDate(iv.created_at),
        "Layanan": iv.service || "-", "Job ID": iv.job_id || "-",
        "Unit": Array.isArray(iv.units) ? iv.units.length : (iv.units || 0),
        "Total (Rp)": iv.total || 0, "Status": iv.status || "-",
      }));

      const recapRows = units.map((u, i) => {
        const ul = logs.filter(l => l.unit_id === u.id);
        const lastLog = ul.slice().sort((a, b) => (b.service_date || "").localeCompare(a.service_date || ""))[0];
        return {
          "No": i + 1, "Kode Unit": u.unit_code || "-", "Lokasi": u.location || "-",
          "Status Unit": u.status || "-", "Jumlah Log": ul.length,
          "Servis Terakhir (Log)": lastLog ? fmtDate(lastLog.service_date) : "-",
          "Total Biaya Log (Rp)": ul.reduce((s, l) => s + (Number(l.cost) || 0), 0),
          "Log Belum Invoiced": ul.filter(l => !l.invoiced).length,
        };
      });

      const wb = XLSX.utils.book_new();
      const ws1 = XLSX.utils.json_to_sheet(unitRows);
      ws1["!cols"] = [{ wch: 4 }, { wch: 12 }, { wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 11 }, { wch: 11 }, { wch: 9 }, { wch: 13 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 26 }];
      const ws2 = XLSX.utils.json_to_sheet(logRows);
      ws2["!cols"] = [{ wch: 4 }, { wch: 12 }, { wch: 22 }, { wch: 13 }, { wch: 14 }, { wch: 12 }, { wch: 13 }, { wch: 9 }, { wch: 16 }, { wch: 34 }];
      const ws3 = XLSX.utils.json_to_sheet(invoiceRows);
      ws3["!cols"] = [{ wch: 4 }, { wch: 22 }, { wch: 13 }, { wch: 30 }, { wch: 16 }, { wch: 6 }, { wch: 14 }, { wch: 16 }];
      const ws4 = XLSX.utils.json_to_sheet(recapRows);
      ws4["!cols"] = [{ wch: 4 }, { wch: 12 }, { wch: 22 }, { wch: 11 }, { wch: 10 }, { wch: 18 }, { wch: 16 }, { wch: 14 }];

      XLSX.utils.book_append_sheet(wb, ws1, "Unit");
      XLSX.utils.book_append_sheet(wb, ws2, "Log Servis");
      XLSX.utils.book_append_sheet(wb, ws3, "Invoice");
      XLSX.utils.book_append_sheet(wb, ws4, "Rekap per Unit");

      const fname = `Maintenance_${sel.name.replace(/[^a-z0-9]+/gi, "_")}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      XLSX.writeFile(wb, fname);
      showNotif("✅ Export Excel berhasil!");
    } catch (err) { showNotif("❌ Export gagal: " + err.message); }
    finally { setExporting(false); }
  };

  return (
    <div style={{ ...card, marginBottom: 0 }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: cs.text }}>🏢 {sel.name}</div>
            <span style={sel.contract_status === "active" ? { ...pillGreen, fontSize: 11 } : { ...pillGray, fontSize: 11 }}>
              {sel.contract_status === "active" ? "● Kontrak Aktif" : "Nonaktif"}
            </span>
            {contractWarn && (
              <span style={{ background: cs.yellow + "22", color: cs.yellow, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 }}>
                ⚠️ Kontrak {contractDays <= 0 ? "EXPIRED" : `${contractDays} hari lagi`}
              </span>
            )}
          </div>
          <div style={{ color: cs.muted, fontSize: 12, marginTop: 5, display: "grid", gap: 2 }}>
            {sel.pic_name && <span>👤 PIC: <b style={{ color: cs.text }}>{sel.pic_name}</b>{sel.pic_phone ? ` · ${sel.pic_phone}` : ""}</span>}
            {sel.address && <span>📍 {sel.address}</span>}
            <span style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              {sel.contract_value && <span>💰 Nilai: <b style={{ color: cs.accent }}>{fmtRp(sel.contract_value)}/thn</b></span>}
              {sel.contract_start_date && <span>📅 Mulai: <b style={{ color: cs.text }}>{fmtDate(sel.contract_start_date)}</b></span>}
              {sel.contract_end_date && <span>📅 Berakhir: <b style={{ color: contractWarn ? cs.yellow : cs.text }}>{fmtDate(sel.contract_end_date)}</b></span>}
            </span>
            {sel.notes && <span>📝 {sel.notes}</span>}
            {!sel.pic_name && !sel.address && <span style={{ color: cs.red }}>⚠️ Detail PIC & alamat belum diisi — klik Edit</span>}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>
          <Kpi n={units.length} l="Unit" />
          <Kpi n={active} l="Aktif" c={cs.green} />
          <Kpi n={rusak} l="Rusak" c={cs.red} />
          <div style={{ borderLeft: "1px solid " + cs.border, paddingLeft: 10, display: "flex", gap: 6 }}>
            <button onClick={exportExcel} disabled={exporting} style={{ ...btnGhost, padding: "6px 12px", fontSize: 12, color: cs.green, borderColor: cs.green + "55", opacity: exporting ? 0.6 : 1 }} title="Export Unit, Log Servis, Invoice & Rekap ke Excel">
              {exporting ? "⏳ Export…" : "📊 Export Excel"}
            </button>
            <button onClick={onEdit} style={{ ...btnGhost, padding: "6px 12px", fontSize: 12 }}>✏️ Edit</button>
            {isOwner && <button onClick={onDelete} style={{ ...btnGhost, padding: "6px 12px", fontSize: 12, color: cs.red, borderColor: cs.red + "55" }}>⏸ Nonaktifkan</button>}
          </div>
        </div>
      </div>
      <LinkCustomerBanner sel={sel} call={call} showNotif={showNotif} onLinked={onLinked} />
    </div>
  );
}

// ── Penaut klien kontrak ↔ baris customers ──
// maintenance_clients.customer_id adalah SATU-SATUNYA kunci auto-link order.
// Selama kosong, order dari Planning Order/WA tidak akan pernah tertaut ke kontrak
// (teknisi dapat form manual, riwayat unit tak terisi). Banner ini hanya muncul
// saat tautannya belum ada — jadi hilang sendiri begitu beres.
function LinkCustomerBanner({ sel, call, showNotif, onLinked }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cands, setCands] = useState([]);
  const [taken, setTaken] = useState({});
  const [busyId, setBusyId] = useState(null);

  if (sel?.customer_id) return null; // sudah tertaut → tidak perlu ditampilkan

  const buka = async () => {
    setOpen(true); setLoading(true);
    try {
      const j = await call("customer-candidates", { client_id: sel.id });
      setCands(j.candidates || []); setTaken(j.taken || {});
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setLoading(false); }
  };

  const tautkan = async (cust) => {
    setBusyId(cust.id);
    try {
      await call("link-client-customer", { client_id: sel.id, customer_id: cust.id });
      showNotif(`✅ ${sel.name} ditautkan ke customer ${cust.name} — order berikutnya otomatis terhubung ke kontrak`);
      onLinked?.(cust.id);
      setOpen(false);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setBusyId(null); }
  };

  return (
    <div style={{ marginTop: 12, background: (cs.yellow || "#eab308") + "10", border: "1px solid " + (cs.yellow || "#eab308") + "44", borderRadius: 10, padding: "10px 14px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: cs.yellow || "#eab308" }}>⚠️ Belum tertaut ke data Customer</div>
          <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>
            Selama belum ditautkan, order untuk klien ini <b>tidak otomatis</b> terhubung ke kontrak —
            teknisi akan dapat form isi manual, bukan daftar unit.
          </div>
        </div>
        {!open && <button onClick={buka} style={{ ...btn, flexShrink: 0 }}>🔗 Tautkan Customer</button>}
      </div>

      {open && (
        <div style={{ marginTop: 10 }}>
          {loading ? <div style={{ fontSize: 12, color: cs.muted }}>Mencari kandidat…</div>
            : cands.length === 0 ? (
              <div style={{ fontSize: 12, color: cs.muted }}>
                Tidak ada customer dengan nomor HP <b>{sel.pic_phone || "(kosong)"}</b>.
                Pastikan nomor PIC klien ini sama dengan nomor di menu Customer, lalu coba lagi.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ fontSize: 11, color: cs.muted }}>
                  Kandidat berdasarkan nomor PIC. <b>Pilih yang benar-benar site ini</b> — satu nomor HP bisa menaungi beberapa lokasi.
                </div>
                {cands.map(c => {
                  const dipakai = taken[c.id];
                  return (
                    <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, background: cs.card, border: "1px solid " + cs.border, borderRadius: 8, padding: "8px 10px" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: cs.text }}>{c.name}</div>
                        <div style={{ fontSize: 10, color: cs.muted }}>{c.id}{c.address ? ` · ${c.address}` : ""}</div>
                      </div>
                      {dipakai
                        ? <span style={{ fontSize: 10, color: cs.muted, flexShrink: 0 }}>dipakai "{dipakai}"</span>
                        : <button onClick={() => tautkan(c)} disabled={busyId === c.id}
                            style={{ ...btn, padding: "5px 12px", fontSize: 11, flexShrink: 0, opacity: busyId === c.id ? 0.6 : 1 }}>
                            {busyId === c.id ? "⏳" : "Tautkan"}
                          </button>}
                    </div>
                  );
                })}
              </div>
            )}
          <button onClick={() => setOpen(false)} style={{ ...btnGhost, marginTop: 8, padding: "5px 12px", fontSize: 11 }}>Tutup</button>
        </div>
      )}
    </div>
  );
}

function Kpi({ n, l, c }) {
  return <div style={{ textAlign: "center" }}><div style={{ fontSize: 22, fontWeight: 800, color: c || cs.text }}>{n}</div><div style={{ fontSize: 10, color: cs.muted, textTransform: "uppercase" }}>{l}</div></div>;
}

// ─────────── UNITS TAB ───────────
function UnitsTab({ focusCode = '', sel, units, setUnits, logs = [], call, showNotif, showConfirm, isOwner, apiFetch, supabase, setOrdersData, getLocalDate, teknisiData, createOrderFn, createTeamSplitFn }) {
  const [q, setQ] = useState(focusCode);
  useEffect(() => { setQ(focusCode || ''); }, [focusCode]);
  const [filter, setFilter] = useState("");
  const [healthFilter, setHealthFilter] = useState(""); // "" | SEHAT | PERHATIAN | BERMASALAH | NO_DATA
  const [trendUnit, setTrendUnit] = useState(null);     // unit yang dibuka grafik trennya
  const [showHealthPdf, setShowHealthPdf] = useState(false);
  const [gantiUnit, setGantiUnit] = useState(null);     // unit lama yang mau diganti fisik AC-nya
  const [edit, setEdit] = useState(null);
  const [qrUnit, setQrUnit] = useState(null);
  const [showCsv, setShowCsv] = useState(false);
  // ── Buat Order (opsi A): pilih unit → order PENDING masuk Planning Order ──
  const [orderMode, setOrderMode] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [showOrderModal, setShowOrderModal] = useState(false);
  const togglePick = (id) => setPicked(prev => {
    const n = new Set(prev);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });

  // Kartu Kesehatan Unit (Sprint 1) — dihitung dari riwayat logs, bukan status tersimpan.
  const healthByUnit = useMemo(() => {
    const map = {};
    units.forEach(u => { map[u.id] = unitHealth(u, logs); });
    return map;
  }, [units, logs]);
  // Ringkasan DITALLY dari healthByUnit — jangan panggil healthSummary (itu
  // menghitung ulang unitHealth semua unit = pass kedua yang percuma tiap render).
  const healthSum = useMemo(() => {
    const s = { SEHAT: 0, PERHATIAN: 0, BERMASALAH: 0, NO_DATA: 0 };
    Object.values(healthByUnit).forEach(h => { s[h.key]++; });
    return s;
  }, [healthByUnit]);

  const filtered = units.filter(u =>
    (focusCode && q === focusCode ? u.unit_code === focusCode : (u.unit_code + (u.location || "") + (u.brand || "")).toLowerCase().includes(q.toLowerCase())) &&
    (!filter || u.ac_type === filter) &&
    (!healthFilter || healthByUnit[u.id]?.key === healthFilter));
  const highFreqUnits = units.filter(u => u.high_freq);

  const save = async (u) => {
    if (!u.unit_code?.trim()) { showNotif("❌ Kode unit wajib"); return; }
    // Auto-suffix lokasi duplikat (unit BARU saja) → konvensi tertib "<lokasi> #n".
    let suffixed = false;
    const u2 = { ...u };
    if (!u.id && u2.location && u2.location.trim()) {
      const base = u2.location.trim().replace(/\s*#\d+$/, "");
      const sameBase = units.filter(x => (x.location || "").trim().replace(/\s*#\d+$/, "") === base);
      if (sameBase.length > 0) {
        let maxN = 0;
        sameBase.forEach(x => { const m = (x.location || "").match(/#(\d+)\s*$/); maxN = Math.max(maxN, m ? parseInt(m[1]) : 1); });
        u2.location = `${base} #${maxN + 1}`;
        suffixed = true;
      }
    }
    try {
      const j = await call("save-units", { client_id: sel.id, units: [{ ...u2, client_id: sel.id }] });
      const saved = (j.units || [])[0];
      setUnits(prev => {
        const others = prev.filter(x => x.id !== saved.id && x.unit_code !== saved.unit_code);
        return [...others, saved].sort((a, b) => a.unit_code.localeCompare(b.unit_code));
      });
      setEdit(null); showNotif(suffixed ? `✅ Unit disimpan sebagai "${u2.location}" (lokasi duplikat → diberi sufiks)` : "✅ Unit disimpan");
    } catch (e) { showNotif("❌ " + e.message); }
  };

  const del = async (u) => {
    const ok = await showConfirm({ title: "Arsipkan unit?", message: `Arsipkan ${u.unit_code}? Riwayat tetap tersimpan dan unit tidak dihitung PM aktif.` });
    if (!ok) return;
    try { const j = await call("save-units", { client_id: sel.id, units: [{ ...u, status: "retired" }] }); const saved = j.units?.[0]; if (!saved) throw new Error("Hasil penyimpanan belum terkonfirmasi"); setUnits(prev => prev.map(x => x.id === u.id ? saved : x)); showNotif("✅ Unit diarsipkan"); }
    catch (e) { showNotif("❌ " + e.message); }
  };

  const pickedUnits = units.filter(u => picked.has(u.id));

  const createOrder = async ({ date, service, time, notes, teknisi, helper, teamCount, teamAssign }) => {
    if (picked.size === 0) { showNotif("❌ Pilih minimal 1 unit"); return false; }
    // Guard anti-dobel-jadwal: unit yang sama bisa dibuatkan order dari 4 jalur
    // berbeda (Unit/Follow-up/Quotasi/Manifest) tanpa saling tahu — cek dulu.
    const overlap = await checkMaintenanceOrderOverlap(supabase, { clientId: sel.id, unitIds: [...picked], date });
    if (overlap.length > 0) {
      const unitLabelById = Object.fromEntries(units.map(u => [u.id, u.unit_code]));
      const ok = await showConfirm?.({ icon: "⚠️", title: "Unit sudah punya order?", message: formatOverlapWarning(overlap, unitLabelById), confirmText: "Ya, Tetap Buat" });
      if (showConfirm && !ok) return false;
    }
    const locs = [...new Set(pickedUnits.map(u => u.location).filter(Boolean))];
    const locNote = locs.length ? "Lokasi: " + locs.join(", ") : "";
    const noteStr = [`Maintenance ${sel.name}`, locNote, notes].filter(Boolean).join(" · ");

    // ── Multi-tim (job ramai): 1 project → N sub-order paralel via createTeamSplitFn. ──
    if (teamCount > 1 && createTeamSplitFn) {
      const ids = [...picked];
      // Bagi rata (contiguous chunk) ke tiap tim.
      const per = Math.ceil(ids.length / teamCount);
      const teams = Array.from({ length: teamCount }, (_, i) => ({
        teknisi: teamAssign?.[i]?.teknisi || "",
        helper:  teamAssign?.[i]?.helper || "",
        unitIds: ids.slice(i * per, (i + 1) * per),
      })).filter(t => t.unitIds.length > 0);
      const base = {
        customer: sel.name, phone: sel.pic_phone || "", address: sel.address || "", area: sel.area || "",
        service, type: service, date, time: time || "09:00", notes: noteStr,
        maintenance_client_id: sel.id,
      };
      const groupId = await createTeamSplitFn({ base, teams });
      if (!groupId) return false;
      setShowOrderModal(false); setOrderMode(false); setPicked(new Set());
      return true;
    }

    const baseForm = {
      customer: sel.name,
      phone:    sel.pic_phone || "",
      address:  sel.address || "",
      area:     sel.area || "",
      service,
      type:     service,
      units:    picked.size,
      date,
      time:     time || "09:00",
      notes:    noteStr,
      maintenance_client_id: sel.id,
      maintenance_unit_ids:  [...picked],
    };

    // ── Opsi B: teknisi dipilih → reuse createOrder App.jsx (cek konflik DB,
    //    time_end otomatis, status CONFIRMED + auto-dispatch + autolog hook). ──
    if (teknisi && createOrderFn) {
      const res = await createOrderFn({ ...baseForm, teknisi, helper: helper || "" });
      if (!res) return false; // gagal / bentrok — createOrderFn sudah kasih notif, modal tetap terbuka
      setShowOrderModal(false); setOrderMode(false); setPicked(new Set());
      return true;
    }

    // ── Opsi A: tanpa teknisi → order PENDING, assign di Planning Order. ──
    const jobId = newJobId();
    const orderPayload = {
      id: jobId, customer: sel.name, phone: sel.pic_phone || null,
      address: sel.address || "", area: sel.area || "",
      service, type: service, units: picked.size,
      date, time: time || "09:00", time_end: "11:00",
      status: "PENDING", dispatch: false, source: "maintenance",
      maintenance_client_id: sel.id, maintenance_unit_ids: [...picked],
      notes: noteStr,
    };
    const { error } = await supabase.from("orders").insert(orderPayload);
    if (error) { showNotif("❌ Gagal buat order: " + error.message); return false; }
    setOrdersData?.(prev => prev.some(o => o.id === jobId) ? prev : [orderPayload, ...prev]);
    setShowOrderModal(false); setOrderMode(false); setPicked(new Set());
    showNotif(`✅ Order ${jobId} (${picked.size} unit) masuk Planning Order. Assign teknisi di sana.`);
    return true;
  };

  const today = typeof getLocalDate === "function" ? getLocalDate() : new Date().toISOString().slice(0, 10);

  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Cari unit / lokasi / brand…" style={{ ...inp, flex: 1, minWidth: 160 }} />
        <select value={filter} onChange={e => setFilter(e.target.value)} style={{ ...inp, maxWidth: 150 }}>
          <option value="">Semua Jenis</option>
          {AC_TYPES.map(t => <option key={t} value={t}>{AC_TYPE_LABELS[t]}</option>)}
        </select>
        {isOwner && <button onClick={() => setShowCsv(true)} style={{ ...btnGhost, fontSize: 12 }}>📥 Import CSV</button>}
        <button onClick={() => setShowHealthPdf(true)} style={{ ...btnGhost, fontSize: 12, color: cs.accent, borderColor: cs.accent + "55" }}>📄 Kesehatan PDF</button>
        <button onClick={() => { setOrderMode(m => !m); setPicked(new Set()); }}
          style={orderMode ? { ...btn, background: cs.green } : { ...btnGhost, fontSize: 12, color: cs.green, borderColor: cs.green + "55" }}>
          {orderMode ? "✕ Batal Pilih" : "🛠 Buat Order"}
        </button>
        <button onClick={() => setEdit({})} style={btn}>+ Unit Baru</button>
      </div>

      {/* ── Kartu Kesehatan Unit — ringkasan klien, klik untuk filter ── */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <span style={{ fontSize: 11, color: cs.muted, fontWeight: 700 }}>Kesehatan:</span>
        {Object.entries(HEALTH_META).map(([k, meta]) => {
          const lbl = `${meta.emoji} ${meta.label}`, col = meta.color;
          return (
          <button key={k} onClick={() => setHealthFilter(f => f === k ? "" : k)}
            title={k === "PERHATIAN" ? "Indikasi: kondisi perlu tindakan / tambah freon 2× dlm 6 bln / ampere naik >15% / jadwal terlewat" : k === "BERMASALAH" ? "Kondisi terakhir masih terkendala, atau tambah freon ≥3× dlm 6 bln (hampir pasti bocor)" : undefined}
            style={{ background: healthFilter === k ? col + "33" : col + "12", border: "1px solid " + (healthFilter === k ? col : col + "44"), color: col, padding: "3px 10px", borderRadius: 999, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
            {lbl} · {healthSum[k] || 0}
          </button>
          );
        })}
        {healthFilter && <button onClick={() => setHealthFilter("")} style={{ ...miniBtn, fontSize: 11 }}>✕ reset</button>}
      </div>

      {orderMode && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: cs.green + "12", border: "1px solid " + cs.green + "44", borderRadius: 10, padding: "10px 14px", marginBottom: 10 }}>
          <span style={{ fontSize: 13, color: cs.text }}>
            <b style={{ color: cs.green }}>{picked.size}</b> unit terpilih
          </span>
          <button onClick={() => setPicked(new Set(filtered.map(u => u.id)))} style={{ ...miniBtn, color: cs.accent }}>Pilih semua ({filtered.length})</button>
          <button onClick={() => setShowOrderModal(true)} disabled={picked.size === 0}
            style={{ ...btn, marginLeft: "auto", opacity: picked.size === 0 ? 0.5 : 1, cursor: picked.size === 0 ? "not-allowed" : "pointer" }}>
            Lanjut Buat Order →
          </button>
        </div>
      )}

      {!orderMode && highFreqUnits.length > 0 && (
        <div style={{ background: cs.yellow + "10", border: "1px solid " + cs.yellow + "44", borderRadius: 10, padding: "12px 14px", marginBottom: 12 }}>
          <div style={{ fontWeight: 700, color: cs.text, fontSize: 13, marginBottom: 8 }}>
            ⚡ Unit Intensitas Tinggi ({highFreqUnits.length}) <span style={{ color: cs.muted, fontWeight: 400, fontSize: 11 }}>— cleaning lebih sering, dipantau terpisah dari PPM</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(240px,1fr))", gap: 8 }}>
            {highFreqUnits.map(u => {
              const d = daysUntil(u.next_service_date);
              const od = d !== null && d < 0;
              return (
                <div key={u.id} style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 8, padding: "8px 10px", display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 16 }}>{od ? "🔴" : "🟢"}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: cs.text, fontSize: 12, fontWeight: 600 }}>{u.unit_code} {u.location ? "· " + u.location : ""}</div>
                    <div style={{ color: cs.muted, fontSize: 11 }}>
                      Tiap {intervalLabel(u.service_interval_months)} · {u.last_service_date ? "terakhir " + fmtDate(u.last_service_date) : "belum pernah"}
                      {u.next_service_date ? ` · berikutnya ${fmtDate(u.next_service_date)}` : ""}
                    </div>
                  </div>
                  <button onClick={() => setEdit(u)} style={miniBtn} title="Edit">✏️</button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {filtered.length === 0 ? <div style={{ color: cs.muted }}>Belum ada unit.</div> :
        <div style={{ display: "grid", gap: 18 }}>
          {groupUnits(filtered).map(([grp, arr]) => (
          <div key={grp}>
            <div style={{ fontWeight: 800, color: cs.text, fontSize: 13, letterSpacing: ".3px", textTransform: "uppercase", margin: "2px 0 8px", display: "flex", alignItems: "center", gap: 8 }}>
              <span>{grp}</span><span style={{ color: cs.muted, fontWeight: 600, fontSize: 12 }}>{arr.length} unit</span>
              <span style={{ flex: 1, height: 1, background: cs.border }} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(280px,1fr))", gap: 10 }}>
          {arr.map(u => {
            const dueDays = daysUntil(u.next_service_date);
            const overdue = dueDays !== null && dueDays < 0;
            const dueSoon = dueDays !== null && dueDays >= 0 && dueDays <= 14;
            const isPicked = picked.has(u.id);
            const health = healthByUnit[u.id];
            return (
              <div key={u.id}
                onClick={orderMode ? () => togglePick(u.id) : undefined}
                style={{ ...card, padding: 12, cursor: orderMode ? "pointer" : "default",
                  ...(orderMode && isPicked ? { border: "2px solid " + cs.green, background: cs.green + "0d" } : {}) }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 6 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {orderMode && <span style={{ fontSize: 14 }}>{isPicked ? "☑️" : "⬜"}</span>}
                      <b style={{ color: cs.text }}>{u.unit_code}</b>
                      {statusPill(u.status)}
                      {health && health.key !== "NO_DATA" && (
                        <span title={health.reasons.join(" · ")}
                          style={{ background: health.color + "22", color: health.color, padding: "1px 7px", borderRadius: 999, fontSize: 10, fontWeight: 700, cursor: "help" }}>
                          {health.emoji} {health.label}
                        </span>
                      )}
                      {u.high_freq && <span style={{ background: cs.yellow + "22", color: cs.yellow, padding: "1px 7px", borderRadius: 999, fontSize: 10, fontWeight: 700 }} title="Intensitas tinggi — tidak masuk PPM">⚡</span>}
                      {overdue && <span style={{ background: cs.red + "22", color: cs.red, padding: "1px 7px", borderRadius: 999, fontSize: 10, fontWeight: 700 }}>🔴 PM Terlambat</span>}
                      {dueSoon && !overdue && <span style={{ background: cs.yellow + "22", color: cs.yellow, padding: "1px 7px", borderRadius: 999, fontSize: 10, fontWeight: 700 }}>⚠️ Due {dueDays}h</span>}
                    </div>
                    <div style={{ color: cs.muted, fontSize: 12, marginTop: 4 }}>
                      {u.location && <div>📍 {u.location}</div>}
                      <div>{u.brand || "—"} {u.capacity_pk ? u.capacity_pk + "PK" : ""} {u.ac_type ? "· " + (AC_TYPE_LABELS[u.ac_type] || u.ac_type) : ""} {u.refrigerant ? "· " + u.refrigerant : ""}</div>
                      {u.last_service_date && <div>Terakhir: {fmtDate(u.last_service_date)}</div>}
                      {u.next_service_date && <div style={{ color: overdue ? cs.red : dueSoon ? cs.yellow : cs.muted }}>PM Berikutnya: {fmtDate(u.next_service_date)}</div>}
                      {health && (health.key === "BERMASALAH" || health.key === "PERHATIAN") && (
                        <div style={{ color: health.color, fontSize: 11, marginTop: 3 }}>
                          {health.reasons.slice(0, 2).map((r, i) => <div key={i}>• {r}</div>)}
                        </div>
                      )}
                    </div>
                  </div>
                  {!orderMode && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <button onClick={() => setTrendUnit(u)} style={miniBtn} title="Tren ampere & tekanan">📈</button>
                      <button onClick={() => setQrUnit(u)} style={miniBtn} title="QR Unit">QR</button>
                      <button onClick={() => setEdit(u)} style={miniBtn} title="Edit">✏️</button>
                      {u.status !== "retired" && <button onClick={() => setGantiUnit(u)} style={miniBtn} title="Ganti unit AC (retire lama + daftarkan pengganti)">♻️</button>}
                      {isOwner && <button onClick={() => del(u)} title="Arsipkan unit" style={{ ...miniBtn, color: cs.red }}>📦</button>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
            </div>
          </div>
          ))}
        </div>}

      {edit !== null && <UnitFormModal unit={edit} onClose={() => setEdit(null)} onSave={save} />}
      {gantiUnit && <GantiUnitModal oldUnit={gantiUnit} sel={sel} call={call} showNotif={showNotif} setUnits={setUnits} onClose={() => setGantiUnit(null)} />}
      {trendUnit && <UnitTrendModal unit={trendUnit} logs={logs} onClose={() => setTrendUnit(null)} />}
      {showHealthPdf && (
        <Suspense fallback={<div onClick={() => setShowHealthPdf(false)} style={{ position: "fixed", inset: 0, background: "#000d", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", color: cs.muted }}>Memuat modul PDF…</div>}>
          <AssetHealthPDFModule sel={sel} units={units} logs={logs} call={call} onClose={() => setShowHealthPdf(false)} />
        </Suspense>
      )}
      {qrUnit && <UnitQrModal unit={qrUnit} sel={sel} onClose={() => setQrUnit(null)} />}
      {showCsv && <CsvImportModal sel={sel} call={call} setUnits={setUnits} showNotif={showNotif} onClose={() => setShowCsv(false)} />}
      {showOrderModal && <CreateOrderModal sel={sel} pickedUnits={pickedUnits} today={today} teknisiData={teknisiData} onClose={() => setShowOrderModal(false)} onCreate={createOrder} />}
    </div>
  );
}

// Modal buat order dari unit terpilih.
// Teknisi opsional: kosong → order PENDING (opsi A, assign di Planning Order);
// dipilih → order CONFIRMED + cek konflik DB + auto-dispatch (opsi B).
function CreateOrderModal({ sel, pickedUnits, today, teknisiData, onClose, onCreate }) {
  const [date, setDate] = useState(today);
  const [service, setService] = useState("Cleaning");
  const [time, setTime] = useState("09:00");
  const [notes, setNotes] = useState("");
  const [teknisi, setTeknisi] = useState("");
  const [helper, setHelper] = useState("");
  const [teamCount, setTeamCount] = useState(1);
  const [teamAssign, setTeamAssign] = useState([]); // [{teknisi, helper}] per tim
  const [busy, setBusy] = useState(false);
  const teknisiOpts = (teknisiData || []).filter(t => t.role === "Teknisi" || t.role === "Helper");
  const multi = teamCount > 1;
  const setTA = (i, key, val) => setTeamAssign(prev => {
    const n = prev.slice();
    n[i] = { ...(n[i] || {}), [key]: val };
    return n;
  });
  // Pratinjau pembagian unit per tim (contiguous chunk, sama dgn createOrder).
  const per = multi ? Math.ceil(pickedUnits.length / teamCount) : pickedUnits.length;
  const submit = async () => {
    if (!date) return;
    setBusy(true);
    await onCreate({ date, service, time, notes, teknisi, helper, teamCount, teamAssign });
    setBusy(false);
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "#000b", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: cs.surface, borderRadius: 16, padding: 18, width: "100%", maxWidth: 460, maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
          <h3 style={{ margin: 0, color: cs.text, fontSize: 16 }}>🛠 Buat Order</h3>
          <button onClick={onClose} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
        </div>
        <div style={{ fontSize: 12, color: cs.muted, marginBottom: 12 }}>
          {sel.name} · <b style={{ color: cs.green }}>{pickedUnits.length} unit</b>
        </div>
        <div style={{ maxHeight: 140, overflowY: "auto", background: cs.card, border: "1px solid " + cs.border, borderRadius: 8, padding: "6px 10px", marginBottom: 12 }}>
          {pickedUnits.map(u => (
            <div key={u.id} style={{ fontSize: 12, color: cs.text, padding: "3px 0" }}>
              • {u.unit_code}{u.location ? <span style={{ color: cs.muted }}> — {u.location}</span> : ""}
            </div>
          ))}
        </div>
        <Field l="Tanggal"><input type="date" value={date} onChange={e => setDate(e.target.value)} style={inp} /></Field>
        <Field l="Jam"><input type="time" value={time} onChange={e => setTime(e.target.value)} style={inp} /></Field>
        <Field l="Jenis Servis">
          <select value={service} onChange={e => setService(e.target.value)} style={inp}>
            {["Cleaning", "Repair", "Install", "Maintenance"].map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field l="Jumlah Tim">
          <select value={teamCount} onChange={e => setTeamCount(parseInt(e.target.value))} style={inp}>
            {[1, 2, 3, 4].map(n => (
              <option key={n} value={n} disabled={n > pickedUnits.length}>
                {n === 1 ? "1 tim (1 order)" : `${n} tim paralel (~${Math.ceil(pickedUnits.length / n)} unit/tim)`}
              </option>
            ))}
          </select>
        </Field>

        {!multi && (
          <>
            <Field l="Teknisi (opsional)">
              <select value={teknisi} onChange={e => setTeknisi(e.target.value)} style={inp}>
                <option value="">— Assign nanti di Planning Order —</option>
                {teknisiOpts.map(t => <option key={t.id} value={t.name}>{t.name}{t.role === "Helper" ? " [H]" : ""}</option>)}
              </select>
            </Field>
            {teknisi && (
              <Field l="Helper (opsional)">
                <select value={helper} onChange={e => setHelper(e.target.value)} style={inp}>
                  <option value="">— Tanpa helper —</option>
                  {teknisiOpts.filter(t => t.name !== teknisi).map(t => <option key={t.id} value={t.name}>{t.name}{t.role === "Helper" ? " [H]" : ""}</option>)}
                </select>
              </Field>
            )}
          </>
        )}

        {multi && (
          <div style={{ marginTop: 6 }}>
            <div style={{ fontSize: 12, color: cs.muted, marginBottom: 8 }}>
              {pickedUnits.length} unit dibagi rata ke {teamCount} tim (~{per} unit/tim). Tiap tim = 1 sub-order & 1 laporan sendiri.
            </div>
            {Array.from({ length: teamCount }, (_, i) => {
              const cnt = pickedUnits.slice(i * per, (i + 1) * per).length;
              if (cnt === 0) return null;
              const tk = teamAssign[i]?.teknisi || "";
              return (
                <div key={i} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: 10, marginBottom: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: cs.green, marginBottom: 6 }}>Tim {i + 1} · {cnt} unit</div>
                  <select value={tk} onChange={e => setTA(i, "teknisi", e.target.value)} style={{ ...inp, marginBottom: 6 }}>
                    <option value="">— Teknisi (assign nanti) —</option>
                    {teknisiOpts.map(t => <option key={t.id} value={t.name}>{t.name}{t.role === "Helper" ? " [H]" : ""}</option>)}
                  </select>
                  {tk && (
                    <select value={teamAssign[i]?.helper || ""} onChange={e => setTA(i, "helper", e.target.value)} style={inp}>
                      <option value="">— Tanpa helper —</option>
                      {teknisiOpts.filter(t => t.name !== tk).map(t => <option key={t.id} value={t.name}>{t.name}{t.role === "Helper" ? " [H]" : ""}</option>)}
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <Field l="Catatan (opsional)"><input value={notes} onChange={e => setNotes(e.target.value)} style={inp} placeholder="cth: bawa tangga, akses lewat lobby" /></Field>
        <div style={{ fontSize: 11, color: cs.muted, marginTop: 6 }}>
          {multi
            ? `🏢 ${teamCount} sub-order paralel dibuat. Tim dgn teknisi → CONFIRMED (cek bentrok otomatis); kosong → PENDING.`
            : teknisi
              ? `⚡ Order langsung CONFIRMED ke ${teknisi}. Sistem cek bentrok jadwal otomatis.`
              : "ℹ️ Tanpa teknisi → order PENDING, assign nanti di Planning Order."}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
          <button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Batal</button>
          <button onClick={submit} disabled={busy || !date}
            style={{ ...btn, flex: 2, background: cs.green, opacity: busy || !date ? 0.6 : 1, cursor: busy || !date ? "not-allowed" : "pointer" }}>
            {busy ? "Proses…" : multi ? `✅ Buat ${teamCount} Sub-Order Tim` : teknisi ? `✅ Buat & Tugaskan ke ${teknisi.split(" ")[0]}` : "✅ Buat Order → Planning Order"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── T3: Ganti Unit AC — retire unit lama + daftarkan pengganti di posisi yang sama.
// Riwayat servis TETAP di unit lama (unit_id lama); tautan dua arah lewat notes.
// Sebelumnya proses ini manual 2 langkah dan sering bikin identitas unit putus.
function GantiUnitModal({ oldUnit, sel, call, showNotif, setUnits, onClose }) {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({
    unit_code: (oldUnit.unit_code || "") + "-R",
    brand: "", ac_type: normalizeMaintenanceAcType(oldUnit.ac_type) || oldUnit.ac_type || "split", capacity_pk: oldUnit.capacity_pk || "",
    refrigerant: oldUnit.refrigerant || "", serial_no: "", year_installed: new Date().getFullYear(),
  });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  const doGanti = async () => {
    if (!f.unit_code.trim()) { showNotif("❌ Kode unit baru wajib"); return; }
    setBusy(true);
    try {
      // 1) Daftarkan unit pengganti (posisi/lokasi & interval ikut unit lama)
      const baru = {
        client_id: sel.id, unit_code: f.unit_code.trim(), location: oldUnit.location || "",
        brand: f.brand || null, ac_type: f.ac_type, capacity_pk: f.capacity_pk || null,
        refrigerant: f.refrigerant || null, serial_no: f.serial_no || null,
        year_installed: f.year_installed || null, status: "active",
        service_interval_months: oldUnit.service_interval_months || null,
        high_freq: oldUnit.high_freq || false,
        // Baseline jadwal: hari pemasangan dihitung sbg "servis" pertama → trigger DB
        // mengisi next_service_date, unit pengganti langsung masuk radar PM.
        last_service_date: today,
        notes: `Pengganti ${oldUnit.unit_code} (${today})${oldUnit.notes ? " · " + oldUnit.notes : ""}`,
      };
      const j1 = await call("save-units", { client_id: sel.id, units: [baru] });
      const savedBaru = (j1.units || [])[0];
      if (!savedBaru) {
        // Respons tak memuat unit — bisa jadi TERSIMPAN di DB tapi balasan janggal.
        // Jangan diklik ulang buta (risiko unit dobel) — refresh dulu.
        showNotif("⚠️ Respons server janggal — refresh daftar unit dulu sebelum coba lagi (cek apakah unit pengganti sudah masuk).");
        return;
      }
      // 2) Retire unit lama + tautan ke pengganti — kalau gagal, beri tahu (jangan senyap)
      try {
        const j2 = await call("save-units", { client_id: sel.id, units: [{ ...oldUnit, status: "retired", notes: `${oldUnit.notes ? oldUnit.notes + " · " : ""}Diganti ${today} → ${savedBaru.unit_code}` }] });
        const savedLama = (j2.units || [])[0] || { ...oldUnit, status: "retired" };
        setUnits(prev => [...prev.filter(x => x.id !== savedLama.id && x.id !== savedBaru.id), savedLama, savedBaru]
          .sort((a, b) => String(a.unit_code).localeCompare(String(b.unit_code))));
        showNotif(`✅ ${oldUnit.unit_code} di-retire → pengganti ${savedBaru.unit_code} aktif. Riwayat lama tetap tersimpan di unit lama.`);
      } catch (e2) {
        setUnits(prev => [...prev.filter(x => x.id !== savedBaru.id), savedBaru].sort((a, b) => String(a.unit_code).localeCompare(String(b.unit_code))));
        showNotif(`⚠️ Unit baru ${savedBaru.unit_code} terdaftar, tapi retire ${oldUnit.unit_code} gagal: ${e2.message} — retire manual via Edit.`);
      }
      onClose();
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setBusy(false); }
  };

  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 4 }}>♻️ Ganti Unit — {oldUnit.unit_code}</div>
      <div style={{ fontSize: 12, color: cs.muted, marginBottom: 12 }}>
        {oldUnit.location || "(tanpa lokasi)"} · unit lama jadi <b>Retired</b> (riwayat servis tetap tersimpan), pengganti terdaftar aktif di posisi yang sama.
      </div>
      <Field l="Kode Unit Baru *"><input value={f.unit_code} onChange={e => set("unit_code", e.target.value)} style={inp} /></Field>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field l="Merk"><input value={f.brand} onChange={e => set("brand", e.target.value)} style={inp} placeholder="mis. Daikin" /></Field>
        <Field l="Kapasitas (PK)"><input type="number" step="any" min="0" value={f.capacity_pk} onChange={e => set("capacity_pk", e.target.value)} style={inp} /></Field>
        <Field l="Refrigerant"><input value={f.refrigerant} onChange={e => set("refrigerant", e.target.value)} style={inp} placeholder="R32" /></Field>
        <Field l="Serial No."><input value={f.serial_no} onChange={e => set("serial_no", e.target.value)} style={inp} placeholder="dari nameplate" /></Field>
        <Field l="Tahun Pasang"><input type="number" value={f.year_installed} onChange={e => set("year_installed", e.target.value)} style={inp} /></Field>
        <Field l="Jenis">
          <select value={f.ac_type} onChange={e => set("ac_type", e.target.value)} style={inp}>
            {AC_TYPES.map(t => <option key={t} value={t}>{AC_TYPE_LABELS[t]}</option>)}
          </select>
        </Field>
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
        <button onClick={onClose} style={btnGhost}>Batal</button>
        <button onClick={doGanti} disabled={busy} style={{ ...btn, opacity: busy ? 0.6 : 1 }}>{busy ? "⏳ Memproses…" : "♻️ Ganti Unit"}</button>
      </div>
    </Overlay>
  );
}

export function UnitFormModal({ unit, onClose, onSave }) {
  const isEdit = !!unit.id;
  const [f, setF] = useState({
    unit_code: unit.unit_code || "", location: unit.location || "",
    brand: unit.brand || "", ac_type: normalizeMaintenanceAcType(unit.ac_type) || unit.ac_type || "split",
    capacity_pk: unit.capacity_pk || "", refrigerant: unit.refrigerant || "R32",
    status: unit.status || "active", service_interval_months: unit.service_interval_months ?? 3,
    high_freq: unit.high_freq === true,
    notes: unit.notes || "", serial_no: unit.serial_no || "", year_installed: unit.year_installed ?? null,
    unit_group: UNIT_GROUPS.includes(unit.unit_group) ? unit.unit_group : "Other",
    id: unit.id,
  });
  const [error, setError] = useState("");
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const save = () => {
    if (!f.unit_code.trim()) { setError("Kode unit wajib diisi."); return; }
    if (isVrvType(f.ac_type) && capacityPkNumber(f.capacity_pk) == null) { setError("Kapasitas VRV wajib angka positif sesuai unit, misalnya 7,63 PK."); return; }
    onSave({ ...f, unit_code: f.unit_code.trim() });
  };
  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 12 }}>
        {isEdit ? "✏️ Edit Unit" : "➕ Tambah Unit"}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Field l="Kode Unit *"><input value={f.unit_code} onChange={e => set("unit_code", e.target.value)} style={inp} placeholder="AC-01" /></Field>
        <Field l="Lokasi"><input value={f.location} onChange={e => set("location", e.target.value)} style={inp} placeholder="Lantai 2 — Ruang Rapat" /></Field>
        <Field l="Brand"><input value={f.brand} onChange={e => set("brand", e.target.value)} style={inp} placeholder="Daikin / Gree / LG…" /></Field>
        <Field l="Jenis AC"><select value={f.ac_type} onChange={e => set("ac_type", e.target.value)} style={inp}>{AC_TYPES.map(t => <option key={t} value={t}>{AC_TYPE_LABELS[t]}</option>)}</select></Field>
        <Field l="Kapasitas (PK)"><input type="number" value={f.capacity_pk || ""} onChange={e => set("capacity_pk", e.target.value)} style={inp} placeholder="1" min="0" step="any" /></Field>
        <Field l="Refrigerant"><select value={f.refrigerant} onChange={e => set("refrigerant", e.target.value)} style={inp}>{REFRIGERANTS.map(r => <option key={r}>{r}</option>)}</select></Field>
        <Field l="Status"><select value={f.status} onChange={e => set("status", e.target.value)} style={inp}>{STATUSES.map(s => <option key={s}>{s}</option>)}</select></Field>
        <Field l="Grup (view)"><select value={f.unit_group} onChange={e => set("unit_group", e.target.value)} style={inp}>{UNIT_GROUPS.map(g => <option key={g}>{g}</option>)}</select></Field>
        <Field l="Interval PM (bulan)">
          <input type="number" min="0.5" max="24" step="0.5" value={f.service_interval_months} onChange={e => set("service_interval_months", e.target.value === "" ? "" : Number(e.target.value))} style={inp} />
        </Field>
      </div>
      <Field l="Catatan / model unit"><textarea value={f.notes} onChange={e => set("notes", e.target.value)} style={{ ...inp, minHeight: 60, marginTop: 8 }} /></Field>
      {isVrvType(f.ac_type) && <div style={{ color: cs.muted, fontSize: 11, marginTop: 8 }}>Indoor dan outdoor dicatat terpisah. Tarif VRV harus diatur khusus; bukan tarif Split Wall.</div>}
      {error && <div role="alert" style={{ color: cs.red, fontSize: 12, marginTop: 8 }}>{error}</div>}
      <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, cursor: "pointer", color: cs.text, fontSize: 13 }}>
        <input type="checkbox" checked={!!f.high_freq} onChange={e => set("high_freq", e.target.checked)} />
        <span>⚡ Unit intensitas tinggi (cleaning lebih sering, mis. 2-mingguan/bulanan)
          <span style={{ display: "block", color: cs.muted, fontSize: 11 }}>Dikeluarkan dari PPM Calendar; muncul di checklist khusus tab Unit.</span>
        </span>
      </label>
      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
        <button onClick={onClose} style={btnGhost}>Batal</button>
        <button onClick={save} style={btn}>Simpan</button>
      </div>
    </Overlay>
  );
}

function portalQrData(url) {
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  return qr.createDataURL(5, 16);
}

function UnitQrModal({ unit, sel, onClose }) {
  const portalBase = "https://app.aclean.id/status/";
  const url = portalBase + (sel.portal_token || "");
  const unitUrl = url + "?unit=" + encodeURIComponent(unit.unit_code);
  const qr = portalQrData(unitUrl);
  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 12 }}>QR Unit — {unit.unit_code}</div>
      <div style={{ textAlign: "center" }}>
        <img alt="QR" src={qr} style={{ width: 200, height: 200, borderRadius: 12, background: "#fff", display: "block", margin: "0 auto 12px" }} />
        <div style={{ fontSize: 12, color: cs.muted, marginBottom: 8 }}>{unit.location && <b>{unit.location}</b>}</div>
        <div style={{ fontSize: 11, color: cs.muted, wordBreak: "break-all", padding: "4px 8px", background: cs.surface, borderRadius: 6, marginBottom: 12 }}>{unitUrl}</div>
        <button onClick={() => { navigator.clipboard?.writeText(unitUrl); }} style={{ ...btnGhost, fontSize: 12, width: "100%" }}>📋 Salin URL Unit</button>
      </div>
    </Overlay>
  );
}

const CSV_COLUMNS = ["unit_code", "location", "brand", "ac_type", "capacity_pk", "refrigerant", "status", "service_interval_months"];

export function CsvImportModal({ sel, call, setUnits, showNotif, onClose }) {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const parseCsv = (text) => {
    let lines;
    try { lines = parseMaintenanceCsv(text); } catch (error) { setRows(null); setErr(error.message); return; }
    if (lines.length < 2) { setRows(null); setErr("CSV minimal 1 baris header + 1 baris data"); return; }
    const header = lines[0].map(h => h.trim().toLowerCase().replace(/^\ufeff/, ""));
    if (!header.includes("unit_code") || new Set(header).size !== header.length) { setRows(null); setErr("Header unit_code wajib dan tidak boleh ada header ganda"); return; }
    const parsed = [];
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].every(c => !c.trim())) continue;
      const cols = lines[i].map(c => c.trim());
      if (cols.length !== header.length) { setRows(null); setErr(`Baris ${i + 1}: jumlah kolom tidak sesuai header`); return; }
      const row = {};
      header.forEach((h, idx) => { row[h] = cols[idx] || ""; });
      if (!row.unit_code) { setRows(null); setErr(`Baris ${i + 1}: unit_code wajib`); return; }
      if (parsed.some(x => x.unit_code.toLowerCase() === row.unit_code.toLowerCase())) { setRows(null); setErr(`Baris ${i + 1}: kode unit ganda dalam file`); return; }
      const acType = normalizeMaintenanceAcType(row.ac_type || "split");
      if (!acType) { setRows(null); setErr(`Baris ${i + 1}: tipe AC "${row.ac_type}" tidak dikenal; tidak diubah otomatis menjadi Split Wall.`); return; }
      if (row.status && !STATUSES.includes(row.status)) { setRows(null); setErr(`Baris ${i + 1}: status tidak dikenal`); return; }
      if (row.refrigerant && !REFRIGERANTS.includes(row.refrigerant)) { setRows(null); setErr(`Baris ${i + 1}: refrigerant tidak dikenal`); return; }
      if (row.service_interval_months && (!Number.isInteger(Number(row.service_interval_months)) || Number(row.service_interval_months) <= 0)) { setRows(null); setErr(`Baris ${i + 1}: interval harus bilangan bulat positif`); return; }
      const capacity = capacityPkNumber(row.capacity_pk);
      if (row.capacity_pk && capacity == null) { setRows(null); setErr(`Baris ${i + 1}: kapasitas tidak valid`); return; }
      if (isVrvType(acType) && capacity == null) { setRows(null); setErr(`Baris ${i + 1}: kapasitas VRV wajib angka positif.`); return; }
      parsed.push({
        unit_code: row.unit_code,
        location: row.location || "",
        brand: row.brand || "",
        ac_type: acType,
        capacity_pk: capacity,
        refrigerant: REFRIGERANTS.includes(row.refrigerant) ? row.refrigerant : "R32",
        status: STATUSES.includes(row.status) ? row.status : "active",
        service_interval_months: Number(row.service_interval_months) > 0 ? Number(row.service_interval_months) : 3,
        client_id: sel.id,
      });
    }
    if (!parsed.length) { setRows(null); setErr("Tidak ada baris valid ditemukan (kolom unit_code wajib ada)"); return; }
    setRows(parsed); setErr("");
  };

  const onFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => parseCsv(ev.target.result);
    reader.readAsText(file, "UTF-8");
  };

  const doImport = async () => {
    if (!rows?.length) return;
    setBusy(true);
    let savedCount = 0;
    try {
      for (const row of rows) {
        const j = await call("save-units", { client_id: sel.id, units: [row] });
        if (!j.units?.[0]?.id) throw new Error("Respons penyimpanan tidak lengkap");
        const saved = j.units[0];
        savedCount++;
        setUnits(prev => [...prev.filter(u => u.id !== saved.id), saved].sort((a, b) => a.unit_code.localeCompare(b.unit_code)));
      }
      showNotif(`✅ ${savedCount} unit berhasil diimport`);
      onClose();
    } catch (e) {
      setRows(null);
      setErr(`${savedCount} unit terkonfirmasi tersimpan. Baris berikutnya belum dapat dipastikan: ${e.message}. Tutup dan muat ulang daftar; periksa kode sebelum mengimpor sisa data. Jangan ulang seluruh file.`);
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 10 }}>📥 Import Unit via CSV</div>
      <div style={{ fontSize: 12, color: cs.muted, marginBottom: 10 }}>
        Kolom CSV: <code style={{ color: cs.accent }}>unit_code, location, brand, ac_type, capacity_pk, refrigerant, status, service_interval_months</code><br />
        ac_type: split / cassette / standing / floor (Split Duct) / vrv_indoor / vrv_outdoor · status: active/rusak/retired · PK desimal memakai titik (7.63)
      </div>
      <input type="file" accept=".csv,text/csv" onChange={onFile} style={{ fontSize: 13, color: cs.text, marginBottom: 8 }} />
      {err && <div style={{ color: cs.red, fontSize: 12, marginBottom: 8 }}>❌ {err}</div>}
      {rows && (
        <>
          <div style={{ fontSize: 12, color: cs.green, marginBottom: 8 }}>✅ {rows.length} unit siap diimport — preview:</div>
          <div style={{ maxHeight: 200, overflowY: "auto", fontSize: 12, background: cs.surface, borderRadius: 8, border: "1px solid " + cs.border, marginBottom: 10 }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>{["Kode", "Lokasi", "Brand", "Jenis", "PK", "Status"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{rows.slice(0, 20).map((r, i) => (
                <tr key={i}>
                  <td style={td}>{r.unit_code}</td>
                  <td style={td}>{r.location || "—"}</td>
                  <td style={td}>{r.brand || "—"}</td>
                  <td style={td}>{r.ac_type}</td>
                  <td style={td}>{r.capacity_pk || "—"}</td>
                  <td style={td}>{r.status}</td>
                </tr>
              ))}{rows.length > 20 && <tr><td colSpan={6} style={{ ...td, color: cs.muted }}>…dan {rows.length - 20} unit lainnya</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button onClick={onClose} style={btnGhost}>Batal</button>
        <button onClick={doImport} disabled={!rows || busy} style={{ ...btn, opacity: (!rows || busy) ? .5 : 1 }}>
          {busy ? "Mengimport…" : `Import ${rows?.length || 0} Unit`}
        </button>
      </div>
    </Overlay>
  );
}

// ─────────── HISTORY TAB ───────────
function HistoryTab({ units, logs, setLogs, sel, call, showNotif, showConfirm, isOwner, apiFetch }) {
  const [open, setOpen] = useState(null);
  const [addFor, setAddFor] = useState(null);
  const [catFilter, setCatFilter] = useState("all");
  const [uploadingLogId, setUploadingLogId] = useState(null);

  const logsByUnit = (uid) => {
    let ul = logs.filter(l => l.unit_id === uid);
    if (catFilter !== "all") ul = ul.filter(l => (l.service_category || "cuci_rutin") === catFilter);
    return ul.sort((a, b) => (b.service_date || "").localeCompare(a.service_date || ""));
  };

  const uploadLogPhoto = async (logId, currentPhotos, file) => {
    setUploadingLogId(logId);
    try {
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
      const up = await apiFetch("/api/upload-foto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ base64: b64, filename: file.name, mimeType: file.type, folder: `maintenance/${sel.id}` }) });
      const uj = await up.json().catch(() => ({}));
      if (!uj.key) { showNotif("❌ Upload gagal"); return; }
      const newPhotos = [...(Array.isArray(currentPhotos) ? currentPhotos : []), uj.key];
      const j = await call("update-log", { id: logId, photos: newPhotos });
      setLogs(p => p.map(l => l.id === logId ? { ...l, photos: newPhotos } : l));
      showNotif("✅ Foto ditambahkan");
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setUploadingLogId(null); }
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 12, color: cs.muted, marginRight: 4 }}>Filter:</span>
        {[["all","Semua"],["cuci_rutin","Cuci Rutin"],["inspeksi","Inspeksi"],["perbaikan","Perbaikan"],["pengecekan","Cek Saja"]].map(([k,l]) => (
          <button key={k} onClick={() => setCatFilter(k)} style={catFilter === k ? { ...tabActive, padding: "4px 10px", fontSize: 12 } : { ...tabBtn, padding: "4px 10px", fontSize: 12 }}>{l}</button>
        ))}
      </div>
      {units.map(u => {
        const ul = logsByUnit(u.id);
        const isOpen = open === u.id;
        return (
          <div key={u.id} style={{ ...card, padding: 0, marginBottom: 10 }}>
            <div onClick={() => setOpen(isOpen ? null : u.id)} style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", cursor: "pointer" }}>
              <b style={{ color: cs.text }}>{u.unit_code}</b>
              <span style={{ color: cs.muted, fontSize: 12 }}>{u.location} · {u.brand} {u.capacity_pk}PK</span>
              {statusPill(u.status)}
              <span style={{ color: cs.muted, fontSize: 12 }}>{ul.length} riwayat</span>
              <button onClick={e => { e.stopPropagation(); setAddFor(u); }} style={{ ...miniBtn, marginLeft: "auto" }}>+ Log</button>
              <span style={{ color: cs.muted, transform: isOpen ? "rotate(90deg)" : "none", transition: ".2s" }}>▶</span>
            </div>
            {isOpen && (
              <div style={{ borderTop: "1px solid " + cs.border, padding: 14 }}>
                {ul.length === 0 ? <div style={{ color: cs.muted, fontSize: 12 }}>Belum ada riwayat.</div> :
                  ul.map(l => {
                    const mats = Array.isArray(l.materials) ? l.materials.filter(m => m.nama) : [];
                    const photos = Array.isArray(l.photos) ? l.photos.filter(Boolean) : [];
                    return (
                      <div key={l.id} style={{ borderLeft: "2px solid " + cs.border, paddingLeft: 12, marginBottom: 14 }}>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          <b style={{ color: cs.text }}>{l.service_type || "Servis"}</b>
                          <span style={{ color: cs.muted, fontSize: 12 }}>{fmtDate(l.service_date)}</span>
                          {l.service_category && l.service_category !== "cuci_rutin" && (
                            <span style={{ background: cs.accent + "15", color: cs.accent, padding: "1px 8px", borderRadius: 6, fontSize: 11 }}>
                              {SERVICE_CATEGORY_LABELS[l.service_category] || l.service_category}
                            </span>
                          )}
                          {l.service_category === "pengecekan" && <span style={pillGray}>Non-billable</span>}
                          {l.cost > 0 && <span style={pillYellow}>{fmtRp(l.cost)}</span>}
                          {l.invoiced && <span style={pillGreen}>✓ Invoiced</span>}
                          <label style={{ ...miniBtn, cursor: "pointer", opacity: uploadingLogId === l.id ? .5 : 1, marginLeft: "auto" }} title="Tambah foto">
                            {uploadingLogId === l.id ? "⏳" : "📷"}
                            <input type="file" accept="image/*" style={{ display: "none" }} disabled={uploadingLogId === l.id}
                              onChange={e => { if (e.target.files[0]) uploadLogPhoto(l.id, l.photos, e.target.files[0]); e.target.value = ""; }} />
                          </label>
                          {isOwner && (
                            <button onClick={async () => {
                              if (!(await showConfirm({ title: "Hapus log?", message: "Hapus riwayat ini?" }))) return;
                              try { await call("delete-log", { id: l.id }); setLogs(p => p.filter(x => x.id !== l.id)); showNotif("✅ Dihapus"); }
                              catch (e) { showNotif("❌ " + e.message); }
                            }} style={{ ...miniBtn, color: cs.red }}>🗑</button>
                          )}
                        </div>
                        {l.description && <div style={{ fontSize: 13, color: cs.text, margin: "3px 0" }}>{l.description}</div>}
                        <div style={{ color: cs.muted, fontSize: 12 }}>👷 {l.technician || "—"}</div>
                        {mats.length > 0 && (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5 }}>
                            {mats.map((m, i) => (
                              <span key={i} style={{ background: cs.accent + "15", border: "1px solid " + cs.accent + "30", color: cs.accent, padding: "1px 8px", borderRadius: 6, fontSize: 11 }}>
                                {m.nama} {m.qty}{m.satuan || ""}
                              </span>
                            ))}
                          </div>
                        )}
                        {photos.length > 0 && (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                            {photos.map((p, i) => (
                              <MaintenanceLogPhoto key={`${p}-${i}`} photo={p} />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        );
      })}
      {addFor && (
        <LogModal unit={addFor} apiFetch={apiFetch} showNotif={showNotif} sel={sel} onClose={() => setAddFor(null)} onSave={async (payload) => {
          try {
            const j = await call("create-log", { ...payload, unit_id: addFor.id, client_id: sel.id });
            setLogs(p => [j.log, ...p]);
            setAddFor(null);
            showNotif("✅ Log ditambahkan");
          } catch (e) { showNotif("❌ " + e.message); }
        }} />
      )}
    </div>
  );
}

function MaintenanceLogPhoto({ photo }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const src = `/api/foto?key=${encodeURIComponent(photo)}`;
  return <div style={{ width: 72, minHeight: 54 }}>
    {failed ? <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}
      title="Foto tidak dapat dibaca; coba lagi" style={{ ...miniBtn, color: cs.red, fontSize: 10 }}>⚠ Foto gagal<br />Coba lagi</button>
      : <a href={src} target="_blank" rel="noreferrer" style={{ width: 72, height: 54, borderRadius: 7, overflow: "hidden", display: "block", border: "1px solid " + cs.border }}>
        <img key={attempt} alt="Foto riwayat" src={src} onError={() => setFailed(true)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      </a>}
  </div>;
}

export function LogModal({ unit, apiFetch, showNotif, sel, onClose, onSave }) {
  const [f, setF] = useState({
    service_date: new Date().toISOString().slice(0, 10),
    service_type: "Cuci Rutin",
    technician: "", cost: "", description: "",
    materials: [],
    photos: [],
  });
  const [uploading, setUploading] = useState(false);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  const addMaterial = () => setF(p => ({ ...p, materials: [...p.materials, { nama: "", qty: "", satuan: "pcs" }] }));
  const setMat = (i, k, v) => setF(p => {
    const m = [...p.materials];
    m[i] = { ...m[i], [k]: v };
    return { ...p, materials: m };
  });
  const removeMat = (i) => setF(p => ({ ...p, materials: p.materials.filter((_, idx) => idx !== i) }));

  const [failedPhotos, setFailedPhotos] = useState([]);
  const uploadPhotos = async (files) => {
    if (!files.length || uploading) return;
    setUploading(true);
    const keys = [];
    const failed = [];
    try {
      for (const file of files) {
        try {
          const b64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          const response = await apiFetch("/api/upload-foto", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ base64: b64, filename: file.name, mimeType: file.type, folder: `maintenance/${sel.id}` }),
          });
          const result = await response.json().catch(() => ({}));
          if (response.ok && result.key) keys.push(result.key);
          else failed.push(file);
        } catch { failed.push(file); }
      }
      setF(p => ({ ...p, photos: [...p.photos, ...keys] }));
      setFailedPhotos(failed);
      if (failed.length) showNotif(`⚠ ${failed.length} foto belum tersimpan. Coba ulang atau hapus dari antrean.`);
    } finally { setUploading(false); }
  };
  const pickPhotos = (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    const room = Math.max(0, 5 - f.photos.length);
    if (files.length > room) showNotif(`⚠ Maksimal 5 foto; ${files.length - room} foto tidak dipilih.`);
    uploadPhotos(files.slice(0, room));
  };

  const removePhoto = (idx) => setF(p => ({ ...p, photos: p.photos.filter((_, i) => i !== idx) }));

  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 4 }}>Tambah Log — {unit.unit_code}</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
        <Field l="Tanggal *">
          <input type="date" value={f.service_date} onChange={e => set("service_date", e.target.value)} style={inp} />
        </Field>
        <Field l="Jenis Servis">
          <select value={f.service_type} onChange={e => set("service_type", e.target.value)} style={inp}>
            {SERVICE_TYPES_LOG.map(s => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field l="Teknisi">
          <input value={f.technician} onChange={e => set("technician", e.target.value)} style={inp} />
        </Field>
        <Field l="Biaya (Rp)">
          <input type="number" value={f.cost ?? ""} onChange={e => set("cost", e.target.value)} style={inp} />
        </Field>
      </div>
      <Field l="Deskripsi">
        <textarea value={f.description} onChange={e => set("description", e.target.value)} style={{ ...inp, minHeight: 56, resize: "vertical" }} />
      </Field>

      {/* Materials */}
      <div style={{ marginTop: 10 }}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 12, color: cs.muted }}>🔧 Material / Bahan</span>
          <button type="button" onClick={addMaterial} style={{ ...miniBtn, marginLeft: "auto", fontSize: 11 }}>+ Tambah</button>
        </div>
        {f.materials.map((m, i) => (
          <div key={i} style={{ display: "flex", gap: 6, marginBottom: 5, alignItems: "center" }}>
            <input placeholder="Nama material" value={m.nama} onChange={e => setMat(i, "nama", e.target.value)} style={{ ...inp, flex: 2 }} />
            <input placeholder="Qty" type="number" value={m.qty} onChange={e => setMat(i, "qty", e.target.value)} style={{ ...inp, width: 60, flex: "none" }} />
            <select value={m.satuan} onChange={e => setMat(i, "satuan", e.target.value)} style={{ ...inp, width: 70, flex: "none" }}>
              {MATERIAL_UNITS.map(u => <option key={u}>{u}</option>)}
            </select>
            <button type="button" onClick={() => removeMat(i)} style={{ ...miniBtn, color: cs.red, flexShrink: 0 }}>✕</button>
          </div>
        ))}
      </div>

      {/* Photo upload */}
      <div style={{ marginTop: 10 }}>
        <div style={{ fontSize: 12, color: cs.muted, marginBottom: 6 }}>📷 Foto (maks 5)</div>
        {f.photos.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {f.photos.map((key, i) => (
              <div key={i} style={{ position: "relative" }}>
                <img alt="preview" src={`/api/foto?key=${encodeURIComponent(key)}`} style={{ width: 72, height: 54, objectFit: "cover", borderRadius: 7, border: "1px solid " + cs.border }} />
                <button onClick={() => removePhoto(i)} style={{ position: "absolute", top: -6, right: -6, background: cs.red, color: "#fff", border: "none", borderRadius: "50%", width: 18, height: 18, fontSize: 10, cursor: "pointer", lineHeight: 1 }}>✕</button>
              </div>
            ))}
          </div>
        )}
        {failedPhotos.length > 0 && <div role="alert" style={{ color: cs.red, fontSize: 12, marginBottom: 8 }}>
          Foto belum tersimpan: {failedPhotos.map(file => file.name).join(", ")}
          <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
            <button type="button" disabled={uploading} onClick={() => uploadPhotos(failedPhotos)} style={miniBtn}>Coba ulang foto gagal</button>
            <button type="button" disabled={uploading} onClick={() => setFailedPhotos([])} style={miniBtn}>Hapus foto gagal dari antrean</button>
          </div>
        </div>}
        {f.photos.length < 5 && failedPhotos.length === 0 && (
          <label style={{ display: "inline-block", cursor: "pointer" }}>
            <input type="file" accept="image/*" multiple onChange={pickPhotos} style={{ display: "none" }} />
            <span style={{ ...miniBtn, color: uploading ? cs.muted : cs.text, display: "inline-block" }}>
              {uploading ? "Mengupload…" : "📁 Pilih Foto"}
            </span>
          </label>
        )}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
        <button onClick={onClose} style={btnGhost}>Batal</button>
        <button onClick={() => onSave(f)} disabled={uploading || failedPhotos.length > 0} style={{ ...btn, opacity: uploading || failedPhotos.length ? .5 : 1 }}>Simpan</button>
      </div>
    </Overlay>
  );
}

// ─────────── HISTORY SERVICE TAB (kumpulan invoice per perusahaan) ───────────
const INV_STATUS_STYLE = {
  PAID: pillGreen,
  PARTIAL_PAID: pillYellow,
  UNPAID: pillYellow,
  OVERDUE: { background: (cs.red || "#ef4444") + "22", color: cs.red || "#ef4444", padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 },
  PENDING_APPROVAL: pillBlue,
  APPROVED: pillBlue,
  DRAFT: pillGray,
};
function svcCategory(inv) {
  const s = ((inv.service || "") + " " + (inv.invoice_type || "")).toLowerCase();
  if (/clean|cuci/.test(s)) return "Cleaning";
  if (/install|pasang|instalasi/.test(s)) return "Install";
  if (/complain|komplain|keluhan/.test(s)) return "Complain";
  if (/repair|perbaik|freon|sparepart|servis|service/.test(s)) return "Repair";
  return "Lainnya";
}
function HistoryServiceTab({ sel, call, showNotif }) {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [cat, setCat] = useState("Semua");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    call("list-invoices", { client_id: sel.id })
      .then(j => { if (alive) setInvoices(j.invoices || []); })
      .catch(e => { if (alive) showNotif("❌ " + e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [sel.id, call, showNotif]);

  const CATS = ["Semua", "Cleaning", "Install", "Repair", "Complain", "Lainnya"];
  const counts = {};
  invoices.forEach(iv => { const c = svcCategory(iv); counts[c] = (counts[c] || 0) + 1; });
  const shown = cat === "Semua" ? invoices : invoices.filter(iv => svcCategory(iv) === cat);

  const paidOf = (iv) => {
    const pa = Number(iv.paid_amount) || 0;
    if (pa > 0) return pa;
    return iv.status === "PAID" ? (Number(iv.total) || 0) : 0;
  };
  const totalBilled = shown.reduce((s, iv) => s + (Number(iv.total) || 0), 0);
  const totalPaid = shown.reduce((s, iv) => s + paidOf(iv), 0);
  const outstanding = totalBilled - totalPaid;

  if (loading) return <div style={{ color: cs.muted, padding: 16 }}>Memuat invoice…</div>;

  return (
    <div>
      <div style={{ color: cs.muted, fontSize: 12, marginBottom: 12 }}>
        Semua invoice yang tersambung ke <b style={{ color: cs.text }}>{sel.name}</b> — dari jalur Order/Report maupun Invoice B2B.
      </div>

      {/* Ringkasan */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 14 }}>
        <KpiCard label="Total Invoice" value={shown.length} sub={`dari ${invoices.length} total`} color={cs.accent} />
        <KpiCard label="Total Ditagih" value={fmtRp(totalBilled)} sub="nilai invoice" color={cs.text} />
        <KpiCard label="Sudah Dibayar" value={fmtRp(totalPaid)} sub="terlunasi" color={cs.green} />
        <KpiCard label="Outstanding" value={fmtRp(outstanding)} sub="belum dibayar" color={outstanding > 0 ? (cs.yellow || "#eab308") : cs.muted} />
      </div>

      {/* Filter kategori */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {CATS.map(c => (
          <button key={c} onClick={() => setCat(c)} style={cat === c ? tabActive : tabBtn}>
            {c}{c !== "Semua" && counts[c] ? ` (${counts[c]})` : ""}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div style={{ color: cs.muted, padding: 16 }}>Belum ada invoice{cat !== "Semua" ? ` kategori ${cat}` : ""}.</div>
      ) : (
        <div style={{ ...card, padding: 0, overflow: "hidden" }}>
          {shown.map(iv => {
            const stStyle = INV_STATUS_STYLE[iv.status] || pillGray;
            const c = svcCategory(iv);
            return (
              <div key={iv.id} style={{ display: "flex", gap: 12, alignItems: "center", padding: "11px 14px", borderBottom: "1px solid " + cs.border, flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontFamily: "monospace", fontWeight: 700, color: cs.accent, fontSize: 12 }}>{iv.id}</span>
                    <span style={pillBlue}>{c}</span>
                    {iv.job_id && <span style={{ fontSize: 10, color: cs.muted, fontFamily: "monospace" }}>{iv.job_id}</span>}
                  </div>
                  <div style={{ fontSize: 12, color: cs.muted, marginTop: 3 }}>
                    {iv.service || "—"} · {iv.units || 1} unit · {fmtDate(iv.created_at)}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 700, color: cs.text }}>{fmtRp(iv.total)}</div>
                  {paidOf(iv) > 0 && paidOf(iv) < (Number(iv.total) || 0) && (
                    <div style={{ fontSize: 10, color: cs.muted }}>dibayar {fmtRp(paidOf(iv))}</div>
                  )}
                </div>
                <span style={stStyle}>{iv.status}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────── STATS TAB ───────────
function StatsTab({ units, logs, sel, call, onSuggestReplace }) {
  // ── Analisis "unit boros" — follow-up terbuka jadi salah satu sinyal skor ──
  const [openFollowups, setOpenFollowups] = useState([]);
  const [fuLoadErr, setFuLoadErr] = useState(false);
  // Deps SENGAJA hanya sel?.id — `call` bergantung apiFetch yang dibuat ulang tiap
  // render App (trap sama dgn loadClients di atas): kalau `call` jadi dep, efek
  // re-fire tiap render App → spam POST list-followups selama tab Statistik terbuka.
  useEffect(() => {
    let alive = true;
    if (!sel || !call) return;
    setFuLoadErr(false);
    call("list-followups", { client_id: sel.id })
      .then(j => { if (alive) setOpenFollowups(j.followups || []); })
      .catch(() => { if (alive) setFuLoadErr(true); }); // jangan senyap total — tampilkan note di section
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id]);
  const kandidat = useMemo(() => borosRanking(units, logs, openFollowups), [units, logs, openFollowups]);

  const totalServis = logs.length;
  const totalCost = logs.reduce((s, l) => s + (Number(l.cost) || 0), 0);
  const invoiced = logs.filter(l => l.invoiced).length;
  const avgCost = totalServis ? Math.round(totalCost / totalServis) : 0;

  // Unit ranked by service count
  const unitCount = {};
  logs.forEach(l => { unitCount[l.unit_id] = (unitCount[l.unit_id] || 0) + 1; });
  const unitRanked = units
    .map(u => ({ ...u, count: unitCount[u.id] || 0, cost: logs.filter(l => l.unit_id === u.id).reduce((s, l) => s + (Number(l.cost) || 0), 0) }))
    .sort((a, b) => b.count - a.count);

  // Monthly cost (last 6 months)
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    return { key: d.toISOString().slice(0, 7), label: d.toLocaleDateString("id-ID", { month: "short", year: "2-digit" }) };
  });
  const monthCost = {};
  logs.forEach(l => {
    const mk = (l.service_date || "").slice(0, 7);
    monthCost[mk] = (monthCost[mk] || 0) + (Number(l.cost) || 0);
  });
  const maxM = Math.max(1, ...months.map(m => monthCost[m.key] || 0));

  // Next PM due
  const overdue = units.filter(u => u.next_service_date && u.next_service_date < new Date().toISOString().slice(0, 10));
  const dueSoon = units.filter(u => {
    if (!u.next_service_date) return false;
    const d = daysUntil(u.next_service_date);
    return d !== null && d >= 0 && d <= 14;
  });

  return (
    <div>
      {/* KPI row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 10, marginBottom: 16 }}>
        <KpiCard label="Total Servis" value={totalServis} sub="semua log" />
        <KpiCard label="Total Biaya" value={fmtRp(totalCost)} sub="semua log" color={cs.accent} />
        <KpiCard label="Rata-rata Biaya" value={fmtRp(avgCost)} sub="per servis" />
        <KpiCard label="Sudah Invoiced" value={invoiced} sub={`dari ${totalServis} log`} color={cs.green} />
        <KpiCard label="PM Terlambat" value={overdue.length} sub="unit" color={overdue.length ? cs.red : cs.green} />
        <KpiCard label="PM <14 Hari" value={dueSoon.length} sub="unit" color={dueSoon.length ? cs.yellow : cs.muted} />
      </div>

      {/* ── Kandidat ganti unit / test press — analisis "unit boros" ── */}
      <div style={{ ...card, marginBottom: 14, borderLeft: "4px solid " + (kandidat.some(r => r.level === "GANTI") ? cs.red : kandidat.length ? (cs.yellow || "#eab308") : cs.green) }}>
        <div style={{ fontWeight: 700, color: cs.text, fontSize: 13, marginBottom: 4 }}>
          💸 Kandidat Ganti Unit / Test Press {kandidat.length > 0 && `(${kandidat.length})`}
        </div>
        <div style={{ fontSize: 11, color: cs.muted, marginBottom: kandidat.length ? 10 : 0 }}>
          Skor dari frekuensi perbaikan, indikasi bocor freon, temuan terbuka, kesehatan terkini (+ umur & biaya bila terisi).
          Skor ≥{BOROS_LEVEL_GANTI} = rekomendasi ganti/test press, di bawahnya = pantau ketat.
          {fuLoadErr && <span style={{ color: cs.yellow || "#eab308" }}> ⚠️ Data temuan gagal dimuat — skor dihitung tanpa komponen follow-up.</span>}
        </div>
        {kandidat.length === 0 ? (
          <div style={{ fontSize: 12, color: cs.green }}>✅ Tidak ada kandidat — belum ada unit dengan sinyal boros dari riwayat servis.</div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {kandidat.map(({ unit: u, score, level, reasons }) => {
              const col = level === "GANTI" ? cs.red : (cs.yellow || "#eab308");
              return (
                <div key={u.id} style={{ background: cs.surface, border: "1px solid " + col + "44", borderRadius: 8, padding: "8px 12px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <b style={{ color: cs.text, fontSize: 13 }}>{u.unit_code}</b>
                    <span style={{ fontSize: 11, color: cs.muted }}>{u.location || ""} {u.brand ? "· " + u.brand : ""} {u.capacity_pk ? "· " + u.capacity_pk + "PK" : ""}</span>
                    <span style={{ marginLeft: "auto", background: col + "22", color: col, padding: "2px 10px", borderRadius: 999, fontSize: 11, fontWeight: 800 }}>
                      {level === "GANTI" ? "🔴 Rekomendasi Ganti" : "🟡 Pantau Ketat"} · skor {score}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: cs.muted, marginTop: 4 }}>
                    {reasons.map((r, i) => <span key={i}>• {r} </span>)}
                  </div>
                  {onSuggestReplace && (
                    <div style={{ marginTop: 6, textAlign: "right" }}>
                      <button onClick={() => onSuggestReplace(u, reasons)}
                        style={{ background: col + "18", border: "1px solid " + col + "55", color: col, padding: "4px 10px", borderRadius: 7, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                        📄 Buat Penawaran Ganti Unit
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Monthly cost chart */}
      <div style={{ ...card, marginBottom: 14 }}>
        <div style={{ fontWeight: 700, color: cs.text, fontSize: 13, marginBottom: 12 }}>Biaya Servis 6 Bulan Terakhir</div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 90 }}>
          {months.map(m => {
            const v = monthCost[m.key] || 0;
            const h = Math.round((v / maxM) * 70) || 2;
            return (
              <div key={m.key} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                <div style={{ fontSize: 10, color: cs.muted }}>{v ? (v >= 1000000 ? (v / 1000000).toFixed(1) + "M" : (v / 1000).toFixed(0) + "K") : ""}</div>
                <div style={{ width: "100%", height: h, background: cs.accent, borderRadius: "4px 4px 0 0", transition: ".3s" }} />
                <div style={{ fontSize: 10, color: cs.muted, whiteSpace: "nowrap" }}>{m.label}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unit ranking */}
      <div style={{ ...card }}>
        <div style={{ fontWeight: 700, color: cs.text, fontSize: 13, marginBottom: 10 }}>Ranking Unit — Frekuensi Servis</div>
        {unitRanked.length === 0 ? <div style={{ color: cs.muted, fontSize: 12 }}>Belum ada data.</div> :
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>{["Unit", "Lokasi", "Servis", "Total Biaya", "Terakhir PM", "PM Berikutnya"].map(h => <th key={h} style={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {unitRanked.map(u => (
                <tr key={u.id}>
                  <td style={td}><b>{u.unit_code}</b> {statusPill(u.status)}</td>
                  <td style={td}><span style={{ color: cs.muted, fontSize: 12 }}>{u.location || "—"}</span></td>
                  <td style={td}><b style={{ color: u.count > 3 ? cs.red : cs.text }}>{u.count}×</b></td>
                  <td style={td}><span style={{ color: cs.accent }}>{fmtRp(u.cost)}</span></td>
                  <td style={td}><span style={{ color: cs.muted, fontSize: 12 }}>{fmtDate(u.last_service_date)}</span></td>
                  <td style={td}>
                    {u.next_service_date ? (
                      <span style={{ color: daysUntil(u.next_service_date) < 0 ? cs.red : daysUntil(u.next_service_date) <= 14 ? cs.yellow : cs.muted, fontSize: 12 }}>
                        {fmtDate(u.next_service_date)}
                      </span>
                    ) : <span style={{ color: cs.muted, fontSize: 12 }}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>}
      </div>
    </div>
  );
}

function KpiCard({ label, value, sub, color }) {
  return (
    <div style={{ ...card, padding: "12px 14px" }}>
      <div style={{ fontSize: 11, color: cs.muted, textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, color: color || cs.text }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: cs.muted }}>{sub}</div>}
    </div>
  );
}

// ─────────── INVOICE B2B TAB ───────────
export function InvoiceTab({ sel, units, logs, setLogs, priceListData = [], call, showNotif }) {
  const [picked, setPicked] = useState({});
  const [filterDate, setFilterDate] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [preview, setPreview] = useState(null);
  const [discount, setDiscount] = useState(0);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [prices, setPrices] = useState(null);
  const [pricesError, setPricesError] = useState("");
  const [reloadPrices, setReloadPrices] = useState(0);
  useEffect(() => {
    let alive = true;
    setPrices(null); setPricesError(""); setPreview(null);
    call("list-prices", { client_id: sel.id }).then(j => {
      if (!Array.isArray(j.prices)) throw new Error("Respons harga khusus tidak valid");
      if (alive) setPrices(j.prices);
    }).catch(error => { if (alive) setPricesError(error.message || "Gagal memuat harga khusus"); });
    return () => { alive = false; };
    // `call` changes on App renders; do not refetch on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel.id, reloadPrices]);

  // ── T2: rekap tunggakan klien ini (aging + WA penagihan ke PIC) ──
  const [clientInvs, setClientInvs] = useState(null); // null = loading
  const [invLoadErr, setInvLoadErr] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!sel?.id) return;
    setInvLoadErr(false);
    call("list-invoices", { client_id: sel.id })
      .then(j => {
        if (!Array.isArray(j.invoices)) throw new Error("Respons invoice tidak valid");
        if (alive) setClientInvs(j.invoices);
      })
      .catch(() => { if (alive) { setClientInvs([]); setInvLoadErr(true); } });
    return () => { alive = false; };
    // `call` tidak stabil antar render App; refresh eksplisit melalui reloadPrices.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id, reloadPrices]);

  const tunggakan = useMemo(() => {
    const outs = (clientInvs || []).filter(i => ["UNPAID", "OVERDUE", "PARTIAL_PAID"].includes(String(i.status || "").toUpperCase()));
    const today = new Date();
    const rows = outs.map(i => {
      // Sisa tagihan: remaining_amount → fallback total - paid_amount (clamp ≥0).
      // Jangan langsung total penuh: PARTIAL_PAID legacy tanpa remaining_amount
      // bikin angka WA penagihan ke klien KELEBIHAN (temuan review 19 Jul 2026).
      const sisa = i.remaining_amount != null
        ? Number(i.remaining_amount)
        : Math.max(0, Number(i.total || 0) - Number(i.paid_amount || 0));
      const baseDate = i.due || i.created_at;
      const umur = baseDate ? Math.max(0, Math.floor((today - new Date(baseDate)) / 86400000)) : 0;
      return { ...i, sisa, umur, baseDate };
    }).sort((a, b) => b.umur - a.umur);
    return { rows, total: rows.reduce((s, r) => s + r.sisa, 0), tertua: rows[0]?.umur || 0 };
  }, [clientInvs]);

  const waTagihUrl = useMemo(() => {
    if (!sel?.pic_phone || !tunggakan.rows.length) return null;
    let ph = String(sel.pic_phone).replace(/\D/g, "");
    if (ph.startsWith("0")) ph = "62" + ph.slice(1);
    else if (ph.startsWith("8")) ph = "62" + ph; // tersimpan tanpa 0/62 → tetap valid
    const daftar = tunggakan.rows.slice(0, 8).map(r => `• ${r.id} (${fmtDate(r.baseDate)}) — ${fmtRp(r.sisa)}`).join("\n");
    const msg = `Yth. ${sel.pic_name || "Bapak/Ibu"} (${sel.name}),\n\nBerikut pengingat tagihan servis AC yang belum terselesaikan:\n${daftar}\n\nTotal: ${fmtRp(tunggakan.total)}\n\nMohon konfirmasinya. Terima kasih 🙏\n— AClean`;
    return `https://wa.me/${ph}?text=${encodeURIComponent(msg)}`;
  }, [sel, tunggakan]);

  const unitById = useMemo(() => Object.fromEntries(units.map(u => [u.id, u])), [units]);
  const pricing = useMemo(() => Object.fromEntries(logs.map(l => {
    if (!prices) return [l.id, { error: pricesError || "Memuat harga khusus…" }];
    try { return [l.id, { line: maintenanceLogInvoiceLine(l, unitById[l.unit_id], prices, priceListData) }]; }
    catch (error) { return [l.id, { error: error.message }]; }
  })), [logs, unitById, prices, pricesError, priceListData]);
  const calcPrice = l => pricing[l.id]?.line?.harga_satuan ?? null;

  // Billed logs are history only. Re-group existing invoices via Mode Gabung Invoice.
  const billed = l => l.invoiced === true || !!l.invoice_id;
  const orderBased = l => !!String(l.order_id || "").trim();
  const eligible = logs.filter(l => showAll || !billed(l));
  const filtered = filterDate ? eligible.filter(l => l.service_date?.startsWith(filterDate)) : eligible;
  const selectable = filtered.filter(l => !billed(l) && !orderBased(l) && !pricing[l.id]?.error);
  // Never submit invisible selections left behind by a date filter.
  const pickedLogs = selectable.filter(l => picked[l.id]);
  const pickedIds = pickedLogs.map(l => l.id);
  let quote = null, quoteError = "";
  if (prices && pickedIds.length) {
    try { quote = buildMaintenanceInvoiceQuote({ clientId: sel.id, logs: pickedLogs, units, clientPrices: prices, priceListData, discount }); }
    catch (error) { quoteError = error.message; }
  }
  const selectionKey = JSON.stringify({ ids: [...pickedIds].sort(), discount: Number(discount), quote: quote?.quote_key });
  const currentSelection = useRef(selectionKey);
  currentSelection.current = selectionKey;
  const activePreview = preview?.selection_key === selectionKey ? preview : null;
  const subtotal = activePreview?.labor ?? quote?.labor;
  const totalAfterDisc = activePreview?.total ?? quote?.total;

  // Group picked logs by service_date untuk preview
  const byDate = {};
  for (const l of pickedLogs) {
    const d = l.service_date || "-";
    if (!byDate[d]) byDate[d] = [];
    byDate[d].push(l);
  }

  const toggleAll = () => {
    if (pickedIds.length === selectable.length) {
      setPicked({});
    } else {
      const all = {};
      selectable.forEach(l => { all[l.id] = true; });
      setPicked(all);
    }
  };

  const doPreview = async () => {
    if (!pickedIds.length || !quote || busyRef.current) return;
    const requestedSelection = selectionKey;
    busyRef.current = true; setBusy(true); setPreview(null);
    try {
      const j = await call("preview-invoice", { client_id: sel.id, log_ids: pickedIds, discount: Number(discount) });
      if (currentSelection.current === requestedSelection) setPreview({ ...j, selection_key: requestedSelection });
    } catch (e) { showNotif("❌ " + e.message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const create = async () => {
    if (!pickedIds.length || !activePreview || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      const j = await call("create-invoice", { client_id: sel.id, log_ids: pickedIds, discount: Number(discount), notes: notes || null, expected_quote: activePreview.quote_key });
      setLogs(prev => prev.map(l => pickedIds.includes(l.id) ? { ...l, invoiced: true, invoice_id: j.invoice.id } : l));
      setClientInvs(prev => [j.invoice, ...(prev || []).filter(i => i.id !== j.invoice.id)]);
      showNotif(`✅ Invoice ${j.invoice.id} dibuat (Rp ${j.total.toLocaleString("id")}) — cek menu Invoice`);
      setPicked({}); setPreview(null); setDiscount(0); setNotes("");
    } catch (e) { setPreview(null); showNotif("❌ " + e.message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const refreshBilling = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setPreview(null);
    try {
      const j = await call("list-logs", { client_id: sel.id });
      if (!Array.isArray(j.logs)) throw new Error("Respons log tidak valid");
      setLogs(j.logs);
      setReloadPrices(n => n + 1);
    } catch (error) { showNotif("❌ " + error.message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  // Tanggal-tanggal unik untuk quick filter
  const availDates = [...new Set(eligible.map(l => l.service_date?.slice(0, 7)).filter(Boolean))].sort().reverse();

  return (
    <div role="region" aria-label="Invoice B2B" style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-start" }}>
      {/* Kiri: daftar log */}
      <div style={{ flex: "1 1 320px", minWidth: 0 }}>
        {/* ── T2: Rekap tunggakan klien (aging + WA penagihan) ── */}
        <div style={{ ...card, marginBottom: 12, borderLeft: "4px solid " + (tunggakan.rows.length ? (tunggakan.tertua > 14 ? cs.red : (cs.yellow || "#eab308")) : cs.green) }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ fontWeight: 700, color: cs.text, fontSize: 13 }}>💰 Tunggakan Klien</div>
            {clientInvs === null ? (
              <span style={{ fontSize: 12, color: cs.muted }}>Memuat…</span>
            ) : invLoadErr ? (
              <span role="alert" style={{ fontSize: 12, color: cs.red }}>Data tunggakan gagal dimuat — klik Refresh data &amp; tarif untuk mencoba lagi.</span>
            ) : tunggakan.rows.length === 0 ? (
              <span style={{ fontSize: 12, color: cs.green }}>✅ Tidak ada tagihan tertunggak</span>
            ) : (
              <>
                <span style={{ fontSize: 13, fontWeight: 800, color: tunggakan.tertua > 14 ? cs.red : (cs.yellow || "#eab308") }}>
                  {fmtRp(tunggakan.total)} · {tunggakan.rows.length} invoice · tertua {tunggakan.tertua} hari
                </span>
                {waTagihUrl && (
                  <a href={waTagihUrl} target="_blank" rel="noreferrer"
                    style={{ marginLeft: "auto", background: "#25D36622", border: "1px solid #25D36644", color: "#25D366", padding: "6px 12px", borderRadius: 8, fontSize: 12, fontWeight: 700, textDecoration: "none" }}>
                    📱 WA Penagihan ke PIC
                  </a>
                )}
              </>
            )}
          </div>
          {tunggakan.rows.length > 0 && (
            <div style={{ marginTop: 8, display: "grid", gap: 4 }}>
              {tunggakan.rows.slice(0, 6).map(r => (
                <div key={r.id} style={{ display: "flex", gap: 8, fontSize: 12, color: cs.muted }}>
                  <span style={{ fontFamily: "monospace", color: cs.text }}>{r.id}</span>
                  <span>{fmtDate(r.baseDate)}</span>
                  <span style={{ color: r.umur > 14 ? cs.red : cs.muted }}>{r.umur} hari</span>
                  <span style={{ marginLeft: "auto", fontWeight: 700, color: cs.text }}>{fmtRp(r.sisa)}</span>
                  <span style={{ fontSize: 10, alignSelf: "center", color: r.status === "PARTIAL_PAID" ? (cs.yellow || "#eab308") : cs.red }}>{r.status}</span>
                </div>
              ))}
              {tunggakan.rows.length > 6 && <div style={{ fontSize: 11, color: cs.muted }}>+{tunggakan.rows.length - 6} lagi — lihat menu Invoice</div>}
            </div>
          )}
        </div>

        <div style={{ ...card, fontSize: 12, color: cs.muted, marginBottom: 10 }}>
          Khusus log servis manual tanpa order. Pekerjaan dari Order/Laporan ditagih melalui verifikasi laporan; untuk beberapa invoice yang sudah ada gunakan Mode Gabung Invoice. Harga mengikuti Harga Khusus tipe/PK; outdoor Rp0 tetap termasuk penawaran.
          <button disabled={busy} onClick={refreshBilling} style={{ ...btnGhost, fontSize: 11, padding: "4px 8px", marginLeft: 8 }}>Refresh data &amp; tarif</button>
          {!prices && <div role={pricesError ? "alert" : "status"} style={{ marginTop: 6, color: pricesError ? cs.red : cs.muted }}>{pricesError || "Memuat harga khusus…"}</div>}
        </div>
        {/* Filter bar */}
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
          <span style={{ color: cs.muted, fontSize: 12 }}>Filter bulan:</span>
          <select disabled={busy} value={filterDate} onChange={e => { setFilterDate(e.target.value); setPicked({}); setPreview(null); }}
            style={{ ...inp, width: "auto", fontSize: 12, padding: "4px 8px" }}>
            <option value="">Semua</option>
            {availDates.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: cs.muted, cursor: "pointer" }}>
            <input disabled={busy} type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />
            Tampilkan yg sudah di-invoice
          </label>
          <button disabled={busy || !selectable.length} onClick={toggleAll} style={{ ...btnGhost, fontSize: 12, padding: "4px 10px", marginLeft: "auto" }}>
            {pickedIds.length === selectable.length && selectable.length > 0 ? "Batal semua" : `Pilih semua (${selectable.length})`}
          </button>
        </div>

        {filtered.length === 0
          ? <div style={{ color: cs.muted, padding: 16 }}>Tidak ada servis yang memenuhi filter.</div>
          : <div style={{ ...card, padding: 0, overflow: "hidden" }}>
            {filtered.map(l => {
              const u = unitById[l.unit_id] || {};
              const price = calcPrice(l);
              return (
                <label key={l.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 14px", borderBottom: "1px solid " + cs.border, cursor: billed(l) ? "default" : "pointer", opacity: billed(l) ? 0.6 : 1 }}>
                  <input aria-label={`Pilih ${u.unit_code || l.id}`} disabled={busy || billed(l) || orderBased(l) || !!pricing[l.id]?.error} type="checkbox" checked={!billed(l) && !orderBased(l) && !!picked[l.id]} onChange={e => setPicked(p => ({ ...p, [l.id]: e.target.checked }))} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: cs.text, fontWeight: 600, fontSize: 13 }}>{u.unit_code || "?"}</div>
                    <div style={{ color: cs.muted, fontSize: 11 }}>{u.location} · {u.brand} {u.capacity_pk}PK · {l.service_type} · {l.service_date}</div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div style={{ color: price == null ? cs.red : cs.green, fontWeight: 600, fontSize: 13 }}>{price == null ? "Tarif belum tersedia" : fmtRp(price)}</div>
                    {pricing[l.id]?.line?.included_in_service && <div style={{ fontSize: 10, color: cs.accent }}>Termasuk penawaran · tidak ditagih terpisah</div>}
                    {!billed(l) && pricing[l.id]?.error && <div style={{ color: cs.red, fontSize: 10, maxWidth: 190 }}>{pricing[l.id].error}</div>}
                    {billed(l) && <div style={{ color: cs.muted, fontSize: 10 }}>✓ sudah ditagih {l.invoice_id || ""}</div>}
                    {orderBased(l) && <div style={{ color: cs.accent, fontSize: 10, maxWidth: 190 }}>Order {l.order_id} · gunakan verifikasi laporan / invoice yang ada</div>}
                  </div>
                </label>
              );
            })}
          </div>
        }
      </div>

      {/* Kanan: ringkasan & aksi */}
      <div style={{ width: 290, maxWidth: "100%", flexShrink: 0 }}>
        <div style={{ ...card }}>
          <div style={{ fontWeight: 700, color: cs.text, marginBottom: 12 }}>🧾 Ringkasan Invoice</div>

          {pickedIds.length === 0
            ? <div style={{ color: cs.muted, fontSize: 13 }}>Belum ada unit dipilih</div>
            : <>
              {Object.entries(byDate).map(([d, items]) => (
                <div key={d} style={{ marginBottom: 8 }}>
                  <div style={{ color: cs.muted, fontSize: 11, marginBottom: 3 }}>{d}</div>
                  {items.map(l => {
                    const u = unitById[l.unit_id] || {};
                    return (
                      <div key={l.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: cs.text, padding: "2px 0" }}>
                        <span>{u.unit_code} {u.brand} {u.capacity_pk}PK</span>
                        <span>{fmtRp(calcPrice(l))}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div style={{ borderTop: "1px solid " + cs.border, paddingTop: 8, marginTop: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: cs.text }}>
                  <span>Subtotal ({pickedIds.length} unit)</span>
                  <span style={{ fontWeight: 600 }}>{subtotal == null ? "—" : fmtRp(subtotal)}</span>
                </div>
              </div>
            </>
          }

          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, color: cs.muted, marginBottom: 4 }}>Diskon (Rp)</div>
            <input disabled={busy} aria-label="Diskon invoice B2B" type="number" min="0" step="1" value={discount} onChange={e => setDiscount(e.target.value)}
              style={{ ...inp, fontSize: 13 }} placeholder="0" />
          </div>
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 12, color: cs.muted, marginBottom: 4 }}>Catatan invoice</div>
            <input disabled={busy} type="text" maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)}
              style={{ ...inp, fontSize: 13 }} placeholder="Opsional" />
          </div>

          {pickedIds.length > 0 && (
            <div style={{ marginTop: 10, padding: "8px 0", borderTop: "1px solid " + cs.border, display: "flex", justifyContent: "space-between", fontSize: 14 }}>
              <b style={{ color: cs.text }}>Total</b>
              <b style={{ color: cs.green }}>{totalAfterDisc == null ? "—" : fmtRp(totalAfterDisc)}</b>
            </div>
          )}

          {quoteError && <div role="alert" style={{ color: cs.red, fontSize: 12, marginTop: 10 }}>{quoteError}</div>}
          {!activePreview && pickedIds.length > 0 && <p style={{ color: cs.muted, fontSize: 11 }}>Periksa Preview server terlebih dahulu. Harga terbaru diperiksa ulang saat disimpan.</p>}
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
            <button onClick={doPreview} disabled={!quote || busy} style={{ ...btnGhost, opacity: quote && !busy ? 1 : .4, fontSize: 13 }}>
              👁 Preview (dari server)
            </button>
            <button onClick={create} disabled={!activePreview || !quote || busy} style={{ ...btn, opacity: (activePreview && quote && !busy) ? 1 : .4, fontSize: 13 }}>
              {busy ? "Membuat..." : "🧾 Buat Invoice Grup"}
            </button>
          </div>

          {activePreview && (
            <div style={{ marginTop: 14, fontSize: 12, color: cs.muted }}>
              <div style={{ fontWeight: 600, color: cs.text, marginBottom: 6 }}>Preview server:</div>
              {activePreview.line_items?.map((i, idx) => (
                <div key={idx} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                  <span>{i.unit_code} {i.brand} {i.pk}PK{i.included_in_service ? " · termasuk penawaran" : ""}</span>
                  <span style={{ color: cs.green }}>{fmtRp(i.price)}</span>
                </div>
              ))}
              <div style={{ borderTop: "1px solid " + cs.border, marginTop: 6, paddingTop: 6, display: "flex", justifyContent: "space-between", fontWeight: 600 }}>
                <span style={{ color: cs.text }}>Total</span>
                <span style={{ color: cs.green }}>{fmtRp(activePreview.total)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────── PORTAL & AKSES TAB ───────────
function PortalTab({ sel, setSel, call, showNotif, showConfirm, isOwner, onChanged }) {
  const [c, setC] = useState(sel);
  useEffect(() => { setC(sel); }, [sel]);
  const url = PORTAL_BASE + (c.portal_token || "");
  const patch = async (upd) => {
    try {
      const j = await call("update-client", { id: c.id, ...upd });
      setC(j.client); setSel(j.client); showNotif("✅ Tersimpan");
    } catch (e) { showNotif("❌ " + e.message); }
  };
  const regen = async () => {
    const ok = await showConfirm({ title: "Regenerate token?", message: "URL & QR lama akan langsung mati. Customer perlu link baru." });
    if (!ok) return;
    try { const j = await call("regen-token", { id: c.id }); setC(j.client); setSel(j.client); showNotif("✅ Token baru dibuat"); }
    catch (e) { showNotif("❌ " + e.message); }
  };

  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
      <div style={{ ...card, flex: 1, minWidth: 320 }}>
        <div style={{ fontWeight: 700, color: cs.text, marginBottom: 12 }}>🔗 Token Portal Customer (Permanen)</div>
        <div style={{ color: cs.muted, fontSize: 12 }}>URL akses customer</div>
        <div style={{ display: "flex", gap: 8, margin: "6px 0 16px" }}>
          <input readOnly value={url} style={inp} />
          <button onClick={() => { navigator.clipboard?.writeText(url); showNotif("✅ URL disalin"); }} style={btnGhost}>Salin</button>
        </div>
        <ToggleRow label="Akses portal aktif" desc="Matikan jika kerjasama berakhir → customer kena 403"
          checked={!!c.token_active} onChange={v => patch({ token_active: v })} />
        <ToggleRow label="Sembunyikan biaya" desc="Customer lihat riwayat tanpa nominal (di-strip backend)"
          checked={!!c.hide_costs} onChange={v => patch({ hide_costs: v })} />
        <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "12px 0" }}>
          <div><div style={{ fontWeight: 600, color: cs.text }}>Masa berlaku</div><div style={{ color: cs.muted, fontSize: 12 }}>Kosong = permanen</div></div>
          <input type="date" value={(c.token_expires_at || "").slice(0, 10)} onChange={e => patch({ token_expires_at: e.target.value ? e.target.value + "T23:59:59Z" : null })} style={{ ...inp, maxWidth: 180, marginLeft: "auto" }} />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
          <div><div style={{ fontWeight: 600, color: cs.text }}>Status kontrak</div></div>
          <select value={c.contract_status} onChange={e => patch({ contract_status: e.target.value })} style={{ ...inp, maxWidth: 180, marginLeft: "auto" }}>
            <option value="active">Aktif</option><option value="inactive">Nonaktif</option>
          </select>
        </div>
        {isOwner && (
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 16 }}>
            <button onClick={regen} style={{ ...btn, background: cs.red, color: "#fff" }}>♻️ Regenerate Token</button>
            <span style={{ color: cs.muted, fontSize: 12 }}>URL & QR lama langsung mati</span>
          </div>
        )}
      </div>
      <div style={{ ...card, width: 220, textAlign: "center" }}>
        <div style={{ fontWeight: 700, color: cs.text, marginBottom: 10 }}>QR Akses</div>
        <img alt="QR" style={{ width: 160, height: 160, borderRadius: 10, background: "#fff" }}
          src={portalQrData(url)} />
        <div style={{ color: cs.muted, fontSize: 12, marginTop: 10 }}>Tempel di ruang teknik customer</div>
      </div>
    </div>
  );
}

function ToggleRow({ label, desc, checked, onChange }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "10px 0" }}>
      <div><div style={{ fontWeight: 600, color: cs.text }}>{label}</div><div style={{ color: cs.muted, fontSize: 12 }}>{desc}</div></div>
      <label style={{ marginLeft: "auto", position: "relative", width: 42, height: 24, flexShrink: 0 }}>
        <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} style={{ display: "none" }} />
        <span style={{ position: "absolute", inset: 0, background: checked ? cs.green : "#334155", borderRadius: 24, transition: ".2s", cursor: "pointer" }}>
          <span style={{ position: "absolute", width: 18, height: 18, left: checked ? 21 : 3, top: 3, background: "#fff", borderRadius: "50%", transition: ".2s" }} />
        </span>
      </label>
    </div>
  );
}

// ─────────── CLIENT FORM MODAL ───────────
function ClientFormModal({ client, onClose, onSave, busy }) {
  const isEdit = !!client.id;
  const [f, setF] = useState({
    name: client.name || "",
    address: client.address || "",
    pic_name: client.pic_name || "",
    pic_phone: client.pic_phone || "",
    contract_status: client.contract_status || "active",
    notes: client.notes || "",
    contract_start_date: client.contract_start_date || "",
    contract_end_date: client.contract_end_date || "",
    contract_value: client.contract_value || "",
  });
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 14 }}>
        {isEdit ? "✏️ Edit Perusahaan" : "🏢 Tambah Perusahaan Baru"}
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        <Field l="Nama Perusahaan *">
          <input value={f.name} onChange={e => set("name", e.target.value)} style={inp} placeholder="PT. Contoh Indonesia" />
        </Field>
        <Field l="Alamat">
          <textarea value={f.address} onChange={e => set("address", e.target.value)} style={{ ...inp, minHeight: 56, resize: "vertical" }} placeholder="Jl. Contoh No. 1…" />
        </Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Field l="Nama PIC / Kontak">
            <input value={f.pic_name} onChange={e => set("pic_name", e.target.value)} style={inp} placeholder="Budi Santoso" />
          </Field>
          <Field l="No. HP PIC">
            <input value={f.pic_phone} onChange={e => set("pic_phone", e.target.value)} style={inp} placeholder="08xx / +62…" />
          </Field>
        </div>

        <div style={{ borderTop: "1px solid " + cs.border, paddingTop: 10, marginTop: 2 }}>
          <div style={{ fontSize: 11, color: cs.muted, textTransform: "uppercase", marginBottom: 8 }}>Detail Kontrak</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            <Field l="Status">
              <select value={f.contract_status} onChange={e => set("contract_status", e.target.value)} style={inp}>
                <option value="active">Aktif</option>
                <option value="inactive">Nonaktif</option>
              </select>
            </Field>
            <Field l="Nilai Kontrak/Thn (Rp)">
              <input type="number" value={f.contract_value} onChange={e => set("contract_value", e.target.value)} style={inp} placeholder="12000000" />
            </Field>
            <div />
            <Field l="Tanggal Mulai">
              <input type="date" value={f.contract_start_date} onChange={e => set("contract_start_date", e.target.value)} style={inp} />
            </Field>
            <Field l="Tanggal Berakhir">
              <input type="date" value={f.contract_end_date} onChange={e => set("contract_end_date", e.target.value)} style={inp} />
            </Field>
          </div>
        </div>

        <Field l="Catatan Internal (tidak tampil ke customer)">
          <textarea value={f.notes} onChange={e => set("notes", e.target.value)} style={{ ...inp, minHeight: 44, resize: "vertical" }} placeholder="Opsional…" />
        </Field>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
        <button onClick={onClose} style={btnGhost}>Batal</button>
        <button onClick={() => onSave(isEdit ? { ...f, id: client.id } : f)} disabled={busy} style={btn}>
          {busy ? "Menyimpan…" : isEdit ? "Simpan Perubahan" : "Buat Perusahaan"}
        </button>
      </div>
    </Overlay>
  );
}

// ─────────── QUOTASI TAB ───────────
const QUO_STATUS_COLOR = {
  DRAFT:     { bg: cs.muted + "22", color: cs.muted },
  SENT:      { bg: "#3b82f622",     color: "#60a5fa" },
  APPROVED:  { bg: cs.green + "22", color: cs.green },
  EXPIRED:   { bg: cs.yellow + "22",color: cs.yellow },
  CANCELLED: { bg: cs.red + "22",   color: cs.red },
};
const QUO_LABEL = { DRAFT: "📝 Draft", SENT: "📤 Terkirim", APPROVED: "✅ Disetujui", EXPIRED: "⏰ Kadaluarsa", CANCELLED: "❌ Dibatalkan" };

function QuotasiTab({ sel, quotations, call, quotationsData, setQuotationsData, setOrdersData, ordersData, supabase, customersData, priceListData, getLocalDate, showNotif, showConfirm, isOwner, appSettings, sendWAFn, uploadQuotationPDFFn, quotaPrefill, setQuotaPrefill }) {
  const [showCreate, setShowCreate] = useState(false);
  const [editQ, setEditQ] = useState(null);
  const [linkJobTargetId, setLinkJobTargetId] = useState(null); // quotation.id yg sedang dipilih job-nya
  const [linkJobOrderId, setLinkJobOrderId] = useState("");
  const [linkingJobId, setLinkingJobId] = useState(null);
  // Harga deal khusus perusahaan ini → opsi tambahan di pencarian jasa/addon QuotationModal.
  const [clientPriceOptions, setClientPriceOptions] = useState([]);
  useEffect(() => {
    if (!call || !sel?.id) return;
    let alive = true;
    call("list-prices", { client_id: sel.id })
      .then(j => {
        if (!alive) return;
        const opts = (j.prices || []).map(p => ({
          nama: p.service_type + (p.ac_type ? " " + (AC_TYPE_LABELS[p.ac_type] || p.ac_type) : "") + (p.capacity_pk ? " " + p.capacity_pk + "PK" : ""),
          satuan: "Unit",
          harga: Number(p.unit_price) || 0,
        }));
        setClientPriceOptions(opts);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [call, sel?.id]);
  const [previewQ, setPreviewQ] = useState(null);
  const [sendingId, setSendingId] = useState(null);
  const [logoUrl, setLogoUrl] = useState(null);
  const [approveTargetId, setApproveTargetId] = useState(null);
  const [approveDate, setApproveDate] = useState("");
  const [approvingId, setApprovingId] = useState(null);
  const today = typeof getLocalDate === "function" ? getLocalDate() : new Date().toISOString().slice(0, 10);

  useEffect(() => {
    let alive = true;
    fetch("/aclean-logo.png").then(r => r.ok ? r.blob() : null).then(blob => {
      if (!blob || !alive) return;
      const reader = new FileReader();
      reader.onload = () => { if (alive) setLogoUrl(reader.result); };
      reader.readAsDataURL(blob);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const delQ = async (q) => {
    const ok = await showConfirm({ title: "Hapus Quotation?", message: `Hapus ${q.id}? Tindakan tidak bisa diurungkan.` });
    if (!ok) return;
    const { error } = await supabase.from("quotations").delete().eq("id", q.id);
    if (error) { showNotif("❌ " + error.message); return; }
    setQuotationsData(prev => prev.filter(x => x.id !== q.id));
    showNotif("✅ Quotation dihapus");
  };

  // ── Approve: convert quotation → order masuk Planning Order, di-link ke
  //    maintenance client (sel.id) supaya autolog order→unit B2B tetap jalan.
  //    Invoice TIDAK dibuat di sini (flow: order → laporan teknisi → invoice).
  const handleApprove = async (quo, scheduledDate) => {
    setApprovingId(quo.id);
    setApproveTargetId(null);
    setApproveDate("");
    try {
      // Approve cerdas: penawaran SUDAH punya job (ditautkan manual / sebelumnya) → cukup ubah
      // status jadi APPROVED. JANGAN buat order baru (cegah order dobel + link ketimpa).
      if (quo.job_id) {
        const { error } = await supabase.from("quotations").update({ status: "APPROVED", updated_at: new Date().toISOString() }).eq("id", quo.id);
        if (error) throw new Error("Gagal update quotation: " + error.message);
        setQuotationsData(prev => prev.map(x => x.id === quo.id ? { ...x, status: "APPROVED" } : x));
        showNotif(`✅ ${quo.id} disetujui — pakai job ${quo.job_id} yang sudah ada (tidak buat order baru).`);
        return;
      }
      const orderDate = scheduledDate || today;
      const jobId = newJobId();

      const totalUnits = (quo.items || []).filter(i => i.item_type === "unit_ac").reduce((s, i) => s + (i.qty || 1), 0) || 1;
      const itemDescs = (quo.items || []).map(i => (i.description || "").toLowerCase()).join(" ");
      const detectedService = (() => {
        if ((quo.items || []).some(i => i.item_type === "unit_ac")) return "Install";
        if (/cuci|cleaning|maintenance|rutin/.test(itemDescs)) return "Cleaning";
        if (/repair|perbaik|freon|isi gas/.test(itemDescs)) return "Repair";
        if (/pasang|install/.test(itemDescs)) return "Install";
        return "Cleaning";
      })();
      const _nLow = (quo.notes || "").toLowerCase();
      const isPresetNote = _nLow.includes("jasa perapian tembok") && _nLow.includes("term of payment");
      const customNote = quo.notes && !isPresetNote ? quo.notes : "";
      const orderPayload = {
        id:         jobId,
        customer:   quo.customer,
        phone:      quo.phone || null,
        address:    quo.address || "",
        area:       quo.area || "",
        service:    detectedService,
        type:       detectedService,
        units:      totalUnits,
        date:       orderDate,
        time:       "09:00",
        time_end:   "11:00",
        status:     "PENDING",
        dispatch:   false,
        source:     "quotation",
        maintenance_client_id: sel.id,
        notes:      `Auto dari Quotation ${quo.id}${customNote ? " · " + customNote : ""}`,
      };
      const { error: orderErr } = await supabase.from("orders").insert(orderPayload);
      if (orderErr) throw new Error("Gagal buat order: " + orderErr.message);

      const { error: quoErr } = await supabase.from("quotations").update({
        status: "APPROVED", job_id: jobId, updated_at: new Date().toISOString()
      }).eq("id", quo.id);
      if (quoErr) {
        await supabase.from("orders").delete().eq("id", jobId);
        throw new Error("Gagal update quotation: " + quoErr.message);
      }

      setQuotationsData(prev => prev.map(x => x.id === quo.id ? { ...x, status: "APPROVED", job_id: jobId } : x));
      setOrdersData?.(prev => prev.some(o => o.id === jobId) ? prev : [orderPayload, ...prev]);
      showNotif(`✅ ${quo.id} approved — Order ${jobId} masuk Planning Order. Invoice dibuat setelah laporan teknisi.`);
    } catch (err) {
      showNotif("❌ " + (err.message || err));
    } finally {
      setApprovingId(null);
    }
  };

  const markSent = async (q) => {
    const { error } = await supabase.from("quotations").update({ status: "SENT", updated_at: new Date().toISOString() }).eq("id", q.id);
    if (error) { showNotif("❌ " + error.message); return; }
    setQuotationsData(prev => prev.map(x => x.id === q.id ? { ...x, status: "SENT" } : x));
    showNotif("✅ Status berubah ke Terkirim");
  };

  const handleSendWA = async (q) => {
    if (!q.phone) { showNotif("❌ Nomor HP PIC belum diisi di perusahaan"); return; }
    setSendingId(q.id);
    try {
      let pdfAttachment = null;
      if (uploadQuotationPDFFn) {
        try { pdfAttachment = await uploadQuotationPDFFn(q); } catch { /* lampiran PDF opsional — quotation tetap terkirim */ }
      }
      const fmt = (n) => "Rp " + (Number(n) || 0).toLocaleString("id-ID");
      const msg = `Halo ${q.customer},\n\nBerikut penawaran dari AClean:\n📄 ${q.id}\nTotal: ${fmt(q.total)}\nBerlaku s/d: ${q.valid_until || "-"}\n\nTerima kasih 🙏`;
      await sendWAFn?.(q.phone, msg, pdfAttachment ? { url: pdfAttachment.url, filename: pdfAttachment.filename } : {});
      if (q.status === "DRAFT") await markSent(q);
      showNotif("📱 WA terkirim" + (pdfAttachment ? " + PDF terlampir" : ""));
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setSendingId(null); }
  };

  const prefill = { name: sel.name, phone: sel.pic_phone || "", address: sel.address || "" };

  // ── Jembatan dari Statistik "Kandidat Ganti Unit" — buka form quotation baru
  // sudah terisi unit yang mau diganti + alasannya di catatan. Ditangkap ke state
  // LOKAL (replaceCtx) begitu diterima — bukan dibaca langsung dari prop quotaPrefill
  // saat render — karena clear-nya (setQuotaPrefill(null), balik ke parent) & buka
  // modal (setShowCreate(true)) ke-batch React di render yang SAMA; kalau prefill
  // dibaca langsung dari prop, modal akan sempat kebuka TANPA data (prop sudah null
  // duluan di render yang sama saat showCreate baru jadi true).
  const [replaceCtx, setReplaceCtx] = useState(null);
  useEffect(() => {
    if (!quotaPrefill) return;
    setReplaceCtx(quotaPrefill);
    setEditQ(null);
    setShowCreate(true);
    setQuotaPrefill?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotaPrefill]);
  const replacePrefill = replaceCtx ? {
    ...prefill,
    replaceUnit: {
      brand: replaceCtx.unit.brand || "",
      kapasitas: replaceCtx.unit.capacity_pk ? `${replaceCtx.unit.capacity_pk} PK` : "",
      label: `Ganti Unit AC — ${replaceCtx.unit.unit_code}${replaceCtx.unit.location ? " (" + replaceCtx.unit.location + ")" : ""}`,
    },
    notes: `Rekomendasi ganti unit ${replaceCtx.unit.unit_code}: ${replaceCtx.reasons.join(", ")}`,
  } : null;

  // ── Tautkan penawaran ke job/order yang dibuat manual (bukan via Approve) ──
  const usedJobIds = new Set((quotationsData || []).map(q => q.job_id).filter(Boolean));
  const nName = (s) => String(s || "").trim().toLowerCase();
  const candidateOrders = (ordersData || []).filter(o =>
    (o.maintenance_client_id === sel.id
      || (o.customer && nName(o.customer) === nName(sel.name))
      || (o.phone && sel.pic_phone && String(o.phone) === String(sel.pic_phone)))
    && !usedJobIds.has(o.id)
  ).slice(0, 50);
  const handleLinkJob = async (quo) => {
    if (!linkJobOrderId) { showNotif("❌ Pilih order dulu"); return; }
    setLinkingJobId(quo.id);
    try {
      const { error } = await supabase.from("quotations").update({ job_id: linkJobOrderId, updated_at: new Date().toISOString() }).eq("id", quo.id);
      if (error) throw error;
      setQuotationsData(prev => prev.map(x => x.id === quo.id ? { ...x, job_id: linkJobOrderId } : x));
      setLinkJobTargetId(null); setLinkJobOrderId("");
      showNotif(`✅ Penawaran ${quo.id} ditautkan ke job ${linkJobOrderId}. Invoice dari laporan job itu akan ter-link otomatis.`);
    } catch (e) { showNotif("❌ " + (e.message || "Gagal tautkan")); }
    finally { setLinkingJobId(null); }
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
        <div style={{ color: cs.muted, fontSize: 12 }}>
          Semua quotation untuk <b style={{ color: cs.text }}>{sel.name}</b>
        </div>
        <button onClick={() => { setReplaceCtx(null); setEditQ(null); setShowCreate(true); }} style={{ ...btn, marginLeft: "auto" }}>+ Buat Quotation</button>
      </div>

      {quotations.length === 0 ? (
        <div style={{ ...card, textAlign: "center", padding: "36px 16px", color: cs.muted }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>📄</div>
          Belum ada quotation untuk perusahaan ini.<br />
          <span style={{ fontSize: 12 }}>Klik "+ Buat Quotation" untuk membuat penawaran baru.</span>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {quotations.map(q => {
            const isExpired = q.valid_until && q.valid_until < today && !["APPROVED", "CANCELLED"].includes(q.status);
            const effectiveStatus = isExpired && q.status === "SENT" ? "EXPIRED" : q.status;
            const sc = QUO_STATUS_COLOR[effectiveStatus] || QUO_STATUS_COLOR.DRAFT;
            const items = Array.isArray(q.items) ? q.items : [];
            return (
              <div key={q.id} style={{ ...card, padding: 0, overflow: "hidden" }}>
                <div style={{ display: "flex", alignItems: "center", padding: "12px 14px", gap: 12, flexWrap: "wrap" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <b style={{ color: cs.text, fontFamily: "monospace" }}>{q.id}</b>
                      <span style={{ background: sc.bg, color: sc.color, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 }}>
                        {QUO_LABEL[effectiveStatus] || effectiveStatus}
                      </span>
                      {q.job_id && <span style={{ ...pillGreen, fontSize: 10 }}>Order: {q.job_id}</span>}
                      {q.invoice_id && <span style={{ ...pillGreen, fontSize: 10 }}>Invoice: {q.invoice_id}</span>}
                    </div>
                    <div style={{ color: cs.muted, fontSize: 12, marginTop: 4 }}>
                      {items.length} item · Valid s/d {q.valid_until || "—"} · Dibuat {q.created_at?.slice(0, 10) || "—"}
                    </div>
                    {q.notes && <div style={{ color: cs.muted, fontSize: 11, marginTop: 2 }}>📝 {q.notes}</div>}
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 16, color: cs.text }}>{fmtRp(q.total)}</div>
                    <div style={{ display: "flex", gap: 5, marginTop: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                      <button onClick={() => setPreviewQ(q)} style={{ ...miniBtn, color: cs.accent }}>👁 Preview</button>
                      {sendWAFn && q.phone && (
                        <button onClick={() => handleSendWA(q)} disabled={sendingId === q.id}
                          style={{ ...miniBtn, color: "#25D366", borderColor: "#25D36655" }}>
                          {sendingId === q.id ? "…" : "📱 Kirim WA"}
                        </button>
                      )}
                      {q.status === "DRAFT" && (
                        <button onClick={() => markSent(q)} style={{ ...miniBtn, color: "#60a5fa" }}>📤 Sent</button>
                      )}
                      {!["APPROVED", "CANCELLED"].includes(q.status) && approveTargetId !== q.id && (
                        q.job_id ? (
                          // Sudah ada job → setujui tanpa buat order baru (anti-dobel).
                          <button onClick={async () => {
                            const ok = await showConfirm?.({ title: "Setujui penawaran?", message: `${q.id} sudah tertaut job ${q.job_id}.\n\nSetujui penawaran tanpa membuat order baru (pakai job yang ada)?`, confirmText: "Ya, Setujui" });
                            if (showConfirm && !ok) return;
                            handleApprove(q);
                          }} disabled={approvingId === q.id}
                            style={{ ...miniBtn, color: cs.green, borderColor: cs.green + "55" }} title="Setujui tanpa buat order baru (job sudah ada)">
                            {approvingId === q.id ? "…" : "✅ Setujui"}
                          </button>
                        ) : (
                          <button onClick={() => { setApproveTargetId(q.id); setApproveDate(today); }} disabled={approvingId === q.id}
                            style={{ ...miniBtn, color: cs.green, borderColor: cs.green + "55" }}>
                            {approvingId === q.id ? "…" : "✅ Approve"}
                          </button>
                        )
                      )}
                      {!q.job_id && (
                        <button onClick={() => { setLinkJobTargetId(linkJobTargetId === q.id ? null : q.id); setLinkJobOrderId(""); }}
                          style={{ ...miniBtn, color: "#a5b4fc", borderColor: "#6366f155" }} title="Tautkan ke job yang dibuat manual">
                          🔗 Tautkan Job
                        </button>
                      )}
                      <button onClick={() => { setEditQ(q); setShowCreate(true); }} style={miniBtn}>✏️</button>
                      {isOwner && <button onClick={() => delQ(q)} style={{ ...miniBtn, color: cs.red }}>🗑</button>}
                    </div>
                  </div>
                </div>
                {approveTargetId === q.id && !["APPROVED", "CANCELLED"].includes(q.status) && (
                  <div style={{ borderTop: "1px solid " + cs.border, background: cs.green + "0d", padding: "10px 14px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: 12, color: cs.muted }}>Tgl jadwal order:</span>
                    <input type="date" value={approveDate} onChange={e => setApproveDate(e.target.value)}
                      style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid " + cs.border, background: cs.surface, color: cs.text, fontSize: 12 }} />
                    <button onClick={() => handleApprove(q, approveDate)} disabled={approvingId === q.id || !approveDate}
                      style={{ padding: "7px 16px", borderRadius: 8, border: "none", background: cs.green, color: "#fff", fontWeight: 700, fontSize: 12, cursor: approvingId === q.id || !approveDate ? "not-allowed" : "pointer", opacity: approvingId === q.id || !approveDate ? 0.6 : 1 }}>
                      {approvingId === q.id ? "Proses…" : "✅ Konfirmasi → Buat Order"}
                    </button>
                    <button onClick={() => { setApproveTargetId(null); setApproveDate(""); }}
                      style={{ ...miniBtn, color: cs.muted }}>Batal</button>
                  </div>
                )}
                {linkJobTargetId === q.id && (
                  <div style={{ borderTop: "1px solid " + cs.border, background: "#6366f10d", padding: "10px 14px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: 12, color: cs.muted }}>Tautkan ke order/job:</span>
                    {candidateOrders.length === 0 ? (
                      <span style={{ fontSize: 12, color: cs.yellow }}>Tidak ada order perusahaan ini yang belum tertaut. Pastikan order ber-customer/HP sama atau sudah di-link ke perusahaan.</span>
                    ) : (
                      <select value={linkJobOrderId} onChange={e => setLinkJobOrderId(e.target.value)}
                        style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid " + cs.border, background: cs.surface, color: cs.text, fontSize: 12, maxWidth: 380 }}>
                        <option value="">— pilih order —</option>
                        {candidateOrders.map(o => <option key={o.id} value={o.id}>{o.id} · {o.service || "-"} · {o.date || "-"} · {o.status || "-"}</option>)}
                      </select>
                    )}
                    <button onClick={() => handleLinkJob(q)} disabled={linkingJobId === q.id || !linkJobOrderId}
                      style={{ padding: "7px 16px", borderRadius: 8, border: "none", background: "#6366f1", color: "#fff", fontWeight: 700, fontSize: 12, cursor: linkingJobId === q.id || !linkJobOrderId ? "not-allowed" : "pointer", opacity: linkingJobId === q.id || !linkJobOrderId ? 0.6 : 1 }}>
                      {linkingJobId === q.id ? "Proses…" : "🔗 Tautkan"}
                    </button>
                    <button onClick={() => { setLinkJobTargetId(null); setLinkJobOrderId(""); }} style={{ ...miniBtn, color: cs.muted }}>Batal</button>
                  </div>
                )}
                {items.length > 0 && (
                  <div style={{ borderTop: "1px solid " + cs.border, padding: "8px 14px", display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {items.map((it, i) => (
                      <span key={i} style={{ background: cs.surface, border: "1px solid " + cs.border, padding: "2px 8px", borderRadius: 6, fontSize: 11, color: cs.text }}>
                        {it.description || it.nama || "Item"} {it.qty > 1 ? `×${it.qty}` : ""} · {fmtRp(it.subtotal || it.harga)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showCreate && (
        <div style={{ position: "fixed", inset: 0, background: "#000b", zIndex: 500, overflowY: "auto" }} onClick={() => { setShowCreate(false); setReplaceCtx(null); }}>
          <div onClick={e => e.stopPropagation()} style={{ maxWidth: 780, margin: "24px auto", padding: "0 16px 80px" }}>
            <Suspense fallback={<div style={{ color: cs.muted, padding: 40, textAlign: "center" }}>Memuat form quotation…</div>}>
              <QuotationModal
                onClose={() => { setShowCreate(false); setEditQ(null); setReplaceCtx(null); }}
                supabase={supabase}
                customersData={customersData}
                showNotif={showNotif}
                setQuotationsData={setQuotationsData}
                getLocalDate={getLocalDate}
                priceListData={priceListData}
                extraPriceOptions={clientPriceOptions}
                editData={editQ}
                maintenanceClientId={sel.id}
                maintenancePrefill={editQ ? undefined : (replacePrefill || prefill)}
              />
            </Suspense>
          </div>
        </div>
      )}

      {previewQ && (
        <Suspense fallback={
          <div style={{ position: "fixed", inset: 0, background: "#000d", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ color: cs.muted }}>Memuat PDF…</div>
          </div>
        }>
          <QuotationPDFModule quo={previewQ} appSettings={appSettings || {}} logoUrl={logoUrl} onClose={() => setPreviewQ(null)} />
        </Suspense>
      )}
    </div>
  );
}

// ─────────── FOLLOWUP TAB ───────────
const ISSUE_LABELS = { kapasitor_rusak: "⚡ Kapasitor Rusak", bocor_freon: "❄️ Bocor Freon", kompresor_lemah: "🔧 Kompresor Lemah", drain_tersumbat: "💧 Drain Tersumbat", pcb_rusak: "🔌 PCB Rusak", filter_buntu: "🌫️ Filter Buntu", fan_motor_lemah: "💨 Fan Motor Lemah", lainnya: "📋 Lainnya" };
const PRIORITY_COLORS = { critical: "#ef4444", high: "#f97316", normal: "#eab308", low: "#6b7280" };
const FU_STATUS_LABELS = { open: "Terbuka", scheduled: "Terjadwal", in_progress: "Dikerjakan", done: "Selesai", cancelled: "Dibatalkan" };
const FU_STATUS_COLORS = { open: "#ef4444", scheduled: "#38bdf8", in_progress: "#eab308", done: "#22c55e", cancelled: "#6b7280" };

function FollowupTab({ sel, units, logs, call, showNotif, showConfirm, isOwner, currentUser, supabase, setOrdersData, getLocalDate }) {
  const [followups, setFollowups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [catFilter, setCatFilter] = useState("open");
  const [addModal, setAddModal] = useState(false);
  const [statusEdit, setStatusEdit] = useState(null); // { followup, status, resolution }
  const [statusBusy, setStatusBusy] = useState(false);
  const statusBusyRef = useRef(false);
  const [orderBusy, setOrderBusy] = useState(null); // followup id yang sedang dibuatkan order
  // Temuan yang SUDAH dibuatkan order di sesi ini → tombol terkunci walau PATCH
  // status gagal (tanpa ini: insert order sukses + patch gagal → baris tetap tampak
  // "open" → klik lagi = order dobel untuk temuan yang sama).
  const [orderedIds, setOrderedIds] = useState({}); // { [followupId]: jobId }

  // ── 1-klik: temuan → order Repair PENDING di Planning Order ──
  // Menutup siklus temuan → pekerjaan: tanpa ini temuan berhenti sebagai daftar
  // dan harus manual bikin order (rawan terlupa = revenue hilang).
  const buatOrderDariTemuan = async (f, unit) => {
    if (!supabase) { showNotif("❌ Koneksi DB tidak tersedia"); return; }
    const unitLabel = unit ? `${unit.unit_code}${unit.location ? " — " + unit.location : ""}` : "unit ?";
    const today = typeof getLocalDate === "function" ? getLocalDate() : new Date().toISOString().slice(0, 10);
    // Guard anti-dobel-jadwal — bukan penolakan, cuma info tambahan di confirm
    // (repair dari temuan MEMANG sering sengaja dijadwalkan bareng cuci rutin hari
    // yang sama, jadi overlap di sini seringnya benign — biar admin yang putuskan).
    let overlapNote = "";
    if (f.unit_id) {
      const overlap = await checkMaintenanceOrderOverlap(supabase, { clientId: sel.id, unitIds: [f.unit_id], date: today });
      if (overlap.length > 0) overlapNote = "\n\n⚠️ " + formatOverlapWarning(overlap, { [f.unit_id]: unitLabel }).split("\n\n")[0];
    }
    const ok = await showConfirm({
      icon: "🛠", title: "Buat Order Perbaikan?",
      message: `Order Repair untuk ${unitLabel} (${ISSUE_LABELS[f.issue_type] || f.issue_type}) akan masuk Planning Order sebagai PENDING — tanggal hari ini, geser & assign teknisi di sana. Status temuan otomatis jadi "Terjadwal".${overlapNote}`,
      confirmText: "Ya, Buat Order",
    });
    if (!ok) return;
    setOrderBusy(f.id);
    try {
      const jobId = newJobId();
      const notes = [
        `Follow-up maintenance ${sel.name}: ${ISSUE_LABELS[f.issue_type] || f.issue_type}`,
        unit ? `Unit ${unitLabel}` : "",
        f.description || "",
        f.estimated_cost > 0 ? `Est. biaya: ${fmtRp(f.estimated_cost)}` : "",
      ].filter(Boolean).join(" · ");
      const orderPayload = {
        id: jobId, customer: sel.name, phone: sel.pic_phone || null,
        address: sel.address || "", area: sel.area || "",
        service: "Repair", type: "Repair", units: 1,
        date: today, time: "09:00", time_end: "11:00",
        status: "PENDING", dispatch: false, source: "maintenance",
        maintenance_client_id: sel.id,
        maintenance_unit_ids: f.unit_id ? [f.unit_id] : [],
        notes,
      };
      const { error } = await supabase.from("orders").insert(orderPayload);
      if (error) { showNotif("❌ Gagal buat order: " + error.message); return; }
      setOrderedIds(p => ({ ...p, [f.id]: jobId })); // kunci tombol SEBELUM patch status
      setOrdersData?.(prev => prev.some(o => o.id === jobId) ? prev : [orderPayload, ...prev]);
      // Tandai temuan terjadwal — kalau gagal, order tetap ada (jangan senyap)
      try {
        // order_id ikut disimpan (kolom dari migrasi 126) — fondasi auto-close
        // temuan saat laporan order ini nanti diverifikasi (autolog portal.js).
        await call("update-followup", { id: f.id, status: "scheduled", order_id: jobId });
        // Pola sama dgn updateStatus: filter aktif apa pun (selain "all") → baris
        // yang berubah status keluar dari list filter tsb.
        setFollowups(p => catFilter !== "all"
          ? p.filter(x => x.id !== f.id)
          : p.map(x => x.id === f.id ? { ...x, status: "scheduled" } : x));
      } catch (e2) {
        showNotif(`⚠️ Order ${jobId} dibuat, tapi status temuan gagal diubah: ${e2.message} — ubah manual.`);
        return;
      }
      showNotif(`✅ Order ${jobId} masuk Planning Order (PENDING). Assign teknisi di sana.`);
    } finally { setOrderBusy(null); }
  };

  const load = useCallback(async () => {
    if (!sel) return;
    setLoading(true);
    try {
      const payload = { client_id: sel.id };
      if (catFilter !== "all") payload.status = catFilter;
      const j = await call("list-followups", payload);
      setFollowups(j.followups || []);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setLoading(false); }
  }, [sel, call, showNotif, catFilter]);

  // Deps state-kunci saja — `load` memuat `call`/`showNotif` yang identitasnya
  // berubah tiap render App → deps [load] = re-fetch spam (trap loadClients).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [sel?.id, catFilter]);

  const updateStatus = async (id, newStatus, resolution = "") => {
    if (statusBusyRef.current) return;
    statusBusyRef.current = true;
    setStatusBusy(true);
    try {
      const patch = { id, status: newStatus };
      if (["done", "cancelled"].includes(newStatus)) {
        patch.resolved_by = currentUser?.name || "Admin";
        patch.resolution = resolution.trim();
      }
      await call("update-followup", patch);
      setFollowups(p => catFilter !== "all"
        ? p.filter(x => x.id !== id)
        : p.map(x => x.id === id ? { ...x, status: newStatus } : x));
      showNotif("✅ Status diperbarui");
      setStatusEdit(null);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { statusBusyRef.current = false; setStatusBusy(false); }
  };

  const requestStatusUpdate = (followup, newStatus) => {
    if (newStatus === followup.status) return;
    if (["done", "cancelled"].includes(newStatus)) {
      setStatusEdit({ followup, status: newStatus, resolution: followup.resolution || "" });
      return;
    }
    updateStatus(followup.id, newStatus);
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        {[["open","🔴 Terbuka"],["scheduled","📅 Terjadwal"],["in_progress","🔧 Dikerjakan"],["done","✅ Selesai"],["all","Semua"]].map(([k,l]) => (
          <button key={k} onClick={() => setCatFilter(k)} style={catFilter === k ? { ...tabActive, padding: "5px 12px", fontSize: 12 } : { ...tabBtn, padding: "5px 12px", fontSize: 12 }}>{l}</button>
        ))}
        <button onClick={() => setAddModal(true)} style={{ ...btn, marginLeft: "auto" }}>+ Catat Temuan</button>
      </div>

      {loading ? (
        <div style={{ textAlign: "center", padding: 32, color: cs.muted }}>Memuat…</div>
      ) : followups.length === 0 ? (
        <div style={{ textAlign: "center", padding: 40, color: cs.muted }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>{catFilter === "open" ? "✅" : "📋"}</div>
          {catFilter === "open" ? "Tidak ada temuan yang perlu ditindaklanjuti" : "Tidak ada data"}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {followups.map(f => {
            const unit = f.maintenance_units || units.find(u => u.id === f.unit_id);
            const prioColor = PRIORITY_COLORS[f.priority] || cs.muted;
            const stColor = FU_STATUS_COLORS[f.status] || cs.muted;
            return (
              <div key={f.id} style={{ ...card, borderLeft: "4px solid " + prioColor }}>
                <div style={{ display: "flex", gap: 8, alignItems: "flex-start", justifyContent: "space-between" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                      <span style={{ fontWeight: 700, color: cs.text, fontSize: 14 }}>{ISSUE_LABELS[f.issue_type] || f.issue_type}</span>
                      <span style={{ background: stColor + "22", color: stColor, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700 }}>{FU_STATUS_LABELS[f.status] || f.status}</span>
                      <span style={{ background: prioColor + "22", color: prioColor, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 600 }}>{f.priority}</span>
                    </div>
                    <div style={{ color: cs.muted, fontSize: 12 }}>📍 {unit?.unit_code || "?"} — {unit?.location || ""} · {unit?.brand} {unit?.capacity_pk}PK</div>
                    {f.description && <div style={{ fontSize: 13, color: cs.text, marginTop: 5 }}>{f.description}</div>}
                    <div style={{ color: cs.muted, fontSize: 12, marginTop: 4 }}>
                      Ditemukan: {fmtDate(f.found_date)}{f.found_by ? ` oleh ${f.found_by}` : ""}
                    </div>
                    {f.wa_alerted_at && f.status === "open" && (
                      <div style={{ color: cs.yellow || "#eab308", fontSize: 11, marginTop: 3 }}>
                        🔔 Terakhir diingatkan ke Owner: {new Date(f.wa_alerted_at).toLocaleString("id-ID")}
                      </div>
                    )}
                    {f.estimated_cost > 0 && <div style={{ fontSize: 12, color: cs.yellow || "#eab308", marginTop: 2 }}>💰 Est. biaya: {fmtRp(f.estimated_cost)}</div>}
                    {["done", "cancelled"].includes(f.status) && f.resolution && (
                      <div style={{ marginTop: 8, padding: "6px 10px", background: (f.status === "done" ? cs.green : cs.muted) + "11", borderRadius: 8, fontSize: 12, color: f.status === "done" ? cs.green : cs.muted }}>
                        {f.status === "done" ? "✅ Resolusi" : "🚫 Alasan"}: {f.resolution} {f.resolved_date ? `(${fmtDate(f.resolved_date)})` : ""}
                      </div>
                    )}
                  </div>
                  {f.status !== "done" && f.status !== "cancelled" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, flexShrink: 0, alignItems: "stretch" }}>
                      <select value={f.status} onChange={e => requestStatusUpdate(f, e.target.value)}
                        style={{ ...inp, width: "auto", fontSize: 12, padding: "5px 8px" }}>
                        {["open","scheduled","in_progress","done","cancelled"].map(s => (
                          <option key={s} value={s}>{FU_STATUS_LABELS[s]}</option>
                        ))}
                      </select>
                      {orderedIds[f.id] ? (
                        <span title={`Order ${orderedIds[f.id]} sudah dibuat dari temuan ini`}
                          style={{ fontSize: 11, padding: "5px 10px", color: cs.muted, textAlign: "center" }}>
                          ✓ {orderedIds[f.id]}
                        </span>
                      ) : (
                        <button onClick={() => buatOrderDariTemuan(f, unit)} disabled={orderBusy === f.id}
                          style={{ ...btnGhost, fontSize: 11, padding: "5px 10px", color: cs.green, borderColor: cs.green + "55", cursor: orderBusy === f.id ? "wait" : "pointer", opacity: orderBusy === f.id ? 0.6 : 1 }}>
                          {orderBusy === f.id ? "⏳ Membuat…" : "🛠 Buat Order"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {addModal && (
        <FollowupModal units={units} sel={sel} call={call} showNotif={showNotif}
          onClose={() => setAddModal(false)}
          onSave={f => { if (catFilter === "open" || catFilter === "all") setFollowups(p => [f, ...p]); setAddModal(false); showNotif("✅ Temuan dicatat"); }} />
      )}

      {statusEdit && (
        <Overlay onClose={() => setStatusEdit(null)}>
          <div style={{ fontWeight: 800, color: cs.text, fontSize: 16, marginBottom: 6 }}>
            {statusEdit.status === "done" ? "✅ Selesaikan Follow-up" : "🚫 Batalkan Follow-up"}
          </div>
          <div style={{ color: cs.muted, fontSize: 12, lineHeight: 1.5, marginBottom: 12 }}>
            {ISSUE_LABELS[statusEdit.followup.issue_type] || statusEdit.followup.issue_type}. Catatan wajib disimpan agar keputusan dapat diaudit dan tidak muncul lagi dalam WA pengingat.
          </div>
          <Field l={statusEdit.status === "done" ? "Resolusi / tindakan yang dilakukan *" : "Alasan pembatalan *"}>
            <textarea autoFocus rows={4} value={statusEdit.resolution}
              onChange={e => setStatusEdit(p => ({ ...p, resolution: e.target.value }))}
              placeholder={statusEdit.status === "done" ? "Contoh: kapasitor diganti dan unit sudah diuji normal" : "Contoh: customer menolak pekerjaan / temuan duplikat"}
              style={{ ...inp, resize: "vertical" }} />
          </Field>
          <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
            <button onClick={() => setStatusEdit(null)} style={btnGhost}>Kembali</button>
            <button disabled={statusBusy || statusEdit.resolution.trim().length < 3}
              onClick={() => updateStatus(statusEdit.followup.id, statusEdit.status, statusEdit.resolution)}
              style={{ ...btn, opacity: statusBusy || statusEdit.resolution.trim().length < 3 ? .5 : 1 }}>
              {statusBusy ? "Menyimpan…" : "Simpan Status"}
            </button>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function FollowupModal({ units, sel, call, showNotif, onClose, onSave }) {
  const [f, setF] = useState({ unit_id: "", issue_type: "kapasitor_rusak", description: "", found_by: "", priority: "normal", found_date: new Date().toISOString().slice(0, 10), estimated_cost: "" });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  const doSave = async () => {
    if (!f.unit_id || !f.issue_type) { showNotif("❌ Unit dan jenis masalah wajib"); return; }
    setBusy(true);
    try {
      const payload = { unit_id: f.unit_id, client_id: sel.id, issue_type: f.issue_type, found_by: f.found_by || null, priority: f.priority, found_date: f.found_date };
      if (f.description) payload.description = f.description;
      if (f.estimated_cost) payload.estimated_cost = Number(f.estimated_cost);
      const j = await call("create-followup", payload);
      onSave(j.followup);
    } catch (e) { showNotif("❌ " + e.message); setBusy(false); }
  };

  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 12 }}>Catat Temuan Lapangan</div>
      <Field l="Unit *">
        <select value={f.unit_id} onChange={e => set("unit_id", e.target.value)} style={inp}>
          <option value="">— Pilih Unit —</option>
          {units.map(u => <option key={u.id} value={u.id}>{u.unit_code} — {u.location}</option>)}
        </select>
      </Field>
      <Field l="Jenis Masalah *">
        <select value={f.issue_type} onChange={e => set("issue_type", e.target.value)} style={inp}>
          {Object.entries(ISSUE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field l="Tanggal Ditemukan">
          <input type="date" value={f.found_date} onChange={e => set("found_date", e.target.value)} style={inp} />
        </Field>
        <Field l="Prioritas">
          <select value={f.priority} onChange={e => set("priority", e.target.value)} style={inp}>
            <option value="critical">🔴 Critical</option>
            <option value="high">🟠 High</option>
            <option value="normal">🟡 Normal</option>
            <option value="low">⚪ Low</option>
          </select>
        </Field>
      </div>
      <Field l="Ditemukan oleh (Teknisi)">
        <input value={f.found_by} onChange={e => set("found_by", e.target.value)} placeholder="Nama teknisi" style={inp} />
      </Field>
      <Field l="Deskripsi / Detail Masalah">
        <textarea value={f.description} onChange={e => set("description", e.target.value)} rows={3} placeholder="Jelaskan kondisi yang ditemukan di lapangan..." style={{ ...inp, resize: "vertical" }} />
      </Field>
      <Field l="Estimasi Biaya Perbaikan (opsional)">
        <input type="number" value={f.estimated_cost} onChange={e => set("estimated_cost", e.target.value)} placeholder="0" style={inp} />
      </Field>
      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
        <button onClick={onClose} style={btnGhost}>Batal</button>
        <button onClick={doSave} disabled={busy} style={{ ...btn, opacity: busy ? .5 : 1 }}>{busy ? "Menyimpan…" : "💾 Simpan Temuan"}</button>
      </div>
    </Overlay>
  );
}

// ─────────── MANIFEST TAB ───────────
// service_category (Manifest, per-unit) → service (orders, per-order) — tidak 1:1
// tapi cukup dekat untuk order yang di-generate dari Manifest.
const MANIFEST_CAT_TO_SERVICE = { cuci_rutin: "Cleaning", inspeksi: "Maintenance", perbaikan: "Repair", pengecekan: "Maintenance" };

function ManifestTab({ sel, units, call, showNotif, showConfirm, teknisiData, supabase, setOrdersData, getLocalDate, createOrderFn, createTeamSplitFn }) {
  const today = typeof getLocalDate === "function" ? getLocalDate() : new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [manifest, setManifest] = useState(null);
  const [assignments, setAssignments] = useState({});
  const [busy, setBusy] = useState(false);
  const [creatingOrders, setCreatingOrders] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const teknisiOpts = (teknisiData || []).filter(t => t.role === "Teknisi" || t.role === "Helper");

  const load = useCallback(async () => {
    if (!sel || !date) return;
    setLoaded(false);
    try {
      const j = await call("get-manifest", { client_id: sel.id, service_date: date });
      setManifest(j.manifest || null);
      const map = {};
      (j.manifest?.pre_service_manifest_items || []).forEach(it => {
        map[it.unit_id] = { team_label: it.team_label || "", technician: it.technician || "", helper: it.helper || "", service_category: it.service_category || "cuci_rutin" };
      });
      setAssignments(map);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setLoaded(true); }
  }, [sel, date, call, showNotif]);

  // Deps state-kunci saja — `load` memuat `call`/`showNotif` yang identitasnya
  // berubah tiap render App → deps [load] = re-fetch spam (trap loadClients).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [sel?.id, date]);

  const setAssign = (uid, key, val) => setAssignments(p => ({ ...p, [uid]: { ...(p[uid] || {}), [key]: val } }));

  const activeUnits = units.filter(u => u.status !== "baru" && u.status !== "retired" && u.status !== "nonaktif");
  const baruUnits = units.filter(u => u.status === "baru");

  const doSave = async () => {
    setBusy(true);
    try {
      const items = activeUnits.filter(u => assignments[u.id]?.team_label || assignments[u.id]?.technician)
        .map(u => ({ unit_id: u.id, team_label: assignments[u.id]?.team_label || null, technician: assignments[u.id]?.technician || null, helper: assignments[u.id]?.helper || null, service_category: assignments[u.id]?.service_category || "cuci_rutin" }));
      const j = await call("create-manifest", { client_id: sel.id, service_date: date, items, created_by: "admin" });
      setManifest(j.manifest);
      showNotif("✅ Manifest disimpan — " + items.length + " unit terassign");
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setBusy(false); }
  };

  const teams = [...new Set(Object.values(assignments).map(a => a.team_label).filter(Boolean))];
  const assigned = activeUnits.filter(u => assignments[u.id]?.team_label).length;

  // ── Buat Order dari Manifest — dulu Manifest cuma kertas kerja terpisah, harus
  // input ulang dari nol di tab Unit kalau mau benar-benar dispatch. Sekarang
  // assignment yang sudah diisi di sini LANGSUNG jadi order Planning Order —
  // grup per Tim (>=2 tim → createTeamSplitFn/sub-order paralel; 1 tim → order
  // tunggal, reuse pola sama persis dgn UnitsTab.createOrder).
  const createOrdersFromManifest = async () => {
    const withTeam = activeUnits.filter(u => assignments[u.id]?.team_label?.trim());
    if (withTeam.length === 0) { showNotif("❌ Isi kolom Tim minimal 1 unit dulu"); return; }
    // Guard anti-dobel-jadwal — unit yang sama bisa sudah dibuatkan order dari tab
    // lain (Unit/Follow-up) tanpa Manifest ini tahu.
    let overlapNote = "";
    const overlap = await checkMaintenanceOrderOverlap(supabase, { clientId: sel.id, unitIds: withTeam.map(u => u.id), date });
    if (overlap.length > 0) {
      const unitLabelById = Object.fromEntries(units.map(u => [u.id, u.unit_code]));
      overlapNote = "\n\n⚠️ " + formatOverlapWarning(overlap, unitLabelById).split("\n\n")[0];
    }
    const ok = await showConfirm?.({
      icon: "🚀", title: "Buat Order dari Manifest?",
      message: `${withTeam.length} unit dengan Tim terisi akan dibuat jadi order Planning Order untuk ${date}. Lanjutkan?${overlapNote}`,
      confirmText: "Ya, Buat Order",
    });
    if (showConfirm && !ok) return;

    const groups = {};
    withTeam.forEach(u => {
      const a = assignments[u.id];
      const key = a.team_label.trim();
      if (!groups[key]) groups[key] = { teknisi: "", helper: "", unitIds: [], cats: {} };
      groups[key].unitIds.push(u.id);
      const cat = a.service_category || "cuci_rutin";
      groups[key].cats[cat] = (groups[key].cats[cat] || 0) + 1;
      if (!groups[key].teknisi && a.technician) groups[key].teknisi = a.technician;
      if (!groups[key].helper && a.helper) groups[key].helper = a.helper;
    });
    const teamKeys = Object.keys(groups);
    const dominantService = (cats) => MANIFEST_CAT_TO_SERVICE[Object.entries(cats).sort((x, y) => y[1] - x[1])[0]?.[0]] || "Cleaning";

    setCreatingOrders(true);
    try {
      if (teamKeys.length >= 2 && createTeamSplitFn) {
        const allCats = {};
        withTeam.forEach(u => { const c = assignments[u.id].service_category || "cuci_rutin"; allCats[c] = (allCats[c] || 0) + 1; });
        const base = {
          customer: sel.name, phone: sel.pic_phone || "", address: sel.address || "", area: sel.area || "",
          service: dominantService(allCats), date, time: "09:00",
          notes: `Dari Manifest ${date}`, maintenance_client_id: sel.id,
        };
        const teams = teamKeys.map(k => ({ teknisi: groups[k].teknisi, helper: groups[k].helper, unitIds: groups[k].unitIds }));
        const groupId = await createTeamSplitFn({ base, teams });
        if (groupId) showNotif(`✅ ${teamKeys.length} order tim dibuat dari Manifest (grup ${groupId})`);
      } else {
        const key = teamKeys[0];
        const g = groups[key];
        const svc = dominantService(g.cats);
        const baseForm = {
          customer: sel.name, phone: sel.pic_phone || "", address: sel.address || "", area: sel.area || "",
          service: svc, type: svc, units: g.unitIds.length, date, time: "09:00",
          notes: `Dari Manifest ${date} — Tim ${key}`,
          maintenance_client_id: sel.id, maintenance_unit_ids: g.unitIds,
        };
        if (g.teknisi && createOrderFn) {
          const res = await createOrderFn({ ...baseForm, teknisi: g.teknisi, helper: g.helper || "" });
          if (res) showNotif(`✅ Order dibuat & ditugaskan ke ${g.teknisi}`);
        } else {
          const jobId = newJobId();
          const orderPayload = { id: jobId, ...baseForm, time_end: "11:00", status: "PENDING", dispatch: false, source: "maintenance" };
          const { error } = await supabase.from("orders").insert(orderPayload);
          if (error) { showNotif("❌ Gagal buat order: " + error.message); }
          else {
            setOrdersData?.(prev => prev.some(o => o.id === jobId) ? prev : [orderPayload, ...prev]);
            showNotif(`✅ Order ${jobId} (PENDING) masuk Planning Order — assign teknisi di sana.`);
          }
        }
      }
    } finally { setCreatingOrders(false); }
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 14, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12, color: cs.muted, marginBottom: 4 }}>Tanggal Servis</div>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...inp, width: "auto" }} />
        </div>
        {manifest && <span style={{ ...pillGreen }}>✅ Tersimpan</span>}
        {assigned > 0 && !manifest && <span style={{ ...pillBlue }}>{assigned} unit terassign</span>}
        {teams.length > 0 && <span style={{ color: cs.muted, fontSize: 12 }}>Tim: {teams.join(", ")}</span>}
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <button onClick={doSave} disabled={busy} style={{ ...btnGhost, opacity: busy ? .5 : 1 }}>
            {busy ? "Menyimpan…" : "💾 Simpan Manifest"}
          </button>
          <button onClick={createOrdersFromManifest} disabled={creatingOrders || assigned === 0}
            style={{ ...btn, background: cs.green, opacity: (creatingOrders || assigned === 0) ? .5 : 1, cursor: (creatingOrders || assigned === 0) ? "not-allowed" : "pointer" }}
            title={assigned === 0 ? "Isi kolom Tim dulu" : "Buat order Planning Order dari assignment di bawah"}>
            {creatingOrders ? "Membuat…" : "🚀 Buat Order dari Manifest"}
          </button>
        </div>
      </div>

      <div style={{ color: cs.muted, fontSize: 12, marginBottom: 10 }}>
        Isi kolom Tim (misal: Tim Rey, LT1), Teknisi &amp; Helper per unit sebelum berangkat, lalu "🚀 Buat Order dari
        Manifest" untuk langsung dispatch ke Planning Order — bukan cuma catatan internal.
        Unit berstatus <strong>AC Baru</strong> otomatis di-skip dari penugasan.
      </div>

      {!loaded ? <div style={{ textAlign: "center", padding: 24, color: cs.muted }}>Memuat…</div> : (
        <div style={{ overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {["Unit","Lokasi","PK","Status","Tim","Teknisi","Helper","Kategori"].map(h => <th key={h} style={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {activeUnits.map(u => {
                const a = assignments[u.id] || {};
                return (
                  <tr key={u.id}>
                    <td style={td}><b>{u.unit_code}</b></td>
                    <td style={{ ...td, color: cs.muted, fontSize: 12 }}>{u.location || "—"}</td>
                    <td style={td}>{u.capacity_pk}PK</td>
                    <td style={td}>{statusPill(u.status)}</td>
                    <td style={td}>
                      <input value={a.team_label || ""} onChange={e => setAssign(u.id, "team_label", e.target.value)}
                        placeholder="Tim A" style={{ ...inp, width: 80, padding: "4px 7px", fontSize: 12 }} />
                    </td>
                    <td style={td}>
                      <select value={a.technician || ""} onChange={e => setAssign(u.id, "technician", e.target.value)}
                        style={{ ...inp, width: 110, padding: "4px 7px", fontSize: 12 }}>
                        <option value="">— pilih —</option>
                        {teknisiOpts.map(t => <option key={t.id} value={t.name}>{t.name}{t.role === "Helper" ? " [H]" : ""}</option>)}
                      </select>
                    </td>
                    <td style={td}>
                      <select value={a.helper || ""} onChange={e => setAssign(u.id, "helper", e.target.value)}
                        style={{ ...inp, width: 110, padding: "4px 7px", fontSize: 12 }}>
                        <option value="">— tanpa helper —</option>
                        {teknisiOpts.filter(t => t.name !== a.technician).map(t => <option key={t.id} value={t.name}>{t.name}{t.role === "Helper" ? " [H]" : ""}</option>)}
                      </select>
                    </td>
                    <td style={td}>
                      <select value={a.service_category || "cuci_rutin"} onChange={e => setAssign(u.id, "service_category", e.target.value)}
                        style={{ ...inp, width: 110, padding: "4px 7px", fontSize: 12 }}>
                        <option value="cuci_rutin">Cuci Rutin</option>
                        <option value="inspeksi">Inspeksi</option>
                        <option value="perbaikan">Perbaikan</option>
                        <option value="pengecekan">Cek Saja</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
              {baruUnits.length > 0 && (
                <tr>
                  <td colSpan={8} style={{ ...td, color: cs.muted, fontSize: 12, fontStyle: "italic", textAlign: "center", paddingTop: 12 }}>
                    {baruUnits.length} unit AC Baru ({baruUnits.map(u => u.unit_code).join(", ")}) — otomatis di-skip, tidak memerlukan penugasan
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─────────── PPM CALENDAR (global lintas klien) ───────────
function PPMCalendar({ call, showNotif, onBack, onOpenClient }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [months, setMonths] = useState(3);
  const [filterClient, setFilterClient] = useState("");

  useEffect(() => {
    setLoading(true);
    call("ppm-calendar", { months_ahead: months })
      .then(j => setEvents(j.events || []))
      .catch(e => showNotif("❌ " + e.message))
      .finally(() => setLoading(false));
  }, [call, months, showNotif]);

  const clients = [...new Set(events.map(e => e.client_name))].sort();
  const filtered = filterClient ? events.filter(e => e.client_name === filterClient) : events;

  // Group per BULAN jatuh tempo. Tiap event = 1 perusahaan (level site), bukan per unit.
  const byMonth = {};
  filtered.forEach(ev => {
    const m = ev.next_service_date?.slice(0, 7) || "?";
    if (!byMonth[m]) byMonth[m] = [];
    byMonth[m].push(ev);
  });

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div style={{ padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, flexWrap: "wrap" }}>
        <button onClick={onBack} style={btnGhost}>← Semua Perusahaan</button>
        <h2 style={{ color: cs.text, margin: 0, flex: 1 }}>📅 PPM Calendar — Jadwal Kunjungan per Perusahaan</h2>
        <select value={months} onChange={e => setMonths(Number(e.target.value))} style={{ ...inp, width: "auto" }}>
          <option value={1}>1 bulan ke depan</option>
          <option value={2}>2 bulan ke depan</option>
          <option value={3}>3 bulan ke depan</option>
          <option value={6}>6 bulan ke depan</option>
        </select>
        <select value={filterClient} onChange={e => setFilterClient(e.target.value)} style={{ ...inp, width: "auto" }}>
          <option value="">Semua klien</option>
          {clients.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div style={{ color: cs.muted, fontSize: 11, marginBottom: 14 }}>
        Jatuh tempo = kunjungan terdekat per perusahaan (tanggal unit reguler paling awal). Unit intensitas tinggi punya checklist sendiri di tab Unit dan tidak ditampilkan di sini.
      </div>

      {loading ? <div style={{ color: cs.muted, textAlign: "center", padding: 40 }}>Memuat…</div> : filtered.length === 0 ? (
        <div style={{ textAlign: "center", padding: 40, color: cs.muted }}>
          <div style={{ fontSize: 40 }}>✅</div>
          <div>Tidak ada perusahaan yang jatuh tempo dalam periode ini</div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {Object.entries(byMonth).sort(([a], [b]) => a.localeCompare(b)).map(([month, evs]) => {
            const [y, m] = month.split("-");
            const label = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" });
            const isOverdue = month < today.slice(0, 7);
            return (
              <div key={month}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: isOverdue ? cs.red : cs.text }}>{label}</div>
                  {isOverdue && <span style={{ background: cs.red + "22", color: cs.red, padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 700 }}>OVERDUE</span>}
                  <div style={{ background: cs.accent + "22", color: cs.accent, padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 700 }}>{evs.length} perusahaan</div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(280px,1fr))", gap: 10 }}>
                  {evs.map(ev => {
                    const evOverdue = ev.next_service_date && ev.next_service_date < today;
                    return (
                      <div key={ev.client_id} style={{ ...card, borderLeft: `3px solid ${evOverdue ? cs.red : cs.accent}` }}>
                        <div style={{ fontWeight: 700, color: cs.text, fontSize: 13, marginBottom: 8 }}>🏢 {ev.client_name}</div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ ...pillBlue, fontSize: 11 }}>{ev.due_count} unit jatuh tempo</span>
                          {evOverdue && <span style={{ ...pillYellow, fontSize: 11 }}>OVERDUE</span>}
                        </div>
                        <div style={{ color: evOverdue ? cs.red : cs.muted, fontSize: 11, marginTop: 8, fontWeight: 600 }}>
                          📅 Kunjungan: {fmtDate(ev.next_service_date)}
                        </div>
                        {onOpenClient && (
                          <button onClick={() => onOpenClient(ev.client_id)}
                            style={{ marginTop: 10, width: "100%", background: cs.accent + "15", border: "1px solid " + cs.accent + "44", color: cs.accent, borderRadius: 7, padding: "6px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                            🛠 Buka Klien → Buat Order
                          </button>
                        )}
                      </div>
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
}

// ─────────── PRICE BOOK TAB (harga deal khusus per perusahaan) ───────────
const acLabel = (t) => t ? (AC_TYPE_LABELS[t] || t) : "Semua tipe";

export function PriceTab({ sel, call, showNotif, showConfirm, isOwner }) {
  const [prices, setPrices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    call("list-prices", { client_id: sel.id })
      .then(j => setPrices(j.prices || []))
      .catch(e => showNotif("❌ " + e.message))
      .finally(() => setLoading(false));
  }, [call, sel.id, showNotif]);
  // Deps state-kunci saja — `load` memuat `call`/`showNotif` yang identitasnya
  // berubah tiap render App → deps [load] = re-fetch spam (trap loadClients).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [sel?.id]);

  const blank = { service_type: "Cuci Rutin", ac_type: "", capacity_pk: "", unit_price: "", included_in_service: false, notes: "" };
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const save = async () => {
    if (form.unit_price === "" || form.unit_price == null) { showNotif("❌ Harga wajib"); return; }
    if (!Number.isFinite(Number(form.unit_price)) || Number(form.unit_price) < 0) { showNotif("❌ Harga tidak valid"); return; }
    if (Number(form.unit_price) === 0 && !form.included_in_service) { showNotif("❌ Harga Rp0 harus ditandai Termasuk penawaran, bukan dianggap tarif kosong."); return; }
    if (form.included_in_service && !form.ac_type) { showNotif("❌ Pilih tipe AC untuk layanan yang termasuk penawaran."); return; }
    try {
      await call("save-price", { client_id: sel.id, ...form });
      setForm(null); load(); showNotif("✅ Harga disimpan");
    } catch (e) { showNotif("❌ " + e.message); }
  };
  const del = async (p) => {
    const ok = await showConfirm({ title: "Hapus harga?", message: `${p.service_type} · ${acLabel(p.ac_type)}${p.capacity_pk ? " · " + p.capacity_pk + "PK" : ""}` });
    if (!ok) return;
    try { await call("delete-price", { id: p.id }); load(); showNotif("✅ Dihapus"); }
    catch (e) { showNotif("❌ " + e.message); }
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <div style={{ fontWeight: 700, color: cs.text, fontSize: 14 }}>💲 Harga Khusus — {sel.name}</div>
        <button onClick={() => setForm({ ...blank })} style={{ ...btn, marginLeft: "auto" }}>+ Harga</button>
      </div>
      <div style={{ color: cs.muted, fontSize: 11, marginBottom: 12 }}>
        Harga deal per perusahaan. Tarif cleaning wajib memilih tipe AC; kosongkan PK untuk tarif flat pada tipe tersebut. PK spesifik diprioritaskan. VRV Indoor dan Outdoor memakai tarif terpisah, tidak mengikuti Split Wall.
      </div>

      {form && (
        <div style={{ ...card, padding: 12, marginBottom: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Field l="Jenis Servis *">
            <select value={form.service_type} onChange={e => setF("service_type", e.target.value)} style={inp}>
              {SERVICE_TYPES_LOG.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field l="Tipe AC">
            <select value={form.ac_type} onChange={e => setF("ac_type", e.target.value)} style={inp}>
              <option value="">Semua tipe</option>
              {AC_TYPES.map(t => <option key={t} value={t}>{AC_TYPE_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field l="Kapasitas (PK)"><input type="number" step="any" min="0" value={form.capacity_pk} onChange={e => setF("capacity_pk", e.target.value)} style={inp} placeholder="kosong = semua PK pada tipe ini" /></Field>
          <Field l="Harga / unit (Rp) *"><input type="number" min="0" value={form.unit_price} disabled={form.included_in_service === true} onChange={e => setF("unit_price", e.target.value)} style={inp} placeholder="80000" /></Field>
          <label style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center", color: cs.text, fontSize: 12 }}>
            <input type="checkbox" checked={form.included_in_service === true} onChange={e => setForm(p => ({ ...p, included_in_service: e.target.checked, unit_price: e.target.checked ? 0 : "" }))} />
            Termasuk penawaran — Rp0, tidak ditagih terpisah
          </label>
          <div style={{ gridColumn: "1 / -1" }}>
            <Field l="Catatan"><input value={form.notes} onChange={e => setF("notes", e.target.value)} style={inp} placeholder="opsional" /></Field>
          </div>
          <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={() => setForm(null)} style={btnGhost}>Batal</button>
            <button onClick={save} style={btn}>Simpan</button>
          </div>
        </div>
      )}

      {loading ? <div style={{ color: cs.muted, padding: 20 }}>Memuat…</div> : prices.length === 0 ? (
        <div style={{ color: cs.muted, textAlign: "center", padding: 30 }}>Belum ada harga khusus. Tambahkan agar quotasi/invoice terisi otomatis.</div>
      ) : (
        <div style={{ display: "grid", gap: 6 }}>
          {prices.map(p => (
            <div key={p.id} style={{ ...card, padding: "10px 12px", display: "grid", gridTemplateColumns: "1fr auto auto", alignItems: "center", gap: 10 }}>
              <div>
                <div style={{ color: cs.text, fontWeight: 600, fontSize: 13 }}>{p.service_type}</div>
                <div style={{ color: cs.muted, fontSize: 11 }}>{acLabel(p.ac_type)}{p.capacity_pk ? " · " + p.capacity_pk + "PK" : ""}{p.notes ? " · " + p.notes : ""}</div>
              </div>
              <div style={{ color: cs.accent, fontWeight: 700, fontSize: 13 }}>{p.included_in_service ? "Termasuk penawaran · Rp0" : fmtRp(p.unit_price)}</div>
              <div style={{ display: "flex", gap: 4 }}>
                <button onClick={() => setForm({ id: p.id, service_type: p.service_type, ac_type: p.ac_type || "", capacity_pk: p.capacity_pk ?? "", unit_price: p.unit_price, included_in_service: p.included_in_service === true, notes: p.notes || "" })} style={miniBtn} title="Edit">✏️</button>
                {isOwner && <button onClick={() => del(p)} style={{ ...miniBtn, color: cs.red }}>🗑</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────── CEK LINK TAB (audit per perusahaan, reuse link-audit) ───────────
export function LinkTab({ sel, units, call, showNotif, showConfirm, focusOrderId }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(365);
  const [linkingId, setLinkingId] = useState(null);
  const [retryingId, setRetryingId] = useState(null);
  const [mapOrder, setMapOrder] = useState(null); // { order_id } untuk modal Petakan Unit

  const load = useCallback(() => {
    setLoading(true);
    setData(null);
    call("link-audit", { days })
      .then(setData)
      .catch(e => showNotif("❌ " + e.message))
      .finally(() => setLoading(false));
  }, [call, days, showNotif]);
  // Deps state-kunci saja — `load` memuat `call`/`showNotif` yang identitasnya
  // berubah tiap render App → deps [load] = re-fetch spam (trap loadClients).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [days]);
  useEffect(() => {
    if (!data || !focusOrderId) return;
    const timer = setTimeout(() => document.getElementById(`maintenance-link-${focusOrderId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
    return () => clearTimeout(timer);
  }, [data, focusOrderId]);

  // Tautkan 1 klik: order kandidat (HP cocok) → set maintenance_client_id ke perusahaan ini.
  const doLink = async (r) => {
    const cid = sel.id;
    const ok = await showConfirm?.({ title: "Tautkan order?", message: `Pastikan perusahaan/lokasi benar. Tautkan ${r.order_id} (${r.customer}) ke ${sel.name}? Nomor HP saja tidak membuktikan lokasi.` });
    if (showConfirm && !ok) return;
    setLinkingId(r.order_id);
    try {
      await call("link-order", { order_id: r.order_id, client_id: cid });
      showNotif("✅ Order " + r.order_id + " ditautkan ke " + sel.name);
      load();
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setLinkingId(null); }
  };

  const retryAutolog = async (r) => {
    setRetryingId(r.order_id);
    try {
      const result = await call("autolog-from-order", { order_id: r.order_id });
      if (result.needs_unit_selection || result.needs_manual_review || (!result.created && result.reason !== "sudah ter-log lengkap")) {
        throw new Error(result.message || result.reason || "Hasil belum dapat dipastikan");
      }
      showNotif(result.created ? `✅ ${result.created} riwayat unit tersimpan` : "✅ Riwayat sudah tercatat lengkap");
      load();
    } catch (e) { showNotif(`❌ Riwayat belum terkonfirmasi: ${e.message}. Periksa hasil sebelum mencoba lagi.`); }
    finally { setRetryingId(null); }
  };

  const mine = {
    incomplete_logs: (data?.incomplete_logs || []).filter(r => r.client_id === sel.id),
    missing_logs: (data?.missing_logs || []).filter(r => r.client_id === sel.id),
    needs_unit_mapping: (data?.needs_unit_mapping || []).filter(r => r.client_id === sel.id),
    weak_links: (data?.weak_links || []).filter(r => r.client_id === sel.id),
    unverified: (data?.unverified || []).filter(r => r.client_id === sel.id),
    invoice_unlinked: (data?.invoice_unlinked || []).filter(r => r.client_id === sel.id),
    unlinked_candidates: (data?.unlinked_candidates || []).filter(r => (r.candidate_client_ids || []).includes(sel.id)),
  };
  const total = new Set(Object.values(mine).flat().map(r => r.order_id || r.invoice_id)).size;

  const Sec = ({ title, hint, color, rows, render }) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 13, color: cs.text }}>{title} <span style={{ color: rows.length ? color : cs.green, fontWeight: 800 }}>({rows.length})</span></div>
      {hint && <div style={{ fontSize: 10, color: cs.muted, marginBottom: 6 }}>{hint}</div>}
      <div style={{ display: "grid", gap: 6 }}>
        {rows.length === 0 ? <div style={{ color: cs.muted, fontSize: 11 }}>✅ Bersih.</div> : rows.map(render)}
      </div>
    </div>
  );
  const row = (key, main, sub, badge, bc) => (
    <div key={key} style={{ display: "grid", gridTemplateColumns: "1fr auto", alignItems: "center", gap: 8, padding: "8px 12px", background: cs.surface, borderRadius: 8, fontSize: 11 }}>
      <div><div style={{ color: cs.text, fontWeight: 700 }}>{main}</div><div style={{ color: cs.muted, fontSize: 10, fontFamily: "monospace" }}>{sub}</div></div>
      {badge && <span style={{ color: bc, fontWeight: 800, fontSize: 10, whiteSpace: "nowrap" }}>{badge}</span>}
    </div>
  );
  // Baris dengan tombol "Petakan Unit" (untuk History kosong & Link lemah).
  const mapRow = (r, badge, bc, allowRetry = false) => (
    <div key={r.order_id} id={focusOrderId === r.order_id ? `maintenance-link-${r.order_id}` : undefined}
      style={{ display: "grid", gridTemplateColumns: "1fr auto auto", alignItems: "center", gap: 8, padding: "8px 12px", background: cs.surface, border: focusOrderId === r.order_id ? `1px solid ${cs.accent}` : "1px solid transparent", borderRadius: 8, fontSize: 11 }}>
      <div>
        <div style={{ color: cs.text, fontWeight: 700 }}>{r.customer}</div>
        <div style={{ color: cs.muted, fontSize: 10, fontFamily: "monospace" }}>{r.order_id} · {r.service} · {r.date}</div>
      </div>
      <span style={{ color: bc, fontWeight: 800, fontSize: 10, whiteSpace: "nowrap" }}>{badge}</span>
      {r.has_logs
        ? <span style={{ color: cs.yellow, fontSize: 10 }}>Audit manual log lama</span>
        : <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {allowRetry && !(mine.needs_unit_mapping || []).some(x => x.order_id === r.order_id) && <button onClick={() => retryAutolog(r)} disabled={retryingId !== null} style={{ ...btn, fontSize: 11, padding: "6px 10px" }}>{retryingId === r.order_id ? "⏳ Mencatat…" : "↻ Catat riwayat"}</button>}
          <button onClick={() => setMapOrder({ order_id: r.order_id, customer: r.customer })} style={{ ...btn, fontSize: 11, padding: "6px 10px" }}>🔧 Petakan Unit</button>
        </div>}
    </div>
  );

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: cs.text }}>🔗 Cek Link — {sel.name}</div>
        <select value={days} onChange={e => setDays(Number(e.target.value))} style={{ ...inp, width: "auto" }}>
          <option value={30}>30 hari</option>
          <option value={120}>120 hari</option>
          <option value={365}>1 tahun</option>
          <option value={3650}>Semua</option>
        </select>
        <button onClick={load} disabled={loading} style={btnGhost}>{loading ? "⏳" : "🔄"}</button>
        <span style={{ fontSize: 11, marginLeft: "auto", color: total ? cs.red : cs.green, fontWeight: 700 }}>{data ? `${total} perlu tindakan` : "Audit belum tersedia"}</span>
      </div>
      {!data ? <div style={{ color: cs.muted, padding: 20 }}>{loading ? "⏳ Memindai…" : "—"}</div> : (
        <>
          <Sec title="🔴 Unit laporan perlu ID" hint="Semua unit aktual harus punya ID registry yang unik. Log lama tidak dihapus otomatis; audit manual bila sudah ada riwayat." color={cs.red}
            rows={mine.needs_unit_mapping} render={r => mapRow(r, `${r.units_no_id} kosong · ${r.units_duplicate_id} ganda · ${r.units_unknown_id} tidak dikenal · ${r.units_other_client} beda klien`, cs.red)} />
          <Sec title="🔴 History unit tidak lengkap atau berbeda" hint="Bandingkan laporan dan log; jangan menimpa riwayat otomatis." color={cs.red} rows={mine.incomplete_logs} render={r => mapRow(r, `${r.log_units}/${r.report_units} log`, cs.red)} />
          <Sec title="🔴 History unit kosong" hint="Laporan VERIFIED ber-unit tapi 0 log. Petakan setiap unit ke registry dan konfirmasi identitasnya." color={cs.red}
            rows={mine.missing_logs} render={r => mapRow(r, "0 log", cs.red, true)} />
          <Sec title="🟠 Order belum di-link (HP cocok)" hint="HP order cocok PIC perusahaan tapi belum ditautkan. Klik Tautkan untuk menautkan ke perusahaan ini." color={cs.yellow}
            rows={mine.unlinked_candidates} render={r => (
              <div key={r.order_id} id={focusOrderId === r.order_id ? `maintenance-link-${r.order_id}` : undefined}
                style={{ display: "grid", gridTemplateColumns: "1fr auto", alignItems: "center", gap: 8, padding: "8px 12px", background: cs.surface, border: focusOrderId === r.order_id ? `1px solid ${cs.accent}` : "1px solid transparent", borderRadius: 8, fontSize: 11 }}>
                <div>
                  <div style={{ color: cs.text, fontWeight: 700 }}>{r.customer}</div>
                  <div style={{ color: cs.muted, fontSize: 10, fontFamily: "monospace" }}>{r.order_id} · {r.service} · {r.date}</div>
                </div>
                <button onClick={() => doLink(r)} disabled={linkingId === r.order_id}
                  style={{ ...btn, fontSize: 11, padding: "6px 10px", opacity: linkingId === r.order_id ? 0.6 : 1, cursor: linkingId === r.order_id ? "wait" : "pointer" }}>
                  {linkingId === r.order_id ? "⏳ Menautkan…" : "Tautkan →"}
                </button>
              </div>
            )} />
          <Sec title="🟡 Laporan belum diverifikasi" hint="Autolog jalan saat laporan diverifikasi." color={cs.yellow}
            rows={mine.unverified} render={r => row(r.order_id, r.customer, `${r.order_id} · ${r.service} · ${r.date}`, "SUBMITTED", cs.yellow)} />
          <Sec title="🟠 Invoice belum ter-link" hint="Invoice order maintenance tanpa maintenance_client_id." color={cs.yellow}
            rows={mine.invoice_unlinked} render={r => row(r.invoice_id, r.customer, `${r.invoice_id} · ${r.order_id} · ${r.status}`, fmtRp(r.total), cs.yellow)} />
          <Sec title="🔵 Link lemah (via posisi)" hint="Ada log lama tanpa ID unit. Audit manual dulu; sistem tidak akan menghapus riwayat yang sudah ada." color={cs.accent}
            rows={mine.weak_links} render={r => mapRow({ ...r, has_logs: true }, `${r.units_no_id}/${r.units_total} tanpa ID`, cs.accent)} />
          <div style={{ fontSize: 10, color: cs.muted }}>Window {data.window_days} hari · membaca data; tombol Tautkan/Petakan menulis perbaikan. Sisanya dari Planning Order / Laporan Tim.</div>
        </>
      )}
      {mapOrder && <MapUnitsModal order={mapOrder} registryUnits={units || []} call={call} showNotif={showNotif} onClose={() => setMapOrder(null)} onDone={load} />}
    </div>
  );
}

// Skor kemiripan unit laporan ↔ registry, hanya untuk saran (tanpa auto-select).
function unitMatchScore(rep, reg) {
  let s = 0;
  const rl = (rep.label || "").toLowerCase();
  const code = (reg.unit_code || "").toLowerCase();
  const loc = (reg.location || "").toLowerCase();
  if (code && rl.includes(code)) s += 100;                 // unit_code persis di label → pasti
  if (loc && loc.length > 2 && rl.includes(loc)) s += 55;  // lokasi cocok
  const rpk = String(rep.pk || "").toLowerCase().replace("pk", "").trim();
  const gpk = reg.capacity_pk != null ? String(reg.capacity_pk) : "";
  if (rpk && gpk && rpk === gpk) s += 20;
  if (rep.merk && reg.brand && rep.merk.toLowerCase() === reg.brand.toLowerCase()) s += 15;
  const tl = (rep.tipe || "").toLowerCase();
  const acm = { cassette: "cassette", split: "split", standing: "floor standing", ducted: "split duct", floor: "split duct", vrv_indoor: "vrv indoor", vrv_outdoor: "vrv outdoor" };
  const want = acm[reg.ac_type];
  if (want && tl.includes(want)) s += 10;
  return s;
}
const regUnitLabel = (u) => u.unit_code + (u.location ? " — " + u.location : "");

// Modal "Petakan Unit": saran identitas tidak pernah dipilih otomatis.
function MapUnitsModal({ order, registryUnits, call, showNotif, onClose, onDone }) {
  const [reportUnits, setReportUnits] = useState(null);
  const [pick, setPick] = useState({});   // idx → maint_unit_id
  const [suggestion, setSuggestion] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    call("report-units", { order_id: order.order_id })
      .then(j => {
        if (!alive) return;
        const units = j.units || [];
        setReportUnits(units);
        const validIds = new Set(registryUnits.map(reg => reg.id));
        const existing = {};
        const suggestions = {};
        units.forEach(rep => {
          if (validIds.has(rep.maint_unit_id)) existing[rep.idx] = rep.maint_unit_id;
          const ranked = registryUnits.map(reg => ({ reg, score: unitMatchScore(rep, reg) }))
            .sort((a, b) => b.score - a.score);
          if (ranked[0]?.score > 0) suggestions[rep.idx] = regUnitLabel(ranked[0].reg);
        });
        setPick(existing); setSuggestion(suggestions);
      })
      .catch(e => showNotif("❌ " + e.message));
    return () => { alive = false; };
  }, [order.order_id, call, registryUnits, showNotif]);

  const dupIds = (() => {
    const seen = {}, dup = new Set();
    Object.values(pick).forEach(v => { if (!v) return; if (seen[v]) dup.add(v); seen[v] = true; });
    return dup;
  })();

  const save = async () => {
    const mapping = Object.entries(pick).filter(([, uid]) => uid).map(([idx, uid]) => ({ idx: Number(idx), maint_unit_id: uid }));
    if (mapping.length !== reportUnits?.length) { showNotif("❌ Semua unit laporan harus dipetakan ke ID unit yang berbeda"); return; }
    if (dupIds.size) { showNotif("❌ Ada unit registry dipilih lebih dari sekali — perbaiki dulu"); return; }
    setSaving(true);
    try {
      await call("remap-report-units", { order_id: order.order_id, mapping });
      const result = await call("autolog-from-order", { order_id: order.order_id });
      if (result.needs_unit_selection || result.needs_manual_review || (!result.created && !result.skipped)) {
        throw new Error(`ID tersimpan, tetapi riwayat belum dibuat (${result.reason || "perlu pemeriksaan"}). Cek ulang dari tab ini.`);
      }
      showNotif(`✅ ${mapping.length} unit dipetakan & history dibuat`);
      onDone?.(); onClose();
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setSaving(false); }
  };

  return (
    <Overlay onClose={onClose}>
      <div style={{ fontWeight: 700, color: cs.text, fontSize: 16, marginBottom: 4 }}>🔧 Petakan Unit — {order.order_id}</div>
      <div style={{ color: cs.muted, fontSize: 11, marginBottom: 12 }}>
        Cocokkan setiap unit laporan ke unit terdaftar. Saran berdasarkan lokasi/merk/tipe/PK tidak dipilih otomatis; admin harus memilih dan memeriksa semuanya.
      </div>
      {reportUnits === null ? <div style={{ color: cs.muted, padding: 20 }}>Memuat unit laporan…</div> :
       reportUnits.length === 0 ? <div style={{ color: cs.muted, padding: 20 }}>Laporan tidak punya unit.</div> : (
        <div style={{ display: "grid", gap: 8, maxHeight: 420, overflowY: "auto" }}>
          {reportUnits.map(u => {
            const isDup = pick[u.idx] && dupIds.has(pick[u.idx]);
            return (
              <div key={u.idx} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, alignItems: "center", padding: "8px 10px", borderRadius: 8,
                background: isDup ? cs.red + "12" : cs.surface, border: "1px solid " + (isDup ? cs.red + "55" : cs.border) }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: cs.text, fontSize: 12, fontWeight: 600 }}>#{u.idx + 1} {u.label || "(tanpa label)"}</div>
                  <div style={{ color: cs.muted, fontSize: 11 }}>{[u.merk, u.pk, u.tipe].filter(Boolean).join(" · ") || "—"}</div>
                </div>
                <div>
                  <select value={pick[u.idx] || ""} onChange={e => setPick(p => ({ ...p, [u.idx]: e.target.value }))}
                    style={{ ...inp, borderColor: isDup ? cs.red : cs.border }}>
                    <option value="">— belum dipetakan —</option>
                    {registryUnits.map(r => <option key={r.id} value={r.id}>{regUnitLabel(r)}</option>)}
                  </select>
                  {suggestion[u.idx] && !pick[u.idx] && <div style={{ color: cs.yellow, fontSize: 10, marginTop: 2 }}>Saran (belum dipilih): {suggestion[u.idx]}</div>}
                  {isDup && <div style={{ color: cs.red, fontSize: 10, marginTop: 2 }}>⚠ unit ini dipilih ganda</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
        <button onClick={onClose} style={btnGhost}>Batal</button>
        <button onClick={save} disabled={saving || !reportUnits?.length} style={{ ...btn, opacity: saving ? 0.6 : 1 }}>
          {saving ? "⏳ Menyimpan…" : "Simpan & Buat Log"}
        </button>
      </div>
    </Overlay>
  );
}

// ─────────── CONTRACT TAB ───────────
const BILLING_CYCLE_LABELS = { monthly: "Bulanan", quarterly: "Kuartalan", biannual: "6 Bulanan", annual: "Tahunan", per_visit: "Per Kunjungan" };

function ContractTab({ sel, call, showNotif, showConfirm, isOwner, currentUser }) {
  const [contracts, setContracts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null);
  const [genModal, setGenModal] = useState(null);
  const [busy, setBusy] = useState(false);

  // ── T2: realisasi kontrak — invoice klien utk dibandingkan dgn nilai kontrak ──
  const [cInvs, setCInvs] = useState([]);
  useEffect(() => {
    let alive = true;
    if (!sel?.id) return;
    call("list-invoices", { client_id: sel.id })
      .then(j => { if (alive) setCInvs(j.invoices || []); })
      .catch(() => {}); // panel realisasi opsional — kontrak tetap tampil tanpa angka invoice
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id]);

  // Realisasi per kontrak: invoice dlm rentang start..end (by created_at)
  const realisasi = useCallback((c) => {
    if (!c?.start_date) return null;
    const end = c.end_date || "9999-12-31";
    const inRange = cInvs.filter(i => {
      // created_at = timestamptz UTC → geser +7 jam dulu (WIB) sebelum ambil tanggal;
      // tanpa ini invoice yang dibuat pagi WIB di hari pertama kontrak jatuh ke
      // tanggal UTC sehari sebelumnya dan keluar dari realisasi (boundary bug).
      const t = new Date(i.created_at || 0).getTime();
      const d = t ? new Date(t + 7 * 3600_000).toISOString().slice(0, 10) : "";
      return d >= c.start_date && d <= end && String(i.status || "").toUpperCase() !== "CANCELLED";
    });
    const tertagih = inRange.reduce((s, i) => s + Number(i.total || 0), 0);
    const terbayar = inRange.reduce((s, i) => {
      const st = String(i.status || "").toUpperCase();
      if (st === "PAID") return s + Number(i.total || 0);
      if (st === "PARTIAL_PAID") return s + Number(i.paid_amount || 0);
      return s;
    }, 0);
    return { n: inRange.length, tertagih, terbayar };
  }, [cInvs]);

  const load = useCallback(async () => {
    setLoading(true);
    try { const j = await call("list-contracts", { client_id: sel.id }); setContracts(j.contracts || []); }
    catch (e) { showNotif("❌ " + e.message); }
    finally { setLoading(false); }
  }, [call, sel.id, showNotif]);

  // Deps state-kunci saja — `load` memuat `call`/`showNotif` yang identitasnya
  // berubah tiap render App → deps [load] = re-fetch spam (trap loadClients).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [sel?.id]);

  const saveContract = async (form) => {
    setBusy(true);
    try {
      if (form.id) {
        const j = await call("update-contract", { ...form });
        setContracts(p => p.map(c => c.id === j.contract.id ? j.contract : c));
        showNotif("✅ Kontrak diperbarui");
      } else {
        const j = await call("create-contract", { ...form, client_id: sel.id, created_by: currentUser?.name || "admin" });
        setContracts(p => [j.contract, ...p]);
        showNotif("✅ Kontrak dibuat");
      }
      setModal(null);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setBusy(false); }
  };

  const deleteContract = async (c) => {
    const ok = await showConfirm({ title: "Hapus kontrak?", message: `Hapus kontrak ${c.contract_number}? Tindakan tidak bisa diurungkan.` });
    if (!ok) return;
    try { await call("delete-contract", { id: c.id }); setContracts(p => p.filter(x => x.id !== c.id)); showNotif("✅ Kontrak dihapus"); }
    catch (e) { showNotif("❌ " + e.message); }
  };

  const generateInvoice = async (form) => {
    setBusy(true);
    try {
      const j = await call("generate-contract-invoice", { ...form, client_id: sel.id });
      const markedMsg = j.logs_marked > 0 ? ` — ${j.logs_marked} log servis periode ini ditandai sudah tertagih (anti dobel-tagih di Invoice B2B)` : "";
      showNotif("✅ Invoice " + (j.invoice?.id || "") + " berhasil dibuat" + markedMsg);
      setGenModal(null);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setBusy(false); }
  };

  if (loading) return <div style={{ color: cs.muted, padding: 24, textAlign: "center" }}>Memuat…</div>;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 14 }}>
        {isOwner && <button onClick={() => setModal({})} style={btn}>+ Tambah Kontrak</button>}
      </div>

      {contracts.length === 0 ? (
        <div style={{ textAlign: "center", padding: 40, color: cs.muted }}>
          <div style={{ fontSize: 36 }}>📝</div>
          <div>Belum ada kontrak. Klik "+ Tambah Kontrak" untuk membuat.</div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {contracts.map(c => {
            const days = daysUntil(c.end_date);
            const expired = days !== null && days < 0;
            const warn = days !== null && days <= 30 && days >= 0;
            const statusColor = c.status === "active" ? cs.green : c.status === "expired" ? cs.red : cs.muted;
            return (
              <div key={c.id} style={{ ...card, borderLeft: `3px solid ${statusColor}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                      <span style={{ fontWeight: 700, color: cs.text, fontSize: 14 }}>{c.contract_number}</span>
                      <span style={{ background: statusColor + "22", color: statusColor, padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 700 }}>
                        {c.status === "active" ? "● Aktif" : c.status === "expired" ? "Expired" : c.status}
                      </span>
                      {warn && <span style={{ background: (cs.yellow || "#eab308") + "22", color: cs.yellow || "#eab308", padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 700 }}>⚠️ {days}h lagi</span>}
                      {expired && <span style={{ background: cs.red + "22", color: cs.red, padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 700 }}>🔴 EXPIRED</span>}
                    </div>
                    {c.title && <div style={{ color: cs.muted, fontSize: 13, marginBottom: 6 }}>{c.title}</div>}
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(180px,1fr))", gap: "4px 16px", fontSize: 12 }}>
                      <div><span style={{ color: cs.muted }}>Periode: </span><b style={{ color: cs.text }}>{fmtDate(c.start_date)} – {fmtDate(c.end_date)}</b></div>
                      <div><span style={{ color: cs.muted }}>Nilai: </span><b style={{ color: cs.accent }}>{fmtRp(c.value)}</b></div>
                      <div><span style={{ color: cs.muted }}>Siklus: </span><b style={{ color: cs.text }}>{BILLING_CYCLE_LABELS[c.billing_cycle] || c.billing_cycle} · {fmtRp(c.billing_amount)}</b></div>
                      {/* ── T2: kontrak vs realisasi (tertagih & terbayar dlm periode kontrak) ── */}
                      {(() => {
                        const r = realisasi(c);
                        if (!r) return null;
                        const nilai = Number(c.value || 0);
                        const pct = nilai > 0 ? Math.round((r.tertagih / nilai) * 100) : null;
                        const under = nilai > 0 && pct < 100;
                        return (
                          <div style={{ marginTop: 6, padding: "6px 10px", background: cs.surface, border: "1px solid " + cs.border, borderRadius: 7 }}>
                            <div style={{ fontSize: 11, color: cs.muted }}>
                              Realisasi: <b style={{ color: cs.text }}>{fmtRp(r.tertagih)}</b> tertagih ({r.n} inv)
                              · <b style={{ color: cs.green }}>{fmtRp(r.terbayar)}</b> terbayar
                              {pct != null && <span style={{ color: under ? (cs.yellow || "#eab308") : cs.green, fontWeight: 700 }}> · {pct}% dari nilai kontrak{under ? " — cek billing tertinggal" : ""}</span>}
                            </div>
                            {nilai > 0 && (
                              <div style={{ marginTop: 4, height: 5, background: cs.border, borderRadius: 99, overflow: "hidden" }}>
                                <div style={{ width: Math.min(100, pct) + "%", height: "100%", background: under ? (cs.yellow || "#eab308") : cs.green }} />
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      <div><span style={{ color: cs.muted }}>Kunjungan: </span><b style={{ color: cs.text }}>{c.visits_per_year}x/tahun</b></div>
                      <div><span style={{ color: cs.muted }}>Layanan: </span><b style={{ color: cs.text }}>{(c.services_included || []).join(", ")}</b></div>
                    </div>
                    {c.notes && <div style={{ marginTop: 6, fontSize: 12, color: cs.muted, fontStyle: "italic" }}>{c.notes}</div>}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 }}>
                    <button onClick={() => setGenModal({ contract_id: c.id, amount: c.billing_amount, billing_cycle: c.billing_cycle })} style={{ ...miniBtn, color: cs.accent }} title="Generate Invoice">💰 Invoice</button>
                    {isOwner && <button onClick={() => setModal(c)} style={miniBtn} title="Edit">✏️</button>}
                    {isOwner && <button onClick={() => deleteContract(c)} style={{ ...miniBtn, color: cs.red }} title="Hapus">🗑</button>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal !== null && (
        <ContractModal contract={modal} onClose={() => setModal(null)} onSave={saveContract} busy={busy} clientId={sel.id} />
      )}
      {genModal !== null && (
        <GenInvoiceModal data={genModal} onClose={() => setGenModal(null)} onGenerate={generateInvoice} busy={busy} clientName={sel.name} />
      )}
    </div>
  );
}

function ContractModal({ contract, onClose, onSave, busy, clientId }) {
  const isNew = !contract.id;
  const [form, setForm] = useState({
    contract_number: contract.contract_number || "",
    title: contract.title || "",
    start_date: contract.start_date || new Date().toISOString().slice(0, 10),
    end_date: contract.end_date || new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
    value: contract.value || "",
    billing_cycle: contract.billing_cycle || "quarterly",
    billing_amount: contract.billing_amount || "",
    visits_per_year: contract.visits_per_year || 4,
    services_included: (contract.services_included || ["cuci_rutin"]).join(", "),
    notes: contract.notes || "",
    status: contract.status || "active",
    auto_invoice: contract.auto_invoice || false,
    ...(contract.id ? { id: contract.id } : {}),
  });
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));

  return (
    <Overlay onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <b style={{ color: cs.text }}>{isNew ? "Tambah Kontrak" : "Edit Kontrak"}</b>
        <button onClick={onClose} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field l="No. Kontrak"><input value={form.contract_number} onChange={e => set("contract_number", e.target.value)} style={inp} placeholder="KTR-2026-01" /></Field>
          <Field l="Status">
            <select value={form.status} onChange={e => set("status", e.target.value)} style={inp}>
              {["draft","active","expired","cancelled","renewed"].map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
        </div>
        <Field l="Judul Kontrak"><input value={form.title} onChange={e => set("title", e.target.value)} style={inp} placeholder="Kontrak Maintenance AC 2026" /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field l="Tanggal Mulai"><input type="date" value={form.start_date} onChange={e => set("start_date", e.target.value)} style={inp} /></Field>
          <Field l="Tanggal Selesai"><input type="date" value={form.end_date} onChange={e => set("end_date", e.target.value)} style={inp} /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          <Field l="Nilai Kontrak (Rp)"><input type="number" value={form.value} onChange={e => set("value", e.target.value)} style={inp} placeholder="32520000" /></Field>
          <Field l="Siklus Billing">
            <select value={form.billing_cycle} onChange={e => set("billing_cycle", e.target.value)} style={inp}>
              {Object.entries(BILLING_CYCLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field l="Nominal per Siklus (Rp)"><input type="number" value={form.billing_amount} onChange={e => set("billing_amount", e.target.value)} style={inp} placeholder="8130000" /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field l="Kunjungan per Tahun"><input type="number" min={1} max={52} value={form.visits_per_year} onChange={e => set("visits_per_year", e.target.value)} style={inp} /></Field>
          <Field l="Layanan Tercakup (pisah koma)"><input value={form.services_included} onChange={e => set("services_included", e.target.value)} style={inp} placeholder="cuci_rutin, inspeksi" /></Field>
        </div>
        <Field l="Catatan"><textarea value={form.notes} onChange={e => set("notes", e.target.value)} style={{ ...inp, minHeight: 60 }} /></Field>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Batal</button>
        <button disabled={busy} onClick={() => onSave({ ...form, value: Number(form.value) || null, billing_amount: Number(form.billing_amount) || null, visits_per_year: Number(form.visits_per_year), services_included: form.services_included.split(",").map(s => s.trim()).filter(Boolean) })}
          style={{ ...btn, flex: 2, opacity: busy ? .5 : 1 }}>
          {busy ? "Menyimpan…" : isNew ? "Buat Kontrak" : "Simpan Perubahan"}
        </button>
      </div>
    </Overlay>
  );
}

function GenInvoiceModal({ data, onClose, onGenerate, busy, clientName }) {
  const today = new Date();
  const monthNames = ["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Agu","Sep","Okt","Nov","Des"];
  const defaultLabel = `Maintenance ${monthNames[today.getMonth()]} ${today.getFullYear()}`;
  const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10);
  const lastOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().slice(0, 10);
  const [form, setForm] = useState({
    contract_id: data.contract_id || null,
    amount: data.amount || "",
    period_label: defaultLabel,
    period_start: firstOfMonth,
    period_end: lastOfMonth,
    unit_count: "",
    notes: "",
  });
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));
  return (
    <Overlay onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <b style={{ color: cs.text }}>💰 Generate Invoice dari Kontrak</b>
        <button onClick={onClose} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
      </div>
      <div style={{ color: cs.muted, fontSize: 12, marginBottom: 12 }}>Klien: <b style={{ color: cs.text }}>{clientName}</b></div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Field l="Label Periode"><input value={form.period_label} onChange={e => set("period_label", e.target.value)} style={inp} /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field l="Periode Mulai"><input type="date" value={form.period_start} onChange={e => set("period_start", e.target.value)} style={inp} /></Field>
          <Field l="Periode Selesai"><input type="date" value={form.period_end} onChange={e => set("period_end", e.target.value)} style={inp} /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field l="Jumlah Unit Aktual"><input type="number" value={form.unit_count} onChange={e => set("unit_count", e.target.value)} style={inp} placeholder="28" /></Field>
          <Field l="Nominal Invoice (Rp)"><input type="number" value={form.amount} onChange={e => set("amount", e.target.value)} style={inp} /></Field>
        </div>
        <Field l="Catatan tambahan"><textarea value={form.notes} onChange={e => set("notes", e.target.value)} style={{ ...inp, minHeight: 50 }} placeholder="Opsional — muncul di invoice" /></Field>
        <div style={{ background: cs.surface, borderRadius: 8, padding: 10, fontSize: 12, color: cs.muted }}>
          Log servis kategori tercakup kontrak dalam periode ini akan ditandai "sudah ditagih" otomatis — supaya tidak ke-tagih dobel lewat tab Invoice B2B. Invoice dibuat dengan status <b style={{ color: cs.text }}>Menunggu Approval</b>.
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
        <button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Batal</button>
        <button disabled={busy || !form.amount} onClick={() => onGenerate(form)} style={{ ...btn, flex: 2, opacity: (busy || !form.amount) ? .5 : 1 }}>
          {busy ? "Membuat…" : "🧾 Buat Invoice"}
        </button>
      </div>
    </Overlay>
  );
}

// ─────────── WORK ORDER TAB ───────────
const WO_TYPE_LABELS = { preventive: "Preventif", corrective: "Korektif", emergency: "Darurat", inspection: "Inspeksi" };
const WO_STATUS_COLOR = { draft: cs.muted, approved: cs.accent, in_progress: cs.yellow || "#eab308", done: cs.green, cancelled: cs.red };

function WorkOrderTab({ sel, units, call, showNotif, showConfirm, isOwner, currentUser, teknisiData }) {
  const [wos, setWos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { const j = await call("list-work-orders", { client_id: sel.id }); setWos(j.work_orders || []); }
    catch (e) { showNotif("❌ " + e.message); }
    finally { setLoading(false); }
  }, [call, sel.id, showNotif]);

  // Deps state-kunci saja — `load` memuat `call`/`showNotif` yang identitasnya
  // berubah tiap render App → deps [load] = re-fetch spam (trap loadClients).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [sel?.id]);

  const saveWO = async (form) => {
    setBusy(true);
    try {
      if (form.id) {
        const j = await call("update-work-order", { ...form });
        setWos(p => p.map(w => w.id === j.work_order.id ? j.work_order : w));
        showNotif("✅ Work Order diperbarui");
      } else {
        const j = await call("create-work-order", { ...form, client_id: sel.id, created_by: currentUser?.name || "admin" });
        setWos(p => [j.work_order, ...p]);
        showNotif("✅ Work Order " + j.work_order.wo_number + " dibuat");
      }
      setModal(null);
    } catch (e) { showNotif("❌ " + e.message); }
    finally { setBusy(false); }
  };

  const updateStatus = async (wo, status) => {
    try {
      const j = await call("update-work-order", { id: wo.id, status, ...(status === "approved" ? { approved_by: currentUser?.name || "Owner" } : {}) });
      setWos(p => p.map(w => w.id === j.work_order.id ? j.work_order : w));
      showNotif("✅ Status diperbarui");
    } catch (e) { showNotif("❌ " + e.message); }
  };

  if (loading) return <div style={{ color: cs.muted, padding: 24, textAlign: "center" }}>Memuat…</div>;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 14 }}>
        <button onClick={() => setModal({})} style={btn}>+ Buat Work Order</button>
      </div>

      {wos.length === 0 ? (
        <div style={{ textAlign: "center", padding: 40, color: cs.muted }}>
          <div style={{ fontSize: 36 }}>🔨</div>
          <div>Belum ada Work Order. Buat WO baru untuk merencanakan kunjungan servis.</div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {wos.map(wo => {
            const sc = WO_STATUS_COLOR[wo.status] || cs.muted;
            const unitCodes = (wo.unit_ids || []).map(uid => units.find(u => u.id === uid)?.unit_code || uid.slice(0, 6)).join(", ");
            return (
              <div key={wo.id} style={{ ...card, borderLeft: `3px solid ${sc}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                      <span style={{ fontWeight: 700, color: cs.accent, fontSize: 13 }}>{wo.wo_number}</span>
                      <span style={{ background: sc + "22", color: sc, padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 700 }}>
                        {wo.status === "draft" ? "Draft" : wo.status === "approved" ? "Disetujui" : wo.status === "in_progress" ? "Berjalan" : wo.status === "done" ? "Selesai" : "Dibatalkan"}
                      </span>
                      <span style={{ background: cs.surface, padding: "2px 8px", borderRadius: 99, fontSize: 11, color: cs.muted }}>
                        {WO_TYPE_LABELS[wo.wo_type] || wo.wo_type}
                      </span>
                    </div>
                    <div style={{ fontWeight: 600, color: cs.text, fontSize: 14, marginBottom: 4 }}>{wo.title}</div>
                    {wo.description && <div style={{ color: cs.muted, fontSize: 12, marginBottom: 4 }}>{wo.description}</div>}
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(160px,1fr))", gap: "3px 12px", fontSize: 12 }}>
                      {wo.scheduled_date && <div><span style={{ color: cs.muted }}>Jadwal: </span><b style={{ color: cs.text }}>{fmtDate(wo.scheduled_date)}</b></div>}
                      {wo.assigned_to && <div><span style={{ color: cs.muted }}>Teknisi: </span><b style={{ color: cs.text }}>{wo.assigned_to}</b></div>}
                      {wo.estimated_cost && <div><span style={{ color: cs.muted }}>Estimasi: </span><b style={{ color: cs.text }}>{fmtRp(wo.estimated_cost)}</b></div>}
                      {unitCodes && <div><span style={{ color: cs.muted }}>Unit: </span><span style={{ color: cs.text, fontSize: 11 }}>{unitCodes || "—"}</span></div>}
                    </div>
                    {wo.approved_by && <div style={{ fontSize: 11, color: cs.muted, marginTop: 4 }}>Disetujui oleh: {wo.approved_by} · {fmtDate(wo.approved_at)}</div>}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 }}>
                    {wo.status === "draft" && isOwner && <button onClick={() => updateStatus(wo, "approved")} style={{ ...miniBtn, color: cs.green, fontSize: 11 }}>✅ Approve</button>}
                    {wo.status === "approved" && <button onClick={() => updateStatus(wo, "in_progress")} style={{ ...miniBtn, color: cs.accent, fontSize: 11 }}>▶️ Mulai</button>}
                    {wo.status === "in_progress" && <button onClick={() => updateStatus(wo, "done")} style={{ ...miniBtn, color: cs.green, fontSize: 11 }}>✔️ Selesai</button>}
                    <button onClick={() => setModal(wo)} style={{ ...miniBtn, fontSize: 11 }}>✏️ Edit</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal !== null && (
        <WorkOrderModal wo={modal} units={units} onClose={() => setModal(null)} onSave={saveWO} busy={busy} teknisiData={teknisiData} />
      )}
    </div>
  );
}

function WorkOrderModal({ wo, units, onClose, onSave, busy, teknisiData }) {
  const teknisiOpts = (teknisiData || []).filter(t => t.role === "Teknisi" || t.role === "Helper");
  const isNew = !wo.id;
  const [form, setForm] = useState({
    title: wo.title || "",
    description: wo.description || "",
    wo_type: wo.wo_type || "preventive",
    scheduled_date: wo.scheduled_date || "",
    assigned_to: wo.assigned_to || "",
    estimated_cost: wo.estimated_cost || "",
    unit_ids: wo.unit_ids || [],
    notes: wo.notes || "",
    status: wo.status || "draft",
    ...(wo.id ? { id: wo.id } : {}),
  });
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));
  const toggleUnit = (uid) => setForm(p => ({ ...p, unit_ids: p.unit_ids.includes(uid) ? p.unit_ids.filter(x => x !== uid) : [...p.unit_ids, uid] }));

  const activeUnits = units.filter(u => u.status !== "retired");

  return (
    <Overlay onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <b style={{ color: cs.text }}>{isNew ? "Buat Work Order" : "Edit Work Order"}</b>
        <button onClick={onClose} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Field l="Judul WO"><input value={form.title} onChange={e => set("title", e.target.value)} style={inp} placeholder="Cuci Rutin Q3 2026" /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field l="Tipe WO">
            <select value={form.wo_type} onChange={e => set("wo_type", e.target.value)} style={inp}>
              {Object.entries(WO_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field l="Tanggal Jadwal"><input type="date" value={form.scheduled_date} onChange={e => set("scheduled_date", e.target.value)} style={inp} /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field l="Teknisi Assigned">
            <select value={form.assigned_to} onChange={e => set("assigned_to", e.target.value)} style={inp}>
              <option value="">— pilih —</option>
              {teknisiOpts.map(t => <option key={t.id} value={t.name}>{t.name}{t.role === "Helper" ? " [H]" : ""}</option>)}
            </select>
          </Field>
          <Field l="Estimasi Biaya (Rp)"><input type="number" value={form.estimated_cost} onChange={e => set("estimated_cost", e.target.value)} style={inp} /></Field>
        </div>
        <Field l="Deskripsi"><textarea value={form.description} onChange={e => set("description", e.target.value)} style={{ ...inp, minHeight: 50 }} /></Field>
        <div>
          <div style={{ fontSize: 12, color: cs.muted, marginBottom: 6 }}>Unit yang dikerjakan ({form.unit_ids.length} dipilih)</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, maxHeight: 120, overflowY: "auto" }}>
            {activeUnits.map(u => {
              const sel = form.unit_ids.includes(u.id);
              return (
                <button key={u.id} onClick={() => toggleUnit(u.id)}
                  style={{ padding: "3px 8px", borderRadius: 6, fontSize: 11, cursor: "pointer", fontWeight: sel ? 700 : 400, background: sel ? cs.accent + "33" : cs.surface, color: sel ? cs.accent : cs.muted, border: `1px solid ${sel ? cs.accent : cs.border}` }}>
                  {u.unit_code}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
        <button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Batal</button>
        <button disabled={busy || !form.title} onClick={() => onSave({ ...form, estimated_cost: Number(form.estimated_cost) || null })}
          style={{ ...btn, flex: 2, opacity: (busy || !form.title) ? .5 : 1 }}>
          {busy ? "Menyimpan…" : isNew ? "Buat WO" : "Simpan"}
        </button>
      </div>
    </Overlay>
  );
}

// ─────────── shared bits ───────────
function Field({ l, children }) { return <label style={{ display: "block", marginTop: 8 }}><div style={{ fontSize: 12, color: cs.muted, marginBottom: 4 }}>{l}</div>{children}</label>; }
function Overlay({ children, onClose }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ ...card, width: "100%", maxWidth: 560, maxHeight: "90vh", overflow: "auto" }}>{children}</div>
    </div>
  );
}

const inp = { background: cs.surface, border: "1px solid " + cs.border, color: cs.text, borderRadius: 8, padding: "8px 10px", fontSize: 13, width: "100%", boxSizing: "border-box" };
const card = { background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 16 };
const btn = { background: cs.accent, color: "#04121f", border: 0, borderRadius: 9, padding: "8px 14px", fontWeight: 700, cursor: "pointer", fontSize: 13, whiteSpace: "nowrap" };
const btnGhost = { ...btn, background: "transparent", color: cs.text, border: "1px solid " + cs.border };
const miniBtn = { background: "transparent", border: "1px solid " + cs.border, color: cs.text, borderRadius: 7, padding: "3px 7px", cursor: "pointer", fontSize: 12 };
const tabBtn = { background: cs.card, border: "1px solid " + cs.border, color: cs.muted, padding: "8px 14px", borderRadius: 9, cursor: "pointer", fontWeight: 600, fontSize: 13 };
const tabActive = { ...tabBtn, color: cs.accent, borderColor: cs.accent };
const th = { textAlign: "left", padding: "9px 10px", borderBottom: "1px solid " + cs.border, color: cs.muted, fontSize: 11, textTransform: "uppercase", whiteSpace: "nowrap" };
const td = { padding: "9px 10px", borderBottom: "1px solid " + cs.border, color: cs.text };
