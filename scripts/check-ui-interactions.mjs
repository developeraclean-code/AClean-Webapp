import {chromium,expect} from '@playwright/test';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',error=>errors.push(error.message));
const report=[];const root=fileURLToPath(new URL('../deliverables/ui-refresh-2026-12-27',import.meta.url));
await fs.mkdir(root+'/screenshots',{recursive:true});
async function go(menu,role='Owner'){await page.goto(`http://127.0.0.1:4180/?menu=${menu}&role=${role}`);await page.waitForSelector('.workspace-content');}
try{
 await go('orders');await page.getByLabel('Status order',{exact:true}).selectOption('Pending');await expect(page.locator('.workspace-content tbody tr')).toHaveCount(1);await page.getByRole('button',{name:'Reset filter',exact:true}).click();await expect(page.locator('.workspace-content tbody tr')).toHaveCount(5);report.push('Order status + reset');
 await go('invoice');await page.getByRole('group',{name:'Status invoice',exact:true}).getByRole('button',{name:/^UNPAID/}).click();await expect(page.locator('.workspace-content')).toContainText('DEMO-INV-2');await expect(page.locator('.workspace-content')).not.toContainText('DEMO-INV-1');await page.getByRole('button',{name:'Reset filter',exact:true}).click();await expect(page.locator('.workspace-content')).toContainText('DEMO-INV-1');report.push('Invoice status + reset');
 await page.getByRole('button',{name:'📋 Quotation',exact:true}).click();await page.getByLabel('Status penawaran',{exact:true}).selectOption('SENT');await expect(page.locator('.workspace-content')).not.toContainText('DEMO-QUO-1');report.push('Quotation status');
 await go('customers');await page.getByLabel('Keanggotaan customer',{exact:true}).selectOption('gold');await expect(page.locator('.workspace-content')).toContainText('Contoh Kantor Melati');await expect(page.locator('.workspace-content')).not.toContainText('Contoh Rumah Anggrek');report.push('Customer membership');
 await go('pricelist');await page.getByLabel('Layanan price list',{exact:true}).selectOption('Repair');await expect(page.locator('.workspace-content')).toContainText('Biaya Pengecekan AC');await expect(page.locator('.workspace-content')).not.toContainText('CLN-SPLIT');report.push('Price List service');
 await go('myreport','Teknisi');await page.getByLabel('Status laporan saya',{exact:true}).selectOption('REVISION');await expect(page.locator('.workspace-content')).not.toContainText('DEMO-JOB-1');report.push('Staff report filter');
 for(const role of ['Admin','Teknisi','Helper','Finance']){
  const denied=role==='Admin'?['settings','pricelist','monitoring','reports','finance','deletedaudit']:role==='Finance'?['settings','orders']:['invoice','settings','pricelist'];
  for(const menu of denied){await go(menu,role);await expect(page.getByText('Akses Ditolak',{exact:true})).toBeVisible();}
  report.push(`${role}: blocked menus remain blocked`);
 }
 await page.setViewportSize({width:390,height:900});await go('orders');await page.getByRole('button',{name:/Menu/}).last().click();await expect(page.getByText('Customer & layanan',{exact:true})).toBeVisible();report.push('Mobile grouped drawer');
 expect(errors).toEqual([]);console.log('PASS',report);
 await fs.writeFile(root+'/interaction-check.json',JSON.stringify({passed:report,errors},null,2)+'\n');
}catch(error){console.log('FAIL',error.message);process.exitCode=1;}finally{await browser.close();}
