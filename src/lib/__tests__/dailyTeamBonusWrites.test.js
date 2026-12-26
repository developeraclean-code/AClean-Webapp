import { describe, expect, it, vi } from 'vitest';
import { dailyBonusPayload, saveDailyTeamBonus } from '../dailyTeamBonusWrites.js';
const group={date:'2026-11-06',members:['Boim','Mulyadi'],revenue:1530000,net:1530000,amount:50000,issues:[],jobs:[{id:'B',invoiceId:'I2',revenue:730000,cost:0},{id:'A',invoiceId:'I1',revenue:800000,cost:0}]};
const rules={raw:null,rules:[]};
const bases={A:{resolved:true,source:'invoice_job',materials_detail:'[]'},B:{resolved:true,source:'invoice_job',materials_detail:'[]'}};
const sources={A:'manual',B:'manual'};
describe('daily team bonus write',()=>{
 it('sends one ordered snapshot with the confirmed team amount',async()=>{
  const rpc=vi.fn().mockResolvedValue({data:{id:'saved',replayed:false},error:null});
  await expect(saveDailyTeamBonus({rpc},group,[],rules,bases,sources)).resolves.toEqual({id:'saved',replayed:false});
  expect(rpc).toHaveBeenCalledWith('save_daily_team_bonus',{p_date:'2026-11-06',p_members:['Boim','Mulyadi'],p_jobs:[{...group.jobs[1],costSource:'manual',materials:[]},{...group.jobs[0],costSource:'manual',materials:[]}],p_rules_raw:null,p_expected_amount:50000});
 });
 it('blocks uncertain or conflicting inputs before an RPC is sent',()=>{
  expect(()=>dailyBonusPayload({...group,net:null},[],rules,bases,sources)).toThrow(/Invoice dan HPP/);
  expect(()=>dailyBonusPayload(group,[{order_id:'A',bonus_type:'freon',status:'PAID'}],rules,bases,sources)).toThrow(/sudah tercatat/);
  expect(()=>dailyBonusPayload({...group,jobs:[{...group.jobs[0],cost:undefined}]},[],rules,bases,sources)).toThrow(/HPP/);
 });
 it('rechecks automatic historic HPP and refuses changed cost before saving',async()=>{
  let price=10000;
  const rpc=vi.fn().mockResolvedValue({data:{id:'saved'},error:null});
  const from=table=>({select(){return this},in(){return this},order(){return this},async range(){return {data:table==='inventory_transactions'?[{id:'t',order_id:'B',inventory_code:'F',inventory_name:'Freon',qty:-1,type:'usage',unit_cost:price}]:table==='inventory'?[{name:'Freon',purchase_price:10000}]:[],error:null}}});
  const automatic={...group,net:1520000,jobs:group.jobs.map(job=>job.id==='B'?{...job,cost:10000}:job)};
  await saveDailyTeamBonus({from,rpc},automatic,[],rules,bases,{A:'manual',B:'historical'});
  expect(rpc).toHaveBeenCalledTimes(1); price=20000;
  await expect(saveDailyTeamBonus({from,rpc},automatic,[],rules,bases,{A:'manual',B:'historical'})).rejects.toThrow(/HPP berubah/);
  expect(rpc).toHaveBeenCalledTimes(1);
 });
 it('never reports success when the response is lost or missing',async()=>{
  const rpc=vi.fn().mockResolvedValue({data:null,error:{message:'timeout'}});
  await expect(saveDailyTeamBonus({rpc},group,[],rules,bases,sources)).rejects.toThrow(/Refresh dan periksa rekap/);
  rpc.mockResolvedValueOnce({data:null,error:null});
  await expect(saveDailyTeamBonus({rpc},group,[],rules,bases,sources)).rejects.toThrow(/belum dapat dipastikan/);
 });
});

it('rechecks a selected current-price stock estimate before writing and rejects a changed price',async()=>{
 let price=10000;
 const rpc=vi.fn().mockResolvedValue({data:{id:'saved'},error:null});
 const from=table=>({select(){return this},in(){return this},order(){return this},async range(){
  return {data:table==='inventory_transactions'?[{id:'t',order_id:'B',inventory_code:'F',inventory_name:'Freon',qty:-1,type:'usage',unit_cost:null}]:table==='inventory'?[{code:'F',name:'Freon',purchase_price:price}]:[],error:null};
 }});
 const groupWithCost={...group,net:1520000,jobs:group.jobs.map(job=>job.id==='B'?{...job,cost:10000}:job)};
 const currentBases={...bases,B:{...bases.B,materials_detail:JSON.stringify([{nama:'Freon',jumlah:1,category:'PART'}])}};
 await saveDailyTeamBonus({from,rpc},groupWithCost,[],rules,currentBases,{A:'manual',B:'current'});
 expect(rpc).toHaveBeenCalledTimes(1); price=20000;
 await expect(saveDailyTeamBonus({from,rpc},groupWithCost,[],rules,currentBases,{A:'manual',B:'current'})).rejects.toThrow(/HPP berubah/);
 expect(rpc).toHaveBeenCalledTimes(1);
});
