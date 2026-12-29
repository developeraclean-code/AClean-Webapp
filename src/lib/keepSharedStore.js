// Retain unsaved writers across menu changes, scoped to this client and account.
// Nothing is written to browser storage, and drafts never cross account scopes.
const retainedDrafts = new WeakMap();
export function acquireKeepSharedStore(client, account) {
  const retained = retainedDrafts.get(client)?.get(account);
  retainedDrafts.get(client)?.delete(account);
  const store = retained || new KeepSharedStore(client);
  store.suspended = false;
  return store;
}
export function retainKeepSharedStore(client, account, store) {
  store.onChange = null;
  store.suspended = true;
  clearTimeout(store.timer);
  if (!store.pending.size && !store.running.size) return;
  if (!retainedDrafts.has(client)) retainedDrafts.set(client, new Map());
  retainedDrafts.get(client).set(account, store);
}

// Shared Keep writer. Server is authoritative; pending drafts remain in memory only.
export class KeepSharedStore {
  constructor(client, onChange) {
    this.client = client;
    this.onChange = onChange;
    this.notes = [];
    this.versions = new Map();
    this.saved = new Map();
    this.pending = new Map();
    this.running = new Set();
    this.failures = new Map();
    this.timer = null;
    this.revision = 0;
    this.loaded = false;
    this.suspended = false;
    this.onChangeState = () => this.onChange?.({ notes: this.notes, pending: this.pending.size, pendingIds: [...this.pending.keys()], saved: Object.fromEntries(this.saved), failures: [...this.failures.values()] });
  }
  async load() {
    const startedAtRevision = this.revision;
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await this.client.from('keep_notes').select('*').order('id').range(offset, offset + 499);
      if (error) throw error;
      rows.push(...(data || []));
      if ((data || []).length < 500) break;
    }
    // A response begun before a local change or acknowledgement is stale.
    if (startedAtRevision !== this.revision) return;
    // Never overwrite an unsaved local edit with a polling result.
    const local = new Map(this.notes.map(note => [note.id, note]));
    const remote = rows.map(row => {
      if (this.pending.has(row.id)) return local.get(row.id);
      if (row.body?.section === 'deleted') return null;
      if (row.version < (this.versions.get(row.id) || 0)) return local.get(row.id);
      this.versions.set(row.id, row.version);
      this.saved.set(row.id, { at: row.updated_at, by: row.updated_by });
      return { ...row.body, id: row.id };
    }).filter(Boolean);
    for (const [id] of this.pending) if (!rows.some(row => row.id === id) && local.has(id)) remote.push(local.get(id));
    this.notes = remote;
    this.loaded = true;
    this.onChangeState();
  }
  save(next) {
    this.revision++;
    const previous = new Map(this.notes.map(note => [note.id, note]));
    this.notes = next;
    for (const note of next) {
      if (JSON.stringify(note) === JSON.stringify(previous.get(note.id))) continue;
      const pending = this.pending.get(note.id);
      this.pending.set(note.id, { latest: note, attempt: pending?.attempt || null });
    }
    this.onChangeState();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 600);
  }
  async flush() {
    clearTimeout(this.timer);
    await Promise.all([...this.pending.keys()].map(id => this.send(id)));
  }
  async send(id) {
    if (this.suspended || this.running.has(id) || this.failures.has(id)) return;
    const pending = this.pending.get(id);
    if (!pending) return;
    const attempt = pending.attempt || { body: pending.latest, version: this.versions.get(id) || 0, mutation: crypto.randomUUID() };
    pending.attempt = attempt;
    this.running.add(id);
    let result;
    try {
      result = await this.client.rpc('save_keep_note', { p_id: id, p_body: attempt.body, p_expected_version: attempt.version, p_mutation_id: attempt.mutation });
    } catch (error) { result = { error }; }
    this.running.delete(id);
    if (result.error || !result.data?.row) {
      this.failures.set(id, { id, message: result.error?.message || 'Respons simpan kosong', conflict: ['PT409', '40001'].includes(result.error?.code) });
      this.onChangeState();
      return;
    }
    this.versions.set(id, result.data.row.version);
    this.saved.set(id, { at: result.data.row.updated_at, by: result.data.row.updated_by });
    this.revision++;
    const current = this.pending.get(id);
    if (JSON.stringify(current.latest) === JSON.stringify(attempt.body)) this.pending.delete(id);
    else current.attempt = null;
    this.onChangeState();
    if (this.pending.has(id) && !this.suspended) await this.send(id);
  }
  retry(id) { this.failures.delete(id); this.onChangeState(); return this.send(id); }
  async deletePermanent(id) {
    if (this.pending.has(id) || this.running.has(id) || this.failures.has(id)) throw new Error('Selesaikan penyimpanan catatan sebelum menghapus.');
    const version = this.versions.get(id);
    if (!version) throw new Error('Versi catatan belum tersedia. Muat ulang.');
    const { data, error } = await this.client.rpc('delete_keep_note', { p_id: id, p_expected_version: version });
    if (error || data?.row?.body?.section !== 'deleted') throw new Error('Penghapusan belum dapat dipastikan. Muat ulang untuk memeriksa status.');
    this.revision++;
    if (this.pending.has(id) || this.running.has(id)) {
      this.failures.set(id, { id, message: 'Catatan dihapus saat ada perubahan baru pada perangkat ini.', conflict: true });
      this.onChangeState();
      return;
    }
    this.notes = this.notes.filter(note => note.id !== id);
    this.versions.delete(id); this.saved.delete(id);
    this.onChangeState();
  }
  async discardDraft(id) {
    // Explicit user choice only; fetch succeeds before discarding any draft.
    const { data, error } = await this.client.from('keep_notes').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    this.revision++;
    this.pending.delete(id); this.failures.delete(id);
    this.notes = this.notes.filter(note => note.id !== id);
    if (data) { this.versions.set(id, data.version); this.saved.set(id, { at: data.updated_at, by: data.updated_by }); this.notes = [...this.notes, { ...data.body, id: data.id }]; }
    else { this.versions.delete(id); this.saved.delete(id); }
    this.onChangeState();
  }
}
