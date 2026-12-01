import { samePhone } from './phone.js';

const unpaid = new Set(['UNPAID', 'OVERDUE', 'PARTIAL_PAID']);

export function invoiceWaAllocationRequest({ invoice, suggestion, requestId, partial }) {
  const remaining = Number(invoice?.total) - Number(invoice?.paid_amount || 0);
  const amount = Number(suggestion?.amount);
  if (!requestId || !invoice?.id || !unpaid.has(invoice.status) || !suggestion?.id
    || suggestion.status !== 'PENDING' || (suggestion.validation_status ?? 'PENDING') !== 'PENDING'
    || !suggestion.image_url || !samePhone(suggestion.phone, invoice.phone)
    || !Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(remaining)
    || remaining <= 0 || amount > remaining || Number(invoice.withheld_amount || 0) > 0) {
    throw new Error('Bukti, nomor pengirim, atau saldo invoice tidak cocok. Periksa riwayat sebelum mencatat pembayaran.');
  }
  if (partial ? amount >= remaining : amount !== remaining) {
    throw new Error('Nominal bukti tidak cocok dengan DP atau sisa tagihan.');
  }
  return {
    p_id: requestId,
    p_suggestion_id: suggestion.id,
    p_allocations: [{ invoice_id: invoice.id, amount }],
    p_amount: amount,
    p_method: 'transfer',
    p_note: partial ? 'DP / cicilan diverifikasi dari bukti WA' : 'Pelunasan cicilan diverifikasi dari bukti WA',
  };
}

export async function confirmInvoiceWaAllocation({ supabase, invoice, suggestion, requestId, partial }) {
  const payload = invoiceWaAllocationRequest({ invoice, suggestion, requestId, partial });
  const { data: current, error: currentError } = await supabase.from('invoices')
    .select('id,status,total,paid_amount,remaining_amount,payment_proof_url,withheld_amount,job_id')
    .eq('id', invoice.id).single();
  if (currentError || !current || current.status !== invoice.status
    || Number(current.total) !== Number(invoice.total)
    || Number(current.paid_amount || 0) !== Number(invoice.paid_amount || 0)
    || current.payment_proof_url !== (invoice.payment_proof_url || null)) {
    throw new Error('Saldo atau bukti invoice berubah. Muat ulang dan periksa riwayat pembayaran.');
  }
  const { data, error } = await supabase.rpc('apply_wa_payment', payload);
  if (error) throw new Error(error.code === 'PGRST202'
    ? 'RPC alokasi bukti WA belum tersedia; pembayaran tidak dijalankan.'
    : `${error.message}. Periksa riwayat sebelum mencoba lagi.`);
  if (!Array.isArray(data) || data.length !== 1 || data[0]?.id !== invoice.id) {
    throw new Error('Hasil alokasi belum lengkap. Periksa riwayat sebelum mencoba lagi.');
  }
  const [invoiceRead, proofRead, receiptRead] = await Promise.all([
    supabase.from('invoices').select('id,status,total,paid_amount,remaining_amount,payment_proof_url,job_id')
      .eq('id', invoice.id).single(),
    supabase.from('payment_suggestions').select('id,status,validation_status,invoice_id,image_url')
      .eq('id', suggestion.id).single(),
    supabase.from('wa_payment_receipts').select('id,suggestion_id,payload,result')
      .eq('id', requestId).single(),
  ]);
  if (invoiceRead.error || proofRead.error || receiptRead.error) {
    throw new Error('Pembayaran mungkin tersimpan, tetapi baca ulang belum berhasil. Periksa riwayat sebelum mencoba lagi.');
  }
  const saved = invoiceRead.data;
  const linked = proofRead.data;
  const receipt = receiptRead.data;
  const paid = Number(invoice.paid_amount || 0) + payload.p_amount;
  const remaining = Number(invoice.total) - paid;
  if (saved?.id !== invoice.id || Number(saved.paid_amount) !== paid
    || Number(saved.remaining_amount) !== remaining
    || saved.status !== (partial ? 'PARTIAL_PAID' : 'PAID')
    || saved.payment_proof_url !== suggestion.image_url
    || linked?.id !== suggestion.id || linked.status !== 'CONFIRMED'
    || linked.validation_status !== 'LINKED' || linked.invoice_id !== invoice.id
    || receipt?.id !== requestId || receipt.suggestion_id !== suggestion.id
    || Number(receipt.payload?.amount) !== payload.p_amount
    || receipt.payload?.allocations?.length !== 1
    || receipt.payload.allocations[0].invoice_id !== invoice.id
    || Number(receipt.payload.allocations[0].amount) !== payload.p_amount
    || !Array.isArray(receipt.result) || receipt.result[0]?.id !== invoice.id) {
    throw new Error('Hasil pembayaran belum cocok dengan bukti dan saldo. Periksa riwayat sebelum mencoba lagi.');
  }
  return { invoice: saved, suggestion: linked, amount: payload.p_amount };
}
