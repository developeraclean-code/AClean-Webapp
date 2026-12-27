import { chromium, webkit, expect } from '@playwright/test';
import fs from 'node:fs/promises';
const base = process.env.UI_PREVIEW_URL || 'http://127.0.0.1:4181';
const output = 'deliverables/ui-adjustments-2026-12-27';
await fs.mkdir(output, { recursive: true });
const results = [];
for (const [engine, type] of Object.entries({ chromium, webkit })) {
  const browser = await type.launch();
  try {
    for (const role of ['Admin', 'Owner']) for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`${base}/?menu=schedule-notes&role=${role}`);
      await expect(page.locator('.keep-card')).toHaveCount(3);
      const cards = await page.locator('.keep-card').evaluateAll(items => items.map(card => {
        const height = element => element.getBoundingClientRect().height;
        return { height: height(card), content: height(card.querySelector('.keep-card-content')), footer: height(card.querySelector('.keep-card-footer')) };
      }));
      for (const card of cards) {
        expect(card.height).toBeLessThan(450);
        expect(Math.abs(card.height - card.content - card.footer - 2)).toBeLessThan(3);
      }
      await page.getByRole('button', { name: 'Buka Jadwal panjang tim contoh', exact: true }).click();
      const lastDay = page.locator('.keep-editor textarea[aria-label="Catatan Sabtu"]');
      // The card clips its preview only; the full weekly text remains in the editor.
      await expect(lastDay).toHaveValue(/Pekerjaan contoh 15/);
      await page.getByRole('button', { name: 'Selesai', exact: true }).click();
      await page.screenshot({ path: `${output}/${engine}-${role}-notes-${width}.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.goto(`${base}/?menu=invoice&role=${role}`);
      const group = page.getByRole('group', { name: 'Status invoice', exact: true });
      await expect(group.getByRole('button')).toHaveCount(9);
      await expect(page.locator('select[aria-label="Status invoice"]')).toHaveCount(0);
      for (const button of await group.getByRole('button').all()) {
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(group.locator('[aria-pressed="true"]')).toHaveCount(1);
      }
      await group.getByRole('button', { name: /^UNPAID/ }).click();
      await expect(page.locator('.workspace-content')).toContainText('DEMO-INV-2');
      await expect(page.locator('.workspace-content')).not.toContainText('DEMO-INV-1');
      await page.getByRole('button', { name: 'Reset filter', exact: true }).click();
      await expect(group.getByRole('button', { name: /^Semua/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.workspace-content')).toContainText('DEMO-INV-1');
      await page.screenshot({ path: `${output}/${engine}-${role}-invoice-${width}.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]);
      results.push({ engine, role, width, cards, passed: true });
      await page.close();
    }
  } finally { await browser.close(); }
}
await fs.writeFile(`${output}/checks.json`, JSON.stringify(results, null, 2) + '\n');
console.log(`PASS: ${results.length} browser/role/viewport combinations, notes sizing and all invoice status buttons.`);
