export const QUICK_ESTIMATE_PRICES = Object.freeze({
  installLabor: 400_000,
  installLaborLarge: 450_000,
  removeSmall: 150_000,
  removeLarge: 200_000,
  reinstall: 400_000,
  vacuum: 50_000,
  bracket: 150_000,
  ductTape: 20_000,
  cable15: 35_000,
  cable25: 45_000,
  pipe1: 150_000,
  pipe2: 170_000,
  pipe25: 240_000,
  pipe3: 280_000,
  pipeService: 200_000,
  flexibleDrain: 25_000,
  armaflex: 150_000,
  pipeInsulation: 50_000,
  freonSmall: 500_000,
  freonLarge: 1_000_000,
  vacuumFreonSmall: 650_000,
  vacuumFreonLarge: 1_150_000,
});

export { QUICK_ESTIMATE_TERMS } from "./quickEstimateTerms.js";

export const PIPE_REPLACEMENT_ITEMS = Object.freeze([
  { id: "pipe1", label: "Pipa Hoda 1 PK", unit: "m", price: QUICK_ESTIMATE_PRICES.pipe1 },
  { id: "pipe2", label: "Pipa Hoda 2 PK", unit: "m", price: QUICK_ESTIMATE_PRICES.pipe2 },
  { id: "pipe25", label: "Pipa Hoda 2,5 PK", unit: "m", price: QUICK_ESTIMATE_PRICES.pipe25 },
  { id: "pipe3", label: "Pipa Hoda 3 PK", unit: "m", price: QUICK_ESTIMATE_PRICES.pipe3 },
  { id: "cable15", label: "Kabel 3×1,5", unit: "m", price: QUICK_ESTIMATE_PRICES.cable15 },
  { id: "cable25", label: "Kabel 3×2,5", unit: "m", price: QUICK_ESTIMATE_PRICES.cable25 },
  { id: "ductGlue", label: "Duct Tape Lem", unit: "pcs", price: QUICK_ESTIMATE_PRICES.ductTape },
  { id: "ductNoGlue", label: "Duct Tape Non Lem", unit: "pcs", price: QUICK_ESTIMATE_PRICES.ductTape },
  { id: "flexDrain", label: "Selang Flexibel Drain", unit: "m", price: QUICK_ESTIMATE_PRICES.flexibleDrain },
  { id: "bracket", label: "Breket Outdoor + Dinabolt", unit: "set", price: QUICK_ESTIMATE_PRICES.bracket },
  { id: "armaflex", label: "Armaflex (Armaplex)", unit: "pcs", price: QUICK_ESTIMATE_PRICES.armaflex },
  { id: "pipeInsulation", label: "Insulasi Paralon", unit: "m", price: QUICK_ESTIMATE_PRICES.pipeInsulation },
]);

// Cleaning prices are negotiated per company and entered on each offer.
export const CLEANING_AC_TYPES = Object.freeze([
  "AC Split 0.5–1 PK", "AC Split 1.5–2.5 PK", "AC Cassette 2–2.5 PK",
  "AC Cassette 3–6 PK", "AC Floor Standing", "AC Split Duct", "AC Lainnya",
]);

export const CLEANING_SERVICES = Object.freeze([
  { id: "standard", label: "Cleaning AC" },
  { id: "deep", label: "Deep Cleaning / Service Besar AC" },
]);

const amount = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value) || 0) : 0;
const unitCount = value => Math.max(1, Math.trunc(amount(value)) || 1);
const optionalUnitCount = value => Math.max(0, Math.trunc(amount(value)));

export function mixedInstallGroupError(group) {
  const remove = Number(group.removeQty);
  const install = Number(group.installQty);
  if (!Number.isSafeInteger(remove) || remove < 0 || !Number.isSafeInteger(install) || install < 0 ||
      String(group.removeQty ?? "").trim() === "" || String(group.installQty ?? "").trim() === "") {
    return "QTY bongkar dan pasang harus bilangan bulat 0 atau lebih.";
  }
  if (remove + install === 0) return "Isi minimal satu pekerjaan bongkar atau pasang.";
  if (install > 0 && !["reinstall", "new"].includes(group.installKind)) return "Pilih jenis pekerjaan pasang.";
  return "";
}

