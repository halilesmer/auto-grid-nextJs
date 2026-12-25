/**
 * UI-39 Abschlussprüfung der Telefon-Anordnung (Plan 1224-A18, Schritt A18.5): Stand und Formationstabelle als Blätter, Titel einmal,
 * Tastaturfokus der Blätter, TradingView-Logo frei, niedrige Indikatorbereiche, Texte für den Finger und die Schritte im Zusammenspiel
 * (Zeichnungsleiste, Fadenkreuz, Drehen, ausgeblendete Tasten). Berührungen sind echte Touch-Ereignisse.
 */
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { translate } from '../../src/i18n/translate';
import { chartReady, hideFormationDrawings } from '../fixtures/chart-ready';
import { groupZones, makeZone } from '../fixtures/data';
import { fixtureTrend, seedFixtureTrend } from '../fixtures/formation-trend';
import { msg, type Lang } from '../fixtures/i18n';
import { openAppMenu } from '../fixtures/phone';
import { expectTotalsUnderCells } from '../fixtures/strip-card';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { Finger } from '../fixtures/touch';

const TAG = { tag: '@UI-39' };
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const bars = parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8'))).bars;
const SIZES = [[360, 740], [390, 844], [430, 932], [844, 390], [375, 553]] as const;
test.use({ hasTouch: true });
test.setTimeout(120_000);
test.beforeEach(({ page }) => seedFixtureTrend(page, fixtureTrend('gar-buy-h4-01')));

async function open(page: Page, worker: MockWorker, width = 390, height = 844, query = `&symbol=EURUSD&zone=${ZONE_ID}&form=GAR`) {
  await page.setViewportSize({ width, height });
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
  await page.goto(`/chart?account=${DEMO_ID}${query}`);
  await chartReady(page);
}

const sheet = (page: Page) => page.locator('[data-phone-sheet]');
const phoneButton = (page: Page, id: string) => page.locator(`button:has([data-phone-label="${id}"])`).first();
const box = async (locator: Locator) => (await locator.boundingBox())!;
const closeX = (page: Page) => page.locator('[data-testid="phone-sheet-close"]:visible, [data-testid="formation-strip-close"]:visible').last();
/** Das Blatt liegt unten, über die ganze Breite und obenauf */
async function expectSheet(page: Page, panel: Locator) {
  await expect(panel).toBeVisible();
  const { width, height } = page.viewportSize()!;
  await expect.poll(async () => { const b = await box(panel); return [Math.round(b.x), Math.round(b.width), Math.round(b.y + b.height), b.y >= 51]; }).toEqual([0, width, height, true]);
  expect(await panel.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 24)) && el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 6)); })).toBe(true);
}
/** Jeder Knopf, jedes Feld des Blatts lässt sich ins Bild rollen und liegt dort obenauf; nichts ragt seitlich heraus */
const unreachable = (panel: Locator) => panel.evaluate((el) => [...el.querySelectorAll<HTMLElement>('button, input, select, a')].filter((x) => x.getClientRects().length > 0).flatMap((x) => {
  x.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = x.getBoundingClientRect();
  const target = x.matches(':disabled') ? x.parentElement! : x, top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const bad = r.left < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5 || !top || !(target.contains(top) || top.contains(x));
  return bad ? [x.getAttribute('data-testid') ?? x.getAttribute('aria-label') ?? x.textContent ?? x.tagName] : [];
}));

