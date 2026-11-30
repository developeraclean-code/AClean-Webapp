import { createElement, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { cs } from "../theme/cs.js";
import {
  calculateInstallEstimate,
  installTier,
  calculatePipeReplacementEstimate,
  calculateManualEstimate,
  calculateCleaningEstimate,
  cleaningGroupError,
  CLEANING_AC_TYPES,
  CLEANING_SERVICES,
  manualEstimateItemError,
  mixedInstallGroupError,
  PIPE_REPLACEMENT_ITEMS,
  QUICK_ESTIMATE_PRICES,
} from "../lib/quickEstimate.js";
import { QUICK_ESTIMATE_SPAREPART_TERMS, QUICK_ESTIMATE_OTHER_SERVICE_TERMS, QUICK_ESTIMATE_CLEANING_TERMS, estimateTermLines, estimateTermParts, quickEstimateTermsFor } from "../lib/quickEstimateTerms.js";

const money = value => `Rp ${Number(value || 0).toLocaleString("id-ID")}`;
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
const initialGroup = () => ({ name: "", pk: "1", qty: 1, pipeMeters: 4, cableMeters: 5, cableAuto: true, usePipe: true, useCable: true, vacuum: true, bracket: true, ductTape: true, freon: "" });
const initialCleaningGroup = () => ({ name: "", acType: CLEANING_AC_TYPES[0], service: "standard", qty: 1, unitPrice: "" });
const initialPipeItems = () => ({
  pipe1: { enabled: true, qty: 4 }, cable15: { enabled: true, qty: 4 }, ductGlue: { enabled: true, qty: 1 },
});
const emptyEstimate = () => ({
  mode: "install", workType: "new", groups: [initialGroup()], installManualItems: [],
  pipeUnits: 1, pipeItems: initialPipeItems(), manualItems: [], sparepartItems: [],
  sparepartNotes: QUICK_ESTIMATE_SPAREPART_TERMS, otherServiceItems: [],
  otherServiceNotes: QUICK_ESTIMATE_OTHER_SERVICE_TERMS,
  cleaningGroups: [initialCleaningGroup()], cleaningManualItems: [], cleaningNotes: QUICK_ESTIMATE_CLEANING_TERMS,
  customer: "", address: "", date: today(),
});
const estimateCategories = new Set(["install", "pipe", "sparepart", "otherService", "cleaning"]);
function restoreEstimate(value, category) {
  if (!value || typeof value !== "object" || !estimateCategories.has(category)) throw new Error("Data penawaran tidak valid.");
  const defaults = emptyEstimate();
  return {
    ...defaults, ...value, mode: category,
    groups: Array.isArray(value.groups) && value.groups.length ? value.groups : defaults.groups,
    installManualItems: Array.isArray(value.installManualItems) ? value.installManualItems : [],
    pipeItems: value.pipeItems && typeof value.pipeItems === "object" ? value.pipeItems : defaults.pipeItems,
    manualItems: Array.isArray(value.manualItems) ? value.manualItems : [],
    sparepartItems: Array.isArray(value.sparepartItems) ? value.sparepartItems : [],
    otherServiceItems: Array.isArray(value.otherServiceItems) ? value.otherServiceItems : [],
    cleaningGroups: Array.isArray(value.cleaningGroups) && value.cleaningGroups.length ? value.cleaningGroups : defaults.cleaningGroups,
    cleaningManualItems: Array.isArray(value.cleaningManualItems) ? value.cleaningManualItems : [],
  };
}

function Button({ children, onClick, active, disabled }) {
  return <button type="button" onClick={onClick} disabled={disabled} style={{ border: `1px solid ${active ? cs.accent : cs.border}`, background: active ? `${cs.accent}20` : cs.card, color: active ? cs.accent : cs.text, borderRadius: 9, padding: "8px 12px", fontWeight: active ? 800 : 600, cursor: disabled ? "wait" : "pointer", opacity: disabled ? 0.6 : 1 }}>{children}</button>;
}

function ManualEstimateItems({ items, onChange, inputStyle, labelStyle, title = "Item Manual", description = "Tambahkan material atau jasa lainnya. Subtotal = jumlah × harga satuan, tanpa dikalikan jumlah unit AC.", placeholder = "Contoh: Jasa bobok tembok", addLabel = "＋ Tambah Item Manual" }) {
  const updateManualItem = (id, field, value) => onChange(rows => rows.map(item => item.id === id ? { ...item, [field]: value } : item));
  return (
        <section aria-label={title} style={{ display: "grid", gap: 10, borderTop: `1px solid ${cs.border}`, paddingTop: 12 }}>
          <strong style={{ color: cs.text, fontSize: 12 }}>{title}</strong>
          <div style={{ color: cs.muted, fontSize: 11 }}>{description}</div>
          {items.map((item, index) => {
            const error = manualEstimateItemError(item);
            return <div key={item.id} style={{ border: `1px solid ${cs.border}`, borderRadius: 9, padding: 10, display: "grid", gap: 8 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 8 }}>
                <label style={labelStyle}>Nama item {index + 1}<input style={inputStyle} value={item.label} onChange={e => updateManualItem(item.id, "label", e.target.value)} placeholder={placeholder} maxLength={200} /></label>
                <label style={labelStyle}>Jumlah<input type="number" min="0" step="any" style={inputStyle} value={item.qty} onChange={e => updateManualItem(item.id, "qty", e.target.value)} /></label>
                <label style={labelStyle}>Satuan<input style={inputStyle} value={item.unit} onChange={e => updateManualItem(item.id, "unit", e.target.value)} placeholder="pcs / m / titik / paket" maxLength={30} /></label>
                <label style={labelStyle}>Harga satuan (Rp)<input type="number" min="0" step="any" style={inputStyle} value={item.unitPrice} onChange={e => updateManualItem(item.id, "unitPrice", e.target.value)} placeholder="0" /></label>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <span style={{ color: cs.text, fontSize: 12 }}>Subtotal: <b>{error ? "—" : money(Number(item.qty) * Number(item.unitPrice))}</b></span>
                <Button onClick={() => onChange(items => items.filter(row => row.id !== item.id))}>Hapus item {index + 1}</Button>
              </div>
              {error && <div style={{ color: cs.muted, fontSize: 11 }}>{error} Item belum masuk total. Lengkapi atau hapus sebelum mengunduh.</div>}
            </div>;
          })}
          <div><Button onClick={() => onChange(items => [...items, { id: crypto.randomUUID(), label: "", qty: 1, unit: "pcs", unitPrice: "" }])}>{addLabel}</Button></div>
        </section>
  );
}

export default function QuickEstimateView({ showNotif, supabase, currentUser }) {
  const [mode, setMode] = useState("install");
  const [workType, setWorkType] = useState("new");
  const [groups, setGroups] = useState([initialGroup()]);
  const [installManualItems, setInstallManualItems] = useState([]);
  const [pipeUnits, setPipeUnits] = useState(1);
  const [pipeItems, setPipeItems] = useState(initialPipeItems);
  const [manualItems, setManualItems] = useState([]);
  const [sparepartItems, setSparepartItems] = useState([]);
  const [sparepartNotes, setSparepartNotes] = useState(QUICK_ESTIMATE_SPAREPART_TERMS);
  const [otherServiceItems, setOtherServiceItems] = useState([]);
  const [otherServiceNotes, setOtherServiceNotes] = useState(QUICK_ESTIMATE_OTHER_SERVICE_TERMS);
  const [cleaningGroups, setCleaningGroups] = useState([initialCleaningGroup()]);
  const [cleaningManualItems, setCleaningManualItems] = useState([]);
  const [cleaningNotes, setCleaningNotes] = useState(QUICK_ESTIMATE_CLEANING_TERMS);
  const [customer, setCustomer] = useState("");
  const [address, setAddress] = useState("");
  const [date, setDate] = useState(today());
  const [exporting, setExporting] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [saveStatus, setSaveStatus] = useState("idle");
  const [saveMethod, setSaveMethod] = useState("auto");
  const [saveError, setSaveError] = useState("");
  const [activeHistoryId, setActiveHistoryId] = useState(null);
  const cardRef = useRef(null);
  const activeIdRef = useRef(null);
  const activeIdsByModeRef = useRef({});
  const draftsByModeRef = useRef({});
  const revisionsRef = useRef({});
  const modeRef = useRef(mode);
  const lastSnapshotRef = useRef(null);
  const pendingSaveRef = useRef(null);
  const saveTimerRef = useRef(null);
  const saveQueueRef = useRef(Promise.resolve(true));
  const saveVersionRef = useRef(0);
  const historyRequestRef = useRef(0);
  const snapshot = useMemo(() => ({
    mode, workType, groups, installManualItems, pipeUnits, pipeItems, manualItems,
    sparepartItems, sparepartNotes, otherServiceItems, otherServiceNotes,
    cleaningGroups, cleaningManualItems, cleaningNotes, customer, address, date,
  }), [mode, workType, groups, installManualItems, pipeUnits, pipeItems, manualItems, sparepartItems, sparepartNotes, otherServiceItems, otherServiceNotes, cleaningGroups, cleaningManualItems, cleaningNotes, customer, address, date]);
  const snapshotString = JSON.stringify(snapshot);

  useEffect(() => {
    if (!supabase || !currentUser?.id) return;
    const request = ++historyRequestRef.current;
    setHistoryLoading(true);
    setHistoryError("");
    supabase.from("quick_estimate_history")
      .select("id,category,customer_name,payload,revision,created_at,updated_at")
      .eq("user_id", currentUser.id).eq("category", mode)
      .order("updated_at", { ascending: false }).limit(5)
      .then(({ data, error }) => {
        if (request !== historyRequestRef.current) return;
        if (error) { setHistoryError("Riwayat belum dapat dibuka. Periksa koneksi atau migrasi database."); setHistory([]); }
        else setHistory(data || []);
        setHistoryLoading(false);
      }).catch(() => {
        if (request !== historyRequestRef.current) return;
        setHistoryError("Riwayat belum dapat dibuka. Periksa koneksi atau migrasi database.");
        setHistory([]); setHistoryLoading(false);
      });
    return () => { historyRequestRef.current++; };
  }, [supabase, currentUser?.id, mode]);

  const queueSave = ({ id, category, payload, version, manual = false }) => {
    const job = saveQueueRef.current.catch(() => false).then(async () => {
      const customer_name = String(payload.customer || "").slice(0, 200);
      const knownRevision = revisionsRef.current[id];
      const { data, error } = knownRevision
        ? await supabase.from("quick_estimate_history")
          .update({ customer_name, payload })
          .eq("id", id).eq("user_id", currentUser.id).eq("revision", knownRevision)
          .select("id,category,customer_name,payload,revision,created_at,updated_at").maybeSingle()
        : await supabase.from("quick_estimate_history")
          .insert({ id, user_id: currentUser.id, category, customer_name, payload })
          .select("id,category,customer_name,payload,revision,created_at,updated_at").single();
      if (error) throw error;
      if (!data) throw new Error("Penawaran telah berubah di perangkat lain. Salin revisi ini sebagai penawaran baru agar tidak menimpa versi terbaru.");
      revisionsRef.current[id] = data.revision;
      if (modeRef.current === category) setHistory(rows => [data, ...rows.filter(row => row.id !== id)].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 5));
      if (activeIdRef.current === id && saveVersionRef.current === version) {
        setSaveStatus("saved"); setSaveMethod(manual ? "manual" : "auto"); setSaveError("");
      }
      return true;
    }).catch(error => {
      const message = error.message?.startsWith("Penawaran telah berubah")
        ? error.message : "Riwayat belum tersimpan. Periksa koneksi atau hubungi admin aplikasi.";
      if (activeIdRef.current === id) { setSaveStatus("error"); setSaveError(message); }
      showNotif?.(message);
      return false;
    });
    saveQueueRef.current = job;
    return job;
  };

  useEffect(() => {
    if (snapshotString === lastSnapshotRef.current) return;
    const previousMode = lastSnapshotRef.current ? JSON.parse(lastSnapshotRef.current).mode : null;
    lastSnapshotRef.current = snapshotString;
    modeRef.current = mode;
    if (previousMode === null || previousMode !== mode || !supabase || !currentUser?.id) return;
    draftsByModeRef.current[mode] = snapshot;
    const id = activeIdRef.current || crypto.randomUUID();
    activeIdRef.current = id;
    activeIdsByModeRef.current[mode] = id;
    setActiveHistoryId(id);
    setSaveStatus("saving");
    setSaveMethod("auto");
    setSaveError("");
    const version = ++saveVersionRef.current;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    pendingSaveRef.current = () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      pendingSaveRef.current = null;
      return queueSave({ id, category: mode, payload: snapshot, version });
    };
    saveTimerRef.current = setTimeout(() => pendingSaveRef.current?.(), 650);
  }, [snapshotString, mode, supabase, currentUser?.id]);

  useEffect(() => () => { pendingSaveRef.current?.(); }, []);

  const flushSave = async () => {
    if (pendingSaveRef.current) return pendingSaveRef.current();
    return saveQueueRef.current;
  };
  const saveNow = async () => {
    if (!supabase || !currentUser?.id) return;
    if (saveStatus === "error" && saveError.startsWith("Penawaran telah berubah")) {
      showNotif?.(saveError);
      return;
    }
    if (pendingSaveRef.current || saveStatus === "saving") {
      const requestedVersion = saveVersionRef.current;
      setSaveMethod("manual");
      const saved = await flushSave();
      if (saved && requestedVersion === saveVersionRef.current) {
        setSaveMethod("manual"); showNotif?.("✅ Penawaran tersimpan dalam riwayat.");
      }
      return;
    }
    if (activeIdRef.current && saveStatus === "saved" && lastSnapshotRef.current === snapshotString) {
      setSaveMethod("manual"); showNotif?.("✅ Penawaran sudah tersimpan dalam riwayat.");
      return;
    }
    const id = activeIdRef.current || crypto.randomUUID();
    activeIdRef.current = id;
    activeIdsByModeRef.current[mode] = id;
    draftsByModeRef.current[mode] = snapshot;
    lastSnapshotRef.current = snapshotString;
    setActiveHistoryId(id); setSaveStatus("saving"); setSaveMethod("manual"); setSaveError("");
    const version = ++saveVersionRef.current;
    const saved = await queueSave({ id, category: mode, payload: snapshot, version, manual: true });
    if (saved && version === saveVersionRef.current) showNotif?.("✅ Penawaran tersimpan dalam riwayat.");
  };
  const applySnapshot = (value) => {
    lastSnapshotRef.current = JSON.stringify(value);
    modeRef.current = value.mode;
    setMode(value.mode); setWorkType(value.workType); setGroups(value.groups);
    setInstallManualItems(value.installManualItems); setPipeUnits(value.pipeUnits); setPipeItems(value.pipeItems);
    setManualItems(value.manualItems); setSparepartItems(value.sparepartItems); setSparepartNotes(value.sparepartNotes);
    setOtherServiceItems(value.otherServiceItems); setOtherServiceNotes(value.otherServiceNotes);
    setCleaningGroups(value.cleaningGroups); setCleaningManualItems(value.cleaningManualItems); setCleaningNotes(value.cleaningNotes);
    setCustomer(value.customer); setAddress(value.address); setDate(value.date);
  };
  const switchCategory = async (nextMode) => {
    if (nextMode === mode) return;
    if (!(await flushSave())) return;
    draftsByModeRef.current[mode] = snapshot;
    activeIdRef.current = activeIdsByModeRef.current[nextMode] || null;
    setActiveHistoryId(activeIdRef.current); setSaveStatus("idle"); setSaveError("");
    setHistory([]); setHistoryLoading(true);
    modeRef.current = nextMode;
    if (draftsByModeRef.current[nextMode]) applySnapshot(draftsByModeRef.current[nextMode]);
    else setMode(nextMode);
  };
  const openHistory = async (row, copy = false) => {
    if (!(await flushSave())) return;
    try {
      const value = restoreEstimate(row.payload, row.category);
      activeIdRef.current = copy ? crypto.randomUUID() : row.id;
      if (!copy) revisionsRef.current[row.id] = row.revision;
      activeIdsByModeRef.current[value.mode] = activeIdRef.current;
      draftsByModeRef.current[value.mode] = value;
      setActiveHistoryId(activeIdRef.current);
      setSaveStatus(copy ? "saving" : "saved"); setSaveError("");
      applySnapshot(value);
      if (copy) queueSave({ id: activeIdRef.current, category: value.mode, payload: value, version: ++saveVersionRef.current });
    } catch (error) { showNotif?.(`Gagal membuka penawaran: ${error.message}`); }
  };
  const resetEstimate = async () => {
    if (!(await flushSave())) return;
    activeIdRef.current = null; activeIdsByModeRef.current = {}; draftsByModeRef.current = {};
    setActiveHistoryId(null); setSaveStatus("idle"); setSaveError("");
    applySnapshot(emptyEstimate());
  };
  const saveFailedRevisionAsNew = () => {
    const id = crypto.randomUUID();
    activeIdRef.current = id;
    activeIdsByModeRef.current[mode] = id;
    setActiveHistoryId(id); setSaveStatus("saving"); setSaveError("");
    queueSave({ id, category: mode, payload: snapshot, version: ++saveVersionRef.current });
  };
  const isManualOffer = mode === "sparepart" || mode === "otherService" || mode === "cleaning";
  const estimate = useMemo(() => mode === "install"
    ? calculateInstallEstimate({ groups, workType, manualItems: installManualItems })
    : mode === "sparepart" ? calculateManualEstimate(sparepartItems)
      : mode === "otherService" ? calculateManualEstimate(otherServiceItems)
        : mode === "cleaning" ? calculateCleaningEstimate({ groups: cleaningGroups, manualItems: cleaningManualItems })
          : calculatePipeReplacementEstimate({ units: pipeUnits, selected: pipeItems, manualItems }), [mode, groups, workType, installManualItems, pipeUnits, pipeItems, manualItems, sparepartItems, otherServiceItems, cleaningGroups, cleaningManualItems]);
  const activeManualItems = mode === "sparepart" ? sparepartItems : mode === "otherService" ? otherServiceItems : mode === "cleaning" ? cleaningManualItems : mode === "pipe" ? manualItems : installManualItems;
  const hasInvalidManualItems = activeManualItems.some(item => manualEstimateItemError(item));
  const hasInvalidMixedGroups = mode === "install" && workType === "mixed" && groups.some(group => mixedInstallGroupError(group));
  const hasInvalidCleaningGroups = mode === "cleaning" && cleaningGroups.some(group => cleaningGroupError(group));
  const workLabel = mode === "sparepart" ? "Sparepart" : mode === "otherService" ? "Jasa Lain" : mode === "cleaning" ? "Service Cleaning AC Perusahaan" : mode === "pipe" ? "Pergantian Instalasi Pipa" : workType === "new" ? "Pasang AC Baru" : workType === "mixed" ? "Bongkar & Pasang Terpisah" : "Bongkar Pasang AC";

  const documentTitle = mode === "install" ? `Estimasi Penawaran ${workLabel}` : isManualOffer ? `Penawaran ${workLabel}` : `Estimasi ${workLabel}`;
  const notes = mode === "sparepart" ? sparepartNotes : mode === "cleaning" ? cleaningNotes : otherServiceNotes;
  const terms = isManualOffer ? estimateTermLines(notes) : quickEstimateTermsFor(mode, workType);
  const footer = isManualOffer ? "Penawaran awal sesuai rincian item di atas, di luar quotation resmi AClean." : "Estimasi awal — harga final setelah survei teknisi dan persetujuan customer.";
  const updateGroup = (index, key, value) => setGroups(rows => rows.map((row, i) => i === index ? { ...row, [key]: value } : row));
  const switchToMixed = () => {
    setGroups(rows => rows.map(group => ({
      ...group,
      removeQty: group.removeQty ?? (workType === "move" ? group.qty : 0),
      installQty: group.installQty ?? group.qty,
      installKind: group.installKind ?? (workType === "move" ? "reinstall" : "new"),
    })));
    setWorkType("mixed");
  };
  const setPipeItem = (key, field, value) => setPipeItems(prev => ({ ...prev, [key]: { ...prev[key], [field]: value } }));
  const makePdf = async () => {
    if (hasInvalidManualItems) { showNotif?.("Lengkapi atau hapus item manual yang belum valid sebelum mengunduh."); return; }
    if (hasInvalidMixedGroups) { showNotif?.("Periksa QTY bongkar/pasang dan jenis pasang pada setiap tipe AC."); return; }
    if (hasInvalidCleaningGroups) { showNotif?.("Lengkapi tipe AC, jumlah unit, dan harga per unit Cleaning."); return; }
    if (!estimate.rows.length) { showNotif?.("Tambahkan jumlah atau material terlebih dahulu."); return; }
    setExporting(true);
    try {
      const [{ pdf }, { default: PDF }] = await Promise.all([
        import("@react-pdf/renderer"), import("../components/QuickEstimatePDF.jsx"),
      ]);
      const blob = await pdf(createElement(PDF, { estimate, customer, address, date, workLabel, documentTitle, terms, footer, isManualOffer })).toBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `Estimasi_AClean_${(customer || "Pelanggan").trim().replace(/[^\p{L}\p{N}-]+/gu, "_")}.pdf`;
      link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { showNotif?.(`Gagal membuat PDF: ${error.message}`); }
    finally { setExporting(false); }
  };
  const makeJpeg = async () => {
    if (hasInvalidManualItems) { showNotif?.("Lengkapi atau hapus item manual yang belum valid sebelum mengunduh."); return; }
    if (hasInvalidMixedGroups) { showNotif?.("Periksa QTY bongkar/pasang dan jenis pasang pada setiap tipe AC."); return; }
    if (hasInvalidCleaningGroups) { showNotif?.("Lengkapi tipe AC, jumlah unit, dan harga per unit Cleaning."); return; }
    if (!estimate.rows.length) { showNotif?.("Tambahkan item terlebih dahulu."); return; }
    if (!cardRef.current) return;
    setExporting(true);
    try {
      const { default: html2canvas } = await import("html2canvas");
      const canvas = await html2canvas(cardRef.current, { scale: 2, backgroundColor: "#ffffff", useCORS: true, windowWidth: 1100, onclone: (_document, element) => { element.style.width = "900px"; element.style.maxWidth = "none"; element.style.boxSizing = "border-box"; } });
      const link = document.createElement("a");
      link.download = `Estimasi_AClean_${(customer || "Pelanggan").trim().replace(/[^\p{L}\p{N}-]+/gu, "_")}.jpg`;
      link.href = canvas.toDataURL("image/jpeg", 0.94); link.click();
    } catch (error) { showNotif?.(`Gagal membuat JPEG: ${error.message}`); }
    finally { setExporting(false); }
  };

  const inputStyle = { width: "100%", boxSizing: "border-box", background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 8, color: cs.text, padding: "9px 10px", fontSize: 13 };
  const labelStyle = { display: "grid", gap: 5, color: cs.muted, fontSize: 11, fontWeight: 700 };
  const panelStyle = { background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 12, padding: 14 };
  const Check = ({ checked, onChange, children }) => <label style={{ display: "flex", alignItems: "center", gap: 8, color: cs.text, fontSize: 12, cursor: "pointer" }}><input type="checkbox" checked={checked} onChange={onChange} />{children}</label>;

  return <div style={{ display: "grid", gap: 14 }}>
    <div style={{ ...panelStyle, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
      <div><div style={{ fontWeight: 800, color: cs.text, fontSize: 16 }}>⚡ {mode === "install" ? documentTitle : "Estimasi Cepat"}</div><div style={{ color: cs.muted, fontSize: 12, marginTop: 3 }}>Hitung jasa dan material untuk penawaran awal tanpa membuat quotation resmi.</div></div>
      <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
        <Button active={mode === "install"} onClick={() => switchCategory("install")}>Pasang & Bongkar Pasang</Button>
        <Button active={mode === "pipe"} onClick={() => switchCategory("pipe")}>Ganti Instalasi Pipa</Button>
        <Button active={mode === "sparepart"} onClick={() => switchCategory("sparepart")}>Sparepart</Button>
        <Button active={mode === "otherService" || mode === "cleaning"} onClick={() => switchCategory("otherService")}>Jasa Lain</Button>
      </div>
    </div>

    {(mode === "otherService" || mode === "cleaning") && <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
      <Button active={mode === "otherService"} onClick={() => switchCategory("otherService")}>Jasa Lain (Umum)</Button>
      <Button active={mode === "cleaning"} onClick={() => switchCategory("cleaning")}>Service Cleaning Perusahaan</Button>
    </div>}

    {supabase && currentUser?.id && <section aria-label="Riwayat Estimasi Cepat" style={{ ...panelStyle, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div><strong style={{ color: cs.text, fontSize: 13 }}>Riwayat penawaran</strong><div style={{ color: cs.muted, fontSize: 11, marginTop: 3 }}>Lima penawaran terbaru untuk kategori ini, tersimpan dalam akun Anda. Simpan otomatis tetap aktif; tombol ini menyimpan sekarang.</div></div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Button onClick={saveNow}>💾 {activeHistoryId ? "Simpan revisi" : "Simpan penawaran"}</Button>
          <span role="status" style={{ color: saveStatus === "error" ? cs.red : cs.muted, fontSize: 11 }}>{saveStatus === "saving" ? saveMethod === "manual" ? "Menyimpan…" : "Menyimpan otomatis…" : saveStatus === "saved" ? saveMethod === "manual" ? "Tersimpan dalam riwayat" : "Tersimpan otomatis" : saveStatus === "error" ? "Gagal menyimpan" : "Belum disimpan"}</span>
        </div>
      </div>
      {saveStatus === "error" && <div role="alert" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", color: cs.red, fontSize: 11 }}>{saveError}<Button onClick={saveFailedRevisionAsNew}>Simpan revisi sebagai baru</Button></div>}
      {historyError && <div role="alert" style={{ color: cs.red, fontSize: 11 }}>{historyError}</div>}
      {historyLoading ? <div style={{ color: cs.muted, fontSize: 11 }}>Memuat riwayat…</div> : history.length ? history.map(row => <div key={row.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", borderTop: `1px solid ${cs.border}`, paddingTop: 8 }}>
        <div style={{ minWidth: 180, flex: "1 1 180px" }}><strong style={{ color: cs.text, fontSize: 12 }}>{row.customer_name?.trim() || "Tanpa nama customer"}</strong><div style={{ color: cs.muted, fontSize: 11 }}>{new Date(row.updated_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" })}{activeHistoryId === row.id ? " · Sedang diedit" : ""}</div></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><Button onClick={() => openHistory(row)}>Buka & edit</Button><Button onClick={() => openHistory(row, true)}>Salin jadi baru</Button></div>
      </div>) : !historyError && <div style={{ color: cs.muted, fontSize: 11 }}>Belum ada penawaran tersimpan pada kategori ini.</div>}
    </section>}

    <div style={{ ...panelStyle, display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 10 }}>
      <label style={labelStyle}>{mode === "cleaning" ? "Nama perusahaan / customer" : "Nama customer"}<input style={inputStyle} value={customer} onChange={e => setCustomer(e.target.value)} placeholder={mode === "cleaning" ? "Nama perusahaan" : "Nama customer"} /></label>
      <label style={labelStyle}>Tanggal<input style={inputStyle} type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label style={{ ...labelStyle, gridColumn: "1 / -1" }}>Alamat / lokasi<input style={inputStyle} value={address} onChange={e => setAddress(e.target.value)} placeholder="Alamat lokasi pekerjaan (opsional)" /></label>
    </div>

    {mode === "install" ? <>
      <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
        <Button active={workType === "new"} onClick={() => setWorkType("new")}>Pasang AC Baru</Button>
        <Button active={workType === "move"} onClick={() => setWorkType("move")}>Bongkar Pasang AC</Button>
        <Button active={workType === "mixed"} onClick={switchToMixed}>Bongkar & Pasang Terpisah</Button>
      </div>
      {workType === "mixed" && <div style={{ color: cs.muted, fontSize: 12 }}>Isi QTY bongkar dan pasang sendiri untuk tiap ukuran AC. Material, vacuum, breket, duct tape, dan Freon hanya mengikuti QTY pasang.</div>}
      {groups.map((group, index) => <section key={index} style={{ ...panelStyle, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", flex: "1 1 260px" }}>
            <strong style={{ color: cs.text, whiteSpace: "nowrap" }}>Tipe AC #{index + 1}</strong>
            <input aria-label={`Nama unit AC #${index + 1}`} value={group.name ?? ""} onChange={e => updateGroup(index, "name", e.target.value)} placeholder={`Contoh: Ruang Tamu (AC#${index + 1})`} maxLength={80} style={{ ...inputStyle, width: "min(100%, 270px)" }} />
          </div>
          {groups.length > 1 && <Button onClick={() => setGroups(rows => rows.filter((_, i) => i !== index))}>Hapus tipe</Button>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10 }}>
          <label style={labelStyle}>Ukuran AC (PK)<select value={group.pk} style={inputStyle} onChange={e => updateGroup(index, "pk", e.target.value)}>{["0.5", "0.75", "1", "1.5", "2", "2.5"].map(pk => <option key={pk} value={pk}>{pk} PK</option>)}</select></label>
          {workType === "mixed" ? <>
            <label style={labelStyle}>QTY bongkar<input type="number" min="0" step="1" value={group.removeQty ?? 0} style={inputStyle} onChange={e => updateGroup(index, "removeQty", e.target.value)} /></label>
            <label style={labelStyle}>QTY pasang<input type="number" min="0" step="1" value={group.installQty ?? 0} style={inputStyle} onChange={e => updateGroup(index, "installQty", e.target.value)} /></label>
            <label style={labelStyle}>Jenis pasang<select value={group.installKind || "reinstall"} style={inputStyle} disabled={Number(group.installQty) === 0} onChange={e => updateGroup(index, "installKind", e.target.value)}><option value="reinstall">Pasang kembali (Indoor + Outdoor)</option><option value="new">Pasang AC baru</option></select></label>
          </> : <label style={labelStyle}>Jumlah unit<input type="number" min="1" step="1" value={group.qty} style={inputStyle} onChange={e => updateGroup(index, "qty", e.target.value)} /></label>}
          <label style={labelStyle}>Panjang pipa / unit (m)<input type="number" min="0" value={group.pipeMeters} style={inputStyle} onChange={e => setGroups(rows => rows.map((row, i) => i === index ? { ...row, pipeMeters: e.target.value, ...(row.cableAuto ? { cableMeters: Number(e.target.value || 0) + 1 } : {}) } : row))} /></label>
          <label style={labelStyle}>Panjang kabel / unit (m)<input type="number" min="0" value={group.cableMeters} style={inputStyle} onChange={e => setGroups(rows => rows.map((row, i) => i === index ? { ...row, cableMeters: e.target.value, cableAuto: false } : row))} /></label>
        </div>
        {workType === "mixed" && mixedInstallGroupError(group) && <div role="status" style={{ color: cs.yellow, fontSize: 11 }}>{mixedInstallGroupError(group)}</div>}
        {<>
          <div style={{ color: cs.muted, fontSize: 11 }}>Default kabel otomatis = pipa + 1 m. {group.cableAuto ? "Panjang kabel ikut berubah." : <button type="button" onClick={() => setGroups(rows => rows.map((row, i) => i === index ? { ...row, cableMeters: Number(row.pipeMeters || 0) + 1, cableAuto: true } : row))} style={{ padding: 0, border: 0, background: "none", color: cs.accent, cursor: "pointer" }}>Atur otomatis</button>} Jika kabel/pipa lama dipakai kembali, hilangkan centang. Tarif pipa mengikuti PK: 1 PK Rp150.000/m, 2 PK Rp170.000/m, 2,5 PK Rp240.000/m, 3 PK Rp280.000/m.</div>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            <Check checked={group.usePipe} onChange={e => updateGroup(index, "usePipe", e.target.checked)}>Material pipa dihitung sesuai panjang</Check>
            <Check checked={group.useCable} onChange={e => updateGroup(index, "useCable", e.target.checked)}>Kabel listrik</Check>
            <Check checked={group.vacuum} onChange={e => updateGroup(index, "vacuum", e.target.checked)}>Jasa vacum · {money(QUICK_ESTIMATE_PRICES.vacuum)}</Check>
            <Check checked={group.bracket} onChange={e => updateGroup(index, "bracket", e.target.checked)}>Breket + dinabolt · {money(QUICK_ESTIMATE_PRICES.bracket)}</Check>
            <Check checked={group.ductTape} onChange={e => updateGroup(index, "ductTape", e.target.checked)}>Duct tape · {money(QUICK_ESTIMATE_PRICES.ductTape)}</Check>
          </div>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            <Check checked={!!group.freonTopup} onChange={e => updateGroup(index, "freonTopup", e.target.checked)}>Penambahan Freon · {money(installTier(group.pk).freon)}</Check>
            <Check checked={!!group.freonFlush} onChange={e => updateGroup(index, "freonFlush", e.target.checked)}>Kuras Vacum Freon · {money(installTier(group.pk).flush)}</Check>
          </div>
        </>}
      </section>)}
      <Button onClick={() => setGroups(rows => [...rows, workType === "mixed" ? { ...initialGroup(), removeQty: 0, installQty: 1, installKind: "reinstall" } : initialGroup()])}>＋ Tambah Tipe AC</Button>
      <ManualEstimateItems items={installManualItems} onChange={setInstallManualItems} inputStyle={inputStyle} labelStyle={labelStyle} />
      <div style={{ color: cs.muted, fontSize: 11 }}>Untuk tipe cassette, standing, atau split duct, harga memerlukan konsultasi/survei lokasi.</div>
    </> : mode === "pipe" ? <>
      <div style={{ ...panelStyle, display: "grid", gap: 12 }}>
        <label style={{ ...labelStyle, maxWidth: 230 }}>Jumlah unit AC<input type="number" min="1" step="1" value={pipeUnits} style={inputStyle} onChange={e => setPipeUnits(e.target.value)} /></label>
        <div style={{ color: cs.text, fontSize: 13 }}>Jasa Instalasi Pipa AC selalu termasuk · {money(QUICK_ESTIMATE_PRICES.pipeService)} / unit</div>
        {[["Pipa AC", ["pipe1", "pipe2", "pipe25", "pipe3"]], ["Kabel Listrik", ["cable15", "cable25"]], ["Duct Tape", ["ductGlue", "ductNoGlue"]], ["Material Lain", ["flexDrain", "bracket", "armaflex", "pipeInsulation"]]].map(([title, ids]) => <div key={title} style={{ display: "grid", gap: 8 }}>
          <strong style={{ color: cs.text, fontSize: 12 }}>{title}</strong>
          {ids.map(id => { const item = PIPE_REPLACEMENT_ITEMS.find(row => row.id === id); const value = pipeItems[id] || { enabled: false, qty: "" }; return <div key={id} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", alignItems: "center", gap: 8 }}>
            <Check checked={!!value.enabled} onChange={e => setPipeItem(id, "enabled", e.target.checked)}>{item.label} · {money(item.price)}/{item.unit}</Check>
            <input aria-label={`Jumlah ${item.label}`} type="number" min="0" value={value.qty} placeholder={item.unit} style={inputStyle} onChange={e => setPipeItem(id, "qty", e.target.value)} />
            <span style={{ color: cs.muted, fontSize: 11 }}>{money(Number(value.qty || 0) * (value.enabled ? item.price : 0))}</span>
          </div>; })}
        </div>)}
        <ManualEstimateItems items={manualItems} onChange={setManualItems} inputStyle={inputStyle} labelStyle={labelStyle} />
        <div style={{ display: "grid", gap: 8 }}><strong style={{ color: cs.text, fontSize: 12 }}>Freon (opsional)</strong>
          {[["smallTopup", "Penambahan Freon AC 0,5–1,5 PK", 500000], ["smallFlush", "Kuras Vacum Freon AC 0,5–1,5 PK", 650000], ["largeTopup", "Penambahan Freon AC 2–2,5 PK", 1000000], ["largeFlush", "Kuras Vacum Freon AC 2–2,5 PK", 1150000]].map(([key, label, price]) => {
            const selected = (pipeItems.freon || []).includes(key);
            const qty = pipeItems.freonQty?.[key] ?? 1;
            return <div key={key} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", alignItems: "center", gap: 8 }}>
              <Check checked={selected} onChange={e => setPipeItems(prev => ({ ...prev, freon: e.target.checked ? [...(prev.freon || []), key] : (prev.freon || []).filter(value => value !== key) }))}>{label} · {money(price)}</Check>
              {selected && <label style={{ ...labelStyle, maxWidth: 150 }}>QTY Freon<input aria-label={`QTY Freon ${label}`} type="number" min="1" step="1" value={qty} style={inputStyle}
                onChange={e => setPipeItems(prev => ({ ...prev, freonQty: { ...prev.freonQty, [key]: Math.max(1, Math.trunc(Number(e.target.value) || 1)) } }))} /></label>}
              {selected && <span style={{ color: cs.muted, fontSize: 11 }}>{money(Math.max(1, Math.trunc(Number(qty) || 1)) * price)}</span>}
            </div>;
          })}
        </div>
      </div>
    </> : mode === "cleaning" ? <div style={{ display: "grid", gap: 12 }}>
      <div style={{ color: cs.muted, fontSize: 12 }}>Rincikan unit AC per tipe atau lokasi perusahaan. Isi tarif cleaning yang disepakati untuk tiap unit; jumlah unit dikalikan harga per unit.</div>
      {cleaningGroups.map((group, index) => <section key={index} style={{ ...panelStyle, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ color: cs.text }}>Kelompok AC #{index + 1}</strong>
          {cleaningGroups.length > 1 && <Button onClick={() => setCleaningGroups(rows => rows.filter((_, i) => i !== index))}>Hapus kelompok</Button>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(175px,1fr))", gap: 10 }}>
          <label style={labelStyle}>Nama area / kelompok (opsional)<input aria-label={`Nama area cleaning #${index + 1}`} style={inputStyle} value={group.name ?? ""} onChange={e => setCleaningGroups(rows => rows.map((row, i) => i === index ? { ...row, name: e.target.value } : row))} placeholder="Contoh: Lantai 2 - Ruang Meeting" maxLength={80} /></label>
          <label style={labelStyle}>Tipe AC<select aria-label={`Tipe AC cleaning #${index + 1}`} style={inputStyle} value={group.acType} onChange={e => setCleaningGroups(rows => rows.map((row, i) => i === index ? { ...row, acType: e.target.value } : row))}>{CLEANING_AC_TYPES.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
          <label style={labelStyle}>Jenis cleaning<select aria-label={`Jenis cleaning #${index + 1}`} style={inputStyle} value={group.service} onChange={e => setCleaningGroups(rows => rows.map((row, i) => i === index ? { ...row, service: e.target.value } : row))}>{CLEANING_SERVICES.map(service => <option key={service.id} value={service.id}>{service.label}</option>)}</select></label>
          <label style={labelStyle}>Jumlah unit<input aria-label={`Jumlah unit cleaning #${index + 1}`} type="number" min="1" step="1" style={inputStyle} value={group.qty} onChange={e => setCleaningGroups(rows => rows.map((row, i) => i === index ? { ...row, qty: e.target.value } : row))} /></label>
          <label style={labelStyle}>Harga per unit (Rp)<input aria-label={`Harga per unit cleaning #${index + 1}`} type="number" min="0" step="1" style={inputStyle} value={group.unitPrice} onChange={e => setCleaningGroups(rows => rows.map((row, i) => i === index ? { ...row, unitPrice: e.target.value } : row))} placeholder="Isi harga penawaran" /></label>
        </div>
        <div style={{ color: cleaningGroupError(group) ? cs.muted : cs.text, fontSize: 12 }}>{cleaningGroupError(group) || <>Subtotal kelompok: <b>{money(Number(group.qty) * Number(group.unitPrice))}</b></>}</div>
      </section>)}
      <div><Button onClick={() => setCleaningGroups(rows => [...rows, initialCleaningGroup()])}>＋ Tambah Kelompok AC</Button></div>
      <div style={panelStyle}><ManualEstimateItems items={cleaningManualItems} onChange={setCleaningManualItems} inputStyle={inputStyle} labelStyle={labelStyle} placeholder="Contoh: Chemical tambahan / transport" /></div>
      <div style={panelStyle}><label style={labelStyle}>Ketentuan & catatan (opsional)<textarea rows={10} style={{ ...inputStyle, resize: "vertical" }} value={cleaningNotes} onChange={e => setCleaningNotes(e.target.value)} placeholder="Ketentuan service cleaning perusahaan; tercetak di PDF/JPEG." /></label></div>
    </div> : <div style={{ ...panelStyle, display: "grid", gap: 14 }}>
      <ManualEstimateItems items={mode === "sparepart" ? sparepartItems : otherServiceItems} onChange={mode === "sparepart" ? setSparepartItems : setOtherServiceItems} inputStyle={inputStyle} labelStyle={labelStyle}
        title={documentTitle} description={mode === "sparepart" ? "Ketik nama atau spesifikasi sparepart, jumlah, satuan, dan harga satuan. Total mengikuti item yang Anda masukkan." : "Ketik ducting atau pekerjaan lain, jumlah, satuan, dan harga satuan. Total mengikuti item yang Anda masukkan tanpa tarif otomatis."}
        placeholder={mode === "sparepart" ? "Contoh: Kapasitor 35 µF merek ..." : "Contoh: Pembuatan ducting galvanis"} addLabel={mode === "sparepart" ? "＋ Tambah Sparepart" : "＋ Tambah Jasa Lain"} />
      <label style={labelStyle}>Ketentuan & catatan (opsional)
        <textarea rows={mode === "sparepart" ? 14 : 10} style={{ ...inputStyle, resize: "vertical" }} value={notes} onChange={e => (mode === "sparepart" ? setSparepartNotes : setOtherServiceNotes)(e.target.value)}
          placeholder="Ketik ketentuan penawaran, garansi, atau keterangan lain. Isi ini ikut tercetak di PDF/JPEG." />
      </label>
    </div>}

    <section ref={cardRef} style={{ background: "#fff", color: "#172033", border: "1px solid #dbe2ea", borderRadius: 14, padding: 18, display: "grid", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", borderBottom: "2px solid #315ba8", paddingBottom: 12 }}>
        <div>
          <div style={{ color: "#315ba8", fontWeight: 900, fontSize: 26, lineHeight: 1.1 }}>AClean Service</div>
          <div style={{ color: "#334155", fontWeight: 700, fontSize: 12, marginTop: 3 }}>Profesional Air Conditioning Service</div>
          <div style={{ color: "#64748b", fontSize: 11, marginTop: 4 }}>Estimasi biaya · 0812-8989-8937 · aclean.id</div>
          <div style={{ color: "#475569", fontSize: 11, marginTop: 4 }}>Payment : <strong style={{ color: "#172033" }}>BCA 8830883011</strong> - <strong style={{ color: "#172033" }}>Malda Retta</strong></div>
        </div>
        <div style={{ textAlign: "right", color: "#64748b", fontSize: 11 }}>{mode === "install" || isManualOffer ? documentTitle.toLocaleUpperCase("id-ID") : "ESTIMASI CEPAT"}<br />{date}</div>
      </div>
      <div><div style={{ fontSize: 16, fontWeight: 800 }}>{documentTitle}</div><div style={{ marginTop: 5, fontSize: 12 }}>Customer: <b>{customer || "—"}</b>{address && <> · Lokasi: {address}</>}</div></div>
      <div style={{ overflowX: "auto" }}><table style={{ width: "100%", minWidth: 640, tableLayout: "fixed", overflowWrap: "anywhere", borderCollapse: "collapse", fontSize: 11 }}><thead><tr style={{ background: "#eff2fa", textAlign: "left" }}>{["Rincian pekerjaan", "Jumlah", "Harga satuan", "Subtotal"].map((label, index) => <th key={label} style={{ padding: 8, width: label === "Rincian pekerjaan" ? "44%" : label === "Jumlah" ? "14%" : "21%", borderBottom: "1px solid #c1d0e8", borderRight: index < 3 ? "1px solid #cbd5e1" : undefined, fontSize: 13, fontWeight: 800 }}>{label}</th>)}</tr></thead><tbody>{estimate.rows.map((row, i) => <Fragment key={`${row.label}-${i}`}>
        {(mode === "install" || mode === "cleaning") && row.groupTitle && <tr data-estimate-group-heading="" style={{ background: row.groupOrder % 2 ? "#dcecff" : "#eaf4ff", color: "#204d73" }}>
          <td style={{ padding: "9px 11px", borderLeft: "3px solid #8bbce9", borderRight: "1px solid #cbd5e1", borderBottom: "1px solid #c6ddf5" }}><strong style={{ fontSize: 12 }}>{row.groupTitle}</strong></td>
          <td style={{ borderRight: "1px solid #cbd5e1", borderBottom: "1px solid #c6ddf5" }} />
          <td style={{ borderRight: "1px solid #cbd5e1", borderBottom: "1px solid #c6ddf5" }} />
          <td style={{ padding: "9px 11px", borderBottom: "1px solid #c6ddf5", textAlign: "right", whiteSpace: "nowrap", fontSize: 10, fontWeight: 700 }}>{row.groupDetail}</td>
        </tr>}
        <tr><td style={{ padding: 8, borderBottom: "1px solid #e2e8f0", borderRight: "1px solid #cbd5e1" }}>{row.label}</td><td style={{ padding: 8, borderBottom: "1px solid #e2e8f0", borderRight: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>{row.qty} {row.unit}</td><td style={{ padding: 8, borderBottom: "1px solid #e2e8f0", borderRight: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>{money(row.unitPrice)}</td><td style={{ padding: 8, borderBottom: "1px solid #e2e8f0", whiteSpace: "nowrap" }}>{money(row.total)}</td></tr>
      </Fragment>)}</tbody></table></div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderRadius: 9, padding: "12px 14px", background: "#eff2fa", color: "#315ba8", fontWeight: 900, fontSize: 16 }}><span>{isManualOffer ? "TOTAL PENAWARAN" : "PERKIRAAN TOTAL"}</span><span>{money(estimate.total)}</span></div>
      {terms.length > 0 && <div style={{ borderTop: "1px solid #dbe2ea", paddingTop: 8, display: "grid", gap: 5, fontSize: 10, lineHeight: 1.5, color: "#334155" }}>{terms.map((term, i) => { const { kind, spans } = estimateTermParts(term); return <div key={i} style={{ marginTop: kind === "section" ? 5 : 0, fontSize: kind === "title" ? 11 : 10, fontWeight: kind === "title" || (kind === "section" && !spans.some(span => span.bold)) ? 700 : 400, paddingLeft: kind === "bullet" ? 12 : 0 }}>{kind === "bullet" && "• "}{spans.map((span, j) => <span key={j} style={{ fontWeight: span.bold ? 700 : undefined, fontStyle: span.italic ? "italic" : undefined }}>{span.text}</span>)}</div>; })}</div>}
      <div style={{ textAlign: "center", color: "#64748b", borderTop: "1px solid #dbe2ea", paddingTop: 8, fontSize: 10 }}>{footer}</div>
    </section>
    {hasInvalidManualItems && <div role="status" style={{ color: cs.muted, fontSize: 12 }}>Lengkapi atau hapus item manual yang belum valid agar PDF/JPEG dapat diunduh.</div>}
    {hasInvalidMixedGroups && <div role="status" style={{ color: cs.yellow, fontSize: 12 }}>Periksa QTY bongkar/pasang dan jenis pasang pada setiap tipe AC sebelum mengunduh.</div>}
    {hasInvalidCleaningGroups && <div role="status" style={{ color: cs.muted, fontSize: 12 }}>Lengkapi tipe AC, jumlah unit, dan harga per unit Cleaning sebelum mengunduh.</div>}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><Button disabled={exporting || hasInvalidManualItems || hasInvalidMixedGroups || hasInvalidCleaningGroups || !estimate.rows.length} onClick={makePdf}>{exporting ? "Menyiapkan…" : "⬇ Unduh PDF"}</Button><Button disabled={exporting || hasInvalidManualItems || hasInvalidMixedGroups || hasInvalidCleaningGroups || !estimate.rows.length} onClick={makeJpeg}>{exporting ? "Menyiapkan…" : "⬇ Unduh JPEG"}</Button><Button onClick={resetEstimate}>Reset estimasi</Button></div>
    {!isManualOffer && <details style={{ ...panelStyle, color: cs.muted, fontSize: 11 }}><summary style={{ cursor: "pointer", color: cs.text, fontWeight: 700 }}>Rumus harga dan asumsi estimator</summary><p>Contoh referensi website untuk 1 unit pasang baru: jasa Rp400.000 + pipa 4 m × Rp150.000 + kabel 5 m × Rp35.000 + vacum Rp50.000 + breket Rp150.000 + duct tape Rp20.000 = Rp1.395.000.</p><p>Contoh pergantian pipa: jasa 1 unit Rp200.000 + pipa Hoda 1 PK 4 m Rp600.000 + kabel 3×1,5 4 m Rp140.000 + duct tape lem 1 pcs Rp20.000 = Rp960.000.</p></details>}
  </div>;
}
