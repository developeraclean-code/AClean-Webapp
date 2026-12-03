import { normalizePhone } from "./phone.js";
import { estimatedEnd } from "./teamPlanning.js";

const SERVICES = new Set(["Cleaning", "Repair", "Install", "Complain", "Maintenance"]);
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const REVIEW_FIELDS = ["time", "time_end", "customer", "phone", "address", "service", "units", "team_slot", "teknisi", "helper", "serviceReviewRequired", "unitsReviewRequired"];

function textHash(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(36);
}

function noteTime(hourText, minuteText, previousMinutes) {
  const hour = Number(hourText), minute = Number(minuteText || 0);
  if (!Number.isInteger(hour) || hour > 23 || !Number.isInteger(minute) || minute > 59) return null;
  let total = hour * 60 + minute;
  // Catatan harian sering menulis "jam 2" setelah jadwal pagi untuk pukul 14.00.
  if (hour >= 1 && hour <= 6 && previousMinutes >= 8 * 60 && total < previousMinutes) total += 12 * 60;
  return { value: `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`, minutes: total };
}

function noteService(raw) {
  if (/\b(?:complain|komplain|keluhan)\b/i.test(raw)) return { service: "Complain", review: false };
  if (/\b(?:service|servis)\s+(?:cleaning|cuci)\b/i.test(raw)) return { service: "Cleaning", review: false };
  if (/\b(?:pcb|pergantian|ganti|test\s*press|drain|repair)\b/i.test(raw)) return { service: "Repair", review: false };
  if (/\b(?:pemasangan|instal(?:l)?|pasang\s+\d+\s*(?:unit\s*)?ac)\b/i.test(raw)) return { service: "Install", review: false };
  if (/\bmaintenance\b/i.test(raw)) return { service: "Maintenance", review: false };
  if (/\b(?:service|servis)\b/i.test(raw)) return { service: "Cleaning", review: false };
  if (/\b(?:cleaning|cuci)\b/i.test(raw)) return { service: "Cleaning", review: false };
  return { service: "Cleaning", review: true };
}

function noteUnits(raw) {
  const match = raw.match(/\b(\d{1,2})\s*(?:unit\s*)?ac\b|\b(\d{1,2})\s*unit\b|\b(?:service|servis)\s+(\d{1,2})\b/i);
  const count = Number(match?.[1] || match?.[2] || match?.[3]);
  return { units: count || 1, review: !count };
}

function noteAddress(parts) {
  return parts.slice(1).map(part => part.replace(/\s*»\s*Lihat Maps:.*$/i, "").trim())
    .filter(part => part && !/(?:\+?62|0)\s?\d[\d\s().-]{7,}/.test(part)
      && !/^(?:note|catatan|bawa|tolong|free|request|lihat maps|infokan|foto|cek dulu|perubahan jam|perubhn jam)\b/i.test(part)
      && !/\b(?:cleaning|cuci|service|servis|complain|komplain|maintenance|repair|install|pemasangan|pasang|pergantian|test\s*press)\b/i.test(part))
    .join(" / ").replace(/\s*\/\s*$/, "");
}

