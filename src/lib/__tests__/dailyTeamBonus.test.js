import { describe, expect, it } from 'vitest';
import { dailyTeamBonusTier } from '../dailyTeamBonus.js';

describe('daily team bonus tier', () => {
  it.each([
    ['2026-10-31', 5000000, null],
    ['2026-11-01', 1249999, null],
    ['2026-11-01', 1250000, 50000],
    ['2026-12-01', 1749999, 50000],
    ['2026-12-01', 1750000, 100000],
    ['2027-01-01', 2499999, 100000],
    ['2027-01-01', 2500000, 150000],
    ['2028-01-01', 5000000, 150000],
  ])('%s with %s applies only the highest eligible tier', (date, net, amount) => {
    expect(dailyTeamBonusTier(date, net)?.amount ?? null).toBe(amount);
  });
  it.each([null, undefined, NaN, Infinity, -1, '2500000'])('rejects invalid revenue %s', net => {
    expect(dailyTeamBonusTier('2026-11-01', net)).toBeNull();
  });
});

import { buildDailyTeamBonusPreview } from '../dailyTeamBonus.js';
const job = (id, who, amount, extra = {}) => ({ id, date: '2026-11-04', teknisi: who[0], helper: who[1], ...extra });
const basis = (id, total) => ({ resolved: true, total, invoiceId: id, materials_detail: '[]' });
it('groups by date and exact members, includes paid invoices only, then divides the highest tier', () => {
  const orders = [job('a', ['A','B']), job('b', ['B','A']), job('c', ['A','C']), job('d', ['A','B'])];
  const bases = { a: basis('i1', 800000), b: basis('i2', 1100000), c: basis('i3', 1250000), d: basis('i4', 3000000) };
  const invoices = { i1: {status:'PAID'}, i2:{status:'PAID'}, i3:{status:'PAID'}, i4:{status:'UNPAID'} };
  const result = buildDailyTeamBonusPreview({ orders, bases, invoices, costForInvoice: () => ({ total: 0, missing: [] }) });
  expect(result.groups).toHaveLength(2);
  const ab = result.groups.find(g => g.members.join(',') === 'A,B');
  expect(ab).toMatchObject({ net: 1900000, amount: 100000, perPerson: 50000 });
  expect(ab.jobs.map(x => x.id)).toEqual(['a','b']);
  expect(result.groups.find(g => g.members.join(',') === 'A,C').amount).toBe(50000);
});
it('does not award when HPP or billing allocation cannot be verified', () => {
  const orders = [job('a', ['A','B']), job('b', ['A','B'])];
  const bases = {a: basis('i1', 2000000), b: {...basis('i2', 300000), resolved:false}};
  const invoices = {i1:{status:'PAID'},i2:{status:'PAID'}};
  const result = buildDailyTeamBonusPreview({ orders, bases, invoices, costForInvoice: () => ({ total:0, missing:[{name:'missing'}] }) });
  expect(result.groups[0]).toMatchObject({net:null, amount:0});
  expect(result.groups[0].issues).toHaveLength(2);
});
it('does not show a tier when another job in the same team has an unknown invoice', () => {
 const orders=[job('a',['A','B']),job('b',['A','B'])];
 const result=buildDailyTeamBonusPreview({orders,bases:{a:basis('i1',2600000)},invoices:{i1:{status:'PAID'}},costForInvoice:()=>({total:0,missing:[]})});
 expect(result.groups).toHaveLength(1);
 expect(result.groups[0].net).toBeNull();
 expect(result.groups[0].amount).toBe(0);
 expect(result.groups[0].issues.join(' ')).toContain('invoice belum tersedia');
});