for (const [width, height] of SIZES) {
  test(`${width} × ${height}: „Stand“ und Formationstabelle sind Blätter mit allen Feldern; „Görüntü“ und der Schalter der Formationszeichnungen passen`, TAG, async ({ page, worker }) => {
    await open(page, worker, width, height);
    await test.step('Stand', async () => {
      await page.getByTestId('formation-asof').tap();
      const panel = page.getByTestId('formation-asof-panel');
      await expectSheet(page, panel);
      await expect(panel.getByText(msg('formation.asof.title'), { exact: true })).toHaveCount(1);
      for (const id of ['mode-live', 'mode-past', 'date', 'time', 'cancel', 'apply', 'quick-1d']) {
        const part = panel.locator(`[data-testid="formation-asof-${id}"]`);
        if (await part.count()) await part.scrollIntoViewIfNeeded();
      }
      expect(await unreachable(panel)).toEqual([]);
      // Safari gibt einem Datumsfeld mit eigenem Aussehen seine Eigenbreite: es lag unter dem Zeitfeld (Simulator, 2026-12-25)
      await expect(panel.getByTestId('formation-asof-date')).toHaveCSS('appearance', 'none');
      await closeX(page).tap();
      await expect(panel).toHaveCount(0);
    });
    await test.step('Formationstabelle', async () => {
      await page.getByTestId('formation-strip-button').tap();
      const card = page.getByTestId('formation-strip-card');
      await expectSheet(page, card);
      await expect(card.getByTestId('strip-totals')).toBeAttached();
      await expectTotalsUnderCells(card);
      expect(await unreachable(card)).toEqual([]);
      expect((await box(card.locator('[data-testid^="strip-cells-"]').first())).height).toBeGreaterThanOrEqual(39);
      await closeX(page).tap();
      await expect(card).toHaveCount(0);
    });
    await test.step('Görüntü', async () => {
      await phoneButton(page, 'image').tap();
      await expect(sheet(page)).toHaveCount(1);
      await expectSheet(page, sheet(page));
      expect(await unreachable(sheet(page))).toEqual([]);
      await closeX(page).tap();
      await expect(sheet(page)).toHaveCount(0);
    });
    // „Formationszeichnungen“ ist ein Schalter ohne Menü (wie im Web): ganz sichtbar und umschaltbar
    await test.step('Formationszeichnungen', async () => {
      const toggle = page.getByTestId('formation-drawings-toggle');
      expect(await unreachable(page.getByTestId('phone-bottom'))).toEqual([]);
      const before = await toggle.getAttribute('aria-pressed');
      await toggle.tap();
      await expect(toggle).not.toHaveAttribute('aria-pressed', before!);
      await toggle.tap();
    });
  });
}

test('Drehen schließt „Stand“ und die Tabelle; ein Tipp daneben und Escape auch; es ist nur ein Blatt offen', TAG, async ({ page, worker }) => {
  await open(page, worker);
  const asof = page.getByTestId('formation-asof-panel'), strip = page.getByTestId('formation-strip-card');
  await page.getByTestId('formation-strip-button').tap();
  await expect(strip).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(strip).toHaveCount(0);
  await page.getByTestId('formation-asof').tap();
  await expect(asof).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(asof).toHaveCount(0);
  await page.getByTestId('formation-strip-button').tap();
  await page.keyboard.press('Escape');
  await expect(strip).toHaveCount(0);
  await page.getByTestId('formation-strip-button').tap();
  await page.touchscreen.tap(195, 30);
  await expect(strip).toHaveCount(0);
  await page.getByTestId('formation-strip-button').tap();
  await phoneButton(page, 'alarm').tap();
  await expect(strip).toHaveCount(0);
  await expect(sheet(page)).toHaveCount(1);
});

for (const lang of ['tr', 'en', 'de'] as Lang[]) {
  test(`${lang}: jedes Blatt nennt seinen Titel nur einmal`, TAG, async ({ page, worker }) => {
    await page.addInitScript((l) => localStorage.setItem('grid-robot-locale', JSON.stringify({ state: { locale: l }, version: 0 })), lang);
    await open(page, worker, 360, 740);
    for (const [id, key] of [['alarm', 'formation.alarm.menu'], ['layers', 'cw.layers'], ['license', 'analysis.license']] as const) {
      await phoneButton(page, id).tap();
      await expect(sheet(page)).toHaveCount(1);
      await expect(sheet(page).getByText(msg(key, undefined, lang), { exact: true }).locator('visible=true')).toHaveCount(1);
      await closeX(page).tap();
      await expect(sheet(page)).toHaveCount(0);
    }
    await openAppMenu(page);
    await page.getByTestId('news-button').tap();
    const news = page.getByTestId('news-card');
    await expect(news).toBeVisible();
    await expect(news.getByText(msg('news.title', undefined, lang), { exact: true }).locator('visible=true')).toHaveCount(1);
  });
}

