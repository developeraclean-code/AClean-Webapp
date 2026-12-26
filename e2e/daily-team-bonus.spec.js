import {test,expect} from '@playwright/test';
test('group save records the daily amount in the recap and excludes separate freon',async({page})=>{
 await page.goto('/e2e/fixtures/daily-team-bonus.html');
 await expect(page.getByText('Termasuk bonus omzet grup')).toBeVisible();
 await expect(page.getByTestId('rekap')).toContainText('Total 0');
 await page.getByRole('button',{name:'Simpan Bonus Grup'}).click();
 await expect(page.getByText('Bonus grup sudah tercatat', {exact:false})).toBeVisible();
 await expect(page.getByRole('button',{name:'Simpan Bonus Grup'})).toHaveCount(0);
 await expect(page.getByTestId('rekap')).toContainText('Total 50000');
 await expect(page.getByTestId('rekap')).toContainText('Boim: 25000');
 await expect(page.getByTestId('rekap')).toContainText('Mulyadi: 25000');
});

test('shows Rp662.000 as a review estimate and applies it only after selection',async({page})=>{
 await page.goto('/e2e/fixtures/daily-team-bonus.html?estimate');
 await expect(page.getByText('Bonus harian belum dapat dipastikan')).toBeVisible();
 await page.locator('summary').click();
 await expect(page.getByText(/Estimasi Rp 662\.000/)).toBeVisible();
 await expect(page.getByText(/berdasarkan harga beli saat ini, perlu diperiksa/)).toBeVisible();
 await page.getByRole('button',{name:'Gunakan estimasi untuk simulasi'}).click();
 await expect(page.locator('summary')).toContainText('Rp 662.000');
 await expect(page.locator('summary')).toContainText('estimasi harga saat ini · dipilih');
 await expect(page.getByText(/Bersih Rp 1\.128\.000/)).toBeVisible();
});
