// Presentation only. Call with the menu list already filtered by canAccess().
const GROUPS = [
  ["Ringkasan", ["dashboard"]],
  ["Operasional", ["wa-inbox", "schedule-notes", "orders", "schedule", "laporantim"]],
  ["Customer & layanan", ["customers", "maintenance", "project"]],
  ["Keuangan", ["finance", "invoice", "biaya", "komisi"]],
  ["Material & tim", ["inventory", "mattrack", "pricelist", "teknisi"]],
  ["Komunikasi & referensi", ["wa-catalog", "wa_groups", "ara", "kodeerror", "tatatertib"]],
  ["Analisis & sistem", ["reports", "monitoring", "deletedaudit", "settings"]],
];
const FIELD_GROUPS = [
  ["Tugas", ["dashboard", "schedule", "myreport"]],
  ["Perlengkapan", ["matcheckout", "alatsaya"]],
  ["Penghasilan", ["komisi"]],
  ["Referensi", ["panduan", "kodeerror", "tatatertib"]],
];
export function groupVisibleMenus(items, role) {
  const groups = ["Teknisi", "Helper"].includes(role) ? FIELD_GROUPS : GROUPS;
  const used = new Set();
  const result = groups.map(([label, ids]) => ({ label, items: ids.flatMap(id => {
    const item = items.find(entry => entry.id === id);
    if (!item) return [];
    used.add(id); return [item];
  }) })).filter(group => group.items.length);
  const rest = items.filter(item => !used.has(item.id));
  if (rest.length) result.push({ label: "Lainnya", items: rest });
  return result;
}
