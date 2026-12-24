// Browser fixture: every database call is intercepted by the local smoke test.
import React, { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AttachProofModal } from '../../src/views/InvoiceView.jsx';

const seed = { id: 'SPLIT-1', job_id: 'JOB-1', customer: 'Customer Simulasi', phone: '6282122365673',
  service: 'Cleaning', total: 850000, labor: 850000, material: 0, paid_amount: 0, remaining_amount: 850000,
  status: 'UNPAID', withheld_amount: 0, payment_proof_url: null };
const firstProof = '30000000-0000-4000-8000-000000000001';
const secondProof = '30000000-0000-4000-8000-000000000002';
const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="white"/><text x="20" y="60">Bukti transfer simulasi</text></svg>');
const fmt = value => 'Rp ' + Number(value || 0).toLocaleString('id-ID');
const database = {
  from(table) {
    const filters = []; let from = 0, to = 199;
    const run = () => fetch('/__test__/split-proof', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table, filters, from, to }) }).then(response => response.json());
    const query = { select() { return query; }, eq(column, value) { filters.push([column, value]); return query; },
      or() { return query; }, not() { return query; }, order() { return query; },
      range(start, end) { from = start; to = end; return run(); },
      limit() { return run(); }, single() { return run().then(result => ({ ...result, data: result.data?.[0] })); } };
    return query;
  },
  rpc(name, args) { return fetch('/__test__/split-proof', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, args }) }).then(response => response.json()); },
};

function Demo() {
  const [invoice, setInvoice] = useState(seed);
  const [open, setOpen] = useState(true);
  const [notice, setNotice] = useState('');
  const updateInvoice = useCallback(updater => setInvoice(current => updater([current])[0]), []);
  return <main style={{ padding: 20 }}>
    <h1>Simulasi dua bukti WA</h1>
    <p role="status">{notice}</p>
    <pre aria-label="Invoice simulasi" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(invoice)}</pre>
    {!open && invoice.status === 'PARTIAL_PAID' && <button onClick={() => setOpen(true)}>Lampirkan bukti pelunasan</button>}
    {open && <AttachProofModal inv={{ ...invoice, initialSuggestionId: invoice.status === 'UNPAID' ? firstProof : secondProof }}
      fotoSrc={() => image} apiHeaders={async () => ({})} supabase={database} fmt={fmt} currentUser={{ name: 'Owner Simulasi', role: 'Owner' }}
      setInvoicesData={updateInvoice} setOrdersData={() => {}} setPaymentSuggestions={() => {}}
      onSuggestionResolved={() => {}} showNotif={setNotice} onClose={() => setOpen(false)}
      markPaid={() => { throw new Error('Fallback dilarang'); }} />}
  </main>;
}
createRoot(document.getElementById('root')).render(<Demo />);
