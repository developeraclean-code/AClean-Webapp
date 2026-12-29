import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./KeepNotesView.css";
import { acquireKeepSharedStore, retainKeepSharedStore } from "../lib/keepSharedStore.js";
import { parseScheduleNoteGroup } from "../lib/scheduleNotePlanning.js";

const DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const teamsFor = (note, day) => note.teams?.[day] || [];
const noteText = note => [note.title, note.content, ...DAYS.flatMap(day => [day, note.dates?.[day] || "", note.days?.[day] || "", ...teamsFor(note, day).flatMap(team => [team.name, team.text])])].join("\n");
const formatDay = (note, day, oneTeam) => {
  const header = [day, note.dates?.[day]].filter(Boolean).join(", ");
  const teams = oneTeam ? [oneTeam] : teamsFor(note, day);
  const parts = [header, ...(!oneTeam && note.days?.[day] ? [note.days[day]] : []), ...teams.map(team => [team.name, team.text].filter(Boolean).join("\n"))];
  return parts.filter(Boolean).join("\n\n");
};
function matchLocations(note, query) {
  const q = query.trim().toLocaleLowerCase("id");
  if (!q) return [];
  const contains = value => (value || "").toLocaleLowerCase("id").includes(q);
  const matches = [];
  if (contains(note.title)) matches.push("Judul");
  if (contains(note.content)) matches.push("Catatan sebelumnya");
  for (const day of DAYS) {
    if ([day, note.dates?.[day], note.days?.[day]].some(contains)) matches.push(day);
    teamsFor(note, day).filter(team => contains(team.name) || contains(team.text)).forEach(team => matches.push(`${day} · ${team.name || "Tim"}`));
  }
  return matches;
}
const MONTHS = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"];
function parseDate(value) {
  const text = (value || "").trim().toLowerCase();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const written = /^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/.exec(text);
  let year, month, day;
  if (iso) [, year, month, day] = iso.map(Number);
  else if (written) { day = Number(written[1]); month = MONTHS.indexOf(written[2]) + 1; year = Number(written[3]); }
  else return null;
  if (!month) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}
function shiftAndFormat(date, amount) {
  const shifted = new Date(date.getTime());
  shifted.setUTCDate(shifted.getUTCDate() + amount);
  return `${shifted.getUTCDate()} ${MONTHS[shifted.getUTCMonth()]} ${shifted.getUTCFullYear()}`;
}
function Highlight({ text = "", query }) {
  const term = query.trim();
  if (!term) return text;
  const lower = text.toLocaleLowerCase("id");
  const find = term.toLocaleLowerCase("id");
  const parts = [];
  let start = 0;
  let index = lower.indexOf(find, start);
  while (index !== -1) {
    parts.push(<Fragment key={`text-${index}`}>{text.slice(start, index)}</Fragment>);
    parts.push(<mark className="keep-highlight" key={`mark-${index}`}>{text.slice(index, index + term.length)}</mark>);
    start = index + term.length;
    index = lower.indexOf(find, start);
  }
  parts.push(<Fragment key="tail">{text.slice(start)}</Fragment>);
  return parts;
}
function matchSnippet(note, query) {
  const term = query.trim().toLocaleLowerCase("id");
  if (!term) return "";
  const fields = [note.title, note.content, ...DAYS.flatMap(day => [day, note.dates?.[day], note.days?.[day], ...teamsFor(note, day).flatMap(team => [team.name, team.text])])];
  const match = fields.find(value => value && value.toLocaleLowerCase("id").includes(term));
  if (!match) return "";
  const index = match.toLocaleLowerCase("id").indexOf(term);
  const from = Math.max(0, index - 45);
  const to = Math.min(match.length, index + term.length + 65);
  return `${from ? "…" : ""}${match.slice(from, to)}${to < match.length ? "…" : ""}`;
}
const JOB_STATUSES = { tentative: "Belum pasti", scheduled: "Sudah dijadwalkan", done: "Selesai" };
const COLORS = ["slate", "blue", "green", "amber", "rose"];
const storageKey = user => `aclean_keep_preview_v1:${user?.id || user?.email || "local"}`;
function readNotes(key) {
  try { const data = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(data) ? data : []; }
  catch { return []; }
}

