import { useState } from 'react';
import { cs } from '../theme/cs.js';
import { dailyTeamMaterialSummary } from '../lib/dailyTeamBonusMaterials.js';

const money = value => 'Rp ' + Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
const dateLabel = value => new Date(value + 'T12:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const STATUS = { PENDING: 'Dalam warranty', ELIGIBLE: 'Siap cair', PAID: 'Sudah dibayar', VOID: 'Dibatalkan', DETECTED: 'Terdeteksi · belum dicatat' };

// Daily bonus amounts are a preview. Existing unpaid material bonuses can be
// cancelled separately, with a reason, through the supplied guarded handler.
export default function DailyTeamBonusCard({ group, bases, bonuses, categories, hpp, historical = { suggestions: {} }, canVoidMaterial = false, onVoidMaterial, onHppChange }) {
  const material = dailyTeamMaterialSummary(group, bases, bonuses, categories);
  const [editingHpp, setEditingHpp] = useState({});
  const [voiding, setVoiding] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState('');
  return <article style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 12, marginTop: 10, overflow: 'hidden' }}>
    <div style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
      <div><strong>{group.members.join(' + ')}</strong><div style={{ color: cs.muted, fontSize: 11, marginTop: 3 }}>{dateLabel(group.date)} · {group.jobs.length} job</div></div>
      <strong style={{ color: group.net == null ? cs.yellow : cs.green, fontSize: 12 }}>{group.billingUnresolved ? 'Invoice perlu diperiksa' : group.net == null ? 'Potensial · periksa HPP' : group.amount ? 'Simulasi memenuhi' : 'Tidak memenuhi'}</strong>
    </div>
    {group.jobs.map(job => <div key={job.id} style={{ borderTop: `1px solid ${cs.border}`, padding: '10px 14px', fontSize: 12 }}>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}><strong>{job.id} · {job.invoiceId || 'invoice belum pasti'}</strong><span>{job.revenue == null ? 'Nilai belum pasti' : money(job.revenue)}</span></div>
      <details style={{ marginTop: 7 }}><summary style={{ cursor: 'pointer', color: cs.accent }}>HPP historis {hpp[job.id] !== undefined && hpp[job.id] !== '' ? `· ${money(hpp[job.id])} (input simulasi)` : '· belum tersedia'}</summary>
        {historical.loading ? <p style={{color:cs.muted,fontSize:11}}>Mencari biaya historis…</p> : historical.suggestions?.[job.id]?.available ? <div style={{fontSize:11}}>
          <p style={{color:cs.yellow}}>Usulan sistem: {money(historical.suggestions[job.id].total)}. Pastikan semua pemakaian dan nota sudah lengkap.</p>
          {historical.suggestions[job.id].lines.map((line, index) => <div key={index}>{line.name} · {line.source} · {money(line.amount)}</div>)}
          <button onClick={() => onHppChange(job.id, String(historical.suggestions[job.id].total))} style={{marginTop:6,padding:'5px 8px',borderRadius:6,border:`1px solid ${cs.accent}`,background:cs.surface,color:cs.accent,cursor:'pointer'}}>Gunakan usulan untuk simulasi</button>
        </div> : <p style={{ color: cs.muted, fontSize: 11 }}>{historical.error || historical.suggestions?.[job.id]?.reason || 'Biaya historis belum tersedia'}. Periksa sebelum mengisi; input ini tidak disimpan.</p>}
        <div style={{ marginTop: 6 }}><button onClick={() => setEditingHpp(previous => ({ ...previous, [job.id]: !previous[job.id] }))} style={{padding:'5px 8px',borderRadius:6,border:`1px solid ${cs.border}`,background:cs.surface,color:cs.text,cursor:'pointer'}}>{editingHpp[job.id] ? 'Tutup edit' : 'Edit HPP'}</button></div>
        {editingHpp[job.id] && <label>HPP historis (Rp) <input aria-label={`HPP historis ${job.id}`} type="number" min="0" step="any" value={hpp[job.id] ?? ''} onChange={event => onHppChange(job.id, event.target.value)} style={{ width: 150, padding: 6, background: cs.surface, color: cs.text, border: `1px solid ${cs.border}`, borderRadius: 6 }} /></label>}
      </details>
    </div>)}
    <div style={{ borderTop: `1px solid ${cs.border}`, padding: '10px 14px' }}><strong style={{ fontSize: 12 }}>Bonus material dalam grup</strong>
      {material.length === 0 ? <div style={{ color: cs.muted, fontSize: 11, marginTop: 5 }}>Belum ada bonus material yang terdeteksi atau tercatat.</div> : material.map((item, index) => <div key={item.id || `${item.jobId}:${item.category}:${index}`} style={{ fontSize: 11, marginTop: 8 }}>
        <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}><span>{item.label} · {item.jobId} · {STATUS[item.status] || item.status}</span><span>{money(item.amount)} / tim</span></div>
        {item.saved && item.members.length > 0 && <div style={{color:cs.muted}}>Penerima tersimpan: {item.members.join(', ')}</div>}
        {item.saved && ['PENDING','ELIGIBLE'].includes(item.status) && canVoidMaterial && voiding !== item.id && <button onClick={() => {setVoiding(item.id);setVoidReason('');setVoidError('');}} style={{marginTop:5,color:cs.red,background:'transparent',border:`1px solid ${cs.red}`,borderRadius:6,padding:'4px 8px',cursor:'pointer'}}>Batalkan material</button>}
        {item.status === 'PAID' && <div style={{color:cs.yellow}}>Sudah dibayar; perlu penyesuaian terpisah.</div>}
        {voiding === item.id && <div style={{marginTop:6}}><label>Alasan pembatalan <input aria-label={`Alasan pembatalan ${item.label} ${item.jobId}`} value={voidReason} onChange={event=>setVoidReason(event.target.value)} style={{padding:6,background:cs.surface,color:cs.text,border:`1px solid ${cs.border}`,borderRadius:6}} /></label>
          <button disabled={voidBusy || voidReason.trim().length < 3} onClick={async()=>{setVoidBusy(true);setVoidError('');try{await onVoidMaterial(item,voidReason);setVoiding(null);}catch(error){setVoidError(error.message || 'Pembatalan belum dapat dipastikan');}finally{setVoidBusy(false);}}}>Konfirmasi pembatalan</button>
          <button disabled={voidBusy} onClick={()=>setVoiding(null)}>Kembali</button>{voidError && <div role="alert" style={{color:cs.red}}>{voidError}</div>}
        </div>}
      </div>)}
      <div style={{ color: cs.muted, fontSize: 10, marginTop: 6 }}>Usulan belum tersimpan. Status dan penerima bonus lama tetap mengikuti entri aslinya.</div>
    </div>
    <div style={{ borderTop: `1px solid ${cs.border}`, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
      <span>Total invoice lunas: <strong>{money(group.revenue)}</strong>{group.billingUnresolved ? ' · belum lengkap' : ''}</span>
      {group.net == null ? <strong style={{ color: cs.yellow }}>Bonus harian belum dapat dipastikan</strong> : <strong style={{ color: cs.accent }}>Bersih {money(group.net)} · bonus {money(group.amount)} / tim · {money(group.perPerson)} / orang</strong>}
    </div>
    {group.issues.length > 0 && <div style={{ padding: '0 14px 10px', color: cs.yellow, fontSize: 11 }}>{group.issues.join('; ')}</div>}
  </article>;
}
