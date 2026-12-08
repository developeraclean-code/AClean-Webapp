import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientListGrouped, CsvImportModal, LogModal } from '../../src/views/MaintenanceView.jsx';

function App() {
  const [mode, setMode] = useState('overview');
  const [message, setMessage] = useState('');
  const [units, setUnits] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const clients = [{ id: 'C', name: 'Klien Contoh', pic_name: 'PIC', contract_status: 'active' }];
  const apiFetch = async () => {
    setAttempt(n => n + 1);
    return { ok: attempt > 0, json: async () => attempt > 0 ? { key: 'maintenance/test.jpg' } : { error: 'offline' } };
  };
  const call = async (_action, body) => ({ units: body.units.map((u, i) => ({ ...u, id: `U${units.length + i}` })) });
  return <main>
    <button onClick={() => setMode('overview')}>Ringkasan</button>
    <button onClick={() => setMode('csv')}>Impor</button>
    <button onClick={() => setMode('photo')}>Foto</button>
    <div role="status">{message}</div>
    {mode === 'overview' && <ClientListGrouped clients={clients} overview={null} openClient={() => {}} setClientModal={() => {}} deleteClient={() => {}} isOwner={false} />}
    {mode === 'csv' && <CsvImportModal sel={{ id: 'C' }} call={call} setUnits={setUnits} showNotif={setMessage} onClose={() => setMode('overview')} />}
    {mode === 'photo' && <LogModal unit={{ unit_code: 'U1' }} apiFetch={apiFetch} showNotif={setMessage} sel={{ id: 'C' }} onClose={() => setMode('overview')} onSave={() => setMessage('LOG SAVED')} />}
  </main>;
}
createRoot(document.getElementById('root')).render(<App />);
