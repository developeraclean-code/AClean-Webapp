import { useState } from 'react';
import { cs } from '../theme/cs.js';
import { dailyTeamMaterialSummary } from '../lib/dailyTeamBonusMaterials.js';
import { dailyTeamBonusPolicy, dailyTeamBonusConflicts } from '../lib/dailyTeamBonusPolicy.js';
import { effBonusStatus } from '../lib/bonus.js';

const money = value => 'Rp ' + Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
const dateLabel = value => new Date(value + 'T12:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const STATUS = { PENDING: 'Dalam warranty', ELIGIBLE: 'Siap cair', PAID: 'Sudah dibayar', VOID: 'Dibatalkan', DETECTED: 'Terdeteksi · belum dicatat' };

// Daily bonus amounts are a preview. Existing unpaid material bonuses can be
// cancelled separately, with a reason, through the supplied guarded handler.
export default function DailyTeamBonusCard({ group, bases, bonuses, categories, hpp, hppOrigins = {}, historical = { suggestions: {} }, canVoidMaterial = false, onVoidMaterial, onHppChange, renderJobReview, renderJobBonuses, onSaveDaily, canSaveDaily, savingDaily, savedDaily, policyEnabled = true }) {
  const material = dailyTeamMaterialSummary(group, bases, bonuses, categories).filter(item => !renderJobBonuses || !item.saved);
  const policy = dailyTeamBonusPolicy(group);
  const conflicts = dailyTeamBonusConflicts(group, bonuses);
  const unsupported = group.jobs.some(job => !job.excluded && (!bases?.[job.id]?.resolved || bases[job.id].shared || bases[job.id].source !== 'invoice_job'));
  const savedStatus = savedDaily ? effBonusStatus(savedDaily) : null;
  const currentIds = group.jobs.filter(job => !job.excluded).map(job => job.id).sort();
  const savedIds = [...(savedDaily?.daily_team_jobs || [])].sort();
  const savedChanged = savedDaily && (JSON.stringify(currentIds) !== JSON.stringify(savedIds) ||
    (group.net != null && Number(group.amount) !== Number(savedDaily.total_amount)) || Number(group.revenue) !== Number(savedDaily.gross_revenue));
  const [editingHpp, setEditingHpp] = useState({});
  const [voiding, setVoiding] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState('');
  const hppLabel = id => {
    if (hpp[id] !== undefined && hpp[id] !== '') return `${money(hpp[id])} · ${hppOrigins[id] === 'current' ? 'estimasi harga saat ini · dipilih' : 'diedit (simulasi)'}`;
    const suggestion = historical.suggestions?.[id];
    if (suggestion?.reviewEstimate?.available) return `${money(suggestion.reviewEstimate.total)} · estimasi harga saat ini, perlu diperiksa`;
    return suggestion?.available ? `${money(suggestion.total)} · ${suggestion.kind === 'historical' ? 'HPP historis' : 'estimasi HPP kini'}` : 'belum tersedia';
  };
  return <article style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 12, marginTop: 10, overflow: 'hidden' }}>
    <div style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
      <div><strong>{group.members.join(' + ')}</strong><div style={{ color: cs.muted, fontSize: 11, marginTop: 3 }}>{dateLabel(group.date)} · {group.jobs.length} job</div></div>
      <strong style={{ color: group.net == null ? cs.yellow : cs.green, fontSize: 12 }}>{savedDaily ? (STATUS[savedStatus] || 'Sudah tercatat') : group.billingUnresolved ? 'Invoice perlu diperiksa' : group.minimum != null && group.revenue < group.minimum ? 'Omzet belum memenuhi' : group.net == null ? 'Potensial · periksa HPP' : group.amount ? 'Simulasi memenuhi' : 'Tidak memenuhi'}</strong>
    </div>
    {group.jobs.map(job => <div key={job.id} style={{ borderTop: `1px solid ${cs.border}`, padding: '10px 14px', fontSize: 12 }}>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}><strong>{job.id} · {job.invoiceId || (job.excluded ? 'dikecualikan' : 'invoice belum pasti')}</strong><span>{job.excluded ? 'Dikeluarkan dari hitungan' : job.revenue == null ? 'Nilai belum pasti' : money(job.revenue)}</span></div>
      {(bonuses || []).filter(bonus => bonus.order_id === job.id && bonus.bonus_type === 'dismissed').map(bonus => <div key={bonus.id} role="status" style={{marginTop:7,padding:8,borderRadius:6,border:`1px solid ${cs.red}`,color:cs.red,fontSize:11}}>
        Bonus job ditandai tidak dapat bonus. Alasan: {bonus.void_reason || bonus.note || 'Tidak dicantumkan'}. Omzet dan HPP job ini dikeluarkan dari simulasi grup. Bonus lain yang sudah tercatat perlu diperiksa dan dibatalkan terpisah bila diperlukan.
      </div>)}
      {!job.excluded && <details style={{ marginTop: 7 }}><summary style={{ cursor: 'pointer', color: cs.accent }}>HPP · {hppLabel(job.id)}</summary>
        {historical.loading ? <p style={{color:cs.muted,fontSize:11}}>Menghitung biaya material…</p> : historical.suggestions?.[job.id]?.available ? <div style={{fontSize:11}}>
          <p style={{color:cs.yellow}}>Hitungan sistem: {money(historical.suggestions[job.id].total)} · {historical.suggestions[job.id].kind === 'historical' ? 'biaya historis' : 'estimasi dari invoice × harga beli saat ini'}. Periksa sebelum digunakan.</p>
          {historical.suggestions[job.id].lines.map((line, index) => <div key={index}>{line.name} · {line.source} · {money(line.amount)}</div>)}
          <button onClick={() => onHppChange(job.id, String(historical.suggestions[job.id].total))} style={{marginTop:6,padding:'5px 8px',borderRadius:6,border:`1px solid ${cs.accent}`,background:cs.surface,color:cs.accent,cursor:'pointer'}}>Gunakan usulan untuk simulasi</button>
        </div> : <div style={{ color: cs.muted, fontSize: 11 }}>
          <p>{historical.error || historical.suggestions?.[job.id]?.reason || 'Biaya belum tersedia'}. Periksa sebelum mengisi; input ini tidak disimpan.</p>
          {historical.suggestions?.[job.id]?.reviewEstimate ? <div>
            <p style={{color:cs.yellow}}>Estimasi {money(historical.suggestions[job.id].reviewEstimate.total)} · berdasarkan harga beli saat ini, perlu diperiksa. Bukan HPP historis.</p>
            {historical.suggestions[job.id].reviewEstimate.lines.map((line,index) => <div key={index}>{line.name} · {line.source} · {money(line.amount)}</div>)}
            <button onClick={() => onHppChange(job.id, String(historical.suggestions[job.id].reviewEstimate.total), 'current')} style={{marginTop:6,padding:'5px 8px',borderRadius:6,border:`1px solid ${cs.accent}`,background:cs.surface,color:cs.accent,cursor:'pointer'}}>Gunakan estimasi untuk simulasi</button>
          </div> : historical.suggestions?.[job.id]?.estimateReason && <p>{historical.suggestions[job.id].estimateReason}</p>}
        </div>}
        <div style={{ marginTop: 6 }}><button onClick={() => { if (!editingHpp[job.id] && (hpp[job.id] === undefined || hpp[job.id] === '') && historical.suggestions?.[job.id]?.available) onHppChange(job.id, String(historical.suggestions[job.id].total)); setEditingHpp(previous => ({ ...previous, [job.id]: !previous[job.id] })); }} style={{padding:'5px 8px',borderRadius:6,border:`1px solid ${cs.border}`,background:cs.surface,color:cs.text,cursor:'pointer'}}>{editingHpp[job.id] ? 'Tutup edit' : 'Edit HPP'}</button></div>
        {editingHpp[job.id] && <label>Biaya material (Rp) <input aria-label={`HPP ${job.id}`} type="number" min="0" step="any" value={hpp[job.id] ?? ''} onChange={event => onHppChange(job.id, event.target.value)} style={{ width: 150, padding: 6, background: cs.surface, color: cs.text, border: `1px solid ${cs.border}`, borderRadius: 6 }} /></label>}
      </details>}
      {renderJobReview?.(job.id)}
      {renderJobBonuses?.(job.id)}
    </div>)}
    <div style={{ borderTop: `1px solid ${cs.border}`, padding: '10px 14px' }}><strong style={{ fontSize: 12 }}>Bonus material dalam grup</strong>
      {material.length === 0 ? <div style={{ color: cs.muted, fontSize: 11, marginTop: 5 }}>Tidak ada usulan material baru. Bonus tersimpan ditampilkan pada job terkait.</div> : material.map((item, index) => <div key={item.id || `${item.jobId}:${item.category}:${index}`} style={{ fontSize: 11, marginTop: 8 }}>
        <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}><span>{item.label} · {item.jobId} · {item.category === 'freon' && !item.saved && policyEnabled && policy === 'daily' ? 'Termasuk bonus omzet grup' : STATUS[item.status] || item.status}</span><span>{item.category === 'freon' && !item.saved && policyEnabled && policy === 'daily' ? 'Tidak ditambahkan' : `${money(item.amount)} / tim`}</span></div>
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
      {group.net == null ? <strong style={{ color: cs.yellow }}>{!group.billingUnresolved && group.minimum != null && group.revenue < group.minimum ? 'Belum mencapai batas bonus harian' : 'Bonus harian belum dapat dipastikan'}</strong> : <strong style={{ color: cs.accent }}>Bersih {money(group.net)} · bonus {money(group.amount)} / tim · {money(group.perPerson)} / orang</strong>}
    </div>
    {savedDaily ? <div style={{padding:'0 14px 10px',color:cs.green,fontSize:12}}>Bonus grup sudah tercatat · {STATUS[savedStatus] || savedDaily.status} · {money(savedDaily.total_amount)} / tim{savedChanged && <div role="alert" style={{color:cs.yellow}}>Data grup saat ini berbeda dari catatan tersimpan. Periksa rekap dan keputusan bonus; catatan lama tidak diubah otomatis.</div>}</div> : canSaveDaily && policy === 'daily' && <div style={{padding:'0 14px 10px'}}>
      {conflicts.length > 0 && <div role="alert" style={{color:cs.yellow,fontSize:11}}>Bonus freon sudah tercatat pada job grup. Periksa catatan tersebut sebelum menyimpan bonus grup.</div>}
      {unsupported && <div role="alert" style={{color:cs.yellow,fontSize:11}}>Invoice gabungan atau belum pasti perlu ditinjau; penyimpanan grup belum tersedia untuk dasar tersebut.</div>}
      <button disabled={savingDaily || unsupported || conflicts.length > 0} onClick={() => onSaveDaily(group)} style={{padding:'7px 12px',borderRadius:6,border:0,background:cs.accent,color:'#fff',cursor:'pointer',opacity:savingDaily || unsupported || conflicts.length ? 0.5 : 1}}>{savingDaily ? 'Menyimpan…' : 'Simpan Bonus Grup'}</button>
    </div>}
    {group.issues.length > 0 && <div style={{ padding: '0 14px 10px', color: cs.yellow, fontSize: 11 }}>{group.issues.join('; ')}</div>}
  </article>;
}
