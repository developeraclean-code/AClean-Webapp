// Historical costs only: no fallback to the current inventory purchase price.
// An estimate is a review aid, not evidence that every expense was recorded.
export function historicalHppSuggestion({ jobId, transactions = [], expenses = [] }) {
  if (!jobId || !Array.isArray(transactions) || !Array.isArray(expenses)) return { available: false, blocksCurrentEstimate: true, reason: 'Sumber biaya belum lengkap' };
  const byCode = new Map(), lines = [];
  for (const tx of transactions) {
    if (tx.order_id !== jobId || !['usage', 'adjustment'].includes(tx.type)) return { available: false, blocksCurrentEstimate: true, reason: 'Transaksi material perlu diperiksa' };
    const code = String(tx.inventory_code || '').trim(), qty = Number(tx.qty);
    if (!code || tx.qty == null || !Number.isFinite(qty)) return { available: false, blocksCurrentEstimate: true, reason: 'Pemakaian material tidak lengkap' };
    if (!byCode.has(code)) byCode.set(code, { name: tx.inventory_name || code, qty: 0, prices: new Set(), usageWithoutCost: false });
    const item = byCode.get(code); item.qty += qty;
    if (tx.type === 'usage' && qty < 0) {
      if (tx.unit_cost == null || !Number.isFinite(Number(tx.unit_cost)) || Number(tx.unit_cost) <= 0) item.usageWithoutCost = true;
      else item.prices.add(Number(tx.unit_cost));
    }
  }
  for (const [code, item] of byCode) {
    if (item.qty >= 0) continue;
    if (item.usageWithoutCost || item.prices.size !== 1) return { available: false, blocksCurrentEstimate: true, reason: `HPP historis ${item.name} belum lengkap atau berbeda` };
    const unitCost = [...item.prices][0], qty = -item.qty;
    lines.push({ name: item.name, source: 'Pemakaian stok historis', code, qty, unitCost, amount: qty * unitCost });
  }
  for (const expense of expenses) {
    if (expense.order_id !== jobId) return { available: false, blocksCurrentEstimate: true, reason: 'Tautan nota perlu diperiksa' };
    if (expense.stock_linked_at) continue;
    if (expense.approval_status !== 'APPROVED' || expense.amount == null || !Number.isFinite(Number(expense.amount)) || Number(expense.amount) <= 0)
      return { available: false, blocksCurrentEstimate: true, reason: 'Nota material belum lengkap atau disetujui' };
    lines.push({ name: expense.item_name || 'Nota material', source: 'Nota material langsung', amount: Number(expense.amount) });
  }
  if (!lines.length) return { available: false, reason: 'Biaya historis tidak ditemukan; periksa pemakaian material' };
  const total = Math.round(lines.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
  return { available: true, total, lines, requiresReview: true };
}
