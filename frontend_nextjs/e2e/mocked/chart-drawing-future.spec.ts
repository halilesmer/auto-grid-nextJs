/**
 * A drawing with a point to the right of the latest candle stays visible (ANA-17).
 *
 * The replay mask hides drawings with a point after the shown moment. It applies only while the chart shows the past
 * ("Stand" of /chart, replay of the backtest). On the live chart there is no future to hide.
 */
import type { Locator, Page } from '@playwright/test';
import { DEMO_ID, expect, test } from '../fixtures/test';
import { chartReady, hideFormationDrawings } from '../fixtures/chart-ready';
import { msg } from '../fixtures/i18n';

const storageKey = 'grid-robot-chart-workspaces-v1';
test.setTimeout(60_000);
test.use({ fakeNow: '2026-11-18T12:00:00Z' });
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('grid-robot-formation-sidebar', JSON.stringify({ open: false, tab: 'conditions' }))));

const bar = (page: Page) => page.getByTestId('drawing-floating-toolbar');
const stored = (page: Page) => page.evaluate((key) => {
  const store = JSON.parse(localStorage.getItem(key) || '{}');
  const all = Object.values(store.documents ?? {}).flatMap((d) => JSON.parse((d as { drawings: string }).drawings)) as { id: string; hidden?: boolean; points: { time: number }[] }[];
  return all.filter((d, i) => all.findIndex((o) => o.id === d.id) === i);
}, storageKey);
const lastBar = async (chart: Locator) => Number((await chart.getAttribute('data-last-bar'))?.split(':')[0]);

/** A trend line from the middle of the chart to the empty space right of the latest candle */
const LINE = { x1: 0.5, y1: 0.25, x2: 0.92, y2: 0.35 };
async function drawToTheRight(page: Page, chart: Locator, workspace: Locator, line = LINE) {
  await workspace.getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
  await page.getByTestId('tool-trend-line').click();
  const box = await chart.boundingBox(); if (!box) throw new Error('Chart missing');
  for (const [x, y] of [[line.x1, line.y1], [line.x2, line.y2]]) {
    await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  }
  await expect.poll(async () => (await stored(page)).length).toBe(1);
  // The precondition of the defect: the second point lies after the latest candle
  expect(Math.max(...(await stored(page))[0].points.map((p) => p.time))).toBeGreaterThan(await lastBar(chart));
}
/** Clicks on the middle of the line. Only a visible drawing takes the click and shows the floating bar */
async function clickLine(page: Page, chart: Locator, line = LINE) {
  const box = await chart.boundingBox(); if (!box) throw new Error('Chart missing');
  const x = box.x + box.width * (line.x1 + line.x2) / 2, y = box.y + box.height * (line.y1 + line.y2) / 2;
  await page.mouse.move(x - 30, y - 40); await page.mouse.move(x, y);
  await page.mouse.click(x, y);
}
async function open(page: Page, query = '') {
  await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d${query}`);
  await chartReady(page);
  await hideFormationDrawings(page);
}
async function listed(page: Page, count: number) {
  await page.getByTestId('chart-workspace').getByRole('button', { name: msg('cw.indicators'), exact: true }).click();
  const tab = page.getByRole('dialog').getByRole('tab', { name: new RegExp(`^${msg('cw.tab.drawings')}`) });
  await tab.click();
  await expect(page.getByRole('dialog').getByRole('button', { name: msg('cw.tool.trend-line'), exact: true })).toHaveCount(count);
  await page.keyboard.press('Escape');
}

test('Live chart: a line that ends right of the latest candle stays visible, also after a reload', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await open(page);
  const chart = page.getByTestId('analysis-chart'), workspace = page.getByTestId('chart-workspace');
  await drawToTheRight(page, chart, workspace);
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await clickLine(page, chart);
  await expect(bar(page)).toBeVisible();
  await listed(page, 1);
  await page.reload();
  await chartReady(page);
  await clickLine(page, chart);
  await expect(bar(page)).toBeVisible();
  expect((await stored(page))[0].hidden ?? false).toBe(false);
});

test('Past view: a saved line that ends after the moment stays hidden and comes back on the live chart', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await open(page);
  await drawToTheRight(page, page.getByTestId('analysis-chart'), page.getByTestId('chart-workspace'));
  await open(page, '&at=2026-11-17T12:00');
  await listed(page, 0);
  await open(page);
  await listed(page, 1);
  expect((await stored(page))[0].hidden ?? false).toBe(false);
});

test('Past view: a line that the user draws there to the right of the last shown candle stays visible', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await open(page, '&at=2026-11-17T12:00');
  const chart = page.getByTestId('analysis-chart');
  await drawToTheRight(page, chart, page.getByTestId('chart-workspace'));
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await clickLine(page, chart);
  await expect(bar(page)).toBeVisible();
  await listed(page, 1);
});
