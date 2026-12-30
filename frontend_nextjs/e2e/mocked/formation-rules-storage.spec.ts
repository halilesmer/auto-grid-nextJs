/**
 * Einstellbare Formationsregeln (1208-A8, P2): Speicherung im Worker (user_prefs `formation_rules`), eigener Verlaufssatz je Regelstand,
 * Satz-Beschriftung, Suche mit den Regeln des gewählten Satzes, keine Suche vor dem Lesen der Einstellungen. Es gibt noch keine Oberfläche (P3):
 * der Wert kommt aus dem Mock-Worker.
 * FRM-65 Formationsregeln: Speicherung und Schlüssel
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { HISTORY_FORMS } from '../../src/lib/formation/history';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { DEFAULT_FORMATION_RULES, rulesDiffCount, type FormationRules } from '../../src/lib/formation/rules';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { noPriceClock } from '../fixtures/no-price-clock';
import { openCardTab } from '../fixtures/card';
import { recordScanRequests, seenRequests } from '../fixtures/scan-requests';

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const DAY = 86400;
const bars = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8')))).bars;
const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
const TREND = trendOf(bars);
const RULES: FormationRules = { ...DEFAULT_FORMATION_RULES, abcdDeepestC: 1, libM15: !DEFAULT_FORMATION_RULES.libM15 };
const SET = setKeyOf({ trend: TREND, entryRule: true });
const SET_R = setKeyOf({ trend: TREND, entryRule: true, rules: RULES });
const PREF = 'formation_rules';

const trade = (key: string, over: Record<string, unknown>) => ({
  key, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 99, points: {}, entry: 1.1, stop: 1.09, tp1: 1.11, tp2: 1.12, tp_big: null, run: null,
  entry_time: NOW - 9 * DAY, valid_at: NOW - 9 * DAY + 14400, status: 'stopped', big_open: false, reentry_open: false, end_time: NOW - 8 * DAY, stop_by: 'close', result_r: -1, partial: false, checked_to: NOW, ended: true, updated_at: 1, ...over,
});
const cursors = (to: number) => HISTORY_FORMS.map((form) => ({ symbol: 'EURUSD', form, rule_version: 99, scanned_from: NOW - 10 * DAY, scanned_to: to, partial_from: null }));
const setOf = (settings: Record<string, unknown>, trades: Record<string, unknown>[], to = NOW) => ({
  settings, created_at: Date.now() - 120_000, last_used_at: Date.now() - 120_000,
  trades: Object.fromEntries(trades.map((t) => [t.key as string, t])) as never, cursors: cursors(to),
});

/** Zwei Mengen im Worker: die der Voreinstellung (Eintrag `a`) und die mit abweichenden Regeln (Eintrag `b`); `rules` ist der Stand der Einstellung des Benutzers */
function seed(worker: MockWorker, rules: FormationRules | null, rToScan = NOW) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, 1, 1, 1, 1]] };
  worker.state.favorites[DEMO_ID] = ['EURUSD'];
  worker.state.formationHistory[DEMO_ID] = {
    // Der alte Satz trägt kein `rules`: so wurde er vor 1208-A8 geschrieben
    [SET]: setOf({ trend: TREND, entryRule: true }, [trade('a', {})]),
    [SET_R]: setOf({ trend: TREND, entryRule: true, rules: RULES }, [trade('b', {})], rToScan),
  };
  if (rules) worker.userPrefs.admin = { ...(worker.userPrefs.admin ?? {}), [PREF]: { rules } };
}

