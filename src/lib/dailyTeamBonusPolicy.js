// An unresolved daily calculation must not be treated as a failed threshold:
// choosing a material bonus in that state could later duplicate a daily bonus.
export function dailyTeamBonusPolicy(group) {
  if (group && !group.billingUnresolved && Number.isFinite(group.revenue) && Number.isFinite(group.minimum) && group.revenue < group.minimum) return 'material';
  if (!group || group.billingUnresolved || group.net == null || !Number.isFinite(group.net)) {
    return 'review';
  }
  return Number(group.amount) > 0 ? 'daily' : 'material';
}

// Existing entries are never altered automatically. They must be reviewed
// before a new bonus can be recorded for the same group.
export function dailyTeamBonusConflicts(group, bonuses = []) {
  const jobIds = new Set((group?.jobs || []).map(job => job.id));
  return bonuses.filter(bonus => jobIds.has(bonus.order_id) && bonus.bonus_type === 'freon' && (bonus.status !== 'VOID' || bonus.paid_at != null));
}
