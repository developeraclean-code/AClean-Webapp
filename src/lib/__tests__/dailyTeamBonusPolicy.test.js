import { describe, expect, it } from 'vitest';
import { dailyTeamBonusConflicts, dailyTeamBonusPolicy } from '../dailyTeamBonusPolicy.js';

describe('daily team bonus selection', () => {
  it('selects the daily bonus when the net threshold is met', () => {
    expect(dailyTeamBonusPolicy({ net: 1530000, amount: 50000 })).toBe('daily');
  });
  it('allows the material path when the threshold is not met', () => {
    expect(dailyTeamBonusPolicy({ net: 1000000, amount: 0 })).toBe('material');
  });
  it('does not infer a material bonus when billing or costs are unresolved', () => {
    expect(dailyTeamBonusPolicy({ net: null, amount: 0 })).toBe('review');
    expect(dailyTeamBonusPolicy({ net: 1000000, amount: 0, billingUnresolved: true })).toBe('review');
    expect(dailyTeamBonusPolicy(null)).toBe('review');
  });
  it('finds existing non-void freon bonuses on any job in the group', () => {
    const group = { jobs: [{ id: 'A' }, { id: 'B' }] };
    const bonuses = [
      { id: 1, order_id: 'A', bonus_type: 'freon', status: 'PAID' },
      { id: 2, order_id: 'B', bonus_type: 'freon', status: 'VOID' },
      { id: 3, order_id: 'C', bonus_type: 'freon', status: 'PENDING' },
      { id: 4, order_id: 'A', bonus_type: 'kapasitor', status: 'PENDING' },
    ];
    expect(dailyTeamBonusConflicts(group, bonuses).map(bonus => bonus.id)).toEqual([1]);
  });
});
