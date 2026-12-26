import { invoiceMaterialCostHPP } from './hpp.js';
import { historicalHppSuggestion } from './dailyTeamHistoricalHpp.js';

// Use the same invoice × current purchase price calculation as the existing
// per-job bonus form. Missing or unparseable invoice data is not zero cost.
export function currentInvoiceHppSuggestion(basis, inventory) {
  if (!basis?.resolved || !Array.isArray(inventory)) return { available:false, reason:'Rincian invoice atau harga beli belum tersedia' };
  let details = basis.materials_detail;
  if (typeof details === 'string') {
    try { details = JSON.parse(details); } catch { return { available:false, reason:'Rincian material invoice tidak dapat dibaca' }; }
  }
  if (!Array.isArray(details)) return { available:false, reason:'Rincian material invoice belum tersedia' };
  const result = invoiceMaterialCostHPP({ materialsDetail: details, inventory });
  if (result.missing.length) return { available:false, reason:`Harga beli ${result.missing.map(item => item.name).join(', ')} belum tersedia`, lines:result.lines };
  return { available:true, total:result.total, kind:'current', lines:result.lines.map(line=>({name:line.name,qty:line.qty,source:`${line.qty} ${line.unit || 'satuan'} × Rp${line.unit_cost.toLocaleString('id-ID')} (HPP kini)`,amount:line.subtotal})) };
}

// An explicit alternative only: use net stock movement at current prices,
// and offer a total only if invoice quantities and amounts reconcile exactly.
export function currentUsageHppSuggestion({ jobId, transactions, expenses, inventory, invoiceEstimate }) {
  if (!Array.isArray(transactions) || !Array.isArray(expenses) || !Array.isArray(inventory) || !invoiceEstimate?.available)
    return { available:false, reason:'Pemakaian atau harga beli belum lengkap' };
  const byCode = new Map();
  for (const item of inventory) {
    const code = String(item.code || '').trim();
    if (!code) continue;
    if (byCode.has(code)) return { available:false, reason:'Kode inventori duplikat; periksa harga beli' };
    byCode.set(code, item);
  }
  const repriced = [];
  for (const tx of transactions) {
    if (tx.order_id !== jobId || !['usage','adjustment'].includes(tx.type) || tx.qty == null || !Number.isFinite(Number(tx.qty)))
      return { available:false, reason:'Pemakaian material perlu diperiksa' };
    if (tx.type === 'usage' && Number(tx.qty) < 0) {
      const price = Number(byCode.get(String(tx.inventory_code || '').trim())?.purchase_price);
      if (!Number.isFinite(price) || price <= 0) return { available:false, reason:`Harga beli ${tx.inventory_name || 'material'} belum tersedia` };
      repriced.push({ ...tx, unit_cost:price });
    } else repriced.push(tx);
  }
  const estimate = historicalHppSuggestion({ jobId, transactions:repriced, expenses });
  if (!estimate.available) return estimate;
  const normalize = name => String(name || '').trim().toLowerCase().replace(/\s+/g,' ');
  const aggregate = lines => {
    const map = new Map();
    for (const line of lines) {
      const name = normalize(line.name), qty = Number(line.qty), amount = Number(line.amount);
      if (!name || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(amount)) return null;
      const prev = map.get(name) || { qty:0, amount:0 };
      prev.qty += qty; prev.amount += amount; map.set(name,prev);
    }
    return map;
  };
  const stock = aggregate(estimate.lines), invoice = aggregate(invoiceEstimate.lines);
  if (!stock || !invoice || stock.size !== invoice.size || [...stock].some(([name,line]) => {
    const item = invoice.get(name);
    return !item || Math.abs(item.qty-line.qty)>0.000001 || Math.abs(item.amount-line.amount)>0.01;
  })) return { available:false, reason:'Material invoice dan pemakaian stok tidak cocok; periksa sebelum mengisi' };
  return { ...estimate, kind:'current', lines:estimate.lines.map(line => ({ ...line, source:`${line.qty} × harga beli saat ini` })) };
}

export function chooseDailyHppSuggestion(historical, current, usageEstimate) {
  if (historical?.available) return { ...historical, kind:'historical' };
  if (historical?.blocksCurrentEstimate) return {
    available:false,
    reason:historical.reason || 'Biaya historis perlu diperiksa',
    ...(usageEstimate?.available ? { reviewEstimate:usageEstimate } : { estimateReason:usageEstimate?.reason }),
  };
  if (current?.available) return { ...current, historicalReason:historical?.reason };
  return { available:false, reason:current?.reason || historical?.reason || 'HPP belum tersedia' };
}
