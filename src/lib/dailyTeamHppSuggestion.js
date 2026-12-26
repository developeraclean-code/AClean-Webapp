import { invoiceMaterialCostHPP } from './hpp.js';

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
  return { available:true, total:result.total, kind:'current', lines:result.lines.map(line=>({name:line.name,source:`${line.qty} ${line.unit || 'satuan'} × Rp${line.unit_cost.toLocaleString('id-ID')} (HPP kini)`,amount:line.subtotal})) };
}

export function chooseDailyHppSuggestion(historical, current) {
  if (historical?.available) return { ...historical, kind:'historical' };
  if (historical?.blocksCurrentEstimate) return { available:false, reason:historical.reason || 'Biaya historis perlu diperiksa' };
  if (current?.available) return { ...current, historicalReason:historical?.reason };
  return { available:false, reason:current?.reason || historical?.reason || 'HPP belum tersedia' };
}
