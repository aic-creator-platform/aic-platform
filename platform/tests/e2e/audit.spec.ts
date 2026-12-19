import { expect, test } from './fixtures';
import { choose } from './helpers';

/* the audit trail. A commission rate change shows the old and new value, who made it and when; the filters
   narrow the rows; a brand's Activity tab lists only that brand's events. */

test('the audit log shows a commission rate change with old and new value, the actor and the time', async ({
  page,
}) => {
  test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
  await page.goto('/admin/audit');
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
  const row = page
    .locator('.m-audit__row')
    .filter({ hasText: 'Rate changed' })
    .filter({ hasText: 'Imani Brooks, ManyChat' });
  await expect(row).toHaveCount(1);
  await expect(row.locator('.m-audit__before')).toHaveText('10%');
  await expect(row.locator('.m-audit__after')).toHaveText('12%');
  await expect(row.locator('.m-audit__who')).toContainText('Owen Marchetti');
  await expect(row.locator('.m-audit__who')).toContainText('owen@aic.example');
  await expect(row.locator('time')).toHaveAttribute('datetime', /^2026-11-02T09:30/);
  await expect(row.locator('time')).toHaveText('Nov 2, 9:30 am');
});

test('filtering by target type shows only commission rule rows, and Clear filters brings every row back', async ({
  page,
}) => {
  await page.goto('/admin/audit');
  const rows = page.locator('.m-audit__row');
  const all = await rows.count();
  expect(all).toBeGreaterThan(30);
  await choose(page, /Target type/, 'Commission rule');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(all);
  for (let i = 0; i < count; i++) {
    await expect(rows.nth(i)).toHaveAttribute('data-type', 'Commission rule');
    await expect(rows.nth(i).locator('.m-audit__before')).toBeVisible();
    await expect(rows.nth(i).locator('.m-audit__after')).toBeVisible();
  }
  await expect(page.locator('.m-audit__count')).toHaveText(count + ' of ' + all + ' events');
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  await expect(rows).toHaveCount(all);
});

test("the brand's Activity tab lists only Haverly Skin events", async ({ page }) => {
  await page.goto('/brand/settings');
  await page.getByRole('tab', { name: 'Activity' }).click();
  const panel = page.locator('#sp-act');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Changes to Haverly Skin's links, rates, statements, reports and connections.");
  const rows = panel.locator('.m-audit__row');
  const count = await rows.count();
  expect(count).toBeGreaterThan(10);
  for (let i = 0; i < count; i++) {
    await expect(rows.nth(i)).toHaveAttribute('data-brand', 'Haverly Skin');
  }
  await expect(panel).not.toContainText('Northfield Naturals');
  await expect(panel).not.toContainText('Tidewell Fitness');
  await expect(panel).not.toContainText('AIC-PAY-2611-B');
});
