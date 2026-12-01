import React, { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { planningWeek } from "../../src/lib/teamPlanning.js";
import ScheduleNotesView from "../../src/views/ScheduleNotesView.jsx";
import "./preview.css";

const scenario = new URLSearchParams(window.location.search).get("scenario");
const localFixture = scenario === "nov30"
  ? await fetch("./nov30.local.json", { cache: "no-store" }).then(response => response.ok ? response.json() : null).catch(() => null)
  : null;
const TODAY = localFixture?.date || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const monday = planningWeek(TODAY)[0].date;
const previewUserId = scenario === "nov30" ? "preview-owner-nov30" : "preview-owner";
const STORAGE_KEY = `aclean_schedule_notes_preview_rows_v1${scenario === "nov30" ? ":nov30" : ""}`;
const ORDER_KEY = `aclean_schedule_notes_preview_orders_v1${scenario === "nov30" ? ":nov30" : ""}`;
const firstDay = planningWeek(TODAY)[0].date;
const secondDay = planningWeek(TODAY)[1].date;
const standardSeedRows = [
  {
    id: `${firstDay}-team-1`, week_start: monday, day_date: firstDay,
    group_name: "Team 1", sort_order: 0,
    content: "Jam 9: Ibu Nadia / 6281234567890 / Cleaning 2 unit / Jl. Melati No. 12, Jakarta\nJam 12: istirahat",
    version: 1, is_deleted: false, planning_order_ids: [], planning_synced_at: null,
    updated_by: "Preview", updated_at: new Date().toISOString(),
  },
  {
    id: `${secondDay}-team-1`, week_start: monday, day_date: secondDay,
    group_name: "Team 1", sort_order: 0,
    content: "Jam 10: Pak Budi / 6281234567891 / Repair 1 unit / Jl. Anggrek No. 8, Jakarta",
    version: 1, is_deleted: false, planning_order_ids: [], planning_synced_at: null,
    updated_by: "Preview", updated_at: new Date().toISOString(),
  },
  {
    id: `${firstDay}-team-2`, week_start: monday, day_date: firstDay,
    group_name: "Team 2", sort_order: 1,
    content: "Jam 13: Ibu Rina / 6281234567893 / Install 1 unit / Jl. Mawar No. 7, Jakarta",
    version: 1, is_deleted: false, planning_order_ids: [], planning_synced_at: null,
    updated_by: "Preview", updated_at: new Date().toISOString(),
  },
];
const seedRows = localFixture?.groups?.map((group, index) => ({
  id: `${monday}-sample-team-${index + 1}`, week_start: monday, day_date: localFixture.date,
  group_name: group.name, sort_order: index, content: group.text, version: 1, is_deleted: false,
  planning_order_ids: [], planning_synced_at: null, updated_by: "Preview", updated_at: new Date().toISOString(),
})) || standardSeedRows;
const standardSeedOrders = [{
  id: "DEMO-EXISTING-1", customer: "Pak Budi", phone: "6281234567891", date: secondDay,
  time: "10:00", service: "Repair", units: 1, team_slot: "Team 1", status: "PENDING",
}, {
  id: "DEMO-RELATED-1", customer: "Ibu Rina", phone: "6281234567893", date: firstDay,
  time: "08:00", service: "Repair", units: 1, team_slot: "Team 2", status: "PENDING",
}];
const seedOrders = localFixture ? [] : standardSeedOrders;

function readRows() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return Array.isArray(saved) ? saved : seedRows;
  } catch { return seedRows; }
}
function readOrders() {
  try {
    const saved = JSON.parse(localStorage.getItem(ORDER_KEY) || "null");
    return Array.isArray(saved) ? saved : seedOrders;
  } catch { return seedOrders; }
}
const rows = new Map(readRows().map(row => [row.id, row]));
const previewOrders = new Map(readOrders().map(order => [order.id, order]));
const persist = () => localStorage.setItem(STORAGE_KEY, JSON.stringify([...rows.values()]));
const refreshRows = () => { rows.clear(); readRows().forEach(row => rows.set(row.id, row)); };
const copy = row => structuredClone(row);

