// Save only if the target still matches the value the editor opened with.
export async function saveProjectTarget(client, { id, start, previousTarget, target }) {
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(target || '')) throw new Error('Pilih tanggal target yang valid.');
  const parsed = new Date(`${target}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== target) throw new Error('Pilih tanggal target yang valid.');
  if (start && target < start) throw new Error('Target tidak boleh sebelum tanggal mulai proyek.');
  let query = client.from('project_projects').update({ target }).eq('id', id);
  query = start == null ? query.is('mulai', null) : query.eq('mulai', start);
  query = previousTarget == null ? query.is('target', null) : query.eq('target', previousTarget);
  const { data, error } = await query.select('id,target').maybeSingle();
  if (error) throw new Error(`Target belum dapat dikonfirmasi: ${error.message}. Muat ulang sebelum mencoba lagi.`);
  if (!data || data.id !== id || data.target !== target) throw new Error('Target tidak berubah atau sudah diubah pengguna lain. Muat ulang project sebelum mencoba lagi.');
  return data.target;
}
