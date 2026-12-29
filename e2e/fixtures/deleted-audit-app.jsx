import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import DeletedAuditView from '../../src/views/DeletedAuditView.jsx';
const client = createClient('https://audit.simulated.test', 'SIMULATED_PUBLIC_KEY', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
function Fixture() {
  const [notification, notify] = useState('');
  return <main style={{ padding: 16 }}><div role="status">{notification}</div><DeletedAuditView
    currentUser={{ role: new URLSearchParams(location.search).get('role') || 'Owner' }}
    supabase={client} showNotif={notify} /></main>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
