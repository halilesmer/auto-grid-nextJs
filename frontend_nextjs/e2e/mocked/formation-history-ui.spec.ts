/**
 * FRM-55: Fenster „Geçmiş“ der Favoriten (1202-A3, PR 4): Zeilen aus der Aufzeichnung des Workers, Kopf mit Einstellungs-Menge, Fuß mit Stand und „kısmi“,
 * Zeilenklick öffnet den Chart zum Schluss der Endkerze, Worker nicht erreichbar zeigt die Kopie des Browsers (getrennt vom leeren Zustand).
 * Die Aufzeichnung steht im Mock-Worker (formation-history-mock.ts); die Kursoren stehen am Ende der Kerzen, die Seite sucht dann nichts nach.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { HISTORY_FORMS } from '../../src/lib/formation/history';
import { harmonic } from '../fixtures/formation-harmonic';
import { barsOf, type Row } from '../fixtures/formation-rows';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf, FIXTURE_TREND } from '../fixtures/formation-trend';
import { noPriceClock } from '../fixtures/no-price-clock';
import { openCardTab } from '../fixtures/card';

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const bars = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8')))).bars;
const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
const TREND = trendOf(bars);
const SET = setKeyOf({ trend: TREND, entryRule: true });
const DAY = 86400;
/**
 * Handgebaute Butterfly (Kauf) mit RSI am D im Extrem (Einstieg an der Berührung, 1209-A16.1), deren Handel zum Schluss um 2025-11-19 20:00 am Stop endet;
 * D 91.8, TP1 = D + 0.382 × (A − D), Stop 1:1 darunter
 */
const STOPPED_BUT = (() => {
  const rows = harmonic([100, 130, 106, 120.16, 91.8], [10, 30, 6, 40], 0);
  const stop = 91.8 - 0.382 * (130 - 91.8);
  rows.push([92, 92.5, stop - 1, stop - 0.5]);
  // die Stop-Kerze ist die letzte vor 20:00 (sie schließt um 20:00)
  const first = 1763582400 - rows.length * 14400;
  const quiet = Array.from({ length: 12 }, (): Row => [stop - 0.5, stop - 0.4, stop - 0.6, stop - 0.5]);
  return barsOf([...rows, ...quiet], 14400, first);
})();

const trade = (key: string, over: Record<string, unknown>) => ({
  key, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 99, points: {}, entry: 1.1, stop: 1.09, tp1: 1.11, tp2: 1.12, tp_big: null, run: null,
  entry_time: NOW - 9 * DAY, valid_at: NOW - 9 * DAY + 14400, status: 'stopped', big_open: false, reentry_open: false, end_time: NOW - 8 * DAY, stop_by: 'close', result_r: -1, partial: false, checked_to: NOW, ended: true, updated_at: 1, ...over,
});

function seed(worker: MockWorker, trades: Record<string, unknown>[], partial = false) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, 1, 1, 1, 1]] };
  worker.state.favorites[DEMO_ID] = ['EURUSD'];
  worker.state.formationHistory[DEMO_ID] = {
    [SET]: {
      settings: { trend: TREND, entryRule: true }, created_at: Date.now() - 120_000, last_used_at: Date.now() - 120_000,
      trades: Object.fromEntries(trades.map((t) => [t.key as string, t])) as never,
      cursors: HISTORY_FORMS.map((form) => ({ symbol: 'EURUSD', form, rule_version: 99, scanned_from: NOW - 10 * DAY, scanned_to: NOW, partial_from: partial ? NOW - DAY : null })),
    },
  };
}

async function open(page: Page, worker: MockWorker) {
  await seedFixtureTrend(page, trendOf(bars), true);
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
  await openCardTab(page, 'favorites');
  void worker;
}
const history = (page: Page) => page.getByTestId('formation-history');
const toggle = (page: Page) => page.getByTestId('fav-history').click();
/**
 * Wartet, bis keine Suche der Aufzeichnung mehr läuft oder wartet. Liste und Fenster suchen nacheinander (Web Lock) und teilen sich `data-status`:
 * „ready“ der einen heißt nicht, dass die andere fertig ist.
 */
