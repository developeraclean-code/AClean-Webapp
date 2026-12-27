import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../deliverables/ui-refresh-2026-12-27',import.meta.url));
await fs.mkdir(root+'/screenshots',{recursive:true});
const menus=['dashboard','finance','wa-inbox','schedule-notes','orders','schedule','invoice','customers','inventory','pricelist','wa-catalog','teknisi','laporantim','maintenance','project','ara','reports','deletedaudit','monitoring','wa_groups','settings','mattrack','biaya','myreport','matcheckout','alatsaya','komisi','panduan','kodeerror','tatatertib'];
const field=new Set(['myreport','matcheckout','alatsaya','panduan']);
const browser=await chromium.launch({headless:true});const results=[];
try{
for(const width of [1440,390]){
 const context=await browser.newContext({viewport:{width,height:1000}});
 await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin==='http://127.0.0.1:4180'||u.protocol==='data:'?route.continue():route.abort();});
 const page=await context.newPage();let errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const menu of menus){
  errors=[];
  await page.goto(`http://127.0.0.1:4180/?menu=${menu}${field.has(menu)?'&role=Teknisi':''}`);
  await page.waitForSelector('.workspace-content',{timeout:10000}).catch(()=>{});
  await page.waitForTimeout(350);
  const state=await page.evaluate(()=>({workspace:!!document.querySelector('.workspace-content'),body:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth,width:document.documentElement.scrollWidth}));
  const failed=/Terjadi Kesalahan|Something went wrong|Gagal memuat halaman|Muat Ulang Halaman/.test(state.body);
  const result={menu,width,rendered:state.workspace,errors:[...errors],errorBoundary:failed,overflow:state.overflow,documentWidth:state.width};results.push(result);
  await page.screenshot({path:`${root}/screenshots/${menu}-${width}.png`,fullPage:true});
  console.log(JSON.stringify(result));
 }
 await context.close();
}
}finally{await browser.close();await fs.writeFile(root+'/browser-check.json',JSON.stringify(results,null,2)+'\n');}

const failures=results.filter(result=>!result.rendered||result.errors.length||result.errorBoundary||result.overflow);
if(failures.length){console.error('Preview failures:',failures);process.exitCode=1;}else console.log('PASS: 30 menu, desktop + mobile.');