function query(table) {
  const filters = [];
  let maxRows = Infinity;
  const response = () => {
    if (table === "schedule_note_blocks") refreshRows();
    const source = table === "team_presets"
      ? localFixture?.presets || [{ slot: "Team 01", teknisi: "Andi (simulasi)", sort_order: 0 }, { slot: "Team 02", teknisi: "Budi (simulasi)", sort_order: 1 }, { slot: "Team 03", teknisi: "Cici (simulasi)", sort_order: 2 }]
      : table === "schedule_note_blocks" ? [...rows.values()]
        : table === "orders" ? [...previewOrders.values()] : [];
    return { data: source.filter(row => filters.every(([column, value]) => row[column] === value)).slice(0, maxRows).map(copy), error: null };
  };
  const chain = {
    select: () => chain,
    eq: (column, value) => { filters.push([column, value]); return chain; },
    order: () => chain,
    limit: count => { maxRows = count; return chain; },
    maybeSingle: async () => ({ ...response(), data: response().data[0] || null }),
    then: (resolve, reject) => Promise.resolve(response()).then(resolve, reject),
  };
  return chain;
}

const supabase = {
  from: query,
  async rpc(name, args) {
    if (!["save_schedule_note_block", "save_schedule_note_review_rows"].includes(name)) return { data: null, error: { message: `RPC ${name} tidak tersedia di preview` } };
    refreshRows();
    if (name === "save_schedule_note_review_rows") {
      const previous = rows.get(args.p_note_id);
      if (!previous || previous.version !== args.p_expected_version || previous.planning_order_ids?.length) {
        return { data: null, error: { code: "40001", message: "Versi catatan sudah berubah" } };
      }
      const row = { ...previous, review_rows: args.p_review_rows, version: previous.version + 1, updated_by: "Preview", updated_at: new Date().toISOString() };
      rows.set(row.id, row);
      persist();
      return { data: { row: copy(row) }, error: null };
    }
    const previous = rows.get(args.p_id);
    if ((previous?.version || 0) !== args.p_expected_version) {
      return { data: null, error: { code: "40001", message: "Versi catatan sudah berubah" } };
    }
    const row = {
      ...previous, id: args.p_id, week_start: args.p_week_start, day_date: args.p_day_date,
      group_name: args.p_group_name, content: args.p_content, sort_order: args.p_sort_order,
      version: (previous?.version || 0) + 1, is_deleted: args.p_is_deleted,
      planning_order_ids: previous?.planning_order_ids || [], planning_synced_at: previous?.planning_synced_at || null,
      updated_by: "Preview", updated_at: new Date().toISOString(),
    };
    rows.set(row.id, row);
    persist();
    return { data: { row: copy(row) }, error: null };
  },
};