export function parseScheduleNoteGroup(group, date) {
  const starts = [];
  let previousMinutes = null;
  for (const line of String(group.text || "").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:jam|pukul)\s*(\d{1,2})(?:[.:](\d{1,2}))?\s*[:：-]\s*(.*)$/i);
    if (match) {
      const time = noteTime(match[1], match[2], previousMinutes);
      if (time) previousMinutes = time.minutes;
      starts.push({ time: time?.value || null, heading: line.slice(0, line.length - match[3].length), text: [match[3]] });
    } else if (starts.length) starts.at(-1).text.push(line);
  }
  return starts.filter(entry => entry.time && entry.text.join(" ").trim() && !/\b(istirahat|makan siang|break)\b/i.test(entry.text.join(" ")))
    .map((entry, index) => {
      const raw = entry.text.join(" ").replace(/\s+/g, " ").trim();
      const sourceBlock = `${entry.heading}${raw}`.replace(/\s+/g, " ").trim();
      const parts = raw.split(/\s*\|\s*|\s+\/\s+/).map(part => part.trim()).filter(Boolean);
      const phoneMatch = raw.match(/(?:\+?62|0)\s?\d[\d\s().-]{7,}/);
      const phone = phoneMatch ? normalizePhone(phoneMatch[0]) : "";
      const customer = (parts[0] || raw).replace(phoneMatch?.[0]?.trim() || "", "").replace(/\bWhatsApp\s*:?\s*$/i, "").replace(/[,:-]+$/, "").trim();
      const { service, review: serviceReviewRequired } = noteService(raw);
      const { units, review: unitsReviewRequired } = noteUnits(raw);
      return {
        id: `${group.id}-${index}-${textHash(raw)}`, groupId: group.id, requestId: crypto.randomUUID(), date,
        time: entry.time, time_end: estimatedEnd(entry.time, service, units), team_slot: "", groupName: group.name,
        customer, phone, address: noteAddress(parts), service, units, serviceReviewRequired, unitsReviewRequired,
        notes: raw, raw, sourceBlock, orderId: null,
      };
    });
}

export function scheduleNoteTeamPreset(groupName, presets = []) {
  const name = String(groupName || "").trim();
  const exact = presets.find(preset => String(preset.slot || "").trim().toLowerCase() === name.toLowerCase());
  if (exact) return exact;
  const number = name.match(/^(?:team|tim)\s*0*(\d+)\b/i)?.[1];
  if (!number) return null;
  return presets.find(preset => String(preset.slot || "").trim().match(/^(?:team|tim)\s*0*(\d+)$/i)?.[1] === number) || null;
}

export function scheduleNoteDraftForGroup(entry, group, prior = {}, presets = []) {
  const preset = scheduleNoteTeamPreset(group.name, presets);
  const teamSlot = prior.team_slot ?? preset?.slot ?? "";
  const selectedPreset = scheduleNoteTeamPreset(teamSlot, presets);
  return {
    ...entry,
    ...prior,
    team_slot: teamSlot,
    teknisi: prior.teknisi ?? selectedPreset?.teknisi?.trim() ?? "",
  };
}

export function scheduleNoteOrderLink(entry, group, index = 0) {
  const links = Array.isArray(group?.planningJobLinks) ? group.planningJobLinks : [];
  const raw = String(entry?.raw || "").replace(/\s+/g, " ").trim();
  const sourceBlock = String(entry?.sourceBlock || "").replace(/\s+/g, " ").trim();
  const link = links.find(item => item.entry_id === entry?.id && item.raw === raw)
    || links.find(item => item.raw === raw && (!item.source_block || item.source_block === sourceBlock));
  if (link) return link;
  // Rows confirmed by the previous application have positional IDs until the
  // forward migration backfills their source text.
  if (!links.length && group?.planningOrderIds?.[index]) {
    return { order_id: group.planningOrderIds[index], entry_id: entry?.id, raw };
  }
  return null;
}

export function scheduleNoteReviewRows(group, date, syncRows = {}) {
  const entries = parseScheduleNoteGroup(group, date);
  const reviewPatch = prior => Object.fromEntries(REVIEW_FIELDS.filter(field => Object.hasOwn(prior || {}, field)).map(field => [field, prior[field]]));
  const linkedReviews = (group.planningJobLinks || []).flatMap(link =>
    link.entry_id && Object.keys(reviewPatch(syncRows[link.entry_id])).length
      ? [[link.entry_id, reviewPatch(syncRows[link.entry_id])]] : []);
  return Object.fromEntries([...linkedReviews, ...entries.flatMap((entry, index) => {
    const link = scheduleNoteOrderLink(entry, group, index);
    if (link?.entry_id && link.entry_id !== entry.id) return [];
    const prior = syncRows[entry.id] || (link?.entry_id ? syncRows[link.entry_id] : null) || {};
    const patch = reviewPatch(prior);
    return Object.keys(patch).length ? [[entry.id, patch]] : [];
  })]);
}

