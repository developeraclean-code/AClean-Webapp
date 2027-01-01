import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppContext } from '../../src/context/AppContext.js';
import TeknisiAdminView from '../../src/views/TeknisiAdminView.jsx';

const employees = [{ id:'f',name:'Fikri',role:'Teknisi',status:'active',active:true,skills:[] }, {id:'h',name:'Helper',role:'Helper',status:'active',active:true,skills:[]}];
const orders = [
  {id:'DEC1',date:'2026-12-29',time:'08:00:00',time_end:'10:00:00',status:'PAID',service:'Cleaning',customer:'Fixture A',teknisi:'Fikri',helper3:'Helper',invoice_id:'I1'},
  {id:'DEC2',date:'2026-12-30',time:'08:00:00',time_end:'10:00:00',status:'PAID',service:'Cleaning',customer:'Fixture B',teknisi2:'Fikri',assigned_members:['Helper'],invoice_id:'I2'},
  {id:'CANCEL',date:'2026-12-30',status:'CANCELLED',teknisi:'Fikri'},
  {id:'NOV',date:'2026-11-15',time:'23:00:00',time_end:'01:00:00',status:'PAID',service:'Cleaning',customer:'Fixture C',teknisi:'Fikri',invoice_id:'I3'},
];
const rows = {orders,service_reports:orders.filter(order=>order.status==='PAID').map(order=>({id:'R'+order.id,job_id:order.id,submitted_at:order.date+'T12:00:00+07:00',status:'VERIFIED'})),invoices:orders.filter(order=>order.invoice_id).map(order=>({id:order.invoice_id,job_id:order.id,status:'PAID',repair_gratis:'false',total:100000}))};
let failOnce = location.search.includes('fail');
const db = { from(table) {
  if (!rows[table]) throw new Error('Unexpected read '+table);
  const filters = [];
  const query = {
    select() { return query; },
    order() { return query; },
    gte(key,value) { filters.push(row=>row[key]>=value);return query; },
    lte(key,value) { filters.push(row=>row[key]<=value);return query; },
    in(key,values) { filters.push(row=>values.includes(row[key]));return query; },
    async range(from,to) {
      if(table==='service_reports'&&failOnce){failOnce=false;return {error:{message:'Fixture reports offline'}};}
      return {data:rows[table].filter(row=>filters.every(filter=>filter(row))).slice(from,to+1),error:null};
    },
  };return query;
} };
const context={currentUser:{name:'Owner',role:'Owner'},supabase:db,TODAY:'2026-12-31',showNotif:()=>{},showConfirm:()=>{},addAgentLog:()=>{}};
createRoot(document.getElementById('root')).render(<AppContext.Provider value={context}><TeknisiAdminView teknisiData={employees} setTeknisiData={()=>{}} ordersData={[]} laporanReports={[]} invoicesData={[]} setEditTeknisi={()=>{}} setNewTeknisiForm={()=>{}} setModalTeknisi={()=>{}} openWA={()=>{}}/></AppContext.Provider>);
