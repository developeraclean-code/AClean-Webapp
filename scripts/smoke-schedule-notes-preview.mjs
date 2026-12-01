import { chromium } from '@playwright/test';

const origin = process.env.PREVIEW_ORIGIN || 'http://127.0.0.1:3001';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(error.message));

try {
  await page.goto(`${origin}/preview/schedule-notes/index.html`);
  await page.getByText('Autosave bersama aktif').waitFor();
  const team1 = page.getByRole('switch', { name: 'Status Planning Order Team 1 Senin' });
  const team2 = page.getByRole('switch', { name: 'Status Planning Order Team 2 Senin' });
  if (await team1.getAttribute('aria-checked') !== 'false' || await team2.getAttribute('aria-checked') !== 'false') throw new Error('Tim baru harus OFF sampai dikonfirmasi');
  await page.getByText('Teknisi default · Andi (simulasi)').first().waitFor();
  await page.getByText('Teknisi default · Budi (simulasi)').first().waitFor();

  await team1.click();
  await page.getByRole('dialog', { name: /Senin/ }).waitFor();
  if (await page.getByLabel('Teknisi').first().inputValue() !== 'Andi (simulasi)') throw new Error('Team 1 tidak memakai teknisi preset');
  await page.getByRole('button', { name: 'Konfirmasi & ON 1 job' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).last().click();
  if (await team1.getAttribute('aria-checked') !== 'true') throw new Error('Team 1 tidak menjadi ON sesudah konfirmasi');
  if (await team2.getAttribute('aria-checked') !== 'false') throw new Error('Team 2 ikut menjadi ON');

  const team2Note = page.getByLabel('Catatan Senin untuk Team 2');
  await team2Note.fill((await team2Note.inputValue()).replace('No. 7', 'No. 8'));
  await page.getByRole('button', { name: 'Pratinjau Team 2 Senin untuk cek Planning Order' }).click();
  if (await page.getByLabel('Alamat').first().inputValue() !== 'Jl. Mawar No. 8, Jakarta') throw new Error('Perubahan kartu tidak masuk pratinjau');
  await page.getByLabel('Alamat').first().fill('Jl. Mawar No. 9, Jakarta');
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).last().click();
  await page.getByText(/Jl. Mawar No. 9, Jakarta/).first().waitFor();
  await page.waitForFunction(() => {
    const rows = JSON.parse(localStorage.getItem('aclean_schedule_notes_preview_rows_v1') || '[]');
    return rows.some(row => row.group_name === 'Team 2' && Object.values(row.review_rows || {}).some(review => review.address === 'Jl. Mawar No. 9, Jakarta'));
  });
  const secondTab = await context.newPage();
  await secondTab.goto(`${origin}/preview/schedule-notes/index.html`);
  await secondTab.getByText(/Jl. Mawar No. 9, Jakarta/).first().waitFor();
  await secondTab.close();
  await team2.click();
  if (await page.getByLabel('Alamat').first().inputValue() !== 'Jl. Mawar No. 9, Jakarta') throw new Error('Koreksi popup tidak bertahan pada kartu');
  if (await page.getByLabel('Teknisi').first().inputValue() !== 'Budi (simulasi)') throw new Error('Team 2 tidak memakai teknisi preset');
  await page.getByText(/Nomor WA dan tanggal sama:/).waitFor();
  const confirmTeam2 = page.getByRole('button', { name: 'Konfirmasi & ON 1 job' });
  if (!await confirmTeam2.isDisabled()) throw new Error('Order terkait belum diperiksa tetapi ON bisa dijalankan');
  await page.getByRole('checkbox', { name: /Saya sudah memeriksa/ }).check();
  await confirmTeam2.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).last().click();
  if (await team2.getAttribute('aria-checked') !== 'true') throw new Error('Team 2 tidak menjadi ON');

  await team2.click();
  await page.getByRole('dialog', { name: /Cabut Team 2/ }).waitFor();
  await page.getByRole('button', { name: 'Cabut order & jadikan OFF' }).click();
  if (await team2.getAttribute('aria-checked') !== 'false') throw new Error('Team 2 tidak kembali OFF');
  await page.getByRole('button', { name: '＋ Tambah grup tim' }).first().click();
  await page.getByText('Teknisi default · Cici (simulasi)').first().waitFor();
  await page.getByLabel('Catatan Senin untuk Team 3').fill('Jam 15: Pak Deni / 6281234567894 / Repair 1 unit / Jl. Sawo No. 6, Jakarta');
  await page.getByRole('button', { name: 'Pratinjau Team 3 Senin untuk cek Planning Order' }).click();
  if (await page.getByLabel('Teknisi').first().inputValue() !== 'Cici (simulasi)') throw new Error('Team 3 tidak memakai teknisi preset');
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).last().click();
  await page.getByRole('button', { name: /Planning Order/ }).first().click();
  await page.getByText('Ibu Nadia', { exact: true }).waitFor();
  if (await page.getByText('Ibu Rina', { exact: true }).count() !== 1) throw new Error('Order Team 2 masih tampil di Planning Order aktif');
  await page.getByRole('button', { name: 'Tampilkan riwayat batal' }).click();
  if (await page.getByText('Ibu Rina', { exact: true }).count() !== 2) throw new Error('Jejak order batal hilang');
  await page.getByRole('button', { name: 'Sembunyikan riwayat batal' }).click();
  await page.getByRole('button', { name: 'Simulasikan order diproses' }).click();
  await page.getByRole('button', { name: '🗒️ Papan Catatan' }).click();
  await team1.click();
  await page.getByRole('button', { name: 'Cabut order & jadikan OFF' }).click();
  await page.getByText(/OFF gagal: Ada order yang sudah diproses/).waitFor();
  await page.getByRole('button', { name: 'Tetap ON' }).click();
  if (await team1.getAttribute('aria-checked') !== 'true') throw new Error('Order yang diproses tidak boleh OFF');

  await page.getByRole('button', { name: 'Pratinjau Team 1 Selasa untuk cek Planning Order' }).click();
  await page.getByText(/Sudah ada di Planning Order:/).waitFor();
  if (!await page.getByRole('button', { name: 'Konfirmasi & ON 1 job' }).isDisabled()) throw new Error('Order duplikat masih bisa dibuat');
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).last().click();

  await page.reload();
  await page.getByRole('switch', { name: 'Status Planning Order Team 1 Senin' }).waitFor();
  if (await page.getByRole('switch', { name: 'Status Planning Order Team 1 Senin' }).getAttribute('aria-checked') !== 'true') throw new Error('Status ON tidak bertahan sesudah reload');
  await page.getByText(/Jl. Mawar No. 9, Jakarta/).first().waitFor();
  if (!(await page.getByLabel('Catatan Senin untuk Team 2').inputValue()).includes('No. 8')) throw new Error('Catatan asli tertimpa koreksi popup');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Pratinjau Team 2 Senin untuk cek Planning Order' }).waitFor();
  if (pageErrors.length) throw new Error(`Kesalahan browser: ${pageErrors.join('; ')}`);
  console.log('PASS: preset teknisi Team 1–3, koreksi kartu↔popup, ON per tim, OFF PENDING, blokir OFF setelah aktivitas, cek duplikat, riwayat, dan mobile.');
} finally {
  await browser.close();
}
