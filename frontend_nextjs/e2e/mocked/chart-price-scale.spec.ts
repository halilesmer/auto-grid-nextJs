import { DEMO_ID, test, expect } from '../fixtures/test';
import type { Page } from '@playwright/test';
import { msg } from '../fixtures/i18n';
import { chartReady } from '../fixtures/chart-ready';
import { noPriceClock } from '../fixtures/no-price-clock';

// UI-30: a dragged price axis and vertically moved candles stay after the mouse is released and after the chart updates.
// The mock candles and the formation drawings on them follow the clock. At some hours and dates a formation sits where the second drag of the
// second test starts (the chart drawing manager takes that drag, so the price axis stays). A fixed clock gives the same chart on every run (UI-30).
test.use({ fakeNow: '2026-11-13T11:00:00Z' });
// The test compares axis images. The clock in the price label (ANA-28) changes the image every second, so it is off here.
test.beforeEach(({ page }) => noPriceClock(page));
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('grid-robot-formation-sidebar', JSON.stringify({ open: false, tab: 'conditions' }))));

/** The canvases of the right price axis (last cell of the first lightweight-charts table row) as data URLs */
const axis = (page: Page) => page.getByTestId('analysis-chart').evaluate(host => {
  const cells = [...(host.querySelector('table tr')?.querySelectorAll('td') ?? [])];
  return [...(cells[cells.length - 1]?.querySelectorAll('canvas') ?? [])].map(c => (c as HTMLCanvasElement).toDataURL()).join('|');
});

/** Axis image with the mouse off the chart, so no crosshair label is drawn on it */
async function still(page: Page) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(300);
  return axis(page);
}

/**
 * A y on the candles where the topmost element is a chart canvas. Overlays on top of the chart (hit areas of formation
 * lines, labels) take the press, so the chart would not see the drag. Where the lines are depends on the candles, and
 * the mock draws them from the clock.
 */
const freeY = (page: Page, x: number, fromY: number, toY: number) => page.evaluate(([px, a, b]) => {
  for (let y = a; y < b; y += 4) {
    if ([-10, 0, 10].every(dx => document.elementFromPoint(px + dx, y) instanceof HTMLCanvasElement)) return y;
  }
  return null;
}, [x, fromY, toY]);

/** Re-runs the chart's appearance effect without a visible change (cursor preference); every new candle does the same */
async function refresh(page: Page, mode: 'arrow' | 'crosshair') {
  await page.getByRole('button', { name: msg('cw.rail.cursor') }).click();
  await page.getByRole('button', { name: msg(`cw.rail.${mode}`), exact: true }).click();
  await page.waitForTimeout(400);
}

async function drag(page: Page, x: number, y: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 12 });
  await page.mouse.up();
}

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=last7&form=ABCD`);
  const chart = page.getByTestId('analysis-chart');
  await expect(chart).toBeVisible();
  // Until 1206-A16 the end of the formation search (about 2 s on a CI runner) changed the scale, so `before` had to come after it (journal
  // 2026-11-23-ui30-scan-race). Now the search does not change the scale, and `chartReady` does not wait for it; the test measures the scale at rest.
  await chartReady(page);
  // The formation of this page (a forming double top) puts its entry price on the price axis when the search ends (1208-A3). The tests compare axis
  // images, so they start after that; otherwise the label arrives between two images
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('formation-d-arrow')).toBeAttached();
  // Wait until the candles are drawn and the axis no longer changes
  let previous = '';
  await expect.poll(async () => { const now = await still(page); const same = now === previous && now.length > 0; previous = now; return same; }, { intervals: [300] }).toBe(true);
  return (await chart.boundingBox())!;
}

test('Fiyat ekseni sürüklenince yeni ölçek bırakınca ve güncellemede kalır', { tag: '@UI-30' }, async ({ page, worker }) => {
  void worker;
  const box = await open(page);
  const before = await still(page);
  // The right price axis is the last ~60 px of the chart
  await drag(page, box.x + box.width - 25, box.y + box.height * 0.3, 80);
  const released = await still(page);
  expect(released).not.toBe(before);
  await refresh(page, 'arrow');
  expect(await still(page)).toBe(released);
});

test('Mumlar dikey sürüklenir ve yerinde kalır; görünümü sıfırla otomatik ölçeğe döner', { tag: '@UI-30' }, async ({ page, worker }) => {
  void worker;
  const box = await open(page);
  const fit = page.getByRole('button', { name: msg('cw.fit') }).first();
  await fit.click();
  const before = await still(page);
  const x = box.x + box.width * 0.5;
  // The price pane is the upper half of the chart (the oscillator panes start at about 0.53)
  const y = await freeY(page, x, box.y + box.height * 0.2, box.y + box.height * 0.4);
  expect(y, 'a point on the candles that no overlay covers').not.toBeNull();
  await drag(page, x, y!, 120);
  const released = await still(page);
  expect(released).not.toBe(before);
  await refresh(page, 'arrow');
  expect(await still(page)).toBe(released);

  // A second drag (auto scale now off) is done by the chart library itself; it starts below where the first drag ended, on a point no overlay covers
  const y2 = await freeY(page, x, y! + 120 + 12, box.y + box.height * 0.5);
  expect(y2, 'a point on the candles that no overlay covers').not.toBeNull();
  await drag(page, x, y2!, -60);
  await refresh(page, 'crosshair');
  const second = await still(page);
  expect(second).not.toBe(released);

  await fit.click();
  await expect.poll(() => still(page)).toBe(before);
});
