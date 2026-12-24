// Local browser -> real isolated PGlite RPC. No customer data or production requests.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPaymentWithholdingDb } from './lib/payment-withholding-db.mjs';

const origin = process.env.PAYMENT_PREVIEW_ORIGIN || 'http://127.0.0.1:4194';
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390]) {
    const db = await createPaymentWithholdingDb();
    try {
      await db.exec(readFileSync(new URL('../migrations/267_reviewed_wa_partial_payment.sql', import.meta.url), 'utf8'));
      await db.exec(`CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-4000-8000-000000000001'::uuid $$;
        INSERT INTO invoices(id,job_id,customer,phone,service,total,labor,material,status,paid_amount,remaining_amount,materials_detail)
        VALUES('SPLIT-1','JOB-1','Customer Simulasi','6282122365673','Cleaning',850000,850000,0,'UNPAID',0,850000,'[]');
        INSERT INTO orders(id,invoice_id,status) VALUES('JOB-1','SPLIT-1','INVOICE_APPROVED');
        INSERT INTO payment_suggestions(id,phone,sender_name,amount,image_url,invoice_id,status,validation_status)
        VALUES('30000000-0000-4000-8000-000000000001','628999999999','Pengirim Simulasi',450000,'proof-dp','SPLIT-1','PENDING','PENDING'),
              ('30000000-0000-4000-8000-000000000002','6282122365673','Pengirim Simulasi',400000,'proof-final','SPLIT-1','PENDING','PENDING');`);
      const errors = [], external = [];
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const url = route.request().url();
        if (!url.startsWith(origin + '/')) { external.push(url); return route.abort(); }
        const pathname = new URL(url).pathname;
        if (pathname.startsWith('/api/')) { external.push(url); return route.abort(); }
        if (pathname !== '/__test__/split-proof') return route.continue();
        const body = route.request().postDataJSON();
        try {
          let data;
          if (body.name) {
            assert.ok(['apply_wa_payment', 'apply_wa_payment_reviewed'].includes(body.name));
            const a = body.args;
            const args = [a.p_id,a.p_suggestion_id,JSON.stringify(a.p_allocations),a.p_amount,a.p_method,a.p_note];
            if (body.name === 'apply_wa_payment_reviewed') args.push(a.p_review_reason,a.p_expected_sender,a.p_expected_customer);
            const placeholders = args.map((_, i) => `$${i + 1}`).join(',');
            data = (await db.query(`SELECT ${body.name}(${placeholders}) result`, args)).rows[0].result;
          } else {
            assert.ok(['invoices','payment_suggestions','wa_payment_receipts'].includes(body.table));
            data = (await db.query(`SELECT * FROM ${body.table}`)).rows
              .filter(row => body.filters.every(([key, value]) => row[key] === value)).slice(body.from, body.to + 1);
          }
          return route.fulfill({ json: { data } });
        } catch (error) { return route.fulfill({ json: { error: { message: error.message, code: error.code } } }); }
      });
      await page.goto(origin + '/preview/split-payment/index.html');
      await page.getByLabel(/Catat bukti ini sebagai DP/).check();
      await page.getByLabel(/Saya sudah membuka bukti/).check();
      assert.equal(await page.getByRole('button', { name: /Catat Bukti DP/ }).isDisabled(), true);
      await page.getByLabel(/Jelaskan hasil pemeriksaan bukti/).fill('Finance pelanggan membayar');
      await page.getByRole('button', { name: /Catat Bukti DP/ }).click();
      await page.getByRole('status').filter({ hasText: /Invoice belum lunas/ }).waitFor();
      assert.equal((await db.query("SELECT status FROM invoices WHERE id='SPLIT-1'")).rows[0].status, 'PARTIAL_PAID');
      await page.getByRole('button', { name: 'Lampirkan bukti pelunasan' }).click();
      await page.getByRole('button', { name: /Catat Bukti Pelunasan/ }).waitFor();
      await page.getByLabel(/Saya sudah membuka bukti/).check();
      await page.getByRole('button', { name: /Catat Bukti Pelunasan/ }).click();
      await page.getByRole('status').filter({ hasText: /total pembayaran/ }).waitFor();
      const invoice = (await db.query("SELECT status,paid_amount,remaining_amount,payment_proof_url FROM invoices WHERE id='SPLIT-1'")).rows[0];
      assert.equal(invoice.status, 'PAID'); assert.equal(Number(invoice.paid_amount), 850000);
      assert.equal(Number(invoice.remaining_amount), 0); assert.equal(invoice.payment_proof_url, 'proof-final');
      assert.deepEqual((await db.query("SELECT amount::int FROM invoice_payments WHERE invoice_id='SPLIT-1' ORDER BY amount")).rows.map(row => row.amount),[400000,450000]);
      assert.equal((await db.query("SELECT count(*)::int n FROM payment_suggestions WHERE invoice_id='SPLIT-1' AND status='CONFIRMED' AND validation_status='LINKED'")).rows[0].n,2);
      assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      console.log(`PASS ${width}px: DP + pelunasan, dua bukti, kas tepat, tanpa error/overflow/permintaan eksternal`);
      await page.close();
    } finally { await db.close(); }
  }
} finally { await browser.close(); }
