import { useEffect, useMemo, useRef, useState } from "react";
import { planningWeek, estimatedEnd } from "../lib/teamPlanning.js";
import { findScheduleNoteOrderMatches, parseScheduleNoteGroup, replaceScheduleNoteReviewRows, sameScheduleNoteReviews, scheduleNoteDraftForGroup, scheduleNoteJobErrors, scheduleNoteOrderLink, scheduleNoteReviewRows, scheduleNoteTeamPreset } from "../lib/scheduleNotePlanning.js";
import "./ScheduleNotesView.css";
import KeepNotesView from "./KeepNotesView.jsx";

const STORE_PREFIX = "aclean_week_planner_v1:";
const SYNC_PREFS_PREFIX = "aclean_week_planner_sync_v1:";
const DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const emptyGroup = (date, index = 0) => ({ id: `${date}-team-${index + 1}`, name: `Team ${index + 1}`, text: "" });
const emptyDay = date => ({ groups: [emptyGroup(date)] });
const EMPTY_BOOK = () => ({ weeks: {} });
const localKey = user => `${STORE_PREFIX}${user?.id || user?.email || "local"}`;

function readBook(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return value && typeof value === "object" && value.weeks ? value : EMPTY_BOOK();
  } catch { return EMPTY_BOOK(); }
}
function readSyncPrefs(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
function shiftDate(date, amount) {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + amount);
  return next.toISOString().slice(0, 10);
}
function labelDate(date, options = { day: "numeric", month: "short" }) {
  return new Intl.DateTimeFormat("id-ID", options).format(new Date(`${date}T00:00:00`));
}
function weekTitle(start) {
  const end = shiftDate(start, 7);
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return `${labelDate(start)} – ${labelDate(end, sameMonth ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short", year: "numeric" })}`;
}
function cardDraftEntries(group, date, day, presets) {
  return parseScheduleNoteGroup(group, date).map((entry, index) => ({
    ...scheduleNoteDraftForGroup(entry, group, day.syncRows?.[entry.id]
      || day.syncRows?.[scheduleNoteOrderLink(entry, group, index)?.entry_id], presets),
    orderId: scheduleNoteOrderLink(entry, group, index)?.order_id || null,
  }));
}

