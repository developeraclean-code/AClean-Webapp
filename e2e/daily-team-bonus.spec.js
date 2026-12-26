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
