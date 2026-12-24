import { describe, expect, it } from 'vitest';
import { confirmInvoiceWaAllocation, invoiceWaAllocationRequest } from '../invoiceWaAllocation.js';

const invoice = { id: 'INV-1', status: 'UNPAID', total: 850000, paid_amount: 0, payment_proof_url: null,
  phone: '6282122365673', withheld_amount: 0 };
const proof = { id: '10000000-0000-4000-8000-000000000001', status: 'PENDING', validation_status: 'PENDING',
  image_url: '/api/foto?key=dp', amount: 450000, phone: '6282122365673' };
const requestId = '20000000-0000-4000-8000-000000000001';

describe('alokasi dua bukti WA pada satu invoice', () => {
  it('mencatat bukti pertama sebagai DP dan bukti berikutnya tepat sebesar sisa', () => {
    expect(invoiceWaAllocationRequest({ invoice, suggestion: proof, requestId, partial: true }))
      .toMatchObject({ p_amount: 450000, p_allocations: [{ invoice_id: 'INV-1', amount: 450000 }] });
    const afterDp = { ...invoice, status: 'PARTIAL_PAID', paid_amount: 450000, payment_proof_url: proof.image_url };
    const finalProof = { ...proof, id: '10000000-0000-4000-8000-000000000002', image_url: '/api/foto?key=final', amount: 400000 };
    expect(invoiceWaAllocationRequest({ invoice: afterDp, suggestion: finalProof, requestId, partial: false }))
      .toMatchObject({ p_amount: 400000, p_allocations: [{ invoice_id: 'INV-1', amount: 400000 }] });
    expect(() => invoiceWaAllocationRequest({ invoice, suggestion: proof, requestId, partial: false })).toThrow();
  });

  it('memerlukan alasan saat nomor pengirim berbeda', () => {
    const other = { ...proof, phone: '6281111111111' };
    expect(() => invoiceWaAllocationRequest({ invoice, suggestion: other, requestId, partial: true, reviewReason: 'singkat' })).toThrow();
    expect(invoiceWaAllocationRequest({ invoice, suggestion: other, requestId, partial: true, reviewReason: 'Finance pelanggan membayar' }))
      .toMatchObject({ p_review_reason: 'Finance pelanggan membayar', p_expected_sender: other.phone, p_expected_customer: invoice.phone });
  });

  it('memerlukan bukti dismissed yang tertaut dan alasan pemeriksaan', () => {
    const dismissed = { ...proof, status: 'DISMISSED', invoice_id: invoice.id };
    expect(() => invoiceWaAllocationRequest({ invoice, suggestion: dismissed, requestId, partial: true })).toThrow();
    expect(invoiceWaAllocationRequest({ invoice, suggestion: dismissed, requestId, partial: true, reviewReason: 'Bukti diperiksa ulang' }))
      .toMatchObject({ p_review_reason: 'Bukti diperiksa ulang', p_expected_sender: dismissed.phone });
    expect(() => invoiceWaAllocationRequest({ invoice, suggestion: { ...dismissed, invoice_id: 'INV-OTHER' }, requestId, partial: true, reviewReason: 'Bukti diperiksa ulang' })).toThrow();
  });

  it.each([
    { suggestion: { ...proof, phone: '6281111111111' } },
    { suggestion: { ...proof, status: 'CONFIRMED' } },
    { suggestion: { ...proof, amount: 900000 } },
    { suggestion: { ...proof, amount: 0 } },
    { invoice: { ...invoice, withheld_amount: 10000 } },
    { invoice: { ...invoice, status: 'PAID' } },
  ])('menolak bukti atau saldo yang tidak layak %#', patch => {
    expect(() => invoiceWaAllocationRequest({ invoice, suggestion: proof, requestId, partial: true, ...patch })).toThrow();
  });

  it('baru mengakui pembayaran setelah invoice, bukti dan receipt terbaca cocok', async () => {
    const saved = { ...invoice, status: 'PARTIAL_PAID', paid_amount: 450000, remaining_amount: 400000,
      payment_proof_url: proof.image_url };
    const linked = { id: proof.id, status: 'CONFIRMED', validation_status: 'LINKED', invoice_id: invoice.id,
      image_url: proof.image_url };
    const receipt = { id: requestId, suggestion_id: proof.id, payload: { amount: 450000,
      allocations: [{ invoice_id: invoice.id, amount: 450000 }] }, result: [saved] };
    const reads = { invoices: [invoice, saved], payment_suggestions: [linked], wa_payment_receipts: [receipt] };
    const rpc = async () => ({ data: [saved], error: null });
    const supabase = { from: table => ({ select: () => ({ eq: () => ({ single: async () => ({ data: reads[table].shift(), error: null }) }) }) }), rpc };
    await expect(confirmInvoiceWaAllocation({ supabase, invoice, suggestion: proof, requestId, partial: true }))
      .resolves.toMatchObject({ invoice: saved, suggestion: linked, amount: 450000 });
    reads.invoices = [invoice, saved]; reads.payment_suggestions = [linked]; reads.wa_payment_receipts = [];
    await expect(confirmInvoiceWaAllocation({ supabase, invoice, suggestion: proof, requestId, partial: true }))
      .rejects.toThrow(/bukti dan saldo/);
  });
});
