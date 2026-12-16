import type { Page } from '@playwright/test';
import { DEMO_ID, LIVE_ID, makeZone, test, expect } from '../fixtures/test';
import { chartReady, hideFormationDrawings } from '../fixtures/chart-ready';
import { msg } from '../fixtures/i18n';
import { openDrawings } from '../fixtures/chart-dialog';

const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`;
const storageKey = 'grid-robot-chart-workspaces-v1';
test.setTimeout(60_000);
/** Höhe einer Linie: `offset` zählt ab der Unterkante der Kopfleiste (UI-10: der Chart füllt die Seite, die Kopfleiste liegt auf ihm) */
async function lineY(page: Page, offset: number) {
  const bar = await page.getByTestId('chart-topbar').boundingBox(); if (!bar) throw new Error('Topbar missing');
  return bar.y + bar.height + offset;
}
async function drawLine(page: Page, offset = 60) {
  // The click is at a fixed pixel: a formation line of the search must not lie under it (1118-A5.1, see hideFormationDrawings)
  await hideFormationDrawings(page);
  await page.getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
  await page.getByTestId('tool-horizontal-line').click();
  const box = await page.getByTestId('analysis-chart').boundingBox(); if (!box) throw new Error('Chart missing');
  await page.mouse.click(box.x + box.width * .45, await lineY(page, offset));
  await expect(page.getByRole('button', { name: msg('cw.undo'), exact: true })).toBeEnabled();
}
async function storedDrawings(page: Page, shared = false) {
  return page.evaluate(([key, linked]) => {
    const store = JSON.parse(localStorage.getItem(key) || '{}');
    const entries = Object.entries(store.documents ?? {}).filter(([name]) => name.startsWith('@linked:') === linked);
    return entries.flatMap(([, value]) => JSON.parse((value as { drawings: string }).drawings));
  }, [storageKey, shared] as const);
}

test('Gruppen merken das Werkzeug, Favoriten zeigen echte Symbole und bleiben gespeichert', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL);
  // The favorites button sits in the bottom left corner of the rail, under the Next dev indicator (nextjs-portal; only in the dev server, not in the production build)
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
  await page.getByRole('button', { name: `${msg('cw.favorite')}: ${msg('cw.tool.ray')}`, exact: true }).click();
  await page.getByTestId('tool-ray').click();
  await page.getByRole('button', { name: msg('cw.selection'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.lines'), exact: true }).click();
  const groupButton = page.getByRole('button', { name: msg('cw.rail.lines'), exact: true });
  await expect(groupButton).toHaveAttribute('aria-pressed', 'true');
  await expect(groupButton.locator('[data-tool-icon=ray]')).toBeVisible();
  await page.getByRole('button', { name: msg('cw.rail.favorites'), exact: true }).click();
  await expect(page.getByTestId('drawing-favorites').locator('[data-tool-icon=ray]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.getByRole('button', { name: msg('cw.rail.favorites'), exact: true }).click();
  await expect(page.getByTestId('drawing-favorites').locator('[data-tool-icon=ray]')).toBeVisible();
  await expect(page.getByRole('combobox', { name: msg('cw.tools'), exact: true })).toHaveCount(0);
});

test('Messung ist vorübergehend und Bereichszoom kann zurückgesetzt werden', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL);
  // The drag starts 90 px below the bar, below the running-search strip and the data chip (checked with `elementFromPoint` below); the end of the
  // search changes neither the view nor the scale, so the test does not wait for it (1206-A16 C). The formation lines are hidden: no hit area takes the drag.
  await chartReady(page);
  await hideFormationDrawings(page);
  const initial = await storedDrawings(page);
  await page.getByRole('button', { name: msg('cw.rail.measure'), exact: true }).click();
  const layer = page.getByTestId('chart-gesture-layer');
  const box = await layer.boundingBox(); if (!box) throw new Error('Gesture layer missing');
  // Başlık katmanın üstüne biner (--chart-top); sürükleme görünen grafiğin üstünden başlar: üst = max(katman üstü, başlığın alt kenarı) (plan 1106-A4.16.1)
  const bar = (await page.getByTestId('chart-topbar').boundingBox())!;
  // 90 px below the bar: the one-line data chip (1107-A21.12) sits at the top left of the chart and takes the click
  const top = Math.max(box.y, bar.y + bar.height);
  const startAt = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && !!e.closest('[data-testid="chart-gesture-layer"]'); }, [box.x + box.width * 0.5, top + 90]);
  expect(startAt, 'Sürükleme başlangıcı gesture katmanında olmalı (başlık üstünde değil)').toBe(true);
  await page.mouse.move(box.x + box.width * 0.5, top + 90); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5 + 120, top + 160, { steps: 5 }); await page.mouse.up();
  await expect(page.getByTestId('chart-measurement')).toContainText('%');
  expect(await storedDrawings(page)).toEqual(initial);
  await page.keyboard.press('Escape');
  await expect(layer).toHaveCount(0);
  await page.getByRole('button', { name: msg('cw.rail.zoom'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.zoomArea'), exact: true }).click();
  const zoom = await layer.boundingBox(); if (!zoom) throw new Error('Zoom layer missing');
  const zoomTop = Math.max(zoom.y, bar.y + bar.height); // aynı varsayım: görünen grafiğin üstü (A4.16.1)
  await page.mouse.move(zoom.x + zoom.width * 0.5, zoomTop + 90); await page.mouse.down();
  await page.mouse.move(zoom.x + zoom.width * 0.5 + 130, zoomTop + 170, { steps: 5 }); await page.mouse.up();
  await expect(layer).toHaveCount(0);
  await page.getByRole('button', { name: msg('cw.rail.zoom'), exact: true }).click();
  const reset = page.getByRole('button', { name: msg('cw.rail.zoomReset'), exact: true });
  await expect(reset).toBeEnabled(); await reset.click();
  await page.getByRole('button', { name: msg('cw.rail.zoom'), exact: true }).click();
  await expect(reset).toBeDisabled();
});

test('Magnet merkt Stärke; globale Sperre schützt Bearbeitung und Löschen', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL); await drawLine(page);
  await page.getByRole('button', { name: msg('cw.rail.magnetMenu'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.strong'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.magnet'), exact: true }).click();
  await expect(page.getByRole('button', { name: msg('cw.magnet'), exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: msg('cw.magnet'), exact: true }).click();
  const productKey = await page.getByTestId('chart-workspace').getAttribute('data-context');
  await expect.poll(() => page.evaluate(([key, product]) => JSON.parse(localStorage.getItem(key!) || '{}').appearance?.magnet, [storageKey, productKey])).toBe('strong');
  await page.getByRole('button', { name: msg('cw.rail.lockAll'), exact: true }).click();
  await page.getByTestId('analysis-chart').focus(); await page.keyboard.press('Delete');
  expect(await storedDrawings(page)).toHaveLength(1);
  await openDrawings(page);
  await page.getByRole('dialog').getByRole('button', { name: msg('cw.tool.horizontal-line'), exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('spinbutton', { name: msg('cw.width'), exact: true })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: msg('ui.close'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.lockAll'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.trash'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.removeDrawings'), exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(msg('cw.rail.confirmDrawings'));
  await page.getByRole('button', { name: msg('confirm.delete'), exact: true }).click();
  await expect.poll(() => storedDrawings(page)).toHaveLength(0);
  await page.getByRole('button', { name: msg('cw.undo'), exact: true }).click();
  await expect.poll(() => storedDrawings(page)).toHaveLength(1);
});

test('Sichtbarkeit und Indikatorlöschung wirken nur auf die eigenen Indikatoren', { tag: '@ANA-17' }, async ({ page, worker }) => {
  worker.userPrefs.admin = { ...worker.userPrefs.admin, chart_osc_scope: { mode: 'product' } }; // USR-17: this test checks per-product records
  await page.goto(URL);
  await expect(page.getByTestId('workspace-indicator-values')).toContainText('EWO');
  await page.getByRole('button', { name: msg('cw.rail.visibility'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.indicatorsVisibility'), exact: true }).click();
  await expect(page.getByTestId('workspace-indicator-values')).not.toContainText('EWO');
  await page.getByRole('button', { name: msg('cw.rail.visibility'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.allVisibility'), exact: true }).click();
  await expect(page.getByTestId('workspace-indicator-values')).toContainText('EWO');
  await page.getByRole('button', { name: msg('cw.rail.trash'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.removeIndicators'), exact: true }).click();
  await page.getByRole('button', { name: msg('confirm.delete'), exact: true }).click();
  await expect(page.getByTestId('workspace-indicator-values')).not.toContainText('EWO');
  // The store writes through a browser lock, asynchronously. Reload only after the write, or the reload loses it.
  const key = await page.getByTestId('chart-workspace').getAttribute('data-context');
  await expect.poll(() => page.evaluate(contextKey => JSON.parse(localStorage.getItem('grid-robot-chart-workspaces-v1') || '{}').documents?.[contextKey!]?.indicators?.length, key)).toBe(1); // the system RSI stays (UI-18)
  await page.reload();
  await expect(page.getByTestId('workspace-indicator-values')).not.toContainText('EWO');
});

test('Verknüpfte Ansichten und Tabs teilen Zeichnungen; Trennen stellt privaten Bestand wieder her', { tag: '@ANA-17' }, async ({ page, context, worker }) => {
  test.setTimeout(90_000);
  worker.setZones(DEMO_ID, [makeZone({ symbol: 'EURUSD' })]);
  await page.goto(URL); await drawLine(page);
  await page.locator('input[type=file][accept="image/png,image/jpeg,image/webp"]').setInputFiles({ name: 'linked.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8X8AAAAASUVORK5CYII=', 'base64') });
  await expect.poll(() => storedDrawings(page)).toHaveLength(2);
  const privateBefore = await storedDrawings(page);
  await page.getByRole('button', { name: msg('cw.rail.link'), exact: true }).click();
  await expect.poll(() => storedDrawings(page, true)).toHaveLength(2);
  const second = await context.newPage(); await worker.install(second);
  // One chart per account and symbol (1107-A21): the second tab opens the same chart and already shows the link; a click there would unlink it
  await second.goto(URL);
  await expect(second.getByTestId('drawing-toolbar')).toBeVisible();
  await expect(second.getByRole('button', { name: msg('cw.rail.link'), exact: true })).toHaveAttribute('aria-pressed', 'true');
  // The answer "Evet" of the page fixture is an init script of `page` only: the second tab asks. The question strip lies over the top
  // left of the chart where drawLine clicks (since 1216-A2.2 no chip above it pushes it down; with the wider Linux font of CI the strip
  // reaches the pixel). Answer first, so that the click goes to the chart
  await second.getByTestId('formation-ask-no').click();
  await expect(second.getByTestId('formation-ask')).toHaveCount(0);
  await drawLine(second, 60);
  await expect.poll(() => storedDrawings(page, true)).toHaveLength(3);
  await second.reload();
  await openDrawings(second);
  await expect(second.getByRole('dialog').getByRole('button', { name: msg('cw.tool.image'), exact: true })).toBeVisible();
  await second.getByRole('dialog').getByRole('button', { name: msg('ui.close'), exact: true }).click();
  await openDrawings(page);
  await expect(page.getByRole('dialog').getByRole('button', { name: msg('cw.tool.horizontal-line'), exact: true })).toHaveCount(2);
  await page.getByRole('dialog').getByRole('button', { name: msg('ui.close'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.link'), exact: true }).click();
  expect(await storedDrawings(page)).toEqual(privateBefore);
  await page.reload();
  await expect(page.getByRole('button', { name: msg('cw.rail.link'), exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.goto(`/chart?account=${LIVE_ID}&symbol=EURUSD&tf=H1`);
  await expect(page.getByRole('button', { name: msg('cw.rail.link'), exact: true })).toHaveAttribute('aria-pressed', 'false');
  await second.close();
});

for (const width of [1440, 375]) for (const theme of ['light', 'dark']) {
  test(`Werkzeugleiste ${width}px ${theme}: Menüs, Fokus und Vollbild`, { tag: ['@ANA-17', '@UI-07', '@UI-08'] }, async ({ page, worker }) => {
    void worker;
    await page.setViewportSize({ width, height: 812 });
    await page.addInitScript(value => localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
    await page.goto(URL);
    const rail = page.getByTestId('drawing-toolbar'); await expect(rail).toBeVisible();
    await expect(rail).toHaveCSS('width', '52px');
    const trigger = page.getByRole('button', { name: msg('cw.rail.fibMenu'), exact: true });
    await trigger.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('tool-gann-fan')).toBeFocused();
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
    await page.getByRole('button', { name: msg('analysis.chart.fullscreen'), exact: true }).click();
    await page.getByRole('button', { name: msg('cw.rail.fibMenu'), exact: true }).click();
    await expect(page.getByTestId('tool-fib-retracement')).toBeVisible();
    const bounds = await page.getByTestId('tool-fib-retracement').boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(52);
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: test.info().outputPath(`toolbar-${width}-${theme}.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}


