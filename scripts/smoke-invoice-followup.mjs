import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPaymentWithholdingDb } from './lib/payment-withholding-db.mjs';

const origin = 'http://127.0.0.1:4194';
const browser = await chromium.launch({ headless: true });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZ0AAAAASUVORK5CYII=', 'base64');
try {
  for (const width of [1440, 390]) for (const scenario of ['url', 'upload', 'withholding', 'combined']) {
    const db = await createPaymentWithholdingDb({ applyCombinedTransfer: true });
    try {
      await db.exec(readFileSync(new URL('../migrations/268_invoice_reviewed_payment_followup.sql', import.meta.url), 'utf8'));
      const finalAmount = scenario === 'withholding' ? 383000 : scenario === 'combined' ? 600000 : 400000;
      await db.exec(`INSERT INTO invoices(id,job_id,customer,phone,service,total,labor,material,status,paid_amount,remaining_amount,materials_detail)
        VALUES('SPLIT-1','JOB-1','Customer Simulasi','6282122365673','Cleaning',850000,850000,0,'UNPAID',0,850000,'[]');
        INSERT INTO orders(id,invoice_id,status) VALUES('JOB-1','SPLIT-1','INVOICE_APPROVED');`);
      await db.query(`INSERT INTO payment_suggestions(id,phone,sender_name,amount,image_url,invoice_id,status,validation_status)
        VALUES('30000000-0000-4000-8000-000000000001','6282122365673','Pengirim',450000,'proof-dp','SPLIT-1','DISMISSED','PENDING'),
              ('30000000-0000-4000-8000-000000000002','6282122365673','Pengirim',$1,'proof-final','SPLIT-1','PENDING','PENDING')`, [finalAmount]);
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], external = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const url = route.request().url();
        if (!url.startsWith(origin + '/')) { external.push(url); return route.abort(); }
        const path = new URL(url).pathname;
        if (path === '/api/upload-foto') return route.fulfill({ json: { success:true, url:'/api/foto?key=final-upload', key:'final-upload' } });
        if (path.startsWith('/api/')) { external.push(url); return route.abort(); }
        if (path !== '/__test__/split-proof') return route.continue();
        const body = route.request().postDataJSON();
        try {
          let data;
          if (body.name) {
            const a = body.args;
            let values;
            if (body.name === 'apply_wa_payment_reviewed') values = [a.p_id,a.p_suggestion_id,JSON.stringify(a.p_allocations),a.p_amount,a.p_method,a.p_note,a.p_review_reason,a.p_expected_sender,a.p_expected_customer];
            else if (body.name === 'confirm_invoice_manual_followup_atomic') values = [a.p_id,a.p_invoice_id,a.p_proof_url,a.p_previous_proof_url,a.p_expected_amount];
            else if (['confirm_invoice_wa_withholding_atomic','confirm_invoice_wa_combined_transfer_atomic'].includes(body.name)) values = [a.p_request_id,a.p_invoice_id,a.p_suggestion_id,a.p_expected_proof_url,JSON.stringify(a.p_expected_invoice),a.p_paid_at,a.p_note,a.p_review_ack];
            else throw new Error(`Unexpected RPC ${body.name}`);
            data = (await db.query(`SELECT ${body.name}(${values.map((_,i)=>`$${i+1}`).join(',')}) result`, values)).rows[0].result;
          } else {
            assert.ok(['invoices','payment_suggestions','wa_payment_receipts','invoice_manual_proof_receipts','invoice_payments'].includes(body.table));
            data = (await db.query(`SELECT * FROM ${body.table}`)).rows.filter(row => body.filters.every(([key,value]) => row[key] === value)).slice(body.from, body.to + 1);
          }
          return route.fulfill({ json: { data } });
        } catch (error) { return route.fulfill({ json: { error: { message:error.message, code:error.code } } }); }
      });
      await page.goto(origin + '/preview/split-payment/index.html');
      await page.getByLabel(/Catat bukti ini sebagai DP/).check();
      await page.getByLabel(/Jelaskan hasil pemeriksaan bukti/).fill('Bukti lama sudah diperiksa ulang');
      await page.getByLabel(/Saya sudah membuka bukti/).check();
      await page.getByRole('button', { name:/Catat Bukti DP/ }).click();
      await page.getByRole('status').filter({ hasText:/Invoice belum lunas/ }).waitFor();
      await page.getByRole('button', { name:'Lampirkan bukti pelunasan' }).click();
      if (scenario === 'url') {
        await page.getByRole('button', { name:/Tempel URL/ }).click();
        await page.getByPlaceholder('https://…').fill('https://example.test/manual-final.jpg');
      } else if (scenario === 'upload') {
        await page.getByRole('button', { name:/Upload/ }).click();
        await page.locator('input[type=file]').setInputFiles({ name:'bukti.png', mimeType:'image/png', buffer:png });
        await page.getByText('✅ Bukti terupload').waitFor();
      } else {
        if (scenario === 'combined') {
          await page.getByLabel(/Saya telah memeriksa pengirim dan rincian penjualan/).check();
          await page.getByLabel(/Catatan pemeriksaan/).fill('Penjualan AC dan instalasi telah diperiksa');
        } else {
          await page.getByLabel(/Saya konfirmasi selisih/).check();
          await page.getByLabel(/Catatan pemeriksaan/).fill('Pemotongan PPh telah diperiksa');
        }
      }
      await page.getByLabel(/Saya sudah membuka bukti/).check();
      const button = scenario === 'withholding' ? /Catat Transfer \+ Potongan/ : scenario === 'combined' ? /Alokasikan/ : /Catat Bukti Pelunasan/;
      await page.getByRole('button', { name:button }).click();
      await page.getByRole('status').filter({ hasText:/lunas/i }).waitFor();
      const invoice = (await db.query("SELECT status,paid_amount,remaining_amount FROM invoices WHERE id='SPLIT-1'")).rows[0];
      assert.equal(invoice.status,'PAID'); assert.equal(Number(invoice.paid_amount),850000); assert.equal(Number(invoice.remaining_amount),0);
      assert.equal(Number((await db.query("SELECT count(*) n FROM invoice_payments WHERE invoice_id='SPLIT-1'")).rows[0].n),2);
      assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false);
      console.log(`PASS ${width}px ${scenario}: DP, pelunasan, dua transaksi`);
      await page.close();
    } finally { await db.close(); }
  }
} finally { await browser.close(); }
