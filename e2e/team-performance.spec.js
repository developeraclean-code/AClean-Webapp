import { test, expect } from '@playwright/test';

test('complete monthly jobs, helper attribution, daily drilldown and shared SLA month', async ({page}) => {
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.clock.install({time:new Date('2026-12-31T16:00:00+07:00')});
  await page.goto('/e2e/fixtures/team-performance.html');
  await expect(page.getByText('Job per anggota — bulanan & harian')).toBeVisible();
  const monthly=page.getByRole('table').filter({has:page.getByRole('columnheader',{name:'Job bulan',exact:true})});
  await expect(monthly.getByRole('row').filter({hasText:'Fikri'}).getByRole('cell').nth(2)).toHaveText('2');
  await expect(monthly.getByRole('row').filter({hasText:'Helper'}).getByRole('cell').nth(2)).toHaveText('2');
  await page.getByLabel('Anggota untuk rincian job harian').selectOption('Helper');
  await page.getByRole('row').filter({has:page.getByRole('cell',{name:'2026-12-29',exact:true})}).locator('summary').click();
  await expect(page.getByText('DEC1 · Fixture A', {exact:false})).toBeVisible();
  await page.getByRole('button',{name:'📊 SLA Tracking',exact:true}).click();
  await expect(page.getByText('2 job bulan ini · 2 sudah lewat jadwal')).toHaveCount(2);
  await page.getByLabel('Bulan performa dan SLA').fill('2026-11');
  await expect(page.getByText('1 job bulan ini · 1 sudah lewat jadwal')).toBeVisible();
  await expect(page.getByText('Belum ada sampel',{exact:false})).not.toHaveCount(0);
  await page.getByRole('button',{name:'👷 Tim & Performa',exact:true}).click();
  await expect(page.getByText('2026-11-01–2026-11-30:',{exact:false})).toBeVisible();
  await expect(monthly.getByRole('row').filter({hasText:'Fikri'}).getByRole('cell').nth(2)).toHaveText('1');
  expect(errors).toEqual([]);
});

test('failed report reads hide partial KPIs and a refresh recovers', async ({page}) => {
  await page.goto('/e2e/fixtures/team-performance.html?fail');
  await expect(page.getByRole('alert')).toContainText('Fixture reports offline');
  await expect(page.getByText('Job per anggota — bulanan & harian')).toHaveCount(0);
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await expect(page.getByText('Job per anggota — bulanan & harian')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
