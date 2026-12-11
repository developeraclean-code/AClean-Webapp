import { describe, expect, it, vi } from 'vitest';
import { saveProjectTarget } from '../projectTarget.js';

function clientWith(result) {
  const calls = [];
  const query = {
    update(value) { calls.push(['update', value]); return this; },
    eq(field, value) { calls.push(['eq', field, value]); return this; },
    is(field, value) { calls.push(['is', field, value]); return this; },
    select(value) { calls.push(['select', value]); return this; },
    async maybeSingle() { return result; },
  };
  return { client: { from: vi.fn(() => query) }, calls };
}
const project = { id: 'project-1', start: '2026-11-09', previousTarget: '2026-11-14', target: '2026-12-12' };

describe('project target save', () => {
  it('updates only the target when the start and prior target still match', async () => {
    const { client, calls } = clientWith({ data: { id: project.id, target: project.target }, error: null });
    expect(await saveProjectTarget(client, project)).toBe('2026-12-12');
    expect(client.from).toHaveBeenCalledWith('project_projects');
    expect(calls).toEqual([['update', { target: '2026-12-12' }], ['eq', 'id', project.id], ['eq', 'mulai', project.start], ['eq', 'target', project.previousTarget], ['select', 'id,target']]);
  });
  it('rejects invalid dates before contacting the database', async () => {
    const { client } = clientWith({});
    await expect(saveProjectTarget(client, { ...project, target: '2026-02-30' })).rejects.toThrow('valid');
    await expect(saveProjectTarget(client, { ...project, target: '2026-11-08' })).rejects.toThrow('sebelum');
    expect(client.from).not.toHaveBeenCalled();
  });
  it('does not claim success when the row changed or the request fails', async () => {
    const conflict = clientWith({ data: null, error: null });
    await expect(saveProjectTarget(conflict.client, project)).rejects.toThrow('Muat ulang');
    const failed = clientWith({ data: null, error: { message: 'network timeout' } });
    await expect(saveProjectTarget(failed.client, project)).rejects.toThrow('belum dapat dikonfirmasi');
  });
  it('checks null start and target correctly', async () => {
    const { client, calls } = clientWith({ data: { id: project.id, target: project.target }, error: null });
    await saveProjectTarget(client, { ...project, start: null, previousTarget: null });
    expect(calls).toContainEqual(['is', 'mulai', null]);
    expect(calls).toContainEqual(['is', 'target', null]);
  });
});
