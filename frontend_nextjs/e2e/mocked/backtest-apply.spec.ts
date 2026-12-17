/**
 * BKT-39 (1213-A1.2/A1.4): „Uygula“ auf /backtest, Reiter Formation. Filter sind Entwurf bis „Uygula“; angewandte Filter bleiben je Konto in den
 * persönlichen Einstellungen; ein schon gesuchter Bereich wird nicht noch einmal gesucht.
 */
import type { Page } from '@playwright/test';
import { HISTORY_FORMS } from '../../src/lib/formation/history';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import { dayOf } from '../../src/lib/serverTime';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { DEMO_ID, LIVE_ID, expect, test, type MockWorker } from '../fixtures/test';

const TAG = { tag: '@BKT-39' };
const DAY = 86400;
const CLOCK = '2026-11-18T12:00:00Z';
const NOW = Math.floor((Date.parse(CLOCK) / 1000 + 3 * 3600) / 900) * 900;
const SET = setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true });
test.use({ fakeNow: CLOCK });
test.beforeEach(({ page }) => noPriceClock(page));

const trade = (key: string, over: Record<string, unknown> = {}) => ({
  key, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 99, points: {}, entry: 1.1, stop: 1.09, tp1: 1.11, tp2: 1.12, tp_big: null, run: null,
  entry_time: NOW - 9 * DAY, valid_at: NOW - 9 * DAY + 14400, status: 'tp12', big_open: false, reentry_open: false, end_time: NOW - 8 * DAY, stop_by: 'close', result_r: 1.5, partial: false, checked_to: NOW, ended: true, updated_at: 1, ...over,
});

/** `to`: bis wohin die Kursoren reichen (Standard: jetzt, also alles gesucht) */
function seed(worker: MockWorker, to = NOW) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: [], H1: [], M15: [[NOW - 900, 1, 1, 1, 1]], M5: [] };
  worker.state.favorites[DEMO_ID] = ['EURUSD', 'XAUUSD'];
  const cursors = HISTORY_FORMS.flatMap((form) => ['EURUSD', 'XAUUSD'].map((symbol) => ({ symbol, form, rule_version: RULE_VERSION[form], scanned_from: NOW - 120 * DAY, scanned_to: to, partial_from: null })));
  worker.state.formationHistory[DEMO_ID] = {
    [SET]: { settings: { trend: DEFAULT_TREND_SETTINGS, entryRule: true }, created_at: 1, last_used_at: 1, trades: { a: trade('a'), b: trade('b', { form: 'GAR', tf: 'D1' }) } as never, cursors },
  };
}

/** Offener Handel mit festem Ziel 1,11 (ein Ziel); `openBars`: die Kerze 5 Tage nach dem Einstieg erreicht es */
function openTrade(key: string, tf: 'H4' | 'M15', daysAgo: number) {
  const entryTime = NOW - daysAgo * DAY;
  const sec = tf === 'H4' ? 14400 : 900;
  return trade(key, {
    form: 'BAT', tf, status: 'open', ended: false, end_time: null, stop_by: null, result_r: null, tp2: null,
    entry_time: entryTime, valid_at: entryTime + sec, checked_to: entryTime + 2 * DAY,
    run: { entryTime, side: 'buy', entry: 1.1, stop: 1.09, emergencyStop: null, fixed: { tp1: 1.11 } },
  });
}

const openBars = (daysAgo: number, hit = true): number[][] => [
  [NOW - daysAgo * DAY, 1.1, 1.101, 1.099, 1.1],
  [NOW - (daysAgo - 5) * DAY, 1.1, hit ? 1.12 : 1.101, 1.099, 1.1],
  [NOW - 14400, 1.1, 1.101, 1.099, 1.1],
];

const records = (worker: MockWorker) => worker.state.formationHistory[DEMO_ID][SET].trades as unknown as Record<string, { status: string; result_r: number | null }>;
const custom = (from: number, to: number) => `${PLAIN}&from=${dayOf(from)}&to=${dayOf(to)}`;

async function chooseAccount(page: Page, id: string) {
  const select = page.getByRole('combobox', { name: msg('account.select.aria') });
  await select.click();
  const listId = await select.getAttribute('aria-controls');
  await page.locator(`[id="${listId}"]`).getByRole('option').filter({ hasText: `(${id})` }).click();
}

const PLAIN = `/backtest?account=${DEMO_ID}&tab=formation`;
const apply = (page: Page) => page.getByTestId('bt-apply').click();
const saved = (worker: MockWorker) => (worker.userPrefs.admin?.bt_formation_filters as Record<string, unknown> | undefined)?.[DEMO_ID];

