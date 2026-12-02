/**
 * Trend-Button und Einstellungen im Chart (ANA-21): Trendzug auf den echten EURCAD-D1-Kerzen
 * (e2e/fixtures/formation/trd-up-d1-01.json, sechs Segmente zwischen den Punkten 14, 29, 84, 87, 103, 110, 133).
 * ANA-21 Trendzug im Chart
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { formationRequests } from '../../src/lib/formation/requests';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { confirmReset } from '../fixtures/reset';

const bars = parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/trd-up-d1-01.json', 'utf-8'))).bars;
const D1_SERIES = bars.map((b) => [b.time, b.open, b.high, b.low, b.close]);
const PREFS_KEY = 'grid-robot-analysis-prefs';

/**
 * Die Anfragen des Charts und des Zugs. Die Formationssuche (UI-22: sie läuft auf jeder Zeiteinheit) holt daneben D1, H4, H1 und M15 mit ihrem festen
 * Zeitraum (`formationRequests`); diese Anfragen gehören nicht zum Zug und werden herausgenommen.
 */
const ratesCalls = (worker: MockWorker) => worker.calls.filter((c) => {
  if (c.method !== 'GET' || !c.path.endsWith('/rates')) return false;
  const tf = c.query.get('timeframe') ?? '';
  const scan = (formationRequests(DEMO_ID, 'EURUSD', Number(c.query.get('to'))) as Record<string, { from: number }>)[tf];
  return !(scan && scan.from === Number(c.query.get('from')));
});
const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').state ?? {}, PREFS_KEY);

/**
 * `legacy`: Die Zahlen dieser Datei (sechs Segmente, Punkte 14 … 133) gehören zur Regel „Mindestgröße“. Der Chart-Standard ist seit 2026-11-12
 * EWO + Fibo 382; darum startet der Browser hier mit dieser Regel gespeichert. Ohne `legacy` (false) gilt der echte Standard.
 */
