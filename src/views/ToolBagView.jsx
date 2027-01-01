import { fotoUrl } from "../lib/fotoUrl.js";
import { memo, useState, useEffect, useCallback, useRef, Fragment } from "react";
import { cs } from "../theme/cs.js";

const BAGS = Array.from({ length: 10 }, (_, i) => `Tas ${i + 1}`);

const STATUS_COLOR = {
  OK: cs.green, WARNING: cs.yellow, CRITICAL: cs.red, ERROR: cs.muted
};
const STATUS_ICON = { OK: "✅", WARNING: "⚠️", CRITICAL: "🚨", ERROR: "❌" };

// Helper: dapat awal minggu (Senin) untuk tanggal tertentu
function getMondayOf(dateStr) {
  const d = new Date(dateStr);
  const day = d.getDay(); // 0=Sun, 1=Mon, ...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function formatDateISO(d) { return d.toISOString().slice(0, 10); }

function ToolBagView({ supabase, currentUser, showNotif, showConfirm }) {
  const [weekStart, setWeekStart] = useState(getMondayOf(new Date()));
  const [checks, setChecks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedBag, setSelectedBag] = useState(null);
  const [bagChecklist, setBagChecklist] = useState([]); // checklist khusus tas yang dipilih
  const [bagToolCounts, setBagToolCounts] = useState({}); // { "Tas 1": 24, "Tas 2": 26, ... }
  const [allChecklists, setAllChecklists] = useState({}); // { "Tas 1": [{name,is_priority,qty_min}], ... } — untuk export semua tas
  const [exporting, setExporting] = useState(false);

  const isOwnerAdmin = currentUser?.role === "Owner" || currentUser?.role === "Admin";

  // Stable refs untuk props yang sering re-create di parent → cegah re-fire useEffect
  const showNotifRef = useRef(showNotif);
  showNotifRef.current = showNotif;

  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  // Stable string key untuk minggu — cegah Date object baru tiap render trigger re-fetch
  const weekKey = weekStart.toISOString().slice(0, 10);

  const loadChecks = useCallback(async () => {
    setLoading(true);
    const start = new Date(weekKey);
    const end = new Date(weekKey);
    end.setDate(end.getDate() + 7);
    const { data, error } = await supabase
      .from("tool_bag_checks")
      .select("*")
      .gte("checked_at", start.toISOString())
      .lt("checked_at", end.toISOString())
      .order("checked_at", { ascending: false })
      .limit(500);
    if (!error) setChecks(data || []);
    else if (showNotifRef.current) showNotifRef.current("Gagal load data: " + error.message);
    setLoading(false);
  }, [supabase, weekKey]);

  // Satu fetch untuk checklist tas yang dipilih + badge counts semua tas
  // Digabung agar tidak ada 2 request paralel saat selectedBag berubah
  const loadChecklistData = useCallback(async (bagId) => {
    if (!bagId) { setBagChecklist([]); return; }
    const [checklistRes, countsRes] = await Promise.all([
      supabase.from("tool_bag_checklist")
        .select("tool_name,is_priority,qty_min")
        .eq("bag_id", bagId)
        .order("is_priority", { ascending: false })
        .order("tool_name"),
      supabase.from("tool_bag_checklist").select("bag_id"),
    ]);
    if (!checklistRes.error) {
      setBagChecklist((checklistRes.data || []).map(t => ({ name: t.tool_name, is_priority: t.is_priority, qty_min: t.qty_min })));
    }
    if (!countsRes.error) {
      const counts = {};
      (countsRes.data || []).forEach(r => { counts[r.bag_id] = (counts[r.bag_id] || 0) + 1; });
      setBagToolCounts(counts);
    }
  }, [supabase]);

  // Checklist SEMUA tas (untuk export/audit 10 tas) — sekali di mount, checklist tak bergantung minggu.
  // Sekaligus mengisi bagToolCounts agar badge "X alat" tampil walau belum ada tas dipilih.
  const loadAllChecklists = useCallback(async () => {
    const { data, error } = await supabase.from("tool_bag_checklist")
      .select("bag_id,tool_name,is_priority,qty_min");
    if (error || !data) return;
    const map = {}; const counts = {};
    data.forEach(r => {
      (map[r.bag_id] ||= []).push({ name: r.tool_name, is_priority: r.is_priority, qty_min: r.qty_min });
      counts[r.bag_id] = (counts[r.bag_id] || 0) + 1;
    });
    // Urutkan tiap tas: prioritas dulu, lalu alfabet — konsisten dgn tampilan detail.
    Object.values(map).forEach(arr => arr.sort((a, b) =>
      (b.is_priority ? 1 : 0) - (a.is_priority ? 1 : 0) || a.name.localeCompare(b.name)));
    setAllChecklists(map);
    setBagToolCounts(counts);
  }, [supabase]);

  useEffect(() => { loadChecks(); }, [loadChecks]);
  useEffect(() => { loadChecklistData(selectedBag); }, [selectedBag, loadChecklistData]);
  useEffect(() => { loadAllChecklists(); }, [loadAllChecklists]);

  // Hitung status per tas untuk minggu ini
  const bagSummary = BAGS.map(bagId => {
    const bagChecks = checks.filter(c => c.bag_id === bagId);
    const totalChecks = bagChecks.length;
    const criticalCount = bagChecks.filter(c => c.status === "CRITICAL").length;
    const warningCount = bagChecks.filter(c => c.status === "WARNING").length;
    const okCount = bagChecks.filter(c => c.status === "OK").length;
    const errorCount = bagChecks.filter(c => c.status === "ERROR").length;
    const lastCheck = bagChecks[0]; // sudah sorted desc
    const hasIssue = criticalCount > 0 || warningCount > 0;
    const overallStatus = totalChecks === 0 ? "NODATA"
      : criticalCount > 0 ? "CRITICAL"
      : warningCount > 0 ? "WARNING"
      : "OK";
    return { bagId, totalChecks, criticalCount, warningCount, okCount, errorCount, lastCheck, hasIssue, overallStatus };
  });

  const weekLabel = `${weekStart.toLocaleDateString("id-ID", { day:"numeric", month:"short" })} – ${new Date(weekEnd.getTime()-1).toLocaleDateString("id-ID", { day:"numeric", month:"short", year:"numeric" })}`;

  // Pindah minggu
  const goWeek = (delta) => {
    const newStart = new Date(weekStart);
    newStart.setDate(newStart.getDate() + delta * 7);
    setWeekStart(newStart);
    setSelectedBag(null);
  };

  // Statistik global minggu ini
  const totalThisWeek = checks.length;
  const issuesThisWeek = checks.filter(c => c.status === "CRITICAL" || c.status === "WARNING").length;

  // ── Export/Audit semua tas ──────────────────────────────────────────────
  // Bangun status tiap alat per tas dari foto AI vision minggu ini (tools_found/tools_missing).
  const buildAudit = () => {
    const fmtDT = (d) => new Date(d).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const bags = BAGS.map(bagId => {
      const tools = allChecklists[bagId] || [];
      const bagChecks = checks.filter(c => c.bag_id === bagId);
      const toolRows = tools.map(tool => {
        let foundCount = 0, missingCount = 0, lastFound = null;
        bagChecks.forEach(c => {
          const nm = tool.name.toLowerCase();
          const f = (Array.isArray(c.tools_found) ? c.tools_found : []).some(t => (t.name || "").toLowerCase() === nm);
          const m = (Array.isArray(c.tools_missing) ? c.tools_missing : []).some(t => (t.name || "").toLowerCase() === nm);
          if (f) { foundCount++; if (!lastFound || new Date(c.checked_at) > new Date(lastFound)) lastFound = c.checked_at; }
          if (m) missingCount++;
        });
        const knownAbsent = (tool.qty_min ?? 1) === 0;
        const status = knownAbsent ? "Tidak ada di tas"
          : foundCount > 0 ? "Terdeteksi AI"
          : missingCount > 0 ? "Tidak terdeteksi"
          : bagChecks.length > 0 ? "Tak terbaca AI"
          : "Belum ada check";
        return { name: tool.name, is_priority: tool.is_priority, qty_min: tool.qty_min ?? 1, foundCount, missingCount, lastFound, status, knownAbsent };
      });
      return { bagId, checkCount: bagChecks.length, lastCheckAt: bagChecks[0]?.checked_at || null, tools: toolRows };
    });
    return { generatedAt: new Date(), weekLabel, bags, fmtDT };
  };

  const triggerDownload = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const downloadCsv = () => {
    const audit = buildAudit();
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["Tas", "Alat", "Wajib", "Qty Diharapkan", "Status AI Vision", "Kali Terdeteksi", "Kali Kurang", "Terakhir Terdeteksi", "Audit Manual (Ada/Tidak)", "Catatan"]];
    audit.bags.forEach(b => {
      if (b.tools.length === 0) { rows.push([b.bagId, "(belum ada checklist alat)", "", "", "", "", "", "", "", ""]); return; }
      b.tools.forEach(t => rows.push([
        b.bagId, t.name, t.is_priority ? "WAJIB" : "", t.knownAbsent ? "0 (tidak ada)" : t.qty_min,
        t.status, t.foundCount, t.missingCount, t.lastFound ? audit.fmtDT(t.lastFound) : "", "", "",
      ]));
    });
    const csv = "﻿" + rows.map(r => r.map(esc).join(",")).join("\r\n");
    triggerDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), `audit-tas-teknisi_${weekKey}.csv`);
    showNotif?.("✅ CSV audit 10 tas diunduh");
  };

  const printChecklist = () => {
    const audit = buildAudit();
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
    const statusText = (t) => t.knownAbsent ? '<span class="na">—</span>'
      : t.foundCount > 0 ? `<span class="ok">✓ AI (${t.foundCount}×)</span>`
      : t.missingCount > 0 ? '<span class="bad">✗ tidak terdeteksi</span>'
      : '<span class="none">belum ada check</span>';
    const bagSection = (b) => `
      <section class="bag">
        <h2>🎒 ${esc(b.bagId)}
          <span class="meta">${b.checkCount > 0 ? `${b.checkCount}× foto minggu ini · terakhir ${audit.fmtDT(b.lastCheckAt)}` : "belum ada foto check minggu ini"}</span>
        </h2>
        <table>
          <thead><tr>
            <th class="no">#</th><th>Alat</th><th class="c">Wajib</th><th class="c">Qty</th>
            <th>Status Foto AI</th><th class="c">Cek Fisik</th><th>Catatan</th>
          </tr></thead>
          <tbody>
            ${b.tools.length === 0 ? `<tr><td colspan="7" class="empty">Belum ada checklist alat untuk tas ini</td></tr>` :
              b.tools.map((t, i) => `<tr class="${t.knownAbsent ? "dim" : ""}">
                <td class="no">${i + 1}</td>
                <td>${t.is_priority ? "🔴 " : ""}${esc(t.name)}${t.knownAbsent ? ' <span class="tag">tidak ada</span>' : ""}</td>
                <td class="c">${t.is_priority ? "WAJIB" : ""}</td>
                <td class="c">${t.knownAbsent ? "0" : t.qty_min}</td>
                <td>${statusText(t)}</td>
                <td class="c">${t.knownAbsent ? "—" : "☐ Ada&nbsp;&nbsp;☐ Kurang"}</td>
                <td class="note"></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </section>`;
    const html = `<!doctype html><html lang="id"><head><meta charset="utf-8">
      <title>Audit Tas Teknisi — ${esc(audit.weekLabel)}</title>
      <style>
        * { box-sizing: border-box; }
        body { font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; color: #111; margin: 24px; font-size: 12px; }
        .head { border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 16px; }
        .head h1 { margin: 0 0 2px; font-size: 20px; }
        .head .sub { color: #555; font-size: 12px; }
        .legend { margin: 6px 0 0; font-size: 11px; color: #555; }
        section.bag { margin-bottom: 22px; page-break-inside: avoid; }
        section.bag h2 { font-size: 15px; margin: 0 0 6px; background: #f1f1f1; padding: 6px 10px; border-radius: 6px; }
        section.bag h2 .meta { font-weight: 400; font-size: 10px; color: #666; margin-left: 8px; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #bbb; padding: 5px 7px; text-align: left; vertical-align: top; }
        th { background: #eee; font-size: 10px; text-transform: uppercase; letter-spacing: .3px; }
        td.c, th.c { text-align: center; white-space: nowrap; }
        td.no, th.no { width: 26px; text-align: center; color: #888; }
        td.note { width: 22%; }
        .ok { color: #0a7f2e; font-weight: 700; }
        .bad { color: #c01818; font-weight: 700; }
        .none { color: #b8860b; }
        .na { color: #999; }
        tr.dim td { color: #999; background: #fafafa; }
        .tag { font-size: 9px; background: #eee; color: #777; padding: 1px 5px; border-radius: 4px; text-decoration: line-through; }
        td.empty { text-align: center; color: #999; font-style: italic; }
        .sign { margin-top: 10px; display: flex; gap: 40px; font-size: 11px; color: #333; }
        .sign div { flex: 1; border-top: 1px solid #999; padding-top: 4px; margin-top: 34px; }
        @media print { body { margin: 12mm; } .noprint { display: none; } }
      </style></head><body>
      <div class="head">
        <h1>🎒 Audit Tas Teknisi — AClean</h1>
        <div class="sub">Minggu ${esc(audit.weekLabel)} · Dicetak ${audit.fmtDT(audit.generatedAt)}</div>
        <div class="legend">Status Foto AI = hasil deteksi foto WA (Pagi/Pulang) minggu ini. <b>Cek Fisik</b> diisi manual saat audit tas langsung. 🔴 = alat WAJIB.</div>
      </div>
      ${audit.bags.map(bagSection).join("")}
      <div class="sign">
        <div>Diaudit oleh (nama &amp; ttd)</div>
        <div>Diketahui oleh (nama &amp; ttd)</div>
      </div>
      </body></html>`;
    const w = window.open("", "_blank");
    if (!w) { showNotif?.("⚠️ Popup diblokir browser — izinkan popup untuk mencetak/simpan PDF."); return; }
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => { try { w.print(); } catch { /* user bisa cetak manual */ } }, 400);
  };

  const handleExport = (fn) => {
    if (Object.keys(allChecklists).length === 0) { showNotif?.("⏳ Checklist alat belum termuat, coba lagi sebentar."); return; }
    setExporting(true);
    try { fn(); } finally { setTimeout(() => setExporting(false), 600); }
  };

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 22, color: cs.text }}>🎒 Tas Teknisi</div>
          <div style={{ fontSize: 12, color: cs.muted, marginTop: 4 }}>
            Kirim foto ke WA AClean: <b>"Pagi Tas 1"</b>, <b>"Pulang Tas 5"</b>, dst (Tas 1 – Tas 10)
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={() => handleExport(printChecklist)} disabled={exporting}
            title="Checklist cetak/PDF semua 10 tas — untuk audit fisik manual (ada kolom ✓ AI Vision + kotak cek fisik)"
            style={{ padding: "8px 14px", background: cs.card, color: cs.text, border: `1px solid ${cs.border}`, borderRadius: 8, fontWeight: 700, cursor: exporting ? "wait" : "pointer", fontSize: 12 }}>
            🖨️ Checklist Audit (PDF)
          </button>
          <button onClick={() => handleExport(downloadCsv)} disabled={exporting}
            title="Unduh CSV status semua 10 tas — mana alat yang terdeteksi foto AI minggu ini (buka di Excel)"
            style={{ padding: "8px 14px", background: cs.card, color: cs.text, border: `1px solid ${cs.border}`, borderRadius: 8, fontWeight: 700, cursor: exporting ? "wait" : "pointer", fontSize: 12 }}>
            ⬇️ CSV
          </button>
          <button onClick={loadChecks}
            style={{ padding: "8px 14px", background: cs.accent, color: "#000", border: "none", borderRadius: 8, fontWeight: 700, cursor: "pointer", fontSize: 12 }}>
            🔄 Refresh
          </button>
        </div>
      </div>

      {/* Week Navigator */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 12, padding: "10px 14px" }}>
        <button onClick={() => goWeek(-1)}
          style={{ padding: "6px 12px", background: cs.surface, border: `1px solid ${cs.border}`, borderRadius: 8, color: cs.text, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
          ← Minggu Lalu
        </button>
        <div style={{ flex: 1, textAlign: "center", fontSize: 14, fontWeight: 700, color: cs.text }}>
          📅 {weekLabel}
        </div>
        <button onClick={() => goWeek(1)} disabled={weekEnd > new Date()}
          style={{ padding: "6px 12px", background: weekEnd > new Date() ? cs.surface + "44" : cs.surface, border: `1px solid ${cs.border}`, borderRadius: 8, color: weekEnd > new Date() ? cs.muted : cs.text, cursor: weekEnd > new Date() ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 600 }}>
          Minggu Depan →
        </button>
        <button onClick={() => { setWeekStart(getMondayOf(new Date())); setSelectedBag(null); }}
          style={{ padding: "6px 12px", background: cs.accent + "22", border: `1px solid ${cs.accent}44`, borderRadius: 8, color: cs.accent, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
          Hari Ini
        </button>
      </div>

      {/* Statistik */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
        {[
          { label: "Total Check", value: totalThisWeek, color: cs.accent },
          { label: "✅ OK", value: checks.filter(c => c.status === "OK").length, color: cs.green },
          { label: "⚠️ Issues", value: issuesThisWeek, color: issuesThisWeek > 0 ? cs.red : cs.muted },
          { label: "Tas Bermasalah", value: bagSummary.filter(b => b.hasIssue).length, color: bagSummary.filter(b => b.hasIssue).length > 0 ? cs.red : cs.green }
        ].map((s, i) => (
          <div key={i} style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 12, padding: 14 }}>
            <div style={{ fontSize: 11, color: cs.muted, textTransform: "uppercase", fontWeight: 700, letterSpacing: 0.5 }}>{s.label}</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: s.color, marginTop: 4 }}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* Grid 10 Tas */}
      <div style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 14, padding: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: cs.text, marginBottom: 12 }}>
          Status Semua Tas — Minggu Ini
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 10 }}>
          {bagSummary.map(b => {
            const isSelected = selectedBag === b.bagId;
            const accentColor = b.overallStatus === "NODATA" ? cs.muted
              : b.overallStatus === "CRITICAL" ? cs.red
              : b.overallStatus === "WARNING" ? cs.yellow
              : cs.green;
            return (
              <button key={b.bagId} onClick={() => setSelectedBag(isSelected ? null : b.bagId)}
                style={{
                  background: isSelected ? accentColor + "22" : cs.surface,
                  border: `2px solid ${isSelected ? accentColor : (b.hasIssue ? cs.red + "66" : cs.border)}`,
                  borderRadius: 12,
                  padding: 14,
                  cursor: "pointer",
                  textAlign: "left",
                  position: "relative",
                  transition: "all 0.15s"
                }}>
                {b.hasIssue && (
                  <div style={{ position: "absolute", top: 8, right: 8, fontSize: 18 }}>
                    {b.criticalCount > 0 ? "🚨" : "⚠️"}
                  </div>
                )}
                <div style={{ fontWeight: 800, fontSize: 16, color: cs.text, marginBottom: 6, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <span>🎒 {b.bagId}</span>
                  <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, background: cs.accent + "22", color: cs.accent, fontWeight: 700 }}>
                    {bagToolCounts[b.bagId] || 0} alat
                  </span>
                </div>
                {b.totalChecks === 0 ? (
                  <div style={{ fontSize: 11, color: cs.muted, fontStyle: "italic" }}>Belum ada check</div>
                ) : (
                  <>
                    <div style={{ fontSize: 11, color: cs.muted, marginBottom: 4 }}>
                      {b.totalChecks}× check
                    </div>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", fontSize: 10 }}>
                      {b.okCount > 0 && (
                        <span style={{ padding: "2px 6px", borderRadius: 4, background: cs.green + "22", color: cs.green, fontWeight: 600 }}>
                          ✅ {b.okCount}
                        </span>
                      )}
                      {b.warningCount > 0 && (
                        <span style={{ padding: "2px 6px", borderRadius: 4, background: cs.yellow + "22", color: cs.yellow, fontWeight: 600 }}>
                          ⚠️ {b.warningCount}
                        </span>
                      )}
                      {b.criticalCount > 0 && (
                        <span style={{ padding: "2px 6px", borderRadius: 4, background: cs.red + "22", color: cs.red, fontWeight: 700 }}>
                          🚨 {b.criticalCount}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Detail Tas Terpilih */}
      {selectedBag && (
        <BagDetail
          bagId={selectedBag}
          checks={checks.filter(c => c.bag_id === selectedBag)}
          checklistTemplate={bagChecklist}
          onClose={() => setSelectedBag(null)}
          isOwnerAdmin={isOwnerAdmin}
          supabase={supabase}
          showNotif={showNotif}
          showConfirm={showConfirm}
          onChecklistChanged={() => { loadChecklistData(selectedBag); }}
        />
      )}

      {!selectedBag && (
        <div style={{ background: cs.surface, border: `1px dashed ${cs.border}`, borderRadius: 12, padding: 18, textAlign: "center", fontSize: 12, color: cs.muted }}>
          💡 Klik salah satu tas di atas untuk lihat detail checklist & history minggu ini
        </div>
      )}

      {loading && <div style={{ textAlign: "center", color: cs.muted, fontSize: 12 }}>Loading...</div>}
    </div>
  );
}

function BagDetail({ bagId, checks, checklistTemplate, onClose, isOwnerAdmin, supabase, showNotif, showConfirm, onChecklistChanged }) {
  const [showManage, setShowManage] = useState(false);

  // Hitung untuk setiap alat: berapa kali ada/missing dalam minggu ini
  const toolStats = checklistTemplate.map(tool => {
    let foundCount = 0;
    let missingCount = 0;
    checks.forEach(c => {
      const found = (Array.isArray(c.tools_found) ? c.tools_found : []).some(t =>
        (t.name || "").toLowerCase() === tool.name.toLowerCase()
      );
      const missing = (Array.isArray(c.tools_missing) ? c.tools_missing : []).some(t =>
        (t.name || "").toLowerCase() === tool.name.toLowerCase()
      );
      if (found) foundCount++;
      if (missing) missingCount++;
    });
    return { ...tool, foundCount, missingCount };
  });

  const problemTools = toolStats.filter(t => t.missingCount > 0);
  const hasIssues = problemTools.length > 0;

  return (
    <div style={{ background: cs.card, border: `2px solid ${hasIssues ? cs.red + "66" : cs.border}`, borderRadius: 14, overflow: "hidden" }}>
      {/* Header */}
      <div style={{ padding: "14px 16px", borderBottom: `1px solid ${cs.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", background: hasIssues ? cs.red + "11" : cs.surface, flexWrap: "wrap", gap: 8 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 800, color: cs.text }}>🎒 Detail {bagId}</div>
          <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>
            {checks.length} check minggu ini · {checklistTemplate.length} alat · {problemTools.length} bermasalah
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {isOwnerAdmin && (
            <button onClick={() => setShowManage(true)}
              style={{ padding: "6px 12px", background: cs.accent + "22", border: `1px solid ${cs.accent}44`, color: cs.accent, borderRadius: 8, fontWeight: 700, cursor: "pointer", fontSize: 11 }}>
              ✏️ Kelola Alat {bagId}
            </button>
          )}
          <button onClick={onClose}
            style={{ background: "none", border: `1px solid ${cs.border}`, color: cs.muted, padding: "6px 10px", borderRadius: 8, cursor: "pointer", fontSize: 11 }}>
            ✕ Tutup
          </button>
        </div>
      </div>

      {/* Modal Kelola Alat Per Tas */}
      {showManage && (
        <ManageChecklistModal
          bagId={bagId}
          supabase={supabase}
          checklistTemplate={checklistTemplate}
          onClose={() => setShowManage(false)}
          onChanged={() => { setShowManage(false); onChecklistChanged?.(); }}
          showNotif={showNotif}
          showConfirm={showConfirm}
        />
      )}

      {/* Warning banner jika ada issues */}
      {hasIssues && (
        <div style={{ padding: "10px 16px", background: cs.red + "22", borderBottom: `1px solid ${cs.red}44`, color: cs.red, fontSize: 12, fontWeight: 600 }}>
          🚨 Ada {problemTools.length} alat yang tidak lengkap dalam minggu ini — segera konfirmasi ke teknisi pemegang tas
        </div>
      )}

      {/* Checklist Alat */}
      <div style={{ padding: 16 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted, marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>
          Checklist {toolStats.length} Alat — Minggu Ini
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 8 }}>
          {toolStats.map(t => {
            const isKnownAbsent = (t.qty_min ?? 1) === 0;
            const hasProblem = !isKnownAbsent && t.missingCount > 0;
            const color = isKnownAbsent ? cs.muted : hasProblem ? cs.red : (t.foundCount > 0 ? cs.green : cs.muted);
            return (
              <div key={t.name} style={{
                background: hasProblem ? cs.red + "11" : cs.surface,
                border: `1px solid ${hasProblem ? cs.red + "44" : cs.border}`,
                borderRadius: 8,
                padding: "8px 12px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center"
              }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: cs.text, display: "flex", alignItems: "center", gap: 6 }}>
                    {t.is_priority && <span style={{ fontSize: 10 }}>🔴</span>}
                    {t.name}
                    {(t.qty_min ?? 1) === 0 && (
                      <span style={{ fontSize: 9, padding: "1px 5px", borderRadius: 4, background: cs.muted + "22", color: cs.muted, fontWeight: 600, textDecoration: "line-through" }}>
                        tidak ada
                      </span>
                    )}
                  </div>
                  {t.is_priority && (
                    <div style={{ fontSize: 9, color: cs.red, fontWeight: 700, marginTop: 1 }}>WAJIB</div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  {/* Expected qty badge — always shown */}
                  {(t.qty_min ?? 1) === 0 ? (
                    <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 99, background: cs.muted + "22", color: cs.muted, fontWeight: 700, textDecoration: "line-through" }}>
                      0 — tidak ada
                    </span>
                  ) : (
                    <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 99, background: cs.accent + "22", color: cs.accent, fontWeight: 700 }}>
                      {t.qty_min ?? 1}×
                    </span>
                  )}
                  {t.foundCount > 0 && (
                    <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 99, background: cs.green + "22", color: cs.green, fontWeight: 600 }}>
                      ✓ {t.foundCount}
                    </span>
                  )}
                  {t.missingCount > 0 && (
                    <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 99, background: cs.red + "33", color: cs.red, fontWeight: 700 }}>
                      ✗ {t.missingCount}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* History Check Minggu Ini */}
      <div style={{ borderTop: `1px solid ${cs.border}` }}>
        <div style={{ padding: "12px 16px", fontSize: 12, fontWeight: 700, color: cs.muted, textTransform: "uppercase", letterSpacing: 0.5 }}>
          History Check Minggu Ini ({checks.length})
        </div>
        {checks.length === 0 ? (
          <div style={{ padding: "24px 16px", textAlign: "center", color: cs.muted, fontSize: 12, fontStyle: "italic" }}>
            Belum ada foto check untuk {bagId} minggu ini
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: cs.surface }}>
                  {["Tanggal","Sesi","Status","Alat Kurang","Foto"].map(h => (
                    <th key={h} style={{ padding: "8px 12px", textAlign: "left", fontSize: 10, fontWeight: 700, color: cs.muted, textTransform: "uppercase", letterSpacing: 0.5 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {checks.map((c, i) => {
                  const missing = Array.isArray(c.tools_missing) ? c.tools_missing : [];
                  const priorityMissing = missing.filter(t => t.is_priority);
                  return (
                    <tr key={c.id} style={{ borderTop: `1px solid ${cs.border}`, background: i%2 === 0 ? "transparent" : cs.surface + "60" }}>
                      <td style={{ padding: "8px 12px", fontSize: 12, color: cs.muted }}>
                        {new Date(c.checked_at).toLocaleDateString("id-ID", { weekday:"short", day:"numeric", month:"short" })}
                        <div style={{ fontSize: 10 }}>{new Date(c.checked_at).toLocaleTimeString("id-ID", { hour:"2-digit", minute:"2-digit" })}</div>
                      </td>
                      <td style={{ padding: "8px 12px" }}>
                        <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4,
                          background: (c.session_type === "pagi" ? cs.accent : cs.yellow) + "22",
                          color: c.session_type === "pagi" ? cs.accent : cs.yellow, fontWeight: 600 }}>
                          {c.session_type === "pagi" ? "🌅 Pagi" : "🌇 Pulang"}
                        </span>
                      </td>
                      <td style={{ padding: "8px 12px" }}>
                        <span style={{ fontSize: 10, padding: "3px 8px", borderRadius: 6,
                          background: STATUS_COLOR[c.status] + "22", color: STATUS_COLOR[c.status],
                          border: `1px solid ${STATUS_COLOR[c.status]}44`, fontWeight: 700 }}>
                          {STATUS_ICON[c.status]} {c.status}
                        </span>
                      </td>
                      <td style={{ padding: "8px 12px", fontSize: 11 }}>
                        {missing.length === 0 ? (
                          <span style={{ color: cs.green }}>Lengkap</span>
                        ) : (
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                            {priorityMissing.map((t, idx) => (
                              <span key={idx} style={{ fontSize: 9, padding: "1px 5px", borderRadius: 3, background: cs.red + "33", color: cs.red, fontWeight: 700 }}>
                                🔴 {t.name}
                              </span>
                            ))}
                            {missing.filter(t => !t.is_priority).slice(0, 3).map((t, idx) => (
                              <span key={idx} style={{ fontSize: 9, padding: "1px 5px", borderRadius: 3, background: cs.yellow + "22", color: cs.yellow, fontWeight: 600 }}>
                                🟡 {t.name}
                              </span>
                            ))}
                            {missing.filter(t => !t.is_priority).length > 3 && (
                              <span style={{ fontSize: 9, color: cs.muted }}>+{missing.filter(t => !t.is_priority).length - 3}</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "8px 12px" }}>
                        {c.photo_url ? (
                          <a href={fotoUrl(c.photo_url)} target="_blank" rel="noreferrer"
                            style={{ fontSize: 10, color: cs.accent, textDecoration: "none" }}>📷 Lihat</a>
                        ) : <span style={{ color: cs.muted, fontSize: 10 }}>—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function ManageChecklistModal({ bagId, supabase, checklistTemplate, onClose, onChanged, showNotif, showConfirm }) {
  const [localTools, setLocalTools] = useState(() => checklistTemplate.slice());
  const [dirty, setDirty] = useState(false);
  const [editingTool, setEditingTool] = useState(null); // { name, is_priority, qty_min, originalName }
  const [newName, setNewName] = useState("");
  const [newPriority, setNewPriority] = useState(false);
  const [newQty, setNewQty] = useState(1);
  const [saving, setSaving] = useState(false);
  const [showCopyMenu, setShowCopyMenu] = useState(false);

  // Queue debounce per-tool — kumpulkan beberapa klik +/- jadi 1 UPDATE
  const qtyQueueRef = useRef({}); // { toolName: timerId }
  const pendingValuesRef = useRef({}); // { toolName: latestQty } — nilai final yang akan di-UPDATE
  // Notif debounce — cegah spam re-render App saat banyak update
  const notifTimerRef = useRef(null);
  const queueNotif = (msg) => {
    if (notifTimerRef.current) clearTimeout(notifTimerRef.current);
    notifTimerRef.current = setTimeout(() => showNotif?.(msg), 300);
  };

  // Flush HANYA tool yang punya pending qty (bukan semua tools)
  const flushPendingQty = async () => {
    const pendingNames = Object.keys(pendingValuesRef.current);
    if (pendingNames.length === 0) return;
    // Cancel semua timer pending
    Object.values(qtyQueueRef.current).forEach(t => clearTimeout(t));
    qtyQueueRef.current = {};
    const updates = pendingNames.map(name =>
      supabase.from("tool_bag_checklist")
        .update({ qty_min: pendingValuesRef.current[name] })
        .eq("bag_id", bagId)
        .eq("tool_name", name)
    );
    pendingValuesRef.current = {};
    await Promise.allSettled(updates);
  };

  const handleClose = async () => {
    if (notifTimerRef.current) clearTimeout(notifTimerRef.current);
    if (Object.keys(pendingValuesRef.current).length > 0) {
      await flushPendingQty();
    }
    if (dirty) onChanged?.();
    onClose();
  };

  useEffect(() => {
    // Cleanup pending timers saat unmount
    return () => {
      Object.values(qtyQueueRef.current).forEach(t => clearTimeout(t));
      if (notifTimerRef.current) clearTimeout(notifTimerRef.current);
    };
  }, []);

  // Tambah alat baru ke tas INI saja
  const handleAdd = async () => {
    if (!newName.trim()) { showNotif?.("Nama alat wajib diisi"); return; }
    const name = newName.trim();
    if (localTools.some(t => t.name.toLowerCase() === name.toLowerCase())) {
      showNotif?.("Alat sudah ada di " + bagId);
      return;
    }
    const qty = Math.max(1, parseInt(newQty) || 1);
    setSaving(true);
    const { error } = await supabase.from("tool_bag_checklist").insert({
      bag_id: bagId,
      tool_name: name,
      qty_min: qty,
      is_priority: newPriority
    });
    setSaving(false);
    if (error) { showNotif?.("Gagal tambah: " + error.message); return; }
    showNotif?.("✅ \"" + name + "\" (qty " + qty + ") ditambahkan ke " + bagId);
    setLocalTools(prev => [...prev, { name, is_priority: newPriority, qty_min: qty }]);
    setNewName("");
    setNewPriority(false);
    setNewQty(1);
    setDirty(true);
  };

  // Edit alat di tas INI saja
  const handleSaveEdit = async () => {
    if (!editingTool || saving) return;
    const newToolName = editingTool.name.trim();
    if (!newToolName) { showNotif?.("Nama alat tidak boleh kosong"); return; }
    const qty = Math.max(0, parseInt(editingTool.qty_min) || 0);
    setSaving(true);
    const { error } = await supabase.from("tool_bag_checklist")
      .update({ tool_name: newToolName, is_priority: editingTool.is_priority, qty_min: qty })
      .eq("bag_id", bagId)
      .eq("tool_name", editingTool.originalName);
    setSaving(false);
    if (error) { showNotif?.("Gagal update: " + error.message); return; }
    showNotif?.("✏️ Alat di " + bagId + " diperbarui");
    setLocalTools(prev => prev.map(t => t.name === editingTool.originalName ? { ...t, name: newToolName, is_priority: editingTool.is_priority, qty_min: qty } : t));
    setEditingTool(null);
    setDirty(true);
  };

  // Quick adjust qty (+/-) — optimistic UI + debounced DB call per tool
  // User klik 5× cepat → UI update 5×, DB call hanya 1× dengan nilai final
  const handleQtyChange = (tool, delta) => {
    const currentVal = pendingValuesRef.current[tool.name] ?? tool.qty_min ?? 1;
    const newQty = Math.max(0, currentVal + delta);
    if (newQty === currentVal) return;
    // 1. Update UI lokal langsung (responsif)
    setLocalTools(prev => prev.map(t => t.name === tool.name ? { ...t, qty_min: newQty } : t));
    setDirty(true);
    // 2. Simpan nilai terbaru di ref + reset timer
    pendingValuesRef.current[tool.name] = newQty;
    if (qtyQueueRef.current[tool.name]) clearTimeout(qtyQueueRef.current[tool.name]);
    qtyQueueRef.current[tool.name] = setTimeout(async () => {
      const finalQty = pendingValuesRef.current[tool.name];
      delete qtyQueueRef.current[tool.name];
      delete pendingValuesRef.current[tool.name];
      const { error } = await supabase.from("tool_bag_checklist")
        .update({ qty_min: finalQty })
        .eq("bag_id", bagId)
        .eq("tool_name", tool.name);
      if (error) showNotif?.("Gagal update qty: " + error.message);
      else queueNotif("📦 " + tool.name + " — qty: " + (finalQty === 0 ? "0 (tidak ada)" : finalQty));
    }, 600); // 600ms debounce — single DB call walau user klik 10× cepat
  };

  // Hapus alat dari tas INI saja
  const handleDelete = async (tool) => {
    const ok = showConfirm
      ? await showConfirm({ icon: "🗑️", title: "Hapus dari " + bagId + "?", danger: true,
          message: `Hapus "${tool.name}" dari ${bagId}? Tas lain tidak terpengaruh.`,
          confirmText: "Hapus" })
      : window.confirm(`Hapus "${tool.name}" dari ${bagId}?`);
    if (!ok) return;
    const { error } = await supabase.from("tool_bag_checklist")
      .delete()
      .eq("bag_id", bagId)
      .eq("tool_name", tool.name);
    if (error) { showNotif?.("Gagal hapus: " + error.message); return; }
    showNotif?.("🗑️ \"" + tool.name + "\" dihapus dari " + bagId);
    setLocalTools(prev => prev.filter(t => t.name !== tool.name));
    setDirty(true);
  };

  // Salin checklist dari tas lain
  const handleCopyFrom = async (sourceBagId) => {
    if (sourceBagId === bagId) return;
    const ok = showConfirm
      ? await showConfirm({ icon: "📋", title: "Salin dari " + sourceBagId + "?",
          message: `Salin SEMUA alat dari ${sourceBagId} ke ${bagId}. Alat yang sudah ada di ${bagId} tidak akan duplikat.`,
          confirmText: "Salin" })
      : window.confirm(`Salin alat dari ${sourceBagId} ke ${bagId}?`);
    if (!ok) return;
    // Fetch alat di source bag
    const { data: srcTools, error: srcErr } = await supabase
      .from("tool_bag_checklist")
      .select("tool_name,is_priority,qty_min")
      .eq("bag_id", sourceBagId);
    if (srcErr || !srcTools?.length) { showNotif?.("Gagal salin: tas sumber kosong"); return; }
    const existing = new Set(localTools.map(t => t.name.toLowerCase()));
    const newRows = srcTools
      .filter(t => !existing.has(t.tool_name.toLowerCase()))
      .map(t => ({ bag_id: bagId, tool_name: t.tool_name, is_priority: t.is_priority, qty_min: t.qty_min }));
    if (newRows.length === 0) { showNotif?.("Tidak ada alat baru untuk disalin"); setShowCopyMenu(false); return; }
    const { error } = await supabase.from("tool_bag_checklist").insert(newRows);
    if (error) { showNotif?.("Gagal salin: " + error.message); return; }
    showNotif?.("📋 " + newRows.length + " alat disalin dari " + sourceBagId + " ke " + bagId);
    setLocalTools(prev => [...prev, ...newRows.map(r => ({ name: r.tool_name, is_priority: r.is_priority, qty_min: r.qty_min }))]);
    setShowCopyMenu(false);
    setDirty(true);
  };

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center", padding: 16
    }} onClick={handleClose}>
      <div onClick={e => e.stopPropagation()}
        style={{
          background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 14,
          width: "100%", maxWidth: 720, maxHeight: "90vh", overflow: "auto"
        }}>
        {/* Header */}
        <div style={{ padding: "14px 16px", borderBottom: `1px solid ${cs.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", position: "sticky", top: 0, background: cs.card, zIndex: 1, flexWrap: "wrap", gap: 8 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800, color: cs.text }}>✏️ Kelola Alat — {bagId}</div>
            <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>
              Perubahan hanya berlaku untuk <b>{bagId}</b> (tas lain tidak terpengaruh)
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, position: "relative" }}>
            <button onClick={() => setShowCopyMenu(!showCopyMenu)}
              style={{ padding: "6px 12px", background: cs.surface, border: `1px solid ${cs.border}`, color: cs.text, borderRadius: 8, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>
              📋 Salin dari Tas Lain
            </button>
            {showCopyMenu && (
              <div style={{ position: "absolute", top: "100%", right: 0, marginTop: 4, background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 8, padding: 6, boxShadow: "0 4px 12px rgba(0,0,0,0.4)", zIndex: 2, minWidth: 140 }}>
                {BAGS.filter(b => b !== bagId).map(b => (
                  <button key={b} onClick={() => handleCopyFrom(b)}
                    style={{ display: "block", width: "100%", padding: "6px 10px", background: "none", border: "none", color: cs.text, textAlign: "left", cursor: "pointer", fontSize: 12, borderRadius: 4 }}
                    onMouseEnter={e => e.target.style.background = cs.surface}
                    onMouseLeave={e => e.target.style.background = "transparent"}>
                    📋 {b}
                  </button>
                ))}
              </div>
            )}
            <button onClick={handleClose}
              style={{ background: "none", border: `1px solid ${cs.border}`, color: cs.muted, padding: "6px 10px", borderRadius: 8, cursor: "pointer", fontSize: 11 }}>
              ✕ Tutup
            </button>
          </div>
        </div>

        {/* Form Tambah */}
        <div style={{ padding: 16, borderBottom: `1px solid ${cs.border}`, background: cs.surface + "44" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted, marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 }}>
            ➕ Tambah Alat Baru
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="text"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="Nama alat (contoh: Bor Listrik)"
              style={{ flex: 1, minWidth: 200, background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 8, padding: "8px 12px", color: cs.text, fontSize: 13, outline: "none" }}
              onKeyDown={e => { if (e.key === "Enter") handleAdd(); }}
            />
            <div style={{ display: "flex", alignItems: "center", gap: 4, background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 8, padding: "2px 4px" }}>
              <span style={{ fontSize: 11, color: cs.muted, marginLeft: 4 }}>Qty:</span>
              <button onClick={() => setNewQty(Math.max(1, newQty - 1))}
                style={{ width: 24, height: 24, background: cs.surface, color: cs.text, border: "none", borderRadius: 4, cursor: "pointer", fontSize: 14, fontWeight: 700 }}>−</button>
              <span style={{ fontSize: 13, fontWeight: 700, color: cs.text, minWidth: 20, textAlign: "center" }}>{newQty}</span>
              <button onClick={() => setNewQty(newQty + 1)}
                style={{ width: 24, height: 24, background: cs.surface, color: cs.text, border: "none", borderRadius: 4, cursor: "pointer", fontSize: 14, fontWeight: 700 }}>+</button>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: cs.text, cursor: "pointer" }}>
              <input type="checkbox" checked={newPriority} onChange={e => setNewPriority(e.target.checked)} />
              🔴 WAJIB
            </label>
            <button onClick={handleAdd} disabled={saving || !newName.trim()}
              style={{ padding: "8px 16px", background: newName.trim() ? cs.green : cs.muted + "44", color: newName.trim() ? "#fff" : cs.muted, border: "none", borderRadius: 8, fontWeight: 700, cursor: newName.trim() && !saving ? "pointer" : "not-allowed", fontSize: 12 }}>
              {saving ? "..." : "+ Tambah"}
            </button>
          </div>
        </div>

        {/* List Alat Existing */}
        <div style={{ padding: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted, marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>
            Daftar Alat ({localTools.length})
          </div>
          {localTools.length === 0 ? (
            <div style={{ padding: 24, textAlign: "center", color: cs.muted, fontSize: 12, fontStyle: "italic" }}>
              Belum ada alat. Tambahkan via form di atas.
            </div>
          ) : (
            <div style={{ display: "grid", gap: 6 }}>
              {localTools.map(tool => {
                const isEditing = editingTool?.originalName === tool.name;
                return (
                  <div key={tool.name} style={{
                    background: cs.surface,
                    border: `1px solid ${isEditing ? cs.accent : cs.border}`,
                    borderRadius: 8,
                    padding: "8px 12px",
                    display: "flex",
                    gap: 8,
                    alignItems: "center"
                  }}>
                    {isEditing ? (
                      <>
                        <input
                          type="text"
                          value={editingTool.name}
                          onChange={e => setEditingTool({ ...editingTool, name: e.target.value })}
                          style={{ flex: 1, background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 6, padding: "5px 10px", color: cs.text, fontSize: 13, outline: "none" }}
                          autoFocus
                          autoComplete="off"
                          spellCheck={false}
                          data-1p-ignore
                          data-lpignore="true"
                        />
                        <div style={{ display: "flex", alignItems: "center", gap: 2, background: cs.card, border: `1px solid ${(editingTool.qty_min ?? 1) === 0 ? cs.red : cs.border}`, borderRadius: 6, padding: 2 }}>
                          <button onClick={() => setEditingTool({ ...editingTool, qty_min: Math.max(0, (editingTool.qty_min ?? 1) - 1) })} disabled={(editingTool.qty_min ?? 1) <= 0}
                            style={{ width: 22, height: 22, background: (editingTool.qty_min ?? 1) <= 0 ? cs.surface + "44" : cs.surface, color: (editingTool.qty_min ?? 1) <= 0 ? cs.muted : cs.text, border: "none", borderRadius: 4, cursor: (editingTool.qty_min ?? 1) <= 0 ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 700 }}>−</button>
                          <span style={{ fontSize: 12, fontWeight: 700, color: (editingTool.qty_min ?? 1) === 0 ? cs.red : cs.text, minWidth: 18, textAlign: "center" }}>{editingTool.qty_min ?? 1}</span>
                          <button onClick={() => setEditingTool({ ...editingTool, qty_min: (editingTool.qty_min ?? 1) + 1 })}
                            style={{ width: 22, height: 22, background: cs.surface, color: cs.text, border: "none", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>+</button>
                        </div>
                        {(editingTool.qty_min ?? 1) === 0 && (
                          <span style={{ fontSize: 9, color: cs.red, fontWeight: 600 }}>tidak ada</span>
                        )}
                        <label style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 11, color: cs.text, cursor: "pointer" }}>
                          <input type="checkbox" checked={editingTool.is_priority}
                            onChange={e => setEditingTool({ ...editingTool, is_priority: e.target.checked })} />
                          🔴
                        </label>
                        <button onClick={handleSaveEdit} disabled={saving}
                          style={{ padding: "5px 10px", background: cs.green, color: "#fff", border: "none", borderRadius: 6, cursor: "pointer", fontSize: 11, fontWeight: 700 }}>
                          {saving ? "..." : "Simpan"}
                        </button>
                        <button onClick={() => setEditingTool(null)}
                          style={{ padding: "5px 10px", background: cs.surface, color: cs.muted, border: `1px solid ${cs.border}`, borderRadius: 6, cursor: "pointer", fontSize: 11 }}>
                          Batal
                        </button>
                      </>
                    ) : (
                      <>
                        <div style={{ flex: 1, fontSize: 13, fontWeight: 600, color: cs.text, display: "flex", alignItems: "center", gap: 6 }}>
                          {tool.is_priority && <span style={{ fontSize: 10 }}>🔴</span>}
                          {tool.name}
                          {tool.is_priority && (
                            <span style={{ fontSize: 9, padding: "1px 6px", borderRadius: 4, background: cs.red + "22", color: cs.red, fontWeight: 700 }}>
                              WAJIB
                            </span>
                          )}
                        </div>
                        {/* Quick qty adjust — 0 = "tidak ada" */}
                        <div style={{ display: "flex", alignItems: "center", gap: 2, background: cs.card, border: `1px solid ${(tool.qty_min || 1) === 0 ? cs.red : cs.border}`, borderRadius: 6, padding: 2 }}>
                          <button onClick={() => handleQtyChange(tool, -1)} disabled={(tool.qty_min ?? 1) <= 0}
                            style={{ width: 22, height: 22, background: (tool.qty_min ?? 1) <= 0 ? cs.surface + "44" : cs.surface, color: (tool.qty_min ?? 1) <= 0 ? cs.muted : cs.text, border: "none", borderRadius: 4, cursor: (tool.qty_min ?? 1) <= 0 ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 700 }}>−</button>
                          <span style={{ fontSize: 12, fontWeight: 700, color: (tool.qty_min ?? 1) === 0 ? cs.red : cs.text, minWidth: 24, textAlign: "center" }}>
                            {(tool.qty_min ?? 1) === 0 ? <span title="Tidak ada di tas ini">0</span> : tool.qty_min || 1}<span style={{ fontSize: 9, color: cs.muted }}>×</span>
                          </span>
                          <button onClick={() => handleQtyChange(tool, +1)}
                            style={{ width: 22, height: 22, background: cs.surface, color: cs.text, border: "none", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>+</button>
                        </div>
                        {(tool.qty_min ?? 1) === 0 && (
                          <span style={{ fontSize: 9, color: cs.red, fontWeight: 700 }}>tidak ada</span>
                        )}
                        <button onClick={() => setEditingTool({ name: tool.name, originalName: tool.name, is_priority: tool.is_priority, qty_min: tool.qty_min || 1 })}
                          style={{ padding: "5px 10px", background: cs.accent + "22", color: cs.accent, border: `1px solid ${cs.accent}44`, borderRadius: 6, cursor: "pointer", fontSize: 11 }}>
                          ✏️ Edit
                        </button>
                        <button onClick={() => handleDelete(tool)}
                          style={{ padding: "5px 10px", background: cs.red + "22", color: cs.red, border: `1px solid ${cs.red}44`, borderRadius: 6, cursor: "pointer", fontSize: 11 }}>
                          🗑️
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(ToolBagView);
