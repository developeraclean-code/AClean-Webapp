import { DAILY_TEAM_BONUS_START, DAILY_TEAM_BONUS_TIERS } from './dailyTeamBonus.js';

export const DEFAULT_DAILY_RULES = [{ effective: DAILY_TEAM_BONUS_START, tiers: DAILY_TEAM_BONUS_TIERS }];
const validDate = date => { if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false; const parsed = new Date(date + 'T00:00:00Z'); return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date; };

export function validateDailyRules(rules) {
  if (!Array.isArray(rules) || !rules.length) throw new Error('Riwayat tarif bonus tidak tersedia');
  let lastDate = '';
  return rules.map((rule, index) => {
    if (!rule || typeof rule.effective !== 'string' || !validDate(rule.effective) || rule.effective <= lastDate || (index === 0 && rule.effective !== DAILY_TEAM_BONUS_START)) throw new Error('Tanggal berlaku tarif bonus tidak valid');
    lastDate = rule.effective;
    let previous = 0;
    if (!Array.isArray(rule.tiers) || rule.tiers.length !== 3) throw new Error('Isi tiga jenjang bonus');
    const tiers = rule.tiers.map(tier => {
      const minimum = Number(tier.minimum), amount = Number(tier.amount);
      if (!Number.isSafeInteger(minimum) || minimum <= previous || !Number.isSafeInteger(amount) || amount < 0) throw new Error('Batas harus meningkat dan nominal harus berupa rupiah bulat');
      previous = minimum;
      return { minimum, amount };
    });
    return { effective: rule.effective, tiers };
  });
}

export function appendDailyRule(rules, newRule, today) {
  const validated = validateDailyRules(rules);
  if (!validDate(today) || !newRule?.effective || newRule.effective <= today || newRule.effective < validated.at(-1).effective) throw new Error('Tanggal berlaku harus setelah hari ini dan tidak mendahului tarif terjadwal terakhir');
  // The last scheduled rule may be edited until it takes effect. Earlier
  // versions remain untouched, including an already-effective last version.
  const prior = newRule.effective === validated.at(-1).effective ? validated.slice(0, -1) : validated;
  return validateDailyRules([...prior, newRule]);
}

export function dailyRuleForDate(rules, date) {
  return [...validateDailyRules(rules)].reverse().find(rule => rule.effective <= date) || null;
}
