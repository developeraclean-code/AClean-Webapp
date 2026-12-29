import { test, expect } from '@playwright/test';

async function provider(context) {
  const state = { missing: false, fail: false, loseResponse: false, writes: [], reads: [], external: [], receipts: new Map(), rows: Array.from({length:531}, (_,i) => ({
    id: String(i+1), kind:'deleted', archived:false, changed_at:'2026-12-29T05:00:00Z', changed_by:'Owner::MANUAL_DELETE', row_id:`INV-${i+1}`,
    before_data: {id:`INV-${i+1}`,customer:`Customer ${i+1}`,total:100,status:'UNPAID'},
  })) };
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === 'http://127.0.0.1:3198') return route.continue();
    if (url.origin !== 'https://audit.simulated.test') { state.external.push(url.origin); return route.abort(); }
    const json = (body,status=200) => route.fulfill({status,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(body)});
    if (req.method() === 'OPTIONS') return json({});
    const args = req.postDataJSON();
    if (url.pathname.endsWith('/list_deleted_audit')) {
      state.reads.push(args);
      if (state.missing) return json({code:'PGRST202',message:'Function missing'},404);
      if (args.p_customer && args.p_customer === state.holdCustomer) await new Promise(resolve => { state.release=resolve; });
      const scope = state.rows.filter(r => r.archived === args.p_archived && (!args.p_customer || r.before_data?.customer.includes(args.p_customer)));
      const rows = scope.filter(r => r.kind === args.p_kind || (args.p_kind === 'gratis' && r.action === 'ADMIN_EDIT_GRATIS_APPROVED'));
      const count = kind => scope.filter(r => r.kind === kind).length;
      return json({rows:rows.slice((args.p_page-1)*25,args.p_page*25),total:rows.length,counts:{deleted:count('deleted'),orders_deleted:count('orders_deleted'),gratis:scope.filter(r=>r.action==='ADMIN_EDIT_GRATIS_APPROVED').length,highrisk:count('highrisk')}});
    }
    if (!url.pathname.endsWith('/manage_deleted_audit')) throw new Error(`Unexpected mutation ${url.pathname}`);
    state.writes.push(args);
    if (state.fail) return json({message:'Simulated database unavailable'},503);
    if (!state.receipts.has(args.p_request_id)) {
      if (args.p_operation === 'delete') state.rows = state.rows.filter(r => !args.p_ids.includes(r.id));
      else for (const r of state.rows) if (args.p_ids.includes(r.id)) r.archived = args.p_operation === 'archive';
      state.receipts.set(args.p_request_id,{affected:args.p_ids.length});
    }
    if (state.loseResponse) { state.loseResponse=false; return json({message:'Simulated response lost after commit'},504); }
    return json(state.receipts.get(args.p_request_id));
  });
  return state;
}
const open = async page => { await page.goto('/e2e/fixtures/deleted-audit.html'); await expect(page.getByText('531 entri ditemukan',{exact:false})).toBeVisible(); };
const dialog = page => page.getByRole('dialog',{name:'Konfirmasi pengelolaan audit'});

