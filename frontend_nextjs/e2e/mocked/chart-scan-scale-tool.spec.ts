import type { Page } from '@playwright/test';
import { DEMO_ID, test, expect } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { hideFormationDrawings } from '../fixtures/chart-ready';

// 1116-A7.1: the price axis widens to the levels of the formation. While a drawing tool is active, the screen must not move:
// the scale change waits until the tool ends, then it applies (1116-B1).
// 1206-A16 C: the end of the formation search alone does not widen the axis any more. It widens when the user chooses the formation
// (the form button shows it again). The tests below hold the search open, finish it in the middle of a gesture and then ask for the widening.
// Measurement without chart internals: both points of a trend line go on the same pixel row. With the same scale for
// both clicks (magnet off), both points have the same price. A scale change between the clicks gives two prices.
// Exception to `chartReady(page)` (.claude/rules/tests.md): this test clicks before the search ends on purpose.
const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`;
const storageKey = 'grid-robot-chart-workspaces-v1';
test.setTimeout(60_000);
// The mock computes its candles from the clock (sine curve). The scale widens only when the levels of the found formation lie
// outside the candle range. Measured on 2026-11-23: true at 05:30–13:30 UTC, false at 17:30 UTC. A fixed clock keeps the condition.
test.use({ fakeNow: '2026-11-23T09:00:00Z' });
// 1207-A2: the same clock mock with 30 days of history instead of all of it. The formation (Crab) and the widening of the axis are the same
// as with the whole history (measured: the same row goes from 98.318 to 106.346 in both); the search takes about a third of the time.
test.beforeEach(({ worker }) => { worker.state.ratesSince = Date.parse('2026-11-23T09:00:00Z') / 1000 - 30 * 86400; });
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('grid-robot-formation-sidebar', JSON.stringify({ open: false, tab: 'conditions' }))));

/** One trend line from (x1, y) to (x2, y), with the tool from the lines menu */
async function drawLine(page: Page, x1: number, x2: number, y: number) {
  await page.getByTestId('chart-workspace').getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
  await page.getByTestId('tool-trend-line').click();
  await page.mouse.move(x1, y); await page.mouse.click(x1, y);
  await page.mouse.move(x2, y); await page.mouse.click(x2, y);
  await page.keyboard.press('Escape');
}
/** Shows the formation drawings: the toolbar switch on, then the selected form button hides them on the first click and shows them on the second. Showing them widens the axis (1206-A16 C) */
async function showFormationAgain(page: Page) {
  const toggle = page.getByTestId('formation-drawings-toggle'); // the tests hide the drawings of the chart first (they would take the pointer)
  if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
  const selected = page.locator('[data-testid^="formation-form-"][data-keep]');
  await selected.click();
  await expect(selected).toHaveAttribute('data-hidden', '');
  await selected.click();
  await expect(selected).not.toHaveAttribute('data-hidden');
}

type Stored = { id: string; points: { time: number; price: number }[] };
const stored = (page: Page) => page.evaluate((key) => {
  const store = JSON.parse(localStorage.getItem(key) || '{}');
  const all = Object.values(store.documents ?? {}).flatMap((v) => JSON.parse((v as { drawings: string }).drawings)) as Stored[];
  return all.filter((d, i) => all.findIndex((o) => o.id === d.id) === i);
}, storageKey);

test('Tarama bir çizim aracı etkinken biterse fiyat ölçeği değişmez; formasyonu göstermek ekseni açar', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  // The chart is H1: the M15 request belongs only to the formation scan. Holding it keeps the scan open.
  let release = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, async (route) => { await gate; await route.fallback(); });
  await page.goto(URL);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', '');
  await hideFormationDrawings(page);
  const magnet = page.getByRole('button', { name: msg('cw.magnet'), exact: true });
  if ((await magnet.getAttribute('aria-pressed')) === 'true') await magnet.click();
  await page.getByTestId('chart-workspace').getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
  await page.getByTestId('tool-trend-line').click();
  const box = (await page.getByTestId('analysis-chart').boundingBox())!;
  const bar = (await page.getByTestId('chart-topbar').boundingBox())!;
  const y = bar.y + bar.height + 80, x1 = box.x + box.width * .3, x2 = box.x + box.width * .6; // inside the main pane
  await page.mouse.move(x1, y); await page.mouse.click(x1, y);
  await page.mouse.move((x1 + x2) / 2, y, { steps: 3 });
  // The scan ends between the two clicks
  release();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  // GEÇİCİ ölçüm (1205-A2.2): CI'da tarama süresi; birleşmeden önce kaldırılır
  console.log('SCANMS', test.info().file.split('/').pop(), test.info().title, await page.getByTestId('chart-page').getAttribute('data-scan-ms'));
  await page.waitForTimeout(500); // the chart draws the new scale on the next frames
  await page.mouse.move(x2, y, { steps: 3 }); await page.mouse.click(x2, y);
  await expect.poll(async () => (await stored(page)).length).toBe(1);
  const [a, b] = (await stored(page))[0].points;
  expect(b.price).toBeCloseTo(a.price, 1); // a scale change gives a difference of several units
  // The tool has ended and the search ended in the middle of it: the axis did not move (1206-A16 C). The same pixel row holds the same price.
  await expect.poll(async () => {
    await drawLine(page, x1, x2, y);
    return (await stored(page)).at(-1)!.points[0].price;
  }).toBeCloseTo(a.price, 1);
  // The user shows the formation again: the widening applies now that no tool is active (1116-B1)
  await showFormationAgain(page);
  await expect.poll(async () => {
    await drawLine(page, x1, x2, y);
    return (await stored(page)).at(-1)!.points[0].price !== a.price;
  }, { timeout: 15_000 }).toBe(true);
});

test('Tarama fare basılıyken biter: ölçek yerinde kalır, formasyonu göstermek açar (basılı durum takılı kalmaz)', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  let release = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, async (route) => { await gate; await route.fallback(); });
  await page.goto(URL);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', '');
  await hideFormationDrawings(page);
  const magnet = page.getByRole('button', { name: msg('cw.magnet'), exact: true });
  if ((await magnet.getAttribute('aria-pressed')) === 'true') await magnet.click();
  const draw = async (x1: number, x2: number, y: number) => {
    await page.getByTestId('chart-workspace').getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
    await page.getByTestId('tool-trend-line').click();
    await page.mouse.move(x1, y); await page.mouse.click(x1, y);
    await page.mouse.move(x2, y); await page.mouse.click(x2, y);
    await page.keyboard.press('Escape');
  };
  const box = (await page.getByTestId('analysis-chart').boundingBox())!;
  const bar = (await page.getByTestId('chart-topbar').boundingBox())!;
  const y = bar.y + bar.height + 80, x1 = box.x + box.width * .3, x2 = box.x + box.width * .6;
  await draw(x1, x2, y); // scale of the chart before the search ends
  await expect.poll(async () => (await stored(page)).length).toBe(1);
  const before = (await stored(page))[0].points[0].price;
  // The pointer is pressed on an empty area (a pan) while the search ends
  await page.mouse.move(box.x + box.width * .8, y); await page.mouse.down();
  release();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  // GEÇİCİ ölçüm (1205-A2.2): CI'da tarama süresi; birleşmeden önce kaldırılır
  console.log('SCANMS', test.info().file.split('/').pop(), test.info().title, await page.getByTestId('chart-page').getAttribute('data-scan-ms'));
  await page.mouse.up();
  // The press ended after the search: the axis did not move (1206-A16 C), the press does not stay stuck
  await expect.poll(async () => { await draw(x1, x2, y); return (await stored(page)).at(-1)!.points[0].price; }).toBeCloseTo(before, 1);
  // Showing the formation widens the axis now that the pointer is free
  await showFormationAgain(page);
  await expect.poll(async () => { await draw(x1, x2, y); return (await stored(page)).at(-1)!.points[0].price !== before; }, { timeout: 15_000 }).toBe(true);
});

test('1206-A16 C: tarama bitince fiyat ekseni yerinde kalır; formasyonu yeniden göstermek ekseni formasyona açar', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  // The M15 request belongs only to the formation search: holding it keeps the search open while the chart is already usable
  let release = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, async (route) => { await gate; await route.fallback(); });
  await page.goto(URL);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', '');
  const magnet = page.getByRole('button', { name: msg('cw.magnet'), exact: true });
  if ((await magnet.getAttribute('aria-pressed')) === 'true') await magnet.click();
  const box = (await page.getByTestId('analysis-chart').boundingBox())!;
  const bar = (await page.getByTestId('chart-topbar').boundingBox())!;
  const x = box.x + box.width * .45, y = bar.y + bar.height + 80; // inside the main pane
  // The price of one pixel row: a horizontal line set there (magnet off) stores the price of the click
  const priceAt = async () => {
    const count = (await stored(page)).length;
    await page.getByTestId('chart-workspace').getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
    await page.getByTestId('tool-horizontal-line').click();
    await page.mouse.move(x, y); await page.mouse.click(x, y);
    await expect.poll(async () => (await stored(page)).length).toBe(count + 1);
    return (await stored(page)).at(-1)!.points[0].price;
  };
  const before = await priceAt();
  release();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  // GEÇİCİ ölçüm (1205-A2.2): CI'da tarama süresi; birleşmeden önce kaldırılır
  console.log('SCANMS', test.info().file.split('/').pop(), test.info().title, await page.getByTestId('chart-page').getAttribute('data-scan-ms'));
  await page.waitForTimeout(500); // the chart would draw a new scale on the next frames
  // Measured before the change: the axis went from 93.7–101.8 to 91.5–117.4 here (×3.2); the same row then held another price
  expect(await priceAt()).toBeCloseTo(before, 1);
  // The user shows the formation again (the selected form button hides it, the next click shows it): now the axis reaches its levels
  const selected = page.locator('[data-testid^="formation-form-"][data-keep]');
  await selected.click();
  await expect(selected).toHaveAttribute('data-hidden', '');
  await selected.click();
  await expect(selected).not.toHaveAttribute('data-hidden');
  await expect.poll(async () => Math.abs((await priceAt()) - before) > 1, { timeout: 15_000 }).toBe(true);
});
