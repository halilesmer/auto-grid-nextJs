import { DEMO_ID, test, expect } from '../fixtures/test';
import { nowMs, type MockWorker } from '../fixtures/mock-worker';

// 1207-C1: the running candle of the formation search is written with `update()`. lightweight-charts compares it with the last row of
// the series, gap slots (whitespace) included, and throws "Cannot update oldest data" when the row is later. A missing range that does
// not start on a candle boundary and reaches into the current hour can put a gap slot after the opening time of the running candle.
// The chart is H1 (a formation timeframe): the candle of the request (`live_from`) stays out of the series, the search adds it.
// Exception to `chartReady(page)` (.claude/rules/tests.md): these tests do not click at fixed pixels.
const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=last7`;
const H = 3600;
test.setTimeout(60_000);
// Weekday, market open, two minutes before the hour closes: the missing range below ends at "now" on the broker clock
test.use({ fakeNow: '2026-11-18T12:58:00Z' });
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('grid-robot-formation-sidebar', JSON.stringify({ open: false, tab: 'conditions' }))));

const candle = (t: number, i: number) => [t, 1 + i * .0001, 1.002 + i * .0001, .999 + i * .0001, 1.001 + i * .0001];

/**
 * H1: 50 closed candles up to the hour before, then the candle of the current hour (`live_from`). M15: fixed candles up to the current
 * quarter (the mock leaves out generated candles in a missing range, fixed ones it keeps, so the search still has its running candle).
 * A missing range from `latest - 3000` reaches into the current hour. Without a cut at `live_from` the chart splits it at "now"
 * (latest + 3480) into two slots, `latest - 3000` and `latest + 240`: the second one comes after the opening time of the current candle.
 */
function seriesWithGapInCurrentHour(worker: MockWorker) {
  const latest = Math.floor((nowMs() / 1000 + worker.state.brokerOffset) / H) * H;
  const m15Latest = latest + 3 * 900;
  worker.state.ratesSeries = {
    H1: Array.from({ length: 51 }, (_, i) => candle(latest - (50 - i) * H, i)),
    M15: Array.from({ length: 401 }, (_, i) => candle(m15Latest - (400 - i) * 900, i)),
  };
  worker.state.ratesLive = { H1: latest, M15: m15Latest };
  worker.state.ratesMissing = [{ from: latest - 3000, to: latest + H, reason: 'unavailable', checked_at: null }];
  return latest;
}

test('Koşan mumdan sonra boşluk yuvası olsa da koşan mum çizilir, grafik hata vermez', { tag: '@FRM-31' }, async ({ page, worker }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const latest = seriesWithGapInCurrentHour(worker);
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.locator('[data-last-price]')).toHaveCount(1);
  expect(Number((await page.locator('[data-last-price]').getAttribute('data-last-price'))!.split(':')[0])).toBe(latest);
  expect(errors).toEqual([]);
});

test('Boşluk aralığı içindeki saate uzansa da canlı fiyat canlı mumu çizer', { tag: '@FRM-31' }, async ({ page, worker }) => {
  // 1207-C1.3: the live price effect does not write a candle before the last point of the series, so the gap slot after the opening
  // time of the current candle kept the live candle out of the chart. The chart now cuts the missing ranges at `live_from`.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const latest = seriesWithGapInCurrentHour(worker);
  // The running candle of the search stays out: it would set the series again up to its candle and hide the gap slot
  await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, () => {});
  await page.goto(URL);
  const chart = page.getByTestId('analysis-chart');
  const [lastClosed, , , , lastClose] = candle(latest - H, 49);
  await expect(chart).toHaveAttribute('data-last-bar', `${lastClosed}:${lastClose}`);
  await expect.poll(() => worker.openSockets).toBeGreaterThan(0);
  const price = 1.0065;
  await expect.poll(async () => {
    worker.pushMetrics({ account_id: DEMO_ID, symbol: 'EURUSD', price, market_open: true });
    return chart.getAttribute('data-last-bar');
  }).toBe(`${latest}:${price}`);
  expect(errors).toEqual([]);
});

test('Yayın sonraki saatin mumunu yazıp kesilince aramanın eski koşan mumu grafiği çökertmez', { tag: '@FRM-31' }, async ({ page, worker }) => {
  // 1207-C1, second cause: the stream writes the live candle of the next hour, then stops (`market_open: false` → no live price).
  // The running candle of the search is still the one of the previous hour, before the last row of the series: update() would throw.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const latest = seriesWithGapInCurrentHour(worker);
  worker.state.ratesMissing = [];
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.locator('[data-last-price]')).toHaveCount(1);
  expect(Number((await page.locator('[data-last-price]').getAttribute('data-last-price'))!.split(':')[0])).toBe(latest);
  // From here the search gets no new M15 candles: its running candle stays the one of this hour
  await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, () => {});
  const chart = page.getByTestId('analysis-chart');
  await expect.poll(() => worker.openSockets).toBeGreaterThan(0);
  const push = (price: number, open = true) => worker.pushMetrics({ account_id: DEMO_ID, symbol: 'EURUSD', price, market_open: open });
  await expect.poll(async () => { push(1.0061); return chart.getAttribute('data-last-bar'); }).toBe(`${latest}:1.0061`);
  // Three minutes later on the page clock: the next hour has started, the stream writes its candle
  await page.clock.fastForward('03:00');
  await expect.poll(async () => { push(1.0062); return chart.getAttribute('data-last-bar'); }).toBe(`${latest + H}:1.0062`);
  // The stream stops: the running candle of the search (previous hour) comes back
  push(1.0062, false);
  await expect(page.locator('[data-last-price]')).toHaveAttribute('data-last-price', new RegExp(`^${latest}:`));
  await expect(page.getByTestId('chart-page')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Saat dönümünden sonra gelen kuyruk yenilemesi canlı mumu silmez', { tag: '@FRM-31' }, async ({ page, worker }) => {
  // 1214-A14.1: `fastForward` fires the 60 s tail refresh of the H1 candles. The worker still names the candle of the previous hour as
  // running (`live_from` = latest), so the series ends at `latest - H`. When the refresh arrives after the stream wrote the candle of the
  // next hour, the chart did not draw a live candle again (`data-last-bar` stayed at `latest - H`). Here the refresh is held until then.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const latest = seriesWithGapInCurrentHour(worker);
  worker.state.ratesMissing = [];
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, () => {});
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const isTail = (url: string) => /timeframe=H1/.test(url) && new globalThis.URL(url).searchParams.get('from') === String(latest);
  let held = 0;
  await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=H1/, async (route) => {
    if (isTail(route.request().url())) { held += 1; await released; }
    await route.fallback();
  });
  const chart = page.getByTestId('analysis-chart');
  await expect.poll(() => worker.openSockets).toBeGreaterThan(0);
  const push = (price: number) => worker.pushMetrics({ account_id: DEMO_ID, symbol: 'EURUSD', price, market_open: true });
  await expect.poll(async () => { push(1.0061); return chart.getAttribute('data-last-bar'); }).toBe(`${latest}:1.0061`);
  await page.clock.fastForward('03:00');
  await expect.poll(() => held).toBe(1);
  await expect.poll(async () => { push(1.0062); return chart.getAttribute('data-last-bar'); }).toBe(`${latest + H}:1.0062`);
  // The chart sets the series again with the refreshed data and writes its last closed candle to `data-last-bar`, the live price effect
  // can overwrite it in the same commit: record each value (the old value of each change, then the current one)
  await chart.evaluate((el) => {
    const seen: string[] = [];
    (window as unknown as { lastBars: string[] }).lastBars = seen;
    new MutationObserver((changes) => {
      for (const c of changes) seen.push(c.oldValue ?? '');
      seen.push(el.getAttribute('data-last-bar') ?? '');
    }).observe(el, { attributeFilter: ['data-last-bar'], attributeOldValue: true });
  });
  release();
  const [lastClosed, , , , lastClose] = candle(latest - H, 49);
  await expect.poll(() => page.evaluate(() => (window as unknown as { lastBars: string[] }).lastBars)).toContain(`${lastClosed}:${lastClose}`);
  await expect.poll(async () => { push(1.0063); return chart.getAttribute('data-last-bar'); }).toBe(`${latest + H}:1.0063`);
  expect(errors).toEqual([]);
});