// Public calculator + get_website_pricing snapshot verified 2026-11-28.
export function installTier(pk) {
  const large = Number(pk) >= 1.5;
  return {
    labor: large ? QUICK_ESTIMATE_PRICES.installLaborLarge : QUICK_ESTIMATE_PRICES.installLabor,
    removal: large ? QUICK_ESTIMATE_PRICES.removeLarge : QUICK_ESTIMATE_PRICES.removeSmall,
    pipe: Number(pk) === 2.5 ? QUICK_ESTIMATE_PRICES.pipe25 : large ? QUICK_ESTIMATE_PRICES.pipe2 : QUICK_ESTIMATE_PRICES.pipe1,
    cable: large ? QUICK_ESTIMATE_PRICES.cable25 : QUICK_ESTIMATE_PRICES.cable15,
    freon: Number(pk) === 2.5 ? QUICK_ESTIMATE_PRICES.freonLarge : QUICK_ESTIMATE_PRICES.freonSmall,
    flush: Number(pk) === 2.5 ? QUICK_ESTIMATE_PRICES.vacuumFreonLarge : QUICK_ESTIMATE_PRICES.vacuumFreonSmall,
  };
}

export function calculateInstallEstimate({ groups, workType, manualItems = [] }) {
  const rows = [];
  const add = (label, qty, unit, price) => {
    const quantity = amount(qty);
    if (quantity > 0) rows.push({ label, qty: quantity, unit, unitPrice: price, total: quantity * price });
  };

  (groups || []).forEach((group, index) => {
    const firstRow = rows.length;
    const removeQty = workType === "mixed" ? optionalUnitCount(group.removeQty) : workType === "move" ? unitCount(group.qty) : 0;
    const installQty = workType === "mixed" ? optionalUnitCount(group.installQty) : unitCount(group.qty);
    const unitName = String(group.name || "").trim();
    const pkLabel = `${group.pk} PK${unitName ? ` · ${unitName}` : ""}`;
    const tier = installTier(group.pk);
    const installKind = workType === "mixed" ? group.installKind : workType === "move" ? "reinstall" : "new";
    add(`Jasa Bongkar Unit AC · ${pkLabel}`, removeQty, "unit", tier.removal);
    if (installKind === "new") add(`Jasa Pasang AC Baru · ${pkLabel}`, installQty, "unit", tier.labor);
    else if (installKind === "reinstall") add(`Jasa Pasang Kembali (Indoor + Outdoor) · ${pkLabel}`, installQty, "unit", QUICK_ESTIMATE_PRICES.reinstall);
    const pipeMeters = amount(group.pipeMeters);
    const cableMeters = amount(group.cableMeters);
    const pipeRate = tier.pipe;
    if (group.usePipe && pipeMeters > 0) add(`Pipa AC · ${pkLabel}`, pipeMeters * installQty, "m", pipeRate);
    if (group.useCable && cableMeters > 0) add(`Kabel Listrik · ${pkLabel}`, cableMeters * installQty, "m", tier.cable);
    if (group.vacuum) add(`Jasa Vacum · ${pkLabel}`, installQty, "unit", QUICK_ESTIMATE_PRICES.vacuum);
    if (group.bracket) add(`Breket Outdoor + Dinabolt · ${pkLabel}`, installQty, "set", QUICK_ESTIMATE_PRICES.bracket);
    if (group.ductTape) add(`Duct Tape · ${pkLabel}`, installQty, "pcs", QUICK_ESTIMATE_PRICES.ductTape);
    if ((group.freon === "topup" || group.freonTopup)) add(`Penambahan Freon · ${pkLabel}`, installQty, "unit", tier.freon);
    if ((group.freon === "flush" || group.freonFlush)) add(`Kuras Vacum Freon · ${pkLabel}`, installQty, "unit", tier.flush);
    if (rows.length > firstRow) rows[firstRow] = {
      ...rows[firstRow],
      groupTitle: unitName || `Tipe AC #${index + 1}`,
      groupDetail: `Tipe AC #${index + 1} · ${group.pk} PK`,
      groupOrder: index,
    };
  });
  const manualRows = calculateManualEstimate(manualItems).rows;
  if (manualRows.length) manualRows[0] = { ...manualRows[0], groupTitle: "Item Manual", groupDetail: "Material & jasa tambahan", groupOrder: (groups || []).length };
  rows.push(...manualRows);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  return { rows, total, units: (groups || []).reduce((sum, group) => sum + (workType === "mixed" ? optionalUnitCount(group.installQty) : unitCount(group.qty)), 0) };
}

export function manualEstimateItemError(item) {
  if (!String(item.label || "").trim()) return "Isi nama item.";
  if (String(item.qty ?? "").trim() === "" || !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0) return "Jumlah harus lebih dari 0.";
  if (!String(item.unit || "").trim()) return "Isi satuan item.";
  if (String(item.unitPrice ?? "").trim() === "" || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0) return "Isi harga satuan 0 atau lebih.";
  if (!Number.isFinite(Number(item.qty) * Number(item.unitPrice))) return "Subtotal terlalu besar.";
  return "";
}

