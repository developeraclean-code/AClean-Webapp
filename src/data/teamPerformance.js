// Read complete, bounded monthly cohorts independently of the bootstrap cache.
import { performancePeriod } from '../lib/teamPerformance.js';

const ORDER_COLS = 'id,date,time,time_end,status,service,customer,teknisi,teknisi2,teknisi3,helper,helper2,helper3,assigned_members,invoice_id';
const INVOICE_COLS = 'id,job_id,status,total,repair_gratis';
async function pages(query) {
  const rows = [];
  for (let from = 0; from < 20000; from += 500) {
    const { data, error } = await query().range(from, from + 499);
    if (error) throw new Error(error.message || 'Data performa gagal dimuat');
    rows.push(...(data || []));
    if ((data || []).length < 500) return rows;
  }
  throw new Error('Data periode melebihi batas pembacaan aman');
}
async function byIds(db, table, columns, field, ids) {
  const rows = [];
  const keys = [...new Set(ids.filter(Boolean))];
  for (let offset = 0; offset < keys.length; offset += 100) {
    rows.push(...await pages(() => db.from(table).select(columns).in(field, keys.slice(offset, offset + 100)).order('id')));
  }
  return rows;
}
export async function loadTeamPerformance(db, month, today) {
  const period = performancePeriod(month, today);
  const orders = await pages(() => db.from('orders').select(ORDER_COLS).gte('date', period.readStart).lte('date', period.end).order('date').order('id'));
  const ids = orders.map(order => order.id);
  const [reports, linkedInvoices, jobInvoices] = await Promise.all([
    byIds(db, 'service_reports', 'id,job_id,submitted_at,submitted,status', 'job_id', ids),
    byIds(db, 'invoices', INVOICE_COLS, 'id', orders.map(order => order.invoice_id)),
    byIds(db, 'invoices', INVOICE_COLS, 'job_id', ids),
  ]);
  const invoices = [...new Map([...linkedInvoices, ...jobInvoices].map(invoice => [invoice.id, invoice])).values()];
  return { orders, reports, invoices };
}
