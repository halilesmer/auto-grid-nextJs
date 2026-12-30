/**
 * UI-39 Indikatorzeilen und Bereichsknöpfe in der Telefon-Anordnung (Plan 1224-A18, Schritt A18.4): jede Zeile ist eine Taste von 34 px
 * (Farbe, Name, Wert), ein Tipp öffnet ihr Menü; die Bereichsknöpfe stehen nicht mehr im Chart, sondern unten in diesem Menü.
 */
import type { Locator, Page } from '@playwright/test';
import { chartReady } from '../fixtures/chart-ready';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, expect, test } from '../fixtures/test';

const TAG = { tag: '@UI-39' };
const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`;
const SIZES = [[360, 740], [390, 844], [844, 390], [375, 553]] as const;
test.use({ fakeNow: '2026-12-02T09:00:00Z', hasTouch: true });
test.setTimeout(90_000);

const legend = (page: Page) => page.getByTestId('workspace-indicator-values');
const rows = (page: Page) => legend(page).getByTestId('legend-row');
const sheet = (page: Page) => page.locator('[data-phone-sheet]');
const rsi = (page: Page) => legend(page).locator('[data-system-row="rsi"]');
const box = async (locator: Locator) => (await locator.boundingBox())!;
const heights = (page: Page) => page.getByTestId('chart-workspace').locator('table').first().evaluate((table) =>
  [...table.querySelectorAll('tr')].filter((r) => r.querySelector('canvas') && r.children.length === 3 && getComputedStyle(r).display !== 'none').map((r) => Math.round(r.getBoundingClientRect().height)).slice(0, -1));

async function open(page: Page, width = 390, height = 844) {
  await page.setViewportSize({ width, height });
  await page.goto(URL);
  await chartReady(page);
  await expect(rsi(page)).toBeVisible();
  await expect.poll(async () => (await heights(page)).length).toBe(3);
}

/** Zeilen, die verdeckt, zu niedrig, außerhalb des Schirms oder abgeschnitten sind */
const broken = (locator: Locator) => locator.evaluateAll((all) => all.flatMap((row) => {
  const button = row.querySelector('button')!;
  button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = button.getBoundingClientRect(), name = (button.textContent ?? '?').trim();
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const cut = [button, ...button.querySelectorAll<HTMLElement>('*')].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible');
  const spills = [...button.querySelectorAll<HTMLElement>('span')].some((n) => { const c = n.getBoundingClientRect(); return c.width > 0 && (c.left < r.left - 0.5 || c.right > r.right + 0.5 || c.top < r.top - 0.5 || c.bottom > r.bottom + 0.5); });
  return [!button.contains(top) && `${name}: verdeckt`, r.height < 25.5 && `${name}: ${Math.round(r.height)} px hoch`, (r.left < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) && `${name}: außerhalb`, (cut || spills) && `${name}: abgeschnitten`].filter(Boolean);
}));

const overlaps = async (locator: Locator) => {
  const all = await Promise.all((await locator.all()).map((l) => box(l.locator('button'))));
  return all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.x + 1 < b.x + b.width && b.x + 1 < a.x + a.width && a.y + 1 < b.y + b.height && b.y + 1 < a.y + a.height));
};

async function menu(page: Page, row: Locator) {
  await row.locator('button').tap();
  await expect(sheet(page)).toHaveCount(1);
}
/** Knopf unten im Menü: erreichbar, groß genug, nicht abgeschnitten */
async function paneAction(page: Page, action: string) {
  const button = sheet(page).locator(`[data-pane-action="${action}"]`);
  await button.scrollIntoViewIfNeeded();
  expect(await button.evaluate((el) => { const r = el.getBoundingClientRect(); return (el.matches(':disabled') ? el.parentElement! : el).contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && r.height >= 36 && el.scrollWidth <= el.clientWidth + 1; }), action).toBe(true);
  return button;
}
async function tapAction(page: Page, action: string) {
  await (await paneAction(page, action)).tap();
  await expect(sheet(page)).toHaveCount(0);
}
/** Wischt im Blatt nach oben, bis die letzte Reihe ganz unten angekommen ist */
async function swipeToEnd(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
  const view = page.viewportSize()!;
  await expect.poll(async () => {
    await touch('touchStart', view.width / 2, view.height - 30);
    for (let i = 1; i <= 8; i++) await touch('touchMove', view.width / 2, view.height - 30 - i * view.height * 0.07);
    await touch('touchEnd');
    await page.waitForTimeout(300);
    const last = await box(sheet(page).locator('[data-pane-action="down"]'));
    return last.y + last.height <= view.height + 0.5;
  }).toBe(true);
  await page.waitForTimeout(500);
}
async function addSma(page: Page, count: number) {
  for (let i = 0; i < count; i++) {
    await page.getByRole('button', { name: msg('cw.indicators'), exact: true }).tap();
    await page.getByRole('button', { name: '+ SMA', exact: true }).first().tap();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expect(legend(page).locator('[data-indicator-row="SMA"]')).toHaveCount(count);
}

for (const [width, height] of SIZES) {
  test(`${width} × ${height}: jede Zeile ist eine 34-px-Taste, die Bereichsknöpfe stehen in ihrem Menü, auch eingeklappt und vergrößert`, TAG, async ({ page, worker }) => {
    void worker;
    await open(page, width, height);
    await expect(rows(page)).toHaveCount(2);
    expect(await broken(rows(page))).toEqual([]);
    expect(await overlaps(rows(page))).toEqual([]);
    // 34 px, außer der Bereich selbst ist niedriger (Querformat)
    const pane = (await heights(page))[1];
    expect(Math.round((await box(rsi(page).locator('button'))).height)).toBe(Math.min(34, pane));
    await expect(legend(page).locator('[data-pane-action]')).toHaveCount(0);
    await expect(legend(page).locator('button')).toHaveCount(2);

    await menu(page, rsi(page));
    // Mit dem Finger ganz nach unten rollen: danach stehen beide Reihen ganz auf dem Schirm, ohne programmatisches Heranrollen
    await swipeToEnd(page);
    for (const action of ['collapse', 'maximize', 'remove', 'up', 'down']) expect(await sheet(page).locator(`[data-pane-action="${action}"]`).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight + 0.5 && r.left >= 0 && r.right <= innerWidth + 0.5 && (el.matches(':disabled') ? el.parentElement! : el).contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), action).toBe(true);
    await expect(sheet(page).locator('[data-pane-action="up"]')).toBeDisabled();
    await expect(sheet(page).locator('[data-pane-action="down"]')).toBeEnabled();
    await tapAction(page, 'collapse');
    await expect.poll(async () => (await heights(page))[1]).toBeLessThanOrEqual(34);
    expect(await broken(rows(page))).toEqual([]);
    await menu(page, rsi(page));
    await tapAction(page, 'collapse');
    // Wieder offen: wie vorher (im Querformat ist ein offener Bereich niedriger als ein eingeklappter)
    await expect.poll(async () => Math.abs((await heights(page))[1] - pane)).toBeLessThanOrEqual(1);

    await menu(page, rsi(page));
    await tapAction(page, 'maximize');
    await expect.poll(async () => (await heights(page)).length).toBe(1);
    await expect(rows(page)).toHaveCount(1);
    expect(await broken(rows(page))).toEqual([]);
    await menu(page, rsi(page));
    await tapAction(page, 'maximize');
    await expect(rows(page)).toHaveCount(2);

    await menu(page, rsi(page));
    await tapAction(page, 'down');
    await expect.poll(async () => (await box(rsi(page))).y - (await box(legend(page).locator('[data-indicator-row="EWO"]'))).y).toBeGreaterThan(0);
    await menu(page, rsi(page));
    await expect(sheet(page).locator('[data-pane-action="down"]')).toBeDisabled();
    await tapAction(page, 'remove');
    await expect(rows(page)).toHaveCount(1);
  });
}

test('Tasten aus: keine Zeilen; an: wieder da. Ausblenden und Entfernen bleiben im Menü', TAG, async ({ page, worker }) => {
  void worker;
  await open(page);
  await page.getByTestId('phone-toggle').tap();
  await expect(rows(page)).toHaveCount(0);
  await page.getByTestId('phone-toggle').tap();
  await expect(rows(page)).toHaveCount(2);
  const ewo = legend(page).locator('[data-indicator-row="EWO"]');
  await menu(page, ewo);
  for (const key of ['cw.indicatorSettings', 'cw.indicatorInfo', 'cw.indicatorSource', 'cw.indicatorCopy'] as const) await expect(sheet(page).getByRole('button', { name: msg(key) })).toHaveCount(1);
  await sheet(page).getByRole('button', { name: msg('cw.indicatorHide', { indicator: 'EWO' }) }).tap();
  await expect(ewo).toHaveAttribute('data-visible', 'false');
  await menu(page, ewo);
  await sheet(page).getByRole('button', { name: msg('cw.remove'), exact: true }).tap();
  await expect(ewo).toHaveCount(0);
});

for (const [width, height] of [[360, 740], [844, 390]] as const) {
  test(`${width} × ${height}: viele Indikatoren bleiben im Kerzenbereich und sind durch Rollen erreichbar`, TAG, async ({ page, worker }) => {
    void worker;
    await open(page, width, height);
    await addSma(page, 8);
    const price = await box(page.getByTestId('chart-workspace').locator('table').first().locator('tr').first());
    const stack = legend(page).locator('[data-legend-pane="0"]');
    const s = await box(stack);
    expect(s.y + s.height).toBeLessThanOrEqual(price.y + price.height + 0.5);
    expect(await broken(stack.getByTestId('legend-row'))).toEqual([]);
    expect(await overlaps(rows(page))).toEqual([]);
    // Zurück an den Anfang, dann mit dem Finger auf einer Zeile rollen
    await stack.evaluate((el) => { el.scrollTop = 0; });
    const r = await box(stack.getByTestId('legend-row').nth(1).locator('button'));
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: r.x + r.width / 2, y }] });
    await touch('touchStart', r.y + r.height / 2);
    for (let i = 1; i <= 8; i++) await touch('touchMove', r.y + r.height / 2 - i * 8);
    await touch('touchEnd');
    await expect.poll(() => stack.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(sheet(page)).toHaveCount(0);
  });
}

for (const appLocale of ['en', 'de'] as const) test.describe(`Zeilen ${appLocale}`, () => {
  test.use({ appLocale });
  test(`360 px (${appLocale}): Zeilen und Menüknöpfe passen`, TAG, async ({ page, worker }) => {
    void worker;
    await open(page, 360, 740);
    expect(await broken(rows(page))).toEqual([]);
    await menu(page, rsi(page));
    for (const action of ['collapse', 'maximize', 'remove', 'up', 'down']) await paneAction(page, action);
    await tapAction(page, 'maximize');
    await menu(page, rsi(page));
    await paneAction(page, 'maximize');
  });
});

test('Der Knopf „zum letzten Kurs“ deckt keine Zeile zu', TAG, async ({ page, worker }) => {
  void worker;
  await open(page, 375, 553);
  await addSma(page, 8);
  await chartReady(page);
  const c = await box(page.getByTestId('analysis-chart'));
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
  // Unter den Zeilen, sonst rollt der Stapel statt des Charts
  const price = await box(page.getByTestId('chart-workspace').locator('table').first().locator('tr').first());
  const y = price.y + price.height - 20;
  await touch('touchStart', c.x + 20, y);
  for (let i = 1; i <= 10; i++) await touch('touchMove', c.x + 20 + i * 16, y);
  await touch('touchEnd');
  const latest = page.getByTestId('chart-latest-bar');
  await expect(latest).toHaveAttribute('aria-hidden', 'false');
  // Die Zeilen enden mit ihrem rollenden Stapel über dem Knopf
  const l = await box(latest), s = await box(legend(page).locator('[data-legend-pane="0"]'));
  expect(s.y + s.height).toBeLessThanOrEqual(l.y + 0.5);
});

test('Lange Zeile bricht um und bleibt vor der Preisachse', TAG, async ({ page, worker }) => {
  void worker;
  await open(page, 360, 740);
  const context = (await page.getByTestId('chart-workspace').getAttribute('data-context'))!;
  await page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem('chartfo-chart-workspaces-v1') || '{"version":2}');
    state.version = 2;
    state.documents = { ...state.documents, [key]: { drawings: '[]', images: {}, alarms: [], overlays: { rsi: false }, indicators: [{ id: 'user-macd', kind: 'MACD', period: 1200, slow: 2600, signal: 900, source: 'hlcc4' }] } };
    localStorage.setItem('chartfo-chart-workspaces-v1', JSON.stringify(state));
  }, context);
  await page.reload();
  await chartReady(page);
  const row = legend(page).locator('[data-indicator-row="MACD"] button');
  await expect(row).toBeVisible();
  const r = await box(row), stack = await box(row.locator('xpath=ancestor::*[@data-legend-pane][1]'));
  expect(r.x + r.width).toBeLessThanOrEqual(stack.x + stack.width + 0.5);
  expect(await broken(rows(page))).toEqual([]);
});

test('Vergrößerter Bereich: die Zeile liegt unter Symbol und Preiszeile', TAG, async ({ page, worker }) => {
  void worker;
  await open(page);
  await menu(page, rsi(page));
  await tapAction(page, 'maximize');
  await expect(rows(page)).toHaveCount(1);
  const title = await box(page.getByText('EURUSD H1', { exact: true }));
  await expect.poll(async () => (await box(rsi(page).locator('button'))).y).toBeGreaterThanOrEqual(title.y + title.height - 0.5);
  const c = await box(page.getByTestId('analysis-chart'));
  const cdp = await page.context().newCDPSession(page);
  // Die Uhr der Seite steht, solange der Finger liegt: nach 240 ms kommt das Fadenkreuz, nach 500 ms das Menü, und das schließt es wieder.
  // Mit laufender Uhr kam das Abheben auf einem ausgelasteten Rechner erst nach dem Menü (CI 52118228052)
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x + 80, y: c.y + c.height / 2 }] });
  await page.clock.runFor(300);
  const price = page.getByTestId('phone-crosshair-row');
  await expect(price).toBeVisible();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.resume();
  const p = await box(price);
  await expect.poll(async () => (await box(rsi(page).locator('button'))).y).toBeGreaterThanOrEqual(p.y + p.height - 0.5);
});