test('Ein Blatt nimmt den Tastaturfokus und gibt ihn an seine Taste zurück', TAG, async ({ page, worker }) => {
  await open(page, worker);
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[data-phone-sheet]'));
  for (const trigger of [phoneButton(page, 'layers'), phoneButton(page, 'alarm'), page.getByTestId('chart-card-open'), page.getByTestId('formation-strip-button'), page.getByTestId('formation-asof'), page.getByTestId('phone-menu')]) {
    await trigger.tap();
    await expect(sheet(page)).toHaveCount(1);
    await expect.poll(inside).toBe(true);
    await closeX(page).tap();
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.getAttribute('data-testid')}`), `${trigger}`).toBe(await trigger.evaluate((el) => `BUTTON ${el.getAttribute('aria-label') ?? el.getAttribute('data-testid')}`));
  }
});

/** Das Logo der Chart-Bibliothek (Lizenz): ganz sichtbar und antippbar */
const logoCovered = (page: Page) => page.locator('#tv-attr-logo').evaluate((logo) => {
  const r = logo.getBoundingClientRect();
  return [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]]
    .filter(([x, y]) => !logo.contains(document.elementFromPoint(x, y))).map(([x, y]) => `${Math.round(x)},${Math.round(y)} ${document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label') ?? document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid')}`);
});
const paneHeights = (page: Page) => page.getByTestId('chart-workspace').locator('table').first().evaluate((table) =>
  [...table.querySelectorAll('tr')].filter((r) => r.querySelector('canvas') && r.children.length === 3 && getComputedStyle(r).display !== 'none').map((r) => Math.round(r.getBoundingClientRect().height)).slice(0, -1));

/** Höhe eines eingeklappten Bereichs (px) */
const COLLAPSED = 32;
for (const [width, height] of SIZES) {
  test(`${width} × ${height}: das TradingView-Logo ist frei; offene Indikatorbereiche sind höher als eingeklappte`, TAG, async ({ page, worker }) => {
    await open(page, worker, width, height);
    await expect.poll(async () => (await paneHeights(page)).length).toBe(3);
    await expect.poll(() => logoCovered(page)).toEqual([]);
    const [price, ...rest] = await paneHeights(page);
    for (const h of rest) expect(h).toBeGreaterThan(COLLAPSED);
    expect(price).toBeGreaterThanOrEqual(90);
    // Nach dem Drehen gilt dasselbe
    // Unter 640 px Höhe im Hochformat ist die Drehung kein echtes Telefonmaß: dann quer wie ein iPhone SE (667 × 375)
    await page.setViewportSize(width < height && height < 640 ? { width: 667, height: 375 } : { width: height, height: width });
    await chartReady(page);
    await expect.poll(() => logoCovered(page)).toEqual([]);
    await expect.poll(async () => Math.min(...(await paneHeights(page)).slice(1))).toBeGreaterThan(COLLAPSED);
  });
}

test('360 px: der Produktname steht ganz in seiner Taste', TAG, async ({ page, worker }) => {
  await open(page, worker, 360, 740);
  const input = page.getByTestId('formation-symbol').locator('input');
  await expect(input).toHaveValue('EURUSD');
  expect(await input.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test('Texte für den Finger: Linienmenü und Hinweis-Einstellungen nennen keine Mausklicks', TAG, async ({ page, worker }) => {
  await open(page, worker);
  await page.getByTestId('workspace-settings').tap();
  const dialog = page.getByTestId('chart-workspace-settings');
  await dialog.getByRole('searchbox').fill(msg('cw.lineMenu'));
  await expect(dialog.locator('select').filter({ hasText: msg('cw.lineMenu.phone.both') })).toHaveCount(1);
  await expect(dialog.getByText(msg('cw.lineMenu.both'))).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: msg('ui.close'), exact: true }).first().tap();
  await expect(dialog).toHaveCount(0);
  await openAppMenu(page);
  await page.getByTestId('settings-open').locator('visible=true').tap();
  await page.getByTestId('settings-nav-appearance').tap();
  const trial = page.getByTestId('settings-try');
  await trial.scrollIntoViewIfNeeded();
  await expect(trial).toHaveText(msg('sdlg.try.phone'));
  await trial.tap();
  await expect(page.getByRole('tooltip')).toContainText(msg('sdlg.try.text'));
});

/** Ohne Mıknatıs gezeichnete Trendlinie, gewählt */
async function drawLine(page: Page) {
  await hideFormationDrawings(page);
  const magnet = page.getByRole('button', { name: msg('cw.magnet'), exact: true });
  if ((await magnet.getAttribute('aria-pressed')) === 'true') await magnet.tap();
  await chartReady(page);
  await page.getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).tap();
  await page.getByTestId('tool-trend-line').tap();
  const c = await box(page.getByTestId('analysis-chart'));
  const a = { x: c.x + 40, y: c.y + c.height * 0.2 }, b = { x: c.x + 150, y: c.y + c.height * 0.35 };
  await page.touchscreen.tap(a.x, a.y);
  await page.touchscreen.tap(b.x, b.y);
  await page.waitForTimeout(600);
  const bar = page.getByTestId('drawing-floating-toolbar');
  if (!(await bar.isVisible())) await page.touchscreen.tap((a.x + b.x) / 2, (a.y + b.y) / 2);
  await expect(bar).toBeVisible();
  return { a, b, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

test('Zeichnungsleiste offen: ein Blatt legt sich darüber, danach ist die untere Reihe frei; Drehen lässt die Leiste stehen', TAG, async ({ page, worker }) => {
  await open(page, worker);
  await drawLine(page);
  const bar = page.getByTestId('drawing-floating-toolbar');
  await page.getByTestId('chart-card-open').tap();
  await expect(sheet(page)).toHaveCount(1);
  await closeX(page).tap();
  await expect(sheet(page)).toHaveCount(0);
  // Wie im Web hebt ein Tipp außerhalb des Charts die Auswahl auf: die untere Reihe ist wieder frei
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId('phone-bottom')).toBeVisible();
  await drawLine(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(bar).toBeVisible();
  await expect.poll(() => bar.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; })).toBe(true);
});

test('Ziehen der Zeichnung: die Leiste verschwindet und kommt zurück', TAG, async ({ page, worker }) => {
  await open(page, worker);
  const { mid } = await drawLine(page);
  const finger = await Finger.on(page), bar = page.getByTestId('drawing-floating-toolbar');
  await finger.startMove(mid, { x: mid.x, y: mid.y + 60 });
  await finger.slide(mid, { x: mid.x, y: mid.y + 60 });
  await expect(bar).toBeHidden();
  await finger.up();
  await expect(bar).toBeVisible();
});

test('Fadenkreuz offen: die orange Taste blendet aus und ein, ein Blatt öffnet darüber, ein Hinweis-Chip rückt unter die Preiszeile', TAG, async ({ page, worker }) => {
  await open(page, worker, 390, 844, '&symbol=EURUSD&zone=yok');
  const finger = await Finger.on(page), c = await box(page.getByTestId('analysis-chart'));
  const row = page.getByTestId('phone-crosshair-row');
  await finger.press({ x: c.x + c.width / 2, y: c.y + c.height * 0.3 }, 300);
  await expect(row).toBeVisible();
  const chip = page.getByTestId('phone-notices');
  if (await chip.count()) await expect.poll(async () => (await box(chip)).y).toBeGreaterThanOrEqual((await box(row)).y + (await box(row)).height - 1);
  await page.getByTestId('phone-toggle').tap();
  await expect(row).toBeVisible();
  await page.getByTestId('phone-toggle').tap();
  await phoneButton(page, 'layers').tap();
  await expectSheet(page, sheet(page));
  await closeX(page).tap();
  await expect(sheet(page)).toHaveCount(0);
});

test('Vergrößerter Indikatorbereich: das Fadenkreuz geht darin auf, die Zeile bleibt antippbar', TAG, async ({ page, worker }) => {
  await open(page, worker);
  const rsi = page.getByTestId('workspace-indicator-values').locator('[data-system-row="rsi"] button');
  await rsi.tap();
  await sheet(page).locator('[data-pane-action="maximize"]').tap();
  await expect.poll(async () => (await paneHeights(page)).length).toBe(1);
  const finger = await Finger.on(page), c = await box(page.getByTestId('analysis-chart'));
  await finger.press({ x: c.x + c.width / 2, y: c.y + c.height / 2 }, 300);
  await expect(page.getByTestId('phone-crosshair-row')).toBeVisible();
  await rsi.tap();
  await expectSheet(page, sheet(page));
});

test('Tasten aus: die Einstellungen eines Indikators erreicht man über den Langdruck auf seine Linie oder nach „Butonlar“', TAG, async ({ page, worker }) => {
  await open(page, worker);
  await page.getByTestId('phone-toggle').tap();
  await expect(page.getByTestId('workspace-indicator-values').getByTestId('legend-row')).toHaveCount(0);
  await page.getByTestId('phone-toggle').tap();
  await page.getByTestId('workspace-indicator-values').locator('[data-system-row="rsi"] button').tap();
  await expect(sheet(page)).toContainText(msg('cw.indicatorSettings'));
});

test('Texte sprechen auf dem Telefon von Tippen, auf dem Desktop von Klicken; sie wechseln mit der Breite', TAG, async ({ page, worker }) => {
  worker.state.favorites[DEMO_ID] = [];
  await open(page, worker);
  await page.getByTestId('phone-favorites').tap();
  const empty = page.getByTestId('favorites-empty');
  await expect(empty).toHaveText(translate('tr', 'formation.fav.empty', undefined, true));
  await expect(empty).toContainText('dokunun');
  await page.setViewportSize({ width: 1440, height: 900 });
  if (await empty.count() === 0) await page.getByTestId('chart-rail-favorites').click();
  await expect(empty).toHaveText(msg('formation.fav.empty'));
});

// Drei Befunde aus Safari im iPhone-Simulator (2026-12-25): Chromium zeigt sie nicht von selbst, darum misst der Test die Ursache
test('iPhone: die Unterlängen der Tastentexte (g, j, y, ç) sind nicht abgeschnitten', TAG, async ({ page, worker }) => {
  await open(page, worker);
  const cut = await page.locator('[data-phone-label]:visible').evaluateAll((labels) => labels.flatMap((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = Math.max(...[...range.getClientRects()].map((r) => r.bottom)), box = el.getBoundingClientRect().bottom;
    return text > box + 0.5 ? [`${el.textContent}: ${(text - box).toFixed(1)} px`] : [];
  }));
  expect(cut).toEqual([]);
});

test('iPhone: ein langer Druck auf eine Taste markiert ihren Text nicht; Felder bleiben markierbar, der Desktop bleibt', TAG, async ({ page, worker }) => {
  await open(page, worker);
  const selectable = () => page.locator('[data-chart-page] button:visible, [data-phone-sheet] button:visible').evaluateAll((all) => all.filter((el) => getComputedStyle(el).userSelect !== 'none').map((el) => el.getAttribute('data-testid') ?? el.textContent));
  expect(await selectable()).toEqual([]);
  await phoneButton(page, 'layers').tap();
  await expectSheet(page, sheet(page));
  expect(await selectable()).toEqual([]);
  await closeX(page).tap();
  expect(await page.locator('[data-chart-page] input:visible').first().evaluate((el) => getComputedStyle(el).userSelect)).not.toBe('none');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId('timeframe-H4')).toHaveCSS('user-select', 'auto');
});

test('Die Seite selbst vergrößert sich nicht (Tipp in ein Feld, zwei Finger auf den Tasten); nach dem Verlassen der Telefon-Anordnung wie vorher', TAG, async ({ page, worker }) => {
  await open(page, worker);
  // Gültig ist das letzte `meta`
  const scale = () => page.evaluate(() => [[...document.querySelectorAll<HTMLMetaElement>('meta[name="viewport"]')].at(-1)!.content, getComputedStyle(document.documentElement).touchAction]);
  const fixed = ['width=device-width, initial-scale=1, maximum-scale=1', 'pan-x pan-y'];
  await expect.poll(scale).toEqual(fixed);
  // Next.js hängt sein eigenes nach dem Laden noch einmal an
  await page.evaluate(() => { const m = document.createElement('meta'); m.name = 'viewport'; m.content = 'width=device-width, initial-scale=1'; document.head.append(m); });
  await expect.poll(scale).toEqual(fixed);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(scale).toEqual(['width=device-width, initial-scale=1', 'auto']);
});
