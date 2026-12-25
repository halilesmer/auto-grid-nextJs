/**
 * UI-39 Telefon-Anordnung von /chart (Plan 1224-A18, Schritt A18.1): Tasten oben, links, rechts und unten, der Chart dazwischen;
 * die orange Taste blendet alle Tasten aus und ein. Gilt unter 640 px Breite und im Querformat (Höhe bis 480 px, Breite unter 1024 px).
 */
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { chartReady } from '../fixtures/chart-ready';
import { groupZones, makeZone } from '../fixtures/data';
import { fixtureTrend, seedFixtureTrend } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';
import { openAppMenu, openNotices, pickTimeframe } from '../fixtures/phone';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';

const TAG = { tag: '@UI-39' };
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const bars = parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8'))).bars;
const PARTS = ['chart-topbar', 'phone-left', 'phone-right', 'phone-bottom'];
const SIZES = [[360, 740], [390, 844], [430, 932], [844, 390], [375, 553]] as const;

test.beforeEach(({ page }) => seedFixtureTrend(page, fixtureTrend('gar-buy-h4-01')));

async function open(page: Page, worker: MockWorker, query = '&symbol=EURUSD') {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
  await page.goto(`/chart?account=${DEMO_ID}${query}`);
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
}
const box = async (l: Locator) => (await l.boundingBox())!;
const chart = (page: Page) => page.getByTestId('analysis-chart');
const toggle = (page: Page) => page.getByTestId('phone-toggle');
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const [width, height] of SIZES) {
  test(`${width} × ${height}: Tasten im Fenster, Chart zwischen den Leisten, kein waagerechtes Scrollen`, TAG, async ({ page, worker }) => {
    await page.setViewportSize({ width, height });
    await open(page, worker);
    for (const part of PARTS) await expect(page.getByTestId(part)).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    // Jede Taste liegt im Fenster; die Seitenspalten rollen in sich, dort zählt die Spalte
    const outside = await page.evaluate(() => [...document.querySelectorAll('[data-testid="chart-topbar"], [data-testid="phone-bottom"], [data-testid="phone-left"], [data-testid="phone-right"], [data-testid="phone-toggle"], [data-testid="chart-topbar"] button, [data-testid="phone-bottom"] button')]
      .filter((el) => !el.closest('[data-testid="formation-forms"]'))
      .map((el) => ({ name: el.getAttribute('aria-label') ?? el.getAttribute('data-testid'), r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5))
      .map(({ name }) => name));
    expect(outside).toEqual([]);
    // Die Leisten und der Chart überdecken sich nicht
    const c = await box(chart(page)), top = await box(page.getByTestId('chart-topbar')), bottom = await box(page.getByTestId('phone-bottom'));
    const left = await box(page.getByTestId('phone-left')), right = await box(page.getByTestId('phone-right'));
    expect(c.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
    expect(c.y + c.height).toBeLessThanOrEqual(bottom.y + 1);
    expect(c.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
    expect(c.x + c.width).toBeLessThanOrEqual(right.x + 1);
    expect(bottom.y + bottom.height).toBeCloseTo(height, 0);
    expect(c.height).toBeGreaterThan(180);
    // Produkt und Zeiteinheit stehen oben im Chart, nicht über der Zeitachse (Variante `phone:` in Hoch- und Querformat)
    const title = await box(page.getByText('EURUSD H4', { exact: true }));
    expect(title.y - c.y).toBeLessThan(12);
    expect(title.x - c.x).toBeLessThan(12);
  });
}

for (const [width, height] of [[360, 740], [844, 390]] as const) test(`Beschriftungen passen in ihre Tasten, in allen drei Sprachen (${width} × ${height})`, TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width, height });
  await open(page, worker);
  for (const lang of ['tr', 'en', 'de']) {
    await page.evaluate((l) => localStorage.setItem('grid-robot-locale', JSON.stringify({ state: { locale: l }, version: 0 })), lang);
    await page.reload();
    await expect(page.getByTestId('phone-bottom')).toBeVisible();
    const cut = await page.evaluate(() => [...document.querySelectorAll('[data-phone-label]')].filter((el) => {
      const r = el.getBoundingClientRect(), b = el.closest('button')!.getBoundingClientRect();
      return r.width > 0 && (el.scrollWidth > el.clientWidth || r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.bottom > b.bottom + 0.5);
    }).map((el) => el.textContent));
    expect(cut, lang).toEqual([]);
  }
});

test('Reihenfolge der Tasten wie im Entwurf', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  const labels = (id: string) => page.getByTestId(id).locator('[data-phone-label]').evaluateAll((els) => els.map((el) => el.getAttribute('data-phone-label')));
  expect(await labels('phone-left')).toEqual(['select', 'lines', 'fib', 'patterns', 'projections', 'shapes', 'text', 'symbols', 'measure', 'zoom', 'toolFavorites']);
  expect(await labels('phone-right')).toEqual(['favorites', 'card', 'magnet', 'keep', 'lock', 'visibility', 'link', 'remove']);
  expect(await labels('phone-bottom')).toEqual(['indicators', 'trend', 'trendSettings', 'layers', 'formationDrawings', 'undo', 'redo', 'resetView', 'settings', 'fullscreen']);
  expect(await labels('chart-topbar')).toEqual(['menu', 'favorite', 'alarm', 'more', 'search', 'table', 'conditions', 'range', 'live', 'image', 'license']);
});

