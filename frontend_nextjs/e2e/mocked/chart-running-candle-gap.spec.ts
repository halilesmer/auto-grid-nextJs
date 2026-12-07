import { DEMO_ID, test, expect } from '../fixtures/test';
import { nowMs } from '../fixtures/mock-worker';

// 1207-C1: the running candle of the formation search is written with `update()`. lightweight-charts compares it with the last row of
// the series, gap slots (whitespace) included, and throws "Cannot update oldest data" when the row is later. A missing range that does
// not start on a candle boundary and reaches into the current hour puts a gap slot after the opening time of the running candle.
// The chart is H1 (a formation timeframe): the candle of the request (`live_from`) stays out of the series, the search adds it.
// Exception to `chartReady(page)` (.claude/rules/tests.md): this test does not click at fixed pixels.
const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=last7`;
const H = 3600;
test.setTimeout(60_000);
// Weekday, market open, two minutes before the hour closes: the missing range below ends at "now" on the broker clock
test.use({ fakeNow: '2026-11-18T12:58:00Z' });
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('grid-robot-formation-sidebar', JSON.stringify({ open: false, tab: 'conditions' }))));

test('Koşan mumdan sonra boşluk yuvası olsa da koşan mum çizilir, grafik hata vermez', { tag: '@FRM-31' }, async ({ page, worker }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const latest = Math.floor((nowMs() / 1000 + worker.state.brokerOffset) / H) * H;
  const candle = (t: number, i: number) => [t, 1 + i * .0001, 1.002 + i * .0001, .999 + i * .0001, 1.001 + i * .0001];
  // H1: closed candles up to the hour before, then the candle of the current hour (`live_from`).
  // M15: fixed candles up to the current quarter: the mock leaves out generated candles in a missing range, fixed ones it keeps,
  // so the search still has its running candle.
  const m15Latest = latest + 3 * 900;
  worker.state.ratesSeries = {
    H1: Array.from({ length: 51 }, (_, i) => candle(latest - (50 - i) * H, i)),
    M15: Array.from({ length: 401 }, (_, i) => candle(m15Latest - (400 - i) * 900, i)),
  };
  worker.state.ratesLive = { H1: latest, M15: m15Latest };
  // Two gap slots on H1: latest - 3000 and latest + 240 (the chart cuts the range at "now", latest + 3480, and splits it evenly)
  worker.state.ratesMissing = [{ from: latest - 3000, to: latest + H, reason: 'unavailable', checked_at: null }];
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.locator('[data-last-price]')).toHaveCount(1);
  expect(Number((await page.locator('[data-last-price]').getAttribute('data-last-price'))!.split(':')[0])).toBe(latest);
  expect(errors).toEqual([]);
});
