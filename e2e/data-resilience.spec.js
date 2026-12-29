import { test, expect } from "@playwright/test";

const id = "11111111-1111-4111-8111-111111111111";
const user = { id, aud: "authenticated", email: "synthetic-owner@example.test", app_metadata: { provider: "email" }, user_metadata: {} };
const profile = { ...user, name: "Owner Simulasi", role: "Owner", active: true, status: "active", color: "#38bdf8", avatar: "S" };
const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, aud: "authenticated", role: "authenticated", exp: 4102444800 })}.SIMULATED_SIGNATURE`, refresh_token: "SIMULATED_REFRESH", expires_in: 3600, token_type: "bearer", user };

async function fixture(page, { role = "Owner", orders = [], invoices = [], inventory = [], prices = [], keepNotes = [], suggestions = null, groupHandler = null, monthlyError = null } = {}) {
  const roleProfile = { ...profile, role };
  const keepRows = new Map(keepNotes.map(row => [row.id, structuredClone(row)]));
  const state = { mode: "healthy", auth: "healthy", active: 0, peak: 0, failedReads: 0, authCalls: 0, profileLists: 0, invoiceReads: [], external: [], writes: [], errors: [], releaseAuth: null };
  page.on("pageerror", error => state.errors.push(error.message));
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === "http://127.0.0.1:3199" && !url.pathname.startsWith("/api/")) return route.continue();
    const fulfill = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
    if (url.origin === "http://127.0.0.1:3199" && url.pathname === "/api/foto") {
      state.photoRequests = (state.photoRequests || 0) + 1;
      return fulfill({ error: "Simulated missing legacy object" }, 404);
    }
    if (url.origin === "http://127.0.0.1:3199") return fulfill({ success: true, token: "SIMULATED_INTERNAL", expiresIn: 3600, providers: [], status: "ok" });
    if (url.origin !== "https://database.simulated.test") { state.external.push(url.origin); return route.abort(); }
    if (request.method() === "OPTIONS") return fulfill({});
    if (url.pathname === "/auth/v1/token") {
      state.authCalls++;
      if (state.auth === "hold") await new Promise(resolve => { state.releaseAuth = resolve; });
      if (state.auth === "outage") return fulfill({ code: "unexpected_failure", msg: "Database unavailable" }, 503);
      if (state.auth === "invalid") return fulfill({ code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
      return fulfill(token);
    }
    if (url.pathname.startsWith("/auth/")) return fulfill(url.pathname.endsWith("/user") ? user : {});
    if (!url.pathname.startsWith("/rest/v1/")) return fulfill({});
    const table = url.pathname.split("/").at(-1);
    if (!["GET", "HEAD"].includes(request.method())) {
      state.writes.push({ table, method: request.method() });
      if (table === 'record_group_payment_atomic' && groupHandler) {
        const result=await groupHandler(request.postDataJSON());return fulfill(result.body,result.status || 200);
      }
      if (table === 'get_dashboard_monthly_work_summary' && monthlyError) return fulfill(monthlyError,400);
      if (table === "save_keep_note") {
        const args = request.postDataJSON(), previous = keepRows.get(args.p_id);
        if (previous?.last_mutation_id === args.p_mutation_id) return fulfill({ row: previous, replayed: true });
        if ((previous?.version || 0) !== args.p_expected_version) return fulfill({ code: 'PT409', message: 'Catatan berubah' }, 409);
        const row = { id: args.p_id, body: args.p_body, version: (previous?.version || 0) + 1,
          last_mutation_id: args.p_mutation_id, updated_at: new Date().toISOString(), updated_by: roleProfile.name };
        keepRows.set(row.id, row); return fulfill({ row });
      }
      if (url.pathname.includes("/rpc/")) return fulfill(null);
      return fulfill([]);
    }
    if (table === "invoices" && request.method() === "GET") state.invoiceReads.push(url.search);
    state.peak = Math.max(state.peak, ++state.active);
    try {
      await new Promise(resolve => setTimeout(resolve, 10));
      if (state.mode === "outage") { state.failedReads++; return await fulfill({ code: "PGRST002", message: "Could not query database schema cache" }, 503); }
      if (request.method() === "HEAD") return route.fulfill({ status: 200, headers: { "Content-Range": "0-0/0" } });
      if (table === "user_profiles") {
        if (!url.searchParams.has("id")) state.profileLists++;
        return await fulfill(url.searchParams.has("id") ? roleProfile : [roleProfile, { id: "SIM-T", name: "Teknisi Simulasi", role: "Teknisi", active: true }]);
      }
      if (table === "app_settings") return await fulfill([
        { key: "wa_monitor_enabled", value: "false" }, { key: "wa_payment_detect", value: suggestions ? "true" : "false" },
        { key: "wa_payment_inbox_enabled", value: "false" }, { key: "wa_provider", value: "fonnte" },
      ]);
      if (table === "orders") return await fulfill(orders);
      if (table === "inventory") return await fulfill(inventory);
      if (table === "price_list") return await fulfill(prices);
      if (table === "keep_notes") return await fulfill([...keepRows.values()]);
      if (table === 'invoices') return await fulfill(invoices);
      if (table === "payment_suggestions") return await fulfill(suggestions || []);
      return await fulfill([]);
    } finally { state.active--; }
  });
  return state;
}
async function enter(page) {
  await page.locator("#loginEmail").fill(user.email);
  await page.locator("#loginPassword").fill("SIMULATED_PASSWORD_NOT_REAL");
  await page.getByRole("button", { name: "Masuk →", exact: true }).click();
}

test("full app bounds reads, shows an outage, and safely recovers without changing payments", async ({ page }) => {
  const state = await fixture(page);
  await page.clock.install({ time: new Date("2026-10-19T10:00:00Z") });
  await page.goto("/"); await enter(page);
  await expect(page.getByRole("button", { name: "Keluar →", exact: true })).toBeVisible();
  await expect(page.getByText("Memuat data dari Supabase...", { exact: true })).toHaveCount(0);
  await expect.poll(() => state.profileLists).toBe(1);
  await expect.poll(() => state.invoiceReads.length).toBe(2);
  expect(state.invoiceReads.some(query => query.includes('order=due'))).toBe(false);
  expect(state.peak).toBeLessThanOrEqual(3);
  state.mode = "outage";
  await page.clock.runFor(100_000);
  const banner = page.getByRole("status", { name: "Status koneksi data" });
  await expect(banner).toContainText("Pembaruan data sedang terkendala");
  expect(state.failedReads).toBeLessThanOrEqual(5);
  await expect(banner.getByRole("button")).toBeDisabled();
  const failedBefore = state.failedReads;
  await page.clock.runFor(5000); expect(state.failedReads).toBe(failedBefore);
  state.mode = "healthy";
  await page.clock.runFor(16_000);
  await expect(banner.getByRole("button", { name: "Coba muat data kembali" })).toBeEnabled();
  await banner.getByRole("button").click();
  await expect(banner).toHaveCount(0);
  expect(state.peak).toBeLessThanOrEqual(3);
  expect(state.writes.filter(row => ["invoices", "payments", "invoice_payments", "inventory", "service_reports"].includes(row.table))).toEqual([]);
  expect(state.external).toEqual([]); expect(state.errors).toEqual([]);
});

for (const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
  test(`Group payment ${viewport.width}: committed-but-lost response retries same ID, no optimistic PAID or second cash`,async({page})=>{
    const {createGroupPaymentDb,seedGroup,groupRpc}=await import('../scripts/lib/group-payment-db.mjs');
    const db=await createGroupPaymentDb();
    try {
      await seedGroup(db);const invoices=(await db.query('SELECT * FROM invoices ORDER BY id')).rows;
      const orders=(await db.query('SELECT * FROM orders ORDER BY id')).rows;
      const requests=[];
      const state=await fixture(page,{invoices,orders,groupHandler:async args=>{
        requests.push(args);const result=await groupRpc(db,args);
        if(requests.length===1)return {status:504,body:{code:'57014',message:'Simulated lost response after commit'}};
        return {body:result};
      }});
      await page.setViewportSize(viewport);await page.goto('/');await enter(page);
      if(viewport.width<600)await page.getByRole('button',{name:'☰ Menu',exact:true}).click();
      await page.getByRole('button',{name:/Invoice/,exact:false}).first().click();
      await page.getByRole('button',{name:/Synthetic school \(2 inv/}).click();
      const confirm=page.getByRole('button',{name:/Konfirmasi Rp/});await expect(confirm).toBeDisabled();
      await page.getByLabel('URL bukti bayar').fill('group-browser.jpg');
      await page.getByLabel(/Saya sudah memeriksa bukti, pengirim/).check();
      // Trigger twice before React can disable the button; hard ref guard must win.
      await confirm.evaluate(el=>{el.click();el.click();});
      await expect(page.getByRole('alert').filter({hasText:/belum dapat dipastikan/})).toBeVisible();
      expect(requests).toHaveLength(1);
      await expect(page.getByText('💳 Group Payment',{exact:true})).toBeVisible();
      await expect(page.getByText(/^✅ Pembayaran Rp .* tersimpan/)).toHaveCount(0);
      await expect(page.getByLabel('Jumlah diterima')).toBeDisabled();
      expect((await db.query('SELECT count(*)::int n FROM payments')).rows[0].n).toBe(1);
      await page.getByRole('button',{name:'Periksa / Ulangi ID yang sama',exact:true}).click();
      await expect(page.getByText(/^✅ Pembayaran Rp .* tersimpan/)).toBeVisible();
      expect(requests).toHaveLength(2);expect(requests[0]).toEqual(requests[1]);
      const ledger=(await db.query('SELECT count(*)::int n,sum(amount)::float amount FROM invoice_payments')).rows[0];
      expect(ledger).toEqual({n:2,amount:4300000});
      expect(state.writes.filter(w=>['invoices','orders','payments','invoice_payments','payment_suggestions'].includes(w.table))).toEqual([]);
      expect(state.errors).toEqual([]);expect(state.external).toEqual([]);
    } finally {await db.close();}
  });
}

test('Dashboard 57014 is a timeout, not a missing migration; no automatic retry loop',async({page})=>{
  const state=await fixture(page,{monthlyError:{code:'57014',message:'canceling statement due to statement timeout'}});
  await page.goto('/');await enter(page);
  await expect(page.getByRole('alert').filter({hasText:/Query rekap melewati batas waktu/})).toBeVisible();
  await expect(page.getByText(/Pastikan migration 181/)).toHaveCount(0);
  const attempts=()=>state.writes.filter(w=>w.table==='get_dashboard_monthly_work_summary').length;
  expect(attempts()).toBe(1);
  await page.getByRole('button',{name:'Coba muat rekap',exact:true}).click();
  await expect.poll(attempts).toBe(2);expect(state.errors).toEqual([]);
});

test("Auth outage never consumes password attempts; real invalid credentials still do", async ({ page }) => {
  const state = await fixture(page); state.auth = "outage";
  await page.clock.install({time:new Date("2026-10-21T03:00:00Z")});
  await page.goto("/");
  for (let i = 0; i < 5; i++) {
    await enter(page);
    await expect(page.getByText(/percobaan ini tidak dihitung sebagai password salah/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Masuk →", exact: true })).toBeEnabled();
  }
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("aclean_loginAttempts") || "0"))).toBe(0);
  expect(state.authCalls).toBe(1); // infrastructure cooldown blocks repeated Auth calls
  await page.clock.runFor(15_001);
  state.auth = "invalid"; await enter(page);
  await expect(page.getByText("Email atau password salah. (1/5 percobaan)")).toBeVisible();
  expect(state.external).toEqual([]); expect(state.errors).toEqual([]);
});

test("rapid double-click sends only one login request", async ({ page }) => {
  const state = await fixture(page); state.auth = "hold";
  await page.goto("/");
  await page.locator("#loginEmail").fill(user.email); await page.locator("#loginPassword").fill("SIMULATED_PASSWORD_NOT_REAL");
  await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find(b => b.textContent === "Masuk →");
    button.click(); button.click();
  });
  await expect.poll(() => state.authCalls).toBe(1);
  await expect(page.getByRole("button", { name: "Memeriksa login…" })).toBeDisabled();
  state.auth = "healthy"; state.releaseAuth();
  await expect(page.getByRole("button", { name: "Keluar →", exact: true })).toBeVisible();
  expect(state.authCalls).toBe(1); expect(state.external).toEqual([]); expect(state.errors).toEqual([]);
});

test("connection status stays usable on a narrow mobile screen", async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date("2026-10-19T10:00:00Z") });
  await page.goto("/"); await enter(page);
  await expect(page.getByText("Memuat data dari Supabase...", { exact: true })).toHaveCount(0);
  await expect.poll(() => state.profileLists).toBe(1);
  state.mode = "outage"; await page.clock.runFor(100_000);
  await expect(page.getByRole("status", { name: "Status koneksi data" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(state.external).toEqual([]); expect(state.errors).toEqual([]);
});

for (const role of ["Admin", "Finance", "Teknisi", "Helper"]) {
  test(`${role} retains its access and can recover REST reads safely`, async ({ page }) => {
    const state = await fixture(page, { role });
    await page.clock.install({ time: new Date("2026-10-19T10:00:00Z") });
    await page.goto("/"); await enter(page);
    await expect(page.getByRole("button", { name: "Keluar →", exact: true })).toBeVisible();
    await expect.poll(() => state.profileLists).toBe(1);
    await expect.poll(() => state.invoiceReads.length).toBe(role === "Finance" ? 4 : 2);
    expect(state.invoiceReads.some(query => query.includes('order=due'))).toBe(false);
    await expect(page.getByRole("button", { name: /Pengaturan/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Mode Darurat/ })).toHaveCount(0);
    state.mode = "outage"; await page.clock.runFor(100_000);
    const banner = page.getByRole("status", { name: "Status koneksi data" });
    await expect(banner).toBeVisible();
    state.mode = "healthy"; await page.clock.runFor(16_000);
    await banner.getByRole("button", { name: "Coba muat data kembali" }).click();
    await expect(banner).toHaveCount(0);
    expect(state.peak).toBeLessThanOrEqual(3);
    expect(state.external).toEqual([]); expect(state.errors).toEqual([]);
    expect(state.writes.filter(row => ["invoices", "payments", "invoice_payments", "inventory", "service_reports"].includes(row.table))).toEqual([]);
  });
}

for (const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
  test(`Payment-only inbox ${viewport.width}: excludes AC/review images and explains a missing proof without retries or writes`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const suggestions = [
      { id:'PROOF-LEGACY',match_source:'wa_image_ai',amount:985000,image_url:'/api/foto?key=wa-images%2Fbukti_transfer%2Fmissing.jpg',raw_message:'Bukti transfer terdeteksi AI.' },
      { id:'AC',match_source:'wa_image_review',raw_message:'Media WA perlu review manual: Pengirim memiliki invoice terbuka, tetapi AI mengategorikan media sebagai kerusakan_ac.',sender_name:'FOTO AC BUKAN PEMBAYARAN' },
      { id:'REVIEW',match_source:'wa_image_review',raw_message:'Media WA perlu review manual: AI mengategorikan media sebagai dokumen; periksa apakah ini bukti bayar.',sender_name:'ULASAN GOOGLE BUKAN PEMBAYARAN' },
    ].map(row=>({status:'PENDING',validation_status:'PENDING',source:'image',phone:'628000000002',created_at:'2026-10-20T01:00:00Z',...row}));
    const state=await fixture(page,{suggestions});
    await page.clock.install({time:new Date('2026-10-21T01:00:00Z')});
    await page.goto('/');await enter(page);
    if (viewport.width < 600) await page.getByRole('button',{name:'☰ Menu',exact:true}).click();
    await page.getByRole('button',{name:/Invoice/,exact:false}).first().click();
    await page.getByRole('button',{name:'🤖 Pending AI (1)',exact:true}).click();
    await expect(page.getByText(/Hanya bukti pembayaran\./)).toBeVisible();
    await expect(page.getByText('FOTO AC BUKAN PEMBAYARAN',{exact:false})).toHaveCount(0);
    await expect(page.getByText('ULASAN GOOGLE BUKAN PEMBAYARAN',{exact:false})).toHaveCount(0);
    await expect(page.getByRole('status').filter({hasText:'Berkas bukti tidak tersedia.'})).toBeVisible();
    expect(state.photoRequests).toBe(1);
    await page.clock.runFor(600_000);
    expect(state.photoRequests).toBe(1);
    expect(state.writes.filter(row=>['payments','invoices','orders','payment_suggestions'].includes(row.table))).toEqual([]);
    expect(state.external).toEqual([]);expect(state.errors).toEqual([]);
  });
}

for (const scenario of [
  { name: 'regular', customer: 'BAPAK SANDI', id: 'SIM-SANDI', time: '09:30:00', end: '11:00:00', slot: 'Team 01', duration: '(1.5 jam)' },
  { name: 'overnight', customer: 'CUSTOMER MALAM SIMULASI', id: 'SIM-NIGHT', time: '23:00:00', end: '04:00:00', slot: 'Malam 01', duration: '(5 jam)' },
  { name: 'unassigned', customer: 'CUSTOMER BELUM ADA JAM', id: 'SIM-UNTIMED', time: null, end: null, slot: '' },
]) {
  test(`Planning grid ${scenario.name}: click job, inspect duration and open the correct edit form without writes`, async ({ page }) => {
    const order = { id: scenario.id, customer: scenario.customer, phone: '628120000009', date: '2026-10-20',
      time: scenario.time, time_end: scenario.end, team_slot: scenario.slot, status: 'CONFIRMED',
      service: 'Cleaning', units: 1, teknisi: 'Teknisi Simulasi', address: 'Alamat simulasi', updated_at: '2026-10-20T01:00:00Z' };
    const state = await fixture(page, { orders: [order] });
    await page.clock.install({ time: new Date('2026-10-20T03:00:00Z') });
    await page.goto('/'); await enter(page);
    await expect.poll(() => state.profileLists).toBe(1);
    await page.getByRole('button', { name: /Planning Order/ }).click();
    if (scenario.name === 'unassigned') {
      await page.getByText(scenario.customer, { exact: true }).first().click();
    } else {
      await page.locator('[draggable][title]').filter({ hasText: scenario.customer }).click();
    }
    const detail = page.getByRole('region', { name: `Detail jadwal ${scenario.customer}`, exact: true });
    await expect(detail).toBeVisible();
    if (scenario.duration) await expect(detail).toContainText(scenario.duration);
    if (scenario.name === 'overnight') await expect(detail).toContainText('(+1 hari)');
    await detail.getByRole('button', { name: '✏️ Edit Form', exact: true }).click();
    const heading = page.getByText(`✏️ Edit Planning — ${scenario.id}`, { exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeInViewport();
    await expect(page.getByPlaceholder('Ketik nama atau nomor WA...')).toHaveValue(scenario.customer);
    const form = heading.locator('..').locator('..');
    await expect(form.locator('input[type="time"]').nth(0)).toHaveValue(scenario.time?.slice(0, 5) || '09:00');
    await expect(form.locator('input[type="time"]').nth(1)).toHaveValue(scenario.end?.slice(0, 5) || '10:00');
    if (scenario.name === 'overnight') {
      await expect(form.getByLabel('Tanggal selesai', { exact: true })).toHaveValue('next');
      await expect(form.getByLabel('Tanggal selesai', { exact: true })).toContainText('2026-10-21');
    }
    await expect(form.getByRole('button', { name: 'Simpan Perubahan', exact: true })).toBeEnabled();
    await form.getByRole('button', { name: 'Batal Edit', exact: true }).click();
    await expect(heading).toHaveCount(0);
    expect(state.writes.filter(row => ['orders', 'invoices', 'service_reports', 'inventory'].includes(row.table))).toEqual([]);
    expect(state.errors).toEqual([]); expect(state.external).toEqual([]);
  });
}


test("Owner can navigate Dashboard, Invoice and Keep on a narrow phone", async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await enter(page);
  await expect(page.getByText(/Selamat pagi,/)).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Order Baru" })).toBeInViewport();
  const table = page.getByRole("region", { name: /Tabel pekerjaan harian/ });
  await expect(table).toBeVisible();
  expect(await table.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "☰ Menu", exact: true }).click();
  const drawer = page.getByRole("button", { name: /Papan Catatan/ });
  await drawer.scrollIntoViewIfNeeded();
  await drawer.click();
  await expect(page.getByRole("heading", { name: "Catatan, dengan cara Anda." })).toBeVisible();
  await page.getByRole("button", { name: "＋ Buat catatan", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit catatan" });
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("button", { name: "Selesai" })).toBeInViewport();
  await expect(editor.getByText("Tersimpan di server")).toBeVisible();
  await editor.getByRole("button", { name: "Selesai" }).click();
  await page.getByRole("button", { name: "☰ Menu", exact: true }).click();
  const invoice = page.getByRole("button", { name: /Invoice/ }).first();
  await invoice.scrollIntoViewIfNeeded();
  await invoice.click();
  await expect(page.getByText("Invoice", { exact: true }).first()).toBeVisible();
  expect(state.external).toEqual([]);
  expect(state.errors).toEqual([]);
});


test("Mobile cards remain compact and operational across owner menus", async ({ page }) => {
  const note = { id: "note-synthetic", title: "Catatan simulasi", section: "active", color: "slate", pinned: true, updatedAt: Date.now(), days: { Kamis: "Jadwal panjang\n".repeat(60) } };
  const state = await fixture(page, {
    orders: [{ id: "JOB-SIM-001", customer: "Pelanggan Simulasi", phone: "628110000000", date: "2026-12-11", time: "09:00", status: "CONFIRMED", service: "Cleaning", units: 1, teknisi: "Teknisi Simulasi", address: "Alamat simulasi" }],
    inventory: [{ id: "inv-sim", code: "SIM-MAT", name: "Material Simulasi", unit: "pcs", purchase_price: 1000, stock: 3, reorder: 1, status: "OK" }],
    prices: [{ id: "price-sim", service: "Cleaning", type: "Simulasi", price: 100000, is_active: true }],
    keepNotes: [{ id: note.id, version: 1, body: note }],
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/"); await enter(page);
  const menu = page.getByRole("button", { name: "☰ Menu", exact: true });
  const open = async name => { await menu.click(); const target = page.getByRole("button", { name, exact: false }).last(); await target.scrollIntoViewIfNeeded(); await target.click(); };
  await open("Papan Catatan");
  const card = page.locator(".keep-card").first();
  await expect(card).toBeVisible();
  expect((await card.boundingBox()).height).toBeLessThan(300);
  await card.getByRole("button", { name: /Buka Catatan simulasi/ }).click();
  await expect(page.getByRole("dialog", { name: "Edit catatan" })).toBeVisible();
  await page.getByRole("button", { name: "Selesai", exact: true }).click();
  await page.getByRole("button", { name: "📋 Order", exact: true }).click();
  await expect(page.locator(".mobile-orders-table")).toBeVisible();
  await expect(page.getByText("Pelanggan Simulasi")).toBeVisible();
  await open("Inventori");
  await expect(page.locator(".mobile-inventory-table")).toBeVisible();
  await expect(page.getByText("Material Simulasi")).toBeVisible();
  await open("Price List");
  await expect(page.locator(".mobile-price-table")).toBeVisible();
  await expect(page.getByText("Simulasi", { exact: true })).toBeVisible();
  await open("Stok Material");
  await expect(page.getByText("Stok & Tracking Material")).toBeVisible();
  await page.getByRole("button", { name: "📅 Jadwal", exact: true }).click();
  await expect(page.getByText("Jadwal Pengerjaan")).toBeVisible();
  expect(state.external).toEqual([]); expect(state.errors).toEqual([]);
});
