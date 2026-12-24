import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPaymentWithholdingDb } from './lib/payment-withholding-db.mjs';
import { withholdingSnapshot } from '../src/lib/paymentWithholding.js';

const db = await createPaymentWithholdingDb({ applyCombinedTransfer: true });
const id = n => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
async function seed(n, finalAmount) {
  await db.query(`INSERT INTO invoices(id,job_id,customer,phone,total,labor,material,status,paid_amount,remaining_amount,materials_detail)
    VALUES($1,$2,'Example','628111111111',1000000,1000000,0,'UNPAID',0,1000000,'[]')`, [`I${n}`, `J${n}`]);
  await db.query("INSERT INTO orders(id,invoice_id,status) VALUES($1,$2,'INVOICE_APPROVED')", [`J${n}`, `I${n}`]);
  for (const [proof, amount, status, linked] of [[id(n), 400000, 'DISMISSED', `I${n}`], [id(n+100), finalAmount, 'PENDING', null]]) {
    await db.query('INSERT INTO payment_suggestions(id,phone,sender_name,amount,image_url,status,validation_status,invoice_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [proof, '628111111111', 'Example', amount, `proof-${proof}`, status, 'PENDING', linked]);
  }
}
async function dp(n) {
  return (await one('SELECT apply_wa_payment_reviewed($1,$2,$3,$4,$5,$6,$7,$8,$9) result',
    [id(n+200),id(n),JSON.stringify([{invoice_id:`I${n}`,amount:400000}]),400000,'transfer','DP','Bukti sebelumnya telah diperiksa','628111111111','628111111111'])).result;
}
async function settle(n, combined) {
  const invoice = (await one('SELECT to_jsonb(i) value FROM invoices i WHERE id=$1',[`I${n}`])).value;
  const fn = combined ? 'confirm_invoice_wa_combined_transfer_atomic' : 'confirm_invoice_wa_withholding_atomic';
  return (await one(`SELECT ${fn}($1,$2,$3,$4,$5,$6,$7,$8) result`,
    [id(n+300), `I${n}`, id(n+100), `proof-${id(n+100)}`, JSON.stringify(withholdingSnapshot(invoice)), '2026-11-01', 'Pembayaran dan bukti diperiksa', true])).result;
}
try {
  const migration = readFileSync(new URL('../migrations/268_invoice_reviewed_payment_followup.sql', import.meta.url), 'utf8');
  await db.exec(migration); await db.exec(migration);
  await seed(1,580000); await dp(1);
  const result = await settle(1,false);
  assert.equal(result.invoice.status,'PAID'); assert.equal(Number(result.payment.withheld_amount),20000);
  assert.equal(Number((await one("SELECT sum(amount) cash FROM invoice_payments WHERE invoice_id='I1'")).cash),980000);
  assert.equal((await one('SELECT status FROM payment_suggestions WHERE id=$1',[id(1)])).status,'CONFIRMED');
  await seed(2,800000); await dp(2);
  const combined = await settle(2,true);
  assert.equal(combined.invoice.status,'PAID'); assert.equal(Number(combined.payment.amount),600000);
  assert.equal(Number(combined.payment.combined_transfer_detail.unallocated_amount),200000);
  await seed(3,580000); await dp(3);
  await db.query('DELETE FROM wa_payment_receipts WHERE suggestion_id=$1',[id(3)]);
  await assert.rejects(() => settle(3,false), /Bukti sebelumnya belum terverifikasi/);
  assert.equal((await one("SELECT status FROM invoices WHERE id='I3'")).status,'PARTIAL_PAID');
  await seed(4,600000); await dp(4);
  const manual = [id(404), 'I4', 'https://example.test/manual-proof.jpg', `proof-${id(4)}`, 600000];
  const callManual = () => one('SELECT confirm_invoice_manual_followup_atomic($1,$2,$3,$4,$5) result', manual);
  await db.exec("SET test.role='Teknisi'");
  await assert.rejects(callManual, /Akses/);
  await db.exec("SET test.role='Owner'");
  const paid = (await callManual()).result;
  assert.equal(paid.invoice.status,'PAID'); assert.equal(Number(paid.payment.amount),600000);
  assert.equal((await callManual()).result.invoice.status,'PAID');
  assert.equal(Number((await one("SELECT count(*) n FROM invoice_payments WHERE invoice_id='I4'")).n),2);
  assert.equal((await one('SELECT previous_proof_url FROM invoice_manual_proof_receipts WHERE id=$1',[id(404)])).previous_proof_url,`proof-${id(4)}`);
  await seed(5,600000); await dp(5);
  await assert.rejects(() => one('SELECT confirm_invoice_manual_followup_atomic($1,$2,$3,$4,$5)',
    [id(405),'I5','https://example.test/manual-proof.jpg',`proof-${id(5)}`,600000]), /sudah digunakan/);
  assert.equal((await one("SELECT status FROM invoices WHERE id='I5'")).status,'PARTIAL_PAID');
  await assert.rejects(() => db.query("UPDATE payment_suggestions SET image_url=$1,status='CONFIRMED',validation_status='LINKED' WHERE id=$2", ['https://example.test/manual-proof.jpg',id(105)]), /sudah digunakan/);
  await seed(6,600000); await dp(6);
  await assert.rejects(() => one('SELECT confirm_invoice_manual_followup_atomic($1,$2,$3,$4,$5)',
    [id(406),'I6','https://example.test/stale.jpg',`proof-${id(6)}`,599999]), /Saldo/);
  await db.query("UPDATE orders SET status='CANCELLED' WHERE id='J6'");
  await assert.rejects(() => one('SELECT confirm_invoice_manual_followup_atomic($1,$2,$3,$4,$5)',
    [id(406),'I6','https://example.test/stale.jpg',`proof-${id(6)}`,600000]), /dibatalkan/);
  assert.equal((await one("SELECT status FROM invoices WHERE id='I6'")).status,'PARTIAL_PAID');
  await db.exec("SET test.role='Teknisi'; SET ROLE authenticated");
  assert.equal(Number((await one('SELECT count(*) n FROM invoice_manual_proof_receipts')).n),0);
  await db.exec("RESET ROLE; SET test.role='Owner'");
  console.log('PASS dismissed DP, PPh, combined transfer, manual final proof, idempotency and guards');
} finally { await db.close(); }
