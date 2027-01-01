import { ORDER_DONE_STATUSES } from '../constants/status.js';
import { getLocalDate, shiftDateStr } from './dateTime.js';
import { isFieldOrderAssigned } from './fieldReportWorkflow.js';
import { scheduleEndDate, scheduleMinutes } from './scheduleTime.js';

const DONE = new Set(ORDER_DONE_STATUSES);
const EXCLUDED = new Set(['CANCELLED', 'RESCHEDULED']);
const HOUR = 3600000;
const unique = rows => [...new Map(rows.filter(row => row?.id).map(row => [row.id, row])).values()];
const percent = (count, total) => total ? Math.round(count / total * 100) : null;

export const isActiveFieldEmployee = employee => employee?.active !== false && employee?.status !== 'inactive';

export function performancePeriod(month, today = getLocalDate()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new Error('Bulan tidak valid');
  const [year, number] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  const through = today < end ? today : end;
  const weekStart = shiftDateStr(through, -6);
  return { start, end, through, weekStart, readStart: weekStart < start ? weekStart : start };
}

// Database clocks are WIB time without a zone; timestamps are instants.
// Do not append ':00' to a PostgreSQL HH:mm:ss value or use the browser zone.
function scheduledEnd(order) {
  const hasEnd = Number.isFinite(scheduleMinutes(order.time_end));
  const time = hasEnd ? order.time_end : order.time;
  if (!Number.isFinite(scheduleMinutes(time))) return null;
  const date = hasEnd ? scheduleEndDate(order.date, order.time, order.time_end) || order.date : order.date;
  const ms = Date.parse(`${date}T${time.length === 5 ? time + ':00' : time}+07:00`);
  return Number.isFinite(ms) ? ms : null;
}

function submittedTime(report) {
  if (['PENDING', 'DRAFT', 'REJECTED'].includes(report?.status)) return null;
  for (const value of [report?.submitted_at, report?.submitted]) {
    // A date-only legacy value cannot establish on-time submission.
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value || '')) continue;
    const timestamp = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(value) ? value : value + '+07:00';
    const ms = Date.parse(timestamp);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

export function buildTeamPerformance({ employees = [], orders = [], reports = [], invoices = [], month, today = getLocalDate(), now = Date.now() }) {
  const period = performancePeriod(month, today);
  const allOrders = unique(orders);
  const monthly = allOrders.filter(order => order.date >= period.start && order.date <= period.end);
  const active = monthly.filter(order => !EXCLUDED.has(order.status));
  const reportMap = new Map();
  for (const report of reports) {
    const id = report.job_id || report.order_id;
    if (!id) continue;
    const previous = reportMap.get(id);
    // Defensive de-duplication for legacy imports: a job is one report sample.
    if (!previous || (submittedTime(report) != null && (submittedTime(previous) == null || submittedTime(report) < submittedTime(previous)))) reportMap.set(id, report);
  }
  const invoiceRows = unique(invoices).filter(invoice => invoice.status !== 'CANCELLED');
  const isDue = order => {
    const end = scheduledEnd(order);
    return end == null ? order.date < today : end <= now;
  };
  const hasReport = order => {
    const report = reportMap.get(order.id);
    return report && !['PENDING', 'DRAFT', 'REJECTED'].includes(report.status);
  };
  const result = employees.map(employee => {
    const jobs = active.filter(order => isFieldOrderAssigned(order, employee.name));
    const week = allOrders.filter(order => !EXCLUDED.has(order.status) && order.date >= period.weekStart && order.date <= period.through && isFieldOrderAssigned(order, employee.name));
    const due = jobs.filter(isDue);
    const done = jobs.filter(order => DONE.has(order.status));
    const stuckJobs = due.filter(order => !DONE.has(order.status) && !hasReport(order) && !invoiceRows.some(invoice => invoice.id === order.invoice_id || invoice.job_id === order.id));
    const samples = [];
    let unknownTimeCount = 0;
    for (const order of due) {
      const end = scheduledEnd(order);
      const report = reportMap.get(order.id);
      const submitted = submittedTime(report);
      if (end == null || (hasReport(order) && submitted == null)) { unknownTimeCount++; continue; }
      if (submitted != null && submitted <= now) samples.push({ hours: Math.max(0, (submitted - end) / HOUR), onTime: submitted <= end + 24 * HOUR });
      else if (now > end + 24 * HOUR) samples.push({ hours: null, onTime: false });
    }
    const knownHours = samples.filter(sample => sample.hours != null);
    const ownInvoices = invoiceRows.filter(invoice => jobs.some(order => order.id === invoice.job_id || order.invoice_id === invoice.id));
    // Zero totals can be discounts, surveys or a merged source; they do not
    // establish a warranty repair. Use the actual invoice flag.
    const free = ownInvoices.filter(invoice => invoice.repair_gratis === true || ['true', 'gratis-garansi', 'gratis-customer'].includes(invoice.repair_gratis));
    const onTimeRate = percent(samples.filter(sample => sample.onTime).length, samples.length);
    const komplainRate = percent(due.filter(order => order.status === 'COMPLAINT' || String(order.service).trim().toLowerCase() === 'complain').length, due.length);
    const dueInvoices = ownInvoices.filter(invoice => due.some(order => order.id === invoice.job_id || order.invoice_id === invoice.id));
    const freeRate = percent(free.filter(invoice => dueInvoices.includes(invoice)).length, dueInvoices.length);
    const completionRate = percent(due.filter(order => DONE.has(order.status)).length, due.length);
    const components = [[completionRate, .4], [onTimeRate, .3], [komplainRate == null ? null : Math.max(0, 100 - komplainRate * 5), .2], [freeRate == null ? null : Math.max(0, 100 - freeRate * 4), .1]].filter(([value]) => value != null);
    const slaScore = !due.length ? null : Math.round(components.reduce((sum, [value, weight]) => sum + value * weight, 0) / components.reduce((sum, [, weight]) => sum + weight, 0));
    const daily = [];
    for (let date = period.start; date <= period.end; date = shiftDateStr(date, 1)) {
      const dayJobs = jobs.filter(order => order.date === date);
      daily.push({ date, total: dayJobs.length, done: dayJobs.filter(order => DONE.has(order.status)).length, jobs: dayJobs });
    }
    return {
      ...employee, jobs, daily, jobsBulan: jobs.length, selesaiBulan: done.length,
      jobsHari: jobs.filter(order => order.date === today).length,
      cancelled: monthly.filter(order => EXCLUDED.has(order.status) && isFieldOrderAssigned(order, employee.name)).length,
      jobsMinggu: week.length, selesai: week.filter(order => DONE.has(order.status)).length,
      laporanMinggu: week.filter(hasReport).length,
      revisi: jobs.filter(order => reportMap.get(order.id)?.status === 'REVISION').length,
      stuck: stuckJobs.length, stuckJobs,
      totalOrders: jobs.length, completedThisM: done.length, dueCount: due.length,
      completionRate, onTimeRate, komplainRate, freeRate, slaScore,
      avgSubmitHours: knownHours.length ? knownHours.reduce((sum, sample) => sum + sample.hours, 0) / knownHours.length : null,
      laporanCount: samples.length, unknownTimeCount, missingReports: samples.filter(sample => sample.hours == null).length,
      daysWorked: daily.filter(day => day.total > 0).length,
    };
  });
  return { period, employees: result, uniqueJobs: active.length, cancelled: monthly.length - active.length };
}
