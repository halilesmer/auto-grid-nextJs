/**
 * UI-37 (1219-A1.5): the candle request of the chart does not wait for an animation frame.
 * OneChart used a requestAnimationFrame gate (`ready`) so that no request used the symbol list of the previous account.
 * On the first click on "Grafik" the browser drew no frame for about 1 s, and the candle request waited.
 * Now OneChart checks that the list in the store belongs to this account (`symbolsAccount`), not a frame.
 * Limit of the account-change test: it also passed with the gate removed and no check, because the candle request
 * also waits for the broker clock of the new account (`clockReady`). It guards the behaviour; it does not prove the check.
 */
import type { Page, Request } from '@playwright/test';
import { DEMO_ID, LIVE_ID, expect, makeZone, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';

const ratesOf = (account: string, symbol: string) => (r: Request) => {
  const url = new URL(r.url());
  return r.method() === 'GET' && url.pathname === `/api/market/${account}/rates` && url.searchParams.get('symbol') === symbol;
};

const accountSelect = (page: Page) => page.getByRole('combobox', { name: msg('account.select.aria') });

test.describe('UI-37: chart candles do not wait for a frame', { tag: '@UI-37' }, () => {
  test('no animation frame: the candle request is still sent', async ({ page, worker }) => {
    void worker;
    // Hold every requestAnimationFrame callback, as a browser does that draws no frame
    await page.addInitScript(() => {
      const held: FrameRequestCallback[] = [];
      (window as unknown as { __heldFrames: FrameRequestCallback[] }).__heldFrames = held;
      window.requestAnimationFrame = (cb: FrameRequestCallback) => held.push(cb);
      window.cancelAnimationFrame = () => {};
    });
    const candles = page.waitForRequest(ratesOf(DEMO_ID, 'EURUSD'), { timeout: 8000 });
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`);
    await candles;
  });

  test('account change: no candle request with the symbol list of the previous account', async ({ page, worker }) => {
    // The new account has a setup on XAUUSD, but its broker list has no XAUUSD
    worker.setZones(LIVE_ID, [makeZone({ symbol: 'XAUUSD' })]);
    worker.state.symbolsByAccount[LIVE_ID] = worker.state.symbols.filter((s) => s.name === 'EURUSD');
    await page.goto(`/chart?account=${DEMO_ID}&symbol=XAUUSD&tf=H1&range=7d`);
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]/);

    const stale: string[] = [];
    page.on('request', (r) => {
      if (ratesOf(LIVE_ID, 'XAUUSD')(r)) stale.push(r.url());
    });
    const liveList = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/symbols/${LIVE_ID}`);
    await accountSelect(page).click();
    const listId = await accountSelect(page).getAttribute('aria-controls');
    await page.locator(`[id="${listId}"]`).getByRole('option').filter({ hasText: `(${LIVE_ID})` }).click();
    await liveList;
    await expect(page).toHaveURL(new RegExp(`[?&]account=${LIVE_ID}(&|$)`));
    await page.waitForTimeout(1000);
    expect(stale).toEqual([]);
  });
});
