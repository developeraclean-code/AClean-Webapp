import { normalizePhone } from "./phone.js";

const INTERNAL_ROLES = new Set(["Owner", "Admin", "Finance", "Teknisi", "Helper"]);
const contactName = name => (name || "").toLowerCase()
  .replace(/\b(aclean|teknisi|helper|admin|owner|finance)\b/g, "")
  .replace(/[^a-z0-9]+/g, " ").trim();

export function internalContactsFromProfiles(profiles = []) {
  return profiles
    .filter(profile => INTERNAL_ROLES.has(profile.role) && normalizePhone(profile.phone || ""))
    .map(profile => ({ ...profile, phone: normalizePhone(profile.phone) }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || "", "id"));
}

// Baris lama yang dibuat hanya sebagai label nomor WA tidak memiliki data
// layanan/lokasi. Simpan barisnya di DB; pisahkan tampilannya dari customer.
export function isInternalContactMarker(customer, contacts, maintenanceCustomerIds = new Set()) {
  const phone = normalizePhone(customer.phone || "");
  const markerName = contactName(customer.name);
  if (!phone || !markerName || !contacts.some(contact => contact.phone === phone && contactName(contact.name) === markerName)) return false;
  if (maintenanceCustomerIds.has(String(customer.id))) return false;
  return !customer.address?.trim()
    && !customer.area?.trim()
    && !Number(customer.total_orders || 0)
    && !Number(customer.total_units_serviced || 0)
    && !customer.last_service;
}
