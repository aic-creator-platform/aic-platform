import { expect, test } from './fixtures';

test.describe('tables', () => {
  test('a header sorts the rows both ways', async ({ page }) => {
    await page.goto('/brand/creators');
    const th = page.locator('th').nth(4);
    const firstRow = page.locator('tbody tr:visible').first();
    const before = await firstRow.innerText();
    await th.getByRole('button').click();
    await expect(th).toHaveAttribute('aria-sort', 'descending');
    const desc = await firstRow.innerText();
    await th.getByRole('button').click();
    await expect(th).toHaveAttribute('aria-sort', 'ascending');
    const asc = await firstRow.innerText();
    expect(desc).not.toBe(asc);
    expect([desc, asc]).not.toEqual([before, before]);
    await expect(page.locator('th[aria-sort="descending"], th[aria-sort="ascending"]')).toHaveCount(1);
  });

  test('the search field filters, and Clear filters brings the rows back', async ({ page }) => {
    await page.goto('/brand/creators');
    const search = page.locator('main input[type="search"]');
    await search.fill('sadie');
    await expect(page.locator('tbody tr:visible')).toHaveCount(1);
    await expect(page.locator('tbody tr:visible')).toContainText('Sadie Quinn');
    await search.fill('nobody-at-all');
    await expect(page.locator('tbody tr:visible')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).filter({ visible: true }).first().click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(page.locator('tbody tr:visible')).toHaveCount(20);
  });

  test('chips filter by status, and pressing the pressed chip again shows all', async ({ page }) => {
    await page.goto('/admin/campaigns');
    const all = await page.locator('tbody tr:visible').count();
    const ended = page.locator('.a-chip', { hasText: 'Ended' });
    await ended.click();
    await expect(ended).toHaveAttribute('aria-pressed', 'true');
    const n = await page.locator('tbody tr:visible').count();
    expect(n).toBeLessThan(all);
    for (const row of await page.locator('tbody tr:visible').all()) await expect(row).toContainText('Ended');
    await ended.click();
    await expect(page.locator('tbody tr:visible')).toHaveCount(all);
  });

  test('pagination moves between pages and ?page=2 opens the second', async ({ page }) => {
    await page.goto('/brand/creators');
    const next = page.getByRole('button', { name: /Next/ });
    const prev = page.getByRole('button', { name: /Previous/ });
    await expect(prev).toBeDisabled();
    await next.click();
    await expect(page.getByText('21 to 38 of 38')).toBeVisible();
    await expect(next).toBeDisabled();
    await expect(prev).toBeFocused();
    await prev.click();
    await expect(page.getByText('1 to 20 of 38')).toBeVisible();
    await page.goto('/brand/creators?page=2');
    await expect(page.getByText('21 to 38 of 38')).toBeVisible();
  });

  test('?status= presses its chip, and the filters stay with their own tables', async ({ page }) => {
    test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
    await page.goto('/admin/statements?month=2026-10&status=Approved');
    await expect(page.locator('.a-chip', { hasText: 'Approved' }).filter({ visible: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    for (const row of await page.locator('tbody tr:visible').all()) await expect(row).toContainText('Approved');
    await page.getByRole('tab', { name: 'Reconciliation' }).click();
    await expect(page.locator('#p-re .m-recon__row:not(.-head)').first()).toBeVisible();
  });

  test('bulk select counts the picks and Approve updates their pills', async ({ page }) => {
    test.fixme(true, 'Written for the old demo data; rewrite against the e2e seed');
    await page.goto('/admin/statements');
    const rows = page.locator('tbody tr:visible');
    await rows.nth(0).locator('input[type="checkbox"]').check();
    await rows.nth(1).locator('input[type="checkbox"]').check();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Approve selected' }).click();
    await expect(rows.nth(0).locator('.a-status')).toHaveText('Approved');
    await expect(rows.nth(1).locator('.a-status')).toHaveText('Approved');
    await expect(page.getByText('2 selected')).toBeHidden();
  });
});

test.describe('side sheet', () => {
  test('a row opens its sheet, Esc closes it and focus returns', async ({ page }) => {
    await page.goto('/brand/creators');
    const name = page.locator('tbody tr').first().locator('.m-table__link');
    const who = await name.innerText();
    await name.click();
    const sheet = page.locator('dialog.m-rowSheet[open]');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('aria-label', `Details for ${who}`);
    await expect(sheet.locator('.m-rowSheet__name')).toHaveText(who);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(name).toBeFocused();
  });

  test('the creator Copy a link sheet copies and returns focus', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/creator');
    const opener = page.getByRole('button', { name: /Copy a link/ });
    await opener.click();
    const sheet = page.locator('dialog.m-linkSheet');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: /Copy/ }).first().click();
    await expect(sheet.getByRole('button', { name: /Copied/ }).first()).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^https:\/\/www\.amazon\.com\//);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();
  });
});

test.describe('dialog', () => {
  test('opens, keeps focus inside, closes on Esc and returns focus', async ({ page }) => {
    await page.goto('/admin/brands');
    const opener = page.getByRole('button', { name: 'Add brand', exact: true });
    await opener.click();
    const dialog = page.locator('dialog#add-brand');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('input').first()).toBeFocused();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('dialog#add-brand'))).toBe(true);
    }
    await dialog.locator('.m-dialog__foot .a-button.-primary').click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.a-field__error').first()).not.toBeEmpty();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('a hash that names a dialog opens it', async ({ page }) => {
    await page.goto('/admin/brands#add-brand');
    await expect(page.locator('dialog#add-brand')).toBeVisible();
  });
});

test.describe('copy and export', () => {
  test('copying a tracking link puts it on the clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/brand/links');
    await page.locator('tbody tr').first().locator('.m-table__copy').click();
    await expect(page.locator('.m-toast')).toHaveText(/link copied$/);
    // exactly the link as it was made: nothing added, or its sales would go to another tag
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^https:\/\/www\.amazon\.com\/dp\/\w{10}\?maas=.*&aa_creativeid=\w+$/);
    expect(copied).toBe(await page.locator('tbody tr').first().locator('.m-table__url').getAttribute('title'));
  });

  test('Share report copies the page link', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/brand');
    await page.getByRole('button', { name: 'Share report' }).click();
    await expect(page.locator('.m-toast')).toHaveText('Report link copied.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      // its days are written out, so it shows the same figures whenever it is opened
      /\/brand\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/,
    );
  });

  test('Export CSV on the overview downloads the days with their header', async ({ page }) => {
    await page.goto('/brand');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
    expect(text.split('\r\n')[0]).toBe('Date,Clicks,Detail page views,Add to carts,Purchases,Units sold,Sales,Status');
    expect(text.split('\r\n')).toHaveLength(31);
    await expect(page.locator('.m-toast')).toHaveText('Your CSV is downloading.');
  });

  test('a CSV export card downloads the chosen data', async ({ page }) => {
    await page.goto('/admin/reports');
    await page.locator('input[value="statements"]').check();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.m-csv').getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(
      /^aic-all-brands-statements-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
    expect(text.split('\r\n')[0]).toMatch(/^"?Month"?,"?Creator"?,"?Brand"?,/);
  });
});
