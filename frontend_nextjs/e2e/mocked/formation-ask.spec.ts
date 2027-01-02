/**
 * Formationssuche von Hand je Produkt und Zeiteinheit (Plan 1218-A1): kein Auto-Start beim Öffnen, kein „aransın mı?“, Suche je (Produkt, Zeiteinheit),
 * Knopf „tümünde ara“ mit Stopp, Suche je Favorit-Zeile, Alarm-Produkte (Glocke) werden weiter von selbst gesucht.
 * FRM-48 Formationssuche von Hand
 */
import type { Page } from '@playwright/test';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { setFakeNow } from '../fixtures/mock-worker';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';

test.use({ formationAsk: 'manual' });
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: false, tab: 'conditions' }))));

const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H4`;
const ratesOf = (worker: MockWorker) => worker.calls.filter((c) => c.path === `/api/market/${DEMO_ID}/rates`);
const scanTfs = (worker: MockWorker) => ratesOf(worker).map((c) => c.query.get('timeframe'));
const found = (page: Page) => page.getByTestId('formation-found');
const formsNote = (page: Page) => page.getByTestId('formation-forms-empty');
const tfState = (page: Page, tf: string) => page.getByTestId(`timeframe-${tf}`).locator('[data-state]');
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
/** Full search (four timeframes, all formations): on the CI runner it needs more than the 7 s of the standard expect (Mac ≈ 0.7 s) */
const SCAN_WAIT = { timeout: 30_000 };
test.setTimeout(60_000);

test.describe('FRM-48 Formationssuche von Hand', () => {
  test('Beim Öffnen keine Suche und keine Frage; die vier Zeiteinheiten zeigen „–“, der Suchknopf steht in der Reihe', { tag: '@FRM-48' }, async ({ page, worker }) => {
    await page.goto(URL);
    await expect(page.getByTestId('analysis-chart')).toBeVisible();
    await expect(page.getByTestId('formation-scan')).toBeVisible();
    await expect(page.getByTestId('formation-scan')).toHaveAccessibleName(msg('formation.manual.search.aria', { symbol: 'EURUSD', tf: 'H4' }));
    for (const tf of ['M15', 'H1', 'H4', 'D1']) await expect(tfState(page, tf)).toHaveAttribute('data-state', 'none');
    // No rozet on the timeframes without a formation search
    await page.getByTestId('timeframe-more').click();
    for (const tf of ['M1', 'M5', 'M30', 'W1', 'MN']) {
      await expect(page.getByTestId(`tf-menu-${tf}`)).toBeVisible();
      await expect(page.getByTestId(`tf-menu-${tf}`).locator('[data-state]')).toHaveCount(0);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', '');
    // Only the candles of the chart (H4); the old question is gone
    expect([...new Set(scanTfs(worker))]).toEqual(['H4']);
    await expect(page.getByTestId('formation-ask')).toHaveCount(0);
    await expect(formsNote(page)).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
  });

  test('Ein Klick sucht nur diese Zeiteinheit: Abzeichen, Ergebnis einmal, die anderen Zeiteinheiten bleiben „–“; „Yeniden ara“ ersetzt den Knopf', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    await page.goto(URL);
    await page.getByTestId('formation-scan').click();
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, SCAN_WAIT);
    await expect(tfState(page, 'H4').or(page.getByTestId('timeframe-H4').getByTestId('hit-badge'))).toBeVisible();
    await expect(page.getByTestId('timeframe-H4').locator('[data-state="none"]')).toHaveCount(0);
    for (const tf of ['M15', 'H1', 'D1']) await expect(tfState(page, tf)).toHaveAttribute('data-state', 'none');
    await expect(page.getByTestId('formation-scan')).toHaveCount(0);
    await expect(page.getByTestId('formation-rescan')).toBeVisible();
    await expect(found(page)).toBeVisible();
    await expect(found(page)).toContainText('H4');
    await expect(found(page)).toHaveCount(0, { timeout: 12_000 });
    // Another timeframe: not searched, its own button; searching it leaves H4 as it is
    await page.getByTestId('timeframe-H1').click();
    await expect(page.getByTestId('formation-scan')).toBeVisible();
    await page.getByTestId('formation-scan').click();
    await expect(page.getByTestId('timeframe-H1').locator('[data-state="none"]')).toHaveCount(0, SCAN_WAIT);
    await expect(page.getByTestId('formation-rescan')).toBeVisible(SCAN_WAIT);
    await expect(tfState(page, 'D1')).toHaveAttribute('data-state', 'none');
  });

  test('Koşullar paneli: aranmamış zaman diliminde kutu + düğme, dört zaman dilimi çipi; çip kendi zaman dilimini arar', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' })));
    await page.goto(URL);
    const box = page.getByTestId('conditions-not-searched');
    await expect(box).toBeVisible();
    await expect(box).toContainText(msg('formation.manual.panel.title', { symbol: 'EURUSD', tf: 'H4' }));
    await expect(box).toContainText(msg('formation.manual.panel.text'));
    await expect(page.getByTestId('conditions-scan')).toContainText(msg('formation.manual.panel.button', { tf: 'H4' }));
    await expect(page.getByTestId('conditions-tf-chips').getByRole('button')).toHaveCount(4);
    await page.getByTestId('tf-chip-D1').click();
    await expect(page.getByTestId('tf-chip-D1')).not.toHaveAttribute('data-state', 'none', SCAN_WAIT);
    await expect(page.getByTestId('tf-chip-H4')).toHaveAttribute('data-state', 'none');
    await page.getByTestId('conditions-scan').click();
    await expect(page.getByTestId('conditions-not-searched')).toHaveCount(0, SCAN_WAIT);
  });

  test('Link mit form=: arama o ürün/zaman dilimi için otomatik sayılır', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    await page.goto(`${URL}&form=ABCD`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, SCAN_WAIT);
    await expect(page.getByTestId('formation-form-ABCD')).toBeVisible();
    await expect(tfState(page, 'H1')).toHaveAttribute('data-state', 'none');
  });

  test('Favoriler: satır aramasının dört zaman dilimi, „tümünde ara“ ile durdurma, zil açık ürün kendiliğinden aranır', { tag: '@FRM-48' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    worker.state.favorites[DEMO_ID] = ['EURUSD', 'XAUUSD', 'GBPUSD'];
    // GBPUSD has the bell on: the alarm search looks for it by itself
    await page.addInitScript(([key, value]) => {
      localStorage.setItem(key as string, JSON.stringify(value));
      localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' }));
    }, ['chartfo-formation-alarm', { enabled: [`${DEMO_ID}|GBPUSD`], rules: {}, favoritesEnabled: [] }] as const);
    await page.goto(URL);
    await page.getByTestId('chart-rail-favorites').click();
    const row = (symbol: string) => page.locator(`[data-testid="favorites-row"][data-symbol="${symbol}"]`).getByTestId('favorites-row-scan');
    await expect(row('EURUSD')).toBeVisible();
    // Auto only for the bell product (all four timeframes), not for the other favorites
    await expect(row('GBPUSD')).toHaveAttribute('data-state', /done|stale/, SCAN_WAIT);
    await expect(row('EURUSD')).toHaveAttribute('data-state', 'none');
    await expect(row('XAUUSD')).toHaveAttribute('data-state', 'none');
    // One row: its four timeframes
    await row('XAUUSD').click();
    await expect(row('XAUUSD')).toHaveAttribute('data-state', /done|stale/, SCAN_WAIT);
    await expect(row('EURUSD')).toHaveAttribute('data-state', 'none');
    // Search all: the progress shows n/N and a click stops it
    const all = page.getByTestId('favorites-scan-all');
    await expect(all).toBeVisible();
    // EURUSD is not loaded yet: hold its M15 candles, so that the run stays visible
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, async (route) => { await gate; await route.fallback(); });
    await all.click();
    await expect(page.getByTestId('favorites-scan-progress')).toContainText('/3');
    await page.getByTestId('favorites-scan-stop').click();
    release();
    await expect(page.getByTestId('favorites-scan-all')).toBeVisible();
    await expect(page.getByTestId('favorites-scan-stop')).toHaveCount(0);
  });

  test('„Tümünde ara“ bis zum Ende: jede Zeile gesucht, Zähler weg', { tag: '@FRM-48' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    worker.state.favorites[DEMO_ID] = ['EURUSD', 'XAUUSD'];
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' })));
    await page.goto(URL);
    await page.getByTestId('chart-rail-favorites').click();
    await page.getByTestId('favorites-scan-all').click();
    for (const symbol of ['EURUSD', 'XAUUSD']) await expect(page.locator(`[data-testid="favorites-row"][data-symbol="${symbol}"]`).getByTestId('favorites-row-scan')).toHaveAttribute('data-state', /done|stale/, { timeout: 45_000 });
    await expect(page.getByTestId('favorites-scan-stop')).toHaveCount(0);
  });

  test('Telefon (UI-39): Ergebnis als Abzeichen in der Formationsreihe wie auf dem Desktop, keine Meldung über der unteren Leiste', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    // 1224-A18.1: die Meldung läge 8 s über der unteren Leiste; das Ergebnis steht jetzt auch hier in der Formationsreihe
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(URL);
    await page.getByTestId('formation-scan').click();
    await expect(found(page)).toBeVisible(SCAN_WAIT);
    await expect(found(page)).toHaveCount(1);
    await expect(page.getByRole('button', { name: msg('ui.dismiss'), exact: true })).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
  });

  test('1218-A5.1 Tek durum: zili açık ürün arka planda arandıysa grafikte dört zaman dilimi aranmış görünür, "Son arama" saati dolu', { tag: '@FRM-48' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await page.addInitScript(([key, value]) => localStorage.setItem(key as string, JSON.stringify(value)), ['chartfo-formation-alarm', { enabled: [`${DEMO_ID}|EURUSD`], rules: {}, favoritesEnabled: [] }] as const);
    await page.goto(URL);
    // No click: the alarm search (FormationScanRunner) searched the product; the chart reads the same marks
    await expect(page.getByTestId('formation-rescan')).toBeVisible(SCAN_WAIT);
    for (const tf of ['M15', 'H1', 'H4', 'D1']) await expect(page.getByTestId(`timeframe-${tf}`).locator('[data-state="none"]')).toHaveCount(0);
    await expect(page.getByTestId('formation-scan')).toHaveCount(0);
    await page.getByTestId('formation-rescan').hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toContainText(msg('formation.manual.again.hint', { symbol: 'EURUSD', tf: 'H4', last: '' }).split('\n')[0]);
    await expect(tip).not.toContainText(msg('formation.manual.never'));
  });
});

test.describe('FRM-48 Eski sonuç (1218-A5.2)', () => {
  // 10:05 UTC: far from a candle boundary of H4 whatever the broker offset (whole hours)
  test.use({ fakeNow: '2026-12-16T10:05:00Z' });

  test('M15 sonucu M15 mumuyla, H4 sonucu H4 mumuyla eskir; her M15 mumunda değil', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' })));
    await page.goto(URL);
    await page.getByTestId('tf-chip-M15').click();
    await expect(page.getByTestId('tf-chip-M15')).toHaveAttribute('data-state', /done|stale/, SCAN_WAIT);
    await page.getByTestId('tf-chip-H4').click();
    await expect(page.getByTestId('tf-chip-H4')).toHaveAttribute('data-state', /done|stale/, SCAN_WAIT);
    await expect(page.getByTestId('tf-chip-M15')).toHaveAttribute('data-state', 'done');
    // 20 minutes later: a new M15 candle closed, no new H4 candle
    await page.clock.fastForward(20 * 60 * 1000);
    await expect(page.getByTestId('tf-chip-M15')).toHaveAttribute('data-state', 'stale', { timeout: 15_000 });
    await expect(page.getByTestId('tf-chip-H4')).toHaveAttribute('data-state', 'done');
  });
});

test.describe('FRM-48 Borsa kapalıyken sonuç eskimez (1219-A3.1)', () => {
  // Saturday: the mock has no candles at the weekend, so the last candle is from Friday and no new candle can close
  test.use({ fakeNow: '2026-12-19T11:16:00Z' });

  test('Cumartesi araması "done" kalır: "Yeni mum · eski" yok, "Yeniden ara" görünür', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    await page.goto(URL);
    await page.getByTestId('formation-scan').click();
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, SCAN_WAIT);
    await expect(page.getByTestId('timeframe-H4').locator('[data-state="none"]')).toHaveCount(0);
    await expect(page.getByTestId('formation-rescan')).toBeVisible();
    await expect(page.getByTestId('formation-stale')).toHaveCount(0);
    await expect(page.getByTestId('timeframe-H4').locator('[data-state="stale"]')).toHaveCount(0);
  });

  test('Cumartesi araması Pazartesi, piyasa açılıp yeni bir H4 mumu kapanınca eski olur', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' })));
    await page.goto(URL);
    await page.getByTestId('tf-chip-H4').click();
    await expect(page.getByTestId('tf-chip-H4')).toHaveAttribute('data-state', 'done', SCAN_WAIT);
    // Monday 10:05 UTC: the market has been open for hours, several H4 candles closed. The mock worker has the same clock as the browser
    setFakeNow('2026-12-21T10:05:00Z');
    await page.clock.fastForward(46 * 3600 * 1000 + 49 * 60 * 1000);
    await expect(page.getByTestId('tf-chip-H4')).toHaveAttribute('data-state', 'stale', { timeout: 30_000 });
  });
});

test.describe('FRM-48 Zil ürünü eskimez (1218-A5.2)', () => {
  test.use({ fakeNow: '2026-12-16T10:05:00Z' });
  const alarm = ['chartfo-formation-alarm', { enabled: [`${DEMO_ID}|EURUSD`], rules: {}, favoritesEnabled: [] }] as const;

  test('Zili açık ürünün M15 sonucu 20 dakika sonra eski olmaz; zili kapalı, elle aranmış ürününki olur', { tag: '@FRM-48' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' })));
    // Bell on: the alarm run searches by itself, no click
    await page.addInitScript(([key, value]) => localStorage.setItem(key as string, JSON.stringify(value)), alarm);
    await page.goto(URL);
    await expect(page.getByTestId('tf-chip-M15')).toHaveAttribute('data-state', 'done', SCAN_WAIT);
    await page.clock.fastForward(20 * 60 * 1000);
    // The alarm run searches again on the new M15 candle: the result is never old
    await expect.poll(() => scanTfs(worker).filter((t) => t === 'M15').length, { timeout: 30_000 }).toBeGreaterThan(1);
    await page.waitForTimeout(2000);
    await expect(page.getByTestId('tf-chip-M15')).toHaveAttribute('data-state', 'done');
  });

  test('Zil kapalıyken aynı durumda M15 sonucu eskir (karşılaştırma)', { tag: '@FRM-48' }, async ({ page, worker }) => {
    void worker;
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' })));
    await page.goto(URL);
    await page.getByTestId('tf-chip-M15').click();
    await expect(page.getByTestId('tf-chip-M15')).toHaveAttribute('data-state', 'done', SCAN_WAIT);
    await page.clock.fastForward(20 * 60 * 1000);
    await expect(page.getByTestId('tf-chip-M15')).toHaveAttribute('data-state', 'stale', { timeout: 15_000 });
  });
});

test.describe('FRM-29 Geçmiş eşitlemesi kendi M15 takvimiyle (1218-A5.3)', () => {
  test.use({ fakeNow: '2026-12-16T10:05:00Z' });
  test.beforeEach(({ page }) => noPriceClock(page));
  const historyReads = (worker: MockWorker) => worker.callsTo('GET', /formation-history\//).length;

  test('Liste açıkken arama yapılmadan her yeni M15 mumunda tazelenir; liste kapalıyken tazelenmez', { tag: '@FRM-29' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('chartfo-formation-sidebar', JSON.stringify({ open: true, tab: 'conditions' })));
    await page.goto(URL);
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('chart-rail-favorites')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => historyReads(worker), SCAN_WAIT).toBeGreaterThan(0);
    // Nothing was searched by hand
    await expect(page.getByTestId('favorites-scan-stop')).toHaveCount(0);
    // The first sync ends with a second read (after the scan of the last days)
    await expect.poll(() => historyReads(worker), { timeout: 45_000 }).toBeGreaterThanOrEqual(4);
    await page.waitForTimeout(1000);
    const open = historyReads(worker);
    await page.clock.fastForward(20 * 60 * 1000);
    await page.waitForTimeout(3000);
    await expect.poll(() => historyReads(worker), { timeout: 30_000 }).toBeGreaterThan(open);
    // List closed: a new M15 candle does not start a sync
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('chart-rail-favorites')).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(2000);
    const closed = historyReads(worker);
    await page.clock.fastForward(20 * 60 * 1000);
    await page.waitForTimeout(3000);
    expect(historyReads(worker)).toBe(closed);
  });
});