export function replaceScheduleNoteReviewRows(syncRows = {}, oldRows = {}, nextRows = {}) {
  const result = { ...syncRows };
  for (const id of Object.keys(oldRows || {})) delete result[id];
  return { ...result, ...(nextRows || {}) };
}

export function sameScheduleNoteReviews(left = {}, right = {}) {
  const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
  };
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

export function scheduleNoteJobErrors(job) {
  const errors = [];
  if (job?.serviceReviewRequired) errors.push("Layanan perlu dipilih ulang dari catatan");
  if (job?.unitsReviewRequired) errors.push("Jumlah unit perlu diperiksa");
  if (String(job?.customer || "").trim().length < 2) errors.push("Nama pelanggan belum lengkap");
  if (!/^\d{8,15}$/.test(normalizePhone(job?.phone))) errors.push("Nomor WhatsApp belum valid");
  if (String(job?.address || "").trim().length < 5) errors.push("Alamat belum lengkap");
  if (!SERVICES.has(job?.service)) errors.push("Layanan belum valid");
  if (!TIME.test(String(job?.time || "")) || !TIME.test(String(job?.time_end || ""))) errors.push("Jam mulai/selesai belum valid");
  if (!Number.isInteger(Number(job?.units)) || Number(job.units) < 1 || Number(job.units) > 100) errors.push("Jumlah unit belum valid");
  if (!String(job?.team_slot || "").trim()) errors.push("Tim Planning belum dipilih");
  if (!String(job?.teknisi || "").trim()) errors.push("Teknisi belum dipilih");
  return errors;
}

export function scheduleNoteJobsPayload(jobs) {
  return jobs.map(job => ({
    id: job.orderDraftId,
    customer: String(job.customer || "").trim(),
    phone: normalizePhone(job.phone),
    address: String(job.address || "").trim(),
    area: String(job.area || "").trim(),
    service: job.service,
    type: String(job.type || "AC Split 0.5-1PK"),
    units: Number(job.units),
    teknisi: String(job.teknisi || "").trim(),
    helper: String(job.helper || "").trim() || null,
    date: job.date,
    time: job.time,
    time_end: job.time_end,
    entry_id: job.id,
    source_raw: String(job.raw || "").replace(/\s+/g, " ").trim(),
    source_block: String(job.sourceBlock || "").replace(/\s+/g, " ").trim(),
    team_slot: String(job.team_slot || "").trim(),
    notes: [String(job.groupName || "").trim(), String(job.raw || job.notes || "").trim()].filter(Boolean).join(" — "),
  }));
}

export function applyScheduleNoteJobWithdrawal(orders, result) {
  const affectedIds = new Set(result?.order_ids || []);
  const cancelled = new Map((result?.orders || []).map(order => [order.id, order]));
  return orders.flatMap(order => !affectedIds.has(order.id)
    ? [order] : cancelled.has(order.id) ? [cancelled.get(order.id)] : []);
}

export function findScheduleNoteOrderMatches(job, orders = []) {
  const phone = normalizePhone(job?.phone);
  if (!phone || !job?.date) return { exact: [], related: [] };
  const exact = [];
  const related = [];
  for (const order of orders) {
    if (order?.status === "CANCELLED" || order?.date !== job.date || normalizePhone(order.phone) !== phone) continue;
    const sameJob = String(order.time || "").slice(0, 5) === String(job.time || "").slice(0, 5)
      && String(order.service || "").toLowerCase() === String(job.service || "").toLowerCase()
      && Number(order.units) === Number(job.units);
    (sameJob ? exact : related).push(order);
  }
  return { exact, related };
}
