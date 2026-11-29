import React, { memo } from "react";
import { cs } from "../theme/cs.js";
import { statusColor } from "../constants/status.js";
import { normalizePhone, smartSearchNormalize, formatPhone } from "../lib/phone.js";
import { useAppContext } from "../context/AppContext.js";
import { fetchServiceReportByJobId } from "../data/reads.js";
import { normalizeCustomerServiceReport } from "../lib/customerServiceReport.js";
import { internalContactsFromProfiles, isInternalContactMarker } from "../lib/internalContacts.js";

// Warna avatar deterministik berdasarkan nama
const AVATAR_COLORS = [
  ["#6366f1","#818cf8"], ["#0ea5e9","#38bdf8"], ["#10b981","#34d399"],
  ["#f59e0b","#fbbf24"], ["#ef4444","#f87171"], ["#8b5cf6","#a78bfa"],
  ["#ec4899","#f472b6"], ["#14b8a6","#2dd4bf"],
];
function avatarColor(name) {
  let h = 0;
  for (let i = 0; i < (name||"").length; i++) h = (h * 31 + (name||"").charCodeAt(i)) & 0xffff;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

const MEMBER_TIER_INFO = {
  silver: { label: "Silver", badge: "🥈", color: "#475569", bg: "#f1f5f9", border: "#94a3b8", benefit: null },
  gold:   { label: "Gold",   badge: "🥇", color: "#b45309", bg: "#fffbeb", border: "#fbbf24", benefit: "Diskon Jasa 5%" },
  platinum: { label: "Platinum", badge: "💎", color: "#6d28d9", bg: "#f5f3ff", border: "#a78bfa", benefit: "Diskon Jasa 5% + Material 5%" },
};

function CustomersView({ selectedCustomer, setSelectedCustomer, ordersData, laporanReports, invoicesData, customersData, setCustomersData, userAccounts = [], searchCustomer, setSearchCustomer, customerPage, setCustomerPage, customerTab, setCustomerTab, setNewCustomerForm, setModalAddCustomer, setNewOrderForm, setModalOrder, setSelectedInvoice, setModalPDF, buildCustomerHistory, openWA, deleteCustomer, updateCustomer, fotoSrc, safeArr, CUST_PAGE_SIZE, downloadServiceReportPDF, searchCustExt = [], searchCustLoading = false }) {
  // Fase 1: primitif global dari AppContext (view selalu di dalam Provider <App>).
  const { currentUser, isMobile, showConfirm, showNotif, addAgentLog, fmt, supabase, maintClients } = useAppContext();
// Set customer_id yang berstatus klien kontrak → badge "Maintenance" turunan
// (bukan kolom tersimpan; ikut ada/tidaknya kontrak). Map ke nama klien utk tooltip.
const maintByCustomer = React.useMemo(() => {
  const m = {};
  (maintClients || []).forEach(mc => { if (mc.customer_id) m[String(mc.customer_id)] = mc.name; });
  return m;
}, [maintClients]);
const [tierFilter, setTierFilter] = React.useState("all");
const [contactSection, setContactSection] = React.useState("customer");
const [internalSearch, setInternalSearch] = React.useState("");
const internalContacts = React.useMemo(() => internalContactsFromProfiles(userAccounts), [userAccounts]);
const maintenanceCustomerIds = React.useMemo(() => new Set(Object.keys(maintByCustomer)), [maintByCustomer]);
const customerOnly = React.useMemo(() => customersData.filter(c => !isInternalContactMarker(c, internalContacts, maintenanceCustomerIds)), [customersData, internalContacts, maintenanceCustomerIds]);
const markerNameByProfileId = React.useMemo(() => new Map(internalContacts.map(contact => [
  contact.id,
  customersData.find(c => isInternalContactMarker(c, [contact], maintenanceCustomerIds))?.name,
])), [customersData, internalContacts, maintenanceCustomerIds]);
const visibleInternalContacts = internalContacts.filter(contact =>
  `${contact.name || ""} ${contact.phone} ${contact.role}`.toLowerCase().includes(internalSearch.trim().toLowerCase())
);
// Registry unit AC permanen (ac_units) untuk customer terpilih
const [acUnits, setAcUnits] = React.useState([]);
React.useEffect(() => {
  if (!selectedCustomer?.id) { setAcUnits([]); return; }
  let cancelled = false;
  (async () => {
    const { data } = await supabase.from("ac_units").select("*")
      .eq("customer_id", selectedCustomer.id).eq("is_active", true).order("created_at");
    if (!cancelled) setAcUnits(data || []);
  })();
  return () => { cancelled = true; };
}, [selectedCustomer?.id, supabase]);
const deactivateAcUnit = async (id, lokasi) => {
  if (!await showConfirm({ icon: "🗑️", title: "Nonaktifkan Unit?", message: `Unit "${lokasi || "(tanpa posisi)"}" tak akan lagi auto-muncul di laporan. Riwayat tetap aman.`, confirmText: "Nonaktifkan" })) return;
  const { error } = await supabase.from("ac_units").update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) { showNotif("❌ Gagal: " + error.message); return; }
  setAcUnits(prev => prev.filter(u => u.id !== id));
  showNotif("✅ Unit dinonaktifkan dari registry");
};
// ── Riwayat servis PENUH per-customer, live dari DB — bukan dari ordersData/invoicesData
// global yang di-cap (500/300 baris terbaru saja). Customer yang order terakhirnya lebih
// lama dari cap itu dulu tampil "Belum ada riwayat" walau unit AC-nya terdaftar (ac_units
// di-query terpisah, tak kena cap). Mirror 3 tier match buildCustomerHistory: customer_id
// permanen, lalu fallback phone/nama utk order legacy tanpa customer_id.
const [custOrders, setCustOrders] = React.useState(null);
const [custInvoices, setCustInvoices] = React.useState(null);
const [expandedReportJobId, setExpandedReportJobId] = React.useState(null);
const [customerReportCache, setCustomerReportCache] = React.useState({});
const reportRequestGeneration = React.useRef(0);
React.useEffect(() => {
  reportRequestGeneration.current += 1;
  setExpandedReportJobId(null);
  setCustomerReportCache({});
  if (!selectedCustomer?.id) { setCustOrders(null); setCustInvoices(null); return; }
  let cancelled = false;
  (async () => {
    const nameQ = (selectedCustomer.name || "").trim();
    const phoneQ = normalizePhone(selectedCustomer.phone || "") || selectedCustomer.phone || "";
    const [byId, byPhone, byName] = await Promise.all([
      supabase.from("orders").select("*").eq("customer_id", selectedCustomer.id).order("date", { ascending: false }),
      phoneQ ? supabase.from("orders").select("*").is("customer_id", null).eq("phone", phoneQ).order("date", { ascending: false }) : Promise.resolve({ data: [] }),
      nameQ ? supabase.from("orders").select("*").is("customer_id", null).ilike("customer", nameQ).order("date", { ascending: false }) : Promise.resolve({ data: [] }),
    ]);
    if (cancelled) return;
    const merged = new Map();
    [...(byId.data || []), ...(byPhone.data || []), ...(byName.data || [])].forEach(o => merged.set(o.id, o));
    const allOrders = [...merged.values()];
    setCustOrders(allOrders);
    if (allOrders.length === 0) { setCustInvoices([]); return; }
    const { data: invRows } = await supabase.from("invoices").select("*").in("job_id", allOrders.map(o => o.id));
    if (!cancelled) setCustInvoices(invRows || []);
  })();
  return () => { cancelled = true; };
}, [selectedCustomer?.id, selectedCustomer?.name, selectedCustomer?.phone, supabase]);
const loadCustomerServiceReport = React.useCallback(async (jobId, force = false) => {
  if (!jobId) return;
  const existing = customerReportCache[jobId];
  if (!force && existing && existing.status !== "error") return;
  const generation = reportRequestGeneration.current;
  setCustomerReportCache(prev => ({
    ...prev,
    [jobId]: { status: "loading", data: prev[jobId]?.data || null, error: null },
  }));
  try {
    const { data, error } = await fetchServiceReportByJobId(supabase, jobId);
    if (generation !== reportRequestGeneration.current) return;
    if (error) throw error;
    setCustomerReportCache(prev => ({
      ...prev,
      [jobId]: data
        ? { status: "loaded", data: normalizeCustomerServiceReport(data), error: null }
        : { status: "empty", data: null, error: null },
    }));
  } catch (error) {
    if (generation !== reportRequestGeneration.current) return;
    const message = error?.message || "Service Report gagal dimuat";
    setCustomerReportCache(prev => ({ ...prev, [jobId]: { status: "error", data: null, error: message } }));
    addAgentLog?.("CUSTOMER_REPORT_LOAD_FAILED", `Service Report ${jobId} gagal dimuat: ${message}`, "ERROR");
  }
}, [addAgentLog, customerReportCache, supabase]);
const toggleCustomerServiceReport = React.useCallback((jobId) => {
  if (expandedReportJobId === jobId) {
    setExpandedReportJobId(null);
    return;
  }
  setExpandedReportJobId(jobId);
  loadCustomerServiceReport(jobId);
}, [expandedReportJobId, loadCustomerServiceReport]);
const history = selectedCustomer
  ? buildCustomerHistory(selectedCustomer, custOrders ?? ordersData, laporanReports, custInvoices ?? invoicesData, customersData)
  : [];
// Lokasi lain dengan nomor HP sama (multi-lokasi) — untuk strip tab di detail.
const siblingLocations = selectedCustomer
  ? customersData
      .filter(c => c.phone && selectedCustomer.phone && normalizePhone(c.phone) === normalizePhone(selectedCustomer.phone))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
  : [];
// Order "yatim": HP cocok ke grup multi-lokasi ini tapi namanya tak sama persis
// dengan lokasi manapun → tidak muncul di tab lokasi. Jaring pengaman.
const _sibNames = new Set(siblingLocations.map(c => (c.name || "").trim().toLowerCase()));
const unmappedOrders = (selectedCustomer && siblingLocations.length > 1)
  ? ordersData
      .filter(o => o.phone && selectedCustomer.phone
        && normalizePhone(o.phone) === normalizePhone(selectedCustomer.phone)
        && !_sibNames.has((o.customer || "").trim().toLowerCase()))
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
  : [];
const _scq = searchCustomer.trim().toLowerCase();
// Saat mencari, gabung hasil server-side (searchCustExt) yang menjangkau customer di luar
// window bootstrap 1000 — dedup by id agar tidak dobel dengan yang sudah ada di customersData.
const _searchBase = _scq
  ? (() => {
      const seen = new Set(customerOnly.map(c => c.id));
      return customerOnly.concat(searchCustExt.filter(c => !seen.has(c.id) && !isInternalContactMarker(c, internalContacts, maintenanceCustomerIds)));
    })()
  : customerOnly;
const filteredCusts = _searchBase.filter(cu => {
  if (tierFilter !== "all" && (cu.membership_tier || "silver") !== tierFilter) return false;
  if (!_scq) return true;
  return (
    (cu.name || "").toLowerCase().includes(_scq) ||
    (cu.phone || "").includes(searchCustomer.trim()) ||
    (cu.address || "").toLowerCase().includes(_scq) ||
    (cu.area || "").toLowerCase().includes(_scq) ||
    (cu.notes || "").toLowerCase().includes(_scq)
  );
});
// Group by normalized phone so multi-location customers appear together
const phoneGrouped = [];
const _phoneMap = {};
filteredCusts.forEach(cu => {
  const key = normalizePhone(cu.phone) || cu.phone || ("__nophone__" + cu.id);
  if (!_phoneMap[key]) { _phoneMap[key] = []; phoneGrouped.push(_phoneMap[key]); }
  _phoneMap[key].push(cu);
});
const totPgCust = Math.ceil(phoneGrouped.length / CUST_PAGE_SIZE) || 1;
const curPgCust = Math.min(customerPage, totPgCust);
const pageGroups = phoneGrouped.slice((curPgCust - 1) * CUST_PAGE_SIZE, curPgCust * CUST_PAGE_SIZE);

// ── Badge "Nx servis" / "Terakhir Servis" / total spend di kartu list — batch-fetch history
// PENUH hanya untuk customer yang tampil di halaman ini (CUST_PAGE_SIZE=20), bukan semua
// customer sekaligus (tetap ringan) dan bukan array global yang di-cap (badge lama bisa
// tampil "0x servis" utk customer lama walau riwayatnya sebenarnya ada — sama akar masalah
// dgn tab Riwayat di atas). Fallback ke customer_id (utama) + phone (legacy) saja, TANPA
// fallback nama — cukup utk badge preview; match presisi tetap di tab Riwayat saat diklik.
const [pageHistoryMap, setPageHistoryMap] = React.useState({});
const _pageCustIds = pageGroups.flat().map(cu => cu.id).sort().join(",");
React.useEffect(() => {
  const visible = pageGroups.flat();
  if (visible.length === 0) { setPageHistoryMap({}); return; }
  let cancelled = false;
  (async () => {
    const ids = visible.map(cu => cu.id);
    const phones = [...new Set(visible.map(cu => normalizePhone(cu.phone || "") || cu.phone).filter(Boolean))];
    const [byId, byPhone] = await Promise.all([
      supabase.from("orders").select("*").in("customer_id", ids).order("date", { ascending: false }),
      phones.length > 0
        ? supabase.from("orders").select("*").is("customer_id", null).in("phone", phones).order("date", { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);
    if (cancelled) return;
    const merged = new Map();
    [...(byId.data || []), ...(byPhone.data || [])].forEach(o => merged.set(o.id, o));
    const batchOrders = [...merged.values()];
    let batchInvoices = [];
    if (batchOrders.length > 0) {
      const { data: invRows } = await supabase.from("invoices").select("*").in("job_id", batchOrders.map(o => o.id));
      batchInvoices = invRows || [];
    }
    if (cancelled) return;
    const map = {};
    visible.forEach(cu => { map[cu.id] = buildCustomerHistory(cu, batchOrders, laporanReports, batchInvoices, customersData); });
    setPageHistoryMap(map);
  })();
  return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [_pageCustIds, supabase]);
const isOwnerAdmin = currentUser?.role === "Owner" || currentUser?.role === "Admin";
const isTekHelper = currentUser?.role === "Teknisi" || currentUser?.role === "Helper";

return (
  <div style={{ display: "grid", gap: 16 }}>
    {/* ── Header ── */}
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <div style={{ fontWeight: 700, fontSize: 18, color: cs.text }}>
        {selectedCustomer ? (
          <span style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button onClick={() => { setSelectedCustomer(null); setCustomerTab("list"); }}
              style={{ background: cs.surface, border: "1px solid " + cs.border, color: cs.muted, padding: "5px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
              ← Kembali
            </button>
            <span style={{ fontSize: 16 }}>{selectedCustomer.name}</span>
            {selectedCustomer.is_vip && (
              <span style={{ background: "#f59e0b22", color: "#f59e0b", fontSize: 10, fontWeight: 800, padding: "3px 10px", borderRadius: 99, border: "1px solid #f59e0b44" }}>VIP</span>
            )}
          </span>
        ) : (
          <span>{contactSection === "internal" ? "Internal No. Telepon" : "Customers"} <span style={{ fontSize: 13, color: cs.muted, fontWeight: 400 }}>({contactSection === "internal" ? internalContacts.length : filteredCusts.length})</span></span>
        )}
      </div>
      {!selectedCustomer && contactSection === "customer" && (
        <button onClick={() => { setNewCustomerForm({ name: "", phone: "", address: "", area: "", notes: "", is_vip: false }); setModalAddCustomer(true); }}
          style={{ background: "linear-gradient(135deg," + cs.green + ",#059669)", border: "none", color: "#fff", padding: "9px 18px", borderRadius: 10, cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
          + Customer Baru
        </button>
      )}
    </div>

    {!selectedCustomer && (
      <div role="tablist" aria-label="Jenis kontak" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {[["customer", "👥 Customer"], ["internal", "📱 Internal No. Telepon"]].map(([key, label]) => (
          <button key={key} role="tab" aria-selected={contactSection === key} onClick={() => { setContactSection(key); setCustomerPage(1); }}
            style={{ background: contactSection === key ? cs.accent : cs.card, border: "1px solid " + (contactSection === key ? cs.accent : cs.border), color: contactSection === key ? "#0a0f1e" : cs.text, padding: "9px 14px", borderRadius: 9, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
            {label}
          </button>
        ))}
      </div>
    )}

    {!selectedCustomer && contactSection === "internal" && (
      <div style={{ display: "grid", gap: 10 }}>
        <div style={{ fontSize: 12, color: cs.muted }}>Nomor anggota tim mengikuti data akun. Tambah atau ubah teknisi dan helper di Tim Teknisi.</div>
        <input value={internalSearch} onChange={e => setInternalSearch(e.target.value)} placeholder="Cari nama, nomor telepon, atau peran..." aria-label="Cari kontak internal"
          style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px", color: cs.text, fontSize: 13, boxSizing: "border-box" }} />
        {visibleInternalContacts.map(contact => (
          <div key={contact.id} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 12, padding: "13px 16px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ color: cs.text, fontWeight: 700, fontSize: 14 }}>{markerNameByProfileId.get(contact.id) || contact.name}</div>
              <div style={{ color: cs.muted, fontSize: 12 }}>{contact.role} · {formatPhone(contact.phone)}{contact.active === false ? " · Nonaktif" : ""}</div>
            </div>
            <button onClick={() => openWA(contact.phone, "")} style={{ background: "#25D36615", border: "1px solid #25D36633", color: "#25D366", borderRadius: 7, padding: "6px 12px", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>WA</button>
          </div>
        ))}
        {visibleInternalContacts.length === 0 && <div style={{ color: cs.muted, fontSize: 13 }}>Tidak ada nomor internal yang cocok.</div>}
      </div>
    )}

    {!selectedCustomer && contactSection === "customer" ? (
      <div style={{ display: "grid", gap: 12 }}>
        {/* Search */}
        <div style={{ position: "relative" }}>
          <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", fontSize: 14, color: cs.muted, pointerEvents: "none" }}>🔍</span>
          <input id="searchCustomer" value={searchCustomer} onChange={e => { setSearchCustomer(smartSearchNormalize(e.target.value)); setCustomerPage(1); }}
            placeholder="Cari nama, nomor telepon, area, atau alamat..."
            style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px 10px 36px", color: cs.text, fontSize: 13, outline: "none", boxSizing: "border-box" }} />
          {searchCustomer && (
            <button onClick={() => setSearchCustomer("")}
              style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: cs.muted, cursor: "pointer", fontSize: 18, lineHeight: 1 }}>×</button>
          )}
        </div>
        {searchCustomer && (
          <div style={{ fontSize: 12, color: cs.muted }}>
            Ditemukan <b style={{ color: cs.accent }}>{filteredCusts.length}</b> customer
            {searchCustLoading && <span style={{ color: cs.accent }}> · mencari di database…</span>}
          </div>
        )}

        {/* ── Filter Tier Member ── */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[
            { key: "all", label: "Semua", count: customerOnly.length },
            { key: "gold", label: "🥇 Gold", count: customerOnly.filter(c => c.membership_tier === "gold").length },
            { key: "platinum", label: "💎 Platinum", count: customerOnly.filter(c => c.membership_tier === "platinum").length },
          ].map(f => (
            <button key={f.key} onClick={() => { setTierFilter(f.key); setCustomerPage(1); }}
              style={{ background: tierFilter === f.key ? cs.accent : cs.surface, border: "1px solid " + (tierFilter === f.key ? cs.accent : cs.border), color: tierFilter === f.key ? "#0a0f1e" : cs.muted, padding: "5px 14px", borderRadius: 20, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
              {f.label} <span style={{ opacity: .7 }}>({f.count})</span>
            </button>
          ))}
        </div>

        {/* ── Daftar customer card ── */}
        <div style={{ display: "grid", gap: 10 }}>
          {pageGroups.map((group, gi) => {
            const isMulti = group.length > 1;
            const [grad1, grad2] = avatarColor(group[0].name);

            // Single-location: render kartu seperti semula
            if (!isMulti) {
              const cu = group[0];
              const cHist = pageHistoryMap[cu.id] ?? buildCustomerHistory(cu, ordersData, laporanReports, invoicesData, customersData);
              const lastSvc = cHist[0];
              const totalSpend = cHist.reduce((a, b) => a + (b.invoice_total || 0), 0);
              return (
                <div key={cu.id} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: "14px 16px", display: "flex", alignItems: "center", gap: 14 }}>
                  <div style={{ width: 48, height: 48, borderRadius: 14, flexShrink: 0, background: "linear-gradient(135deg," + grad1 + "," + grad2 + ")", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, fontWeight: 800, color: "#fff", boxShadow: "0 2px 8px " + grad1 + "55" }}>
                    {(cu.name || "?").charAt(0).toUpperCase()}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {(() => {
                      const cuTier = MEMBER_TIER_INFO[cu.membership_tier || "silver"];
                      const showTier = cu.membership_tier === "gold" || cu.membership_tier === "platinum";
                      return (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3, flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 700, color: cs.text, fontSize: 14 }}>{cu.name}</span>
                          {showTier && <span style={{ fontSize: 9, background: cuTier.bg, color: cuTier.color, padding: "2px 8px", borderRadius: 99, fontWeight: 800, border: "1px solid " + cuTier.border }}>{cuTier.badge} {cuTier.label}</span>}
                          {cu.is_vip && <span style={{ fontSize: 9, background: "#f59e0b22", color: "#f59e0b", padding: "2px 7px", borderRadius: 99, fontWeight: 800, border: "1px solid #f59e0b33" }}>VIP</span>}
                          {maintByCustomer[String(cu.id)] && <span title={"Klien kontrak: " + maintByCustomer[String(cu.id)]} style={{ fontSize: 9, background: "#0ea5e922", color: "#38bdf8", padding: "2px 7px", borderRadius: 99, fontWeight: 800, border: "1px solid #0ea5e944" }}>🏢 Maintenance</span>}
                          {cHist.length > 0 && <span style={{ fontSize: 10, background: cs.accent + "15", color: cs.accent, padding: "1px 7px", borderRadius: 99, fontWeight: 600 }}>{cHist.length}x servis</span>}
                        </div>
                      );
                    })()}
                    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 11, color: cs.muted }}>
                      {cu.phone && <span>{formatPhone(cu.phone)}</span>}
                      {(cu.area || cu.address) && <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 180 }}>{cu.area || cu.address}</span>}
                      {lastSvc && <span>Terakhir: {lastSvc.date}</span>}
                    </div>
                    {isOwnerAdmin && totalSpend > 0 && <div style={{ marginTop: 4, fontSize: 11, color: cs.green, fontWeight: 600 }}>{fmt(totalSpend)} total</div>}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 5, flexShrink: 0 }}>
                    <button onClick={() => { setSelectedCustomer(cu); setCustomerTab("history"); }} style={{ background: cs.accent + "18", border: "1px solid " + cs.accent + "33", color: cs.accent, borderRadius: 8, padding: "6px 14px", cursor: "pointer", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>Riwayat</button>
                    <div style={{ display: "flex", gap: 5 }}>
                      {cu.phone && <button onClick={() => openWA(cu.phone, "")} style={{ flex: 1, background: "#25D36615", border: "1px solid #25D36633", color: "#25D366", borderRadius: 7, padding: "5px 8px", cursor: "pointer", fontSize: 11, fontWeight: 600 }}>WA</button>}
                      {!isTekHelper && <button onClick={() => { setNewOrderForm(f => ({ ...f, customer: cu.name, phone: normalizePhone(cu.phone) || cu.phone, address: cu.address || "", service: "Cleaning" })); setModalOrder(true); }} style={{ flex: 1, background: cs.green + "15", border: "1px solid " + cs.green + "33", color: cs.green, borderRadius: 7, padding: "5px 8px", cursor: "pointer", fontSize: 11, fontWeight: 600 }}>Order</button>}
                      {!isTekHelper && cu.phone && <button title="Tambah lokasi lain dgn nomor HP sama" onClick={() => { setSelectedCustomer(null); setNewCustomerForm({ name: "", phone: normalizePhone(cu.phone) || cu.phone, address: "", area: cu.area || "", notes: "", is_vip: false }); setModalAddCustomer(true); }} style={{ flex: 1, background: cs.accent + "15", border: "1px solid " + cs.accent + "33", color: cs.accent, borderRadius: 7, padding: "5px 8px", cursor: "pointer", fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" }}>+ Lokasi</button>}
                      {currentUser?.role === "Owner" && (
                        <button onClick={async () => {
                          if (!await showConfirm({ icon: "🗑️", title: "Hapus Customer?", danger: true, message: `Hapus "${cu.name}"?\nHistory order tetap ada.`, confirmText: "Hapus" })) return;
                          const { error } = await deleteCustomer(supabase, cu.id);
                          if (error) showNotif("❌ Gagal hapus customer: " + error.message);
                          else { setCustomersData(prev => prev.filter(c => c.id !== cu.id)); addAgentLog("CUSTOMER_DELETED", cu.name + " dihapus", "WARNING"); showNotif(`🗑️ Customer ${cu.name} berhasil dihapus`); }
                        }} style={{ background: "#ef444415", border: "1px solid #ef444430", color: "#ef4444", borderRadius: 7, padding: "5px 8px", cursor: "pointer", fontSize: 11 }}>Hapus</button>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            // Multi-lokasi: grup kartu dengan header phone + sub-kartu per lokasi
            return (
              <div key={gi + "_multi"} style={{ background: cs.card, border: "1px solid " + cs.accent + "33", borderRadius: 14, overflow: "hidden" }}>
                {/* Header grup */}
                <div style={{ padding: "10px 16px", background: cs.accent + "0d", borderBottom: "1px solid " + cs.border + "44", display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 10, flexShrink: 0, background: "linear-gradient(135deg," + grad1 + "," + grad2 + ")", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, fontWeight: 800, color: "#fff" }}>
                    {(group[0].name || "?").charAt(0).toUpperCase()}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: cs.text }}>📱 {formatPhone(group[0].phone)}</div>
                    <div style={{ fontSize: 10, color: cs.muted, marginTop: 1 }}>{group.length} Lokasi</div>
                  </div>
                  {!isTekHelper && (
                    <button onClick={() => {
                      setSelectedCustomer(null);
                      setNewCustomerForm({ name: "", phone: normalizePhone(group[0].phone) || group[0].phone, address: "", area: group[0].area || "", notes: "", is_vip: false });
                      setModalAddCustomer(true);
                    }} style={{ background: cs.accent + "15", border: "1px solid " + cs.accent + "33", color: cs.accent, borderRadius: 7, padding: "5px 10px", cursor: "pointer", fontSize: 11, fontWeight: 700, flexShrink: 0 }}>+ Lokasi</button>
                  )}
                  {group[0].phone && (
                    <button onClick={() => openWA(group[0].phone, "")} style={{ background: "#25D36615", border: "1px solid #25D36633", color: "#25D366", borderRadius: 7, padding: "5px 10px", cursor: "pointer", fontSize: 11, fontWeight: 600, flexShrink: 0 }}>WA</button>
                  )}
                </div>

                {/* Sub-kartu per lokasi */}
                {group.map((cu, li) => {
                  const cHist = pageHistoryMap[cu.id] ?? buildCustomerHistory(cu, ordersData, laporanReports, invoicesData, customersData);
                  const lastSvc = cHist[0];
                  const totalSpend = cHist.reduce((a, b) => a + (b.invoice_total || 0), 0);
                  const cuTier = MEMBER_TIER_INFO[cu.membership_tier || "silver"];
                  const showTier = cu.membership_tier === "gold" || cu.membership_tier === "platinum";
                  return (
                    <div key={cu.id} style={{ padding: "12px 16px", borderTop: li === 0 ? "none" : "1px solid " + cs.border + "33", display: "flex", alignItems: "center", gap: 12 }}>
                      <div style={{ fontSize: 16, flexShrink: 0 }}>📍</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 2 }}>
                          <span style={{ fontWeight: 700, color: cs.text, fontSize: 13 }}>{cu.name}</span>
                          {showTier && <span style={{ fontSize: 9, background: cuTier.bg, color: cuTier.color, padding: "2px 7px", borderRadius: 99, fontWeight: 800, border: "1px solid " + cuTier.border }}>{cuTier.badge} {cuTier.label}</span>}
                          {cu.is_vip && <span style={{ fontSize: 9, background: "#f59e0b22", color: "#f59e0b", padding: "2px 7px", borderRadius: 99, fontWeight: 800, border: "1px solid #f59e0b33" }}>VIP</span>}
                          {maintByCustomer[String(cu.id)] && <span title={"Klien kontrak: " + maintByCustomer[String(cu.id)]} style={{ fontSize: 9, background: "#0ea5e922", color: "#38bdf8", padding: "2px 7px", borderRadius: 99, fontWeight: 800, border: "1px solid #0ea5e944" }}>🏢 Maintenance</span>}
                          {cHist.length > 0 && <span style={{ fontSize: 10, background: cs.accent + "15", color: cs.accent, padding: "1px 7px", borderRadius: 99, fontWeight: 600 }}>{cHist.length}x servis</span>}
                        </div>
                        <div style={{ fontSize: 11, color: cs.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cu.area || cu.address || "-"}</div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 11, color: cs.muted, marginTop: 1 }}>
                          {lastSvc && <span>Terakhir: {lastSvc.date}</span>}
                          {isOwnerAdmin && totalSpend > 0 && <span style={{ color: cs.green, fontWeight: 600 }}>{fmt(totalSpend)}</span>}
                        </div>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 }}>
                        <button onClick={() => { setSelectedCustomer(cu); setCustomerTab("history"); }} style={{ background: cs.accent + "18", border: "1px solid " + cs.accent + "33", color: cs.accent, borderRadius: 7, padding: "5px 10px", cursor: "pointer", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>Riwayat</button>
                        <div style={{ display: "flex", gap: 4 }}>
                          {!isTekHelper && <button onClick={() => { setNewOrderForm(f => ({ ...f, customer: cu.name, phone: normalizePhone(cu.phone) || cu.phone, address: cu.address || "", service: "Cleaning" })); setModalOrder(true); }} style={{ flex: 1, background: cs.green + "15", border: "1px solid " + cs.green + "33", color: cs.green, borderRadius: 6, padding: "4px 8px", cursor: "pointer", fontSize: 11, fontWeight: 600 }}>Order</button>}
                          {currentUser?.role === "Owner" && (
                            <button onClick={async () => {
                              if (!await showConfirm({ icon: "🗑️", title: "Hapus Lokasi?", danger: true, message: `Hapus "${cu.name}"?\nHistory order tetap ada.`, confirmText: "Hapus" })) return;
                              const { error } = await deleteCustomer(supabase, cu.id);
                              if (error) showNotif("❌ Gagal hapus: " + error.message);
                              else { setCustomersData(prev => prev.filter(c => c.id !== cu.id)); addAgentLog("CUSTOMER_DELETED", cu.name + " dihapus", "WARNING"); showNotif(`🗑️ ${cu.name} berhasil dihapus`); }
                            }} style={{ background: "#ef444415", border: "1px solid #ef444430", color: "#ef4444", borderRadius: 6, padding: "4px 8px", cursor: "pointer", fontSize: 11 }}>Hapus</button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Pagination */}
        {totPgCust > 1 && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, flexWrap: "wrap" }}>
            <button onClick={() => setCustomerPage(p => Math.max(1, p - 1))} disabled={curPgCust === 1}
              style={{ padding: "5px 12px", borderRadius: 8, border: "1px solid " + cs.border, background: curPgCust === 1 ? cs.surface : cs.card, color: curPgCust === 1 ? cs.muted : cs.text, cursor: curPgCust === 1 ? "default" : "pointer" }}>‹</button>
            {Array.from({ length: Math.min(totPgCust, 7) }, (_, i) => {
              let pg = i + 1;
              if (totPgCust > 7) { if (curPgCust <= 4) pg = i + 1; else if (curPgCust >= totPgCust - 3) pg = totPgCust - 6 + i; else pg = curPgCust - 3 + i; }
              return (
                <button key={pg} onClick={() => setCustomerPage(pg)}
                  style={{ padding: "5px 10px", borderRadius: 8, border: "1px solid " + (curPgCust === pg ? cs.accent : cs.border), background: curPgCust === pg ? cs.accent : cs.card, color: curPgCust === pg ? "#0a0f1e" : cs.text, cursor: "pointer", fontWeight: curPgCust === pg ? 700 : 400 }}>
                  {pg}
                </button>
              );
            })}
            <button onClick={() => setCustomerPage(p => Math.min(totPgCust, p + 1))} disabled={curPgCust === totPgCust}
              style={{ padding: "5px 12px", borderRadius: 8, border: "1px solid " + cs.border, background: curPgCust === totPgCust ? cs.surface : cs.card, color: curPgCust === totPgCust ? cs.muted : cs.text, cursor: curPgCust === totPgCust ? "default" : "pointer" }}>›</button>
            <span style={{ fontSize: 11, color: cs.muted }}>hal {curPgCust}/{totPgCust} · {filteredCusts.length} customer ({phoneGrouped.length} no. HP)</span>
          </div>
        )}
      </div>

    ) : selectedCustomer ? (
      /* ── Detail Customer ── */
      <div style={{ display: "grid", gap: 14 }}>

        {/* ── Strip tab lokasi (multi-lokasi: 1 HP, beda alamat) ── */}
        {siblingLocations.length > 1 && (
          <div style={{ background: cs.card, border: "1px solid " + cs.accent + "33", borderRadius: 12, padding: "10px 12px" }}>
            <div style={{ fontSize: 11, color: cs.muted, fontWeight: 600, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
              📱 {formatPhone(selectedCustomer.phone)} · <span style={{ color: cs.accent }}>{siblingLocations.length} Lokasi</span> — pilih untuk lihat riwayat per lokasi
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {siblingLocations.map(loc => {
                const active = loc.id === selectedCustomer.id;
                return (
                  <button key={loc.id} onClick={() => { setSelectedCustomer(loc); setCustomerTab("history"); }}
                    title={loc.area || loc.address || ""}
                    style={{
                      display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1,
                      background: active ? cs.accent : cs.surface,
                      border: "1px solid " + (active ? cs.accent : cs.border),
                      color: active ? "#0a0f1e" : cs.text,
                      padding: "7px 12px", borderRadius: 9, cursor: "pointer", maxWidth: 200, textAlign: "left",
                    }}>
                    <span style={{ fontSize: 12, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 176 }}>📍 {loc.name}</span>
                    {(loc.area || loc.address) && (
                      <span style={{ fontSize: 10, opacity: active ? 0.8 : 0.7, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 176 }}>
                        {loc.area || loc.address}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* ── Jaring pengaman: order yatim (nama tak cocok lokasi manapun) ── */}
            {unmappedOrders.length > 0 && (
              <div style={{ marginTop: 10, background: "#f59e0b14", border: "1px solid #f59e0b44", borderRadius: 9, padding: "9px 12px" }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, color: "#d97706", marginBottom: 6 }}>
                  ⚠️ {unmappedOrders.length} order belum terpetakan ke lokasi manapun
                </div>
                <div style={{ fontSize: 10.5, color: cs.muted, marginBottom: 7 }}>
                  Nomor HP cocok, tapi nama di order beda dari nama lokasi terdaftar — kemungkinan typo.
                  {isOwnerAdmin ? " Edit nama order/lokasi agar sama persis supaya masuk ke tab yang benar." : ""}
                </div>
                <div style={{ display: "grid", gap: 4 }}>
                  {unmappedOrders.slice(0, 6).map(o => (
                    <div key={o.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 11, color: cs.text, flexWrap: "wrap" }}>
                      <span style={{ fontFamily: "monospace", fontWeight: 700, color: cs.accent }}>{o.id}</span>
                      <span style={{ fontWeight: 600 }}>{o.customer || "—"}</span>
                      <span style={{ color: cs.muted }}>{o.service || ""}{o.date ? " · " + o.date : ""}</span>
                    </div>
                  ))}
                  {unmappedOrders.length > 6 && (
                    <div style={{ fontSize: 10.5, color: cs.muted }}>+{unmappedOrders.length - 6} order lainnya</div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Profile card */}
        {(() => {
          const [grad1, grad2] = avatarColor(selectedCustomer.name);
          const totalSpend = history.reduce((a, b) => a + (b.invoice_total || 0), 0);
          return (
            <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 16, overflow: "hidden" }}>
              {/* Banner */}
              <div style={{ height: 6, background: "linear-gradient(90deg," + grad1 + "," + grad2 + ")" }} />
              <div style={{ padding: "18px 20px" }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
                  {/* Avatar besar */}
                  <div style={{
                    width: 64, height: 64, borderRadius: 18, flexShrink: 0,
                    background: "linear-gradient(135deg," + grad1 + "," + grad2 + ")",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 26, fontWeight: 900, color: "#fff",
                    boxShadow: "0 4px 16px " + grad1 + "55",
                  }}>
                    {(selectedCustomer.name || "?").charAt(0).toUpperCase()}
                  </div>

                  {/* Info identitas */}
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                      <span style={{ fontWeight: 800, fontSize: 18, color: cs.text }}>{selectedCustomer.name}</span>
                      {selectedCustomer.is_vip && (
                        <span style={{ background: "#f59e0b22", color: "#f59e0b", fontSize: 10, fontWeight: 800, padding: "3px 10px", borderRadius: 99, border: "1px solid #f59e0b44" }}>VIP</span>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, color: cs.muted }}>
                      {selectedCustomer.phone && <span>{formatPhone(selectedCustomer.phone)}</span>}
                      {selectedCustomer.area && <span>{selectedCustomer.area}</span>}
                      {selectedCustomer.email && <span>{selectedCustomer.email}</span>}
                    </div>
                    {selectedCustomer.address && (
                      <div style={{ fontSize: 11, color: cs.muted, marginTop: 4 }}>{selectedCustomer.address}</div>
                    )}
                  </div>

                  {/* Aksi cepat */}
                  {isOwnerAdmin && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flexShrink: 0 }}>
                      <button onClick={() => { setNewCustomerForm({ name: selectedCustomer.name, phone: selectedCustomer.phone, address: selectedCustomer.address, area: selectedCustomer.area, notes: selectedCustomer.notes || "", is_vip: selectedCustomer.is_vip }); setModalAddCustomer(true); }}
                        style={{ background: cs.accent + "20", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                        Edit
                      </button>
                      <button onClick={() => openWA(selectedCustomer.phone, "")}
                        style={{ background: "#25D36618", border: "1px solid #25D36633", color: "#25D366", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                        WA
                      </button>
                      <button onClick={() => { setNewOrderForm(f => ({ ...f, customer: selectedCustomer.name, phone: selectedCustomer.phone, address: selectedCustomer.address, area: selectedCustomer.area })); setModalOrder(true); }}
                        style={{ background: cs.green + "18", border: "1px solid " + cs.green + "33", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                        + Order
                      </button>
                      <button onClick={async () => {
                        const newVip = !selectedCustomer.is_vip;
                        if (!await showConfirm({ icon: "⭐", title: "Ubah Status VIP?", message: `Tandai ${selectedCustomer.name} sebagai ${newVip ? "VIP" : "Regular"}?`, confirmText: "Ya, Ubah" })) return;
                        setCustomersData(prev => prev.map(cu => cu.id === selectedCustomer.id ? { ...cu, is_vip: newVip } : cu));
                        setSelectedCustomer(prev => ({ ...prev, is_vip: newVip }));
                        const { error: vipErr } = await updateCustomer(supabase, selectedCustomer.id, { is_vip: newVip });
                        if (vipErr) {
                          setCustomersData(prev => prev.map(cu => cu.id === selectedCustomer.id ? { ...cu, is_vip: !newVip } : cu));
                          setSelectedCustomer(prev => ({ ...prev, is_vip: !newVip }));
                          showNotif("❌ Gagal update VIP: " + vipErr.message);
                        } else {
                          showNotif(selectedCustomer.name + (newVip ? " dijadikan VIP ⭐" : " diturunkan ke Regular"));
                        }
                      }} style={{ background: "#f59e0b18", border: "1px solid #f59e0b33", color: "#f59e0b", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>
                        {selectedCustomer.is_vip ? "Hapus VIP" : "Jadikan VIP"}
                      </button>
                    </div>
                  )}
                </div>

                {/* Statistik ringkas */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(110px,1fr))", gap: 10, marginTop: 16, paddingTop: 16, borderTop: "1px solid " + cs.border }}>
                  {[
                    { label: "Total Servis", val: history.length + "x", color: cs.accent },
                    ...(!isTekHelper ? [{ label: "Total Spend", val: totalSpend > 0 ? fmt(totalSpend) : "—", color: cs.green }] : []),
                    { label: "Terakhir Servis", val: history[0]?.date || selectedCustomer.last_service || "—", color: cs.yellow },
                    { label: "Bergabung", val: selectedCustomer.joined_date ? selectedCustomer.joined_date.slice(0,10) : "—", color: cs.muted },
                  ].map(({ label, val, color }) => (
                    <div key={label} style={{ background: cs.surface, borderRadius: 10, padding: "10px 12px" }}>
                      <div style={{ fontSize: 10, color: cs.muted, fontWeight: 600, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
                      <div style={{ fontWeight: 800, color, fontSize: 14 }}>{val}</div>
                    </div>
                  ))}
                </div>

                {/* ── Status Member ── */}
                {(() => {
                  const t = MEMBER_TIER_INFO[selectedCustomer.membership_tier || "silver"];
                  const totalUnits = selectedCustomer.total_units_serviced || 0;
                  const NEXT = { silver: { label: "Gold", badge: "🥇", minUnits: 30 }, gold: { label: "Platinum", badge: "💎", minUnits: 50 } };
                  const next = NEXT[selectedCustomer.membership_tier || "silver"];
                  const pct = next ? Math.min(100, Math.round((totalUnits / next.minUnits) * 100)) : 100;
                  return (
                    <div style={{ marginTop: 12, background: t.bg, border: "1px solid " + t.border, borderRadius: 12, padding: "12px 14px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontSize: 18 }}>{t.badge}</span>
                          <div>
                            <div style={{ fontWeight: 800, fontSize: 12, color: t.color }}>Member {t.label}</div>
                            {t.benefit && <div style={{ fontSize: 10, color: t.color, fontWeight: 600 }}>{t.benefit}</div>}
                            {!t.benefit && <div style={{ fontSize: 10, color: t.color }}>Belum ada benefit</div>}
                          </div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 18, fontWeight: 900, color: t.color }}>{totalUnits}</div>
                          <div style={{ fontSize: 9, color: t.color, fontWeight: 600 }}>unit AC</div>
                        </div>
                      </div>
                      {next && (
                        <>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: t.color, marginBottom: 3 }}>
                            <span>{Math.max(0, next.minUnits - totalUnits)} unit lagi → {next.badge} {next.label}</span>
                            <span>{pct}%</span>
                          </div>
                          <div style={{ height: 5, background: "#00000015", borderRadius: 99, overflow: "hidden" }}>
                            <div style={{ height: "100%", width: pct + "%", background: t.color, borderRadius: 99, transition: "width .4s" }} />
                          </div>
                        </>
                      )}
                      {!next && <div style={{ fontSize: 10, color: t.color, fontWeight: 700 }}>Tier tertinggi 💎</div>}
                    </div>
                  );
                })()}

                {selectedCustomer.notes && (
                  <div style={{ marginTop: 12, background: "#0ea5e910", border: "1px solid #0ea5e930", borderRadius: 10, padding: "10px 14px", fontSize: 12, color: "#7dd3fc" }}>
                    {selectedCustomer.notes}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Tab switcher */}
        <div style={{ display: "flex", gap: 2, background: cs.surface, borderRadius: 10, padding: 4, width: "fit-content" }}>
          {[["history", "Riwayat Servis"], ["profile", "Detail Profil"]].map(([tab, label]) => (
            <button key={tab} onClick={() => setCustomerTab(tab)}
              style={{ padding: "8px 18px", borderRadius: 7, border: "none", background: customerTab === tab ? cs.accent : "transparent", color: customerTab === tab ? "#0a0f1e" : cs.muted, cursor: "pointer", fontSize: 12, fontWeight: 700, transition: "all .15s" }}>
              {label}
            </button>
          ))}
        </div>

        {/* ── Tab: Riwayat Servis ── */}
        {customerTab === "history" ? (
          <div style={{ display: "grid", gap: 10 }}>
            {history.length === 0 ? (
              <div style={{ background: cs.card, borderRadius: 14, padding: 32, textAlign: "center", color: cs.muted }}>Belum ada riwayat servis</div>
            ) : history.map(svc => {
              const reportState = customerReportCache[svc.job_id];
              const report = reportState?.data || null;
              const isReportExpanded = expandedReportJobId === svc.job_id;
              const hasLaporan = !!svc.laporan_id || reportState?.status === "loaded";
              const unitDetails = report?.units || [];
              const svcColor = statusColor[svc.status] || cs.border;
              return (
                <div key={svc.id} style={{ background: cs.card, border: "1px solid " + svcColor + "33", borderRadius: 14, overflow: "hidden" }}>
                  {/* Bar warna status */}
                  <div style={{ height: 3, background: svcColor + "88" }} />
                  <div style={{ padding: "14px 16px" }}>
                    {/* Header */}
                    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontFamily: "monospace", fontWeight: 800, color: cs.accent, fontSize: 12 }}>{svc.job_id}</span>
                        <span style={{ fontSize: 13, color: cs.text, fontWeight: 700 }}>{svc.service}</span>
                        <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, background: svcColor + "18", color: svcColor, fontWeight: 700 }}>{svc.status}</span>
                        {hasLaporan && <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, background: cs.green + "15", color: cs.green, fontWeight: 700 }}>Laporan Ada</span>}
                        {/* Badge "Freon +Npsi" DIHAPUS — total_freon = akumulasi tekanan psi
                            antar unit, tak bermakna & ambigu. Freon bersifat per-unit. */}
                      </div>
                      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                        <span style={{ fontSize: 11, color: cs.muted }}>{svc.date}</span>
                        {!isTekHelper && svc.invoice_id && <span style={{ fontSize: 11, color: cs.green, fontWeight: 700 }}>{svc.invoice_id}</span>}
                      </div>
                    </div>

                    {/* Info dasar */}
                    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "4px 16px", fontSize: 12, color: cs.muted, marginBottom: 10 }}>
                      <span>{svc.type || svc.service} × {svc.units} unit</span>
                      <span>Teknisi: {svc.teknisi}{svc.helper ? " + " + svc.helper : ""}</span>
                      {svc.notes && <span style={{ gridColumn: "1/-1", color: "#7dd3fc" }}>{svc.notes}</span>}
                    </div>

                    {/* Payload laporan dan foto benar-benar baru dirender setelah user membuka panel. */}
                    {isReportExpanded && (
                      <div style={{ marginBottom: 10, borderTop: "1px solid " + cs.border, paddingTop: 10 }}>
                        {(!reportState || reportState.status === "loading") && (
                          <div aria-live="polite" style={{ background: cs.surface, borderRadius: 9, padding: "12px 14px", color: cs.muted, fontSize: 11 }}>
                            Memuat Service Report…
                          </div>
                        )}
                        {reportState?.status === "error" && (
                          <div role="alert" style={{ background: cs.red + "10", border: "1px solid " + cs.red + "33", borderRadius: 9, padding: "10px 12px", color: cs.red, fontSize: 11 }}>
                            <div style={{ marginBottom: 7 }}>Service Report gagal dimuat: {reportState.error}</div>
                            <button onClick={() => loadCustomerServiceReport(svc.job_id, true)}
                              style={{ fontSize: 10, padding: "4px 10px", borderRadius: 6, cursor: "pointer", background: cs.red + "18", border: "1px solid " + cs.red + "44", color: cs.red }}>
                              Coba Lagi
                            </button>
                          </div>
                        )}
                        {reportState?.status === "empty" && (
                          <div style={{ background: cs.surface, borderRadius: 9, padding: "12px 14px", color: cs.muted, fontSize: 11 }}>
                            Belum ada Service Report untuk job ini.
                          </div>
                        )}
                        {reportState?.status === "loaded" && report && (
                          <div style={{ display: "grid", gap: 9 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", fontSize: 11 }}>
                              <span style={{ fontWeight: 800, color: cs.accent }}>Service Report</span>
                              <span style={{ padding: "2px 7px", borderRadius: 99, background: cs.green + "15", color: cs.green, fontWeight: 700 }}>{report.status}</span>
                              {report.submitted_at && <span style={{ color: cs.muted }}>Dikirim {new Date(report.submitted_at).toLocaleString("id-ID")}</span>}
                            </div>

                            {unitDetails.length > 0 && (
                              <div style={{ background: cs.surface, borderRadius: 10, padding: "10px 12px" }}>
                                <div style={{ fontSize: 11, fontWeight: 700, color: cs.accent, marginBottom: 8 }}>Detail Unit AC</div>
                                {unitDetails.map((u, ui) => (
                                  <div key={ui} style={{ marginBottom: ui < unitDetails.length - 1 ? 10 : 0, paddingBottom: ui < unitDetails.length - 1 ? 10 : 0, borderBottom: ui < unitDetails.length - 1 ? "1px solid " + cs.border : "none" }}>
                                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                                      <span style={{ fontWeight: 700, color: cs.text, fontSize: 12 }}>Unit {u.unit_no} — {u.label}</span>
                                      {u.merk && <span style={{ fontSize: 11, color: cs.muted }}>{u.merk}</span>}
                                      {u.pk && <span style={{ fontSize: 10, background: cs.accent + "12", color: cs.accent, padding: "1px 7px", borderRadius: 99 }}>{u.pk}</span>}
                                      {u.tipe && <span style={{ fontSize: 10, color: cs.muted }}>{u.tipe}</span>}
                                      {u.ampere_akhir && <span style={{ fontSize: 10, background: cs.green + "15", color: cs.green, padding: "1px 7px", borderRadius: 99 }}>{u.ampere_akhir}A</span>}
                                      {parseFloat(u.freon_ditambah) > 0 && <span style={{ fontSize: 10, background: cs.yellow + "15", color: cs.yellow, padding: "1px 7px", borderRadius: 99 }}>{u.freon_ditambah} psi</span>}
                                    </div>
                                    {safeArr(u.kondisi_sebelum).length > 0 && (
                                      <div style={{ marginBottom: 4 }}>
                                        <span style={{ fontSize: 10, color: cs.muted }}>Kondisi masuk: </span>
                                        {safeArr(u.kondisi_sebelum).map((k, ki) => <span key={ki} style={{ fontSize: 10, background: cs.yellow + "15", color: cs.yellow, padding: "1px 6px", borderRadius: 99, marginRight: 3 }}>{k}</span>)}
                                      </div>
                                    )}
                                    {safeArr(u.pekerjaan).length > 0 && (
                                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 4 }}>
                                        <span style={{ fontSize: 10, color: cs.muted, alignSelf: "center" }}>Dikerjakan: </span>
                                        {safeArr(u.pekerjaan).map((p, pi) => <span key={pi} style={{ fontSize: 10, background: cs.accent + "15", color: cs.accent, padding: "1px 6px", borderRadius: 99 }}>{p}</span>)}
                                      </div>
                                    )}
                                    {safeArr(u.kondisi_setelah).length > 0 && (
                                      <div style={{ marginBottom: 3 }}>
                                        <span style={{ fontSize: 10, color: cs.muted }}>Setelah: </span>
                                        {safeArr(u.kondisi_setelah).map((k, ki) => <span key={ki} style={{ fontSize: 10, background: cs.green + "15", color: cs.green, padding: "1px 6px", borderRadius: 99, marginRight: 3 }}>{k}</span>)}
                                      </div>
                                    )}
                                    {u.catatan_unit && <div style={{ fontSize: 11, color: "#7dd3fc", marginTop: 3 }}>{u.catatan_unit}</div>}
                                  </div>
                                ))}
                              </div>
                            )}

                            {report.rekomendasi && <div style={{ background: "#0ea5e910", border: "1px solid #0ea5e930", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: "#7dd3fc" }}>Rekomendasi: {report.rekomendasi}</div>}
                            {report.catatan_global && <div style={{ fontSize: 11, color: cs.muted }}>Catatan laporan: <span style={{ color: cs.text }}>{report.catatan_global}</span></div>}
                            {report.materials.length > 0 && <div style={{ fontSize: 11, color: cs.muted }}>Material: {report.materials.map(m => `${m.nama || m.name || "Material"} ${m.jumlah ?? m.qty ?? ""}${m.satuan || m.unit || ""}`).join(", ")}</div>}

                            {report.foto_urls.length > 0 && (
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                {report.foto_urls.slice(0, 5).map((url, fi) => (
                                  <img key={fi} src={fotoSrc(url)} alt={`Foto ${fi + 1}`} loading="lazy"
                                    onClick={() => window.open(fotoSrc(url), "_blank")}
                                    style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 8, cursor: "pointer", border: "1px solid " + cs.border }}
                                    onMouseEnter={e => e.currentTarget.style.opacity = ".75"}
                                    onMouseLeave={e => e.currentTarget.style.opacity = "1"} />
                                ))}
                                {report.foto_urls.length > 5 && (
                                  <button style={{ width: 56, height: 56, borderRadius: 8, background: cs.surface, border: "1px solid " + cs.border, fontSize: 11, color: cs.muted, cursor: "pointer" }}
                                    onClick={() => window.open(fotoSrc(report.foto_urls[5]), "_blank")}>
                                    +{report.foto_urls.length - 5}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Tombol aksi */}
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button onClick={() => toggleCustomerServiceReport(svc.job_id)} aria-expanded={isReportExpanded}
                        style={{ fontSize: 11, padding: "5px 12px", borderRadius: 7, cursor: "pointer", background: isReportExpanded ? cs.accent + "22" : cs.surface, border: "1px solid " + cs.accent + "44", color: cs.accent }}>
                        {isReportExpanded ? "▲ Tutup Service Report" : "▼ Lihat Service Report"}
                      </button>
                      {isOwnerAdmin && svc.invoice_id && (
                        <button onClick={() => { const inv = (custInvoices ?? invoicesData).find(i => i.id === svc.invoice_id); if (inv) { setSelectedInvoice(inv); setModalPDF(true); } else showNotif("Invoice tidak ada di cache. Buka tab Invoice untuk mencari."); }}
                          style={{ fontSize: 11, padding: "5px 12px", borderRadius: 7, cursor: "pointer", background: cs.green + "15", border: "1px solid " + cs.green + "33", color: cs.green }}>
                          Lihat Invoice
                        </button>
                      )}
                      {isOwnerAdmin && (
                        <button onClick={() => { setNewOrderForm(f => ({ ...f, customer: selectedCustomer.name, phone: selectedCustomer.phone, address: selectedCustomer.address, area: selectedCustomer.area, service: svc.service, type: svc.type, units: svc.units })); setModalOrder(true); }}
                          style={{ fontSize: 11, padding: "5px 12px", borderRadius: 7, cursor: "pointer", background: cs.accent + "15", border: "1px solid " + cs.accent + "33", color: cs.accent }}>
                          Order Ulang
                        </button>
                      )}
                      {downloadServiceReportPDF && reportState?.status === "loaded" && report && (
                        <button onClick={() => { const relInv = (custInvoices ?? invoicesData).find(i => i.job_id === report.job_id) || {}; downloadServiceReportPDF(report, relInv); }}
                          style={{ fontSize: 11, padding: "5px 12px", borderRadius: 7, cursor: "pointer", background: "#1e3a5f22", border: "1px solid #1e3a5f44", color: "#93c5fd" }}>
                          Report Card
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

        ) : (
          /* ── Tab: Detail Profil ── */
          <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, overflow: "hidden" }}>
            {[
              ["Nama Lengkap", selectedCustomer.name],
              ["Telepon", selectedCustomer.phone],
              ["Email", selectedCustomer.email || "—"],
              ["Area", selectedCustomer.area],
              ["Alamat", selectedCustomer.address],
              ["Bergabung", selectedCustomer.joined_date ? selectedCustomer.joined_date.slice(0,10) : "—"],
              ["Status", selectedCustomer.is_vip ? "VIP" : "Regular"],
            ].map(([k, v], idx, arr) => (
              <div key={k} style={{ display: "flex", gap: 16, padding: "12px 18px", borderBottom: idx < arr.length - 1 ? "1px solid " + cs.border : "none", alignItems: "flex-start" }}>
                <span style={{ fontSize: 12, color: cs.muted, minWidth: 110, fontWeight: 600, paddingTop: 1 }}>{k}</span>
                <span style={{ fontSize: 13, color: cs.text, flex: 1 }}>{v || "—"}</span>
              </div>
            ))}
            {/* ── Registry Unit AC (forward-only, ac_units) ── */}
            <div style={{ padding: "14px 18px", borderTop: "1px solid " + cs.border }}>
              <div style={{ fontSize: 12, color: cs.muted, fontWeight: 700, marginBottom: 8 }}>🔧 Unit AC Terdaftar ({acUnits.length})</div>
              {acUnits.length === 0 ? (
                <div style={{ fontSize: 12, color: cs.muted, fontStyle: "italic" }}>Belum ada unit terdaftar. Registry terisi otomatis saat laporan servis disimpan (mulai 25 Jun 2026).</div>
              ) : (
                <div style={{ display: "grid", gap: 6 }}>
                  {acUnits.map(au => (
                    <div key={au.id} style={{ display: "flex", alignItems: "center", gap: 10, background: cs.surface, border: "1px solid " + cs.border, borderRadius: 8, padding: "8px 11px" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: cs.text }}>📍 {au.lokasi || "(tanpa posisi)"}</div>
                        <div style={{ fontSize: 10, color: cs.muted, marginTop: 1 }}>
                          {[au.merk, au.pk || au.kapasitas, au.tipe].filter(Boolean).join(" · ") || "—"}
                          {au.terakhir_service ? ` · terakhir ${au.terakhir_service}` : ""}
                        </div>
                      </div>
                      {!isTekHelper && (
                        <button onClick={() => deactivateAcUnit(au.id, au.lokasi)} title="Nonaktifkan dari registry"
                          style={{ flexShrink: 0, background: "#ef444415", border: "1px solid #ef444430", color: "#ef4444", borderRadius: 7, padding: "5px 9px", cursor: "pointer", fontSize: 11 }}>Nonaktifkan</button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    ) : null}
  </div>
);
}

export default memo(CustomersView);