const HISTORY_LOCK = 'grid-formation-history'; // LOCK_NAME in useFormationHistorySync.ts
const searchesDone = (page: Page) => expect.poll(() => page.evaluate(async (name) => {
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].filter((lock) => lock.name?.startsWith(name)).length;
}, HISTORY_LOCK)).toBe(0);

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-55 Geçmiş', () => {
  // 1207-A2.1: an open trade of the record stays in "Zorunlu şartlar" until it ends; with an open TP3 a TP2 does not end it; an ended one goes to Geçmiş only
  test('Offene Handel der Aufzeichnung bleiben in Zorunlu şartlar, bis sie enden (TP3 offen hält TP2)', { tag: '@FRM-29' }, async ({ page, worker }) => {
    seed(worker, [
      trade('o', { form: 'BUT', tf: 'H4', status: 'tp1', rule_version: RULE_VERSION.BUT, ended: false, end_time: null, result_r: null, valid_at: NOW - 2 * DAY }),
      trade('t', { form: 'CRB', tf: 'D1', status: 'tp12', big_open: true, rule_version: RULE_VERSION.CRB, ended: false, end_time: null, result_r: null, valid_at: NOW - DAY }),
      trade('x', { form: 'BAT', tf: 'H1', status: 'stopped', rule_version: RULE_VERSION.BAT }),
    ]);
    await open(page, worker);
    await expect(page.getByTestId('fav-only-valid')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('fav-form-BUT').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('fav-form-CRB').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('fav-form-BAT')).toHaveCount(0);
    // The timeframe follows the formation: CRB is on D1 only
    await page.getByTestId('fav-form-CRB').click();
    await expect(page.getByTestId('fav-tf-D1')).toBeEnabled();
    await expect(page.getByTestId('fav-tf-H1')).toBeDisabled();
    await expect(page.getByTestId('favorites-row-age')).toBeVisible();
  });

  // 1207-A3.3: an old browser copy (trade still open there, ended on the worker) does not keep the trade in the list after the list opens
  test('Eine alte Kopie des Browsers hält einen beendeten Handel nicht in Zorunlu şartlar', { tag: '@FRM-29' }, async ({ page, worker }) => {
    const ended = trade('t', { form: 'CRB', tf: 'D1', status: 'stopped', rule_version: RULE_VERSION.CRB, valid_at: NOW - DAY });
    seed(worker, [ended]);
    // The record answers late: the list is open before the copy is read again
    worker.formationHistoryGetDelayMs = 4000;
    const old = { ...ended, status: 'tp1', ended: undefined, updated_at: undefined, end_time: null, result_r: null };
    await page.addInitScript(([account, set, row]) => {
      localStorage.setItem('chartfo-formation-history', JSON.stringify({ state: { caches: { [account]: { sets: [], byKey: { [set]: { rows: [row], cursors: [], fetchedAt: 1 } } } } }, version: 1 }));
    }, [DEMO_ID, SET, old] as const);
    await open(page, worker);
    await expect(page.getByTestId('fav-only-valid')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('fav-form-GAR')).toBeVisible();
    // Before the fix the old copy showed CRB until the record answered
    await expect(page.getByTestId('fav-form-CRB')).toHaveCount(0, { timeout: 500 });
  });

  test('Zeilen mit Ergebnis, Enddatum, alter Regelversion; Fuß mit Stand und kısmi; Favoritenliste bleibt', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, [
      trade('a', { end_time: NOW - 8 * DAY }),
      trade('b', { form: 'GAR', tf: 'H1', side: 'sell', status: 'tp12', result_r: 1.31, end_time: NOW - 5 * DAY, stop_by: null, rule_version: 99 }),
      trade('c', { form: 'BAT', status: 'breakeven', result_r: 0.5, end_time: NOW - 3 * DAY, stop_by: null }),
      trade('d', { key: 'd', status: 'open', ended: false, end_time: null, result_r: null }),
    ], true);
    await open(page, worker);
    await expect(page.getByTestId('favorites-row')).toHaveCount(1);
    await expect(page.getByTestId('fav-only-valid')).toBeVisible();
    await expect(page.getByTestId('fav-watch')).toBeVisible();
    await toggle(page);
    await expect(history(page)).toBeVisible();
    // Bitmiş üç satır, açık olan görünmez; en yeni bitiş üstte
    const rowsEl = page.getByTestId('history-row');
    await expect(rowsEl).toHaveCount(3);
    await expect(rowsEl.nth(0)).toHaveAttribute('data-key', 'c');
    await expect(rowsEl.nth(0).getByTestId('history-result')).toHaveAttribute('data-kind', 'breakeven');
    await expect(rowsEl.nth(1).getByTestId('history-result')).toHaveAttribute('data-kind', 'tp12');
    await expect(rowsEl.nth(1).getByTestId('history-result')).toContainText('+1,31');
    await expect(rowsEl.nth(2).getByTestId('history-result')).toContainText(msg('formation.hist.result.stop'));
    await expect(rowsEl.nth(2).getByTestId('history-result')).toContainText(/[-−]1,00/);
    // Alle Kopf-Elemente der Zeitraum-Leiste mit Zahlen; eine Formation filtert
    await expect(page.getByTestId('history-tf-ALL')).toContainText('3');
    await expect(page.getByTestId('history-tf-H1')).toContainText('1');
    await page.getByTestId('history-form-GAR').click();
    await expect(rowsEl).toHaveCount(1);
    await page.getByTestId('history-form-GAR').click();
    await expect(rowsEl).toHaveCount(3);
    await expect(page.getByTestId('history-partial')).toContainText(msg('formation.hist.partial', { count: 1 }).split('1')[0]);
    await expect(page.getByTestId('history-updated')).toContainText(/2/);
    // Fenster schließen: Favoriten bleiben
    await page.getByTestId('history-close').click();
    await expect(history(page)).toHaveCount(0);
    await expect(page.getByTestId('favorites-row')).toHaveCount(1);
  });

  test('Tek hedef (1203-P1.1, D1.2): „hedef alındı“ ✓ ve R; stop satırı aynı kalır', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, [
      trade('t', { form: 'OBO', side: 'sell', status: 'target', tp2: null, result_r: 2, end_time: NOW - 2 * DAY, stop_by: null }),
      trade('s', { form: 'LIB', status: 'stopped', tp2: null, end_time: NOW - 4 * DAY }),
    ]);
    await open(page, worker);
    await toggle(page);
    const rowsEl = page.getByTestId('history-row');
    await expect(rowsEl).toHaveCount(2);
    const hit = rowsEl.nth(0).getByTestId('history-result');
    await expect(hit).toHaveAttribute('data-kind', 'target');
    await expect(hit).toContainText(msg('formation.hist.result.target'));
    await expect(hit).toContainText('+2,00');
    await expect(hit).toHaveClass(/text-success/);
    // ✓ işareti (lucide check): renk tek başına taşımaz
    await expect(hit.locator('svg')).toHaveClass(/lucide-check/);
    await expect(rowsEl.nth(1).getByTestId('history-result')).toHaveAttribute('data-kind', 'stop');
    await expect(page.getByTestId('history-form-OBO')).toContainText('1');
  });

  test('Eine Zeile mit älterer Regelversion trägt die Marke', { tag: '@FRM-55' }, async ({ page, worker }) => {
    // 1214-A2.2.2: the trade lies before the range of the current cursors: nobody scanned it with the new rule yet, so it counts and keeps the yellow tag
    seed(worker, [trade('old', { rule_version: 0, valid_at: NOW - 12 * DAY, entry_time: NOW - 12 * DAY - 14400 })]);
    await open(page, worker);
    await toggle(page);
    await expect(page.getByTestId('history-old-rule')).toHaveText(msg('formation.hist.old'));
    await expect(page.getByTestId('history-stale')).toHaveCount(0);
    await expect(page.getByTestId('history-tf-ALL')).toContainText('1');
  });

  // 1214-A2.2.2 = A: a trade of an old rule version inside the range that the current cursor scanned is stale: faded row, grey tag with hint, in no count
  test('Eine Zeile aus älterer Regelversion im gesuchten Bereich ist bayat: blass, graue Marke mit Hinweis, in keiner Zahl', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, [
      trade('stale', { rule_version: 0, end_time: NOW - 8 * DAY }),
      trade('live', { form: 'GAR', tf: 'H1', end_time: NOW - 5 * DAY }),
    ]);
    await open(page, worker);
    await toggle(page);
    const stale = page.locator('[data-testid="history-row"][data-key="stale"]');
    await expect(page.getByTestId('history-row')).toHaveCount(2);
    await expect(stale).toHaveAttribute('data-stale', 'true');
    await expect(stale).toHaveCSS('opacity', '0.45');
    await expect(stale.getByTestId('history-stale')).toHaveText(msg('formation.hist.stale'));
    await expect(stale.getByTestId('history-old-rule')).toHaveCount(0);
    await expect(stale.getByTestId('history-result')).toHaveCSS('text-decoration-line', 'line-through');
    await stale.getByTestId('history-stale').hover();
    await expect(page.getByRole('tooltip').filter({ hasText: msg('formation.hist.stale.hint') })).toBeVisible();
    // the counts hold the live row only
    await expect(page.getByTestId('history-tf-ALL')).toContainText('1');
    // the stale H4 row adds no count: the timeframe tag shows no badge
    await expect(page.getByTestId('history-tf-H4')).toHaveText('4h');
    await expect(page.getByTestId('history-form-BUT')).toHaveCount(0);
    await expect(page.getByTestId('history-form-GAR')).toContainText('1');
    await expect(page.locator('[data-testid="history-row"][data-key="live"]')).not.toHaveAttribute('data-stale', 'true');
  });

  test('Klick auf eine Zeile öffnet den Chart zum Schluss der Endkerze (?at=)', { tag: '@FRM-55' }, async ({ page, worker }) => {
    const end = NOW - 5 * DAY;
    seed(worker, [trade('a', { end_time: end - (end % 3600), tf: 'H1' })]);
    await open(page, worker);
    await toggle(page);
    await page.getByTestId('history-row').click();
    await expect(history(page)).toHaveCount(0);
    await expect.poll(() => new globalThis.URL(page.url()).searchParams.get('at')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    const params = new globalThis.URL(page.url()).searchParams;
    expect(params.get('tf')?.toUpperCase()).toBe('H1');
    expect(params.get('form')).toBe('BUT');
  });

  test('Im Vollbild der Chartseite liegt das Fenster im Vollbild-Element: Zeile klickbar, beim Schließen Fokus zurück zum Knopf', { tag: '@FRM-55' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    seed(worker, [trade('a', {})]);
    await open(page, worker);
    await page.getByTestId('chart-workspace').getByRole('button', { name: msg('analysis.chart.fullscreen') }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid'))).toBe('chart-page');
    await toggle(page);
    await expect(page.getByTestId('history-row')).toHaveCount(1);
    expect(await history(page).evaluate((el) => Boolean(document.fullscreenElement?.contains(el)))).toBe(true);
    await page.getByTestId('history-close').click();
    await expect(history(page)).toHaveCount(0);
    await expect(page.getByTestId('fav-history')).toBeFocused();
    await toggle(page);
    await page.getByTestId('history-row').click();
    await expect(history(page)).toHaveCount(0);
    await expect.poll(() => new globalThis.URL(page.url()).searchParams.get('at')).not.toBeNull();
    expect(await page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid'))).toBe('chart-page');
  });

  test('Leer und Fehler sind getrennt; ohne Worker bleibt die Kopie des Browsers', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, []);
    await open(page, worker);
    await toggle(page);
    await expect(page.getByTestId('history-empty')).toHaveText(msg('formation.hist.empty'));
    await expect(page.getByTestId('history-error')).toHaveCount(0);
    await page.getByTestId('history-close').click();
    // Worker fällt aus, keine Kopie: Fehler, nicht „leer“
    worker.overrides.set(`GET /api/formation-history/${DEMO_ID}/sets`, { status: 500, body: { detail: 'down' } });
    worker.overrides.set(`GET /api/formation-history/${DEMO_ID}`, { status: 500, body: { detail: 'down' } });
    await page.evaluate(() => localStorage.removeItem('chartfo-formation-history'));
    await page.reload();
    await openCardTab(page, 'favorites');
    await toggle(page);
    await expect(page.getByTestId('history-error')).toHaveText(msg('formation.hist.unreachable.none'));
    await expect(page.getByTestId('history-empty')).toHaveCount(0);
  });

  test('Worker fällt nach dem ersten Lesen aus: Kopie und Warnung', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, [trade('a', {})]);
    await open(page, worker);
    await toggle(page);
    await expect(page.getByTestId('history-row')).toHaveCount(1);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    await page.getByTestId('history-close').click();
    worker.overrides.set(`GET /api/formation-history/${DEMO_ID}/sets`, { status: 500, body: { detail: 'down' } });
    worker.overrides.set(`GET /api/formation-history/${DEMO_ID}`, { status: 500, body: { detail: 'down' } });
    await toggle(page);
    await expect(page.getByTestId('history-unreachable')).toHaveText(msg('formation.hist.unreachable'));
    await expect(page.getByTestId('history-row')).toHaveCount(1);
  });

  test('Ohne Kursor sucht das Fenster 10 Tage, schreibt per sync und merkt den Kursor; Fortschritt und Fuß', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, []);
    worker.state.formationHistory[DEMO_ID] = {};
    await page.clock.setFixedTime(new Date(NOW * 1000));
    await open(page, worker);
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    const syncs = worker.callsTo('POST', /formation-history\/.*\/sync$/);
    expect(syncs.length).toBeGreaterThan(0);
    const body = syncs[syncs.length - 1].body as { symbol: string; scanned_from: number; scanned_to: number; versions: Record<string, number> };
    expect(body.symbol).toBe('EURUSD');
    expect(body.scanned_to - body.scanned_from).toBeGreaterThanOrEqual(9 * DAY);
    expect(Object.keys(body.versions).sort()).toEqual([...HISTORY_FORMS].sort());
    const set = worker.state.formationHistory[DEMO_ID][SET];
    expect(set.cursors.length).toBe(HISTORY_FORMS.length);
    expect(set.cursors.every((c) => c.scanned_to > c.scanned_from)).toBe(true);
    // Zweites Öffnen: die Kursoren stehen am Ende, nichts Neues zu suchen
    const before = worker.callsTo('POST', /formation-history\/.*\/sync$/).length;
    await page.getByTestId('history-close').click();
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    expect(worker.callsTo('POST', /formation-history\/.*\/sync$/).length).toBe(before);
  });

  // 1206-A2.1: höhere Regelversion einer Formation, keine neue Kerze (feste Uhr): nur diese Formation wird 10 Tage neu gesucht
  test('Höhere Regelversion einer Formation: nur sie wird neu gesucht, die übrigen Kursoren bleiben', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, []);
    worker.state.formationHistory[DEMO_ID] = {};
    await page.clock.setFixedTime(new Date(NOW * 1000));
    await open(page, worker);
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    await searchesDone(page);
    const set = worker.state.formationHistory[DEMO_ID][SET];
    const gar = set.cursors.find((c) => c.form === 'GAR')!;
    gar.rule_version -= 1;
    const others = JSON.stringify(set.cursors.filter((c) => c.form !== 'GAR'));
    const before = worker.callsTo('POST', /formation-history\/.*\/sync$/).length;
    await page.getByTestId('history-close').click();
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    const syncs = worker.callsTo('POST', /formation-history\/.*\/sync$/).slice(before);
    expect(syncs.length).toBeGreaterThan(0);
    for (const s of syncs) expect(Object.keys((s.body as { versions: Record<string, number> }).versions)).toEqual(['GAR']);
    const body = syncs[syncs.length - 1].body as { scanned_from: number; scanned_to: number };
    expect(body.scanned_to - body.scanned_from).toBeGreaterThanOrEqual(9 * DAY);
    expect(set.cursors.find((c) => c.form === 'GAR')!.rule_version).toBe(RULE_VERSION.GAR);
    expect(JSON.stringify(set.cursors.filter((c) => c.form !== 'GAR'))).toBe(others);
  });

  // Die Aufräumfunktion beendet den Such-Worker; auf dessen Antwort wartete die Suche für immer und behielt den Web Lock: das Fenster blieb bis zum Neuladen auf „loading“
  test('Während der Suche geschlossen und wieder geöffnet: die abgebrochene Suche gibt den Platz frei, die neue wird fertig', { tag: '@FRM-55' }, async ({ page, worker }) => {
    seed(worker, []);
    worker.state.formationHistory[DEMO_ID] = {};
    // Der erste Auftrag der Aufzeichnung (Bereich `from`/`to`, Formationen `forms`) kommt nicht beim Such-Worker an: die Suche läuft, bis der Test sie abbricht
    await page.addInitScript(() => {
      const w = window as unknown as { heldScans: number };
      w.heldScans = 0;
      const post = Worker.prototype.postMessage as (this: Worker, message: unknown, options?: unknown) => void;
      Worker.prototype.postMessage = function (this: Worker, message: unknown, options?: unknown) {
        if (w.heldScans === 0 && message && typeof message === 'object' && 'forms' in message && 'from' in message) { w.heldScans += 1; return; }
        post.call(this, message, options);
      } as Worker['postMessage'];
    });
    await page.clock.setFixedTime(new Date(NOW * 1000));
    await open(page, worker);
    await expect.poll(() => page.evaluate(() => (window as unknown as { heldScans: number }).heldScans)).toBe(1);
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.getByTestId('fav-history')).toHaveCount(0);
    await openCardTab(page, 'favorites');
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    await searchesDone(page);
    expect(worker.callsTo('POST', /formation-history\/.*\/sync$/).length).toBeGreaterThan(0);
  });

  test('Karte: beendete gültige Formation zeigt „bitti · stop“ statt „geçerli“, mit Zeichen und Wort', { tag: '@FRM-55' }, async ({ page, worker }) => {
    const butBars = STOPPED_BUT;
    const at = 1763582400; // 2025-11-19 20:00: Butterfly gültig, Stop an diesem Schluss
    const until = at + 14400 * 12;
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
    worker.state.ratesSeries = { D1: [], H4: butBars.filter((b) => b.time + 14400 <= until).map((b) => [b.time, b.open, b.high, b.low, b.close]), H1: [], M15: [[until - 900, 1, 1, 1, 1]] };
    await seedFixtureTrend(page, FIXTURE_TREND, true);
    await page.goto(`${URL}&form=BUT&at=2025-11-19T20:00`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await openCardTab(page, 'conditions');
    const pill = page.getByTestId('candidate-ended');
    await expect(pill).toHaveAttribute('data-ended', 'stop');
    await expect(pill).toContainText(`${msg('formation.ended')} · ${msg('formation.hist.result.stop')}`);
    await expect(page.getByTestId('candidate-item').getByTestId('verdict-pill')).toHaveCount(0);
  });

  test('Telefonda Koşullar düğmesi: bitmiş işlemin R sonucu işaretli (1206-A17)', { tag: '@FRM-55' }, async ({ page, worker }) => {
    const butBars = STOPPED_BUT;
    const at = 1763582400;
    const until = at + 14400 * 12;
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
    worker.state.ratesSeries = { D1: [], H4: butBars.filter((b) => b.time + 14400 <= until).map((b) => [b.time, b.open, b.high, b.low, b.close]), H1: [], M15: [[until - 900, 1, 1, 1, 1]] };
    await seedFixtureTrend(page, FIXTURE_TREND, true);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${URL}&form=BUT&at=2025-11-19T20:00`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const chip = page.getByTestId('formation-status-chip');
    // simge + işaretli R (renk tek başına taşımaz: ✕ ve eksi işareti)
    const narrow = page.getByTestId('status-ended-r');
    await expect(narrow).toBeVisible();
    await expect(narrow).toHaveText(/^[−-]1,00$/);
    await expect(narrow).toHaveClass(/text-danger/);
    await expect(chip.getByTestId('status-ended-icon')).toBeVisible();
    // sözlü ad R'yi taşır
    await expect(chip).toHaveAttribute('aria-label', /[−-]1,00/);
  });
});