async function open(page: Page, worker: MockWorker, tf = 'D1', legacy = true) {
  if (legacy) {
    await page.addInitScript((key) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ state: { trend: { rule: 'groesse' } }, version: 1 }));
    }, PREFS_KEY);
  }
  worker.state.ratesSeries = { D1: D1_SERIES, M30: D1_SERIES };
  await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=${tf}&range=all`);
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', String(bars.length));
}

const chart = (page: Page) => page.getByTestId('analysis-chart');
const trend = (page: Page) => page.getByTestId('trend-toggle');

async function openSettings(page: Page) {
  await page.getByTestId('trend-settings').click();
  const panel = page.getByTestId('trend-settings-panel');
  await expect(panel).toBeVisible();
  return panel;
}

test.describe('ANA-21 Trendzug im Chart', () => {
  test('Der Button ist zuerst aus und lädt nichts; an zeigt er den Zug und bleibt nach dem Neuladen an', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await open(page, worker);
    await expect(trend(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(chart(page)).toHaveAttribute('data-trend', '0');
    // Aus: nur die Anfrage des Charts selbst, keine für den Zug
    const distinct = () => new Set(ratesCalls(worker).map((c) => c.query.get('from'))).size;
    expect(distinct()).toBe(1);

    await trend(page).click();
    await expect(trend(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(chart(page)).toHaveAttribute('data-trend', '6');
    // Mit dem Zeitraum „Alle“ (Standard seit UI-22) entsteht der Zug aus den Kerzen des Charts, ohne eigene Anfrage (OneChart, ANA-21);
    // die Anfrage mit Vorlauf für einen gewählten Zeitraum prüft der nächste Test
    expect(distinct()).toBe(1);
    expect((await stored(page)).showTrend).toBe(true);

    await page.reload();
    await expect(trend(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(chart(page)).toHaveAttribute('data-trend', '6');

    await trend(page).click();
    await expect(chart(page)).toHaveAttribute('data-trend', '0');
  });

  test('Der Zug rechnet über den Zeitraum des Charts plus Vorlauf davor, auch in der Vergangenheit', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await page.addInitScript((key) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ state: { trend: { rule: 'groesse' } }, version: 1 }));
    }, PREFS_KEY);
    worker.state.ratesSeries = { D1: D1_SERIES };
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=D1&from=2025-03-01&to=2025-03-31`);
    await expect(chart(page)).toHaveAttribute('data-bars', String(bars.length));
    await trend(page).click();
    await expect(chart(page)).toHaveAttribute('data-trend', '6');
    const calls = ratesCalls(worker).map((c) => ({ from: Number(c.query.get('from')), to: Number(c.query.get('to')) }));
    const chartCall = calls.reduce((a, b) => (b.from > a.from ? b : a));
    const trendCall = calls.reduce((a, b) => (b.from < a.from ? b : a));
    expect(new Set(calls.map((c) => c.to))).toEqual(new Set([chartCall.to]));
    // D1: HISTORY_DAYS = 400 Tage Vorlauf vor dem Anfang des Charts
    expect(trendCall.from).toBe(chartCall.from - 400 * 86400);
  });

  test('„Alles“: der Zug entsteht aus den letzten 5.000 Kerzen, die der Chart selbst wählt, ohne eigene Anfrage', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await open(page, worker);
    await trend(page).click();
    await expect(chart(page)).toHaveAttribute('data-trend', '6');
    const calls = ratesCalls(worker).map((c) => ({ from: Number(c.query.get('from')), to: Number(c.query.get('to')) }));
    // D1: OPEN_RANGE_BARS = 5.000 Kerzen vor dem Ende; vorher hatte der Zug eine eigene Anfrage mit 400 Tagen Vorlauf davor, jetzt nutzt er die Kerzen des Charts
    expect(calls).toHaveLength(1);
    expect(calls[0].to - calls[0].from).toBe(5000 * 86400);
  });

  test('Gekürzter Zeitraum (mehr als 100.000 Zeitschritte): Chart und Zug beginnen am selben gekürzten Anfang, der Vorlauf entfällt', { tag: '@ANA-21' }, async ({ page, worker }) => {
    worker.state.ratesSeries = { M15: D1_SERIES };
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=M15&from=2020-01-01&to=2025-03-31`);
    await expect(trend(page)).toBeEnabled();
    await expect.poll(() => ratesCalls(worker).length).toBeGreaterThan(0);
    const query = () => ratesCalls(worker).map((c) => ({ from: Number(c.query.get('from')), to: Number(c.query.get('to')) }));
    // M15 über 5 Jahre: MAX_CHART_BARS = 100.000 Zeitschritte, der Chart ist gekürzt (aktueller Stand, offen: Journal 2026-11-04, Punkt 2)
    const end = query()[0].to;
    const first = end - 100_000 * 900;
    await trend(page).click();
    // Der Worker liefert 50.000 je Antwort: jede Abfrage hat zwei Seiten, die erste beginnt am gekürzten Anfang.
    // Zwei erste Seiten = Chart und Zug.
    await expect.poll(() => query().filter((c) => c.from === first).length).toBeGreaterThanOrEqual(2);
    expect(new Set(query().map((c) => c.to))).toEqual(new Set([end]));
    // Kein Aufruf beginnt früher: der Zug hat keinen Vorlauf vor dem gekürzten Anfang
    expect(Math.min(...query().map((c) => c.from))).toBe(first);
  });

  test('Auf M30 ist der Button gesperrt und es wird nichts für den Zug geladen, auch wenn er an gespeichert ist', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await page.addInitScript(([key]) => localStorage.setItem(key, JSON.stringify({ state: { showTrend: true }, version: 0 })), [PREFS_KEY]);
    await open(page, worker, 'M30');
    await expect(trend(page)).toBeDisabled();
    await expect(trend(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(chart(page)).toHaveAttribute('data-trend', '0');
    expect(new Set(ratesCalls(worker).map((c) => c.query.get('timeframe')))).toEqual(new Set(['M30']));
  });

  test('Mindestgröße ändert die Linie, bleibt im Browser gespeichert und der Zurücksetzen-Knopf stellt den Standard her', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await open(page, worker, 'D1', false);
    await trend(page).click();
    // Standard ist seit 2026-11-12 EWO + Fibo 382; die Mindestgröße gilt erst bei der Regel „Mindestgröße“
    const base = await chart(page).getAttribute('data-trend');
    const panel = await openSettings(page);
    await panel.getByTestId('trend-rule').selectOption('groesse');
    await expect(chart(page)).toHaveAttribute('data-trend', '6');
    await panel.getByTestId('trend-minSize').fill('1');
    await expect(chart(page)).not.toHaveAttribute('data-trend', '6');
    // Seit UI-22 (1107-A21.8) gilt auf jeder Zeiteinheit Entwurf und Bestätigen: gespeichert wird erst mit „Anwenden“
    await page.getByTestId('trend-confirm-apply').click();
    expect((await stored(page)).trend.minSize).toBe(1);

    await page.reload();
    await trend(page).waitFor();
    await expect(chart(page)).not.toHaveAttribute('data-trend', '6');
    const again = await openSettings(page);
    await expect(again.getByTestId('trend-minSize')).toHaveValue('1');
    await again.getByTestId('trend-reset').click();
    await confirmReset(page);
    await expect(chart(page)).toHaveAttribute('data-trend', base ?? '');
    // Entwurf und Bestätigen (UI-22): gespeichert wird erst mit „Anwenden“
    await page.getByTestId('trend-confirm-apply').click();
    expect((await stored(page)).trend.minSize).toBe(2.5);
  });

  test('Regeln: Mindestgröße ist bei „Ein Punkt je EWO-Welle“ gesperrt, der EWO-Rücksetzer nur beim EWO-Filter aktiv', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await open(page, worker, 'D1', false);
    const panel = await openSettings(page);
    await expect(panel.getByTestId('trend-rule')).toHaveValue('welle382');
    await panel.getByTestId('trend-rule').selectOption('groesse');
    await expect(panel.getByTestId('trend-minSize')).toBeEnabled();
    await expect(panel.getByTestId('trend-ewoRetreat')).toBeDisabled();
    await panel.getByTestId('trend-rule').selectOption('welle');
    await expect(panel.getByTestId('trend-minSize')).toBeDisabled();
    // EWO + Fibo 382 braucht wie „Ein Punkt je EWO-Welle“ kein Maß und keinen EWO-Rücksetzer
    await panel.getByTestId('trend-rule').selectOption('welle382');
    await expect(panel.getByTestId('trend-minSize')).toBeDisabled();
    await expect(panel.getByTestId('trend-ewoRetreat')).toBeDisabled();
    await panel.getByTestId('trend-rule').selectOption('filter');
    await expect(panel.getByTestId('trend-minSize')).toBeEnabled();
    await expect(panel.getByTestId('trend-ewoRetreat')).toBeEnabled();
    // Entwurf und Bestätigen (UI-22): gespeichert wird erst mit „Anwenden“
    await page.getByTestId('trend-confirm-apply').click();
    expect((await stored(page)).trend.rule).toBe('filter');
  });

  test('EWO-Quelle: Standard Schluss, Wahl (Hoch + Tief) / 2 bleibt gespeichert, bei „Nur Mindestgröße“ gesperrt', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await open(page, worker, 'D1', false);
    const panel = await openSettings(page);
    const source = panel.getByTestId('trend-ewoSource');
    const close = source.getByRole('button', { name: msg('cw.trend.ewoSource.close') });
    const hl2 = source.getByRole('button', { name: msg('cw.trend.ewoSource.hl2') });
    await expect(close).toHaveAttribute('aria-pressed', 'true');
    await hl2.click();
    await expect(hl2).toHaveAttribute('aria-pressed', 'true');
    // Entwurf und Bestätigen (UI-22): gespeichert wird erst mit „Anwenden“
    await page.getByTestId('trend-confirm-apply').click();
    expect((await stored(page)).trend.ewoSource).toBe('hl2');
    // die Regel „Nur Mindestgröße“ rechnet ohne EWO
    await panel.getByTestId('trend-rule').selectOption('groesse');
    await expect(close).toBeDisabled();
    await expect(hl2).toBeDisabled();
  });

  test('EWO lang kleiner als EWO kurz: Hinweis, die Linie bleibt wie beim Standard, danach verschwindet der Hinweis', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await open(page, worker);
    await trend(page).click();
    const panel = await openSettings(page);
    await expect(panel.getByTestId('trend-ewo-invalid')).toHaveCount(0);
    await panel.getByTestId('trend-ewoSlow').fill('4');
    await expect(panel.getByTestId('trend-ewo-invalid')).toBeVisible();
    await expect(chart(page)).toHaveAttribute('data-trend', '6');
    await panel.getByTestId('trend-ewoSlow').fill('40');
    await expect(panel.getByTestId('trend-ewo-invalid')).toHaveCount(0);
    // Entwurf und Bestätigen (UI-22): gespeichert wird erst mit „Anwenden“
    await page.getByTestId('trend-confirm-apply').click();
    expect((await stored(page)).trend).toMatchObject({ ewoFast: 5, ewoSlow: 40 });
  });

  test('Die Einstellungen gelten für Linie und Formationen: keine eigene Gruppe „Formationen“, keine Grundlage mehr', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await open(page, worker);
    await trend(page).click();
    const panel = await openSettings(page);
    await expect(panel.getByTestId('trend-zug-note')).toHaveCount(0);
    await expect(panel.locator('table')).toHaveCount(0);
    await expect(chart(page)).toHaveAttribute('data-trend', '6');
    expect(Object.keys((await stored(page)).trend)).not.toContain('formationZug');
  });

  test('Alles ist bei 375 px erreichbar, ohne waagerechten Überlauf', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page, worker);
    await trend(page).click();
    const panel = await openSettings(page);
    const box = await panel.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test.describe('ANA-29 Langer Schenkel im Trend-Panel', () => {
  test('Gruppe „Langer Schenkel“: Standard Vielfaches 2,618, nur das Feld des gewählten Maßes ist sichtbar, Texte aus i18n, jeder Knopf hat einen Hinweis', { tag: '@ANA-29' }, async ({ page, worker }) => {
    await open(page, worker, 'D1', false);
    const panel = await openSettings(page);
    const group = panel.getByTestId('trend-leg-group');
    await expect(group.getByRole('heading', { name: msg('cw.trend.group.leg') })).toBeVisible();
    const measure = group.getByTestId('trend-legMeasure');
    await expect(measure).toHaveValue('mult');
    expect(await measure.locator('option').allTextContents()).toEqual(
      (['mult', 'atr', 'bars', 'off'] as const).map((m) => msg(`cw.trend.legMeasure.${m}` as 'cw.trend.legMeasure.mult')),
    );
    // Vielfaches: drei Knöpfe, 2,618 gewählt
    const mult = group.getByTestId('trend-legMult');
    await expect(mult.getByRole('button', { name: '2,618' })).toHaveAttribute('aria-pressed', 'true');
    await expect(group.getByTestId('trend-legAtr')).toHaveCount(0);
    await expect(group.getByTestId('trend-legBars')).toHaveCount(0);
    await mult.getByRole('button', { name: '4,236' }).click();
    await expect(mult.getByRole('button', { name: '4,236' })).toHaveAttribute('aria-pressed', 'true');
    // ATR-Vielfaches: Regler 6 bis 30, Standard 15
    await measure.selectOption('atr');
    const atr = group.getByTestId('trend-legAtr');
    await expect(atr).toHaveAttribute('min', '6');
    await expect(atr).toHaveAttribute('max', '30');
    await expect(atr).toHaveValue('15');
    await expect(mult).toHaveCount(0);
    // Kerzenzahl: ganze Zahl 20 bis 500, Standard 80
    await measure.selectOption('bars');
    await expect(group.getByTestId('trend-legBars')).toHaveValue('80');
    await expect(group.getByTestId('trend-legBars')).toHaveAttribute('min', '20');
    await expect(group.getByTestId('trend-legBars')).toHaveAttribute('max', '500');
    // Aus: kein Feld, nur die Erklärung
    await measure.selectOption('off');
    await expect(group.getByTestId('trend-leg-off-note')).toHaveText(msg('cw.trend.legMeasure.off.note'));
    await expect(group.getByTestId('trend-legBars')).toHaveCount(0);
  });

  test('Speichern und Zurücksetzen: das Maß bleibt nach „Anwenden“ im Browser, Zusammenfassung im Bestätigungsfeld, Zurücksetzen stellt 2,618 her', { tag: '@ANA-29' }, async ({ page, worker }) => {
    await open(page, worker, 'D1', false);
    const panel = await openSettings(page);
    await panel.getByTestId('trend-legMeasure').selectOption('bars');
    await panel.getByTestId('trend-legBars').fill('120');
    await expect(page.getByTestId('trend-confirm')).toContainText(msg('cw.trend.leg.summary.mult', { value: '2,618' }));
    await page.getByTestId('trend-confirm-apply').click();
    expect(await stored(page)).toMatchObject({ trend: { legMeasure: 'bars', legBars: 120 } });
    await page.reload();
    await trend(page).waitFor();
    const again = await openSettings(page);
    await expect(again.getByTestId('trend-legMeasure')).toHaveValue('bars');
    await expect(again.getByTestId('trend-legBars')).toHaveValue('120');
    await again.getByTestId('trend-reset').click();
    await confirmReset(page);
    await expect(again.getByTestId('trend-legMeasure')).toHaveValue('mult');
    await expect(again.getByTestId('trend-legMult').getByRole('button', { name: '2,618' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('trend-confirm-apply').click();
    expect(await stored(page)).toMatchObject({ trend: { legMeasure: 'mult', legMult: 2.618 } });
  });

  test('Aus: die Linie ist dieselbe wie ohne Teilung (bei dieser D1-Reihe teilt auch das Standardmaß nichts)', { tag: '@ANA-29' }, async ({ page, worker }) => {
    await open(page, worker, 'D1', false);
    await trend(page).click();
    const base = await chart(page).getAttribute('data-trend');
    const panel = await openSettings(page);
    await panel.getByTestId('trend-legMeasure').selectOption('off');
    await expect(chart(page)).toHaveAttribute('data-trend', base ?? '');
  });
});
