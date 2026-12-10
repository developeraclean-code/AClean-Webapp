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
  expect(result.reviewGroups[0]).toMatchObject({net:null, amount:0});
  expect(result.reviewGroups[0].issues).toHaveLength(2);
});
it('does not show a tier when another job in the same team has an unknown invoice', () => {
 const orders=[job('a',['A','B']),job('b',['A','B'])];
 const result=buildDailyTeamBonusPreview({orders,bases:{a:basis('i1',2600000)},invoices:{i1:{status:'PAID'}},costForInvoice:()=>({total:0,missing:[]})});
 expect(result.groups).toHaveLength(0);
 expect(result.reviewGroups[0].net).toBeNull();
 expect(result.reviewGroups[0].amount).toBe(0);
 expect(result.reviewGroups[0].issues.join(' ')).toContain('invoice belum tersedia');
});

it('hides below-threshold gross without HPP while retaining the boundary as a potential candidate', () => {
 const orders=[job('a',['A','B']),job('b',['C','D']),job('c',['E','F'])];
 const bases={a:basis('i1',490000),b:basis('i2',1250000),c:basis('i3',1300000)};
 const invoices={i1:{status:'PAID'},i2:{status:'PAID'},i3:{status:'PAID'}};
 const result=buildDailyTeamBonusPreview({orders,bases,invoices,costForInvoice:({order})=> order.id==='c' ? {total:100000,missing:[]} : {total:0,missing:['unverified']}});
 expect(result.belowThreshold).toBe(1);
 expect(result.allGroups.map(g => g.jobs[0].id).sort()).toEqual(['a', 'b', 'c']);
 expect(result.belowNetGroups.map(g=>g.jobs[0].id)).toEqual(['c']);
 expect(result.groups.map(g=>g.jobs[0].id)).toEqual(['b']);
 expect(result.groups[0]).toMatchObject({revenue:1250000,net:null,amount:0});
});
it('includes every paid job of a team when their combined gross crosses the threshold', () => {
 const orders=[job('a',['Boim','Usaeri']),job('b',['Usaeri','Boim']),job('c',['Boim','Usaeri'])];
 const bases={a:basis('i1',290000),b:basis('i2',450000),c:basis('i3',600000)};
 const invoices={i1:{status:'PAID'},i2:{status:'PAID'},i3:{status:'PAID'}};
 const result=buildDailyTeamBonusPreview({orders,bases,invoices,costForInvoice:()=>({total:0,missing:['unknown']})});
 expect(result.groups).toHaveLength(1);
 expect(result.groups[0].revenue).toBe(1340000);
 expect(result.groups[0].jobs.map(item=>item.id)).toEqual(['a','b','c']);
 expect(result.groups[0].net).toBeNull();
});
it('excludes a dismissed job and its HPP while keeping other team jobs', () => {
 const orders=[job('a',['A','B']),job('b',['A','B'])];
 const bases={a:basis('i1',3456000),b:basis('i2',1300000)};
 const result=buildDailyTeamBonusPreview({orders,bases,invoices:{i1:{status:'PAID'},i2:{status:'PAID'}},excludedOrderIds:['a'],costForInvoice:({order})=>({total:order.id==='a'?1372000:0,missing:[]})});
 expect(result.groups[0]).toMatchObject({revenue:1300000,cost:0,net:1300000,amount:50000});
 expect(result.groups[0].jobs.find(item=>item.id==='a').excluded).toBe(true);
});
it('does not award a daily bonus when the only job is dismissed', () => {
 const result=buildDailyTeamBonusPreview({orders:[job('a',['A','B'])],bases:{a:basis('i1',3456000)},invoices:{i1:{status:'PAID'}},excludedOrderIds:['a'],costForInvoice:()=>({total:1372000,missing:[]})});
 expect(result.allGroups[0]).toMatchObject({revenue:0,net:0,amount:0});
 expect(result.groups).toHaveLength(0);
});
it('dismissed jobs without invoices do not block the remaining team jobs', () => {
 const result=buildDailyTeamBonusPreview({orders:[job('a',['A','B']),job('b',['A','B'])],bases:{b:basis('i2',1250000)},invoices:{i2:{status:'PAID'}},excludedOrderIds:['a'],costForInvoice:()=>({total:0,missing:[]})});
 expect(result.reviewGroups).toEqual([]);
 expect(result.groups[0]).toMatchObject({amount:50000,revenue:1250000});
});

it('ignores free complain without invoice and keeps paid upgraded repairs in the same team', () => {
 const orders=[job('a',['A','B']),job('free',['A','B'],0,{service:'Complain'}),job('repair',['A','B'],0,{service:'Repair'})];
 const bases={a:basis('i1',1000000),repair:basis('i2',300000)};
 const invoices={i1:{status:'PAID',total:1000000},i2:{status:'PAID',total:300000}};
 const result=buildDailyTeamBonusPreview({orders,bases,invoices,costForInvoice:()=>({total:0,missing:[]})});
 expect(result.groups).toHaveLength(1);
 expect(result.groups[0].jobs.map(item=>item.id)).toEqual(['a','repair']);
 expect(result.groups[0]).toMatchObject({revenue:1300000,amount:50000});
 expect(result.reviewGroups).toEqual([]);
});
it('excludes survey without invoice while counting paid work of the same team', () => {
 const orders=[job('survey',['A','B'],0,{service:' Survey '}),job('repair',['A','B'],0,{service:'Repair'})];
 const result=buildDailyTeamBonusPreview({orders,bases:{repair:basis('i1',1250000)},invoices:{i1:{status:'PAID'}},costForInvoice:()=>({total:0,missing:[]})});
 expect(result.groups).toHaveLength(1);
 expect(result.groups[0]).toMatchObject({revenue:1250000,amount:50000});
 expect(result.groups[0].jobs.map(item=>item.id)).toEqual(['repair']);
 expect(result.reviewGroups).toEqual([]);
});
it('flags a survey with a positive paid invoice rather than counting it silently', () => {
 const result=buildDailyTeamBonusPreview({orders:[job('survey',['A','B'],0,{service:'SURVEY'})],bases:{survey:basis('i1',500000)},invoices:{i1:{status:'PAID',total:500000}},costForInvoice:()=>({total:0,missing:[]})});
 expect(result.allGroups).toEqual([]);
 expect(result.issues).toEqual([{orderId:'survey',reason:expect.stringContaining('Survey memiliki invoice berbayar')}]);
});
it('flags paid positive invoice still marked complain instead of treating it as upgraded', () => {
 const orders=[job('complain',['A','B'],0,{service:'Complain'})];
 const result=buildDailyTeamBonusPreview({orders,bases:{complain:basis('i1',400000)},invoices:{i1:{status:'PAID',total:400000}},costForInvoice:()=>({total:0,missing:[]})});
 expect(result.groups).toEqual([]);
 expect(result.issues[0].reason).toMatch(/periksa jenis layanan/);
});

it('does not flag a free complain allocated zero on a shared paid invoice', () => {
 const orders=[job('complain',['A','B'],0,{service:'Complain'})];
 const result=buildDailyTeamBonusPreview({orders,bases:{complain:basis('i1',0)},invoices:{i1:{status:'PAID',total:1000000}},costForInvoice:()=>({total:0,missing:[]})});
 expect(result.issues).toEqual([]);
});
