import { expect, it } from 'vitest';
import { chooseDailyHppSuggestion, currentInvoiceHppSuggestion } from '../dailyTeamHppSuggestion.js';
import { invoiceMaterialCostHPP } from '../hpp.js';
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
