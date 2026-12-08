import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.goto('/e2e/fixtures/maintenance-reliability.html');
});

test('ringkasan gagal tidak tampil sebagai kondisi baik', async ({ page }) => {
  await expect(page.getByText('Ringkasan tidak tersedia')).toBeVisible();
  await expect(page.getByText('Data perlu dilengkapi / diperiksa', { exact: false })).toBeVisible();
  await expect(page.getByText('Tidak Ada Indikator Masalah', { exact: false })).toHaveCount(0);
});

test('CSV dengan koma di lokasi tidak menggeser kolom', async ({ page }) => {
  await page.getByRole('button', { name: 'Impor' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'units.csv', mimeType: 'text/csv', buffer: Buffer.from('unit_code,location,brand,ac_type,capacity_pk\nAC01,"Lantai 1, Barat",Daikin,split,1\n') });
  await expect(page.getByRole('cell', { name: 'Lantai 1, Barat' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Daikin' })).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 Unit' }).click();
  await expect(page.getByRole('status')).toContainText('1 unit berhasil diimport');
});

test('foto gagal mencegah simpan sampai berhasil dicoba ulang', async ({ page }) => {
  await page.getByRole('button', { name: 'Foto', exact: true }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'unit.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fake-image') });
  await expect(page.getByRole('alert')).toContainText('unit.jpg');
  await expect(page.getByRole('button', { name: 'Simpan', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Coba ulang foto gagal' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Simpan', exact: true })).toBeEnabled();
});


test('riwayat kosong dapat dicatat ulang melalui Cek Link', async ({ page }) => {
  await page.getByRole('button', { name: 'Cek link' }).click();
  await expect(page.getByText('JOB-FIXTURE', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Catat riwayat' }).click();
  await expect(page.getByRole('status')).toContainText('1 riwayat unit tersimpan');
});