test.describe('BKT Backtest „Uygula“', () => {
  test('Entwurf: erst „Uygula“ filtert; offene Änderungen blenden die Ergebnisse ab; nur Formation/Zeiteinheit: sofort gefiltert, keine Suche', TAG, async ({ page, worker }) => {
    seed(worker);
    await page.goto(PLAIN);
    await expect(page.getByTestId('bt-pie-row-BUT')).toBeVisible();
    await expect(page.getByTestId('bt-apply')).toHaveAttribute('data-pending', 'false');
    await expect(page.getByTestId('bt-pending')).toHaveCount(0);

    await page.getByTestId('bt-form').selectOption('GAR');
    await expect(page.getByTestId('bt-pending')).toHaveText(msg('btf.apply.pending'));
    await expect(page.getByTestId('bt-apply')).toHaveAttribute('data-pending', 'true');
    await expect(page.getByTestId('bt-results')).toHaveAttribute('data-stale', 'true');
    await expect(page.getByTestId('bt-pie-row-BUT')).toBeVisible();

    await apply(page);
    await expect(page.getByTestId('bt-pending')).toHaveCount(0);
    await expect(page.getByTestId('bt-results')).toHaveAttribute('data-stale', 'false');
    await expect(page.getByTestId('bt-pie-row-BUT')).toHaveCount(0);
    await expect(page.getByTestId('bt-pie-row-GAR')).toBeVisible();
    await expect(page.getByTestId('bt-back-cached')).toContainText(msg('btf.back.filtered'));
    await expect(page.getByTestId('bt-back-running')).toHaveCount(0);
    expect(worker.formationHistorySyncs).toHaveLength(0);
  });

  test('Angewandte Filter bleiben je Konto gespeichert, ein Entwurf nicht; relativer Zeitraum bleibt relativ, die Adresse gewinnt', TAG, async ({ page, worker }) => {
    seed(worker);
    await page.goto(PLAIN);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await page.getByTestId('bt-form').selectOption('GAR');
    await page.getByTestId('bt-tf').selectOption('D1');
    await page.getByTestId('range-trigger').click();
    await page.getByTestId('range-preset-last90').click();
    await apply(page);
    await expect.poll(() => saved(worker)).toMatchObject({ form: 'GAR', tf: 'D1', symbol: { kind: 'fav' }, range: { preset: 'last90' } });
    // Entwurf ohne „Uygula“
    await page.getByTestId('bt-form').selectOption('BAT');

    await page.goto(PLAIN);
    await expect(page.getByTestId('bt-form')).toHaveValue('GAR');
    await expect(page.getByTestId('bt-tf')).toHaveValue('D1');
    await expect(page.getByTestId('range-trigger')).toContainText(msg('analysis.range.preset.last90'));
    await expect(page.getByTestId('bt-apply')).toHaveAttribute('data-pending', 'false');
    expect(saved(worker)).toMatchObject({ form: 'GAR' });
    expect(worker.formationHistorySyncs).toHaveLength(0);

    await page.goto(`${PLAIN}&range=last7`);
    await expect(page.getByTestId('range-trigger')).toContainText(msg('analysis.range.preset.last7'));
    await expect(page.getByTestId('bt-form')).toHaveValue('GAR');
  });

  test('Gleiche Filter ein zweites Mal: keine Suche, Hinweis „schon gesucht“', TAG, async ({ page, worker }) => {
    seed(worker);
    await page.goto(PLAIN);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await apply(page);
    await expect(page.getByTestId('bt-back-cached')).toContainText(msg('btf.back.cached'));
    await apply(page);
    await expect(page.getByTestId('bt-back-running')).toHaveCount(0);
    expect(worker.formationHistorySyncs).toHaveLength(0);
  });

  test('Kursoren drei Tage alt: „Uygula“ sucht die neuen Kerzen einmal; das zweite Mal nicht mehr', TAG, async ({ page, worker }) => {
    seed(worker, NOW - 3 * DAY);
    await page.goto(PLAIN);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await page.waitForTimeout(800);
    // Die Favoritensuche der App lädt selbst Kerzen; die Aufzeichnung dieser Seite zeigt sich an den Sync-Aufrufen
    expect(worker.formationHistorySyncs).toHaveLength(0);
    await apply(page);
    await expect(page.getByTestId('bt-back-done')).toBeVisible({ timeout: 20_000 });
    const after = worker.formationHistorySyncs.length;
    expect(new Set(worker.formationHistorySyncs.map((s) => s.symbol))).toEqual(new Set(['EURUSD', 'XAUUSD']));
    await apply(page);
    await expect(page.getByTestId('bt-back-cached')).toBeVisible();
    expect(worker.formationHistorySyncs).toHaveLength(after);
  });

  test('Datum gewählt und „Uygula“: die Suche nutzt den neuen Zeitraum', TAG, async ({ page, worker }) => {
    seed(worker);
    await page.goto(PLAIN);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await page.getByTestId('range-trigger').click();
    await page.getByTestId('range-preset-last12Months').click();
    await expect(page).not.toHaveURL(/range=/);
    await apply(page);
    await expect(page).toHaveURL(/range=last12Months/);
    await expect(page.getByTestId('bt-back-done')).toBeVisible({ timeout: 30_000 });
    for (const symbol of ['EURUSD', 'XAUUSD']) {
      const from = Math.min(...worker.formationHistorySyncs.filter((s) => s.symbol === symbol).map((s) => s.scanned_from));
      expect(dayOf(from) <= dayOf(NOW - 360 * DAY)).toBe(true);
    }
  });

  test('Zeitraum in der Adresse, neuer Zeitraum und „Uygula“: die Suche nimmt den neuen, nicht den alten', TAG, async ({ page, worker }) => {
    seed(worker);
    await page.goto(`${PLAIN}&range=last7`);
    // Die Beispiel-Handel sind älter als 7 Tage: die Pie ist leer, der Satz ist aber gelesen
    await expect(page.getByTestId('bt-pie-empty')).toBeVisible();
    await page.getByTestId('range-trigger').click();
    await page.getByTestId('range-preset-last12Months').click();
    await apply(page);
    await expect(page).toHaveURL(/range=last12Months/);
    await expect(page.getByTestId('bt-back-done')).toBeVisible({ timeout: 30_000 });
    expect(dayOf(Math.min(...worker.formationHistorySyncs.map((s) => s.scanned_from))) <= dayOf(NOW - 360 * DAY)).toBe(true);
  });

  test('„Durdur“ und gleich „Uygula“: die Suche startet neu, obwohl das alte Stück noch läuft', TAG, async ({ page, worker }) => {
    seed(worker);
    worker.formationHistorySyncDelayMs = 1500;
    await page.goto(`${PLAIN}&range=last12Months`);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await apply(page);
    await expect.poll(() => worker.formationHistorySyncs.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await page.getByTestId('bt-back-stop').click();
    await apply(page);
    worker.formationHistorySyncDelayMs = 0;
    await expect(page.getByTestId('bt-back-done')).toBeVisible({ timeout: 30_000 });
  });

  test('Ein anderes Konto mit eigenen Filtern zeigt seinen Zeitraum, nicht den aus der Adresse', TAG, async ({ page, worker }) => {
    seed(worker);
    worker.userPrefs.admin = { bt_formation_filters: { [LIVE_ID]: { rule: DEFAULT_TREND_SETTINGS.rule, symbol: { kind: 'fav' }, form: null, tf: null, range: { preset: 'last90' } } } };
    await page.goto(`${PLAIN}&range=last7`);
    // Die Beispiel-Handel sind älter als 7 Tage: die Pie ist leer, der Satz ist aber gelesen
    await expect(page.getByTestId('bt-pie-empty')).toBeVisible();
    await chooseAccount(page, LIVE_ID);
    await expect(page.getByTestId('range-trigger')).toContainText(msg('analysis.range.preset.last90'));
  });

  test('Zeitraum in der Vergangenheit: „Uygula“ rechnet den Stand offener Handel nach, ohne Formationen zu suchen und ohne die Kursoren zu bewegen', TAG, async ({ page, worker }) => {
    seed(worker);
    records(worker).o = openTrade('o', 'H4', 30) as never;
    worker.state.ratesSeries!.H4 = openBars(30);
    await page.goto(custom(NOW - 40 * DAY, NOW - 20 * DAY));
    await expect(page.getByTestId('bt-pie-empty')).toBeVisible();
    await apply(page);
    await expect(page.getByTestId('bt-pie-row-BAT')).toBeVisible({ timeout: 20_000 });
    expect(records(worker).o).toMatchObject({ status: 'target', result_r: 1 });
    // ein Schreiben, am Anfang des gemerkten Bereichs: nichts gesucht, kein Kursor rückt
    expect(worker.formationHistorySyncs).toEqual([{ symbol: 'EURUSD', scanned_from: NOW - 120 * DAY, scanned_to: NOW - 120 * DAY, trades: 1 }]);
    await apply(page);
    await expect(page.getByTestId('bt-back-cached')).toBeVisible();
    expect(worker.formationHistorySyncs).toHaveLength(1);
  });

  test('Gezählt wird nach dem Einstieg: ein Handel zählt in seinem Zeitraum, auch wenn er erst danach endet, und in keinem späteren', TAG, async ({ page, worker }) => {
    seed(worker);
    records(worker).o = openTrade('o', 'H4', 30) as never;
    worker.state.ratesSeries!.H4 = openBars(30);
    // Einstieg vor 30 Tagen, Ziel 5 Tage später: der Zeitraum endet dazwischen
    await page.goto(custom(NOW - 40 * DAY, NOW - 28 * DAY));
    await apply(page);
    await expect(page.getByTestId('bt-pie-row-BAT')).toBeVisible({ timeout: 20_000 });
    expect(records(worker).o).toMatchObject({ status: 'target', result_r: 1 });
    // der Ausstieg liegt in diesem Zeitraum, der Einstieg davor
    await page.goto(custom(NOW - 27 * DAY, NOW - 20 * DAY));
    await expect(page.getByTestId('bt-pie-empty')).toHaveText(msg('btf.empty'));
  });

  test('Einstieg älter als der Vorlauf der Suche: der Stand wird trotzdem nachgerechnet', TAG, async ({ page, worker }) => {
    seed(worker, NOW - 3 * DAY);
    records(worker).o = openTrade('o', 'M15', 60) as never;
    worker.state.ratesSeries!.M15 = openBars(60);
    // wie der Worker nur den angefragten Zeitraum: die Vorwärtssuche lädt die Einstiegskerze nicht mehr
    worker.state.ratesSeriesWindowed = true;
    await page.goto(`${PLAIN}&range=last90`);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await apply(page);
    await expect(page.getByTestId('bt-back-done')).toBeVisible({ timeout: 30_000 });
    expect(records(worker).o).toMatchObject({ status: 'target', result_r: 1 });
  });

  test('Ein noch offener Handel bleibt offen und wird nicht sofort noch einmal gerechnet', TAG, async ({ page, worker }) => {
    seed(worker);
    records(worker).o = openTrade('o', 'H4', 30) as never;
    worker.state.ratesSeries!.H4 = openBars(30, false);
    await page.goto(custom(NOW - 40 * DAY, NOW - 20 * DAY));
    await expect(page.getByTestId('bt-pie-empty')).toBeVisible();
    await apply(page);
    await expect(page.getByTestId('bt-back-done')).toBeVisible({ timeout: 20_000 });
    expect(records(worker).o.status).toBe('open');
    const after = worker.formationHistorySyncs.length;
    await apply(page);
    await expect(page.getByTestId('bt-back-cached')).toBeVisible();
    expect(worker.formationHistorySyncs).toHaveLength(after);
  });

  test('Kerzen werden noch geladen („syncing“): kein Urteil, Warnung, und die nächste „Uygula“ rechnet noch einmal', TAG, async ({ page, worker }) => {
    seed(worker);
    records(worker).o = openTrade('o', 'H4', 30) as never;
    worker.state.ratesSeries!.H4 = openBars(30);
    worker.state.ratesMissing = [{ from: NOW - 29 * DAY, to: NOW - 28 * DAY, reason: 'syncing', checked_at: null }];
    await page.goto(custom(NOW - 40 * DAY, NOW - 20 * DAY));
    await expect(page.getByTestId('bt-pie-empty')).toBeVisible();
    await apply(page);
    await expect(page.getByText(msg('btf.back.failed', { symbols: 'EURUSD' }))).toBeVisible({ timeout: 20_000 });
    expect(records(worker).o.status).toBe('open');
    expect(worker.formationHistorySyncs).toHaveLength(0);
    worker.state.ratesMissing = [];
    await apply(page);
    await expect(page.getByTestId('bt-pie-row-BAT')).toBeVisible({ timeout: 20_000 });
  });

  test('„Durdur“ beim Nachrechnen: „Durduruldu“ bleibt stehen, „Devam et“ rechnet zu Ende', TAG, async ({ page, worker }) => {
    seed(worker);
    records(worker).o = openTrade('o', 'H4', 30) as never;
    worker.state.ratesSeries!.H4 = openBars(30);
    await page.goto(custom(NOW - 40 * DAY, NOW - 20 * DAY));
    await expect(page.getByTestId('bt-pie-empty')).toBeVisible();
    worker.formationHistoryGetDelayMs = 1500;
    await apply(page);
    await page.getByTestId('bt-back-stop').click();
    await expect(page.getByTestId('bt-back-stopped')).toContainText(msg('btf.back.products', { count: 2 }).replace('2', '1 / 2'));
    worker.formationHistoryGetDelayMs = 0;
    await page.getByTestId('bt-back-resume').click();
    await expect(page.getByTestId('bt-pie-row-BAT')).toBeVisible({ timeout: 20_000 });
  });
});
