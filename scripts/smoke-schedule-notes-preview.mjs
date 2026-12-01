import { chromium } from '@playwright/test';

const origin = process.env.PREVIEW_ORIGIN || 'http://127.0.0.1:3001';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

try {
  await page.goto(`${origin}/preview/schedule-notes/index.html`);
  await page.getByRole('button', { name: '🗒️ Papan Catatan' }).waitFor();
  await page.getByText('Autosave bersama aktif').waitFor();
  await page.getByRole('button', { name: 'Tinjau & konfirmasi tim ini →' }).first().click();
  await page.getByRole('dialog', { name: /Senin/ }).waitFor();
  await page.getByLabel('Teknisi').first().selectOption('Andi (simulasi)');
  const confirm = page.getByRole('button', { name: 'Konfirmasi 1 job ke Planning Order' });
  if (await confirm.isDisabled()) throw new Error('Konfirmasi masih tidak aktif setelah data lengkap');
  await confirm.click();
  await page.getByText('1 Planning Order berhasil dibuat.').waitFor();
  await page.getByRole('button', { name: /Job sudah dibuat · buka Planning Order/ }).click();
  await page.getByText('Ibu Nadia', { exact: true }).waitFor();
  await page.getByText(/DEMO-PLAN-/).waitFor();
  await page.reload();
  await page.getByRole('button', { name: /Planning Order/ }).first().click();
  await page.getByText('Ibu Nadia', { exact: true }).waitFor();
  console.log('PASS: menu, catatan bersama simulasi, konfirmasi, dan hasil Planning Order.');
} finally {
  await browser.close();
}
