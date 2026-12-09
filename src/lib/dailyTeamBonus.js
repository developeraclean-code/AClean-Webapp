// Bonus tambahan tim per hari, berlaku sejak 1 November 2026.
// Bonus ini terpisah dari kategori bonus per pekerjaan.
export const DAILY_TEAM_BONUS_START = '2026-11-01';
export const DAILY_TEAM_BONUS_TIERS = Object.freeze([
  Object.freeze({ minimum: 1250000, amount: 50000 }),
  Object.freeze({ minimum: 1750000, amount: 100000 }),
  Object.freeze({ minimum: 2500000, amount: 150000 }),
]);

export function dailyTeamBonusTier(date, netRevenue) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < DAILY_TEAM_BONUS_START) return null;
  if (typeof netRevenue !== 'number' || !Number.isFinite(netRevenue) || netRevenue < 0) return null;
  return [...DAILY_TEAM_BONUS_TIERS].reverse().find(tier => netRevenue >= tier.minimum) || null;
}

// Results are review-only; missing HPP or invoice allocations must not become zero.
export function buildDailyTeamBonusPreview({ orders = [], bases = {}, invoices = {}, inventory = [], costForInvoice }) {
  if (typeof costForInvoice !== 'function') throw new Error('Perhitungan HPP tidak tersedia');
  const groups = new Map(), issues = [];
  for (const order of orders) {
    if (!order?.id || !order.date || order.date < DAILY_TEAM_BONUS_START) continue;
    const basis = bases[order.id];
    const invoice = invoices[basis?.invoiceId];
    if (invoice && invoice.status !== 'PAID') continue;
    const names = [...new Set([...(Array.isArray(order.assigned_members) ? order.assigned_members : []), order.teknisi, order.teknisi2, order.teknisi3, order.helper, order.helper2, order.helper3]
      .map(n => String(n || '').trim()).filter(Boolean))];
    const byName = new Map(names.map(name => [name.toLocaleLowerCase('id-ID'), name]));
    const members = [...byName.values()].sort((a, b) => a.toLocaleLowerCase('id-ID').localeCompare(b.toLocaleLowerCase('id-ID')));
    if (!members.length) { issues.push({ orderId: order.id, reason: 'Anggota tim tidak tercatat' }); continue; }
    const key = JSON.stringify([order.date, ...members.map(n => n.toLocaleLowerCase('id-ID'))]);
    if (!groups.has(key)) groups.set(key, { key, date: order.date, members, jobs: [], revenue: 0, cost: 0, issues: [] });
    const group = groups.get(key);
    const entry = { id: order.id, invoiceId: basis?.invoiceId };
    group.jobs.push(entry);
    if (!invoice) { group.issues.push(`${order.id}: invoice belum tersedia atau tautannya perlu diperiksa`); continue; }
    if (!basis.resolved || basis.total == null || !Number.isFinite(Number(basis.total))) {
      group.issues.push(`${order.id}: ${basis.reason || 'Dasar invoice belum pasti'}`); continue;
    }
    entry.revenue = Number(basis.total);
    const cost = costForInvoice({ order, materialsDetail: basis.materials_detail, inventory });
    if (!cost || !Number.isFinite(Number(cost.total)) || cost.missing?.length) {
      group.issues.push(`${order.id}: HPP historis perlu diperiksa`); continue;
    }
    entry.cost = Number(cost.total);
    group.revenue += entry.revenue;
    group.cost += entry.cost;
  }
  return { groups: [...groups.values()].map(group => {
    const net = group.revenue - group.cost;
    const tier = group.issues.length ? null : dailyTeamBonusTier(group.date, net);
    return { ...group, net: group.issues.length ? null : net, amount: tier?.amount || 0,
      perPerson: tier ? tier.amount / group.members.length : 0 };
  }).sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key)), issues };
}
