import { describe, expect, it } from "vitest";
import { internalContactsFromProfiles, isInternalContactMarker } from "../internalContacts.js";

describe("pemisahan nomor internal", () => {
  const contacts = internalContactsFromProfiles([
    { id: "ari", name: "Ari", role: "Helper", phone: "0896-4477-9499" },
    { id: "admin", name: "Dina", role: "Admin", phone: "+62 812-1111-2222" },
    { id: "client", name: "Pelanggan", role: "Customer", phone: "081234567890" },
  ]);

  it("menampilkan admin dan helper dari profil, termasuk nomor baru", () => {
    expect(contacts.map(c => c.name)).toEqual(["Ari", "Dina"]);
    expect(contacts[0].phone).toBe("6289644779499");
  });

  it("memindahkan penanda lama tanpa data servis dari daftar Customer", () => {
    expect(isInternalContactMarker({ id: "c1", name: "Ari Helper AClean", phone: "6289644779499", total_orders: 0 }, contacts)).toBe(true);
  });

  it("mempertahankan customer nyata walau nomor sama dengan staf", () => {
    expect(isInternalContactMarker({ id: "c2", name: "Ari Helper AClean", phone: "6289644779499", total_orders: 1 }, contacts)).toBe(false);
    expect(isInternalContactMarker({ id: "c3", name: "Ari Helper AClean", phone: "6289644779499" }, contacts, new Set(["c3"]))).toBe(false);
    expect(isInternalContactMarker({ id: "c4", name: "Pelanggan Lain", phone: "6289644779499" }, contacts)).toBe(false);
  });
});
