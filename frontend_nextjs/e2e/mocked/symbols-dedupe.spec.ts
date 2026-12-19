/**
 * UI-36 (1219-A1.2): the symbol list of an account is fetched once. Several components use useSymbolDetails;
 * each new instance used to clear the global list and fetch it again (5 requests after a menu click).
 */
import { DEMO_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';

const SYMBOLS = new RegExp(`^/api/symbols/${DEMO_ID}$`);

test.describe('UI-36: symbol list is fetched once per account', { tag: '@UI-36' }, () => {
  test('menu click away and back to Chart: no new request when the list is loaded; chart gets bars', async ({ page, worker }) => {
    const nav = page.getByTestId('app-nav');
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`);
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]/);
    await page.waitForTimeout(500);
    const before = worker.callsTo('GET', SYMBOLS).length;
    expect(before).toBeLessThanOrEqual(1);
    await nav.getByRole('link', { name: msg('nav.stats'), exact: true }).click();
    await expect(page.getByTestId('stats-tab')).toBeVisible();
    await nav.getByRole('link', { name: msg('nav.chart'), exact: true }).click();
    await expect(page.getByTestId('chart-page')).toBeVisible();
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]/);
    await page.waitForTimeout(500);
    expect(worker.callsTo('GET', SYMBOLS).length - before).toBe(0);
  });

  test('reload on /chart: at most one request', async ({ page, worker }) => {
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`);
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]/);
    await page.waitForTimeout(500);
    expect(worker.callsTo('GET', SYMBOLS).length).toBeLessThanOrEqual(1);
  });
});
