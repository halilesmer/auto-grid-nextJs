/**
 * UI-35 (1219-A1.1): the first open of the app in a tab shows the chart page; after that the dashboard menu opens the dashboard.
 */
import { DEMO_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';

test.use({ firstOpen: true });

test.describe('UI-35: first open shows the chart', { tag: '@UI-35' }, () => {
  test('/ in a fresh tab goes to /chart; the dashboard menu then stays on /', async ({ page, worker }) => {
    void worker;
    await page.goto('/');
    await expect(page).toHaveURL(/\/chart(\?|$)/);
    await page.getByRole('link', { name: msg('nav.dashboard'), exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    // No second redirect: the tab is already opened
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/$/);
    await page.reload();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/$/);
  });

  test('a first page other than / stays; / opened later is the dashboard', async ({ page, worker }) => {
    void worker;
    await page.goto('/backtest');
    await expect(page).toHaveURL(/\/backtest/);
    await page.getByRole('link', { name: msg('nav.dashboard'), exact: true }).click();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/$/);
  });

  test('/ with a query stays on the dashboard', async ({ page, worker }) => {
    void worker;
    await page.goto(`/?account=${DEMO_ID}`);
    await page.waitForTimeout(500);
    expect(new URL(page.url()).pathname).toBe('/');
  });
});
