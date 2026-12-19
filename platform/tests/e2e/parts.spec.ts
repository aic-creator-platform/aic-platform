import { expect, test } from './fixtures';
import { choose, rangeDay } from './helpers';

/* Shared parts: the date picker, readable charts, tables, clean CSV,
   info tips and the cohort heatmap. */
test.describe('shared parts', () => {
  test('the date picker applies a preset and names the comparison', async ({ page }) => {
    await page.goto('/admin/analytics');
    const trigger = page.locator('.m-dateBtn__trigger');
    await expect(trigger).toContainText('Last 30 days');
    await expect(page.locator('.m-rangeKpi__meta').first()).toContainText(`vs ${rangeDay(59)} to ${rangeDay(30)}`);
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Date range' });
    await dialog.getByRole('button', { name: /Last month/ }).click();
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await expect(trigger).toContainText('Nov 1 to Nov 30');
    await expect(page.locator('.m-rangeKpi__meta').first()).toContainText('vs Oct 2 to Oct 31');
  });

  test('a custom range picks two days with the keyboard, and Escape closes', async ({ page }) => {
    await page.goto('/admin/analytics');
    const trigger = page.locator('.m-dateBtn__trigger');
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Date range' });
    await dialog.getByRole('button', { name: /Monday, November 9, 2026/ }).click();
    await dialog.getByRole('button', { name: /Sunday, November 15, 2026/ }).click();
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await expect(trigger).toContainText('Nov 9 to Nov 15');
    await trigger.click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('analytics bars carry an axis, value labels and an exact tip', async ({ page }) => {
    test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
    await page.goto('/admin/analytics');
    const chart = page.locator('.m-bars').first();
    await expect(chart.locator('.m-bars__y span').first()).toBeVisible();
    await expect(chart.locator('.m-bars__val').first()).toHaveText('$18K');
    await chart.locator('.m-bars__col').first().hover();
    await expect(chart.locator('.m-bars__tip')).toContainText('$18,406.30');
  });

  test('cohort cells are shaded by value', async ({ page }) => {
    await page.goto('/admin/analytics#cohorts');
    await page.getByRole('tab', { name: 'Cohorts' }).click();
    await expect(page.locator('td.-heat').first()).toBeVisible();
  });

  test('brand creators export every row as clean CSV', async ({ page }) => {
    test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
    await page.goto('/brand/creators');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    const text = await (
      await download.createReadStream()
    )
      .toArray()
      .then((chunks) => Buffer.concat(chunks).toString('utf8'));
    const lines = text.split('\r\n');
    expect(lines).toHaveLength(39);
    expect(lines[1]).toContain('5495.16');
    expect(lines[1]).not.toContain('$');
    expect(lines[1]).toContain('"flat,flat,up,down,up,up"');
  });

  test('tracking links filter by creator', async ({ page }) => {
    await page.goto('/brand/links');
    await choose(page, /^Creator/, 'Imani Brooks');
    const rows = page.locator('tbody tr:visible');
    await expect(rows.first()).toContainText('Imani Brooks');
    for (const t of await rows.allInnerTexts()) expect(t).toContain('Imani Brooks');
  });

  test('a KPI label has an info tip', async ({ page }) => {
    await page.goto('/admin/analytics');
    const tip = page.getByRole('button', { name: 'About Sales' });
    await tip.focus();
    await expect(page.getByRole('tooltip').first()).toBeVisible();
  });
});
