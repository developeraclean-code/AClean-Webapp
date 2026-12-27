import { clients, maintUnits, tables } from './fixtures.js';
const response = (body,status=200) => new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const nativeFetch = window.fetch.bind(window);
export function installPreviewNetwork(){
 window.fetch=async(input,options={})=>{
  const url=new URL(typeof input==='string'?input:input.url,location.origin);
  if(url.origin===location.origin&&!url.pathname.startsWith('/api/'))return nativeFetch(input,options);
  let payload={};try{payload=JSON.parse(options.body||'{}');}catch{/* bukan payload JSON */}
  const action=payload.action||url.searchParams.get('action')||'';
  window.__previewNetworkCalls=(window.__previewNetworkCalls||[]).concat({path:url.pathname,action,method:options.method||'GET'});
  if(url.pathname==='/api/get-api-token')return response({token:'preview-local-only',expiresIn:900});
  if(url.pathname==='/api/get-llm-config')return response({provider:'claude',model:'preview',hasKey:false,configured:false});
  if(url.pathname==='/api/maintenance'){
   const reads={
    'list-clients':{clients},'get-overview':{overview:[]},'overview':{overview:[]},'list-units':{units:maintUnits},'list-logs':{logs:[]},'list-prices':{prices:[]},'list-invoices':{invoices:[]},'list-contracts':{contracts:[]},'list-work-orders':{work_orders:[]},'list-workorders':{workorders:[]},'list-followups':{followups:[]},'get-manifest':{manifest:null,items:[]},'list-documents':{documents:[]},'link-audit':{missing_logs:[],needs_unit_mapping:[]},'get-stats':{stats:{}},'list-ppm':{events:[]},'list-service-history':{history:[]},
   };
   if(reads[action])return response(reads[action]);
   if(/^(list|read|get|check|audit|overview|stats|ppm|order-link-status)/.test(action))return response({clients,units:maintUnits,logs:[],invoices:[],prices:[],contracts:[],workorders:[],documents:[],followups:[],items:[],overview:[],stats:{},rows:[]});
  }
  if(url.pathname==='/api/monitor')return response({status:'ok',health:'healthy',timestamp:new Date().toISOString(),database:{status:'ok'},auth:{status:'ok'},integrations:{},metrics:{},services:[]});
  if(url.pathname.includes('voucher')&&(!options.method||options.method==='GET'||/list|stats/.test(action)))return response({vouchers:[],rows:[],stats:{total:0,active:0,claimed:0,expired:0,cancelled:0},total:0});
  if(url.pathname.includes('customer')&&/history|list|lookup/.test(action))return response({customers:tables.customers,orders:tables.orders,history:[]});
  if((options.method||'GET').toUpperCase()==='GET'||/^(list|get|read|preview|health|search)/.test(action))return response({ok:true,rows:[],data:[],groups:[],items:[],messages:[],contacts:[],settings:{},suggestions:[],stats:{},health:{},total:0});
  return response({error:'Aksi bisnis dinonaktifkan pada preview data contoh.'},403);
 };
}
