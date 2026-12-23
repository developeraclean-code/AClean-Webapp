import test from 'node:test';
import assert from 'node:assert/strict';
import {createAppServer} from '../../server/http-app.mjs';
import router from '../../api/[route].js';
const row={id:'11111111-1111-4111-8111-111111111111',body:{title:'Fiktif',days:{Senin:'Data contoh'}},version:1,updated_at:'2026-12-23T00:00:00Z',updated_by:'Test'};
test('self-host route menolak tanpa token dan mengekspor setelah otorisasi',async()=>{
 const origEnv={...process.env}, origFetch=globalThis.fetch;
 process.env.KEEP_BACKUP_TOKEN='x'.repeat(48);process.env.SUPABASE_URL='https://unit.example';process.env.SUPABASE_SERVICE_KEY='fake-only';
 let calls=0;
 globalThis.fetch=async(input,init)=>{const url=typeof input==='string'?input:input.url;if(url.startsWith('https://unit.example/')){calls++;return new Response(JSON.stringify(url.includes('keep_note_history')?[]:[row]),{status:200,headers:{'content-type':'application/json'}})}return origFetch(input,init)};
 const server=createAppServer({unifiedHandler:router,staticDir:process.cwd()});
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});const base=`http://127.0.0.1:${server.address().port}/api/keep-backup`;let r=await origFetch(base);assert.equal(r.status,401);assert.equal(calls,0);r=await origFetch(base,{headers:{Authorization:`Bearer ${'x'.repeat(48)}`}});assert.equal(r.status,200);const data=await r.json();assert.equal(data.count,1);assert.equal(data.notes[0].body.title,'Fiktif');assert.equal(calls,4);assert.match(r.headers.get('cache-control'),/no-store/);assert(!JSON.stringify(data).includes('fake-only'));}finally{await new Promise(resolve=>server.close(resolve));globalThis.fetch=origFetch;process.env=origEnv}
});
