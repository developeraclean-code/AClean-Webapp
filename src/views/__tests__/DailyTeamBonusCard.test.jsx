import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import DailyTeamBonusCard from '../DailyTeamBonusCard.jsx';
const group={date:'2026-11-03',members:['Andi','Budi'],jobs:[{id:'J1',invoiceId:'I1',revenue:1500000}],revenue:1500000,net:null,amount:0,issues:['J1: HPP historis perlu diperiksa']};
const categories=[{id:'freon',label:'Isi Freon',amount:20000,detection_keywords:['freon']}];
it('renders a grouped card with honest HPP and one saved material entry',()=>{
 const html=renderToStaticMarkup(createElement(DailyTeamBonusCard,{group,bases:{J1:{resolved:true,materials_detail:'[{"nama":"Freon"}]'}},bonuses:[{id:'B1',order_id:'J1',bonus_type:'freon',status:'PENDING',total_amount:20000}],categories,hpp:{},onHppChange:()=>{}}));
 expect(html).toContain('Andi + Budi');expect(html).toContain('Biaya belum tersedia');expect(html).toContain('Dalam warranty');expect(html).not.toContain('Terdeteksi · belum dicatat');expect(html).toContain('Bonus harian belum dapat dipastikan');
});
it('shows a historical material suggestion as reviewable, not as a settled bonus',()=>{
 const html=renderToStaticMarkup(createElement(DailyTeamBonusCard,{group,bases:{},bonuses:[],categories:[],hpp:{},historical:{suggestions:{J1:{available:true,kind:'historical',total:30000,lines:[{name:'Pipa',source:'Pemakaian stok historis',amount:30000}]}}},onHppChange:()=>{}}));
 expect(html).toContain('Hitungan sistem: Rp 30.000');expect(html).toContain('biaya historis');expect(html).toContain('Pipa');expect(html).toContain('Gunakan usulan untuk simulasi');expect(html).toContain('Bonus harian belum dapat dipastikan');
});
it('labels current invoice prices as an estimate',()=>{
 const html=renderToStaticMarkup(createElement(DailyTeamBonusCard,{group,bases:{},bonuses:[],categories:[],hpp:{},historical:{suggestions:{J1:{available:true,kind:'current',total:30000,lines:[{name:'Pipa',source:'HPP kini',amount:30000}]}}},onHppChange:()=>{}}));
 expect(html).toContain('estimasi HPP kini');expect(html).toContain('harga beli saat ini');expect(html).toContain('Edit HPP');
});
it('shows a previously dismissed job and its reason',()=>{
 const html=renderToStaticMarkup(createElement(DailyTeamBonusCard,{group,bases:{},bonuses:[{id:'D1',order_id:'J1',bonus_type:'dismissed',status:'VOID',void_reason:'Pasang satu unit'}],categories:[],hpp:{},onHppChange:()=>{}}));
 expect(html).toContain('Pasang satu unit');expect(html).toContain('dikeluarkan dari simulasi grup');
});
