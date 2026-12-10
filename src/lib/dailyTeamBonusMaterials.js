import { detectBonusFromInvoice, effBonusStatus } from './bonus.js';

// Read-only summary: an existing row and an invoice match for the same job and
// category represent one bonus. A voided entry must not be suggested again.
export function dailyTeamMaterialSummary(group, bases, bonuses, categories) {
  const materialCategories = (categories || []).filter(category =>
    !String(category.id || '').startsWith('margin') && !String(category.id || '').startsWith('install') && category.id !== 'manual' && category.id !== 'dismissed');
  const rows = [];
  for (const job of group?.jobs || []) {
    const basis = bases?.[job.id];
    const detected = basis?.resolved ? detectBonusFromInvoice(basis.materials_detail, '', materialCategories).detected : [];
    for (const category of materialCategories) {
      const saved = (bonuses || []).filter(bonus => bonus.order_id === job.id && bonus.bonus_type === category.id);
      if (!saved.length && (job.excluded || !detected.includes(category.id))) continue;
      if (saved.length) {
        for (const entry of saved) rows.push({ jobId: job.id, category: category.id, label: category.label, id: entry.id, status: effBonusStatus(entry), amount: Number(entry.total_amount || 0), members: entry.team_members || [], saved: true });
      } else rows.push({ jobId: job.id, category: category.id, label: category.label, status: 'DETECTED', amount: Number(category.amount || 0), members: [], saved: false });
    }
  }
  return rows;
}
