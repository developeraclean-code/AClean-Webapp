import { expect, it } from 'vitest';
import { voidUnpaidMaterialBonus } from '../writes.js';
function fixture(status){
 let row={id:'B1',status};let patch,id,allowed;
 return {row:()=>row,supabase:{from(table){expect(table).toBe('order_bonuses');return {update(value){patch=value;return this},eq(key,value){expect(key).toBe('id');id=value;return this},in(key,values){expect(key).toBe('status');allowed=values;return this},select(){return this},async maybeSingle(){if(row.id!==id||!allowed.includes(row.status))return {data:null,error:null};row={...row,...patch};return {data:row,error:null}}}}}};
}
it('voids the selected unpaid bonus with the required reason',async()=>{
 const db=fixture('PENDING');const result=await voidUnpaidMaterialBonus(db.supabase,'B1','Komplain','Owner');
 expect(result.data).toMatchObject({status:'VOID',void_reason:'Komplain',voided_by:'Owner'});
});
it.each(['PAID','VOID'])('does not alter a bonus that became %s before the write',async status=>{
 const db=fixture(status);expect((await voidUnpaidMaterialBonus(db.supabase,'B1','Komplain','Owner')).data).toBeNull();expect(db.row().status).toBe(status);
});