test('exact counts beyond 500, paging, filter and selection reset', async ({page,context}) => {
  const state = await provider(context); await open(page);
  expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole('checkbox')).toHaveCount(25);
  await page.getByRole('checkbox',{name:'Pilih audit 1',exact:true}).check();
  await page.getByRole('button',{name:'Next →'}).click();
  await expect(page.getByRole('checkbox',{name:'Pilih audit 26',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'})).toBeDisabled();
  await page.getByLabel('Cari customer',{exact:true}).fill('Customer 531');
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  expect(state.reads.at(-1).p_page).toBe(1); expect(state.external).toEqual([]);
});

test('archive, undo, delete typed count and cancel are safe', async ({page,context}, testInfo) => {
  const state = await provider(context); await open(page);
  await page.getByRole('checkbox',{name:'Pilih audit 1',exact:true}).check();
  await page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'}).click();
  await dialog(page).getByRole('button',{name:'Batal',exact:true}).click();
  expect(state.writes).toHaveLength(0);
  await page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'}).click();
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('1 entri audit ditandai');
  await expect(page.getByRole('checkbox',{name:'Pilih audit 1',exact:true})).toHaveCount(0);
  await page.getByLabel('Status audit').selectOption('archived');
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Kembalikan ke aktif'}).click();
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Status audit').selectOption('active');
  await page.getByRole('checkbox',{name:'Pilih audit 1',exact:true}).check();
  await page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'}).click();
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.getByLabel('Status audit').selectOption('archived');
  await page.getByRole('button',{name:'Pilih halaman ini'}).click();
  await page.getByRole('button',{name:'Hapus permanen',exact:true}).click();
  await expect(dialog(page)).toContainText('1 entri audit');
  await expect(dialog(page).getByRole('button',{name:'Konfirmasi',exact:true})).toBeDisabled();
  await page.getByLabel('Konfirmasi hapus',{exact:true}).fill('HAPUS 2');
  await expect(dialog(page).getByRole('button',{name:'Konfirmasi',exact:true})).toBeDisabled();
  await page.getByLabel('Konfirmasi hapus',{exact:true}).fill('HAPUS 1');
  await page.screenshot({path:testInfo.outputPath('delete-confirmation.png'),fullPage:true});
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('1 entri audit dihapus permanen');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  expect(state.rows).toHaveLength(530); expect(state.writes.at(-1).p_ids).toEqual(['1']);
  expect(state.external).toEqual([]);
});

test('order snapshots and high-risk actions target their own sources', async ({page,context}) => {
  const state = await provider(context);
  state.rows.push({id:'9007199254740993',kind:'orders_deleted',archived:false,changed_at:'2026-12-29T05:00:00Z',row_id:'ORD-1',before_data:{id:'ORD-1',customer:'Order Test',status:'CANCELLED'}},
    {id:'d3231906-f8e0-47a2-ae19-3fb15d728460',kind:'highrisk',archived:false,created_at:'2026-12-29T05:00:00Z',action:'ADMIN_EDIT_GRATIS_APPROVED',detail:'Customer: Gratis | Invoice INV-1 | Alasan: Normal',status:'WARNING'});
  await open(page);
  await page.getByRole('button',{name:/Order Dihapus \(1\)/}).click();
  await page.getByRole('checkbox',{name:'Pilih audit 9007199254740993',exact:true}).check();
  await page.getByRole('button',{name:'Lihat',exact:true}).click();
  await expect(page.getByText('Raw Data Lengkap')).toBeVisible();
  await page.getByRole('button',{name:'Tutup',exact:true}).click();
  await page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'}).click();
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(state.writes.at(-1).p_source).toBe('audit_log');
  expect(state.writes.at(-1).p_ids).toEqual(['9007199254740993']);
  await page.getByRole('button',{name:/Edit Gratis \(1\)/}).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'}).click();
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(state.writes.at(-1).p_source).toBe('agent_logs');
  await page.getByLabel('Status audit').selectOption('archived');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Hapus permanen',exact:true}).click();
  await page.getByLabel('Konfirmasi hapus',{exact:true}).fill('HAPUS 1');
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  expect(state.writes.at(-1).p_source).toBe('agent_logs');
  expect(state.rows.find(r=>r.kind==='orders_deleted').archived).toBe(true);
});

test('failure keeps dialog and no success; lost response retry uses same receipt', async ({page,context}) => {
  const state = await provider(context); await open(page); state.fail=true;
  await page.getByRole('checkbox',{name:'Pilih audit 1',exact:true}).check();
  await page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'}).click();
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(dialog(page).getByRole('alert')).toContainText('database unavailable');
  await expect(page.getByRole('status')).toBeEmpty(); expect(state.rows[0].archived).toBe(false);
  state.fail=false; state.loseResponse=true;
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(dialog(page).getByRole('alert')).toContainText('response lost');
  expect(state.rows[0].archived).toBe(true); await expect(page.getByRole('status')).toBeEmpty();
  await dialog(page).getByRole('button',{name:'Konfirmasi',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('1 entri audit ditandai');
  expect(state.writes).toHaveLength(3); expect(new Set(state.writes.map(r=>r.p_request_id)).size).toBe(1);
});

test('a late response from the previous filter cannot replace current rows', async ({page,context}) => {
  const state = await provider(context); await open(page); state.holdCustomer='Customer 1';
  await page.getByRole('checkbox',{name:'Pilih audit 1',exact:true}).check();
  await page.getByLabel('Cari customer',{exact:true}).fill('Customer 1');
  await expect.poll(()=>Boolean(state.release)).toBe(true);
  await page.getByLabel('Cari customer',{exact:true}).fill('Customer 531');
  await expect(page.getByRole('checkbox',{name:'Pilih audit 531',exact:true})).toBeVisible();
  const oldResponse = page.waitForResponse(res => res.url().endsWith('/list_deleted_audit') && res.request().postDataJSON().p_customer==='Customer 1');
  state.release(); await oldResponse;
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  await expect(page.getByRole('checkbox',{name:'Pilih audit 531',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Sudah diperiksa / Arsipkan'})).toBeDisabled();
  expect(state.writes).toHaveLength(0);
});

test('missing migration fails closed; non-owner never reads audit', async ({page,context}) => {
  const state = await provider(context); state.missing=true;
  await page.goto('/e2e/fixtures/deleted-audit.html');
  await expect(page.getByText(/Migrasi database 273 perlu diterapkan/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Pilih halaman ini'})).toBeDisabled();
  const before=state.reads.length;
  await page.goto('/e2e/fixtures/deleted-audit.html?role=Admin');
  await expect(page.getByRole('alert')).toHaveText('Hanya Owner dapat membuka Deleted Audit.');
  expect(state.reads).toHaveLength(before); expect(state.writes).toHaveLength(0);
});
