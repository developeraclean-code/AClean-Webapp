import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import QuotationView from '../../src/views/QuotationView.jsx';
const historyEnabled = new URLSearchParams(location.search).has('history');
const historyKey = 'aclean-quick-estimate-preview-history';
const readHistory = () => JSON.parse(localStorage.getItem(historyKey) || '[]');
const writeHistory = rows => localStorage.setItem(historyKey, JSON.stringify(rows));
const mockSupabase = historyEnabled ? { from: () => ({
  select: () => {
    const filters = {};
    return {
      eq(key, value) { filters[key] = value; return this; },
      order() { return this; },
      limit(count) {
        const rows = readHistory().filter(row => Object.entries(filters).every(([key, value]) => row[key] === value));
        return Promise.resolve({ data: rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, count), error: null });
      },
    };
  },
  insert(value) {
    return { select: () => ({ single: () => {
      const rows = readHistory();
      if (rows.some(row => row.id === value.id)) return Promise.resolve({ data: null, error: { message: 'Duplicate ID' } });
      const now = new Date().toISOString();
      const saved = { ...value, revision: 1, created_at: now, updated_at: now };
      const sameCategory = rows.filter(row => row.user_id === value.user_id && row.category === value.category).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 4);
      const others = rows.filter(row => row.user_id !== value.user_id || row.category !== value.category);
      writeHistory([...others, ...sameCategory, saved]);
      return Promise.resolve({ data: saved, error: null });
    } }) };
  },
  update(changes) {
    const filters = {};
    return {
      eq(key, value) { filters[key] = value; return this; },
      select() { return { maybeSingle: () => {
        const rows = readHistory();
        const index = rows.findIndex(row => Object.entries(filters).every(([key, value]) => row[key] === value));
        if (index < 0) return Promise.resolve({ data: null, error: null });
        const saved = { ...rows[index], ...changes, revision: rows[index].revision + 1, updated_at: new Date().toISOString() };
        rows[index] = saved;
        writeHistory(rows);
        return Promise.resolve({ data: saved, error: null });
      } }; },
    };
  },
}) } : null;
function Preview() {
  const [role, setRole] = useState('Owner');
  const [notice, setNotice] = useState('');
  return <main><p>Simulasi lokal dengan data fiktif</p><label>Role simulasi <select value={role} onChange={e => setRole(e.target.value)}>{['Owner','Admin','Finance','Teknisi','Supervisor',''].map(value => <option key={value} value={value}>{value || 'Tanpa role'}</option>)}</select></label><div role="alert">{notice}</div><QuotationView currentUser={{role, id: historyEnabled ? '00000000-0000-4000-8000-000000000001' : undefined}} quotationsData={[]} customersData={[]} priceListData={[]} supabase={mockSupabase} showNotif={setNotice} /></main>;
}
createRoot(document.getElementById('root')).render(<Preview />);
