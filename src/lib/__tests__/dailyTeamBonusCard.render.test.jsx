import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import DailyTeamBonusCard from '../../views/DailyTeamBonusCard.jsx';
const group={key:'key',date:'2026-11-06',members:['Boim','Mulyadi'],jobs:[{id:'J',invoiceId:'I',revenue:1530000,cost:0}],revenue:1530000,net:1530000,minimum:1250000,amount:50000,perPerson:25000,issues:[]};
const props={group,bases:{J:{resolved:true,source:'invoice_job',materials_detail:JSON.stringify([{nama:'Freon R32'}])}},bonuses:[],categories:[{id:'freon',label:'Isi Freon',amount:20000,detection_keywords:['freon']}],hpp:{},historical:{suggestions:{}},onHppChange:()=>{},onSaveDaily:()=>{}};
const render=p=>renderToStaticMarkup(<DailyTeamBonusCard {...props} {...p}/>);
describe('daily team bonus card',()=>{
 it('explains freon is included and presents one group save action when ready',()=>{
  const html=render({canSaveDaily:true});
  expect(html).toContain('Termasuk bonus omzet grup'); expect(html).toContain('Tidak ditambahkan');
  expect(html).toContain('Simpan Bonus Grup'); expect(html).toContain('25.000');
 });
 it('does not offer saving before the migration is ready or after an active save',()=>{
  expect(render({canSaveDaily:false})).not.toContain('Simpan Bonus Grup');
  const html=render({canSaveDaily:true,savedDaily:{status:'PENDING',total_amount:50000}});
  expect(html).toContain('Bonus grup sudah tercatat'); expect(html).not.toContain('Simpan Bonus Grup');
 });
 it('warns and disables save if a freon bonus has already been recorded',()=>{
  const html=render({canSaveDaily:true,bonuses:[{id:'B',order_id:'J',bonus_type:'freon',status:'PAID',total_amount:20000}]});
  expect(html).toContain('Bonus freon sudah tercatat'); expect(html).toContain('disabled');
 });
});

it('shows the current-price alternative as review only, without presenting it as historic cost',()=>{
 const estimate={available:true,kind:'current',total:662000,lines:[{name:'Pipa',qty:6,source:'6 × harga beli saat ini',amount:570000}]};
 const html=render({historical:{suggestions:{J:{available:false,reason:'HPP historis belum lengkap',reviewEstimate:estimate}}}});
 expect(html).toContain('HPP historis belum lengkap');
 expect(html).toContain('Rp 662.000');
 expect(html).toContain('berdasarkan harga beli saat ini, perlu diperiksa');
 expect(html).toContain('Gunakan estimasi untuk simulasi');
});
