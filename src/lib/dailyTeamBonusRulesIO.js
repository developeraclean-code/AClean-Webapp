import { appendDailyRule, DEFAULT_DAILY_RULES, validateDailyRules } from './dailyTeamBonusRules.js';

const KEY = 'daily_team_bonus_rules_v1';
export async function loadDailyTeamRules(db) {
  const { data, error } = await db.from('app_settings').select('value').eq('key', KEY).maybeSingle();
  if (error) throw error;
  const raw = data?.value ?? null;
  return { raw, rules: raw === null ? validateDailyRules(DEFAULT_DAILY_RULES) : validateDailyRules(JSON.parse(raw)) };
}

export async function saveFutureDailyRule(db, snapshot, rule, today) {
  const rules = appendDailyRule(snapshot.rules, rule, today);
  const guard = await db.rpc('daily_bonus_rules_guard_ready');
  if (guard.error || guard.data !== true) throw new Error('Pengaturan belum dapat disimpan: pengaman database belum terpasang.');
  const value = JSON.stringify(rules);
  const query = snapshot.raw === null
    ? db.from('app_settings').insert({ key: KEY, value })
    : db.from('app_settings').update({ value }).eq('key', KEY).eq('value', snapshot.raw);
  const { data, error } = await query.select('value').maybeSingle();
  if (error) throw new Error('Tarif belum dapat dipastikan tersimpan. Muat ulang sebelum mencoba lagi.');
  if (!data || data.value !== value) throw new Error('Tarif berubah atau tidak dapat diakses. Muat ulang sebelum mencoba lagi.');
  return { raw: value, rules };
}
