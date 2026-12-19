/* The creator journey: campaign pages, Home KPIs, payout and setup, Instagram and Facebook
   connections, invite links and the richer invite page, and the link tools. */
import { expect, test } from './fixtures';

test('Campaigns: live, invited and ended cards, and one page with brief, dates, commission and links', async ({
  page,
}) => {
  test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
  await page.goto('/creator/campaigns');
  for (const name of ['Winter glow', 'Spring reset', 'Summer shine'])
    await expect(page.locator('.m-campCard', { hasText: name })).toBeVisible();
  await page.locator('.m-campCard', { hasText: 'Winter glow' }).click();
  await expect(page).toHaveURL(/\/creator\/campaigns\/winter-glow$/);
  await expect(page.locator('h1')).toHaveText('Winter glow');
  await expect(page.locator('.o-campHead__meta')).toContainText('Oct 6 to Dec 31');
  await expect(page.locator('.m-campBrief')).toContainText('Do');
  await expect(page.locator('.m-campPay')).toContainText('12%');
  await expect(page.locator('.m-campPay')).toContainText('$500');
  await expect(page.locator('.m-linkRow')).toHaveCount(3);
  await expect(page.locator('.m-campPerf')).toContainText('2,410');
});

test('Home: KPI row, next payout and the setup step to fix, above the fold at 1440', async ({ page }) => {
  test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/creator');
  const kpis = page.locator('.m-kpiRow');
  await expect(kpis).toContainText('Last 30 days');
  for (const t of ['Clicks', 'Orders', 'Attributed sales', 'Commission']) await expect(kpis).toContainText(t);
  await expect(page.locator('.m-payout')).toContainText('Dec 19');
  await expect(page.locator('.m-setup')).toContainText('Reconnect Facebook');
  const box = await page.locator('.m-payout').boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(900);
});

test('Accounts: the expired Facebook login reconnects and its Page updates again', async ({ page }) => {
  await page.goto('/creator/accounts');
  const fb = page.locator('.c-login', { hasText: 'Facebook' });
  const pageRow = page.locator('.c-tracked__t tbody tr', { hasText: 'Imani Makes' });
  await expect(fb).toContainText('Expired');
  await expect(pageRow).toContainText(/Stopped [A-Z][a-z]{2} \d+/);
  await fb.getByRole('button', { name: 'Reconnect Facebook' }).click();
  await expect(page.locator('.c-login', { hasText: 'Facebook' })).toContainText('Connected');
  await expect(pageRow).toContainText('Updating');
  await expect(page.locator('.c-accAlert')).toHaveCount(0);
});

test('Accounts: Connect an account offers Instagram or Facebook, and Activity lists the changes', async ({ page }) => {
  await page.goto('/creator/accounts');
  await page.getByRole('button', { name: 'Connect an account' }).click();
  const sheet = page.getByRole('dialog', { name: 'Connect an account' });
  await expect(sheet.locator('.c-connect__choice')).toHaveCount(2);
  await expect(sheet).toContainText('Instagram');
  await expect(sheet).toContainText('Facebook');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Activity' }).click();
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  await expect(page.locator('.c-activity__row').first()).toBeVisible();
});

test('Media: the tiles switch the chart, Add a statistic adds a fourth, and both accounts rank', async ({ page }) => {
  await page.goto('/creator/media');
  await expect(page.locator('.c-stat')).toHaveCount(3);
  await page.getByRole('button', { name: /^Likes/ }).click();
  await expect(page.getByRole('heading', { name: 'Likes per day' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a statistic' }).click();
  await page.locator('.c-addStat__item', { hasText: 'Shares' }).click();
  await expect(page.locator('.c-stat')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Add a statistic' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Shares per day' })).toBeVisible();
  await expect(page.locator('.c-yours__row')).toHaveCount(2);
});

test('Admin: the Connection expired filter, and invite links with usage, Copy and Revoke', async ({ page }) => {
  test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
  await page.goto('/admin/creators');
  await page.locator('select').filter({ hasText: 'Connection expired' }).selectOption('Connection expired');
  await expect(page.locator('table tbody tr:visible')).toHaveCount(3);
  await page.getByRole('button', { name: 'Invite to campaign' }).first().click();
  await page.getByRole('button', { name: 'Invite link' }).click();
  const row = page.locator('.m-inviteLinks__row').first();
  await expect(row).toContainText('4 of 25 used');
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.locator('.m-inviteLinks__row').first()).toContainText('0 of 25 used');
  await page.locator('.m-inviteLinks__row').first().getByRole('button', { name: 'Revoke' }).click();
  await expect(page.locator('.m-inviteLinks__row').first()).toContainText('Revoked');
});

test('Invite page shows dates, brief and retainer before Accept', async ({ page }) => {
  test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
  await page.goto('/invite');
  await expect(page.locator('.m-inviteFacts')).toContainText('Mar 2 to Apr 30');
  await expect(page.locator('.m-inviteCard')).toContainText('What to post');
  await expect(page.locator('.m-inviteRetainer')).toContainText('$250');
});

test('Links: ended campaigns sit under a closed Ended, and a tap shows the full URL', async ({ page }) => {
  await page.goto('/creator/links');
  const ended = page.locator('details.m-endedLinks');
  await expect(ended).not.toHaveAttribute('open', '');
  await expect(page.locator('#summer-shine')).toBeHidden();
  const url = page.locator('.m-linkRow__urlBtn').first();
  await url.click();
  await expect(url).toHaveAttribute('aria-expanded', 'true');
  await expect(url).toContainText('https://www.amazon.com/dp/');
  await expect(page.getByRole('button', { name: /^Share/ }).first()).toBeVisible();
});
