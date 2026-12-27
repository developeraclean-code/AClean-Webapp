import { tables, profile, reports, expenses, invoices } from "./fixtures.js";
const copy = value => structuredClone(value);
const blocked = () => ({ data: null, error: { code: "PREVIEW_READ_ONLY", message: "Aksi simpan dinonaktifkan pada preview data contoh." } });
export const previewCalls = [];
class Query {
  constructor(table) { this.table=table; this.filters=[]; this.offset=0; this.max=1000; this.one=false; this.mutation=false; }
  select(){return this;} eq(key,value){this.filters.push(r=>r[key]===value);return this;} neq(key,value){this.filters.push(r=>r[key]!==value);return this;}
  in(key,values){this.filters.push(r=>values.includes(r[key]));return this;} is(key,value){this.filters.push(r=>value==null?r[key]==null:r[key]===value);return this;}
  gte(key,value){this.filters.push(r=>r[key]>=value);return this;} lte(key,value){this.filters.push(r=>r[key]<=value);return this;} gt(key,value){this.filters.push(r=>r[key]>value);return this;} lt(key,value){this.filters.push(r=>r[key]<value);return this;}
  ilike(key,value){const q=value.replaceAll('%','').toLowerCase();this.filters.push(r=>String(r[key]||'').toLowerCase().includes(q));return this;}
  like(key,value){return this.ilike(key,value);}
  not(){return this;} or(){return this;} contains(){return this;} overlaps(){return this;} match(values){Object.entries(values).forEach(([k,v])=>this.eq(k,v));return this;}
  order(key,{ascending=true}={}){this.sort={key,ascending};return this;} range(from,to){this.offset=from;this.max=to-from+1;return this;} limit(max){this.max=max;return this;}
  single(){this.one=true;return this;} maybeSingle(){this.one=true;return this;} abortSignal(){return this;} csv(){return this;} insert(){this.mutation=true;return this;} update(){this.mutation=true;return this;} upsert(){this.mutation=true;return this;} delete(){this.mutation=true;return this;}
  then(resolve,reject){
    previewCalls.push({table:this.table,mutation:this.mutation});
    if(this.mutation)return Promise.resolve(blocked()).then(resolve,reject);
    let rows=copy(tables[this.table]||[]).filter(row=>this.filters.every(filter=>filter(row)));
    if(this.sort)rows.sort((a,b)=>String(a[this.sort.key]??'').localeCompare(String(b[this.sort.key]??''))*(this.sort.ascending?1:-1));
    const count=rows.length; rows=rows.slice(this.offset,this.offset+this.max);
    return Promise.resolve({data:this.one?rows[0]||null:rows,error:null,count}).then(resolve,reject);
  }
}
function rpc(name,p={}) {
  previewCalls.push({rpc:name,params:p});
  let data=[];
  if(name==='get_service_reports_page'){
    const base=reports.filter(r=>(!p.p_date_from||r.date>=p.p_date_from)&&(!p.p_date_to||r.date<=p.p_date_to)&&(!p.p_service||r.service===p.p_service)&&(!p.p_team||[r.teknisi,r.helper].includes(p.p_team))&&(!p.p_search||[r.customer,r.job_id,r.teknisi,r.helper].join(' ').toLowerCase().includes(p.p_search.toLowerCase())));
    const rows=base.filter(r=>!p.p_status||(p.p_status==='BELUM_VERIFIED'?['SUBMITTED','REVISION'].includes(r.status):r.status===p.p_status));
    data={rows:rows.slice(((p.p_page||1)-1)*p.p_page_size,(p.p_page||1)*p.p_page_size),total_count:rows.length,status_counts:base.reduce((out,r)=>({...out,[r.status]:(out[r.status]||0)+1}),{})};
  } else if(name==='get_expense_workspace'){
    const rows=expenses.filter(r=>(!p.p_category||r.category===p.p_category)&&(!p.p_subcategory||r.subcategory===p.p_subcategory)&&(!p.p_date_from||r.date>=p.p_date_from)&&(!p.p_date_to||r.date<=p.p_date_to));
    data={rows,total_count:rows.length,total_amount:rows.reduce((n,r)=>n+(r.approval_status==='PENDING_APPROVAL'?0:r.amount),0),pending_approval_count:1};
  } else if(name.includes('finance')||name.includes('statistics')||name.includes('dashboard')) {
    // Render fallback yang sudah ada pada view; fixture ini bukan kalkulator finansial.
    const result={data:null,error:{code:'PREVIEW_SNAPSHOT',message:'Preview memakai data contoh lokal.'}};
    const promise=Promise.resolve(result);promise.abortSignal=()=>promise;return promise;
  } else if(name==='get_agent_logs_page')data={rows:[],total_count:0};
  else if(name==='get_team_invoice_reconciliation_preview')data={groups:[],summary:{}};
  else if(name==='get_payroll_weekly_summary')data=[];
  else if(!/^(get_|list_|fetch_|probe_|reconcile_)/.test(name))return Promise.resolve(blocked());
  const promise=Promise.resolve({data,error:null});promise.abortSignal=()=>promise;return promise;
}
const session={access_token:'preview-local-only',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:profile.id,email:profile.email}};
export const supabase={
 from:table=>new Query(table),rpc,
 auth:{getSession:async()=>({data:{session},error:null}),getUser:async()=>({data:{user:session.user},error:null}),refreshSession:async()=>({data:{session},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null})},
 channel:()=>({on(){return this;},subscribe(){return this;},unsubscribe(){}}),removeChannel(){},
 storage:{from:()=>({getPublicUrl:()=>({data:{publicUrl:''}}),createSignedUrl:async()=>({data:{signedUrl:''}})})},
};
const health={state:'healthy',retryAt:0,pending:0};
export const supabaseReadTransport={getSnapshot:()=>health,subscribe:()=>()=>{},resume(){},requestProbe:async()=>true};
window.__uiPreview={profile,calls:previewCalls,tables,invoices};
