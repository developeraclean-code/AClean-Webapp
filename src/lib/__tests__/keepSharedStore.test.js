import { describe, it, expect, vi } from 'vitest';
import { acquireKeepSharedStore, retainKeepSharedStore, KeepSharedStore } from '../keepSharedStore.js';

function server(conflictCode = 'PT409') {
  const rows = new Map();
  let fail = false;
  const requests = [];
  return { rows, requests, failNext() { fail = true; }, client: {
    from() { return { select() { return { order() { return { range: async (start, end) => ({ data: [...rows.values()].slice(start, end + 1), error: null }) }; }, eq(_key, id) { return { maybeSingle: async () => ({ data: rows.get(id) || null, error: null }) }; } }; } }; },
    async rpc(name, args) {
      requests.push(args);
      if (fail) { fail = false; return { error: { message: 'offline' } }; }
      const old = rows.get(args.p_id);
      if (name === 'delete_keep_note') {
        if (!old || old.version !== args.p_expected_version || old.body.section !== 'trash') return { error: { code: conflictCode, message: 'konflik' } };
        const row = { ...old, body: { section: 'deleted' }, version: old.version + 1 };
        rows.set(row.id, row); return { data: { row } };
      }
      if (old?.mutation === args.p_mutation_id) return { data: { row: old } };
      if ((old?.version || 0) !== args.p_expected_version) return { error: { code: conflictCode, message: 'konflik' } };
      const row = { id: args.p_id, body: args.p_body, version: (old?.version || 0) + 1, mutation: args.p_mutation_id, updated_at: '2026-12-11T03:10:00Z', updated_by: 'Admin' };
      rows.set(row.id, row); return { data: { row } };
    },
  } };
}

describe('Keep shared storage', () => {
  it('does not start queued mutations while detached and resumes only after reacquiring the same account', async () => {
    vi.useFakeTimers();
    try {
      const api = server(); const a = acquireKeepSharedStore(api.client, 'owner');
      await a.load(); a.save([{ id: 'one', title: 'draf menunggu debounce' }]);
      retainKeepSharedStore(api.client, 'owner', a);
      await a.flush(); await vi.advanceTimersByTimeAsync(1000);
      expect(api.requests).toHaveLength(0);
      const resumed = acquireKeepSharedStore(api.client, 'owner');
      await resumed.flush(); expect(api.requests).toHaveLength(1);
      expect(api.rows.get('one').body.title).toBe('draf menunggu debounce');
    } finally { vi.useRealTimers(); }
  });
  it('retains unsaved state and its mutation key per account/client without retaining a mounted callback', async () => {
    const api = server(); const a = acquireKeepSharedStore(api.client, 'owner');
    a.onChange = vi.fn(); await a.load(); api.failNext();
    a.save([{ id: 'one', title: 'draf' }]); await a.flush();
    const mutation = api.requests[0].p_mutation_id;
    retainKeepSharedStore(api.client, 'owner', a);
    expect(a.onChange).toBeNull();
    expect(acquireKeepSharedStore(api.client, 'other')).not.toBe(a);
    expect(acquireKeepSharedStore(server().client, 'owner')).not.toBe(a);
    const resumed = acquireKeepSharedStore(api.client, 'owner');
    expect(resumed).toBe(a); expect(resumed.loaded).toBe(true);
    await resumed.load(); expect(resumed.notes[0].title).toBe('draf');
    await resumed.retry('one'); expect(api.requests[1].p_mutation_id).toBe(mutation);
  });
  it('does not retain clean server snapshots after leaving a menu', async () => {
    const api = server(); const a = acquireKeepSharedStore(api.client, 'owner');
    await a.load(); retainKeepSharedStore(api.client, 'owner', a);
    expect(acquireKeepSharedStore(api.client, 'owner')).not.toBe(a);
  });
  it.each(['PT409', '40001'])('retains drafts on %s conflict and waits for an explicit user decision', async code => {
    const api = server(code); const a = new KeepSharedStore(api.client, vi.fn()); const b = new KeepSharedStore(api.client, vi.fn());
    await a.load(); a.save([{ id: 'one', title: 'awal' }]); await a.flush();
    await b.load(); expect(b.saved.get('one')).toEqual({ at: '2026-12-11T03:10:00Z', by: 'Admin' });
    a.save([{ id: 'one', title: 'Owner' }]); await a.flush();
    expect(a.saved.get('one')).toEqual({ at: '2026-12-11T03:10:00Z', by: 'Admin' });
    b.save([{ id: 'one', title: 'Admin' }]); await b.flush();
    expect(b.failures.get('one').conflict).toBe(true); expect(b.notes[0].title).toBe('Admin');
    const requestCount = api.requests.length; await b.flush(); expect(api.requests).toHaveLength(requestCount);
    await b.load(); expect(b.notes[0].title).toBe('Admin');
    await b.discardDraft('one'); expect(b.notes[0].title).toBe('Owner');
  });
  it('retains the same idempotency key after a network failure and sends later edits', async () => {
    const api = server(); const a = new KeepSharedStore(api.client, vi.fn()); await a.load();
    api.failNext(); a.save([{ id: 'one', title: 'awal' }]); await a.flush();
    expect(a.pending.size).toBe(1); const key = api.requests[0].p_mutation_id;
    a.save([{ id: 'one', title: 'baru' }]); await a.retry('one');
    expect(api.requests[1].p_mutation_id).toBe(key); expect(api.rows.get('one').body.title).toBe('baru');
    expect(a.pending.size).toBe(0);
  });
  it('menghapus hanya setelah konfirmasi server dan menyaring penanda pada perangkat lain', async () => {
    const api = server(); const a = new KeepSharedStore(api.client, vi.fn()); const b = new KeepSharedStore(api.client, vi.fn());
    await a.load(); a.save([{ id: 'one', title: 'Hapus', section: 'trash' }]); await a.flush(); await b.load();
    await a.deletePermanent('one'); expect(a.notes).toHaveLength(0); await b.load(); expect(b.notes).toHaveLength(0);
    expect(api.rows.get('one').body).toEqual({ section: 'deleted' });
  });
  it('tidak menghapus saat perubahan belum disimpan', async () => {
    const api = server(); const a = new KeepSharedStore(api.client, vi.fn()); await a.load();
    a.save([{ id: 'one', title: 'Hapus', section: 'trash' }]);
    await expect(a.deletePermanent('one')).rejects.toThrow('Selesaikan penyimpanan');
    expect(a.notes).toHaveLength(1); await a.flush();
  });
});
