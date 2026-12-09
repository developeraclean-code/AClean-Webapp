import { expect, it } from 'vitest';
import { loadDailyHistoricalHppSources } from '../bonusBillingReads.js';
function mockDb(tables, failedTable) {
  return { from(table) {
    let field, values, from=0, to=Infinity;
    return { select(){return this;}, in(k,v){field=k;values=v;return this;}, order(){return this;}, range(a,b){from=a;to=b;return this;}, then(resolve){return Promise.resolve(failedTable===table?{data:null,error:{message:'unavailable'}}:{data:(tables[table]||[]).filter(row=>values.includes(row[field])).slice(from,to+1),error:null}).then(resolve);} };
  }};
}
it('reads only requested job sources and keeps only live material-purchase expenses',async()=>{
 const db=mockDb({inventory_transactions:[{id:1,order_id:'J1',type:'usage'},{id:2,order_id:'J2',type:'usage'},{id:3,order_id:'J1',type:'restock'}],expenses:[{id:'e1',order_id:'J1',category:'material_purchase',deleted_at:null},{id:'e2',order_id:'J1',category:'petty_cash',deleted_at:null},{id:'e3',order_id:'J1',category:'material_purchase',deleted_at:'x'}]});
 const result=await loadDailyHistoricalHppSources(db,[{id:'J1'}]);
 expect(result.transactions.map(t=>t.id)).toEqual([1]);expect(result.expenses.map(e=>e.id)).toEqual(['e1']);
});
it('propagates read failures rather than reporting zero cost',async()=>{
 await expect(loadDailyHistoricalHppSources(mockDb({},'inventory_transactions'),[{id:'J1'}])).rejects.toThrow('unavailable');
});