async function open(page: Page) {
  await seedFixtureTrend(page, TREND, true);
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
  await openCardTab(page, 'favorites');
}
const history = (page: Page) => page.getByTestId('formation-history');
const toggle = (page: Page) => page.getByTestId('fav-history').click();
const keys = (page: Page) => page.getByTestId('history-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')));
const syncs = (worker: MockWorker) => worker.callsTo('POST', /formation-history\/.*\/sync$/).map((c) => c.body as { set_key: string; settings: { rules?: FormationRules } });

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-65 Formationsregeln: Speicherung und Schlüssel', () => {
  test('Andere Regeln geben einen eigenen Verlaufssatz; zurück zur Voreinstellung zeigt die alten Einträge', { tag: '@FRM-65' }, async ({ page, worker }) => {
    seed(worker, RULES);
    await open(page);
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    // Mit den abweichenden Regeln: nur der Eintrag des eigenen Satzes
    await expect.poll(() => keys(page)).toEqual(['b']);
    const diff = rulesDiffCount(RULES);
    expect(diff).toBe(2);
    await expect(page.getByTestId('history-set-trigger').getByTestId('history-set-rules')).toContainText(msg('formation.hist.set.rules_other', { count: diff }));
    await page.getByTestId('history-close').click();
    // Zurück zur Voreinstellung: der Wert im Worker ist die Voreinstellung, die alten Einträge sind wieder da
    worker.userPrefs.admin = { ...(worker.userPrefs.admin ?? {}), [PREF]: { rules: DEFAULT_FORMATION_RULES } };
    await page.reload();
    await openCardTab(page, 'favorites');
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    await expect.poll(() => keys(page)).toEqual(['a']);
    await expect(page.getByTestId('history-set-trigger').getByTestId('history-set-rules')).toHaveCount(0);
    // Die Auswahl zeigt beide Mengen; nur die mit abweichenden Regeln trägt „Kural kitabından N fark“, die der Voreinstellung nicht
    await page.getByTestId('history-set-trigger').click();
    const options = page.getByTestId('history-set-option');
    await expect(options).toHaveCount(2);
    const note = msg('formation.hist.set.rules_other', { count: diff });
    await expect(options.filter({ hasText: note })).toHaveCount(1);
  });

  test('Ohne Eintrag im Worker gelten die Regeln der Voreinstellung und der alte Satz bleibt der aktuelle', { tag: '@FRM-65' }, async ({ page, worker }) => {
    seed(worker, null);
    await open(page);
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    await expect.poll(() => keys(page)).toEqual(['a']);
    // Kein Schreiben des Werts allein durch das Lesen: die Voreinstellung wird nicht in den Worker kopiert
    expect(worker.userPrefs.admin?.[PREF]).toBeUndefined();
  });

  test('Wählt man einen älteren Satz, sucht die Suche mit den Regeln dieses Satzes, nicht mit den heutigen', { tag: '@FRM-65' }, async ({ page, worker }) => {
    // Heute: Voreinstellung. Der Satz mit RULES steht drei Tage zurück und wird beim Wählen nachgesucht
    seed(worker, null, NOW - 3 * DAY);
    await recordScanRequests(page);
    await page.clock.setFixedTime(new Date(NOW * 1000));
    await open(page);
    await toggle(page);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    const before = syncs(worker).length;
    const requestsBefore = (await seenRequests(page)).length;
    await page.getByTestId('history-set-trigger').click();
    await page.getByTestId('history-set-option').filter({ hasText: msg('formation.hist.set.rules_other', { count: rulesDiffCount(RULES) }) }).click();
    await expect.poll(() => syncs(worker).slice(before).filter((s) => s.set_key === SET_R).length).toBeGreaterThan(0);
    const mine = syncs(worker).slice(before);
    // Jede Suche dieses Satzes trägt dessen Regeln; keine Suche schrieb in den Satz der Voreinstellung
    for (const s of mine.filter((m) => m.set_key === SET_R)) expect(s.settings.rules).toEqual(RULES);
    expect(mine.filter((m) => m.set_key === SET)).toEqual([]);
    // Und die Aufträge an den Such-Worker selbst: `rules` ist die des gewählten Satzes. Der Fehler, den das fängt: die Suche rechnet mit den heutigen Regeln, die Treffer landen unter dem Schlüssel des alten Satzes
    await expect.poll(async () => (await seenRequests(page)).length).toBeGreaterThan(requestsBefore);
    const requests = (await seenRequests(page)).slice(requestsBefore);
    expect(requests.length).toBeGreaterThan(0);
    for (const r of requests) expect(r.rules, `Auftrag ${r.id} ${r.symbol}`).toEqual(RULES);
    await expect(history(page)).toHaveAttribute('data-status', 'ready');
    await expect.poll(() => keys(page)).toEqual(['b']);
  });

  test('Vor dem Lesen der Einstellungen sucht weder die Seite noch das Verlaufsfenster', { tag: '@FRM-65' }, async ({ page, worker }) => {
    seed(worker, RULES);
    const release = worker.holdUserPrefs();
    await page.clock.setFixedTime(new Date(NOW * 1000));
    await seedFixtureTrend(page, TREND, true);
    await page.goto(URL);
    // Solange die Antwort aussteht: der Chart steht mit seinen Kerzen (ab hier könnte die Suche beginnen), aber keine fertige Suche und kein Schreiben in einen Satz
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('chart-page')).not.toHaveAttribute('data-scan-ms', /^\d+$/);
    expect(syncs(worker)).toEqual([]);
    // Danach läuft sie, mit den gelesenen Regeln
    release();
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, { timeout: 20_000 });
  });
});
