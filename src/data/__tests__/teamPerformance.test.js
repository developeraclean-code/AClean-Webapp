import { describe, expect, it } from 'vitest';
import { loadTeamPerformance } from '../teamPerformance.js';

function database(orders, { failReport = false } = {}) {
  const calls = [];
  return { calls, from(table) {
    const call = { table, filters: [], order: [] }; calls.push(call);
    const query = {
      select(columns) { call.columns = columns; return query; },
      gte(column, value) { call.filters.push(['gte', column, value]); return query; },
      lte(column, value) { call.filters.push(['lte', column, value]); return query; },
      in(column, values) { call.ids = values; call.field = column; return query; },
      order(column) { call.order.push(column); return query; },
      async range(from, to) {
        call.range = [from, to];
        if (table === 'service_reports' && failReport) return { error: { message: 'report unavailable' } };
        if (table === 'orders') return { data: orders.slice(from, to + 1) };
        if (table === 'service_reports') return { data: call.ids.map(id => ({ id: 'r-' + id, job_id: id })) };
        if (table === 'invoices') return { data: call.field === 'id' ? call.ids.map(id => ({ id })) : [] };
        throw new Error('Unexpected table: ' + table);
      },
    }; return query;
  } };
}
describe('complete monthly performance read', () => {
  it('reads beyond the bootstrap and PostgREST page caps, with batched report and invoice links', async () => {
    const orders = Array.from({ length: 1003 }, (_, i) => ({ id: 'J' + i, invoice_id: 'I' + i }));
    const db = database(orders);
    const result = await loadTeamPerformance(db, '2026-12', '2026-12-31');
    expect(result.orders).toHaveLength(1003);
    expect(result.reports).toHaveLength(1003);
    expect(result.invoices).toHaveLength(1003);
    expect(db.calls.filter(call => call.table === 'orders').map(call => call.range)).toEqual([[0, 499], [500, 999], [1000, 1499]]);
    expect(db.calls[0].filters).toEqual([['gte', 'date', '2026-12-01'], ['lte', 'date', '2026-12-31']]);
    expect(db.calls[0].order).toEqual(['date', 'id']);
    expect(db.calls.filter(call => call.ids).every(call => call.ids.length <= 100)).toBe(true);
    expect(db.calls.some(call => call.table === 'service_reports' && call.filters.length)).toBe(false);
  });
  it('fails the whole read when a dependent dataset cannot be loaded', async () => {
    await expect(loadTeamPerformance(database([{ id: 'a' }], { failReport: true }), '2026-12', '2026-12-31')).rejects.toThrow('report unavailable');
  });
});
