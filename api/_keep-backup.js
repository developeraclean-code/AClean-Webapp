// Read-only Keep export for the independently hosted backup worker.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const PAGE = 200;
const MAX_NOTES = 20000;
function tokenMatches(expected, provided) {
  if (typeof expected !== 'string' || expected.length < 32 || typeof provided !== 'string' || !provided) return false;
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(expected), digest(provided));
}
async function readAll(db, table, key, limit) {
  const rows = [];
  for (let offset = 0; offset <= limit; offset += PAGE) {
    const {data,error} = await db.from(table).select('*').order(key).range(offset,offset + PAGE - 1);
    if (error || !Array.isArray(data) || data.length > PAGE) throw new Error('Gagal membaca sumber');
    rows.push(...data);
    if (rows.length > limit) throw new Error('Batas catatan terlampaui');
    if (data.length < PAGE) break;
  }
  const ids = new Set();
  for (const row of rows) {
    if (typeof row[key] !== 'string' || ids.has(row[key]) || !Number.isInteger(row.version) || !row.body || typeof row.body !== 'object' || Array.isArray(row.body)) throw new Error('Data sumber tidak valid');
    ids.add(row[key]);
  }
  return rows;
}
async function readState(db) {
  const notes = await readAll(db, 'keep_notes', 'id', MAX_NOTES);
  const history = await readAll(db, 'keep_note_history', 'history_id', MAX_NOTES * 5);
  const ids = new Set(notes.map(row => row.id));
  if (history.some(row => !ids.has(row.note_id))) throw new Error('Riwayat tidak lengkap');
  return {notes, history};
}
export async function createKeepBackupSnapshot(db) {
  // Fail closed when either complete scan differs, including history changes.
  const first = await readState(db);
  const second = await readState(db);
  if (JSON.stringify(first) !== JSON.stringify(second)) throw new Error('Sumber berubah saat dibaca');
  return {format:'aclean.keep.snapshot.v1', createdAt:new Date().toISOString(), count:second.notes.length, notes:second.notes, historyCount:second.history.length, history:second.history};
}
export async function keepBackup(req, res) {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({error:'Method not allowed'});
  const configured = process.env.KEEP_BACKUP_TOKEN;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!configured || configured.length < 32 || !url || !key) return res.status(503).json({error:'Backup belum dikonfigurasi'});
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ') || !tokenMatches(configured,auth.slice(7))) return res.status(401).json({error:'Akses ditolak'});
  try {
    const db = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    return res.status(200).json(await createKeepBackupSnapshot(db));
  } catch { return res.status(503).json({error:'Sumber belum stabil atau tidak tersedia'}); }
}
