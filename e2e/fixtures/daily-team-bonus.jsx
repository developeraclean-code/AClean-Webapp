import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import DailyTeamBonusCard from '../../src/views/DailyTeamBonusCard.jsx';
import {saveDailyTeamBonus} from '../../src/lib/dailyTeamBonusWrites.js';
import {buildBonusRekap} from '../../src/lib/bonusRekap.js';
import {chooseDailyHppSuggestion,currentInvoiceHppSuggestion,currentUsageHppSuggestion} from '../../src/lib/dailyTeamHppSuggestion.js';
import {historicalHppSuggestion} from '../../src/lib/dailyTeamHistoricalHpp.js';
const jobs=[{id:'J1',invoiceId:'I1',revenue:800000,cost:0},{id:'J2',invoiceId:'I2',revenue:730000,cost:0}];
const bases=Object.fromEntries(jobs.map(j=>[j.id,{resolved:true,source:'invoice_job',invoiceId:j.invoiceId,total:j.revenue,materials_detail:JSON.stringify([{nama:j.id==='J1'?'Freon R32':'Cleaning'}])}]));
const categories=[{id:'freon',label:'Isi Freon',amount:20000,detection_keywords:['freon']}];
const orders=jobs.map(j=>({id:j.id,date:'2026-11-06',teknisi:'Boim',helper:'Mulyadi',invoice_id:j.invoiceId}));
function App(){
 const [saved,setSaved]=useState(null),[hpp,setHpp]=useState({}),[error,setError]=useState('');
 const group={key:'team',date:'2026-11-06',members:['Boim','Mulyadi'],jobs,revenue:1530000,net:1530000,minimum:1250000,amount:50000,perPerson:25000,issues:[]};
 const db={rpc:async(name,payload)=>{ if(name!=='save_daily_team_bonus')throw Error('unexpected RPC'); return {data:{id:'synthetic'},error:null}; }};
 const save=async()=>{try{await saveDailyTeamBonus(db,group,[],{raw:null},bases,{J1:'manual',J2:'manual'});setSaved({id:'synthetic',order_id:null,order_date:group.date,bonus_type:'daily_team',daily_team_jobs:['J1','J2'],gross_revenue:group.revenue,total_amount:group.amount,amount_per_person:group.perPerson,member_count:2,team_members:group.members,status:'PENDING'});}catch(e){setError(e.message)}};
 const rekap=buildBonusRekap({month:'2026-11',orders,billingBases:bases,bonuses:saved?[saved]:[],bonusCategories:categories});
 return <><DailyTeamBonusCard group={group} bases={bases} bonuses={saved?[saved]:[]} categories={categories} hpp={hpp} onHppChange={(id,value)=>setHpp(x=>({...x,[id]:value}))} savedDaily={saved} canSaveDaily onSaveDaily={save}/><p role="status">{error}</p><div data-testid="rekap">Total {rekap.summary.totalBonus} · {rekap.perPerson.map(p=>`${p.nama}: ${p.total}`).join(' · ')}</div></>;
}
function EstimateApp(){
 const [hpp,setHpp]=useState({}),[origins,setOrigins]=useState({});
 const inventory=[{code:'P',name:'Pipa AC Hoda 1PK',purchase_price:95000},{code:'N',name:'Duct Tape Non Lem',purchase_price:6000},{code:'L',name:'Duct Tape Lem',purchase_price:6000},{code:'B',name:'Breket Outdoor Inc Dinabolt',purchase_price:80000}];
 const transactions=inventory.map((item,i)=>({order_id:'J',inventory_code:item.code,inventory_name:item.name,type:'usage',qty:i===0?-6:-1,unit_cost:null}));
 const basis={resolved:true,source:'invoice_job',materials_detail:JSON.stringify(inventory.map((item,i)=>({nama:item.name,jumlah:i===0?6:1,category:'PART'})))};
 const invoice=currentInvoiceHppSuggestion(basis,inventory);
 const historical=historicalHppSuggestion({jobId:'J',transactions,expenses:[]});
 const usage=currentUsageHppSuggestion({jobId:'J',transactions,expenses:[],inventory,invoiceEstimate:invoice});
 const suggestion=chooseDailyHppSuggestion(historical,invoice,usage);
 const group={date:'2026-11-10',members:['Ari','Boim','Usaeri'],jobs:[{id:'J',invoiceId:'I',revenue:1790000,cost:hpp.J?Number(hpp.J):undefined}],revenue:1790000,net:hpp.J?1790000-Number(hpp.J):null,minimum:1250000,amount:0,perPerson:0,issues:[]};
 return <DailyTeamBonusCard group={group} bases={{J:basis}} bonuses={[]} categories={[]} hpp={hpp} hppOrigins={origins} historical={{suggestions:{J:suggestion}}} onHppChange={(id,value,origin)=>{setHpp(v=>({...v,[id]:value}));setOrigins(v=>({...v,[id]:origin}));}}/>;
}
createRoot(document.getElementById('root')).render(location.search.includes('estimate') ? <EstimateApp/> : <App/>);