function savedDescription(info) {
  const date = info?.at ? new Date(info.at) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const time = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(date);
  return `${time} WIB${info.by ? ` · oleh ${info.by}` : ""}`;
}

function AutoGrowingTextarea({ value, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const resize = () => {
      element.style.height = "auto";
      element.style.height = `${element.scrollHeight}px`;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [value]);
  return <textarea {...props} ref={ref} value={value} />;
}

export default function KeepNotesView({ currentUser, supabase }) {
  const shared = Boolean(supabase);
  const storeRef = useRef(null);
  const storeScopeRef = useRef(null);
  const [sharedState, setSharedState] = useState({ ready: false, pending: 0, pendingIds: [], saved: {}, failures: [], loadError: "" });
  const key = storageKey(currentUser);
  const [notes, setNotes] = useState(() => shared ? [] : readNotes(key));
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("active");
  const [editing, setEditing] = useState(null);
  const [expandedDay, setExpandedDay] = useState(null);
  const [error, setError] = useState("");
  const [dateError, setDateError] = useState("");
  const [duplicateId, setDuplicateId] = useState(null);
  const [copyContent, setCopyContent] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [history, setHistory] = useState([]);
  const [planningPreview, setPlanningPreview] = useState(null);
  const capturedHistory = useRef(new Set());
  useEffect(() => {
    storeScopeRef.current = key;
    setEditing(null); setError("");
    if (!supabase) { setNotes(readNotes(key)); return undefined; }
    let active = true;
    const store = acquireKeepSharedStore(supabase, key);
    store.onChange = state => { if (active) { setNotes(state.notes); setSharedState(previous => ({ ...previous, pending: state.pending, pendingIds: state.pendingIds, saved: state.saved, failures: state.failures })); } };
    storeRef.current = store;
    setNotes(store.notes); setSharedState({ ready: store.loaded, pending: store.pending.size, pendingIds: [...store.pending.keys()], saved: Object.fromEntries(store.saved), failures: [...store.failures.values()], loadError: "" });
    const load = async () => {
      try { await store.load(); if (active) setSharedState(previous => ({ ...previous, ready: true, loadError: "" })); }
      catch (err) { if (active) setSharedState(previous => ({ ...previous, loadError: err.message || "Tidak dapat memuat Keep bersama." })); }
    };
    load(); store.flush();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 15000);
    const warn = event => { if (store.pending.size) { event.preventDefault(); event.returnValue = ""; } };
    const guardNavigation = event => {
      if (!store.pending.size || !(event.target instanceof Element)) return;
      if (event.target.closest(".keep-view")) return;
      if (!event.target.closest("button, a, [role=button]")) return;
      if (!window.confirm("Ada perubahan Keep yang belum tersimpan. Draf tetap tersedia jika kembali ke Papan Catatan pada akun ini. Jangan muat ulang atau tutup tab sebelum tersimpan. Tetap pindah menu?")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardNavigation, true);
    return () => { active = false; clearInterval(timer); window.removeEventListener("beforeunload", warn); document.removeEventListener("click", guardNavigation, true); retainKeepSharedStore(supabase, key, store); };
  }, [key, supabase]);
  const closeEditor = () => {
    if (shared) storeRef.current?.flush();
    setEditing(null);
  };
  const closeExpandedDay = () => {
    if (shared) storeRef.current?.flush();
    setExpandedDay(null);
  };
  const save = next => {
    setNotes(next);
    if (shared) { storeRef.current.save(next); return; }
    try { localStorage.setItem(key, JSON.stringify(next)); setError(""); }
    catch { setError("Penyimpanan browser gagal. Perubahan terakhir hanya ada selama halaman ini terbuka."); }
  };
  const historyKey = id => `${key}:history:${id}`;
  const readHistory = id => {
    try { const value = JSON.parse(localStorage.getItem(historyKey(id)) || "[]"); return Array.isArray(value) ? value : []; }
    catch { return []; }
  };
  const recordHistory = note => {
    if (!note) return;
    const { history: _ignored, ...snapshot } = note;
    const next = [{ id: crypto.randomUUID(), at: Date.now(), actor: currentUser?.name || currentUser?.email || "Perangkat ini", snapshot }, ...readHistory(note.id)].slice(0, 5);
    try { localStorage.setItem(historyKey(note.id), JSON.stringify(next)); setHistory(next); setHistoryError(""); return true; }
    catch { setHistoryError("Penyimpanan riwayat penuh. Versi sebelumnya mungkin tidak tercatat."); return false; }
  };
  const update = (id, patch) => {
    if (!shared && editing === id && !capturedHistory.current.has(id)) {
      recordHistory(notes.find(note => note.id === id));
      capturedHistory.current.add(id);
    }
    save(notes.map(note => note.id === id ? { ...note, ...patch, updatedAt: Date.now() } : note));
  };
  const openNote = id => { capturedHistory.current.delete(id); setHistory(shared ? [] : readHistory(id)); setExpandedDay(null); setShowHistory(false); setEditing(id); };
  const restoreHistory = item => {
    if (!selected || !window.confirm("Pulihkan versi ini? Isi kartu saat ini akan dicatat sebagai riwayat sebelum dipulihkan.")) return;
    if (!shared && !recordHistory(selected)) return;
    save(notes.map(note => note.id === selected.id ? { ...item.snapshot, id: selected.id, updatedAt: Date.now() } : note));
    capturedHistory.current.add(selected.id);
    setShowHistory(false);
  };
  const openHistory = async () => {
    setShowHistory(true); setHistoryError("");
    if (!shared) { setHistory(readHistory(selected.id)); return; }
    const { data, error: historyLoadError } = await supabase.from("keep_note_history").select("*").eq("note_id", selected.id).order("version", { ascending: false }).limit(5);
    if (historyLoadError) { setHistoryError(`Riwayat belum dapat dimuat: ${historyLoadError.message}`); return; }
    setHistory((data || []).map(row => ({ id: row.history_id, at: new Date(row.created_at).getTime(), actor: row.changed_by, snapshot: row.body })));
  };
  const create = () => {
    setExpandedDay(null);
    const note = { id: crypto.randomUUID(), title: "", content: "", color: "slate", pinned: false, section: "active", updatedAt: Date.now() };
    save([note, ...notes]); setSection("active"); setEditing(note.id);
  };
  const selected = notes.find(note => note.id === editing);
  const saveStatus = id => {
    const saved = savedDescription(sharedState.saved[id]);
    if (sharedState.failures.some(failure => failure.id === id)) return `Perubahan belum tersimpan. Gunakan pilihan pemulihan di editor ini.${saved ? ` Terakhir tersimpan: ${saved}` : ""}`;
    if (sharedState.pendingIds.includes(id)) return `Menyimpan ke server…${saved ? ` Terakhir tersimpan: ${saved}` : ""}`;
    return saved ? `Tersimpan di server · ${saved}` : "Belum ada waktu penyimpanan dari server.";
  };
  const duplicateSource = notes.find(note => note.id === duplicateId);
  const invalidDates = duplicateSource ? DAYS.filter(day => duplicateSource.dates?.[day] && !parseDate(duplicateSource.dates[day])) : [];
  const setWeekDates = value => {
    if (!value) return;
    const date = parseDate(value);
    if (!date || date.getUTCDay() !== 1) { setDateError("Pilih tanggal yang jatuh pada hari Senin."); return; }
    setDateError("");
    update(selected.id, { dates: Object.fromEntries(DAYS.map((day, index) => [day, shiftAndFormat(date, index)])) });
  };
  const updateTeams = (day, teams) => update(selected.id, { teams: { ...selected.teams, [day]: teams } });
  const copyText = async (label, value) => {
    try { await navigator.clipboard.writeText(value); setCopyStatus(`${label} berhasil disalin.`); }
    catch { setCopyStatus(`Gagal menyalin ${label}. Periksa izin clipboard browser.`); }
  };
  const duplicate = () => {
    if (!duplicateSource) return;
    const dates = Object.fromEntries(DAYS.map(day => {
      const original = duplicateSource.dates?.[day] || "";
      const date = parseDate(original);
      return [day, date ? shiftAndFormat(date, 7) : original];
    }));
    const copy = { ...duplicateSource, id: crypto.randomUUID(), title: `${duplicateSource.title || "Tanpa judul"} — salinan`, content: copyContent ? duplicateSource.content : "", days: copyContent ? { ...duplicateSource.days } : {}, teams: Object.fromEntries(DAYS.map(day => [day, teamsFor(duplicateSource, day).map(team => ({ ...team, id: crypto.randomUUID(), text: copyContent ? team.text : "", jobStatuses: {} }))])), dates, pinned: false, section: "active", updatedAt: Date.now() };
    save([copy, ...notes]); setDuplicateId(null); setQuery(""); setSection("active"); setEditing(copy.id);
  };
  const visible = useMemo(() => notes.filter(note => note.section === section && noteText(note).toLocaleLowerCase("id").includes(query.trim().toLocaleLowerCase("id")))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt), [notes, section, query]);
  const counts = type => notes.filter(note => note.section === type).length;
  const action = (id, patch) => { update(id, patch); setEditing(null); };
  const deletePermanent = async note => {
    if (!window.confirm(`Hapus permanen “${note.title || "Tanpa judul"}”? Catatan dan riwayatnya di server akan dihapus. Salinan Google Docs dipindahkan ke Sampah Drive pada backup berikutnya; arsip backup lama tetap ada.`)) return;
    try {
      if (shared) await storeRef.current.deletePermanent(note.id);
      else {
        const next = notes.filter(item => item.id !== note.id);
        localStorage.setItem(key, JSON.stringify(next));
        localStorage.removeItem(historyKey(note.id));
        setNotes(next);
      }
      setEditing(null); setError("");
    } catch (err) { setError(`Gagal menghapus catatan: ${err.message}`); }
  };
  const renderSaveFailure = failure => <div className="keep-error" role="alert" key={failure.id}><strong>Perubahan belum tersimpan: {failure.message}</strong><p>{failure.conflict ? "Kartu telah diubah pengguna lain. Salin teks draf Anda terlebih dahulu, lalu muat versi terbaru." : "Draf tetap tersedia saat pindah menu pada akun ini. Coba simpan lagi sebelum memuat ulang atau menutup browser."}</p>{!failure.conflict && <button onClick={() => storeRef.current.retry(failure.id)}>Coba simpan lagi</button>}{failure.conflict && <button onClick={() => { if (window.confirm("Draf pada perangkat ini akan dibuang. Pastikan Anda sudah menyalinnya. Muat versi server?")) storeRef.current.discardDraft(failure.id).catch(err => setError(err.message)); }}>Buang draf dan muat versi server</button>}</div>;
  if (shared && (storeScopeRef.current !== key || !sharedState.ready)) return <main className="keep-view"><h1>Keep bersama</h1><div className="keep-notice">{sharedState.loadError ? `Tidak dapat memuat catatan bersama: ${sharedState.loadError}. Tidak ada perubahan yang disimpan di browser.` : "Memuat catatan bersama…"}</div>{sharedState.loadError && <button onClick={() => window.location.reload()}>Coba lagi</button>}</main>;
  return <main className="keep-view">
    <header className="keep-header"><div><div className="keep-eyebrow">PAPAN CATATAN / KEEP</div><h1>Catatan, dengan cara Anda.</h1><p>Ruang bebas untuk menyusun jadwal dan menyimpan hal penting.</p></div><button className="keep-create" onClick={create}>＋ Buat catatan</button></header>
    {shared ? <div className="keep-notice" role="status"><span>✦</span><div><strong>{sharedState.loadError ? "Koneksi Keep bermasalah" : sharedState.failures.length ? "Perubahan belum tersimpan" : sharedState.pending ? "Menyimpan perubahan…" : "Keep bersama aktif"}</strong><br/>{sharedState.loadError ? `Pembacaan terbaru gagal: ${sharedState.loadError}. Data yang tampil mungkin belum terbaru.` : sharedState.failures.length ? "Draf tetap tersedia saat pindah menu pada akun ini. Buka kartu untuk memulihkan penyimpanan." : sharedState.pending ? "Jangan tutup halaman sampai semua perubahan tersimpan." : "Catatan dibaca dari server dan dapat digunakan bersama Owner dan Admin."}</div></div> : <div className="keep-notice"><span>✦</span><div><strong>Mode uji lokal</strong><br/>Catatan hanya tersimpan di browser perangkat ini, tidak tersinkron ke akun lain dan dapat hilang jika data browser dihapus. Jangan gunakan untuk data penting.</div></div>}
    {sharedState.failures.filter(failure => failure.id !== selected?.id).map(renderSaveFailure)}
    {error && <div className="keep-error" role="alert">{error}</div>}{historyError && <div className="keep-error" role="alert">{historyError}</div>}
    <div className="keep-toolbar"><label className="keep-search"><span>⌕</span><input aria-label="Cari catatan" value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari judul atau isi catatan..." /></label><div className="keep-filters" aria-label="Kategori catatan">{[["active", "Catatan"], ["archive", "Arsip"], ["trash", "Sampah"]].map(([id, label]) => <button key={id} className={section === id ? "selected" : ""} onClick={() => setSection(id)}>{label} <span>{counts(id)}</span></button>)}</div></div>
    <div className="keep-section-title">{section === "active" ? "CATATAN ANDA" : section === "archive" ? "ARSIP" : "SAMPAH"}<span>{visible.length} catatan</span></div>
    {visible.length === 0 ? <div className="keep-empty"><div>✎</div><h2>{query ? "Catatan tidak ditemukan" : section === "active" ? "Mulai dengan satu catatan" : "Belum ada catatan di sini"}</h2><p>{query ? "Coba kata kunci lain." : section === "active" ? "Buat catatan untuk jadwal, ide, atau hal yang ingin diingat." : "Catatan yang Anda pindahkan akan muncul di sini."}</p>{!query && section === "active" && <button onClick={create}>＋ Buat catatan pertama</button>}</div> : <div className="keep-grid">{visible.map(note => <article className={`keep-card keep-${note.color || "slate"}`} key={note.id}>
      {section === "trash" && <button type="button" onClick={() => deletePermanent(note)}>Hapus permanen</button>}
      <button className="keep-card-content" onClick={() => openNote(note.id)} aria-label={`Buka ${note.title || "catatan tanpa judul"}`}><div className="keep-card-top"><strong><Highlight text={note.title || "Tanpa judul"} query={query}/></strong>{note.pinned && <span title="Disematkan">📌</span>}</div>{query.trim() && <div className="keep-matches">Ditemukan di: {matchLocations(note, query).join(", ")}<div className="keep-match-snippet"><Highlight text={matchSnippet(note, query)} query={query}/></div></div>}<div className="keep-card-preview">{note.content && <p><Highlight text={note.content} query={query}/></p>}{DAYS.map(day => (note.days?.[day] || note.dates?.[day] || teamsFor(note, day).length > 0) && <div className="keep-day-preview" key={day}><b><Highlight text={`${day}${note.dates?.[day] ? ` · ${note.dates[day]}` : ""}`} query={query}/></b>{note.days?.[day] && <p><Highlight text={note.days[day]} query={query}/></p>}{teamsFor(note, day).map(team => <p key={team.id}><strong><Highlight text={team.name} query={query}/></strong>{team.text && <> · <Highlight text={team.text} query={query}/></>}</p>)}</div>)}{!note.content && !DAYS.some(day => note.days?.[day] || note.dates?.[day] || teamsFor(note, day).length > 0) && <p>Catatan kosong</p>}</div></button>
      <div className="keep-card-footer"><span>{shared ? (savedDescription(sharedState.saved[note.id]) || "Belum tersimpan") : new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" }).format(note.updatedAt)}</span><div>{section === "active" && <><button title={note.pinned ? "Lepas sematan" : "Sematkan"} aria-label={note.pinned ? "Lepas sematan" : "Sematkan"} onClick={() => update(note.id, { pinned: !note.pinned })}>📌</button><button title="Duplikat untuk minggu berikutnya" aria-label={`Duplikat ${note.title || "catatan tanpa judul"} untuk minggu berikutnya`} onClick={() => { setCopyContent(false); setDuplicateId(note.id); }}>⧉</button><button title="Arsipkan" aria-label="Arsipkan" onClick={() => update(note.id, { section: "archive", pinned: false })}>▣</button></>}{section !== "active" && <button title="Pulihkan" aria-label="Pulihkan" onClick={() => update(note.id, { section: "active" })}>↶</button>}{section !== "trash" && <button title="Pindahkan ke sampah" aria-label="Pindahkan ke sampah" onClick={() => update(note.id, { section: "trash", pinned: false })}>♲</button>}</div></div>
    </article>)}</div>}
    {selected && <div className="keep-overlay" onClick={closeEditor}><section className={`keep-editor keep-${selected.color || "slate"}`} role="dialog" aria-modal="true" aria-label="Edit catatan" onClick={e => e.stopPropagation()}><div className="keep-editor-top"><input aria-label="Judul catatan" placeholder="Judul" value={selected.title} onChange={e => update(selected.id, { title: e.target.value })}/><button title="Tutup" aria-label="Tutup" onClick={closeEditor}>×</button></div><div className="keep-editor-scroll">{sharedState.failures.filter(failure => failure.id === selected.id).map(renderSaveFailure)}{selected.content && <label className="keep-general-note"><span>Catatan sebelumnya</span><textarea aria-label="Catatan sebelumnya" value={selected.content} onChange={e => update(selected.id, { content: e.target.value })}/></label>}<div className="keep-week-date"><label htmlFor="keep-monday-date">Tanggal Senin</label><input id="keep-monday-date" type="date" aria-label="Pilih tanggal Senin" value={parseDate(selected.dates?.Senin)?.toISOString().slice(0, 10) || ""} onChange={e => setWeekDates(e.target.value)}/><span>Memilih tanggal akan mengisi ulang Senin–Sabtu; tanggal tiap hari tetap bisa diedit.</span>{dateError && <strong role="alert">{dateError}</strong>}</div><div className="keep-days-intro">JADWAL MINGGUAN <span>Isi setiap hari sesuai kebutuhan</span></div>{DAYS.map((day, index) => <div className="keep-day" key={day}><div className="keep-day-heading"><div className="keep-day-name"><b>{day}</b><input aria-label={`Tanggal ${day}`} placeholder="Tulis tanggal" value={selected.dates?.[day] || ""} onChange={e => update(selected.id, { dates: { ...selected.dates, [day]: e.target.value } })}/></div><div className="keep-day-heading-actions"><small>{String(index + 1).padStart(2, "0")}</small><button type="button" onClick={() => copyText(`Jadwal ${day}`, formatDay(selected, day))} aria-label={`Salin jadwal ${day}`}>⧉ Salin hari</button><button type="button" onClick={() => setExpandedDay(day)} aria-label={`Perbesar catatan ${day}`}>⤢ Perbesar</button></div></div><AutoGrowingTextarea aria-label={`Catatan ${day}`} placeholder={`Tulis jadwal ${day} di sini...`} value={selected.days?.[day] || ""} onChange={e => update(selected.id, { days: { ...selected.days, [day]: e.target.value } })}/><div className="keep-teams">{teamsFor(selected, day).map((team, teamIndex) => <div className="keep-team" key={team.id}><div className="keep-team-heading"><input aria-label={`Nama tim ${teamIndex + 1} ${day}`} value={team.name} placeholder="Nama tim" onChange={e => updateTeams(day, teamsFor(selected, day).map(item => item.id === team.id ? { ...item, name: e.target.value } : item))}/><div><button type="button" aria-label={`Pratinjau Planning ${team.name || `tim ${teamIndex + 1}`} ${day}`} onClick={() => setPlanningPreview({ day, team })}>Planning</button><button type="button" aria-label={`Salin ${team.name || `tim ${teamIndex + 1}`} ${day}`} onClick={() => copyText(`${team.name || "Tim"} ${day}`, formatDay(selected, day, team))}>⧉ Salin</button><button type="button" aria-label={`Hapus tim ${teamIndex + 1} ${day}`} onClick={() => { if (!team.text.trim() || window.confirm(`Hapus ${team.name || "tim ini"} beserta isinya?`)) updateTeams(day, teamsFor(selected, day).filter(item => item.id !== team.id)); }}>×</button></div></div><AutoGrowingTextarea aria-label={`Jadwal tim ${teamIndex + 1} ${day}`} placeholder="Tulis jadwal tim di sini..." value={team.text} onChange={e => updateTeams(day, teamsFor(selected, day).map(item => item.id === team.id ? { ...item, text: e.target.value } : item))}/>{parseScheduleNoteGroup({ id: team.id, name: team.name, text: team.text }, "").map(job => <div className={`keep-job keep-job-${team.jobStatuses?.[job.id] || "unset"}`} key={job.id}><div><strong>{job.time} · {job.customer || "Pekerjaan"}</strong><small>{job.raw}</small></div><label>Status<select aria-label={`Status ${job.time} ${job.customer || "pekerjaan"} ${day}`} value={team.jobStatuses?.[job.id] || "unset"} onChange={e => updateTeams(day, teamsFor(selected, day).map(item => item.id === team.id ? { ...item, jobStatuses: { ...item.jobStatuses, [job.id]: e.target.value } } : item))}><option value="unset">Belum diberi status</option>{Object.entries(JOB_STATUSES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label></div>)}{team.text && <p className="keep-job-hint">Pekerjaan dikenali dari baris “Jam 9: …”. Jika isi pekerjaan diubah, periksa kembali status warnanya.</p>}</div>)}<button type="button" className="keep-add-team" onClick={() => updateTeams(day, [...teamsFor(selected, day), { id: crypto.randomUUID(), name: `Team ${teamsFor(selected, day).length + 1}`, text: "" }])}>＋ Tambah tim</button></div></div>)}</div>{copyStatus && <div className="keep-copy-status" role="status">{copyStatus}</div>}<div className="keep-editor-bottom"><div className="keep-colors" aria-label="Warna catatan">{COLORS.map(color => <button key={color} aria-label={`Warna ${color}`} aria-pressed={selected.color === color} className={`keep-swatch keep-${color}`} onClick={() => update(selected.id, { color })}/>)}</div><div className="keep-editor-actions"><button type="button" onClick={openHistory}>Riwayat</button>{selected.section === "active" && <button onClick={() => update(selected.id, { pinned: !selected.pinned })}>{selected.pinned ? "Lepas sematan" : "Sematkan"}</button>}{selected.section !== "active" && <button onClick={() => action(selected.id, { section: "active" })}>Pulihkan</button>}{selected.section === "active" && <button onClick={() => action(selected.id, { section: "archive", pinned: false })}>Arsipkan</button>}{selected.section !== "trash" && <button onClick={() => action(selected.id, { section: "trash", pinned: false })}>Hapus</button>}<button className="keep-done" onClick={closeEditor}>Selesai</button></div></div><small>{error || (shared ? saveStatus(selected.id) : "Tersimpan di browser ini")}</small></section></div>}
    {selected && planningPreview && <div className="keep-day-overlay" onClick={() => setPlanningPreview(null)}><section className="keep-duplicate-dialog" role="dialog" aria-modal="true" aria-labelledby="keep-planning-title" onClick={e => e.stopPropagation()}><div className="keep-duplicate-heading"><div><small>PRATINJAU LOKAL</small><h2 id="keep-planning-title">Planning Order · {planningPreview.day}</h2></div><button type="button" aria-label="Tutup pratinjau Planning" onClick={() => setPlanningPreview(null)}>×</button></div><p>Pratinjau pembacaan catatan untuk {planningPreview.team.name}. Belum terhubung ke Planning Order dan belum membuat order. Data harus diperiksa sebelum fitur konfirmasi tersedia.</p>{parseScheduleNoteGroup({ id: planningPreview.team.id, name: planningPreview.team.name, text: planningPreview.team.text }, "").length ? parseScheduleNoteGroup({ id: planningPreview.team.id, name: planningPreview.team.name, text: planningPreview.team.text }, "").map(job => <div className="keep-planning-job" key={job.id}><strong>{job.time} · {job.customer}</strong><p>{job.raw}</p><small>WA: {job.phone || "belum dikenali"} · Layanan: {job.service}{job.serviceReviewRequired ? " (perlu diperiksa)" : ""} · Unit: {job.units}{job.unitsReviewRequired ? " (perlu diperiksa)" : ""}</small></div>) : <p>Belum ada pekerjaan yang terbaca. Gunakan format seperti “Jam 9: nama pelanggan / layanan / alamat”.</p>}<div className="keep-duplicate-actions"><button onClick={() => setPlanningPreview(null)}>Tutup</button></div></section></div>}
    {selected && showHistory && <div className="keep-day-overlay" onClick={() => setShowHistory(false)}><section className="keep-duplicate-dialog" role="dialog" aria-modal="true" aria-labelledby="keep-history-title" onClick={e => e.stopPropagation()}><div className="keep-duplicate-heading"><div><small>{shared ? "RIWAYAT BERSAMA" : "RIWAYAT LOKAL"}</small><h2 id="keep-history-title">Versi sebelumnya</h2></div><button type="button" aria-label="Tutup riwayat" onClick={() => setShowHistory(false)}>×</button></div><p>{shared ? "Maksimal 5 versi sebelumnya tersimpan di server untuk Owner dan Admin." : "Maksimal 5 versi awal sesi edit per kartu di browser ini. Riwayat ini belum tersinkron dan bukan cadangan server."}</p>{history.length === 0 ? <p>Belum ada versi sebelumnya.</p> : <div className="keep-history-list">{history.map(item => <div key={item.id}><span><b>{new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(item.at)}</b><br/>{item.actor} · {item.snapshot.title || "Tanpa judul"}</span><button type="button" onClick={() => restoreHistory(item)}>Pulihkan</button></div>)}</div>}</section></div>}
    {duplicateSource && <div className="keep-day-overlay" onClick={() => setDuplicateId(null)}><section className="keep-duplicate-dialog" role="dialog" aria-modal="true" aria-labelledby="keep-duplicate-title" onClick={e => e.stopPropagation()}><div className="keep-duplicate-heading"><div><small>DUPLIKAT KARTU</small><h2 id="keep-duplicate-title">Siapkan minggu berikutnya</h2></div><button type="button" aria-label="Tutup duplikasi" onClick={() => setDuplicateId(null)}>×</button></div><p>Buat salinan “{duplicateSource.title || "Tanpa judul"}”. Tanggal yang dikenali akan maju 7 hari; judul, warna, dan susunan hari tetap tersedia.</p><fieldset><legend>Isi jadwal</legend><label><input type="radio" name="keep-copy-content" checked={!copyContent} onChange={() => setCopyContent(false)}/> Kosongkan isi untuk jadwal baru</label><label><input type="radio" name="keep-copy-content" checked={copyContent} onChange={() => setCopyContent(true)}/> Salin seluruh isi catatan</label></fieldset>{invalidDates.length > 0 && <p className="keep-duplicate-warning">Tanggal {invalidDates.join(", ")} belum dikenali dan akan disalin apa adanya. Periksa tanggal tersebut pada kartu baru.</p>}<div className="keep-duplicate-actions"><button onClick={() => setDuplicateId(null)}>Batal</button><button className="keep-done" onClick={duplicate}>Buat salinan</button></div></section></div>}
    {selected && expandedDay && <div className="keep-day-overlay" onClick={closeExpandedDay}><section className={`keep-day-editor keep-${selected.color || "slate"}`} role="dialog" aria-modal="true" aria-labelledby="keep-expanded-day-title" onClick={e => e.stopPropagation()}><div className="keep-day-editor-header"><div><small>CATATAN HARIAN</small><h2 id="keep-expanded-day-title">{expandedDay}{selected.dates?.[expandedDay] ? ` · ${selected.dates[expandedDay]}` : ""}</h2></div><button type="button" aria-label="Tutup tampilan hari" onClick={closeExpandedDay}>×</button></div>{sharedState.failures.filter(failure => failure.id === selected.id).map(renderSaveFailure)}<textarea autoFocus aria-label={`Editor luas ${expandedDay}`} placeholder={`Tulis jadwal ${expandedDay} di sini...`} value={selected.days?.[expandedDay] || ""} onChange={e => update(selected.id, { days: { ...selected.days, [expandedDay]: e.target.value } })}/><div className="keep-day-editor-footer"><span>{error || (shared ? saveStatus(selected.id) : "Tersimpan di browser ini")}</span><button type="button" onClick={closeExpandedDay}>Selesai</button></div></section></div>}
  </main>;
}
