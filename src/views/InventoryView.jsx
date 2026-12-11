import { memo, useState, lazy, Suspense } from "react";
import { cs } from "../theme/cs.js";
import { displayStock } from "../lib/inventory.js";
import { useAppContext } from "../context/AppContext.js";

const ToolBagView = lazy(() => import("./ToolBagView.jsx"));
const OfficeToolsView = lazy(() => import("./OfficeToolsView.jsx"));
const HargaBeliTab = lazy(() => import("./HargaBeliTab.jsx"));

const INV_PAGE_SIZE = 15;

function InventoryView({
  inventoryData, searchInventory, setSearchInventory, inventoryPage, setInventoryPage,
  setModalStok, setEditStokItem, setModalEditStok, setInventoryData,
  setModalRestock, setRestockItem,
}) {
  // Fase 1: primitif global dari AppContext.
  const { currentUser, supabase, fmt, showConfirm, showNotif, TODAY } = useAppContext();
  const isOwnerAdmin = currentUser?.role === "Owner" || currentUser?.role === "Admin";
  const [activeTab, setActiveTab] = useState("material");

  if (activeTab === "toolbag") {
    return (
      <div className="owner-mobile-page" style={{ display: "grid", gap: 16 }}>
        <InventoryTabs activeTab={activeTab} setActiveTab={setActiveTab} />
        <Suspense fallback={<div style={{ padding: 24, color: cs.muted, fontSize: 13 }}>Loading Tas Teknisi...</div>}>
          <ToolBagView supabase={supabase} currentUser={currentUser} showNotif={showNotif} showConfirm={showConfirm} />
        </Suspense>
      </div>
    );
  }

  if (activeTab === "hpp") {
    return (
      <div style={{ display: "grid", gap: 16 }}>
        <InventoryTabs activeTab={activeTab} setActiveTab={setActiveTab} />
        <Suspense fallback={<div style={{ padding: 24, color: cs.muted, fontSize: 13 }}>Loading Harga Beli...</div>}>
          <HargaBeliTab inventoryData={inventoryData} setInventoryData={setInventoryData} />
        </Suspense>
      </div>
    );
  }

  if (activeTab === "alat") {
    return (
      <div style={{ display: "grid", gap: 16 }}>
        <InventoryTabs activeTab={activeTab} setActiveTab={setActiveTab} />
        <Suspense fallback={<div style={{ padding: 24, color: cs.muted, fontSize: 13 }}>Loading Alat Kantor...</div>}>
          <OfficeToolsView supabase={supabase} currentUser={currentUser} showNotif={showNotif} showConfirm={showConfirm} />
        </Suspense>
      </div>
    );
  }

  const filteredInvt = inventoryData.filter(item =>
    !searchInventory ||
    (item.name || "").toLowerCase().includes(searchInventory.toLowerCase()) ||
    (item.code || "").toLowerCase().includes(searchInventory.toLowerCase()) ||
    (item.unit || "").toLowerCase().includes(searchInventory.toLowerCase()) ||
    (item.status || "").toLowerCase().includes(searchInventory.toLowerCase()) ||
    String(item.price ?? "").includes(searchInventory) ||
    String(item.purchase_price ?? "").includes(searchInventory) ||
    String(item.stock ?? "").includes(searchInventory)
  );
  const totPgInv = Math.ceil(filteredInvt.length / INV_PAGE_SIZE) || 1;
  const curPgInv = Math.min(inventoryPage, totPgInv);
  const pageInvt = filteredInvt.slice((curPgInv - 1) * INV_PAGE_SIZE, curPgInv * INV_PAGE_SIZE);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <InventoryTabs activeTab={activeTab} setActiveTab={setActiveTab} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ fontWeight: 700, fontSize: 18, color: cs.text }}>📦 Inventori Material</div>
        {isOwnerAdmin && (
          <button onClick={() => setModalStok(true)} style={{ background: "linear-gradient(135deg," + cs.accent + ",#3b82f6)", border: "none", color: "#0a0f1e", padding: "9px 18px", borderRadius: 9, cursor: "pointer", fontWeight: 700, fontSize: 13 }}>+ Tambah Material</button>
        )}
      </div>
      <div style={{ position: "relative" }}>
        <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", fontSize: 14, color: cs.muted, pointerEvents: "none" }}>🔍</span>
        <input id="searchInventory" value={searchInventory} onChange={e => { setSearchInventory(e.target.value); setInventoryPage(1); }}
          placeholder="Cari nama barang atau kode material..."
          style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px 10px 36px", color: cs.text, fontSize: 13, outline: "none", boxSizing: "border-box" }} />
        {searchInventory && <button onClick={() => { setSearchInventory(""); setInventoryPage(1); }} style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: cs.muted, cursor: "pointer", fontSize: 18, lineHeight: 1 }}>×</button>}
      </div>
      <div style={{ fontSize: 12, color: cs.muted }}>{searchInventory ? <>Ditemukan <b style={{ color: cs.accent }}>{filteredInvt.length}</b> dari {inventoryData.length} item</> : <><b style={{ color: cs.accent }}>{inventoryData.length}</b> item total</>}</div>
      <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, overflow: "hidden" }}>
        <table className="mobile-card-table mobile-inventory-table" style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: cs.surface, borderBottom: "1px solid " + cs.border }}>
              {["Kode", "Nama Material", "Satuan", "HPP (Beli)", "Stok", "Reorder", "Status", "Aksi"].map(h => (
                <th key={h} style={{ padding: "10px 12px", textAlign: "left", fontSize: 11, fontWeight: 700, color: cs.muted, textTransform: "uppercase", letterSpacing: "0.5px" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageInvt.map((item, i) => {
              const stC = item.status === "OUT" ? cs.red : item.status === "CRITICAL" ? cs.red : item.status === "WARNING" ? cs.yellow : cs.green;
              return (
                <tr key={item.code} style={{ borderTop: "1px solid " + cs.border, background: i % 2 === 0 ? "transparent" : cs.surface + "80" }}>
                  <td style={{ padding: "9px 12px", fontFamily: "monospace", fontSize: 11, color: cs.muted }}>{item.code}</td>
                  <td style={{ padding: "9px 12px", fontSize: 13, fontWeight: 600, color: cs.text }}>{item.name}</td>
                  <td style={{ padding: "9px 12px", fontSize: 12, color: cs.muted }}>{item.unit}</td>
                  {/* HPP = harga BELI (purchase_price). item.price adalah harga JUAL dan nilainya
                      0 di seluruh item — dulu kolom ini menampilkannya sehingga semua tampak Rp 0.
                      Harga jual kini hanya muncul kalau memang diisi. */}
                  <td style={{ padding: "9px 12px", fontSize: 12, fontFamily: "monospace" }}>
                    {Number(item.purchase_price) > 0
                      ? <span style={{ color: cs.text }}>{fmt(item.purchase_price)}</span>
                      : <span style={{ color: cs.red, fontFamily: "inherit", fontSize: 11 }}>belum diisi</span>}
                    {Number(item.price) > 0 && (
                      <div style={{ fontSize: 10, color: cs.muted }}>jual {fmt(item.price)}</div>
                    )}
                  </td>
                  <td style={{ padding: "9px 12px", fontSize: 13, fontWeight: 700, color: stC }}>{displayStock(item)}</td>
                  <td style={{ padding: "9px 12px", fontSize: 12, color: cs.muted }}>{item.reorder}</td>
                  <td style={{ padding: "9px 12px" }}>
                    <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, background: stC + "22", color: stC, border: "1px solid " + stC + "44", fontWeight: 700 }}>{item.status}</span>
                  </td>
                  <td style={{ padding: "9px 12px" }}>
                    {isOwnerAdmin ? (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                        {/* Restock — tombol utama */}
                        <button onClick={() => {
                          setRestockItem(item);
                          setModalRestock(true);
                        }} style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "4px 9px", borderRadius: 6, cursor: "pointer", fontSize: 11, fontWeight: 700 }}>
                          📥 Restock
                        </button>
                        {/* Ubah stok/harga langsung = Owner only (anti-fraud). Admin tetap bisa
                            📥 Restock untuk menambah stok, tapi tak bisa ubah qty/harga sembarang. */}
                        {currentUser?.role === "Owner"
                          ? <button onClick={() => { setEditStokItem({ ...item }); setModalEditStok(true); }} style={{ background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "4px 9px", borderRadius: 6, cursor: "pointer", fontSize: 11 }}>✏️</button>
                          : <span title="Ubah stok/harga hanya Owner — untuk menambah stok pakai 📥 Restock" style={{ fontSize: 11, color: cs.muted, border: "1px dashed " + cs.border, borderRadius: 6, padding: "3px 8px" }}>🔒</span>}
                        {currentUser?.role === "Owner" && <button onClick={async () => {
                          if (!await showConfirm({ icon: "🗑️", title: "Hapus Material?", danger: true, message: "Hapus material " + item.name + "? Tidak bisa dibatalkan.", confirmText: "Hapus" })) return;
                          const delQuery = item.id && !String(item.id).startsWith("INV")
                            ? supabase.from("inventory").delete().eq("id", item.id)
                            : supabase.from("inventory").delete().eq("code", item.code);
                          const { error } = await delQuery;
                          if (!error) {
                            setInventoryData(prev => prev.filter(i => i.id ? i.id !== item.id : i.code !== item.code));
                            showNotif("🗑️ Material " + item.name + " dihapus");
                          } else showNotif("❌ Gagal hapus: " + error.message);
                        }} style={{ background: cs.red + "22", border: "1px solid " + cs.red + "44", color: cs.red, padding: "4px 9px", borderRadius: 6, cursor: "pointer", fontSize: 11 }}>🗑️</button>}
                      </div>
                    ) : (
                      <span style={{ fontSize: 10, color: cs.muted, fontStyle: "italic" }}>—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {totPgInv > 1 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "10px 0" }}>
          <button onClick={() => setInventoryPage(p => Math.max(1, p - 1))} disabled={curPgInv === 1}
            style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + cs.border, background: curPgInv === 1 ? cs.surface : cs.card, color: curPgInv === 1 ? cs.muted : cs.text, cursor: curPgInv === 1 ? "not-allowed" : "pointer", fontSize: 12 }}>← Prev</button>
          <span style={{ fontSize: 12, color: cs.text }}>Hal {curPgInv}/{totPgInv}</span>
          <button onClick={() => setInventoryPage(p => Math.min(totPgInv, p + 1))} disabled={curPgInv === totPgInv}
            style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + cs.border, background: curPgInv === totPgInv ? cs.surface : cs.card, color: curPgInv === totPgInv ? cs.muted : cs.text, cursor: curPgInv === totPgInv ? "not-allowed" : "pointer", fontSize: 12 }}>Next →</button>
          <span style={{ fontSize: 11, color: cs.muted }}>{filteredInvt.length} item</span>
        </div>
      )}
    </div>
  );
}

function InventoryTabs({ activeTab, setActiveTab }) {
  const tabs = [
    { id: "material", label: "📦 Inventori Material" },
    { id: "hpp",      label: "💵 Harga Beli" },
    { id: "toolbag",  label: "🎒 Tas Teknisi" },
    { id: "alat",     label: "🛠 Alat Kantor" }
  ];
  return (
    <div className="mobile-tabs" style={{ display: "flex", gap: 4, borderBottom: "1px solid " + cs.border, marginBottom: 4 }}>
      {tabs.map(t => {
        const isActive = activeTab === t.id;
        return (
          <button key={t.id} onClick={() => setActiveTab(t.id)}
            style={{
              padding: "10px 16px",
              background: isActive ? cs.card : "transparent",
              border: "none",
              borderBottom: isActive ? "2px solid " + cs.accent : "2px solid transparent",
              color: isActive ? cs.accent : cs.muted,
              cursor: "pointer",
              fontSize: 13,
              fontWeight: isActive ? 700 : 500,
              marginBottom: -1
            }}>
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export default memo(InventoryView);
