import { useState, useEffect, useCallback } from "react";
import { cs } from "../theme/cs.js";
import { fetchWeeklyPayrollByUser, fetchMyBonuses } from "../data/reads.js";
import { kasbonOwed, kasbonSisa, computeGross } from "../lib/payroll.js";
import { fmtTenure } from "../lib/employment.js";
import { downloadCsv } from "../lib/exportUtils.js";

const STATUS_COLORS  = { PENDING: "#f59e0b", ELIGIBLE: "#3b82f6", PAID: "#22c55e", VOID: "#6b7280" };
const STATUS_LABELS  = { PENDING: "Dalam Warranty", ELIGIBLE: "Siap Cair", PAID: "Sudah Dibayar", VOID: "Void" };
const STATUS_ICONS   = { PENDING: "⏳", ELIGIBLE: "✅", PAID: "💰", VOID: "🚫" };

function fmtRp(n) {
  if (!n && n !== 0) return "-";
  return "Rp " + Math.abs(Number(n)).toLocaleString("id-ID");
}
function fmtDate(d) {
  if (!d) return "-";
  return new Date(d + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}
function maskAcct(no) {
  if (!no) return "-";
  const s = String(no);
  if (s.length <= 4) return "••••";
  return "•".repeat(Math.max(2, s.length - 4)) + s.slice(-4);
}
// Komisi PENDING → ELIGIBLE otomatis setelah 30 hari (derive di UI — samakan dgn view Admin,
// tak tergantung flip DB via cron). Lihat effBonusStatus di TeknisiAdminView.jsx.
function daysSinceDate(dateStr) {
  if (!dateStr) return 0;
  return Math.floor((Date.now() - new Date(dateStr + "T00:00:00").getTime()) / 86400000);
}
function effStatus(b) {
  if (b.status === "PENDING" && daysSinceDate(b.order_date) >= 30) return "ELIGIBLE";
  return b.status;
}

export default function KomisiView({ currentUser, supabase, bonusCategories = [], BONUS_LABELS = {} }) {
  const [tab, setTab]           = useState("komisi"); // "komisi" | "payroll"
  const [payrolls, setPayrolls] = useState([]);
  const [bonuses, setBonuses]   = useState([]);
  const [profile, setProfile]   = useState(null);
  const [showAcct, setShowAcct] = useState(false);
  const [copied, setCopied]     = useState(false);
  const [loading, setLoading]   = useState(false);
  const [bonusFilter, setBonusFilter] = useState("ALL");
  const [expandedPayroll, setExpandedPayroll] = useState(null);

  const userId   = currentUser?.id;
  const userName = currentUser?.name;

  const loadData = useCallback(async () => {
    if (!userId || !userName) return;
    setLoading(true);
    const [payRes, bonRes, profRes] = await Promise.all([
      fetchWeeklyPayrollByUser(supabase, userId, 8),
      fetchMyBonuses(supabase, userName, 60),
      supabase.from("user_profiles")
        .select("bank_name, bank_account_no, bank_holder, work_start_date")
        .eq("id", userId).single(),
    ]);
    setPayrolls(payRes.data || []);
    setBonuses(bonRes.data || []);
    setProfile(profRes.data || null);
    setLoading(false);
  }, [supabase, userId, userName]);

  const copyAcct = async () => {
    if (!profile?.bank_account_no) return;
    try {
      await navigator.clipboard.writeText(profile.bank_account_no);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  useEffect(() => { loadData(); }, [loadData]);

  const filteredBonuses = bonusFilter === "ALL"
    ? bonuses
    : bonuses.filter(b => effStatus(b) === bonusFilter);

  // Summary counts (pakai status turunan — komisi >30 hari otomatis dianggap Siap Cair)
  const totalEligible = bonuses.filter(b => effStatus(b) === "ELIGIBLE").reduce((s, b) => s + Number(b.amount_per_person || 0), 0);
  const totalPaid     = bonuses.filter(b => effStatus(b) === "PAID").reduce((s, b) => s + Number(b.amount_per_person || 0), 0);
  const totalPending  = bonuses.filter(b => effStatus(b) === "PENDING").reduce((s, b) => s + Number(b.amount_per_person || 0), 0);

  const latestPayroll = payrolls[0];

  // ── Export CSV pribadi (komisi / riwayat gaji sendiri) ──
  const exportMineCsv = () => {
    if (tab === "komisi") {
      if (filteredBonuses.length === 0) { return; }
      const headers = ["Tanggal", "Order", "Jenis Komisi", "Tim", "Bagian Saya (Rp)", "Total (Rp)", "Status", "Catatan"];
      const rows = filteredBonuses.map(b => [
        b.order_date || "", b.order_id || "", (b.bonus_type === "daily_team" ? "Bonus Omzet Harian Tim" : BONUS_LABELS[b.bonus_type] || b.bonus_type || ""),
        (b.team_members || []).join(", "), Number(b.amount_per_person || 0), Number(b.total_amount || 0),
        STATUS_LABELS[effStatus(b)] || effStatus(b), b.note || b.void_reason || "",
      ]);
      downloadCsv(headers, rows, `komisi-saya_${(userName || "teknisi").replace(/\s+/g, "-")}.csv`);
    } else {
      if (payrolls.length === 0) { return; }
      const headers = ["Periode Mulai", "Periode Selesai", "Hari Masuk", "Rate/Hari", "Gaji Pokok", "Kasbon Dipotong", "Bonus Manual", "Total Gaji Bersih", "Status"];
      const rows = payrolls.map(p => [
        p.period_start || "", p.period_end || "", Number(p.days_worked || 0), Number(p.daily_rate || 0),
        Number(p.days_worked || 0) * Number(p.daily_rate || 0), Number(p.kasbon_deduct || 0),
        Number(p.manual_bonus || 0), Number(p.gross_salary ?? computeGross(p)), p.is_paid ? "DIBAYAR" : "BELUM",
      ]);
      downloadCsv(headers, rows, `gaji-saya_${(userName || "teknisi").replace(/\s+/g, "-")}.csv`);
    }
  };

  // ── Kasbon: sisa terutang (carryover model) dari periode terakhir ──
  const kOwed   = latestPayroll ? kasbonOwed(latestPayroll) : 0;           // total terutang periode ini (baru + sisa lalu)
  const kDeduct = latestPayroll ? Number(latestPayroll.kasbon_deduct || 0) : 0; // yang benar-benar dipotong
  const kSisa   = latestPayroll ? kasbonSisa(latestPayroll) : 0;           // dibawa ke periode depan
  const hasKasbon = kOwed > 0 || kDeduct > 0 || kSisa > 0;

  return (
    <div style={{ maxWidth: 600, margin: "0 auto", padding: "0 4px" }}>
      {/* Header */}
      <div style={{ background: "linear-gradient(135deg, #1e3a5f 0%, #0f172a 100%)", borderRadius: 14, padding: "20px 20px 16px", marginBottom: 16 }}>
        <div style={{ fontSize: 22, fontWeight: 800, color: "#e2e8f0", marginBottom: 4 }}>💰 Komisi & Gaji</div>
        <div style={{ fontSize: 13, color: "#94a3b8" }}>{userName} · {currentUser?.role}</div>
      </div>

      {/* ── Rekening & Data Pribadi (di balik PIN Komisi) ── */}
      {profile && (
        <div style={{ background: cs.card, borderRadius: 12, padding: 16, marginBottom: 16, border: "1px solid " + cs.border }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: cs.text }}>🏦 Rekening &amp; Data Pribadi</div>
            <span style={{ fontSize: 10, fontWeight: 700, color: "#22c55e", background: "#22c55e22", padding: "2px 8px", borderRadius: 6 }}>🔒 Terlindungi PIN</span>
          </div>

          {profile.bank_account_no ? (
            <>
              {/* Nomor rekening + reveal + copy */}
              <div style={{ background: cs.surface, borderRadius: 10, padding: "12px 14px", marginBottom: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                  <span style={{ fontSize: 11, color: cs.muted }}>{profile.bank_name === "DANA" ? "Nomor DANA" : "Nomor Rekening"}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: profile.bank_name === "DANA" ? "#118eea" : "#2563eb", background: (profile.bank_name === "DANA" ? "#118eea" : "#2563eb") + "22", padding: "2px 8px", borderRadius: 5 }}>
                    {profile.bank_name || "-"}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 20, fontWeight: 800, color: cs.text, letterSpacing: "0.04em", fontVariantNumeric: "tabular-nums" }}>
                    {showAcct ? profile.bank_account_no : maskAcct(profile.bank_account_no)}
                  </span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => setShowAcct(s => !s)} style={btnSm(cs)}>{showAcct ? "🙈 Sembunyikan" : "👁️ Lihat"}</button>
                    <button onClick={copyAcct} disabled={!showAcct} style={{ ...btnSm(cs), opacity: showAcct ? 1 : 0.4, cursor: showAcct ? "pointer" : "not-allowed" }}>
                      {copied ? "✅ Tersalin" : "📋 Salin"}
                    </button>
                  </div>
                </div>
              </div>

              {profile.bank_holder && (
                <Row label="Atas Nama" value={profile.bank_holder} />
              )}
            </>
          ) : (
            <div style={{ fontSize: 12, color: cs.muted, background: cs.surface, borderRadius: 8, padding: "10px 12px", marginBottom: 10 }}>
              ℹ️ Rekening belum terdaftar. Hubungi Admin/Owner untuk melengkapi data rekening payroll Anda.
            </div>
          )}

          {profile.work_start_date && (
            <>
              <Row label="Bergabung Sejak" value={fmtDate(profile.work_start_date)} />
              <Row label="Masa Kerja" value={fmtTenure(profile.work_start_date)} />
            </>
          )}

          <div style={{ fontSize: 10, color: cs.muted, marginTop: 10, lineHeight: 1.4 }}>
            Data ini bersifat rahasia &amp; hanya tampil setelah PIN diverifikasi. Jangan bagikan layar ke orang lain.
          </div>
        </div>
      )}

      {/* Summary cards */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 16 }}>
        <div style={{ background: cs.card, borderRadius: 10, padding: "12px 14px", border: "1px solid " + STATUS_COLORS.ELIGIBLE }}>
          <div style={{ fontSize: 11, color: cs.muted }}>Siap Cair</div>
          <div style={{ fontWeight: 800, fontSize: 16, color: STATUS_COLORS.ELIGIBLE }}>{fmtRp(totalEligible)}</div>
        </div>
        <div style={{ background: cs.card, borderRadius: 10, padding: "12px 14px", border: "1px solid " + STATUS_COLORS.PENDING }}>
          <div style={{ fontSize: 11, color: cs.muted }}>Dalam Warranty</div>
          <div style={{ fontWeight: 800, fontSize: 16, color: STATUS_COLORS.PENDING }}>{fmtRp(totalPending)}</div>
        </div>
        <div style={{ background: cs.card, borderRadius: 10, padding: "12px 14px", border: "1px solid " + STATUS_COLORS.PAID }}>
          <div style={{ fontSize: 11, color: cs.muted }}>Total Dibayar</div>
          <div style={{ fontWeight: 800, fontSize: 16, color: STATUS_COLORS.PAID }}>{fmtRp(totalPaid)}</div>
        </div>
      </div>

      {/* Gaji minggu terakhir */}
      {latestPayroll && (
        <div style={{ background: cs.card, borderRadius: 12, padding: 14, marginBottom: 16, border: "1px solid " + (latestPayroll.is_paid ? STATUS_COLORS.PAID : cs.border) }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: cs.text }}>📋 Gaji Terakhir</div>
            <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 5, background: latestPayroll.is_paid ? STATUS_COLORS.PAID : "#f59e0b", color: "#fff" }}>
              {latestPayroll.is_paid ? "✅ DIBAYAR" : "⏳ BELUM DIBAYAR"}
            </span>
          </div>
          <div style={{ fontSize: 12, color: cs.muted, marginBottom: 10 }}>
            {fmtDate(latestPayroll.period_start)} — {fmtDate(latestPayroll.period_end)}
          </div>
          <div style={{ display: "grid", gap: 4 }}>
            <Row label="Hari Masuk" value={`${latestPayroll.days_worked} hari × ${fmtRp(latestPayroll.daily_rate)} = ${fmtRp(latestPayroll.days_worked * latestPayroll.daily_rate)}`} />
            {latestPayroll.full_week_bonus && <Row label="Bonus Full Week" value={"+" + fmtRp(latestPayroll.role === "Helper" ? 75000 : 100000)} color={STATUS_COLORS.PAID} />}
            {latestPayroll.late_days > 0 && <Row label={`Potongan Telat (${latestPayroll.late_days}×)`} value={"-" + fmtRp(latestPayroll.late_days * 10000)} color="#ef4444" />}
            {Number(latestPayroll.kasbon_deduct) > 0 && <Row label="Potongan Kasbon" value={"-" + fmtRp(latestPayroll.kasbon_deduct)} color="#ef4444" />}
            {latestPayroll.manual_bonus > 0 && <Row label={"Bonus Manual" + (latestPayroll.manual_bonus_note ? " (" + latestPayroll.manual_bonus_note + ")" : "")} value={"+" + fmtRp(latestPayroll.manual_bonus)} color={STATUS_COLORS.PAID} />}
          </div>
          <div style={{ borderTop: "1px solid " + cs.border, marginTop: 10, paddingTop: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontWeight: 700, fontSize: 13, color: cs.muted }}>TOTAL</span>
            <span style={{ fontWeight: 800, fontSize: 20, color: cs.accent }}>{fmtRp(latestPayroll.gross_salary)}</span>
          </div>
        </div>
      )}

      {/* ── Sisa Kasbon (kejelasan: terutang berapa, dipotong kapan, lunas/belum) ── */}
      {latestPayroll && hasKasbon && (
        <div style={{ background: cs.card, borderRadius: 12, padding: 14, marginBottom: 16, border: "1px solid " + (kSisa > 0 ? "#f59e0b" : STATUS_COLORS.PAID) }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: cs.text }}>💳 Kasbon</div>
            <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 5, background: kSisa > 0 ? "#f59e0b" : STATUS_COLORS.PAID, color: "#fff" }}>
              {kSisa > 0 ? "⚠️ MASIH ADA SISA" : "✅ LUNAS"}
            </span>
          </div>

          {/* Sisa besar */}
          <div style={{ background: cs.surface, borderRadius: 10, padding: "12px 14px", marginBottom: 10, textAlign: "center" }}>
            <div style={{ fontSize: 11, color: cs.muted, marginBottom: 2 }}>Sisa Kasbon Saat Ini</div>
            <div style={{ fontWeight: 800, fontSize: 24, color: kSisa > 0 ? "#f59e0b" : STATUS_COLORS.PAID }}>{fmtRp(kSisa)}</div>
          </div>

          {/* Rincian periode terakhir */}
          <div style={{ display: "grid", gap: 4 }}>
            {Number(latestPayroll.kasbon_carryover) > 0 && <Row label="Sisa periode lalu" value={fmtRp(latestPayroll.kasbon_carryover)} />}
            {Number(latestPayroll.kasbon_total) > 0 && <Row label="Kasbon baru periode ini" value={fmtRp(latestPayroll.kasbon_total)} />}
            <Row label="Total terutang" value={fmtRp(kOwed)} />
            <Row label="Dipotong periode ini" value={"-" + fmtRp(kDeduct)} color="#ef4444" />
          </div>
          <div style={{ borderTop: "1px solid " + cs.border, marginTop: 8, paddingTop: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontWeight: 700, fontSize: 12, color: cs.muted }}>SISA DIBAWA KE PERIODE DEPAN</span>
            <span style={{ fontWeight: 800, fontSize: 15, color: kSisa > 0 ? "#f59e0b" : STATUS_COLORS.PAID }}>{fmtRp(kSisa)}</span>
          </div>

          {/* Kejelasan tanggal & status pembayaran gaji yang memotong */}
          <div style={{ fontSize: 11, color: cs.muted, marginTop: 10, lineHeight: 1.5, background: cs.surface, borderRadius: 8, padding: "8px 10px" }}>
            {kDeduct > 0 ? (
              <>📅 Dipotong dari gaji periode <strong style={{ color: cs.text }}>{fmtDate(latestPayroll.period_start)} — {fmtDate(latestPayroll.period_end)}</strong>{" · "}
                {latestPayroll.is_paid
                  ? <span style={{ color: STATUS_COLORS.PAID, fontWeight: 700 }}>✅ sudah dibayar{latestPayroll.paid_at ? " " + fmtDate(latestPayroll.paid_at.slice(0, 10)) : ""}</span>
                  : <span style={{ color: "#f59e0b", fontWeight: 700 }}>⏳ belum dibayar</span>}
              </>
            ) : (
              <>Belum ada potongan kasbon di periode <strong style={{ color: cs.text }}>{fmtDate(latestPayroll.period_start)} — {fmtDate(latestPayroll.period_end)}</strong>.</>
            )}
          </div>
        </div>
      )}

      {/* Tab */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        {[{ k: "komisi", l: "🎯 Riwayat Komisi" }, { k: "payroll", l: "📋 Riwayat Gaji" }].map(t => (
          <button key={t.k} onClick={() => setTab(t.k)} style={{
            flex: 1, padding: "8px 0", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 13, border: "1px solid",
            borderColor: tab === t.k ? cs.accent : cs.border,
            background: tab === t.k ? cs.accent : cs.surface,
            color: tab === t.k ? "#fff" : cs.muted,
          }}>{t.l}</button>
        ))}
      </div>

      {!loading && ((tab === "komisi" && filteredBonuses.length > 0) || (tab === "payroll" && payrolls.length > 0)) && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
          <button onClick={exportMineCsv}
            title={tab === "komisi" ? "Unduh CSV komisi saya" : "Unduh CSV riwayat gaji saya"}
            style={{ background: cs.card, border: "1px solid " + cs.border, color: cs.text, padding: "6px 12px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
            ⬇️ Unduh CSV
          </button>
        </div>
      )}

      {loading && <div style={{ color: cs.muted, fontSize: 13, textAlign: "center", padding: 24 }}>Memuat data...</div>}

      {/* ── KOMISI ── */}
      {!loading && tab === "komisi" && (
        <div style={{ display: "grid", gap: 12 }}>
          {/* Info warranty */}
          <div style={{ background: "#1e2d40", borderRadius: 8, padding: "10px 12px", fontSize: 12, color: "#94a3b8" }}>
            ℹ️ Komisi dicairkan setelah <strong style={{ color: "#e2e8f0" }}>30–45 hari</strong> dari tanggal pengerjaan. Void jika ada komplain customer pada pekerjaan yang sama.
          </div>

          {/* Filter */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {["ALL","PENDING","ELIGIBLE","PAID","VOID"].map(s => (
              <button key={s} onClick={() => setBonusFilter(s)} style={{
                padding: "4px 10px", borderRadius: 14, fontSize: 11, fontWeight: 600, cursor: "pointer", border: "1px solid",
                background: bonusFilter === s ? (STATUS_COLORS[s] || cs.accent) : cs.surface,
                borderColor: bonusFilter === s ? (STATUS_COLORS[s] || cs.accent) : cs.border,
                color: bonusFilter === s ? "#fff" : cs.muted,
              }}>
                {STATUS_ICONS[s] || "●"} {s === "ALL" ? "Semua" : STATUS_LABELS[s]}
                {s !== "ALL" && ` (${bonuses.filter(b => effStatus(b) === s).length})`}
              </button>
            ))}
          </div>

          {filteredBonuses.length === 0 ? (
            <div style={{ background: cs.surface, borderRadius: 10, padding: 24, textAlign: "center" }}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>🎯</div>
              <div style={{ color: cs.muted, fontSize: 14 }}>Belum ada komisi.</div>
            </div>
          ) : filteredBonuses.map(b => { const est = effStatus(b); return (
            <div key={b.id} style={{
              background: cs.card, borderRadius: 10, padding: 14,
              border: "1px solid " + STATUS_COLORS[est],
              opacity: est === "VOID" ? 0.55 : 1,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 16 }}>{STATUS_ICONS[est]}</span>
                    <span style={{ fontWeight: 700, fontSize: 14, color: cs.text }}>{b.bonus_type === "daily_team" ? "Bonus Omzet Harian Tim" : BONUS_LABELS[b.bonus_type] || b.bonus_type}</span>
                  </div>
                  <div style={{ fontSize: 11, color: cs.muted }}>
                    {b.order_id ? `[${b.order_id}]` : ""} · {fmtDate(b.order_date)}
                  </div>
                  <div style={{ fontSize: 11, color: cs.muted }}>
                    Tim: {(b.team_members || []).join(", ")}
                  </div>
                  {b.note && <div style={{ fontSize: 11, color: cs.muted, fontStyle: "italic", marginTop: 2 }}>{b.note}</div>}
                  {b.void_reason && <div style={{ fontSize: 11, color: "#ef4444", marginTop: 2 }}>Void: {b.void_reason}</div>}
                  <div style={{ marginTop: 4 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 7px", borderRadius: 4, background: STATUS_COLORS[est] + "33", color: STATUS_COLORS[est] }}>
                      {STATUS_LABELS[est]}
                    </span>
                  </div>
                </div>
                <div style={{ textAlign: "right", minWidth: 90 }}>
                  <div style={{ fontSize: 10, color: cs.muted }}>Bagian Saya</div>
                  <div style={{ fontWeight: 800, fontSize: 16, color: est === "VOID" ? cs.muted : cs.accent }}>{fmtRp(b.amount_per_person)}</div>
                  <div style={{ fontSize: 10, color: cs.muted }}>dari {fmtRp(b.total_amount)}</div>
                </div>
              </div>
            </div>
          ); })}
        </div>
      )}

      {/* ── RIWAYAT PAYROLL ── */}
      {!loading && tab === "payroll" && (
        <div style={{ display: "grid", gap: 10 }}>
          {payrolls.length === 0 ? (
            <div style={{ background: cs.surface, borderRadius: 10, padding: 24, textAlign: "center" }}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>📋</div>
              <div style={{ color: cs.muted, fontSize: 14 }}>Belum ada riwayat gaji.</div>
            </div>
          ) : payrolls.map(p => {
            const isExp = expandedPayroll === p.id;
            const fullBonus = p.role === "Helper" ? 75000 : 100000;
            return (
              <div key={p.id} style={{ background: cs.card, borderRadius: 10, border: "1px solid " + (p.is_paid ? STATUS_COLORS.PAID : cs.border) }}>
                <button onClick={() => setExpandedPayroll(isExp ? null : p.id)} style={{
                  width: "100%", padding: "12px 14px", background: "transparent", border: "none", cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "space-between",
                }}>
                  <div style={{ textAlign: "left" }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: cs.text }}>
                      {fmtDate(p.period_start)} — {fmtDate(p.period_end)}
                    </div>
                    <div style={{ fontSize: 11, color: cs.muted }}>
                      {p.days_worked} hari masuk · {p.is_paid ? "✅ Dibayar" : "⏳ Belum dibayar"}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontWeight: 800, fontSize: 16, color: cs.accent }}>{fmtRp(p.gross_salary)}</div>
                    <div style={{ fontSize: 10, color: cs.muted }}>{isExp ? "▲" : "▼"}</div>
                  </div>
                </button>
                {isExp && (
                  <div style={{ padding: "0 14px 14px", borderTop: "1px solid " + cs.border }}>
                    <div style={{ display: "grid", gap: 4, marginTop: 10 }}>
                      <Row label="Hari Masuk" value={`${p.days_worked} × ${fmtRp(p.daily_rate)} = ${fmtRp(p.days_worked * p.daily_rate)}`} />
                      {p.full_week_bonus && <Row label="Bonus Full Week" value={"+" + fmtRp(fullBonus)} color={STATUS_COLORS.PAID} />}
                      {p.late_days > 0 && <Row label={`Potongan Telat (${p.late_days}×)`} value={"-" + fmtRp(p.late_days * 10000)} color="#ef4444" />}
                      {Number(p.kasbon_deduct) > 0 && <Row label="Potongan Kasbon" value={"-" + fmtRp(p.kasbon_deduct)} color="#ef4444" />}
                      {p.manual_bonus > 0 && <Row label={"Bonus Manual" + (p.manual_bonus_note ? ` (${p.manual_bonus_note})` : "")} value={"+" + fmtRp(p.manual_bonus)} color={STATUS_COLORS.PAID} />}
                    </div>
                    {(kasbonOwed(p) > 0 || kasbonSisa(p) > 0) && (
                      <div style={{ fontSize: 11, color: cs.muted, marginTop: 8, background: cs.surface, borderRadius: 7, padding: "7px 10px", display: "grid", gap: 3 }}>
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                          <span>💳 Kasbon terutang</span><span>{fmtRp(kasbonOwed(p))}</span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", color: kasbonSisa(p) > 0 ? "#f59e0b" : STATUS_COLORS.PAID, fontWeight: 700 }}>
                          <span>Sisa setelah periode ini</span><span>{fmtRp(kasbonSisa(p))}</span>
                        </div>
                      </div>
                    )}
                    {p.is_paid && p.paid_at && (
                      <div style={{ fontSize: 11, color: cs.muted, marginTop: 8 }}>
                        Dibayar oleh {p.paid_by} · {new Date(p.paid_at).toLocaleString("id-ID")}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function btnSm(cs) {
  return {
    padding: "5px 9px", borderRadius: 7, fontSize: 11, fontWeight: 700, cursor: "pointer",
    border: "1px solid " + cs.border, background: cs.card, color: cs.muted, whiteSpace: "nowrap",
  };
}

function Row({ label, value, color }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, padding: "2px 0" }}>
      <span style={{ color: cs.muted }}>{label}</span>
      <span style={{ fontWeight: 600, color: color || cs.text }}>{value}</span>
    </div>
  );
}
