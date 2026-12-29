import { test, expect } from '@playwright/test';

const noteId = '10000000-0000-4000-8000-000000000001';
async function provider(context) {
  const state = { fail: false, readFail: false, loseResponse: false, hold: false, release: null, writes: [], external: [], row: {
    id: noteId, version: 1, updated_at: '2026-12-29T01:00:00Z', updated_by: 'Admin Simulasi',
    body: { id: noteId, title: 'Catatan simulasi', section: 'active', days: { Senin: 'Isi lama' } },
  } };
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'http://127.0.0.1:3197') return route.continue();
    if (url.origin !== 'https://keep.simulated.test') { state.external.push(url.origin); return route.abort(); }
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return json({});
    if (request.method() === 'GET') return state.readFail ? json({ message: 'Simulated read outage' }, 503) : json(url.searchParams.has('id') ? state.row : [state.row]);
    const args = request.postDataJSON(); state.writes.push(args);
    if (state.hold) await new Promise(resolve => { state.release = resolve; });
    if (state.fail) return json({ code: 'APP_WRITE_NETWORK', message: 'Simulated offline' }, 502);
    if (args.p_mutation_id === state.row.last_mutation_id) return json({ row: state.row, replayed: true });
    if (args.p_expected_version !== state.row.version) return json({ code: 'PT409', message: 'Catatan berubah; muat versi terbaru' }, 409);
    state.row = { ...state.row, body: args.p_body, version: state.row.version + 1, last_mutation_id: args.p_mutation_id, updated_at: '2026-12-29T02:00:00Z' };
    if (state.loseResponse) { state.loseResponse = false; return json({ message: 'Simulated response lost after commit' }, 504); }
    return json({ row: state.row });
  });
  return state;
}
async function open(page) {
  await page.goto('/e2e/fixtures/keep-sync.html');
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  return page.getByRole('textbox', { name: 'Catatan Senin', exact: true });
}
test('successful autosave reaches another device and survives reopening the menu', async ({ page, context }) => {
  const state = await provider(context);
  const a = await open(page);
  const second = await context.newPage();
  await second.clock.install({ time: new Date('2026-12-29T10:00:00Z') });
  const b = await open(second);
  await a.fill('Ketikan tersinkron antarperangkat');
  await expect.poll(() => state.row.body.days.Senin).toBe('Ketikan tersinkron antarperangkat');
  await second.clock.runFor(15_000);
  await expect(b).toHaveValue('Ketikan tersinkron antarperangkat');
  await second.getByRole('button', { name: 'Selesai', exact: true }).click();
  await second.getByRole('button', { name: 'Menu lain', exact: true }).click();
  await second.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await second.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await expect(b).toHaveValue('Ketikan tersinkron antarperangkat');
  expect(state.writes).toHaveLength(1); expect(state.external).toEqual([]);
});
test('failed autosave retains typing when closing the card and navigating away and back', async ({ page, context }) => {
  const state = await provider(context); state.fail = true;
  const field = await open(page); await field.fill('Draf yang belum tersimpan');
  await expect.poll(() => state.writes.length).toBe(1);
  await expect(page.getByRole('dialog', { name: 'Edit catatan' })).toContainText(/Simpan gagal|belum tersimpan/i);
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Menu lain', exact: true }).click();
  await page.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await expect(field).toHaveValue('Draf yang belum tersimpan');
  state.fail = false;
  await page.getByRole('dialog', { name: 'Edit catatan' }).getByRole('button', { name: 'Coba simpan lagi' }).click();
  await expect.poll(() => state.row.body.days.Senin).toBe('Draf yang belum tersimpan');
  expect(state.writes.at(-1).p_mutation_id).toBe(state.writes[0].p_mutation_id);
  expect(state.external).toEqual([]);
});

