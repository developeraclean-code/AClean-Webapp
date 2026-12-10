// Bonus tambahan tim per hari, berlaku sejak 1 November 2026.
// Bonus ini terpisah dari kategori bonus per pekerjaan.
export const DAILY_TEAM_BONUS_START = '2026-11-01';
export const DAILY_TEAM_BONUS_TIERS = Object.freeze([
  Object.freeze({ minimum: 1250000, amount: 50000 }),
  Object.freeze({ minimum: 1750000, amount: 100000 }),
  Object.freeze({ minimum: 2500000, amount: 150000 }),
]);

export function dailyTeamBonusTier(date, netRevenue, rules = [{ effective: DAILY_TEAM_BONUS_START, tiers: DAILY_TEAM_BONUS_TIERS }]) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < DAILY_TEAM_BONUS_START) return null;
  if (typeof netRevenue !== 'number' || !Number.isFinite(netRevenue) || netRevenue < 0) return null;
  const applicable = [...rules].reverse().find(rule => rule.effective <= date);
  return applicable ? [...applicable.tiers].reverse().find(tier => netRevenue >= tier.minimum) || null : null;
}

// Results are review-only; missing HPP or invoice allocations must not become zero.
export function buildDailyTeamBonusPreview({ orders = [], bases = {}, invoices = {}, inventory = [], costForInvoice, excludedOrderIds = [], rules = [{ effective: DAILY_TEAM_BONUS_START, tiers: DAILY_TEAM_BONUS_TIERS }] }) {
  if (typeof costForInvoice !== 'function') throw new Error('Perhitungan HPP tidak tersedia');
  const groups = new Map(), issues = [], excluded = new Set(excludedOrderIds);
  for (const order of orders) {
    if (!order?.id || !order.date || order.date < DAILY_TEAM_BONUS_START) continue;
    const basis = bases[order.id];
    const invoice = invoices[basis?.invoiceId];
    // Free complaint and survey visits do not count as revenue or block their
    // team. Flag an unexpected paid invoice for review, instead of counting it.
    const service = String(order.service || '').trim().toLowerCase();
    if (service === 'complain' || service === 'survey') {
      if (invoice && invoice.status === 'PAID' && Number(basis?.resolved ? basis.total : invoice.total) > 0)
        issues.push({ orderId: order.id, reason: `${service === 'survey' ? 'Survey' : 'Complain'} memiliki invoice berbayar; periksa jenis layanan dan invoice` });
      continue;
    }
    if (!excluded.has(order.id) && invoice && invoice.status !== 'PAID') continue;
    const names = [...new Set([...(Array.isArray(order.assigned_members) ? order.assigned_members : []), order.teknisi, order.teknisi2, order.teknisi3, order.helper, order.helper2, order.helper3]
      .map(n => String(n || '').trim()).filter(Boolean))];
    const byName = new Map(names.map(name => [name.toLocaleLowerCase('id-ID'), name]));
    const members = [...byName.values()].sort((a, b) => a.toLocaleLowerCase('id-ID').localeCompare(b.toLocaleLowerCase('id-ID')));
    if (!members.length) { issues.push({ orderId: order.id, reason: 'Anggota tim tidak tercatat' }); continue; }
    const key = JSON.stringify([order.date, ...members.map(n => n.toLocaleLowerCase('id-ID'))]);
    if (!groups.has(key)) groups.set(key, { key, date: order.date, members, jobs: [], revenue: 0, cost: 0, issues: [], billingUnresolved: false });
    const group = groups.get(key);
    const entry = { id: order.id, invoiceId: basis?.invoiceId, service: order.service, excluded: excluded.has(order.id) };
    group.jobs.push(entry);
    if (entry.excluded) continue;
    if (!invoice) { group.billingUnresolved = true; group.issues.push(`${order.id}: invoice belum tersedia atau tautannya perlu diperiksa`); continue; }
    if (!basis.resolved || basis.total == null || (!Number.isFinite(Number(basis.total)) || Number(basis.total) < 0)) {
      group.billingUnresolved = true; group.issues.push(`${order.id}: ${basis.reason || 'Dasar invoice belum pasti'}`); continue;
    }
    entry.revenue = Number(basis.total);
    group.revenue += entry.revenue;
    const cost = costForInvoice({ order, materialsDetail: basis.materials_detail, inventory });
    if (!cost || (!Number.isFinite(Number(cost.total)) || Number(cost.total) < 0) || cost.missing?.length) {
      group.issues.push(`${order.id}: HPP perlu diperiksa`); continue;
    }
    entry.cost = Number(cost.total);
    group.cost += entry.cost;
  }
  const candidates = [], reviewGroups = [], belowNetGroups = [], allGroups = [];
  let belowThreshold = 0;
  for (const group of groups.values()) {
    const net = group.issues.length ? null : group.revenue - group.cost;
    const tier = net == null ? null : dailyTeamBonusTier(group.date, net, rules);
    const applicable = [...rules].reverse().find(rule => rule.effective <= group.date);
    const row = { ...group, net, minimum: applicable?.tiers[0].minimum ?? null, amount: tier?.amount || 0,
      perPerson: tier ? tier.amount / group.members.length : 0 };
    // Keep every eligible date/team group available to the unified bonus view,
    // including groups below the daily revenue threshold with material bonuses.
    allGroups.push(row);
    // Unresolved invoices have no safe upper bound; never hide them as too small.
    if (group.billingUnresolved) reviewGroups.push(row);
    // HPP cannot be negative. A fully known gross below the threshold cannot qualify.
    else if (applicable && group.revenue < applicable.tiers[0].minimum) belowThreshold++;
    else if (net != null && !tier) belowNetGroups.push(row);
    else candidates.push(row);
  }
  const sort = (a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key);
  return { groups: candidates.sort(sort), reviewGroups: reviewGroups.sort(sort), belowNetGroups: belowNetGroups.sort(sort), allGroups: allGroups.sort(sort), belowThreshold, issues };
}
