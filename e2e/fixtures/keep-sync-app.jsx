import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import KeepNotesView from '../../src/views/KeepNotesView.jsx';

const client = createClient('https://keep.simulated.test', 'SIMULATED_PUBLIC_KEY', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
function Fixture() {
  const [open, setOpen] = useState(true);
  const [user, setUser] = useState('owner-fixture');
  return <><nav><button onClick={() => setOpen(value => !value)}>{open ? 'Menu lain' : 'Papan Catatan'}</button><button onClick={() => { setOpen(false); setUser('other-fixture'); }}>Ganti akun</button><button onClick={() => { setOpen(false); setUser('owner-fixture'); }}>Akun pertama</button></nav>
    {open && <KeepNotesView currentUser={{ id: user, name: 'Owner Simulasi', role: 'Owner' }} supabase={client} />}</>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