test('closing the card flushes immediately, before the debounce timer fires', async ({ page, context }) => {
  const state = await provider(context);
  await page.clock.install({ time: new Date('2026-12-29T10:00:00Z') });
  const field = await open(page);
  await page.clock.pauseAt(new Date('2026-12-29T10:00:01Z'));
  await field.fill('Simpan saat kartu ditutup');
  expect(state.writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  await expect.poll(() => state.row.body.days.Senin).toBe('Simpan saat kartu ditutup');
  expect(state.writes).toHaveLength(1);
});

test('in-flight autosave survives navigation and sends newer typing once without overwriting it', async ({ page, context }) => {
  const state = await provider(context); state.hold = true;
  const field = await open(page); await field.fill('Ketikan pertama');
  await expect.poll(() => Boolean(state.release)).toBe(true);
  await field.fill('Ketikan terbaru selama simpan lambat');
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Menu lain', exact: true }).click();
  await page.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await expect(field).toHaveValue('Ketikan terbaru selama simpan lambat');
  state.hold = false; state.release();
  await expect.poll(() => state.row.body.days.Senin).toBe('Ketikan terbaru selama simpan lambat');
  await expect(field).toHaveValue('Ketikan terbaru selama simpan lambat');
  expect(state.writes).toHaveLength(2);
  expect(state.writes.map(args => args.p_expected_version)).toEqual([1, 2]);
});

test('a retained draft remains visible even when loading the server fails after navigation', async ({ page, context }) => {
  const state = await provider(context); state.fail = true;
  const field = await open(page); await field.fill('Draf offline aman');
  await expect.poll(() => state.writes.length).toBe(1);
  await expect(page.getByRole('dialog', { name: 'Edit catatan' })).toContainText(/belum tersimpan|Simpan gagal/i);
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Menu lain', exact: true }).click();
  state.readFail = true;
  await page.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await expect(field).toHaveValue('Draf offline aman');
  expect(state.row.body.days.Senin).toBe('Isi lama');
});

test('a lost commit response retries the same mutation after navigation, without a second version', async ({ page, context }) => {
  const state = await provider(context); state.loseResponse = true;
  const field = await open(page); await field.fill('Sudah commit, respons hilang');
  await expect(page.getByRole('dialog', { name: 'Edit catatan' })).toContainText(/belum tersimpan|Simpan gagal/i);
  expect(state.row.version).toBe(2);
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Menu lain', exact: true }).click();
  await page.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await page.getByRole('dialog', { name: 'Edit catatan' }).getByRole('button', { name: 'Coba simpan lagi' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit catatan' }).getByRole('alert')).toHaveCount(0);
  expect(state.row.version).toBe(2);
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1].p_mutation_id).toBe(state.writes[0].p_mutation_id);
});

test('two devices keep a conflicting draft through navigation without retrying or overwriting the other writer', async ({ page, context }) => {
  const state = await provider(context);
  const a = await open(page);
  const second = await context.newPage();
  await second.clock.install({ time: new Date('2026-12-29T10:00:00Z') });
  const b = await open(second);
  await a.fill('Versi pengguna pertama');
  await expect.poll(() => state.row.version).toBe(2);
  await b.fill('Draf pengguna kedua'); await second.clock.runFor(650);
  await expect(second.getByRole('dialog', { name: 'Edit catatan' }).getByRole('alert')).toContainText('Kartu telah diubah pengguna lain');
  await second.getByRole('button', { name: 'Selesai', exact: true }).click();
  second.once('dialog', dialog => dialog.accept());
  await second.getByRole('button', { name: 'Menu lain', exact: true }).click();
  await second.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await second.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await second.clock.runFor(30_000);
  await expect(b).toHaveValue('Draf pengguna kedua');
  expect(state.row.body.days.Senin).toBe('Versi pengguna pertama');
  expect(state.writes).toHaveLength(2);
});

test('retained drafts are not displayed under a different account', async ({ page, context }) => {
  const state = await provider(context); state.fail = true;
  const field = await open(page); await field.fill('Draf privat akun pertama');
  await expect.poll(() => state.writes.length).toBe(1);
  await expect(page.getByRole('dialog', { name: 'Edit catatan' })).toContainText(/belum tersimpan|Simpan gagal/i);
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Ganti akun', exact: true }).click();
  await page.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await expect(field).toHaveValue('Isi lama');
});

test('an unmounted writer pauses queued edits until its own account returns', async ({ page, context }) => {
  const state = await provider(context); state.hold = true;
  const field = await open(page); await field.fill('Simpan sedang berjalan');
  await expect.poll(() => Boolean(state.release)).toBe(true);
  await field.fill('Ketikan berikutnya milik akun pertama');
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Ganti akun', exact: true }).click();
  state.hold = false; state.release();
  await expect.poll(() => state.row.version).toBe(2);
  await page.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await expect(field).toHaveValue('Simpan sedang berjalan');
  expect(state.writes).toHaveLength(1);
  await page.getByRole('button', { name: 'Selesai', exact: true }).click();
  await page.getByRole('button', { name: 'Akun pertama', exact: true }).click();
  await page.getByRole('button', { name: 'Papan Catatan', exact: true }).click();
  await page.getByRole('button', { name: 'Buka Catatan simulasi' }).click();
  await expect(field).toHaveValue('Ketikan berikutnya milik akun pertama');
  await expect.poll(() => state.row.body.days.Senin).toBe('Ketikan berikutnya milik akun pertama');
  expect(state.writes).toHaveLength(2);
});

test('the expanded day editor exposes save failures and retries without losing its text', async ({ page, context }) => {
  const state = await provider(context); state.fail = true;
  const field = await open(page);
  await page.getByRole('button', { name: 'Perbesar catatan Senin', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Senin', exact: true });
  await editor.getByRole('textbox', { name: 'Editor luas Senin' }).fill('Draf editor hari');
  await expect(editor.getByRole('alert')).toContainText('Perubahan belum tersimpan');
  state.fail = false;
  await editor.getByRole('button', { name: 'Coba simpan lagi' }).click();
  await expect.poll(() => state.row.body.days.Senin).toBe('Draf editor hari');
  await editor.getByRole('button', { name: 'Selesai', exact: true }).click();
  await expect(field).toHaveValue('Draf editor hari');
  expect(state.writes[1].p_mutation_id).toBe(state.writes[0].p_mutation_id);
});
