import { expect, it } from 'vitest';
import { chooseDailyHppSuggestion, currentInvoiceHppSuggestion, currentUsageHppSuggestion } from '../dailyTeamHppSuggestion.js';
import { invoiceMaterialCostHPP } from '../hpp.js';
import { historicalHppSuggestion } from '../dailyTeamHistoricalHpp.js';
const basis={resolved:true,materials_detail:JSON.stringify([{nama:'Pipa',jumlah:13,satuan:'Meter'},{nama:'Kabel',jumlah:14,satuan:'Meter'},{nama:'Jasa Cleaning',jumlah:1,category:'LABOR'}])};
const inventory=[{name:'Pipa',purchase_price:120000},{name:'Kabel',purchase_price:25000}];
it('uses exactly the existing invoice calculation and labels current HPP',()=>{
 const result=currentInvoiceHppSuggestion(basis,inventory);
 expect(result.total).toBe(invoiceMaterialCostHPP({materialsDetail:basis.materials_detail,inventory}).total);
 expect(result).toMatchObject({available:true,kind:'current',total:1910000});
 expect(result.lines[0].source).toContain('HPP kini');
});
it('never silently treats missing price, missing invoice, or invalid detail as zero',()=>{
 expect(currentInvoiceHppSuggestion(basis,inventory.slice(0,1)).available).toBe(false);
 expect(currentInvoiceHppSuggestion({...basis,resolved:false},inventory).available).toBe(false);
 expect(currentInvoiceHppSuggestion({...basis,materials_detail:'invalid'},inventory).available).toBe(false);
 expect(currentInvoiceHppSuggestion({...basis,materials_detail:[]},inventory)).toMatchObject({available:true,total:0});
});
it('prefers known historical cost, otherwise uses the current estimate',()=>{
 const current=currentInvoiceHppSuggestion(basis,inventory);
 expect(chooseDailyHppSuggestion({available:true,total:1000000,lines:[]},current)).toMatchObject({kind:'historical',total:1000000});
 expect(chooseDailyHppSuggestion({available:false,reason:'no historical'},current)).toMatchObject({kind:'current',total:1910000});
});

 it('blocks a zero current estimate when recorded historical material cost is incomplete',()=>{
  const historical={available:false,blocksCurrentEstimate:true,reason:'HPP historis Freon belum lengkap'};
  const current=currentInvoiceHppSuggestion({resolved:true,materials_detail:[{nama:'Jasa Cleaning',category:'LABOR',jumlah:1}]},inventory);
  expect(current).toMatchObject({available:true,total:0});
  expect(chooseDailyHppSuggestion(historical,current)).toEqual({available:false,reason:'HPP historis Freon belum lengkap'});
 });

it('offers Rp662.000 as a review-only current-price estimate when stock and invoice match',()=>{
 const basis={resolved:true,materials_detail:JSON.stringify([
  {nama:'Pipa AC Hoda 1PK',jumlah:6,category:'PART'},
  {nama:'Duct Tape Non Lem',jumlah:1,category:'PART'},
  {nama:'Duct Tape Lem',jumlah:1,category:'PART'},
  {nama:'Breket Outdoor Inc Dinabolt',jumlah:1,category:'PART'},
  {nama:'keuntungan unit ac daikin',jumlah:1,category:'PART'},
 ])};
 const inventory=[{code:'P',name:'Pipa AC Hoda 1PK',purchase_price:95000},{code:'N',name:'Duct Tape Non Lem',purchase_price:6000},{code:'L',name:'Duct Tape Lem',purchase_price:6000},{code:'B',name:'Breket Outdoor Inc Dinabolt',purchase_price:80000}];
 const transactions=inventory.map((item,i)=>({order_id:'J',inventory_code:item.code,inventory_name:item.name,type:'usage',qty:i===0?-6:-1,unit_cost:null}));
 const historical=historicalHppSuggestion({jobId:'J',transactions,expenses:[]});
 const invoice=currentInvoiceHppSuggestion(basis,inventory);
 const usage=currentUsageHppSuggestion({jobId:'J',transactions,expenses:[],inventory,invoiceEstimate:invoice});
 expect(usage).toMatchObject({available:true,kind:'current',total:662000});
 const selected=chooseDailyHppSuggestion(historical,invoice,usage);
 expect(selected).toMatchObject({available:false,reviewEstimate:{available:true,total:662000,kind:'current'}});
 expect(selected.reason).toContain('HPP historis');
});

it('does not offer an estimate for mismatched stock, missing prices or unapproved expenses',()=>{
 const basis={resolved:true,materials_detail:JSON.stringify([{nama:'Pipa',jumlah:6,category:'PART'}])};
 const inventory=[{code:'P',name:'Pipa',purchase_price:95000}];
 const tx={order_id:'J',inventory_code:'P',inventory_name:'Pipa',type:'usage',qty:-6,unit_cost:null};
 const invoice=currentInvoiceHppSuggestion(basis,inventory);
 expect(currentUsageHppSuggestion({jobId:'J',transactions:[{...tx,qty:-5}],expenses:[],inventory,invoiceEstimate:invoice})).toMatchObject({available:false,reason:expect.stringMatching(/tidak cocok/)});
 expect(currentUsageHppSuggestion({jobId:'J',transactions:[tx],expenses:[],inventory:[],invoiceEstimate:invoice}).available).toBe(false);
 expect(currentUsageHppSuggestion({jobId:'J',transactions:[tx],expenses:[{order_id:'J',amount:5000,approval_status:'PENDING'}],inventory,invoiceEstimate:invoice}).available).toBe(false);
 const laborOnly=currentInvoiceHppSuggestion({resolved:true,materials_detail:JSON.stringify([{nama:'Pengisian Freon',category:'LABOR',jumlah:1}])},inventory);
 expect(currentUsageHppSuggestion({jobId:'J',transactions:[tx],expenses:[],inventory,invoiceEstimate:laborOnly}).available).toBe(false);
});
