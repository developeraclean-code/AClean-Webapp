import { test, expect } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out = join(tmpdir(), 'aclean-estimate-qa');
const failures = new WeakMap();
test.beforeEach(async ({page}) => {
  failures.set(page, []);
  page.on('pageerror', error => failures.get(page).push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname.startsWith('/api')) { failures.get(page).push('Unexpected request: '+url.origin+url.pathname); return route.abort(); }
    return route.continue();
  });
  await page.goto('/preview/quick-estimate/');
});
test.afterEach(async({page})=>{ expect(failures.get(page)).toEqual([]); });
async function open(page) { await page.getByRole('button',{name:'⚡ Estimasi Cepat',exact:true}).click(); }
async function add(page, name, qty, price) {
  await page.getByRole('button',{name:'＋ Tambah Sparepart',exact:true}).click();
  const field = page.locator('input[placeholder="Contoh: Kapasitor 35 µF merek ..."]').last();
  await field.fill(name);
  const row=field.locator('xpath=../..');
  await row.getByLabel('Jumlah',{exact:true}).fill(String(qty));
  await row.getByLabel('Harga satuan (Rp)',{exact:true}).fill(String(price));
}
async function download(page, format, filename) {
  const [file] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:`⬇ Unduh ${format}`,exact:true}).click()]);
  await mkdir(out,{recursive:true});
  await file.saveAs(`${out}/${filename}`);
  const data=await readFile(`${out}/${filename}`);
  expect(data.length).toBeGreaterThan(1000);
  if (format === 'JPEG') {
    const width = await page.evaluate(async data => { const img = new Image(); img.src = 'data:image/jpeg;base64,' + data; await img.decode(); return img.naturalWidth; }, data.toString('base64'));
    expect(width).toBe(1800);
  }
  expect(data.subarray(0,format==='PDF'?5:2).toString('hex')).toBe(format==='PDF'?'255044462d':'ffd8');
}
test('five recent offers can be reopened, revised and copied after reload',async({page})=>{
  await page.goto('/preview/quick-estimate/?history=1');
  await open(page);
  const history=page.getByRole('region',{name:'Riwayat Estimasi Cepat'});
  await page.getByLabel('Nama customer',{exact:true}).fill('Pelanggan Pertama');
  await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  await page.reload();
  await open(page);
  await expect(history.getByText('Pelanggan Pertama',{exact:true})).toBeVisible();
  await history.getByRole('button',{name:'Buka & edit'}).click();
  await expect(page.getByLabel('Nama customer',{exact:true})).toHaveValue('Pelanggan Pertama');
  await page.getByLabel('Panjang pipa / unit (m)').fill('7');
  await expect(history.getByText('Menyimpan otomatis…',{exact:true})).toBeVisible();
  await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  await page.reload();
  await open(page);
  await history.getByRole('button',{name:'Buka & edit'}).click();
  await expect(page.getByLabel('Panjang pipa / unit (m)')).toHaveValue('7');
  await history.getByRole('button',{name:'Salin jadi baru'}).click();
  await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(2);
  for (let index=2; index<=5; index++) {
    await page.getByRole('button',{name:'Reset estimasi',exact:true}).click();
    await page.getByLabel('Nama customer',{exact:true}).fill(`Pelanggan ${index}`);
    await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  }
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(5);
  await expect(history.getByText('Pelanggan Pertama',{exact:true})).toHaveCount(1);
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(0);
  await page.getByLabel('Nama customer',{exact:true}).fill('Penawaran Pipa');
  await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Pasang & Bongkar Pasang',exact:true}).click();
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(5);
  await expect(page.getByLabel('Nama customer',{exact:true})).toHaveValue('Pelanggan 5');
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(page.getByLabel('Nama customer',{exact:true})).toHaveValue('Penawaran Pipa');
});
test('manual save creates an offer and confirms revisions immediately',async({page})=>{
  await page.goto('/preview/quick-estimate/?history=1');
  await open(page);
  const history=page.getByRole('region',{name:'Riwayat Estimasi Cepat'});
  await expect(history.getByText('Belum disimpan',{exact:true})).toBeVisible();
  await history.getByRole('button',{name:'💾 Simpan penawaran'}).click();
  await expect(history.getByText('Tersimpan dalam riwayat',{exact:true})).toBeVisible();
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(1);
  await page.getByLabel('Nama customer',{exact:true}).fill('Pelanggan Simpan Manual');
  await history.getByRole('button',{name:'💾 Simpan revisi'}).click();
  await expect(history.getByText('Tersimpan dalam riwayat',{exact:true})).toBeVisible();
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(1);
  await page.reload();
  await open(page);
  await history.getByRole('button',{name:'Buka & edit'}).click();
  await expect(page.getByLabel('Nama customer',{exact:true})).toHaveValue('Pelanggan Simpan Manual');
});
test('a revision from another device cannot be overwritten silently',async({page})=>{
  await page.goto('/preview/quick-estimate/?history=1');
  await open(page);
  const history=page.getByRole('region',{name:'Riwayat Estimasi Cepat'});
  await page.getByLabel('Nama customer',{exact:true}).fill('Draft Perangkat Ini');
  await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  await page.evaluate(() => {
    const key='aclean-quick-estimate-preview-history';
    const rows=JSON.parse(localStorage.getItem(key));
    rows[0].revision += 1;
    rows[0].customer_name='Versi Perangkat Lain';
    rows[0].payload.customer='Versi Perangkat Lain';
    localStorage.setItem(key,JSON.stringify(rows));
  });
  await page.getByLabel('Alamat / lokasi').fill('Revisi yang perlu diselamatkan');
  await expect(history.getByRole('alert')).toContainText('Penawaran telah berubah di perangkat lain');
  await history.getByRole('button',{name:'Simpan revisi sebagai baru'}).click();
  await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  await page.reload();
  await open(page);
  await expect(history.getByText('Versi Perangkat Lain',{exact:true})).toBeVisible();
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(2);
  await history.getByRole('button',{name:'Buka & edit'}).first().click();
  await expect(page.getByLabel('Alamat / lokasi')).toHaveValue('Revisi yang perlu diselamatkan');
});
test('installation offer title follows the selected work type',async({page})=>{
  await open(page);
  for (const [choice,title] of [
    ['Pasang AC Baru','Estimasi Penawaran Pasang AC Baru'],
    ['Bongkar Pasang AC','Estimasi Penawaran Bongkar Pasang AC'],
    ['Bongkar & Pasang Terpisah','Estimasi Penawaran Bongkar & Pasang Terpisah'],
  ]) {
    await page.getByRole('button',{name:choice,exact:true}).click();
    await expect(page.getByText(`⚡ ${title}`,{exact:true})).toBeVisible();
    await expect(page.locator('section').last()).toContainText(title.toLocaleUpperCase('id-ID'));
    await expect(page.locator('section').last()).toContainText(title);
  }
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(page.getByText('⚡ Estimasi Cepat',{exact:true}).last()).toBeVisible();
  await page.getByRole('button',{name:'Pasang & Bongkar Pasang',exact:true}).click();
  await expect(page.getByText('⚡ Estimasi Penawaran Bongkar & Pasang Terpisah',{exact:true})).toBeVisible();
});
test('role guard allows Owner/Admin and revokes access immediately',async({page})=>{
  await open(page);
  for(const role of ['Finance','Teknisi','Supervisor','']) {
    await page.getByLabel('Role simulasi').selectOption(role);
    await expect(page.getByRole('button',{name:'⚡ Estimasi Cepat',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Sparepart',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Jasa Lain',exact:true})).toHaveCount(0);
  }
  await page.getByLabel('Role simulasi').selectOption('Admin');
  await expect(page.getByRole('button',{name:'Sparepart',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Jasa Lain',exact:true})).toBeVisible();
});
test('estimate header shows brand, service line and payment in every category',async({page})=>{
  await open(page);
  for (const category of ['Pasang & Bongkar Pasang','Ganti Instalasi Pipa','Sparepart','Jasa Lain']) {
    await page.getByRole('button',{name:category,exact:true}).click();
    const card=page.locator('section').last();
    await expect(card.getByText('AClean Service',{exact:true})).toHaveCSS('font-size','26px');
    await expect(card.getByText('AClean Service',{exact:true})).toHaveCSS('color','rgb(49, 91, 168)');
    await expect(card.getByText('Profesional Air Conditioning Service',{exact:true})).toBeVisible();
    await expect(card.getByText('Estimasi biaya · 0812-8989-8937 · aclean.id',{exact:true})).toBeVisible();
    await expect(card.getByText('Payment : BCA 8830883011 - Malda Retta',{exact:true})).toBeVisible();
    await expect(card.getByText('BCA 8830883011',{exact:true})).toHaveCSS('font-weight','700');
    await expect(card.getByText('Malda Retta',{exact:true})).toHaveCSS('font-weight','700');
    await expect(card.locator('thead tr')).toHaveCSS('background-color','rgb(239, 242, 250)');
    await expect(card.locator('thead th').first()).toHaveCSS('font-size','13px');
    for (const column of [0,1,2]) await expect(card.locator('thead th').nth(column)).toHaveCSS('border-right-width','1px');
    const total=card.getByText(/^(PERKIRAAN TOTAL|TOTAL PENAWARAN)$/).locator('..');
    await expect(total).toHaveCSS('background-color','rgb(239, 242, 250)');
    await expect(total).toHaveCSS('color','rgb(49, 91, 168)');
  }
});
test('install defaults, cable auto/manual, multi-type and real downloads',async({page}, info)=>{
  await open(page);
  await expect(page.locator('table')).toContainText('400.000');
  await expect(page.getByText('Rp 1.395.000',{exact:true})).toBeVisible();
  await page.getByLabel('Panjang pipa / unit (m)').fill('6');
  await expect(page.getByLabel('Panjang kabel / unit (m)')).toHaveValue('7');
  await page.getByLabel('Panjang kabel / unit (m)').fill('10');
  await page.getByLabel('Panjang pipa / unit (m)').fill('5');
  await expect(page.getByLabel('Panjang kabel / unit (m)')).toHaveValue('10');
  await page.getByRole('button',{name:'Atur otomatis'}).click();
  await expect(page.getByLabel('Panjang kabel / unit (m)')).toHaveValue('6');
  await page.getByRole('button',{name:'＋ Tambah Tipe AC'}).click();
  await expect(page.getByLabel('Ukuran AC (PK)')).toHaveCount(2);
  await page.getByRole('button',{name:'Reset estimasi'}).click();
  await page.getByLabel('Nama customer',{exact:true}).fill('SIMULASI Instalasi');
  await download(page,'PDF',`${info.project.name}-install.pdf`);
  await download(page,'JPEG',`${info.project.name}-install.jpg`);
});
test('three removals and one installation use separate quantities in preview and exports',async({page},info)=>{
  await open(page);
  await page.getByRole('button',{name:'Bongkar & Pasang Terpisah',exact:true}).click();
  await page.getByLabel('QTY bongkar').fill('3');
  await page.getByLabel('QTY pasang').fill('1');
  await page.getByLabel('Jenis pasang').selectOption('reinstall');
  await expect(page.getByText('Rp 1.845.000',{exact:true})).toBeVisible();
  await expect(page.getByRole('row',{name:/Jasa Bongkar Unit AC/})).toContainText('3 unit');
  await expect(page.getByRole('row',{name:/Jasa Pasang Kembali/})).toContainText('1 unit');
  await expect(page.getByRole('row',{name:/Pipa AC/})).toContainText('4 m');
  await download(page,'PDF',`${info.project.name}-3-bongkar-1-pasang.pdf`);
  await download(page,'JPEG',`${info.project.name}-3-bongkar-1-pasang.jpg`);
  await page.getByLabel('QTY pasang').fill('0');
  await expect(page.getByText('Rp 450.000',{exact:true}).last()).toBeVisible();
  await expect(page.getByRole('row',{name:/Pipa AC/})).toHaveCount(0);
  await page.getByLabel('QTY bongkar').fill('0');
  await expect(page.getByRole('button',{name:'⬇ Unduh PDF',exact:true})).toBeDisabled();
  await page.getByLabel('QTY bongkar').fill('3');
  await page.getByLabel('QTY pasang').fill('1');
  await page.getByRole('button',{name:'＋ Tambah Tipe AC'}).click();
  await page.getByLabel('Ukuran AC (PK)').last().selectOption('2.5');
  await page.getByLabel('QTY bongkar').last().fill('1');
  await page.getByLabel('QTY pasang').last().fill('0');
  await expect(page.getByText('Rp 2.045.000',{exact:true})).toBeVisible();
});
test('installation manual items stay separate from AC units and pipe drafts',async({page},info)=>{
  await open(page);
  await page.getByRole('button',{name:'＋ Tambah Item Manual',exact:true}).click();
  await expect(page.getByRole('button',{name:'⬇ Unduh PDF',exact:true})).toBeDisabled();
  await page.getByLabel('Nama item 1',{exact:true}).fill('Pipa drain tambahan');
  const row=page.getByLabel('Nama item 1',{exact:true}).locator('xpath=../..');
  await row.getByLabel('Jumlah',{exact:true}).fill('2.5');
  await row.getByLabel('Satuan',{exact:true}).fill('m');
  await row.getByLabel('Harga satuan (Rp)',{exact:true}).fill('40000');
  await expect(page.getByRole('row',{name:/Pipa drain tambahan/})).toContainText('Rp 100.000');
  await expect(page.locator('tr[data-estimate-group-heading]')).toContainText(['Tipe AC #1','Item Manual']);
  await expect(page.getByText('Rp 1.495.000',{exact:true})).toBeVisible();
  await page.getByLabel('Jumlah unit').fill('3');
  await expect(page.getByText('Rp 4.285.000',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Bongkar Pasang AC',exact:true}).click();
  await expect(page.getByRole('row',{name:/Pipa drain tambahan/})).toContainText('Rp 100.000');
  await page.getByRole('button',{name:'Bongkar & Pasang Terpisah',exact:true}).click();
  await expect(page.getByRole('row',{name:/Pipa drain tambahan/})).toContainText('Rp 100.000');
  await download(page,'PDF',`${info.project.name}-install-manual.pdf`);
  await download(page,'JPEG',`${info.project.name}-install-manual.jpg`);
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(page.getByLabel('Nama item 1',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Pasang & Bongkar Pasang',exact:true}).click();
  await expect(page.getByLabel('Nama item 1',{exact:true})).toHaveValue('Pipa drain tambahan');
  await page.getByRole('button',{name:'Reset estimasi'}).click();
  await expect(page.getByLabel('Nama item 1',{exact:true})).toHaveCount(0);
});
test('custom names identify each AC group in preview and exports',async({page},info)=>{
  await open(page);
  await expect(page.locator('tr[data-estimate-group-heading]')).toContainText(['Tipe AC #1']);
  await page.getByLabel('Nama unit AC #1').fill('Ruang Tamu (AC#1)');
  await page.getByRole('button',{name:'＋ Tambah Tipe AC'}).click();
  await page.getByLabel('Nama unit AC #2').fill('Ruang Living (AC#2)');
  await page.getByLabel('Ukuran AC (PK)').last().selectOption('2');
  await expect(page.getByRole('row',{name:/Jasa Pasang AC Baru.*1 PK.*Ruang Tamu/})).toBeVisible();
  await expect(page.getByRole('row',{name:/Jasa Pasang AC Baru.*2 PK.*Ruang Living/})).toBeVisible();
  const firstWorkRow=page.locator('tbody tr:not([data-estimate-group-heading])').first();
  for (const column of [0,1,2]) await expect(firstWorkRow.locator('td').nth(column)).toHaveCSS('border-right-width','1px');
  await expect(page.locator('tr[data-estimate-group-heading]')).toContainText(['Ruang Tamu (AC#1)','Ruang Living (AC#2)']);
  for (const column of [0,1,2]) await expect(page.locator('tr[data-estimate-group-heading]').first().locator('td').nth(column)).toHaveCSS('border-right-width','1px');
  await expect(page.locator('tr[data-estimate-group-heading]').first()).toHaveCSS('background-color','rgb(234, 244, 255)');
  await expect(page.locator('tr[data-estimate-group-heading]').last()).toHaveCSS('background-color','rgb(220, 236, 255)');
  await page.getByRole('button',{name:'Bongkar & Pasang Terpisah',exact:true}).click();
  await expect(page.getByLabel('Nama unit AC #1')).toHaveValue('Ruang Tamu (AC#1)');
  await expect(page.getByLabel('Nama unit AC #2')).toHaveValue('Ruang Living (AC#2)');
  await expect(page.locator('table tbody')).toContainText('Ruang Tamu (AC#1)');
  await expect(page.locator('table tbody')).toContainText('Ruang Living (AC#2)');
  await download(page,'PDF',`${info.project.name}-named-units.pdf`);
  await download(page,'JPEG',`${info.project.name}-named-units.jpg`);
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(page.locator('tr[data-estimate-group-heading]')).toHaveCount(0);
  await page.getByRole('button',{name:'Pasang & Bongkar Pasang',exact:true}).click();
  await expect(page.getByLabel('Nama unit AC #2')).toHaveValue('Ruang Living (AC#2)');
  await page.getByRole('button',{name:'Hapus tipe',exact:true}).first().click();
  await expect(page.getByLabel('Nama unit AC #1')).toHaveValue('Ruang Living (AC#2)');
  await page.getByRole('button',{name:'Reset estimasi'}).click();
  await expect(page.getByLabel('Nama unit AC #1')).toBeEmpty();
});
test('pipe manual subtotal, invalid export, mode isolation, reset',async({page},info)=>{
  await open(page);
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(page.getByText('Rp 960.000',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'＋ Tambah Item Manual',exact:true}).click();
  await expect(page.getByRole('button',{name:'⬇ Unduh PDF',exact:true})).toBeDisabled();
  await page.getByLabel('Nama item 1',{exact:true}).fill('Pipa drain manual');
  const row=page.getByLabel('Nama item 1',{exact:true}).locator('xpath=../..');
  await row.getByLabel('Jumlah',{exact:true}).fill('2.5');
  await row.getByLabel('Harga satuan (Rp)',{exact:true}).fill('30000');
  await expect(page.getByText('Rp 1.035.000',{exact:true})).toBeVisible();
  await download(page,'PDF',`${info.project.name}-pipe.pdf`);
  await download(page,'JPEG',`${info.project.name}-pipe.jpg`);
  await page.getByRole('button',{name:'Sparepart',exact:true}).click();
  await expect(page.locator('table tbody tr')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'⬇ Unduh JPEG',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(page.getByLabel('Nama item 1',{exact:true})).toHaveValue('Pipa drain manual');
  await page.getByRole('button',{name:'Hapus item 1',exact:true}).click();
  await expect(page.getByText('Rp 960.000',{exact:true})).toBeVisible();
});
test('sparepart final documents, manual terms, zero price and long document',async({page},info)=>{
  await open(page);
  await page.getByRole('button',{name:'Sparepart',exact:true}).click();
  await expect(page.getByLabel('Ketentuan & catatan (opsional)')).toHaveValue(/SYARAT & KETENTUAN PERGANTIAN SPAREPART & SERVICE ACLEAN/);
  await page.getByLabel('Nama customer',{exact:true}).fill('SIMULASI PT Pelanggan & Rekan');
  await add(page,'Kapasitor 35 µF',2,125000);
  await add(page,'Motor fan',1,450000);
  await page.getByLabel('Ketentuan & catatan (opsional)').fill('Garansi sesuai persetujuan tertulis.\nHarga berlaku 7 hari.');
  await expect(page.getByText('Rp 700.000',{exact:true})).toBeVisible();
  await expect(page.getByText('Garansi pekerjaan instalasi:',{exact:false})).toHaveCount(0);
  await download(page,'PDF',`${info.project.name}-sparepart.pdf`);
  await download(page,'JPEG',`${info.project.name}-sparepart.jpg`);
  await add(page,'Bonus sparepart',1,0);
  await expect(page.getByText('Rp 700.000',{exact:true})).toBeVisible();
  for(let i=4;i<=30;i++) await add(page,`Item ${i} - ${'Spesifikasi sparepart panjang '.repeat(5)}`,1,10000);
  await expect(page.getByText('Rp 970.000',{exact:true})).toBeVisible();
  await download(page,'PDF',`${info.project.name}-long.pdf`);
  await download(page,'JPEG',`${info.project.name}-long.jpg`);
  await page.screenshot({path:`${out}/${info.project.name}-long-screen.png`,fullPage:true});
  await page.getByRole('button',{name:'Reset estimasi'}).click();
  await page.getByRole('button',{name:'Sparepart',exact:true}).click();
  await expect(page.locator('table tbody tr')).toHaveCount(0);
  await expect(page.getByLabel('Ketentuan & catatan (opsional)')).toHaveValue(/SYARAT & KETENTUAN PERGANTIAN SPAREPART & SERVICE ACLEAN/);
});
test('jasa lain ducting uses manual pricing, own terms, exports and reset',async({page},info)=>{
  await open(page);
  await page.getByRole('button',{name:'Jasa Lain',exact:true}).click();
  await expect(page.getByLabel('Ketentuan & catatan (opsional)')).toHaveValue(/SYARAT & KETENTUAN UMUM - KATEGORI JASA LAINNYA/);
  await expect(page.getByRole('button',{name:'⬇ Unduh PDF',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'⬇ Unduh JPEG',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'＋ Tambah Jasa Lain',exact:true}).click();
  await expect(page.getByRole('button',{name:'⬇ Unduh PDF',exact:true})).toBeDisabled();
  await page.getByLabel('Nama item 1',{exact:true}).fill('Ducting galvanis');
  const row=page.getByLabel('Nama item 1',{exact:true}).locator('xpath=../..');
  await row.getByLabel('Jumlah',{exact:true}).fill('2.5');
  await row.getByLabel('Satuan',{exact:true}).fill('m');
  await row.getByLabel('Harga satuan (Rp)',{exact:true}).fill('120000');
  await page.getByLabel('Ketentuan & catatan (opsional)').fill('Harga berlaku 14 hari.\nPengerjaan setelah survei.');
  await expect(page.getByRole('cell',{name:'Rp 300.000',exact:true})).toBeVisible();
  await expect(page.locator('section[aria-label="Penawaran Jasa Lain"]')).toBeVisible();
  await expect(page.getByText('TOTAL PENAWARAN',{exact:true})).toBeVisible();
  await download(page,'PDF',`${info.project.name}-jasa-lain.pdf`);
  await download(page,'JPEG',`${info.project.name}-jasa-lain.jpg`);
  await page.getByRole('button',{name:'Sparepart',exact:true}).click();
  await expect(page.locator('table tbody tr')).toHaveCount(0);
  await expect(page.getByLabel('Ketentuan & catatan (opsional)')).toHaveValue(/SYARAT & KETENTUAN PERGANTIAN SPAREPART & SERVICE ACLEAN/);
  await page.getByRole('button',{name:'Jasa Lain',exact:true}).click();
  await expect(page.getByLabel('Nama item 1',{exact:true})).toHaveValue('Ducting galvanis');
  await expect(page.getByLabel('Ketentuan & catatan (opsional)')).toHaveValue('Harga berlaku 14 hari.\nPengerjaan setelah survei.');
  await page.getByRole('button',{name:'Reset estimasi'}).click();
  await page.getByRole('button',{name:'Jasa Lain',exact:true}).click();
  await expect(page.locator('table tbody tr')).toHaveCount(0);
  await expect(page.getByLabel('Ketentuan & catatan (opsional)')).toHaveValue(/SYARAT & KETENTUAN UMUM - KATEGORI JASA LAINNYA/);
});

test('company cleaning estimate supports AC groups, manual items, exports and its own history',async({page},info)=>{
  await page.goto('/preview/quick-estimate/?history=1');
  await open(page);
  await page.getByRole('button',{name:'Jasa Lain',exact:true}).click();
  await page.getByRole('button',{name:'Service Cleaning Perusahaan',exact:true}).click();
  await page.getByLabel('Nama perusahaan / customer').fill('PT Contoh Bersih');
  await expect(page.getByRole('button',{name:'⬇ Unduh PDF',exact:true})).toBeDisabled();
  await page.getByLabel('Nama area cleaning #1').fill('Lantai 2');
  await page.getByLabel('Jumlah unit cleaning #1').fill('8');
  await page.getByLabel('Harga per unit cleaning #1').fill('125000');
  await page.getByRole('button',{name:'＋ Tambah Kelompok AC'}).click();
  await page.getByLabel('Nama area cleaning #2').fill('Ruang Meeting');
  await page.getByLabel('Tipe AC cleaning #2').selectOption('AC Cassette 2–2.5 PK');
  await page.getByLabel('Jenis cleaning #2').selectOption('deep');
  await page.getByLabel('Jumlah unit cleaning #2').fill('2');
  await page.getByLabel('Harga per unit cleaning #2').fill('350000');
  await page.getByRole('button',{name:'＋ Tambah Item Manual'}).click();
  await page.getByLabel('Nama item 1').fill('Transport dan parkir');
  await page.getByLabel('Satuan',{exact:true}).fill('paket');
  await page.getByLabel('Harga satuan (Rp)').fill('150000');
  await expect(page.getByText('Rp 1.850.000',{exact:true})).toBeVisible();
  await expect(page.locator('[data-estimate-group-heading]')).toHaveCount(3);
  await expect(page.getByText('SYARAT & KETENTUAN SERVICE CLEANING AC PERUSAHAAN',{exact:true})).toBeVisible();
  await download(page,'PDF',`${info.project.name}-cleaning-perusahaan.pdf`);
  await download(page,'JPEG',`${info.project.name}-cleaning-perusahaan.jpg`);
  const history=page.getByRole('region',{name:'Riwayat Estimasi Cepat'});
  await expect(history.getByText('Tersimpan otomatis',{exact:true})).toBeVisible();
  await page.reload();
  await open(page);
  await page.getByRole('button',{name:'Jasa Lain',exact:true}).click();
  await page.getByRole('button',{name:'Service Cleaning Perusahaan',exact:true}).click();
  await history.getByRole('button',{name:'Buka & edit'}).click();
  await expect(page.getByLabel('Harga per unit cleaning #2')).toHaveValue('350000');
  await expect(page.getByText('Rp 1.850.000',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Jasa Lain (Umum)',exact:true}).click();
  await expect(history.getByRole('button',{name:'Buka & edit'})).toHaveCount(0);
});

test('pipe Freon QTY changes subtotal and survives a mode switch',async({page})=>{
  await open(page);
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await page.getByLabel('Penambahan Freon AC 0,5–1,5 PK · Rp 500.000',{exact:true}).check();
  await page.getByLabel('QTY Freon Penambahan Freon AC 0,5–1,5 PK').fill('3');
  await expect(page.getByText('Rp 2.460.000',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Sparepart',exact:true}).click();
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  await expect(page.getByLabel('QTY Freon Penambahan Freon AC 0,5–1,5 PK')).toHaveValue('3');
  await expect(page.getByText('Rp 2.460.000',{exact:true})).toBeVisible();
});

test('preset terms appear in preview and export for both manual categories',async({page},info)=>{
  await open(page);
  await page.getByRole('button',{name:'Sparepart',exact:true}).click();
  await add(page,'Kapasitor simulasi',1,125000);
  await expect(page.getByText('SYARAT & KETENTUAN PERGANTIAN SPAREPART & SERVICE ACLEAN',{exact:true})).toBeVisible();
  await download(page,'PDF',`${info.project.name}-sparepart-preset.pdf`);
  await download(page,'JPEG',`${info.project.name}-sparepart-preset.jpg`);
  await page.screenshot({path:`${out}/${info.project.name}-sparepart-preset-screen.png`,fullPage:true});
  await page.getByRole('button',{name:'Jasa Lain',exact:true}).click();
  await page.getByRole('button',{name:'＋ Tambah Jasa Lain',exact:true}).click();
  await page.getByLabel('Nama item 1',{exact:true}).fill('Ducting simulasi');
  await page.getByLabel('Harga satuan (Rp)',{exact:true}).fill('100000');
  await expect(page.getByText('SYARAT & KETENTUAN UMUM - KATEGORI JASA LAINNYA',{exact:true})).toBeVisible();
  await download(page,'PDF',`${info.project.name}-jasa-lain-preset.pdf`);
  await download(page,'JPEG',`${info.project.name}-jasa-lain-preset.jpg`);
});

test('each estimate category shows only its specific terms heading',async({page},info)=>{
  await open(page);
  for (const [button, heading, filename] of [
    [null, 'Ketentuan & catatan pasang AC baru AClean', 'pasang-baru'],
    ['Bongkar Pasang AC', 'Ketentuan & catatan bongkar pasang AClean', 'bongkar-pasang'],
    ['Bongkar & Pasang Terpisah', 'Ketentuan & catatan bongkar & pasang terpisah AClean', 'bongkar-pasang-terpisah'],
    ['Ganti Instalasi Pipa', 'Ketentuan & catatan ganti instalasi pipa AClean', 'ganti-pipa'],
    ['Sparepart', 'SYARAT & KETENTUAN PERGANTIAN SPAREPART & SERVICE ACLEAN'],
    ['Jasa Lain', 'SYARAT & KETENTUAN UMUM - KATEGORI JASA LAINNYA'],
  ]) {
    if (button) await page.getByRole('button',{name:button,exact:true}).click();
    await expect(page.getByText('Ketentuan & catatan',{exact:true})).toHaveCount(0);
    await expect(page.getByText(heading,{exact:true})).toBeVisible();
    if (filename) await download(page,'PDF',`${info.project.name}-${filename}-ketentuan.pdf`);
  }
});

test('large AC and concurrent freon options match public calculation',async({page})=>{
  await open(page);
  await page.getByLabel('Ukuran AC (PK)').selectOption('2.5');
  await expect(page.getByText('Rp 1.855.000',{exact:true})).toBeVisible();
  await page.getByLabel('Penambahan Freon · Rp 1.000.000',{exact:true}).check();
  await page.getByLabel('Kuras Vacum Freon · Rp 1.150.000',{exact:true}).check();
  await expect(page.getByText('Rp 4.005.000',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Bongkar Pasang AC',exact:true}).click();
  await expect(page.getByText('Rp 4.155.000',{exact:true})).toBeVisible();
});
test('mobile pipe controls stay in viewport; negative manual values block exports',async({page})=>{
  await open(page);
  await page.getByRole('button',{name:'Ganti Instalasi Pipa',exact:true}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1)).toBe(true);
  await page.getByRole('button',{name:'Sparepart',exact:true}).click();
  await add(page,'Simulasi invalid',1,-1);
  await expect(page.getByRole('button',{name:'⬇ Unduh PDF',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'⬇ Unduh JPEG',exact:true})).toBeDisabled();
});
