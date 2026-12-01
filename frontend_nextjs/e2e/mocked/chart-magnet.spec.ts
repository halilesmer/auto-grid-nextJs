import type { Page } from '@playwright/test';
import { DEMO_ID, test, expect } from '../fixtures/test';
import { chartReady, hideFormationDrawings } from '../fixtures/chart-ready';
import { msg } from '../fixtures/i18n';

const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`;
const storageKey = 'grid-robot-chart-workspaces-v1';
test.setTimeout(60_000);

async function storedPoints(page: Page) {
  return page.evaluate((key) => {
    const store = JSON.parse(localStorage.getItem(key) || '{}');
    return Object.values(store.documents ?? {}).flatMap(value => JSON.parse((value as { drawings: string }).drawings)) as { points: { price: number }[] }[];
  }, storageKey);
}
async function selectLineTool(page: Page) {
  await page.getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
  await page.getByTestId('tool-horizontal-line').click();
}
const chartBox = async (page: Page) => { const box = await page.getByTestId('analysis-chart').boundingBox(); if (!box) throw new Error('Chart missing'); return box; };

test('Fadenkreuz rastet mit Werkzeug und Magnet auf eine Kerzenmarke ein; der Klick setzt denselben Preis', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL);
  await chartReady(page);
  await hideFormationDrawings(page);
  await page.getByRole('button', { name: msg('cw.rail.magnetMenu'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.strong'), exact: true }).click();
  await selectLineTool(page);
  const chart = page.getByTestId('analysis-chart');
  const box = await chartBox(page);
  const x = box.x + box.width * .45, y = box.y + box.height * .5;
  await page.mouse.move(x - 20, y); await page.mouse.move(x, y);
  await expect(chart).toHaveAttribute('data-magnet-snap', /^\d+(\.\d+)?$/);
  const snapped = Number(await chart.getAttribute('data-magnet-snap'));
  // The click places the point where the drawing library puts it: the same price as the crosshair showed
  await page.mouse.click(x, y);
  await expect.poll(async () => (await storedPoints(page)).length).toBe(1);
  expect((await storedPoints(page))[0].points[0].price).toBeCloseTo(snapped, 8);
  // The tool ended with the click: the crosshair is free again
  await page.mouse.move(x + 6, y); await page.mouse.move(x + 12, y);
  await expect(chart).not.toHaveAttribute('data-magnet-snap');
});

test('Ohne Magnet und ohne Werkzeug bleibt das Fadenkreuz frei', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL);
  await chartReady(page);
  await hideFormationDrawings(page);
  await page.getByRole('button', { name: msg('cw.rail.magnetMenu'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.strong'), exact: true }).click();
  await selectLineTool(page);
  const chart = page.getByTestId('analysis-chart');
  const box = await chartBox(page);
  const x = box.x + box.width * .45, y = box.y + box.height * .5;
  const moveOver = async (shift: number) => { await page.mouse.move(x + shift, y); await page.mouse.move(x + shift + 6, y); };
  await moveOver(0);
  await expect(chart).toHaveAttribute('data-magnet-snap', /^\d/);
  // Magnet off: the toggle button; the crosshair is free at the next move
  const magnetButton = page.getByRole('button', { name: msg('cw.magnet'), exact: true });
  await magnetButton.click();
  await expect(magnetButton).toHaveAttribute('aria-pressed', 'false');
  await moveOver(20);
  await expect(chart).not.toHaveAttribute('data-magnet-snap');
  // Magnet on again: it snaps again
  await magnetButton.click();
  await expect(magnetButton).toHaveAttribute('aria-pressed', 'true');
  await moveOver(40);
  await expect(chart).toHaveAttribute('data-magnet-snap', /^\d/);
  // Selection tool (no drawing tool): the magnet does not touch the crosshair
  await page.getByRole('button', { name: msg('cw.selection'), exact: true }).click();
  await moveOver(60);
  await expect(chart).not.toHaveAttribute('data-magnet-snap');
});

test('Strg kehrt den Magnet ohne Mausbewegung um; Pinsel rastet nicht ein', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL);
  await chartReady(page);
  await hideFormationDrawings(page);
  await page.getByRole('button', { name: msg('cw.rail.magnetMenu'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.strong'), exact: true }).click();
  await selectLineTool(page);
  const chart = page.getByTestId('analysis-chart');
  const box = await chartBox(page);
  const x = box.x + box.width * .45, y = box.y + box.height * .5;
  const moveOver = async () => { await page.mouse.move(x - 12, y); await page.mouse.move(x, y); };
  await moveOver();
  await expect(chart).toHaveAttribute('data-magnet-snap', /^\d/);
  // Ctrl turns Güçlü off for the library too (its click places a free point); the pointer does not move, the display follows the key
  await page.keyboard.down('Control');
  await expect(chart).not.toHaveAttribute('data-magnet-snap');
  await page.keyboard.up('Control');
  await expect(chart).toHaveAttribute('data-magnet-snap', /^\d/);
  // The brush (the default tool of the shapes group) is free hand: the library does not snap it, so the crosshair stays free
  await page.getByRole('button', { name: msg('cw.rail.shapes'), exact: true }).click();
  await moveOver();
  await expect(chart).not.toHaveAttribute('data-magnet-snap');
});
