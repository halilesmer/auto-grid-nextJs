/**
 * UI-22 One chart without modes (plan 1107-A21, step U4-4a): /chart has no mode switch, shows all nine timeframes, draws the
 * formation layer on D1/H4/H1/M15 and the setup layers of the symbol on the same chart. Old links keep working.
 * Lib tests of the URL model: chart-url-lib.spec.ts.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { CHART_TIMEFRAMES } from '../../src/lib/analysis/candles';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { MOCK_API } from '../fixtures/env';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { fixtureTrend, seedFixtureTrend } from '../fixtures/formation-trend';
import { PHONE_MAIN_TFS } from '../fixtures/phone';
import { pickTimeframe } from '../fixtures/timeframe';

// Formations compute on the user's trend line (FRM-41); the fixture shows its formation with its setting
test.beforeEach(({ page }) => seedFixtureTrend(page, fixtureTrend('gar-buy-h4-01')));

const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const fixtureBars = parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8'))).bars;
const WORKSPACE_KEY = 'chartfo-chart-workspaces-v1';

/** EURUSD with one setup and the H4 candles of the formation fixture */
function serve(worker: MockWorker) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = fixtureBars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
}

async function open(page: Page, worker: MockWorker, query: string) {
  serve(worker);
  await page.goto(`/chart?account=${DEMO_ID}${query}`);
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const cardTab = (page: Page, id: string) => page.getByTestId(`chart-card-tab-${id}`);
const param = (page: Page, key: string) => new globalThis.URL(page.url()).searchParams.get(key);

test.describe('UI-22 Ein Chart ohne Modi', () => {
  test('Die Seite hat keinen Modus-Schalter', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD');
    await expect(page.getByTestId('chart-page')).toBeVisible();
    await expect(page.locator('[data-testid="chart-mode"], [data-testid^="chart-mode-"]')).toHaveCount(0);
  });

  for (const [name, size] of [['375 px', { width: 375, height: 812 }], ['812 × 375 px', { width: 812, height: 375 }], ['1024 px', { width: 1024, height: 768 }], ['1440 px', { width: 1440, height: 900 }]] as const) {
    test(`Alle neun Zeiteinheiten stehen auf dem Chart, ${name}: kein waagerechtes Scrollen`, { tag: '@UI-22' }, async ({ page, worker }) => {
      await page.setViewportSize(size);
      await open(page, worker, '&symbol=EURUSD');
      const select = page.getByTestId('timeframe-select');
      if (size.width < 640 || size.height <= 480) {
        // Telefon (UI-39): vier Zeiteinheiten haben eine Taste, die übrigen fünf stehen im Menü „Diğer“
        await expect(select.locator('[data-testid^="timeframe-"]')).toHaveCount(PHONE_MAIN_TFS.length);
        await page.getByTestId('phone-tf-more').click();
        await expect(page.locator('[data-testid^="timeframe-"]:not([data-testid="timeframe-select"])')).toHaveCount(CHART_TIMEFRAMES.length);
        for (const tf of CHART_TIMEFRAMES) await expect(page.getByTestId(`timeframe-${tf}`)).toBeAttached();
      } else {
        // Desktop (UI-44): die Favoriten in der Leiste, alle neun im Menü hinter dem Pfeil
        for (const tf of PHONE_MAIN_TFS) await expect(select.getByTestId(`timeframe-${tf}`)).toBeVisible();
        await page.getByTestId('timeframe-more').click();
        for (const tf of CHART_TIMEFRAMES) await expect(page.getByTestId(`tf-menu-${tf}`)).toBeVisible();
      }
      expect(await noOverflow(page)).toBe(true);
    });
  }

  test('Ohne tf öffnet der Chart auf H4; ein Klick auf eine Zeiteinheit schreibt tf', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD');
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await pickTimeframe(page, 'W1');
    await expect.poll(() => param(page, 'tf')).toBe('W1');
    await page.getByTestId('timeframe-H4').click();
    await expect.poll(() => param(page, 'tf')).toBeNull();
  });

  test('Auf M5 ist die Formationsebene leer mit Hinweis; Stand und Bild sind aus, der Alarm bleibt an', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD&tf=M5');
    await expect(page.getByTestId('formation-off-tf')).toBeVisible();
    await expect(page.getByTestId('formation-overlay')).toHaveCount(0);
    await expect(page.getByTestId('formation-asof')).toBeDisabled();
    await expect(page.getByTestId('formation-shot')).toBeDisabled();
    await expect(page.getByTestId('formation-alarm')).toBeEnabled();
    await expect(page.getByTestId('formation-forms-empty')).toBeVisible();
  });

  test('Der Hinweis auf M5 lässt sich mit dem X schließen', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD&tf=M5');
    const note = page.getByTestId('formation-off-tf');
    await expect(note).toBeVisible();
    await note.getByTestId('notice-dismiss').click();
    await expect(note).toHaveCount(0);
  });

  test('Auf H4 stehen die Formationszeichnung und die Setup-Ebenen auf demselben Chart', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD&form=GAR');
    await expect(page.getByTestId('formation-overlay')).toBeAttached();
    // One card (U4-4b): open from lg, its tab "Overview" holds the setup of the symbol
    await expect(page.getByTestId('chart-panel')).toContainText('EURUSD');
    await cardTab(page, 'overview').click();
    await expect(page.getByTestId('chart-card-overview')).toBeVisible();
    await expect(page.getByTestId('formation-off-tf')).toHaveCount(0);
    await expect(page.getByTestId('formation-asof')).toBeEnabled();
  });

  test('Der Kartentitel ist das Symbol ohne Setup-Nummer, daneben die Formation des Charts; ohne Formation nur das Symbol (1112-A1)', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD&form=GAR');
    const title = page.getByTestId('chart-panel-title');
    await expect(title.getByTestId('chart-card-form')).toHaveText(msg('formation.form.GAR'));
    await expect(title).toHaveText(`EURUSD·${msg('formation.form.GAR')}`);
    await expect(title).not.toContainText('Setup');
    // M5 has no formations: the title is the symbol only
    await pickTimeframe(page, 'M5');
    await expect(title).toHaveText('EURUSD');
    await expect(title.getByTestId('chart-card-form')).toHaveCount(0);
  });

  test('Das Menü „Ebenen“ hat die Gruppen Formation und Setup mit sieben Setup-Schaltern', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD');
    await page.getByTestId('layers-button').click();
    const menu = page.getByTestId('layers-menu');
    await expect(menu.getByTestId('layers-group-formation')).toBeVisible();
    await expect(menu.getByTestId('layers-group-setup')).toBeVisible();
    await expect(menu.getByTestId('layers-group-setup').getByRole('switch')).toHaveCount(7);
  });

  test('Die Formationsreihe zeigt nur Formationen mit Kandidaten auf der Zeiteinheit; ohne Kandidaten steht ein Hinweis', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD');
    await expect(page.locator('[data-testid^="formation-form-"]').first()).toBeVisible();
    await expect(page.getByTestId('formation-forms-empty')).toHaveCount(0);
    // The fixture has one M15 candle only: no candidate, so no button and a note
    await page.getByTestId('timeframe-M15').click();
    await expect(page.locator('[data-testid^="formation-form-"]')).toHaveCount(0);
    await expect(page.getByTestId('formation-forms-empty')).toContainText(msg('chart.formation.noneTf'));
  });

  test('Alte Links: mode wird ignoriert, zone gibt das Symbol, tab=stats öffnet die Seite Statistik', { tag: ['@UI-22', '@UI-23'] }, async ({ page, worker }) => {
    serve(worker);
    for (const link of [`/chart?mode=formation&account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`, `/chart?mode=setup&account=${DEMO_ID}&zone=${ZONE_ID}&tf=H4`, `/chart?mode=free&account=${DEMO_ID}&symbol=EURUSD&tf=H4`]) {
      await page.goto(link);
      await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
      await expect(page.getByTestId('formation-symbol').locator('input')).toHaveValue(/EURUSD/);
      await expect(page.locator('[data-testid^="chart-mode-"]')).toHaveCount(0);
    }
    await page.goto(`/chart?account=${DEMO_ID}&tab=stats&zone=${ZONE_ID}`);
    await expect(page).toHaveURL(/\/stats\?/);
    await expect(page.getByTestId('stats-tab')).toBeVisible();
    await expect(page.getByTestId('analysis-chart')).toHaveCount(0);
  });

  test('/formasyon leitet nach /chart ohne mode weiter und behält den Query-String', { tag: '@UI-22' }, async ({ page, worker }) => {
    void worker;
    await page.goto(`/formasyon?account=${DEMO_ID}&symbol=EURUSD&form=GAR&tf=H1`);
    await expect(page).toHaveURL(/\/chart\?/);
    expect(param(page, 'mode')).toBeNull();
    expect(param(page, 'symbol')).toBe('EURUSD');
    expect(param(page, 'form')).toBe('GAR');
    expect(param(page, 'tf')).toBe('H1');
  });

  test('Der Zeitraum ist im Chart „Alle“; /backtest behält 30 Tage', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD');
    await expect(page.getByTestId('range-trigger')).toContainText(msg('analysis.range.preset.all'));
    expect(param(page, 'range')).toBeNull();
    await page.goto(`/backtest?account=${DEMO_ID}&tab=grid`);
    await expect(page.getByTestId('range-trigger')).toContainText(msg('analysis.range.preset.last30'));
  });

  test('Ein Zeitpunkt in der Vergangenheit (at) fällt weg, wenn die neue Zeiteinheit keine Formationen hat', { tag: '@UI-22' }, async ({ page, worker }) => {
    await open(page, worker, '&symbol=EURUSD&at=2025-10-23T04:00');
    expect(param(page, 'at')).toBe('2025-10-23T04:00');
    await pickTimeframe(page, 'M5');
    await expect.poll(() => param(page, 'at')).toBeNull();
    await expect.poll(() => param(page, 'tf')).toBe('M5');
  });

  test('Die Zeichnungen der drei alten Speicherschlüssel werden beim ersten Öffnen zusammengeführt, die alten bleiben', { tag: '@UI-22' }, async ({ page, worker }) => {
    serve(worker);
    await page.addInitScript(([storageKey, account, source]) => {
      if (localStorage.getItem(storageKey)) return;
      const doc = (drawings: unknown[]) => ({ drawings: JSON.stringify(drawings), indicators: [], images: {}, overlays: {}, alarms: [] });
      const k = (view: string, mode: string) => JSON.stringify([source, view, mode, account, 'EURUSD', '']);
      localStorage.setItem(storageKey, JSON.stringify({ version: 3, documents: {
        [k('analysis', 'free')]: doc([{ id: 'a', type: 'line' }, { id: 'shared', type: 'line' }]),
        [k('analysis', 'setup')]: doc([{ id: 'b', type: 'line' }, { id: 'shared', type: 'line' }]),
        [k('formation', '')]: doc([{ id: 'c', type: 'line' }]),
      } }));
    }, [WORKSPACE_KEY, DEMO_ID, MOCK_API]);
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD`);
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
    const merged = () => page.evaluate((storageKey) => {
      const docs = JSON.parse(localStorage.getItem(storageKey) ?? '{}').documents as Record<string, { drawings: string }>;
      const entry = Object.entries(docs).find(([key]) => JSON.parse(key)[1] === 'chart');
      return entry ? (JSON.parse(entry[1].drawings) as { id: string }[]).map((d) => d.id).sort() : null;
    }, WORKSPACE_KEY);
    await expect.poll(merged).toEqual(['a', 'b', 'c', 'shared']);
    const keys = await page.evaluate((storageKey) => Object.keys(JSON.parse(localStorage.getItem(storageKey) ?? '{}').documents).length, WORKSPACE_KEY);
    expect(keys).toBeGreaterThanOrEqual(4);
  });
  test('Der verknüpfte Zeichnungssatz eines alten Schlüssels geht auf den neuen Schlüssel über; ein vorhandener Link bleibt', { tag: '@UI-22' }, async ({ page, worker }) => {
    serve(worker);
    await page.addInitScript(([storageKey, account, source]) => {
      if (localStorage.getItem(storageKey)) return;
      const doc = { drawings: '[]', indicators: [], images: {}, overlays: {}, alarms: [] };
      const k = (view: string, mode: string, symbol: string) => JSON.stringify([source, view, mode, account, symbol, '']);
      localStorage.setItem(storageKey, JSON.stringify({
        version: 3,
        links: { [k('analysis', 'setup', 'EURUSD')]: '@linked:e2e-set', [k('formation', '', 'EURUSD')]: '@linked:e2e-form', [k('analysis', 'free', 'GBPUSD')]: '@linked:e2e-other' },
        documents: { [k('analysis', 'setup', 'EURUSD')]: doc, [k('formation', '', 'EURUSD')]: doc },
      }));
    }, [WORKSPACE_KEY, DEMO_ID, MOCK_API]);
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD`);
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
    const linksOf = () => page.evaluate((storageKey) => {
      const links = (JSON.parse(localStorage.getItem(storageKey) ?? '{}').links ?? {}) as Record<string, string>;
      return Object.entries(links).filter(([key]) => JSON.parse(key)[1] === 'chart').map(([key, value]) => [JSON.parse(key)[4], value]);
    }, WORKSPACE_KEY);
    // Setup comes before Formation in the order of the old keys; the other symbol is not touched
    await expect.poll(linksOf).toEqual([['EURUSD', '@linked:e2e-set']]);
    // A second open does not change it (the new key exists now)
    await page.reload();
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
    expect(await linksOf()).toEqual([['EURUSD', '@linked:e2e-set']]);
  });

  for (const width of [1024, 1100]) {
    test(`Bei offener Karte (${width} px) ist „Statistik“ im Menü erreichbar, die Kopfleiste hat keine Reiter`, { tag: ['@UI-22', '@UI-23'] }, async ({ page, worker }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, worker, '&symbol=EURUSD');
      await expect(cardTab(page, 'conditions')).toBeVisible();
      await expect(page.getByTestId('chart-topbar').getByRole('tab')).toHaveCount(0);
      await page.getByTestId('app-nav').getByRole('link', { name: msg('nav.stats'), exact: true }).click();
      await expect(page).toHaveURL(/\/stats/);
      await expect(page.getByTestId('analysis-page')).toBeVisible();
    });
  }

  // U4-4b: one card instead of side bar + setup card (decision 1107-A21.4)
  const CARD_TABS = ['conditions', 'overview', 'trades'] as const;

  test('Ab lg gibt es eine rechte Leiste mit zwei Knöpfen und keine schwebende Karte (1107-A21.22)', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD');
    await expect(page.getByTestId('chart-floating-card')).toHaveCount(0);
    await expect(page.getByTestId('chart-rail').getByRole('button')).toHaveCount(2);
    await expect(page.getByTestId('chart-rail-card')).toHaveAccessibleName(msg('chart.rail.card'));
    await expect(page.getByTestId('chart-rail-favorites')).toHaveAccessibleName(msg('chart.rail.favorites'));
    // The card button opens a panel with three tabs; favourites are no tab but the other button
    await expect(page.getByTestId('chart-panel')).toBeVisible();
    for (const id of CARD_TABS) await expect(cardTab(page, id)).toBeVisible();
    await expect(cardTab(page, 'favorites')).toHaveCount(0);
    await expect(page.locator('[data-testid="formation-sidebar"], [data-testid="favorites-strip"], [data-testid^="sidebar-tab-"]')).toHaveCount(0);
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('favorites-panel')).toBeVisible();
    await expect(page.getByTestId('chart-rail-favorites')).toHaveAttribute('aria-pressed', 'true');
    // 1201-A1.5: card and favorites are separate; both buttons can be pressed at once
    await expect(page.getByTestId('chart-rail-card')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('chart-panel')).toHaveCount(2);
    await page.getByTestId('chart-rail-card').click();
    await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-panel', 'favorites');
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('chart-panel')).toHaveCount(0);
    await expect(page.getByTestId('chart-rail')).toBeVisible();
  });

  test('Der Knopf „Karte“ öffnet den zuletzt gewählten Kartenreiter wieder', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD');
    await cardTab(page, 'trades').click();
    await page.getByTestId('chart-rail-card').click();
    await expect(cardTab(page, 'trades')).toHaveCount(0);
    await page.getByTestId('chart-rail-card').click();
    await expect(cardTab(page, 'trades')).toHaveAttribute('aria-selected', 'true');
  });

  test('Das X oben rechts im Kartenpanel schließt nur die Karte (1215-A1)', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD');
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('chart-panel')).toHaveCount(2);
    await cardTab(page, 'trades').click();
    const card = page.locator('[data-testid="chart-panel"][data-panel="card"]');
    const close = page.getByTestId('chart-panel-close');
    await expect(close).toHaveAccessibleName(msg('chart.card.close'));
    // Top right of the card panel, in the title row
    const panelBox = (await card.boundingBox())!;
    const closeBox = (await close.boundingBox())!;
    expect(panelBox.x + panelBox.width - (closeBox.x + closeBox.width)).toBeLessThan(8);
    expect(closeBox.y - panelBox.y).toBeLessThan(8);
    await close.click();
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-panel', 'favorites');
    await expect(page.getByTestId('chart-rail-card')).toHaveAttribute('aria-pressed', 'false');
    // The button „Karte“ opens the card again on the last tab
    await page.getByTestId('chart-rail-card').click();
    await expect(cardTab(page, 'trades')).toHaveAttribute('aria-selected', 'true');
  });

  test('Das X oben rechts im Favoritenpanel schließt nur die Favoriten (1215-A1.1)', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD');
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('chart-panel')).toHaveCount(2);
    const favorites = page.locator('[data-testid="chart-panel"][data-panel="favorites"]');
    const close = page.getByTestId('favorites-panel-close');
    await expect(close).toHaveAccessibleName(msg('chart.favorites.close'));
    // Top right of the favorites panel, right of the add button
    const panelBox = (await favorites.boundingBox())!;
    const closeBox = (await close.boundingBox())!;
    const addBox = (await page.getByTestId('favorites-add').boundingBox())!;
    expect(panelBox.x + panelBox.width - (closeBox.x + closeBox.width)).toBeLessThan(8);
    expect(closeBox.y - panelBox.y).toBeLessThan(12);
    expect(closeBox.x).toBeGreaterThanOrEqual(addBox.x + addBox.width);
    await close.click();
    await expect(favorites).toHaveCount(0);
    await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-panel', 'card');
    await expect(page.getByTestId('chart-rail-favorites')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('chart-rail-card')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Die Kopfzeilen von Karte und Favoriten sind gleich hoch, beide X stehen auf einer Linie (1215-A1.2)', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD');
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('chart-panel')).toHaveCount(2);
    const cardClose = page.getByTestId('chart-panel-close');
    const favoritesClose = page.getByTestId('favorites-panel-close');
    // The header row is the first row of each panel (the parent of the X is the wrapper of its tooltip)
    const cardHead = (await page.locator('[data-testid="chart-panel"][data-panel="card"] > div').first().boundingBox())!;
    const favoritesHead = (await page.locator('[data-testid="chart-panel"][data-panel="favorites"] > div').first().boundingBox())!;
    expect(cardHead.height).toBeLessThan(32);
    expect(Math.abs(cardHead.y - favoritesHead.y)).toBeLessThan(1);
    expect(Math.abs(cardHead.height - favoritesHead.height)).toBeLessThan(1);
    const cardBox = (await cardClose.boundingBox())!;
    const favoritesBox = (await favoritesClose.boundingBox())!;
    expect(Math.abs(cardBox.y - favoritesBox.y)).toBeLessThan(1);
    expect(Math.abs(cardBox.height - favoritesBox.height)).toBeLessThan(1);
    // The add button fits into the low header: not higher than the X beside it
    const addBox = (await page.getByTestId('favorites-add').boundingBox())!;
    expect(addBox.height).toBeLessThanOrEqual(favoritesBox.height + 0.5);
    expect(addBox.y).toBeGreaterThanOrEqual(favoritesHead.y);
    expect(addBox.y + addBox.height).toBeLessThanOrEqual(favoritesHead.y + favoritesHead.height);
  });

  test('Die Karte ist beim ersten Besuch ab 1024 px offen, darunter zu', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await open(page, worker, '&symbol=EURUSD');
    await expect(cardTab(page, 'conditions')).toBeVisible();
    await page.setViewportSize({ width: 1023, height: 768 });
    await page.evaluate(() => localStorage.removeItem('chartfo-formation-sidebar'));
    await page.reload();
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
    await expect(page.getByTestId('chart-floating-card')).toBeVisible();
    await expect(cardTab(page, 'conditions')).toHaveCount(0);
  });

  // 1107-A21.22 (replaces the A21.18/A21.21 geometry of the floating card): the panel narrows the chart; it never covers the chart or its price scale
  for (const width of [1024, 1100, 1440]) {
    for (const panel of ['open', 'closed'] as const) {
      test(`Panel und Leiste überdecken Chart und Preisachse nicht (${width} px, ${panel})`, { tag: '@UI-22' }, async ({ page, worker }) => {
        await page.setViewportSize({ width, height: 768 });
        await page.addInitScript((open) => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open, tab: 'conditions' })), panel === 'open');
        // Long prices make the price scale wide (the defect of A21.21 must stay fixed)
        serve(worker);
        worker.state.ratesSeries!.H4 = worker.state.ratesSeries!.H4.map(([t, o, h, l, c]) => [t, o * 1e7, h * 1e7, l * 1e7, c * 1e7]);
        worker.state.ratesSeries!.M15 = worker.state.ratesSeries!.M15.map(([t, o, h, l, c]) => [t, o * 1e7, h * 1e7, l * 1e7, c * 1e7]);
        await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H4`);
        await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
        const boxes = async () => {
          const main = (await page.getByTestId('formation-main').boundingBox())!;
          const rail = (await page.getByTestId('chart-rail').boundingBox())!;
          const sidePanel = panel === 'open' ? (await page.getByTestId('chart-panel').boundingBox())! : null;
          const scale = await page.getByTestId('analysis-chart').evaluate((el) => {
            const cell = el.querySelector('table tr:first-child td:last-child')!.getBoundingClientRect();
            return { right: cell.right, width: cell.width };
          });
          return { main, rail, sidePanel, scale };
        };
        await expect.poll(async () => (await boxes()).scale.width).toBeGreaterThan(84);
        const { main, rail, sidePanel, scale } = await boxes();
        // Strict: the chart area ends at or before the panel (open) or the rail (closed); the price scale lies inside the chart area
        expect(main.x + main.width).toBeLessThanOrEqual((sidePanel ?? rail).x + 0.5);
        expect(scale.right).toBeLessThanOrEqual(main.x + main.width + 0.5);
        if (sidePanel) {
          expect(sidePanel.x + sidePanel.width).toBeLessThanOrEqual(rail.x + 0.5);
          expect(sidePanel.width).toBeGreaterThan(200);
        }
        expect(rail.x + rail.width).toBeGreaterThanOrEqual(width - 0.5);
        expect(await noOverflow(page)).toBe(true);
      });
    }
  }

  test('Jeder Reiter zeigt seinen Inhalt; der gewählte Reiter bleibt im Browser', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD&form=GAR');
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('favorites-panel')).toBeVisible();
    await cardTab(page, 'overview').click();
    await expect(page.getByTestId('chart-card-overview')).toBeVisible();
    await cardTab(page, 'trades').click();
    await expect(page.getByTestId('chart-card-overview')).toHaveCount(0);
    await expect(cardTab(page, 'trades')).toHaveAttribute('aria-selected', 'true');
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem('chartfo-formation-sidebar') ?? 'null')).tab).toBe('trades');
    await page.reload();
    await expect(cardTab(page, 'trades')).toHaveAttribute('aria-selected', 'true');
  });

  test('Telefon: der Statuschip öffnet die zugeklappte Karte auf Bedingungen', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: false, tab: 'overview' })));
    await open(page, worker, '&symbol=EURUSD&form=GAR');
    await expect(cardTab(page, 'conditions')).toHaveCount(0);
    await page.getByTestId('formation-status-chip').click();
    await expect(cardTab(page, 'conditions')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
  });

  test('Auf M5 sagt der Reiter Bedingungen, dass es hier keine Formationen gibt', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD&tf=M5');
    await expect(page.getByTestId('conditions-off-tf')).toHaveText(msg('chart.formation.offTf'));
  });

  test('Auf dem Handy öffnet die Taste „Karte“ die Karte; ab lg gibt es sie nicht', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page, worker, '&symbol=EURUSD');
    await expect(cardTab(page, 'overview')).toHaveCount(0);
    await page.getByTestId('chart-card-open').click();
    await expect(cardTab(page, 'overview')).toBeVisible();
    await cardTab(page, 'overview').click();
    await expect(page.getByTestId('chart-card-overview')).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId('chart-card-open')).toBeHidden();
  });

  // 1216-A2.2: the first load of "Tümü" is one page; the chart says nothing about it (the left edge shows the loading and the start)
  test('Kein Hinweis „ältere Kerzen beim Scrollen“ über dem Chart', { tag: '@UI-22' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, worker, '&symbol=EURUSD');
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]/);
    await expect(page.getByTestId('data-quality-chip')).toHaveCount(0);
    await expect(page.getByTestId('data-quality-chip-box')).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
  });
  test('Gleiche Kerzen-Anfragen werden geteilt: nach 60 s ein Nachladen je Zeitrahmen und Ende, nicht eines je Hook', { tag: '@UI-22' }, async ({ page, worker }) => {
    // 1107-A21.19: chart, formation search and trend line read the same H4 range; they share one request and one 60-second refresh
    await page.clock.install();
    await open(page, worker, '&symbol=EURUSD&tf=H4');
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const tf = (q: string, name: string) => new URLSearchParams(q).get('timeframe') === name;
    const before = worker.ratesQueries.length;
    await page.clock.runFor(60_000);
    await expect.poll(() => worker.ratesQueries.slice(before).filter((q) => tf(q, 'H4')).length).toBeGreaterThanOrEqual(1);
    // Real time (the fake clock does not move it): a duplicate request would arrive in the same moment
    await page.waitForTimeout(500);
    const after = worker.ratesQueries.slice(before);
    const h4 = after.filter((q) => tf(q, 'H4'));
    expect(h4.length).toBe(1);
    // A second request with the same query would be a duplicate
    expect(new Set(after).size).toBe(after.length);
  });
  test('clean (1214-A2.1): die Suche fragt clean, das Endstück des Charts auch (geteilt), das erste Laden des Charts nicht', { tag: '@FRM-73' }, async ({ page, worker }) => {
    await page.clock.install();
    await open(page, worker, '&symbol=EURUSD&tf=H4');
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const h4 = (qs: string[]) => qs.filter((q) => new URLSearchParams(q).get('timeframe') === 'H4');
    const isClean = (q: string) => new URLSearchParams(q).get('clean') === 'true';
    const first = h4(worker.ratesQueries);
    expect(first.some(isClean)).toBe(true); // Formationssuche
    expect(first.some((q) => !isClean(q))).toBe(true); // erstes Laden des Charts: roh, kein M5-Aufwand
    const before = worker.ratesQueries.length;
    await page.clock.runFor(60_000);
    await expect.poll(() => h4(worker.ratesQueries.slice(before)).length).toBeGreaterThanOrEqual(1);
    expect(h4(worker.ratesQueries.slice(before)).every(isClean)).toBe(true);
  });
});
