import { dailyTeamBonusPolicy, dailyTeamBonusConflicts } from './dailyTeamBonusPolicy.js';
import { loadBonusHppInventory, loadDailyHistoricalHppSources } from './bonusBillingReads.js';
import { historicalHppSuggestion } from './dailyTeamHistoricalHpp.js';
import { chooseDailyHppSuggestion, currentInvoiceHppSuggestion, currentUsageHppSuggestion } from './dailyTeamHppSuggestion.js';

export function dailyBonusPayload(group, bonuses, rules, bases, costSources) {
  if (dailyTeamBonusPolicy(group) !== 'daily' || group.issues?.length) throw new Error('Invoice dan HPP harus lengkap sebelum menyimpan bonus grup');
  if (dailyTeamBonusConflicts(group, bonuses).length) throw new Error('Bonus freon sudah tercatat; periksa sebelum menyimpan bonus grup');
  if (!rules || !Array.isArray(group.members) || !group.members.length) throw new Error('Aturan atau anggota tim belum tersedia');
  const jobs = group.jobs.filter(job => !job.excluded).map(job => {
    const basis = bases?.[job.id];
    if (!basis?.resolved || basis.shared || basis.source !== 'invoice_job') throw new Error('Invoice gabungan atau belum pasti perlu ditinjau; belum dapat disimpan sebagai bonus grup');
    let materials; try { materials = JSON.parse(basis.materials_detail || '[]'); } catch { throw new Error('Rincian invoice belum dapat diperiksa'); }
    return { id: job.id, invoiceId: job.invoiceId, revenue: job.revenue, cost: job.cost, costSource:costSources?.[job.id], materials };
  }).sort((a,b) => a.id.localeCompare(b.id));
  if (!jobs.length || jobs.some(job => !job.id || !job.invoiceId || !Number.isFinite(job.revenue) || !Number.isFinite(job.cost) || job.cost < 0 || !['manual','historical','current'].includes(job.costSource) || !Array.isArray(job.materials))) throw new Error('Dasar invoice atau HPP belum lengkap');
  return { p_date:group.date, p_members:group.members, p_jobs:jobs, p_rules_raw:rules.raw, p_expected_amount:group.amount };
}

export async function saveDailyTeamBonus(db, group, bonuses, rules, bases, costSources) {
  const payload = dailyBonusPayload(group, bonuses, rules, bases, costSources);
  const automatic = payload.p_jobs.filter(job => job.costSource !== 'manual');
  if (automatic.length) {
    const [historical,inventory] = await Promise.all([loadDailyHistoricalHppSources(db,automatic),loadBonusHppInventory(db)]);
    for (const job of automatic) {
      const previous = historicalHppSuggestion({ jobId:job.id, transactions:historical.transactions.filter(row => row.order_id===job.id), expenses:historical.expenses.filter(row => row.order_id===job.id) });
      const current = currentInvoiceHppSuggestion(bases[job.id],inventory);
      const usage = currentUsageHppSuggestion({jobId:job.id,transactions:historical.transactions.filter(row => row.order_id===job.id),expenses:historical.expenses.filter(row => row.order_id===job.id),inventory,invoiceEstimate:current});
      const suggestion = chooseDailyHppSuggestion(previous,current,usage);
      const verified = suggestion.available ? suggestion : suggestion.reviewEstimate;
      if (!verified?.available || verified.kind !== job.costSource || Math.abs(Number(verified.total)-job.cost)>0.005)
        throw new Error('HPP berubah atau belum dapat diperiksa. Refresh dan periksa kembali sebelum menyimpan.');
    }
  }
  const {data,error} = await db.rpc('save_daily_team_bonus', payload);
  if (error) throw new Error('Bonus belum dapat dipastikan tersimpan. Refresh dan periksa rekap sebelum mencoba lagi: ' + error.message);
  if (!data?.id) throw new Error('Hasil penyimpanan belum dapat dipastikan. Refresh dan periksa rekap.');
  return data;
}