function App() {
  const [page, setPage] = useState("notes");
  const [orders, setOrders] = useState(readOrders);
  const [showCancelled, setShowCancelled] = useState(false);
  const [notice, setNotice] = useState("");
  const [incomingNote, setIncomingNote] = useState(null);
  const technicians = useMemo(() => (localFixture?.technicians || ["Andi (simulasi)", "Budi (simulasi)", "Cici (simulasi)"]).map(name => ({ name, role: "Teknisi", active: true })), []);

  const confirmTeam = async (date, groupId, expectedVersion, jobs) => {
    refreshRows();
    const prior = rows.get(groupId);
    if (!prior || prior.day_date !== date || prior.version !== expectedVersion) throw new Error("Catatan berubah. Muat ulang sebelum konfirmasi.");
    if (prior.planning_order_ids?.length) {
      return { note: copy(prior), orders: orders.filter(order => prior.planning_order_ids.includes(order.id)), alreadyConfirmed: true };
    }
    const created = jobs.map((job, index) => ({ ...job, id: `DEMO-PLAN-${Date.now()}-${index + 1}`, status: "PENDING", dispatch: false, invoice_id: null, has_activity: false }));
    const note = { ...prior, version: prior.version + 1, planning_order_ids: created.map(order => order.id), planning_synced_at: new Date().toISOString(), updated_by: "Preview", updated_at: new Date().toISOString() };
    rows.set(groupId, note);
    persist();
    created.forEach(order => previewOrders.set(order.id, order));
    setOrders(current => {
      const next = [...current, ...created];
      localStorage.setItem(ORDER_KEY, JSON.stringify(next));
      return next;
    });
    return { note: copy(note), orders: created, alreadyConfirmed: false };
  };
  const withdrawTeam = async (date, groupId, expectedVersion) => {
    refreshRows();
    const prior = rows.get(groupId);
    if (!prior || prior.day_date !== date || prior.version !== expectedVersion) throw new Error("Catatan berubah. Muat ulang sebelum OFF.");
    const ids = prior.planning_order_ids || [];
    if (!ids.length) return { note: copy(prior), orders: [], alreadyWithdrawn: true };
    const linked = ids.map(id => previewOrders.get(id));
    if (linked.some(order => !order || order.status !== "PENDING" || order.dispatch || order.invoice_id || order.has_activity)) {
      throw new Error("Ada order yang sudah diproses. Batalkan melalui Planning Order.");
    }
    const cancelled = linked.map(order => ({ ...order, status: "CANCELLED", cancellation_reason: "OFF dari Papan Catatan", cancelled_at: new Date().toISOString() }));
    cancelled.forEach(order => previewOrders.set(order.id, order));
    const note = { ...prior, version: prior.version + 1, planning_order_ids: [], planning_synced_at: null, updated_by: "Preview", updated_at: new Date().toISOString() };
    rows.set(groupId, note);
    persist();
    setOrders(current => {
      const cancelledById = new Map(cancelled.map(order => [order.id, order]));
      const next = current.map(order => cancelledById.get(order.id) || order);
      localStorage.setItem(ORDER_KEY, JSON.stringify(next));
      return next;
    });
    return { note: copy(note), orders: cancelled, alreadyWithdrawn: false };
  };
  const markProcessed = id => {
    const order = previewOrders.get(id);
    if (!order || order.status !== "PENDING") return;
    const changed = { ...order, status: "CONFIRMED", has_activity: true };
    previewOrders.set(id, changed);
    setOrders(current => {
      const next = current.map(row => row.id === id ? changed : row);
      localStorage.setItem(ORDER_KEY, JSON.stringify(next));
      return next;
    });
  };
  const visibleOrders = orders.filter(order => showCancelled || order.status !== "CANCELLED");

  return <div className="notes-demo">
    <aside className="notes-demo-sidebar">
      <strong>⬡ AClean <small>PREVIEW LOKAL</small></strong>
      <button onClick={() => setPage("planning")} className={page === "planning" ? "active" : ""}>📌 Planning Order <span>{orders.filter(order => order.status !== "CANCELLED").length}</span></button>
      <button onClick={() => setPage("notes")} className={page === "notes" ? "active" : ""}>🗒️ Papan Catatan</button>
      <p>Data simulasi tersimpan hanya di browser ini. Tidak terhubung ke Supabase produksi.</p>
      {scenario === "nov30" && <p>Contoh Senin, 30 November 2026 · {localFixture ? "6 tim" : "file contoh lokal belum tersedia"}.</p>}
    </aside>
    <div className="notes-demo-content">
      <div className="notes-demo-toolbar">
        <span>Owner Simulasi · {page === "notes" ? "Papan Catatan" : "Planning Order"}</span>
        <div><button onClick={() => { setPage("notes"); setIncomingNote({ customer: "Pelanggan WhatsApp", phone: "6281234567892", body: "Minta cleaning 1 unit di Jl. Kenanga No. 4" }); }}>＋ Contoh pesan WA</button><button onClick={() => { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(ORDER_KEY); localStorage.removeItem(`aclean_week_planner_v1:${previewUserId}`); localStorage.removeItem(`aclean_week_planner_sync_v1:${previewUserId}`); window.location.reload(); }}>Reset simulasi</button></div>
      </div>
      {notice && <div className="notes-demo-notice" role="status">{notice}</div>}
      {page === "notes" ? <ScheduleNotesView
        currentUser={{ id: previewUserId, name: "Owner Simulasi", role: "Owner" }}
        TODAY={TODAY} ordersData={orders} teknisiData={technicians}
        incomingNote={incomingNote} onIncomingConsumed={() => setIncomingNote(null)}
        onConfirmTeam={confirmTeam} onWithdrawTeam={withdrawTeam} approvalMode
        onOpenPlanning={() => setPage("planning")}
        showNotif={setNotice} supabase={supabase}
      /> : <main className="notes-demo-planning"><h1>📌 Planning Order</h1><p>Hasil konfirmasi dari Papan Catatan muncul di sini sebagai simulasi. OFF membatalkan order PENDING dari daftar aktif dan menyimpan riwayatnya.</p><button onClick={() => setShowCancelled(value => !value)}>{showCancelled ? "Sembunyikan riwayat batal" : "Tampilkan riwayat batal"}</button>{visibleOrders.length ? visibleOrders.map(order => <article key={order.id}><strong>{order.customer}</strong><span>{order.date} · {order.time} · {order.team_slot} · {order.service} · {order.status}</span><small>{order.id}</small>{order.id.startsWith("DEMO-PLAN-") && order.status === "PENDING" && <button onClick={() => markProcessed(order.id)}>Simulasikan order diproses</button>}</article>) : <div className="notes-demo-empty">Belum ada job aktif. Buka Papan Catatan, tinjau satu tim, lalu konfirmasi.</div>}</main>}
    </div>
  </div>;
}

createRoot(document.getElementById("root")).render(<App />);