export function calculateManualEstimate(items = []) {
  const rows = items.filter(item => !manualEstimateItemError(item)).map(item => {
    const qty = Number(item.qty);
    const unitPrice = Number(item.unitPrice);
    return { label: item.label.trim(), qty, unit: item.unit.trim(), unitPrice, total: qty * unitPrice };
  });
  return { rows, total: rows.reduce((sum, row) => sum + row.total, 0) };
}

export function cleaningGroupError(group) {
  if (!CLEANING_AC_TYPES.includes(group.acType)) return "Pilih tipe AC.";
  if (!CLEANING_SERVICES.some(service => service.id === group.service)) return "Pilih jenis cleaning.";
  if (String(group.qty ?? "").trim() === "" || !Number.isSafeInteger(Number(group.qty)) || Number(group.qty) < 1) return "Jumlah unit harus bilangan bulat lebih dari 0.";
  if (String(group.unitPrice ?? "").trim() === "" || !Number.isSafeInteger(Number(group.unitPrice)) || Number(group.unitPrice) < 0) return "Isi harga per unit dalam rupiah (0 atau lebih).";
  if (!Number.isSafeInteger(Number(group.qty) * Number(group.unitPrice))) return "Subtotal terlalu besar.";
  return "";
}

export function calculateCleaningEstimate({ groups = [], manualItems = [] }) {
  const rows = groups.flatMap((group, index) => {
    if (cleaningGroupError(group)) return [];
    const qty = Number(group.qty);
    const unitPrice = Number(group.unitPrice);
    const location = String(group.name || "").trim();
    const service = CLEANING_SERVICES.find(item => item.id === group.service);
    return [{
      label: `${service.label} · ${group.acType}${location ? ` · ${location}` : ""}`,
      qty, unit: "unit", unitPrice, total: qty * unitPrice,
      groupTitle: location || `Kelompok AC #${index + 1}`,
      groupDetail: `${group.acType} · ${qty} unit`, groupOrder: index,
    }];
  });
  const extraRows = calculateManualEstimate(manualItems).rows;
  if (extraRows.length) extraRows[0] = { ...extraRows[0], groupTitle: "Item Manual", groupDetail: "Material & jasa tambahan", groupOrder: groups.length };
  rows.push(...extraRows);
  return { rows, total: rows.reduce((sum, row) => sum + row.total, 0), units: groups.reduce((sum, group) => sum + (cleaningGroupError(group) ? 0 : Number(group.qty)), 0) };
}

export function calculatePipeReplacementEstimate({ units, selected = {}, manualItems = [] }) {
  const rows = [{ label: "Jasa Instalasi Pipa AC", qty: unitCount(units), unit: "unit", unitPrice: QUICK_ESTIMATE_PRICES.pipeService, total: unitCount(units) * QUICK_ESTIMATE_PRICES.pipeService }];
  PIPE_REPLACEMENT_ITEMS.forEach(item => {
    const qty = amount(selected[item.id]?.qty);
    if (selected[item.id]?.enabled && qty > 0) rows.push({ label: item.label, qty, unit: item.unit, unitPrice: item.price, total: qty * item.price });
  });
  rows.push(...calculateManualEstimate(manualItems).rows);
  const freon = Array.isArray(selected.freon) ? selected.freon : [selected.freon];
  const freonOptions = {
    smallTopup: { label: "Penambahan Freon · AC 0,5–1,5 PK", price: QUICK_ESTIMATE_PRICES.freonSmall },
    smallFlush: { label: "Kuras Vacum Freon · AC 0,5–1,5 PK", price: QUICK_ESTIMATE_PRICES.vacuumFreonSmall },
    largeTopup: { label: "Penambahan Freon · AC 2–2,5 PK", price: QUICK_ESTIMATE_PRICES.freonLarge },
    largeFlush: { label: "Kuras Vacum Freon · AC 2–2,5 PK", price: QUICK_ESTIMATE_PRICES.vacuumFreonLarge },
  };
  for (const key of new Set(freon)) if (freonOptions[key]) {
    const qty = unitCount(selected.freonQty?.[key]);
    rows.push({ label: freonOptions[key].label, qty, unit: "unit", unitPrice: freonOptions[key].price, total: qty * freonOptions[key].price });
  }
  return { rows, total: rows.reduce((sum, row) => sum + row.total, 0), units: unitCount(units) };
}
