import { describe, expect, it } from 'vitest';
import { buildTeamPerformance, performancePeriod } from '../teamPerformance.js';

const employees = [{ id: 't', name: 'Fikri', role: 'Teknisi' }, { id: 'h', name: 'Helper', role: 'Helper' }];
const order = (id, over = {}) => ({ id, date: '2026-12-15', time: '08:00:00', time_end: '10:00:00', status: 'PAID', service: 'Cleaning', teknisi: 'Fikri', ...over });
const build = over => buildTeamPerformance({ employees, month: '2026-12', today: '2026-12-31', now: Date.parse('2026-12-31T16:00:00+07:00'), ...over });

describe('calendar-month team performance', () => {
  it('counts all six member columns and assigned_members once per employee, excluding cancelled and rescheduled jobs', () => {
    const jobs = [order('one', { teknisi: 'Other', helper3: ' FIKRI ', assigned_members: ['Fikri', 'Helper'], helper2: 'Helper' }), order('two', { teknisi2: 'Helper' }), order('cancel', { status: 'CANCELLED' }), order('reschedule', { status: 'RESCHEDULED' }), order('nov', { date: '2026-11-30' }), order('jan', { date: '2027-01-01' })];
    const result = build({ orders: [...jobs, jobs[0]] });
    expect(result.uniqueJobs).toBe(2);
    expect(result.employees.map(row => row.jobsBulan)).toEqual([2, 2]);
    expect(result.employees[0].cancelled).toBe(2);
    expect(result.employees[0].daily.reduce((sum, day) => sum + day.total, 0)).toBe(2);
    expect(result.employees[0].daily).toHaveLength(31);
  });

  it('uses exactly seven dates and labels a historical month with its own end date', () => {
    expect(performancePeriod('2026-12', '2027-01-04')).toEqual({ start: '2026-12-01', end: '2026-12-31', through: '2026-12-31', weekStart: '2026-12-25', readStart: '2026-12-01' });
    const employee = build({ orders: [order('24', { date: '2026-12-24' }), order('25', { date: '2026-12-25' }), order('31', { date: '2026-12-31' })] }).employees[0];
    expect(employee.jobsMinggu).toBe(2);
    expect(employee.jobsBulan).toBe(3);
    expect(performancePeriod('2027-01', '2027-01-02').readStart).toBe('2026-12-27');
  });

  it('uses the job month even when submission is in the next month, for helpers too', () => {
    const result = build({ today: '2027-01-04', now: Date.parse('2027-01-04T16:00:00+07:00'), orders: [order('last', { date: '2026-12-31', helper: 'Helper' })], reports: [{ id: 'r', job_id: 'last', submitted_at: '2027-01-01T02:00:00+07:00', status: 'VERIFIED' }] });
    expect(result.employees.map(row => row.onTimeRate)).toEqual([100, 100]);
    expect(result.employees[0].avgSubmitHours).toBe(16);
  });

  it('does not give a synthetic SLA score to an employee without jobs or future assignments', () => {
    const row = build({ today: '2026-12-01', now: Date.parse('2026-12-01T12:00:00+07:00'), orders: [order('future')] }).employees[0];
    expect(row.jobsBulan).toBe(1);
    expect(row.dueCount).toBe(0);
    expect(row.slaScore).toBeNull();
    expect(row.onTimeRate).toBeNull();
    expect(build({}).employees[0].slaScore).toBeNull();
  });
});

describe('monthly SLA samples', () => {
  it('handles midnight-crossing HH:mm:ss clocks in WIB independent of the browser zone', () => {
    const row = build({ orders: [order('night', { date: '2026-12-29', time: '23:00:00', time_end: '01:00:00' })], reports: [{ id: 'r', job_id: 'night', submitted_at: '2026-12-30T18:00:00Z', status: 'VERIFIED' }] }).employees[0];
    expect(row.avgSubmitHours).toBe(24);
    expect(row.onTimeRate).toBe(100);
    expect(row.laporanCount).toBe(1);
  });

  it('counts missing reports after the deadline as late, and excludes unknown timestamp values', () => {
    const row = build({ orders: [order('missing'), order('unknown'), order('valid'), order('not-due', { date: '2026-12-31', time_end: '23:00:00' })], reports: [{ id: 'r1', job_id: 'unknown', submitted: '2026-12-15', status: 'VERIFIED' }, { id: 'r2', job_id: 'valid', submitted_at: '2026-12-15T06:00:00Z', status: 'VERIFIED' }] }).employees[0];
    expect(row.dueCount).toBe(3);
    expect(row.onTimeRate).toBe(50);
    expect(row.missingReports).toBe(1);
    expect(row.unknownTimeCount).toBe(1);
  });

  it('uses assigned job invoice links for every member, and does not classify arbitrary zero invoices as repair gratis', () => {
    const row = build({ orders: [order('a', { helper: 'Helper', invoice_id: 'merged' }), order('b', { helper: 'Helper', invoice_id: 'merged' }), order('c', { helper: 'Helper' })], invoices: [{ id: 'merged', job_id: null, teknisi: 'Someone else', total: 0, status: 'PAID', repair_gratis: 'false' }, { id: 'real-free', job_id: 'c', total: 0, status: 'PAID', repair_gratis: 'gratis-garansi' }, { id: 'cancelled', job_id: 'a', total: 0, status: 'CANCELLED', repair_gratis: 'true' }] }).employees[1];
    expect(row.freeRate).toBe(50);
  });

  it('does not duplicate a report sample or count revision from another month', () => {
    const row = build({ orders: [order('a'), order('nov', { date: '2026-11-30' })], reports: [{ id: 'a1', job_id: 'a', submitted_at: '2026-12-15T12:00:00+07:00', status: 'VERIFIED' }, { id: 'a2', job_id: 'a', submitted_at: '2026-12-17T12:00:00+07:00', status: 'REVISION' }, { id: 'old', job_id: 'nov', status: 'REVISION' }] }).employees[0];
    expect(row.laporanCount).toBe(1);
    expect(row.onTimeRate).toBe(100);
    expect(row.revisi).toBe(0);
  });
});