function WeeklyScheduleNotesView({ currentUser, TODAY, ordersData = [], teknisiData = [], incomingNote, onIncomingConsumed, onConfirmTeam, onWithdrawTeam, onWithdrawJob, approvalMode = false, onOpenPlanning, showNotif, supabase }) {
  const key = localKey(currentUser);
  const syncPrefsKey = `${SYNC_PREFS_PREFIX}${currentUser?.id || currentUser?.email || "local"}`;
  const [book, setBook] = useState(() => readBook(key));
  const [syncPrefs, setSyncPrefs] = useState(() => readSyncPrefs(syncPrefsKey));
  const [loadedKey, setLoadedKey] = useState(key);
  const [weekOffset, setWeekOffset] = useState(() => new Date(`${TODAY}T12:00:00Z`).getUTCDay() === 0 ? 1 : 0);
  const [syncDay, setSyncDay] = useState(null);
  const [syncFocusGroup, setSyncFocusGroup] = useState(null);
  const [syncPreview, setSyncPreview] = useState([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [withdrawCandidate, setWithdrawCandidate] = useState(null);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [orderCheck, setOrderCheck] = useState("idle");
  const [orderCheckError, setOrderCheckError] = useState("");
  const [checkedOrders, setCheckedOrders] = useState([]);
  const [checkedAt, setCheckedAt] = useState(null);
  const [reviewedRelated, setReviewedRelated] = useState({});
  const [incomingDate, setIncomingDate] = useState("");
  const [incomingTime, setIncomingTime] = useState("09:00");
  const [cloudState, setCloudState] = useState("loading");
  const [cloudHint, setCloudHint] = useState("");
  const [teamPresets, setTeamPresets] = useState([]);
  const [teamLoadError, setTeamLoadError] = useState("");
  const [remoteChange, setRemoteChange] = useState(null);
  const activeRemoteChange = useRef(null);
  const remoteChangeQueue = useRef([]);
  const dirtyGroups = useRef(new Set());
  const versions = useRef(new Map());
  const remoteRows = useRef(new Map());
  const deletedGroups = useRef(new Map());
  const savingGroups = useRef(new Set());
  const hydratedWeek = useRef("");
  const bookRef = useRef(book);
  const orderCheckRun = useRef(0);
  const openPreviewGroupIds = useRef(new Set());
  bookRef.current = book;
  openPreviewGroupIds.current = syncDay ? new Set(syncPreview.map(entry => entry.groupId)) : new Set();
  const queueRemoteChange = row => {
    const alreadyQueued = remoteChangeQueue.current.some(item => item.id === row.id && item.version >= row.version);
    if ((activeRemoteChange.current?.id === row.id && activeRemoteChange.current.version >= row.version) || alreadyQueued) return;
    if (activeRemoteChange.current) remoteChangeQueue.current.push(row);
    else { activeRemoteChange.current = row; setRemoteChange(row); }
  };
  const advanceRemoteChange = () => {
    const next = remoteChangeQueue.current.shift() || null;
    activeRemoteChange.current = next;
    setRemoteChange(next);
  };
  const days = useMemo(() => planningWeek(TODAY, weekOffset).slice(0, 6), [TODAY, weekOffset]);
  const weekStart = days[0]?.date;
  const week = book.weeks[weekStart] || {};
  const teamSlots = useMemo(() => [...new Set([
    ...teamPresets.map(preset => preset.slot).filter(Boolean),
    ...ordersData.map(order => order.team_slot).filter(Boolean),
  ])], [teamPresets, ordersData]);
  const technicians = useMemo(() => [...new Set([
    ...teknisiData.filter(person => person.role === "Teknisi" && person.active !== false).map(person => person.name),
    ...teamPresets.map(preset => preset.teknisi),
  ].filter(Boolean))], [teknisiData, teamPresets]);
  const syncEnabled = groupId => approvalMode
    ? Object.values(week).some(day => day.groups?.some(group => group.id === groupId && group.planningOrderIds?.length > 0))
    : syncPrefs[groupId] !== false;
  const toggleSync = groupId => setSyncPrefs(previous => ({ ...previous, [groupId]: previous[groupId] === false }));
  const toggleTeamPlan = (date, group) => {
    if (!approvalMode) { toggleSync(group.id); return; }
    if (group.planningOrderIds?.length) setWithdrawCandidate({ date, groupId: group.id, name: group.name, orderIds: group.planningOrderIds });
    else openSync(date, group.id);
  };
  const matchesFor = entry => findScheduleNoteOrderMatches(entry, checkedOrders);

  useEffect(() => { setBook(readBook(key)); setLoadedKey(key); }, [key]);
  useEffect(() => { setSyncPrefs(readSyncPrefs(syncPrefsKey)); }, [syncPrefsKey]);
  useEffect(() => { try { localStorage.setItem(syncPrefsKey, JSON.stringify(syncPrefs)); } catch { /* Sakelar tetap berlaku selama sesi ini. */ } }, [syncPrefs]);
  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    supabase.from("team_presets").select("slot,teknisi").order("sort_order")
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { setTeamLoadError("Daftar tim belum dapat dimuat. Coba buka ulang Papan Catatan."); return; }
        setTeamLoadError("");
        setTeamPresets((data || []).filter(row => row.slot));
      });
    return () => { cancelled = true; };
  }, [supabase]);
  useEffect(() => {
    if (!supabase || !weekStart || loadedKey !== key) return undefined;
    let cancelled = false;
    let timer;
    const loadRemote = async () => {
      if (document.visibilityState === "hidden") return;
      const { data, error } = await supabase.from("schedule_note_blocks").select("*").eq("week_start", weekStart).order("day_date").order("sort_order");
      if (cancelled) return;
      if (error) { setCloudState("offline"); setCloudHint("Backend jadwal belum siap. Draf tersimpan lokal sampai migrasi backend diterapkan."); timer = setTimeout(loadRemote, 20000); return; }
      setCloudState("online");
      const rows = data || [];
      const nextMap = new Map(rows.map(row => [row.id, row]));
      if (hydratedWeek.current !== weekStart) {
        if (rows.length) {
          const remoteWeek = {};
          const cachedWeek = bookRef.current.weeks[weekStart] || {};
          rows.filter(row => !row.is_deleted).forEach(row => {
            remoteWeek[row.day_date] ||= { groups: [], syncRows: {} };
            remoteWeek[row.day_date].groups.push({ id: row.id, name: row.group_name, text: row.content, planningOrderIds: row.planning_order_ids || [], planningJobLinks: row.planning_job_links || [], planningSyncedAt: row.planning_synced_at || null });
            const localReviews = scheduleNoteReviewRows({ id: row.id, name: row.group_name, text: row.content, planningJobLinks: row.planning_job_links || [] }, row.day_date, cachedWeek[row.day_date]?.syncRows);
            const remoteReviews = row.review_rows || {};
            const localDiffers = Object.keys(localReviews).length && !sameScheduleNoteReviews(localReviews, remoteReviews);
            if (localDiffers) { dirtyGroups.current.add(row.id); queueRemoteChange(row); }
            Object.assign(remoteWeek[row.day_date].syncRows, remoteReviews, ...(localDiffers ? [localReviews] : []));
            versions.current.set(row.id, row.version);
          });
          setBook(previous => {
            return { ...previous, weeks: { ...previous.weeks, [weekStart]: remoteWeek } };
          });
          setCloudHint("Jadwal bersama dimuat dari backend.");
        }
        hydratedWeek.current = weekStart;
      } else {
        const changedRows = rows.filter(row => {
          const prior = remoteRows.current.get(row.id);
          return !prior || row.version > prior.version;
        });
        for (const changed of changedRows) {
          if (dirtyGroups.current.has(changed.id)) queueRemoteChange(changed);
          else {
            const previewWasOpen = openPreviewGroupIds.current.has(changed.id);
            if (previewWasOpen) {
              setSyncDay(null);
              setSyncPreview([]);
              setCloudHint("Pratinjau ditutup karena tim diubah oleh admin lain. Buka lagi untuk memeriksa data terbaru.");
            }
            setBook(previous => {
              const target = previous.weeks[weekStart]?.[changed.day_date] || emptyDay(changed.day_date);
              const groups = target.groups || [];
              const exists = groups.some(group => group.id === changed.id);
              const next = changed.is_deleted ? groups.filter(group => group.id !== changed.id)
                : exists ? groups.map(group => group.id === changed.id ? { id: changed.id, name: changed.group_name, text: changed.content, planningOrderIds: changed.planning_order_ids || [], planningJobLinks: changed.planning_job_links || [], planningSyncedAt: changed.planning_synced_at || null } : group)
                  : [...groups, { id: changed.id, name: changed.group_name, text: changed.content, planningOrderIds: changed.planning_order_ids || [], planningJobLinks: changed.planning_job_links || [], planningSyncedAt: changed.planning_synced_at || null }];
              const priorRow = remoteRows.current.get(changed.id);
              const syncRows = replaceScheduleNoteReviewRows(target.syncRows, priorRow?.review_rows, changed.is_deleted ? {} : changed.review_rows);
              return { ...previous, weeks: { ...previous.weeks, [weekStart]: { ...previous.weeks[weekStart], [changed.day_date]: { ...target, groups: next, syncRows } } } };
            });
            versions.current.set(changed.id, changed.version);
            if (!previewWasOpen) setCloudHint(`${changed.updated_by || "Admin lain"} memperbarui jadwal ${labelDate(changed.day_date)}.`);
          }
        }
      }
      for (const [id, localRow] of remoteRows.current) {
        const fetchedRow = nextMap.get(id);
        if (fetchedRow && localRow.version > fetchedRow.version) nextMap.set(id, localRow);
      }
      remoteRows.current = nextMap;
      timer = setTimeout(loadRemote, 20000);
    };
    loadRemote();
    const onVisibility = () => { if (document.visibilityState === "visible") { clearTimeout(timer); loadRemote(); } };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { cancelled = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibility); };
  }, [supabase, weekStart, loadedKey, key, currentUser?.id]);
  useEffect(() => {
    if (loadedKey !== key) return;
    try { localStorage.setItem(key, JSON.stringify(book)); }
    catch { showNotif?.("Jadwal manual gagal disimpan di browser ini.", "error"); }
  }, [book, key, loadedKey]);
  useEffect(() => {
    if (!incomingNote) return;
    const target = days.some(day => day.date === TODAY) ? TODAY : days[0]?.date || TODAY;
    setIncomingDate(target);
  }, [incomingNote, TODAY, days]);

  const updateDay = (date, updater) => setBook(prev => {
    const currentWeek = prev.weeks[weekStart] || {};
    const current = currentWeek[date] || emptyDay(date);
    const changed = typeof updater === "function" ? updater(current) : updater;
    changed.groups?.forEach(group => {
      const prior = current.groups?.find(row => row.id === group.id);
      if (!prior || prior.name !== group.name || prior.text !== group.text) dirtyGroups.current.add(group.id);
    });
    current.groups?.filter(group => !changed.groups?.some(next => next.id === group.id)).forEach(group => {
      dirtyGroups.current.add(group.id); deletedGroups.current.set(group.id, { ...group, date });
    });
    return { ...prev, weeks: { ...prev.weeks, [weekStart]: { ...currentWeek, [date]: changed } } };
  });
  useEffect(() => {
    if (!supabase || !weekStart || loadedKey !== key || hydratedWeek.current !== weekStart || !dirtyGroups.current.size || activeRemoteChange.current) return undefined;
    setCloudState("saving");
    const timeout = setTimeout(async () => {
      const ids = [...dirtyGroups.current].filter(id => !savingGroups.current.has(id));
      if (!ids.length) return;
      const currentWeek = bookRef.current.weeks[weekStart] || {};
      for (const id of ids) {
        const located = Object.entries(currentWeek).flatMap(([date, day]) => (day.groups || []).map((group, index) => ({ ...group, date, index }))).find(group => group.id === id);
        const deleted = deletedGroups.current.get(id);
        const group = located || deleted;
        if (!group) { dirtyGroups.current.delete(id); continue; }
        const previous = remoteRows.current.get(id);
        const reviews = located ? scheduleNoteReviewRows(group, group.date, currentWeek[group.date]?.syncRows) : {};
        const savedSnapshot = { date: group.date, name: group.name || "", text: group.text || "", deleted: !located, reviews };
        savingGroups.current.add(id);
        const reportSaveError = async error => {
          savingGroups.current.delete(id);
          setCloudState("conflict");
          setCloudHint(error.code === "40001" ? "Ada perubahan admin lain. Pilih apakah akan memuat versi terbaru atau mencoba simpan lagi." : `Belum tersimpan di backend: ${error.message}`);
          const latest = await supabase.from("schedule_note_blocks").select("*").eq("id", id).maybeSingle();
          if (latest.data) queueRemoteChange(latest.data);
        };
        let row = previous;
        const contentChanged = !previous || previous.week_start !== weekStart || previous.day_date !== group.date
          || previous.group_name !== savedSnapshot.name || previous.content !== savedSnapshot.text
          || previous.sort_order !== (group.index ?? previous.sort_order ?? 0) || Boolean(previous.is_deleted) !== savedSnapshot.deleted;
        if (contentChanged) {
          const { data, error } = await supabase.rpc("save_schedule_note_block", {
            p_id: id, p_week_start: weekStart, p_day_date: group.date,
            p_group_name: savedSnapshot.name, p_content: savedSnapshot.text,
            p_sort_order: group.index ?? previous?.sort_order ?? 0,
            p_expected_version: versions.current.get(id) ?? 0,
            p_mutation_id: crypto.randomUUID(), p_is_deleted: savedSnapshot.deleted,
          });
          if (error || !data?.row) { await reportSaveError(error || { message: "Hasil simpan catatan kosong" }); return; }
          row = data.row;
          versions.current.set(id, row.version); remoteRows.current.set(id, row);
        }
        if (located && !sameScheduleNoteReviews(row?.review_rows || {}, reviews)) {
          const { data, error } = await supabase.rpc("save_schedule_note_review_rows_flexible", {
            p_note_id: id, p_expected_version: versions.current.get(id) ?? 0, p_review_rows: reviews,
          });
          if (error || !data?.row) { await reportSaveError(error || { message: "Hasil simpan koreksi kosong" }); return; }
          row = data.row;
          versions.current.set(id, row.version); remoteRows.current.set(id, row);
        }
        savingGroups.current.delete(id);
        const latestWeek = bookRef.current.weeks[weekStart] || {};
        const latestGroup = Object.entries(latestWeek).flatMap(([date, day]) => (day.groups || []).map(candidate => ({ ...candidate, date }))).find(candidate => candidate.id === id);
        const latestDeleted = deletedGroups.current.get(id);
        const latestReviews = latestGroup ? scheduleNoteReviewRows(latestGroup, latestGroup.date, latestWeek[latestGroup.date]?.syncRows) : {};
        const stillMatches = latestGroup
          ? !savedSnapshot.deleted && latestGroup.date === savedSnapshot.date && latestGroup.name === savedSnapshot.name && latestGroup.text === savedSnapshot.text && sameScheduleNoteReviews(latestReviews, savedSnapshot.reviews)
          : Boolean(latestDeleted) && savedSnapshot.deleted && latestDeleted.name === savedSnapshot.name && latestDeleted.text === savedSnapshot.text;
        if (stillMatches) { dirtyGroups.current.delete(id); deletedGroups.current.delete(id); }
      }
      const pending = dirtyGroups.current.size > 0;
      setCloudState(pending ? "saving" : "online");
      setCloudHint(pending ? "Ada ketikan baru yang sedang menunggu autosave." : "Semua perubahan tersimpan di backend.");
      if (pending) setBook(previous => ({ ...previous, weeks: { ...previous.weeks } }));
    }, 700);
    return () => clearTimeout(timeout);
  }, [book, supabase, weekStart, loadedKey, key]);
  const addTeam = date => updateDay(date, day => ({ ...day, groups: [...(day.groups || []), { id: `${date}-team-${(day.groups || []).length + 1}-${crypto.randomUUID().slice(0, 8)}`, name: `Team ${(day.groups || []).length + 1}`, text: "" }] }));
  const checkPlanningOrders = async date => {
    const run = ++orderCheckRun.current;
    setOrderCheck("loading");
    setOrderCheckError("");
    try {
      if (!supabase) throw new Error("Koneksi Planning Order belum tersedia.");
      const { data, error } = await supabase.from("orders")
        .select("id,customer,phone,date,time,service,units,status,team_slot")
        .eq("date", date).limit(1001);
      if (error) throw new Error(error.message || "Planning Order tidak dapat dibaca.");
      if ((data || []).length > 1000) throw new Error("Terlalu banyak Planning Order pada tanggal ini. Periksa langsung di Planning Order.");
      if (run === orderCheckRun.current) {
        setCheckedOrders(data || []);
        setCheckedAt(new Date());
        setOrderCheck("ready");
      }
      return data || [];
    } catch (error) {
      if (run === orderCheckRun.current) {
        setCheckedOrders([]);
        setOrderCheck("error");
        setOrderCheckError(error.message);
      }
      throw error;
    }
  };
  const openSync = (date, focusGroupId = null) => {
    const groups = week[date]?.groups || [];
    const visibleGroups = focusGroupId ? groups.filter(group => group.id === focusGroupId) : groups;
    const dayState = week[date] || emptyDay(date);
    const syncRows = { ...(dayState.syncRows || {}) };
    const entries = visibleGroups.flatMap(group => parseScheduleNoteGroup(group, date).map((entry, entryIndex) => {
      const link = scheduleNoteOrderLink(entry, group, entryIndex);
      let prior = syncRows[entry.id] || {};
      if (!Object.keys(prior).length && link?.entry_id) prior = syncRows[link.entry_id] || {};
      // Older browser-only previews used PREVIEW-* IDs. They were never Planning Orders.
      if (prior.preview || String(prior.orderId || "").startsWith("PREVIEW-")) {
        delete syncRows[entry.id];
        prior = {};
      }
      if (!prior.requestId) syncRows[entry.id] = { ...prior, requestId: entry.requestId };
      return { ...scheduleNoteDraftForGroup(entry, group, prior, teamPresets), orderId: link?.order_id || null, helper: prior.helper || "", validation: "" };
    }));
    setBook(prev => ({ ...prev, weeks: { ...prev.weeks, [weekStart]: { ...(prev.weeks[weekStart] || {}), [date]: { ...dayState, syncRows } } } }));
    setSyncDay(date); setSyncFocusGroup(focusGroupId); setSyncPreview(entries);
    setReviewedRelated({});
    checkPlanningOrders(date).catch(() => {});
  };
  const updatePreview = (id, patch) => {
    const groupId = syncPreview.find(entry => entry.id === id)?.groupId;
    if (groupId) dirtyGroups.current.add(groupId);
    setSyncPreview(prev => prev.map(entry => entry.id === id ? { ...entry, ...patch } : entry));
    setReviewedRelated({});
    if (syncDay) setBook(prev => {
      const currentWeek = prev.weeks[weekStart] || {};
      const day = currentWeek[syncDay] || emptyDay(syncDay);
      return { ...prev, weeks: { ...prev.weeks, [weekStart]: { ...currentWeek, [syncDay]: { ...day, syncRows: { ...(day.syncRows || {}), [id]: { ...(day.syncRows?.[id] || {}), ...patch } } } } } };
    });
  };
  const confirmTeam = async groupId => {
    if (!syncPreview.length || syncBusy) return;
    if (!approvalMode && !syncEnabled(groupId)) { showNotif?.("Aktifkan sinkronisasi tim ini sebelum konfirmasi.", "warning"); return; }
    const entries = syncPreview.filter(row => row.groupId === groupId && !row.orderId);
    if (!entries.length) return;
    const invalid = entries.map(entry => ({ entry, errors: scheduleNoteJobErrors(entry) })).filter(item => item.errors.length);
    if (invalid.length) {
      showNotif?.(`${invalid.length} job belum valid: ${invalid[0].errors.join(", ")}.`, "error");
      return;
    }
    if (cloudState !== "online" || dirtyGroups.current.has(groupId) || savingGroups.current.has(groupId) || activeRemoteChange.current || !remoteRows.current.has(groupId)) {
      showNotif?.("Tunggu catatan tim tersimpan di backend sebelum konfirmasi.", "warning");
      return;
    }
    if (typeof onConfirmTeam !== "function") {
      showNotif?.("Konfirmasi Planning Order belum tersedia di aplikasi ini.", "error");
      return;
    }
    if (orderCheck !== "ready") { showNotif?.("Tunggu pemeriksaan Planning Order selesai.", "warning"); return; }
    setSyncBusy(true);
    try {
      const latestOrders = await checkPlanningOrders(syncDay);
      const exact = entries.flatMap(entry => findScheduleNoteOrderMatches(entry, latestOrders).exact);
      const related = entries.flatMap(entry => findScheduleNoteOrderMatches(entry, latestOrders).related);
      const reviewedIds = new Set(entries.flatMap(entry => findScheduleNoteOrderMatches(entry, checkedOrders).related.map(order => order.id)));
      if (exact.length) throw new Error(`${exact.length} pekerjaan yang sama sudah ada di Planning Order. Buka order terkait sebelum konfirmasi.`);
      if (related.length && (!reviewedRelated[groupId] || related.some(order => !reviewedIds.has(order.id)))) {
        setReviewedRelated(previous => ({ ...previous, [groupId]: false }));
        throw new Error("Ada order lain pada tanggal dan nomor WA yang sama. Tinjau hasil terbaru dan centang pemeriksaan sebelum konfirmasi.");
      }
      const result = await onConfirmTeam(syncDay, groupId, versions.current.get(groupId), entries);
      const confirmedIds = result.orders.map(order => order.id);
      const savedRow = result.note;
      versions.current.set(groupId, savedRow.version);
      remoteRows.current.set(groupId, savedRow);
      setBook(previous => {
        const currentWeek = previous.weeks[weekStart] || {};
        const day = currentWeek[syncDay] || emptyDay(syncDay);
        const groups = day.groups.map(group => group.id === groupId
          ? { ...group, planningOrderIds: savedRow.planning_order_ids || [], planningJobLinks: savedRow.planning_job_links || [], planningSyncedAt: savedRow.planning_synced_at }
          : group);
        return { ...previous, weeks: { ...previous.weeks, [weekStart]: { ...currentWeek, [syncDay]: { ...day, groups } } } };
      });
      setSyncPreview(previous => previous.map(entry => {
        if (entry.groupId !== groupId) return entry;
        const index = entries.findIndex(item => item.id === entry.id);
        return index < 0 ? entry : { ...entry, orderId: confirmedIds[index] || null, preview: false };
      }));
      showNotif?.(result.alreadyConfirmed
        ? `Tim ini sudah pernah dikonfirmasi. ${confirmedIds.length} Planning Order dimuat.`
        : `${result.orders.length} Planning Order berhasil dibuat. Tidak ada WA dispatch otomatis.`);
    } catch (error) { showNotif?.(`Sinkronisasi gagal: ${error.message}`, "error"); }
    finally { setSyncBusy(false); }
  };
  const withdrawTeam = async () => {
    if (!withdrawCandidate || withdrawBusy) return;
    const singleJob = Boolean(withdrawCandidate.jobId);
    if (typeof (singleJob ? onWithdrawJob : onWithdrawTeam) !== "function") {
      showNotif?.("Pencabutan tim belum tersedia di aplikasi ini.", "error");
      return;
    }
    setWithdrawBusy(true);
    try {
      const { date, groupId } = withdrawCandidate;
      const result = singleJob
        ? await onWithdrawJob(withdrawCandidate.jobId)
        : await onWithdrawTeam(date, groupId, versions.current.get(groupId));
      if (!result?.note || (singleJob
        ? result.note.planning_order_ids?.includes(withdrawCandidate.jobId)
        : result.note.planning_order_ids?.length)) {
        throw new Error("Hasil OFF belum terkonfirmasi. Muat ulang catatan sebelum mencoba lagi.");
      }
      versions.current.set(groupId, result.note.version);
      remoteRows.current.set(groupId, result.note);
      setBook(previous => {
        const currentWeek = previous.weeks[weekStart] || {};
        const day = currentWeek[date] || emptyDay(date);
        return { ...previous, weeks: { ...previous.weeks, [weekStart]: { ...currentWeek, [date]: {
          ...day, groups: day.groups.map(group => group.id === groupId
            ? { ...group, planningOrderIds: result.note.planning_order_ids || [], planningJobLinks: result.note.planning_job_links || [], planningSyncedAt: result.note.planning_synced_at || null } : group),
        } } } };
      });
      if (singleJob) setSyncPreview(previous => previous.map(entry => entry.orderId === withdrawCandidate.jobId
        ? { ...entry, orderId: null } : entry));
      setWithdrawCandidate(null);
      showNotif?.(singleJob
        ? "Job menjadi OFF. Job lain dalam tim tetap ON; catatan dapat diperbaiki lalu job ini dikonfirmasi lagi."
        : "Semua job tim menjadi OFF. Catatan tetap tersimpan dan dapat diperbaiki.");
    } catch (error) { showNotif?.(`OFF gagal: ${error.message}`, "error"); }
    finally { setWithdrawBusy(false); }
  };
  const attachIncoming = () => {
    if (!incomingNote || !incomingDate) return;
    const day = week[incomingDate] || emptyDay(incomingDate);
    const group = day.groups?.[0] || emptyGroup(incomingDate);
    const [hour, minute] = incomingTime.split(":");
    const timeLabel = minute === "00" ? String(Number(hour)) : incomingTime;
    const text = `Jam ${timeLabel}: ${incomingNote.customer || incomingNote.phone || "Pelanggan WhatsApp"} ${incomingNote.phone || ""} / ${String(incomingNote.body || "Permintaan dari WhatsApp").replace(/\s+/g, " ").trim()} /`;
    updateDay(incomingDate, current => {
      const groups = current.groups?.length ? current.groups : [group];
      return { ...current, groups: groups.map(row => row.id === group.id ? { ...row, text: `${row.text ? `${row.text.trimEnd()}\n` : ""}${text}` } : row) };
    });
    onIncomingConsumed?.();
    showNotif?.("Permintaan WhatsApp ditambahkan ke buku jadwal. Pilih tanggal/jam yang sesuai sebelum sinkronisasi.");
  };
  const useRemoteVersion = () => {
    if (!remoteChange) return;
    const row = remoteChange;
    setBook(previous => {
      const target = previous.weeks[weekStart]?.[row.day_date] || emptyDay(row.day_date);
      const groups = target.groups || [];
      const next = row.is_deleted ? groups.filter(group => group.id !== row.id)
        : groups.some(group => group.id === row.id)
          ? groups.map(group => group.id === row.id ? { id: row.id, name: row.group_name, text: row.content, planningOrderIds: row.planning_order_ids || [], planningJobLinks: row.planning_job_links || [], planningSyncedAt: row.planning_synced_at || null } : group)
          : [...groups, { id: row.id, name: row.group_name, text: row.content, planningOrderIds: row.planning_order_ids || [], planningJobLinks: row.planning_job_links || [], planningSyncedAt: row.planning_synced_at || null }];
      const previousRow = remoteRows.current.get(row.id);
      const syncRows = replaceScheduleNoteReviewRows(target.syncRows, previousRow?.review_rows, row.review_rows);
      return { ...previous, weeks: { ...previous.weeks, [weekStart]: { ...previous.weeks[weekStart], [row.day_date]: { ...target, groups: next, syncRows } } } };
    });
    setSyncDay(null);
    dirtyGroups.current.delete(row.id); deletedGroups.current.delete(row.id);
    versions.current.set(row.id, row.version); remoteRows.current.set(row.id, row);
    advanceRemoteChange(); setCloudState("online"); setCloudHint(`Versi ${row.updated_by || "admin lain"} dimuat.`);
  };
  const keepMyVersion = () => {
    if (!remoteChange) return;
    versions.current.set(remoteChange.id, remoteChange.version);
    remoteRows.current.set(remoteChange.id, remoteChange);
    dirtyGroups.current.add(remoteChange.id);
    advanceRemoteChange(); setCloudState("saving");
    setBook(previous => ({ ...previous, weeks: { ...previous.weeks } }));
  };

  const previewGroups = [...syncPreview.reduce((groups, entry) => {
    if (!groups.has(entry.groupId)) groups.set(entry.groupId, { id: entry.groupId, name: entry.groupName, entries: [] });
    groups.get(entry.groupId).entries.push(entry);
    return groups;
  }, new Map()).values()].filter(group => !syncFocusGroup || group.id === syncFocusGroup);

  return <main className="week-planner" aria-label="Jadwal manual mingguan">
    <header className="week-planner-header">
      <div><span className="week-planner-eyebrow">ACLEAN · CATATAN JADWAL MANUAL</span><h1>Jadwal Mingguan</h1><p>Satu buku jadwal untuk permintaan WhatsApp dan ketikan manual. Susun pekerjaan per hari dan per tim, lalu sinkronkan satu hari ke Planning Order.</p></div>
      <div className="week-planner-nav"><button aria-label="Minggu sebelumnya" onClick={() => setWeekOffset(value => value - 1)}>←</button><strong>{weekTitle(weekStart)}</strong><button aria-label="Minggu berikutnya" onClick={() => setWeekOffset(value => value + 1)}>→</button><button onClick={() => setWeekOffset(new Date(`${TODAY}T12:00:00Z`).getUTCDay() === 0 ? 1 : 0)}>Minggu ini</button></div>
    </header>

    <section className={`week-cloud-status ${cloudState}`} role="status"><span className="week-cloud-dot"/><strong>{cloudState === "online" ? "Autosave bersama aktif" : cloudState === "saving" ? "Menyimpan perubahan…" : cloudState === "conflict" ? "Perlu menyelaraskan perubahan" : cloudState === "offline" ? "Mode draf lokal" : "Menghubungkan jadwal…"}</strong><span>{cloudHint || (cloudState === "offline" ? "Backend jadwal belum siap; catatan tetap disimpan lokal." : "Perubahan dibagikan kepada Owner dan Admin aktif.")}</span></section>
    {remoteChange && <section className="week-cloud-conflict" role="alert"><div><b>{remoteChange.updated_by || "Admin lain"} mengubah grup ini</b><span>{labelDate(remoteChange.day_date, { day: "numeric", month: "long" })} · perubahan tersimpan {new Date(remoteChange.updated_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}. Draf Anda tetap aman.</span></div><button onClick={useRemoteVersion}>Muat perubahan</button><button className="week-planner-sync" onClick={keepMyVersion}>Simpan versi saya</button></section>}

    {incomingNote && <section className="week-wa-intake"><div><span className="week-planner-eyebrow">PERMINTAAN WHATSAPP</span><strong>{incomingNote.customer || incomingNote.phone}</strong><p>{incomingNote.body}</p></div><label>Hari<select value={incomingDate} onChange={event => setIncomingDate(event.target.value)}>{days.map((day, index) => <option key={day.date} value={day.date}>{DAYS[index]} · {labelDate(day.date)}</option>)}</select></label><label>Jam<input type="time" value={incomingTime} onChange={event => setIncomingTime(event.target.value)}/></label><button className="week-planner-sync" onClick={attachIncoming}>Tambahkan ke hari ini ↓</button></section>}

    <div className="week-planner-days">
      {days.map((item, index) => {
        const day = week[item.date] || emptyDay(item.date);
        const allEntries = (day.groups || []).flatMap(group => parseScheduleNoteGroup(group, item.date).map((entry, entryIndex) => ({ ...entry, orderId: scheduleNoteOrderLink(entry, group, entryIndex)?.order_id || null })));
        const synced = allEntries.filter(entry => entry.orderId).length;
        const whatsappJobs = ordersData.filter(order => order.date === item.date && order.source === "whatsapp" && !["CANCELLED", "COMPLETED", "PAID"].includes(order.status)).length;
        return <section className="week-planner-day" key={item.date}>
          <header className="week-planner-day-header"><div className="week-planner-day-heading"><span>{String(index + 1).padStart(2, "0")}</span><div><h2>{DAYS[index]}</h2><small>{labelDate(item.date, { day: "numeric", month: "long", year: "numeric" })}</small></div></div><div className="week-planner-day-tools"><span>{day.groups?.length || 0} tim · {allEntries.length} job terdeteksi{whatsappJobs ? ` · WA ${whatsappJobs}` : ""}{synced ? ` · ${synced} masuk Planning` : ""}</span><button className="week-planner-sync" onClick={() => openSync(item.date)} disabled={!allEntries.length}>⇧ Pratinjau semua tim</button></div></header>
          {whatsappJobs > 0 && <div className="week-planner-wa-jobs">{ordersData.filter(order => order.date === item.date && order.source === "whatsapp" && !["CANCELLED", "COMPLETED", "PAID"].includes(order.status)).map(order => <div key={order.id}><span>WA</span><strong>{order.customer}</strong><small>{order.time || "Jam belum diisi"} · {order.service} · {order.status}</small></div>)}</div>}
          <div className="week-planner-groups">{(day.groups || []).map((group, groupIndex) => { const groupEntries = cardDraftEntries(group, item.date, day, teamPresets); const groupPreset = scheduleNoteTeamPreset(group.name, teamPresets); const isConfirmed = (group.planningOrderIds || []).length > 0; const activeCount = groupEntries.filter(entry => entry.orderId).length; const incompleteLinks = isConfirmed && ((group.planningJobLinks || []).length !== group.planningOrderIds.length || group.planningJobLinks.some(link => !link.source_block)); return <article className={`week-planner-group${isConfirmed ? " confirmed" : ""}`} key={group.id}>
            <div className="week-planner-group-head"><span className="week-planner-team-mark">{groupIndex + 1}</span><input value={group.name} onChange={event => updateDay(item.date, current => ({ ...current, groups: current.groups.map(row => row.id === group.id ? { ...row, name: event.target.value } : row) }))} aria-label={`Nama kelompok tim ${DAYS[index]} ${groupIndex + 1}`} placeholder="Nama tim / kategori"/><button aria-label={`Hapus grup ${group.name}`} disabled={isConfirmed} onClick={() => updateDay(item.date, current => ({ ...current, groups: current.groups.filter(row => row.id !== group.id) }))}>×</button></div>
            <small className="week-planner-preset-technician">Teknisi default · {groupPreset?.teknisi?.trim() || "Belum diatur di Team Preset"}</small>
            <div className="week-planner-group-controls">
              <div className="week-planner-group-control-copy"><strong>Konfirmasi ke Planning Order</strong><small>{approvalMode ? activeCount > 0 && activeCount < groupEntries.length ? `${activeCount} job ON · sisanya masih draf` : isConfirmed ? "ON: sudah masuk Planning Order" : "OFF: draf, klik ON untuk tinjau" : isConfirmed ? "Tim sudah dikonfirmasi" : syncEnabled(group.id) ? "ON: tombol konfirmasi aktif setelah cek" : "OFF: hanya simpan catatan"}</small></div>
              <div className="week-planner-group-actions">
                <button type="button" className="week-planner-team-preview" aria-label={`Pratinjau ${group.name || `Tim ${groupIndex + 1}`} ${DAYS[index]} untuk cek Planning Order`} disabled={!groupEntries.length} onClick={() => openSync(item.date, group.id)}>👁 Pratinjau tim</button>
                <button type="button" role="switch" aria-checked={syncEnabled(group.id)} aria-label={`${approvalMode ? "Status Planning Order" : "Izinkan konfirmasi"} ${group.name} ${DAYS[index]}`} disabled={withdrawBusy || (!approvalMode && isConfirmed)} onClick={() => toggleTeamPlan(item.date, group)} className={syncEnabled(group.id) ? "on" : "off"}>{syncEnabled(group.id) ? "ON" : "OFF"}</button>
              </div>
            </div>
            <textarea value={group.text} onChange={event => updateDay(item.date, current => ({ ...current, groups: current.groups.map(row => row.id === group.id ? { ...row, text: event.target.value } : row) }))} placeholder={`Jam 9: nama pelanggan / WhatsApp / layanan dan detail / alamat\nJam 12: istirahat\n\nTulis catatan panjang untuk ${group.name || "tim ini"}…`} rows={8} aria-label={`Catatan ${DAYS[index]} untuk ${group.name}`} />
            {isConfirmed && <small className="week-planner-job-review">Baris job yang sudah ON tetap terhubung ke order lama. OFF-kan job itu sebelum mengubah teksnya; baris lain boleh ditambah atau diedit.</small>}
            {incompleteLinks && <small className="week-planner-job-review">⚠ Tautan order lama belum lengkap. OFF-kan tim ini sebelum konfirmasi job baru.</small>}
            {groupEntries.length > 0 && <div className="week-planner-draft-jobs"><strong>Hasil pratinjau · {group.name}</strong><small>Koreksi popup dibagikan setelah status autosave aktif; catatan asli tetap utuh.</small>{groupEntries.map((entry, entryIndex) => <div className="week-planner-draft-job" key={entry.id}><span>Job {entryIndex + 1} · {entry.time} · {entry.customer || "Nama belum lengkap"}</span><small>{entry.service} · {entry.units} unit · {entry.phone || "WA belum lengkap"} · {entry.address || "Alamat belum lengkap"}{entry.team_slot ? ` · ${entry.team_slot}` : ""}{entry.teknisi ? ` · ${entry.teknisi}` : ""}</small>{!entry.orderId && scheduleNoteJobErrors(entry).length > 0 && <small className="week-planner-job-review">⚠ Perlu dilengkapi sebelum ON</small>}{entry.orderId && <em>✓ {entry.orderId}</em>}</div>)}</div>}
            <div className="week-planner-group-foot"><span>{group.text.length.toLocaleString("id-ID")} karakter · {groupEntries.length} job terdeteksi</span>{isConfirmed && <span className="week-planner-synced">✓ {activeCount} job ON di Planning Order</span>}</div>
            {isConfirmed && <button className="week-planner-open-planning" onClick={onOpenPlanning}>Buka Planning Order →</button>}
          </article>; })}<button className="week-planner-add-team" onClick={() => addTeam(item.date)}>＋ Tambah grup tim</button></div>
        </section>;
      })}
    </div>
    <p className="week-planner-footnote">{approvalMode ? "ON berarti tim sudah masuk Planning Order. Klik OFF untuk mencabutnya hanya jika seluruh order masih PENDING tanpa aktivitas. Koreksi popup muncul pada kartu tim dan dibagikan setelah autosave berhasil; catatan asli tetap utuh." : "Catatan tersimpan bersama di backend. ON mengizinkan konfirmasi tim setelah pratinjau; OFF hanya menyimpan catatan dan menonaktifkan konfirmasi. Pilihan ON/OFF berlaku di browser ini. Setelah dikonfirmasi, perubahan jadwal dilakukan dari Planning Order."}</p>

    {syncDay && <div className="week-sync-overlay" onMouseDown={event => { if (event.target === event.currentTarget && !syncBusy) setSyncDay(null); }}><section className="week-sync-dialog" role="dialog" aria-modal="true" aria-labelledby="week-sync-title">
      <header><div><span className="week-planner-eyebrow">KONFIRMASI PLANNING ORDER PER TIM</span><h2 id="week-sync-title">{DAYS[days.findIndex(day => day.date === syncDay)]} · {labelDate(syncDay, { day: "numeric", month: "long", year: "numeric" })}</h2><p>Periksa data. Konfirmasi akan membuat job sungguhan di Planning Order, tanpa mengirim WA dispatch.</p></div><button disabled={syncBusy} aria-label="Tutup" onClick={() => setSyncDay(null)}>×</button></header>
      {teamLoadError && <p role="alert" className="week-sync-error">{teamLoadError}</p>}
      <div className={`week-sync-order-check ${orderCheck}`} role="status"><span>{orderCheck === "loading" ? "Memeriksa Planning Order terbaru…" : orderCheck === "error" ? `Pemeriksaan gagal: ${orderCheckError}` : orderCheck === "ready" ? `Planning Order diperiksa ${checkedAt?.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) || ""}. Setiap tim dapat dikonfirmasi sendiri.` : "Menunggu pemeriksaan Planning Order."}</span><button disabled={syncBusy || orderCheck === "loading"} onClick={() => { setReviewedRelated({}); checkPlanningOrders(syncDay).catch(() => {}); }}>Periksa lagi</button></div>
      <div className="week-sync-list">{previewGroups.map(group => {
        const savedGroup = week[syncDay]?.groups?.find(item => item.id === group.id);
        const incompleteLinks = Boolean(savedGroup?.planningOrderIds?.length) && ((savedGroup.planningJobLinks || []).length !== savedGroup.planningOrderIds.length || savedGroup.planningJobLinks.some(link => !link.source_block));
        const pendingEntries = group.entries.filter(entry => !entry.orderId);
        const groupInvalid = pendingEntries.some(entry => scheduleNoteJobErrors(entry).length);
        const exactCount = pendingEntries.reduce((count, entry) => count + matchesFor(entry).exact.length, 0);
        const relatedCount = pendingEntries.reduce((count, entry) => count + matchesFor(entry).related.length, 0);
        return <section className="week-sync-team" key={group.id}>
          <div className="week-sync-team-header"><h3>{group.name} <span>{group.entries.length} job</span></h3>{approvalMode ? <span className="week-sync-mode-label">{syncEnabled(group.id) ? "ON · sudah masuk Planning" : "OFF · konfirmasi untuk ON"}</span> : <button type="button" role="switch" aria-checked={syncEnabled(group.id)} aria-label={`Izinkan konfirmasi ${group.name} di pratinjau`} className={syncEnabled(group.id) ? "on" : "off"} disabled={pendingEntries.length === 0 || syncBusy} onClick={() => toggleSync(group.id)}>{syncEnabled(group.id) ? "ON" : "OFF"}</button>}</div>
          {incompleteLinks && <p className="week-sync-team-hint blocked">Tautan order lama belum lengkap. OFF-kan tim ini sebelum mengonfirmasi job baru.</p>}
          {!approvalMode && !syncEnabled(group.id) && <p className="week-sync-team-hint">Buat Planning Order OFF: catatan tetap tersimpan, tetapi konfirmasi tim ini dinonaktifkan. Pratinjau dan pemeriksaan order tetap tersedia.</p>}
          {group.entries.map((entry, index) => {
            const errors = scheduleNoteJobErrors(entry);
            const matches = matchesFor(entry);
            return <article key={entry.id} className={entry.orderId ? "synced" : ""}>
              <div className="week-sync-row-heading"><b>Job {index + 1}</b><span>{entry.orderId ? `✓ ${entry.orderId}` : entry.raw}</span></div>
              {entry.orderId && <button type="button" className="week-withdraw-confirm" disabled={withdrawBusy || syncBusy} onClick={() => setWithdrawCandidate({ date: syncDay, groupId: entry.groupId, name: group.name, orderIds: [entry.orderId], jobId: entry.orderId, jobName: entry.customer })}>OFF job ini</button>}
              {!entry.orderId && <div className="week-sync-fields">
                <label>Jam<input type="time" value={entry.time} onChange={event => updatePreview(entry.id, { time: event.target.value, time_end: estimatedEnd(event.target.value, entry.service, entry.units) })}/></label>
                <label>Pelanggan<input value={entry.customer} onChange={event => updatePreview(entry.id, { customer: event.target.value })}/></label>
                <label>WhatsApp<input value={entry.phone} onChange={event => updatePreview(entry.id, { phone: event.target.value })} placeholder="628…"/></label>
                <label>Alamat<input value={entry.address} onChange={event => updatePreview(entry.id, { address: event.target.value })}/></label>
                <label>Layanan<select value={entry.service} onChange={event => updatePreview(entry.id, { service: event.target.value, serviceReviewRequired: false, time_end: estimatedEnd(entry.time, event.target.value, entry.units) })}><option>Cleaning</option><option>Repair</option><option>Install</option><option>Complain</option><option>Maintenance</option></select></label>
                <label>Unit<input type="number" min="1" max="100" value={entry.units} onChange={event => updatePreview(entry.id, { units: Number(event.target.value), unitsReviewRequired: false, time_end: estimatedEnd(entry.time, entry.service, Number(event.target.value)) })}/></label>
                {entry.serviceReviewRequired && <button type="button" className="week-sync-review-value" onClick={() => updatePreview(entry.id, { serviceReviewRequired: false })}>Periksa layanan lalu setujui: {entry.service}</button>}
                {entry.unitsReviewRequired && <button type="button" className="week-sync-review-value" onClick={() => updatePreview(entry.id, { unitsReviewRequired: false })}>Periksa jumlah lalu setujui: {entry.units} unit</button>}
                <label>Tim Planning<select value={entry.team_slot} onChange={event => updatePreview(entry.id, { team_slot: event.target.value, teknisi: scheduleNoteTeamPreset(event.target.value, teamPresets)?.teknisi?.trim() || "" })}><option value="">Pilih tim</option>{teamSlots.map(slot => <option key={slot}>{slot}</option>)}</select></label>
                <label>Teknisi <small>default dari Team Preset; bisa dikoreksi</small><select value={entry.teknisi} onChange={event => updatePreview(entry.id, { teknisi: event.target.value })}><option value="">Pilih teknisi</option>{technicians.map(name => <option key={name}>{name}</option>)}</select></label>
              </div>}
              {!entry.orderId && errors.length > 0 && <small className="week-sync-error">{errors.join(" · ")}</small>}
              {!entry.orderId && orderCheck === "ready" && matches.exact.map(order => <div className="week-sync-existing exact" key={order.id}>Sudah ada di Planning Order: <strong>{order.id}</strong> · {order.customer} · {order.time} · {order.status} <button onClick={onOpenPlanning}>Buka Planning Order →</button></div>)}
              {!entry.orderId && orderCheck === "ready" && matches.related.map(order => <div className="week-sync-existing related" key={order.id}>Nomor WA dan tanggal sama: <strong>{order.id}</strong> · {order.customer} · {order.time} · {order.status} <button onClick={onOpenPlanning}>Periksa order →</button></div>)}
            </article>;
          })}
          {exactCount > 0 && <p className="week-sync-team-hint blocked">{exactCount} pekerjaan sudah ada di Planning Order. Konfirmasi tim ini ditahan agar tidak membuat duplikat; periksa order dan ubah catatan sebelum mencoba lagi.</p>}
          {relatedCount > 0 && exactCount === 0 && <label className="week-sync-review"><input type="checkbox" checked={Boolean(reviewedRelated[group.id])} onChange={event => setReviewedRelated(previous => ({ ...previous, [group.id]: event.target.checked }))}/> Saya sudah memeriksa {relatedCount} order lain dengan nomor WA dan tanggal yang sama; pekerjaan di catatan ini memang berbeda.</label>}
          {pendingEntries.length === 0
            ? <button onClick={onOpenPlanning}>Job sudah dibuat · buka Planning Order →</button>
            : <button className="week-planner-sync week-sync-confirm" disabled={syncBusy || groupInvalid || incompleteLinks || cloudState !== "online" || dirtyGroups.current.has(group.id) || savingGroups.current.has(group.id) || Boolean(remoteChange) || (!approvalMode && !syncEnabled(group.id)) || orderCheck !== "ready" || exactCount > 0 || (relatedCount > 0 && !reviewedRelated[group.id])} onClick={() => confirmTeam(group.id)}>{syncBusy ? "Memeriksa & menyimpan…" : approvalMode ? `Konfirmasi & ON ${pendingEntries.length} job` : `Konfirmasi ${pendingEntries.length} job ke Planning Order`}</button>}
        </section>;
      })}</div>
      <footer><span>{syncPreview.filter(row => !row.orderId).length} job menunggu konfirmasi</span><button disabled={syncBusy} onClick={() => setSyncDay(null)}>Tutup</button></footer>
    </section></div>}
    {approvalMode && withdrawCandidate && <div className="week-sync-overlay"><section className="week-withdraw-dialog" role="dialog" aria-modal="true" aria-labelledby="week-withdraw-title"><h2 id="week-withdraw-title">OFF {withdrawCandidate.jobId ? withdrawCandidate.jobName || "job ini" : withdrawCandidate.name} dari Planning Order?</h2><p>{withdrawCandidate.jobId ? "Hanya job ini yang dibatalkan; job lain dalam tim tetap ON." : `Semua ${withdrawCandidate.orderIds.length} job tim ini akan dibatalkan.`} Hanya order PENDING tanpa pengiriman, pekerjaan, invoice, atau pembayaran yang boleh di-OFF. Catatan tetap tersimpan.</p><div><button disabled={withdrawBusy} onClick={() => setWithdrawCandidate(null)}>Tetap ON</button><button className="week-withdraw-confirm" disabled={withdrawBusy} onClick={withdrawTeam}>{withdrawBusy ? "Memeriksa…" : withdrawCandidate.jobId ? "OFF job ini" : "OFF semua job tim"}</button></div></section></div>}
  </main>;
}

export default function ScheduleNotesView(props) {
  const [tab, setTab] = useState("schedule");
  useEffect(() => { if (props.incomingNote) setTab("schedule"); }, [props.incomingNote]);
  return <div className="notes-tabs-wrap">
    <nav className="notes-tabs" aria-label="Bagian Papan Catatan">
      <button type="button" aria-current={tab === "schedule" ? "page" : undefined} onClick={() => setTab("schedule")}>🗓️ Jadwal Mingguan</button>
      <button type="button" aria-current={tab === "keep" ? "page" : undefined} onClick={() => setTab("keep")}>📌 Keep</button>
    </nav>
    <div hidden={tab !== "schedule"}><WeeklyScheduleNotesView {...props} /></div>
    <div hidden={tab !== "keep"}><KeepNotesView currentUser={props.currentUser} supabase={props.supabase} /></div>
  </div>;
}