test('Einzelne Objektsperren überleben die globale Sperre; ausgewählte Löschung ist rückgängig machbar', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL); await drawLine(page);
  await page.getByRole('button', { name: msg('cw.rail.trash'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.removeSelected'), exact: true }).click();
  await expect.poll(() => storedDrawings(page)).toHaveLength(0);
  await page.getByRole('button', { name: msg('cw.undo'), exact: true }).click();
  await expect.poll(() => storedDrawings(page)).toHaveLength(1);
  await openDrawings(page);
  await page.getByRole('dialog').getByRole('button', { name: msg('cw.tool.horizontal-line'), exact: true }).click();
  await page.getByRole('switch', { name: msg('cw.lock') }).click();
  await page.getByRole('dialog').getByRole('button', { name: msg('ui.close'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.lockAll'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.lockAll'), exact: true }).click();
  await expect.poll(async () => (await storedDrawings(page))[0]?.locked).toBe(true);
  await page.getByRole('button', { name: msg('cw.rail.trash'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.removeDrawings'), exact: true }).click();
  await page.getByRole('button', { name: msg('confirm.delete'), exact: true }).click();
  expect(await storedDrawings(page)).toHaveLength(1);
});

test('Mehrere ausgewählte Zeichnungen bleiben bis zur Löschbestätigung vorgemerkt', { tag: '@ANA-17' }, async ({ page, worker }) => {
  void worker;
  await page.goto(URL);
  await chartReady(page); // the test clicks the drawn lines at fixed pixels later (journal 2026-11-16-chart-drawing-tests-scan-race)
  await hideFormationDrawings(page);
  await page.getByRole('button', { name: msg('cw.magnet'), exact: true }).click();
  await drawLine(page, 60);
  await drawLine(page, 110);
  await expect.poll(() => storedDrawings(page)).toHaveLength(2);
  await page.getByRole('button', { name: msg('cw.selection'), exact: true }).click();
  const box = await page.getByTestId('analysis-chart').boundingBox();
  if (!box) throw new Error('Chart missing');
  await page.mouse.click(box.x + box.width * .45, await lineY(page, 110));
  await page.keyboard.down('Control');
  await page.mouse.click(box.x + box.width * .45, await lineY(page, 60));
  await page.keyboard.up('Control');
  await page.getByRole('button', { name: msg('cw.rail.trash'), exact: true }).click();
  await page.getByRole('button', { name: msg('cw.rail.removeSelected'), exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(msg('cw.rail.confirmSelected'));
  await page.getByRole('dialog').getByRole('button', { name: msg('confirm.delete'), exact: true }).click();
  await expect.poll(() => storedDrawings(page)).toHaveLength(0);
  await page.getByRole('button', { name: msg('cw.undo'), exact: true }).click();
  await expect.poll(() => storedDrawings(page)).toHaveLength(2);
});
