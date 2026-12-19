import type { Page } from '@playwright/test';
import { expect, signInAs, test } from './fixtures';
import { choose } from './helpers';

async function signIn(page: Page, baseURL: string | undefined, role: 'brand' | 'admin') {
  await signInAs(page.context(), baseURL ?? '', role);
}

/** a compact count ("40.2K", "1.38M") as a number */
function count(text: string): number {
  const m = text.replace(/[+,\s]/g, '').match(/([\d.]+)([KM]?)/);
  if (!m) return NaN;
  return Number(m[1]) * (m[2] === 'M' ? 1e6 : m[2] === 'K' ? 1e3 : 1);
}

test.describe('media', () => {
  test('the brand page loads with its tiles, chart, videos, calendar and ranking', async ({ page, baseURL }) => {
    await signIn(page, baseURL, 'brand');
    await page.goto('/brand/media');
    await expect(page.getByRole('heading', { level: 1, name: 'Media' })).toBeVisible();
    for (const label of ['Views', 'Likes', 'Comments', 'Posts', 'Sales per 1,000 views'])
      await expect(page.locator('.m-mediaKpi__label', { hasText: new RegExp('^' + label + '$') })).toBeVisible();
    await expect(page.locator('.m-mediaKpi__delta').first()).toContainText('vs ');
    await expect(page.locator('.m-mediaStats .m-viewsChart svg rect')).toHaveCount(30);
    await expect(page.locator('.m-mediaCard')).toHaveCount(10);
    await expect(page.locator('.m-postCal__table tbody tr').first()).toBeVisible();
    await expect(page.locator('.m-rank__table tbody tr').first()).toBeVisible();
  });

  test('sorting changes the order', async ({ page, baseURL }) => {
    await signIn(page, baseURL, 'brand');
    await page.goto('/brand/media');
    const views = async () =>
      Promise.all(
        (await page.locator('.m-mediaCard__views strong').all()).map(async (s) => count(await s.innerText())),
      );
    const byViews = await views();
    expect(byViews).toEqual([...byViews].sort((a, b) => b - a));
    const first = await page.locator('.m-mediaCard').first().getAttribute('data-post');
    await choose(page, /^Sort/, 'Newest');
    await expect(page.locator('.m-mediaCard').first()).not.toHaveAttribute('data-post', first!);
    const ages = await page.locator('.m-mediaCard__age').allInnerTexts();
    const days = ages.map((a) => (a === 'today' ? 0 : parseInt(a, 10)));
    expect(days).toEqual([...days].sort((a, b) => a - b));
  });

  test('the video drawer opens from a card and closes with Esc, focus back on the card', async ({ page, baseURL }) => {
    await signIn(page, baseURL, 'brand');
    await page.goto('/brand/media');
    const card = page.locator('.m-mediaCard').first();
    await card.click();
    const drawer = page.locator('dialog.m-mediaDrawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('in the 7 days after posting');
    const open = drawer.getByRole('link', { name: 'Open original post' });
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(open).toHaveAttribute('rel', /noopener/);
    await expect(open).toHaveAttribute('href', /^https:\/\/www\.(instagram|facebook)\.com\//);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(card).toBeFocused();
  });

  test("the Didn't post filter shows only creators with no post in the range", async ({ page, baseURL }) => {
    await signIn(page, baseURL, 'brand');
    await page.goto('/brand/media');
    await page.locator('.m-mediaBar .m-dateBtn__trigger').click();
    await page.locator('.m-mediaBar .m-picker__preset', { hasText: 'Last 7 days' }).click();
    await page.locator('.m-mediaBar .m-picker').getByRole('button', { name: 'Apply' }).click();
    await expect(page.locator('.m-mediaStats .m-viewsChart svg rect')).toHaveCount(7);
    const filter = page.locator('.m-postCal__filter');
    const n = Number((await filter.innerText()).match(/\((\d+)\)/)![1]);
    expect(n).toBeGreaterThan(0);
    await filter.click();
    const rows = page.locator('.m-postCal__table tbody tr');
    await expect(rows).toHaveCount(n);
    for (const text of await rows.allInnerTexts()) expect(text).toContain('Didn’t post');
    await filter.click();
    expect(await rows.count()).toBeGreaterThan(n);
  });

  test('the admin page filters by brand', async ({ page, baseURL }) => {
    await signIn(page, baseURL, 'admin');
    await page.goto('/admin/media');
    await expect(page.locator('.o-pageHead__meta')).toContainText('All brands');
    await choose(page, /^Brand/, 'Northfield Naturals');
    await expect(page.locator('.o-pageHead__meta')).not.toContainText('All brands');
    await page
      .getByRole('combobox', { name: /^Campaign/ })
      .or(page.getByRole('button', { name: /^Campaign/ }))
      .first()
      .click();
    await expect(page.getByRole('option')).toHaveText(['All campaigns', 'Morning routine']);
  });
});

test('Brand > Campaigns: a campaign has a Media tab with its tiles, chart and most viewed videos', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, 'brand');
  await page.goto('/brand/campaigns#winter-glow');
  await page.getByRole('tab', { name: 'Media' }).first().click();
  const panel = page.locator('[id^="p-k"][id$="m"]:visible').first();
  await expect(panel.locator('.c-stat')).toHaveCount(3);
  await expect(panel.getByRole('heading', { name: 'Views per day' })).toBeVisible();
  await expect(panel.locator('.c-campMedia__grid .m-mediaCard')).toHaveCount(5);
  await panel.locator('.c-campMedia__grid .m-mediaCard').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
