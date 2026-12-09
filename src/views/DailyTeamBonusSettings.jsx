import { useState } from 'react';
import { cs } from '../theme/cs.js';

export default function DailyTeamBonusSettings({ snapshot, today, onSave }) {
  const latest = snapshot.rules.at(-1);
  const [effective, setEffective] = useState('');
  const [tiers, setTiers] = useState(() => latest.tiers.map(tier => ({ ...tier })));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const input = { width: '100%', boxSizing: 'border-box', padding: 8, color: cs.text, background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 6 };
  const save = async () => {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await onSave({ effective, tiers }); setMessage('Tarif terjadwal tersimpan.'); setEffective(''); }
    catch (error) { setMessage(error?.message || 'Tarif belum dapat dipastikan tersimpan.'); }
    finally { setBusy(false); }
  };
  return <div style={{ background: cs.surface, borderRadius: 12, padding: 16, border: `1px solid ${cs.border}` }}>
    <strong>⚙️ Jenjang bonus omzet harian tim</strong>
    <p style={{ color: cs.muted, fontSize: 12 }}>Buat tarif baru untuk tanggal mendatang. Tarif terjadwal terakhir dapat diedit dengan memilih tanggal yang sama sebelum berlaku. Tarif lama tetap berlaku sesuai tanggal pekerjaan. Nominal adalah bonus untuk satu tim; batas yang sama persis memenuhi jenjang.</p>
    <div style={{ fontSize: 12, color: cs.muted, marginBottom: 12 }}>Tarif terakhir berlaku {latest.effective}: {latest.tiers.map(t => `≥ Rp${t.minimum.toLocaleString('id-ID')} → Rp${t.amount.toLocaleString('id-ID')}`).join(' · ')}</div>
    <details style={{ fontSize: 12, color: cs.muted, marginBottom: 12 }}><summary>Riwayat tanggal berlaku</summary>{snapshot.rules.map(rule => <div key={rule.effective} style={{ marginTop: 5 }}>{rule.effective}: {rule.tiers.map(tier => `≥ Rp${tier.minimum.toLocaleString('id-ID')} → Rp${tier.amount.toLocaleString('id-ID')}`).join(' · ')}</div>)}</details>
    <label>Tanggal mulai berlaku <input type="date" min={today} value={effective} onChange={e => setEffective(e.target.value)} style={{ ...input, maxWidth: 220, marginLeft: 8 }} /></label>
    {tiers.map((tier, i) => <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginTop: 9 }}>
      <label style={{ flex: '1 1 150px' }}>Batas omzet bersih {i + 1} (Rp)<input type="number" min="1" value={tier.minimum} onChange={e => setTiers(old => old.map((t, n) => n === i ? { ...t, minimum: e.target.value } : t))} style={input}/></label>
      <label style={{ flex: '1 1 150px' }}>Bonus per tim (Rp)<input type="number" min="0" value={tier.amount} onChange={e => setTiers(old => old.map((t, n) => n === i ? { ...t, amount: e.target.value } : t))} style={input}/></label>
    </div>)}
    <button disabled={busy} onClick={save} style={{ marginTop: 12, padding: '8px 14px', background: cs.accent, color: '#fff', border: 0, borderRadius: 7 }}>{busy ? 'Menyimpan…' : 'Simpan tarif mendatang'}</button>
    {message && <div role="status" style={{ marginTop: 8, color: cs.yellow, fontSize: 12 }}>{message}</div>}
  </div>;
}
