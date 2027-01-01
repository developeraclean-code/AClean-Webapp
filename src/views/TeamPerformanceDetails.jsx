import { useState } from 'react';
import { cs } from '../theme/cs.js';
import { isActiveFieldEmployee } from '../lib/teamPerformance.js';
import { statusLabel } from '../constants/status.js';

const cell = { padding: '8px 10px', textAlign: 'left', borderBottom: '1px solid ' + cs.border };
export default function TeamPerformanceDetails({ performance, today }) {
  const [selected, setSelected] = useState('');
  const active = performance.employees.filter(isActiveFieldEmployee);
  const employee = performance.employees.find(row => row.name === selected) || active[0];
  return <section style={{ background: cs.card, border: '1px solid ' + cs.border, borderRadius: 14, padding: 16, display: 'grid', gap: 12 }}>
    <div style={{ fontWeight: 700, color: cs.text }}>Job per anggota — bulanan & harian</div>
    <div style={{ color: cs.muted, fontSize: 12 }}>Periode {performance.period.start}–{performance.period.end}: {performance.uniqueJobs} job unik, {performance.cancelled} batal/jadwal ulang. Satu job dapat dikerjakan beberapa anggota; jumlah penugasan anggota bukan jumlah job unik.</div>
    <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, color: cs.text }}>
      <thead><tr>{['Anggota aktif', `Job hari ini (${today})`, 'Job bulan', 'Selesai', 'Belum selesai', 'Hari bertugas', 'Batal / jadwal ulang'].map(label => <th key={label} style={cell}>{label}</th>)}</tr></thead>
      <tbody>{active.map(row => <tr key={row.id || row.name}>
        <td style={cell}>{row.name} · {row.role}</td><td style={cell}>{row.jobsHari}</td><td style={cell}>{row.jobsBulan}</td><td style={cell}>{row.selesaiBulan}</td><td style={cell}>{row.jobsBulan - row.selesaiBulan}</td><td style={cell}>{row.daysWorked}</td><td style={cell}>{row.cancelled}</td>
      </tr>)}</tbody>
    </table></div>
    <label style={{ fontSize: 12, color: cs.muted }}>Rincian harian anggota{' '}
      <select aria-label="Anggota untuk rincian job harian" value={employee?.name || ''} onChange={event => setSelected(event.target.value)} style={{ background: cs.surface, color: cs.text, padding: 8, border: '1px solid ' + cs.border, borderRadius: 7 }}>
        {performance.employees.map(row => <option key={row.id || row.name} value={row.name}>{row.name}{isActiveFieldEmployee(row) ? '' : ' (nonaktif — histori)'}</option>)}
      </select>
    </label>
    {employee ? <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, color: cs.text }}>
      <thead><tr>{['Tanggal', 'Job', 'Selesai', 'Daftar job'].map(label => <th key={label} style={cell}>{label}</th>)}</tr></thead>
      <tbody>{employee.daily.map(day => <tr key={day.date}>
        <td style={{ ...cell, whiteSpace: 'nowrap' }}>{day.date}</td><td style={cell}>{day.total}</td><td style={cell}>{day.done}</td>
        <td style={cell}>{day.total > 0 ? <details><summary style={{ cursor: 'pointer' }}>Lihat {day.total} job</summary><ul style={{ paddingLeft: 18 }}>{day.jobs.map(job => <li key={job.id}>{job.id} · {job.customer} · {job.service} · {statusLabel[job.status] || job.status}</li>)}</ul></details> : '—'}</td>
      </tr>)}</tbody>
    </table></div> : <div style={{ color: cs.muted }}>Belum ada anggota tim.</div>}
  </section>;
}
