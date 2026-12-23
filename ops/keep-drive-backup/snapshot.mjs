// Pure preparation and validation only. No production connections or credentials.
const DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const format = 'aclean.keep.snapshot.v1';
export function createSnapshot(rows, createdAt = new Date().toISOString()) {
  if (!Array.isArray(rows) || !Number.isFinite(Date.parse(createdAt))) throw new Error('Snapshot tidak valid');
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) || !row.body || typeof row.body !== 'object' || Array.isArray(row.body) || !Number.isInteger(row.version) || row.version < 1) throw new Error('Data catatan tidak valid atau ID ganda');
    ids.add(row.id);
  }
  return { format, createdAt: new Date(createdAt).toISOString(), count: rows.length, notes: structuredClone(rows) };
}
export function validateSnapshot(snapshot) {
  if (!snapshot || snapshot.format !== format || !Array.isArray(snapshot.notes) || snapshot.count !== snapshot.notes.length) throw new Error('Arsip tidak valid');
  createSnapshot(snapshot.notes, snapshot.createdAt);
  return true;
}
export function renderNote(row) {
  createSnapshot([row]);
  const n = row.body;
  const lines = [String(n.title || 'Tanpa judul'), '', `ID: ${row.id}`, `Versi Keep: ${row.version}`, `Terakhir disimpan: ${row.updated_at || '-'}`, `Status: ${n.section || 'active'}`, ''];
  if (n.content) lines.push(String(n.content), '');
  for (const day of DAYS) {
    lines.push(`${day}${n.dates?.[day] ? ` — ${n.dates[day]}` : ''}`, String(n.days?.[day] || ''));
    for (const team of Array.isArray(n.teams?.[day]) ? n.teams[day] : []) lines.push(String(team.name || 'Tim'), String(team.text || ''));
    lines.push('');
  }
  return lines.join('\n');
}
export function isScheduledWib(instant) {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) throw new Error('Waktu tidak valid');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Jakarta', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(date).map(p => [p.type,p.value]));
  return parts.minute === '00' && Number(parts.hour) >= 6 && Number(parts.hour) <= 20;
}
