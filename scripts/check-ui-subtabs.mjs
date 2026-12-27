import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const out=fileURLToPath(new URL('../deliverables/ui-refresh-2026-12-27',import.meta.url));
await fs.mkdir(out+'/screenshots',{recursive:true});
const browser=await chromium.launch({headless:true});const results=[];
const context=await browser.newContext({viewport:{width:390,height:900}});await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin==='http://127.0.0.1:4180'||u.protocol==='data:'?route.continue():route.abort();});
const page=await context.newPage();let errors=[];page.on('pageerror',e=>errors.push(e.message));
async function record(menu,tab){await page.waitForTimeout(220);const body=await page.locator('body').innerText();const r={menu,tab,errors:[...errors],boundary:/Terjadi Kesalahan|Something went wrong/.test(body),overflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)};results.push(r);console.log(JSON.stringify(r));errors=[];}
async function go(menu){errors=[];await page.goto('http://127.0.0.1:4180/?menu='+menu);await page.waitForSelector('.workspace-content');await page.waitForTimeout(200);}
async function navTabs(menu,label){const nav=page.getByRole('navigation',{name:label,exact:true});await nav.waitFor();const n=await nav.locator('button').count();for(let i=0;i<n;i++){const button=nav.locator('button').nth(i);const tab=await button.innerText();await button.click();await record(menu,tab);}}
try{
 await go('maintenance');await page.getByText('Contoh PT Melati Sejahtera',{exact:false}).first().click();await navTabs('maintenance','Bagian perusahaan maintenance');
 await page.screenshot({path:out+'/screenshots/maintenance-detail-390.png',fullPage:true});
 await go('project');const picker=page.getByLabel('Halaman Project');for(const value of ['dashboard','list','detail','harian','material','usage','tools','expense','purchase','finance','docs']){await picker.selectOption(value);await record('project',value);}
 await go('mattrack');await navTabs('mattrack','Bagian stok material');
 await go('monitoring');await navTabs('monitoring','Bagian monitoring');
 await go('settings');await navTabs('settings','Kategori pengaturan');
 await go('inventory');for(const name of [/Inventori Material/,/Harga Beli/,/Tas Teknisi/,/Alat Kantor/]){await page.getByRole('button',{name}).first().click();await record('inventory',name.source);}
 await go('invoice');for(const name of [/^📋 Quotation$/,/^🎁 Voucher$/,/^🤖 Pending AI/,/^🧾 Invoice$/]){await page.getByRole('button',{name}).first().click();await record('invoice',name.source);}
 await go('teknisi');await page.getByRole('button',{name:'💰 Pengelolaan Gaji',exact:true}).click();await navTabs('teknisi','Bagian pengelolaan gaji');
 await go('finance');await page.getByRole('button',{name:'💵 Pengelolaan Gaji',exact:true}).click();await navTabs('finance','Bagian pengelolaan gaji');
}catch(error){console.log('HARNESS ERROR',error.message);results.push({harnessError:error.message});process.exitCode=1;}finally{await browser.close();await fs.writeFile(out+'/subtab-check.json',JSON.stringify(results,null,2)+'\n');}

if(results.some(result=>result.harnessError||result.errors?.length||result.boundary||result.overflow))process.exitCode=1;