test('Die orange Taste blendet alle Tasten aus und ein; ein Tipp auf den Chart ändert nichts; die Wahl bleibt nach dem Neuladen', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await chartReady(page);
  const before = await box(chart(page));
  const range = await chart(page).getAttribute('data-visible-range');
  // Ein Tipp auf die freie Fläche schließt nichts
  await page.mouse.click(before.x + before.width / 2, before.y + 30);
  for (const part of PARTS) await expect(page.getByTestId(part)).toBeVisible();

  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
  await toggle(page).click();
  for (const part of PARTS) await expect(page.getByTestId(part)).toBeHidden();
  await expect.poll(async () => { const b = await box(chart(page)); return [b.x, b.y, Math.round(b.width), Math.round(b.height)]; }).toEqual([0, 0, 390, 844]);
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  // Die letzte Kerze bleibt im Bild: das rechte Ende des sichtbaren Bereichs ändert sich nicht
  const right = (r: string | null) => Number(r!.split(/[,|]/).at(-1));
  await expect.poll(async () => Math.abs(right(await chart(page).getAttribute('data-visible-range')) - right(range))).toBeLessThanOrEqual(1);

  await page.reload();
  await expect(chart(page)).toHaveAttribute('data-bars', /^[1-9]\d*$/);
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('chart-topbar')).toBeHidden();
  await toggle(page).click();
  await expect.poll(async () => (await box(chart(page))).height).toBeCloseTo(before.height, 0);
});

test('Drehen des Telefons ändert den Zustand der Tasten nicht', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await expect(page.getByTestId('phone-left')).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  for (const part of PARTS) await expect(page.getByTestId(part)).toBeVisible();
  await toggle(page).click();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const part of PARTS) await expect(page.getByTestId(part)).toBeHidden();
  await expect(toggle(page)).toBeVisible();
});

test('Ohne Vollbild-Unterstützung fehlt die Taste „Tam ekran“, die vier übrigen füllen die Reihe', TAG, async ({ page, worker }) => {
  await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }));
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  const label = (id: string) => page.getByTestId('phone-bottom').locator(`button:has([data-phone-label="${id}"])`);
  await expect(label('settings')).toBeVisible();
  await expect(label('fullscreen')).toHaveCount(0);
  const undo = await box(label('undo')), settings = await box(label('settings'));
  expect(settings.x + settings.width).toBeGreaterThan(375);
  expect(undo.width).toBeGreaterThan(80);
});

test('„Menü“ ersetzt die App-Leiste: Seiten, Nachrichten, Einstellungen, Verbindung und Bot stoppen', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await expect(page.getByTestId('app-nav')).toBeHidden();
  await openAppMenu(page);
  const nav = page.getByTestId('app-nav');
  for (const id of ['news-button', 'settings-open', 'connection-chip', 'nav-tools-group']) await expect(nav.getByTestId(id)).toBeVisible();
  await expect(nav.getByRole('link', { name: msg('nav.stats') })).toBeVisible();
  await nav.getByTestId('connection-chip').click();
  await page.getByTestId('header-stop-bot').click();
  // Der Bestätigungsdialog bleibt offen, obwohl er aus dem Menü kommt
  await expect(page.locator('[role="dialog"][aria-modal="true"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await nav.getByRole('link', { name: msg('nav.stats') }).click();
  await expect(page).toHaveURL(/\/stats/);
  await expect(page.getByTestId('app-nav')).toBeVisible();
});

test('„Diğer“ enthält M1, M5, M30, W1 und MN und nennt die gewählte Zeiteinheit', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await pickTimeframe(page, 'W1');
  await expect.poll(() => new URL(page.url()).searchParams.get('tf')).toBe('W1');
  await expect(page.getByTestId('phone-tf-more')).toContainText('W1');
  await page.getByTestId('phone-tf-more').click();
  for (const tf of ['M1', 'M5', 'M30', 'W1', 'MN']) await expect(page.getByTestId(`timeframe-${tf}`)).toBeVisible();
  await page.getByTestId('timeframe-M5').click();
  // Außerhalb der Formations-Zeiteinheiten: „Ara“ ist aus, der Hinweis steht in der Liste
  await expect(page.getByTestId('phone-scan-off')).toBeDisabled();
  await openNotices(page);
  await expect(page.getByTestId('formation-off-tf')).toBeVisible();
});

test('„Favoriler“ und „Kart“ öffnen dieselbe Karte auf ihrem Reiter; der Stern setzt den Favoriten', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await page.getByTestId('phone-favorites').click();
  await expect(page.getByTestId('chart-card-tab-favorites')).toHaveAttribute('aria-selected', 'true');
  // Das Blatt (A18.2) liegt über den Tasten der rechten Spalte: erst schließen, dann die andere Taste
  const card = page.getByTestId('chart-floating-card');
  await card.getByTestId('phone-sheet-close').click();
  await expect(card).toHaveCount(0);
  await page.getByTestId('chart-card-open').click();
  await expect(page.getByTestId('chart-card-tab-conditions')).toHaveAttribute('aria-selected', 'true');
  await card.getByTestId('phone-sheet-close').click();
  await expect(card).toHaveCount(0);
  const star = page.getByTestId('phone-favorite'), was = await star.getAttribute('aria-pressed');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', was === 'true' ? 'false' : 'true');
});

