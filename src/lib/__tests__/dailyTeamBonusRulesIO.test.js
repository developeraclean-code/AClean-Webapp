import { expect, it } from 'vitest';
import { loadDailyTeamRules, saveFutureDailyRule } from '../dailyTeamBonusRulesIO.js';
function mockDb() {
  let value = null;
  return { async rpc() { return {data:true,error:null}; }, externalWrite(v) { value = v; }, from() { let op = 'read', next, expected; return {
    select() { return this; }, eq(field, v) { if (field === 'value') expected = v; return this; },
    insert(row) { op = 'insert'; next = row.value; return this; }, update(row) { op = 'update'; next = row.value; return this; },
    async maybeSingle() { if (op === 'read') return { data:value === null ? null : {value}, error:null }; if ((op === 'insert' && value !== null) || (op === 'update' && expected !== value)) return {data:null,error:null}; value=next; return {data:{value},error:null}; },
  }; } };
}
const rule = date => ({effective:date,tiers:[{minimum:1300000,amount:50000},{minimum:1800000,amount:100000},{minimum:2600000,amount:150000}]});
it('menyimpan jadwal mendatang dan membaca kembali riwayat',async()=>{
  const db=mockDb(), first=await loadDailyTeamRules(db);
  await saveFutureDailyRule(db,first,rule('2027-01-01'),'2026-12-09');
  const reloaded=await loadDailyTeamRules(db);
  expect(reloaded.rules.map(x=>x.effective)).toEqual(['2026-11-01','2027-01-01']);
  await saveFutureDailyRule(db,reloaded,rule('2027-02-01'),'2026-12-09');
  expect((await loadDailyTeamRules(db)).rules).toHaveLength(3);
});
it('menolak menyimpan jika pengaturan berubah saat sedang diedit',async()=>{
  const db=mockDb(), first=await loadDailyTeamRules(db);
  await saveFutureDailyRule(db,first,rule('2027-01-01'),'2026-12-09');
  const stale=await loadDailyTeamRules(db);
  db.externalWrite('different');
  await expect(saveFutureDailyRule(db,stale,rule('2027-02-01'),'2026-12-09')).rejects.toThrow(/berubah/);
});
it('gagal tertutup jika data pengaturan rusak',async()=>{
  const db=mockDb(); db.externalWrite('{not-json');
  await expect(loadDailyTeamRules(db)).rejects.toThrow();
});
it('menolak menyimpan jika pengaman database belum tersedia',async()=>{
  const db=mockDb(), first=await loadDailyTeamRules(db);
  db.rpc=async()=>({data:null,error:{message:'function missing'}});
  await expect(saveFutureDailyRule(db,first,rule('2027-01-01'),'2026-12-09')).rejects.toThrow(/pengaman database belum terpasang/);
  expect((await loadDailyTeamRules(db)).raw).toBeNull();
});
