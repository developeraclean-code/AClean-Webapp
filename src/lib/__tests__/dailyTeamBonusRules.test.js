import { describe, expect, it } from 'vitest';
import { dailyTeamBonusTier } from '../dailyTeamBonus.js';
import { appendDailyRule, DEFAULT_DAILY_RULES, dailyRuleForDate, validateDailyRules } from '../dailyTeamBonusRules.js';

describe('tarif bonus harian berdasarkan tanggal', () => {
  const future = { effective:'2027-01-01', tiers:[{minimum:1400000,amount:60000},{minimum:1900000,amount:110000},{minimum:2800000,amount:160000}] };
  it('menjaga tarif lama dan memakai tarif baru mulai tanggal berlaku', () => {
    const rules = appendDailyRule(DEFAULT_DAILY_RULES, future, '2026-12-09');
    expect(dailyTeamBonusTier('2026-12-31', 1250000, rules).amount).toBe(50000);
    expect(dailyTeamBonusTier('2027-01-01', 1250000, rules)).toBeNull();
    expect(dailyTeamBonusTier('2027-01-01', 1400000, rules).amount).toBe(60000);
    expect(dailyRuleForDate(rules, '2026-10-31')).toBeNull();
  });
  it('menolak tanggal lampau, tanggal yang sudah terjadwal, dan jenjang tidak terurut', () => {
    expect(() => appendDailyRule(DEFAULT_DAILY_RULES, {...future,effective:'2026-12-09'}, '2026-12-09')).toThrow();
    const scheduled = appendDailyRule(DEFAULT_DAILY_RULES, future, '2026-12-09');
    const changed = appendDailyRule(scheduled, {...future, tiers:future.tiers.map(t => ({...t, amount:t.amount + 1000}))}, '2026-12-09');
    expect(changed).toHaveLength(2);
    expect(changed[1].tiers[0].amount).toBe(61000);
    expect(() => appendDailyRule(scheduled, future, '2027-01-01')).toThrow();
    expect(() => validateDailyRules([{...future,effective:'2026-11-01',tiers:[future.tiers[1],future.tiers[0],future.tiers[2]]}])).toThrow();
    expect(() => validateDailyRules([{...future,effective:'2026-02-30'}])).toThrow();
  });
});