test('Hinweise stehen gesammelt hinter einer Taste; bei ausgeblendeten Tasten zeigt die orange Taste ihre Zahl', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker, '&symbol=EURUSD&zone=yok');
  const chip = page.getByTestId('phone-notices');
  await expect(chip).toBeVisible();
  const count = Number(await chip.getAttribute('data-count'));
  expect(count).toBeGreaterThan(0);
  await expect(page.getByTestId('phone-notices-list')).toBeHidden();
  await openNotices(page);
  await toggle(page).click();
  await expect(page.getByTestId('phone-notices-list')).toBeHidden();
  await expect(chip).toBeHidden();
  await expect(page.getByTestId('phone-toggle-count')).toHaveText(String(count));
});

test('Untermenüs der rechten und linken Spalte bleiben im Fenster', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page, worker);
  for (const [part, name] of [['phone-left', 'cw.rail.linesMenu'], ['phone-right', 'cw.rail.trash']] as const) {
    await page.getByTestId(part).getByRole('button', { name: msg(name), exact: true }).click();
    const panel = page.locator('[data-dropdown-panel]');
    await expect(panel).toBeVisible();
    await expect.poll(async () => { const b = await box(panel); return b.x >= 0 && b.x + b.width <= 360 && b.y >= 0 && b.y + b.height <= 740; }).toBe(true);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  }
});

test('Tablet und Desktop behalten ihre Anordnung', TAG, async ({ page, worker }) => {
  for (const [width, height] of [[1440, 900], [1024, 480], [768, 1024], [640, 800]] as const) {
    await page.setViewportSize({ width, height });
    await open(page, worker);
    await expect(page.getByTestId('chart-topbar')).toBeVisible();
    await expect(page.getByTestId('chart-topbar-row1')).toBeVisible();
    await expect(page.getByTestId('app-nav')).toBeVisible();
    await expect(page.getByTestId('phone-toggle')).toHaveCount(0);
  }
});

test('Tasten der Spalten behalten die Auswahl: „Seçileni kaldır“ löscht die gewählte Zeichnung', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await chartReady(page);
  await page.getByRole('button', { name: msg('cw.rail.fibMenu'), exact: true }).click();
  await page.getByTestId('tool-fib-retracement').click();
  // Eine andere Taste (Magnet) nimmt das gewählte Werkzeug nicht weg
  await page.getByRole('button', { name: msg('cw.magnet'), exact: true }).click();
  const c = await box(chart(page));
  await page.mouse.click(c.x + 40, c.y + 60);
  await page.mouse.move(c.x + 90, c.y + 90);
  await page.mouse.click(c.x + 140, c.y + 130);
  const drawings = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('grid-robot-chart-workspaces-v1') || '{}').documents ?? {}).flatMap((d) => JSON.parse((d as { drawings: string }).drawings || '[]')).length);
  await expect.poll(drawings).toBe(1);
  await page.getByRole('button', { name: msg('cw.rail.trash'), exact: true }).click();
  const remove = page.getByRole('button', { name: msg('cw.rail.removeSelected'), exact: true });
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect.poll(drawings).toBe(0);
});

for (const [width, height] of [[390, 844], [844, 390]] as const) test(`Die Formationstabelle liegt über den Tasten (${width} × ${height})`, TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width, height });
  await open(page, worker);
  await page.getByTestId('formation-strip-button').click();
  const card = page.getByTestId('formation-strip-card');
  await expect(card).toBeVisible();
  // Schließen-Knopf und Kopfzeile sind wirklich obenauf, nicht nur vorhanden
  await expect.poll(() => card.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [[r.left + 20, r.top + 12], [r.right - 20, r.top + 18], [r.left + r.width / 2, r.top + 30]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
  })).toBe(true);
  await page.getByTestId('formation-strip-close').click();
  await expect(card).toHaveCount(0);
});

test('Im Vollbild verlässt „Ayarlar“ aus dem Menü das Vollbild, das Fenster ist sichtbar', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await page.getByTestId('phone-bottom').getByRole('button', { name: msg('analysis.chart.fullscreen'), exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await openAppMenu(page);
  await page.getByTestId('app-nav').getByTestId('settings-open').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(page.getByTestId('settings-dialog')).toBeVisible();
});

test('Zurück zur Tablet-Breite hält die geschlossene Karte ihren Platz unter dem Chart frei', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await page.setViewportSize({ width: 768, height: 1024 });
  const card = page.getByTestId('chart-floating-card');
  await expect(card).toBeVisible();
  await expect.poll(async () => page.getByTestId('formation-main').evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--floating-card')))).toBeCloseTo((await box(card)).height + 4, 0);
});
