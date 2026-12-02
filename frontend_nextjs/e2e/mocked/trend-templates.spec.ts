/**
 * Trend-Vorlagen (ANA-30, 1201-T1): Einstellungen des Trendzugs unter einem Namen speichern, anwenden und löschen.
 * Die Vorlagen liegen im Worker unter dem user_prefs-Schlüssel `analysis_trend_templates`; es gibt keine vorgegebene Vorlage.
 * ANA-30 Trend-Vorlagen
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { prefBytes, MAX_PREF_BYTES } from '../../src/lib/chart-workspace/chartPrefs';
import { encodeTrendTemplates, parseTrendTemplates, templateEqualTo, trendSummaryParts } from '../../src/lib/formation/trendTemplates';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { confirmReset } from '../fixtures/reset';

type Pref = { templates: Record<string, Record<string, number | string>> };
const KEY = 'analysis_trend_templates';
const bars = parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/trd-up-d1-01.json', 'utf-8'))).bars;
const D1_SERIES = bars.map((b) => [b.time, b.open, b.high, b.low, b.close]);
const PREFS_KEY = 'grid-robot-analysis-prefs';

test.describe('ANA-30 Trend-Vorlagen: Daten', () => {
  test('Lesen säubert jeden Eintrag, schreibt unverändert und bleibt weit unter 8 KB', { tag: '@ANA-30' }, () => {
    const parsed = parseTrendTemplates({ templates: { ' A ': { ewoFast: 3, ewoSlow: 57, atrPeriod: 45 }, '': { ewoFast: 3 }, B: 'kaputt', C: { ewoFast: 9999, rule: 'unbekannt' } } });
    expect(Object.keys(parsed)).toEqual(['A', 'C']);
    expect(parsed.A).toEqual({ ...DEFAULT_TREND_SETTINGS, ewoFast: 3, ewoSlow: 57, atrPeriod: 45 });
    expect(parsed.C.ewoFast).toBe(50); // über dem Reglerbereich: auf die Grenze gebracht
    expect(parsed.C.rule).toBe(DEFAULT_TREND_SETTINGS.rule);
    expect(parseTrendTemplates(encodeTrendTemplates(parsed))).toEqual(parsed);
    expect(parseTrendTemplates(null)).toEqual({});
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`NZDUSD H1 Vorlage ${i}`, DEFAULT_TREND_SETTINGS]));
    expect(prefBytes(encodeTrendTemplates(many))).toBeLessThan(MAX_PREF_BYTES);
  });

  test('Das Häkchen gehört der ersten Vorlage mit denselben Werten; die Zusammenfassung folgt der Regel', { tag: '@ANA-30' }, () => {
    const a = { ...DEFAULT_TREND_SETTINGS, ewoFast: 3, ewoSlow: 57 };
    expect(templateEqualTo({ B: a, A: a }, a)).toBe('B');
    expect(templateEqualTo({ A: a }, DEFAULT_TREND_SETTINGS)).toBe('');
    const sum = trendSummaryParts({ ...DEFAULT_TREND_SETTINGS, rule: 'welle382', legMeasure: 'mult', legMult: 2.618 });
    expect(sum).toMatchObject({ rule: 'welle382', minSize: null, ewo: { fast: 5, slow: 35, source: 'close' }, atrPeriod: 14, changeCloses: 1, leg: { kind: 'mult', value: 2.618 } });
    // Nur Mindestgröße: Größe, kein EWO, kein langer Schenkel
    expect(trendSummaryParts({ ...DEFAULT_TREND_SETTINGS, rule: 'groesse' })).toMatchObject({ minSize: 2.5, ewo: null, leg: null });
  });
});

async function open(page: Page, worker: MockWorker) {
  worker.state.ratesSeries = { D1: D1_SERIES, M30: D1_SERIES };
  await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=D1&range=all`);
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', String(bars.length));
}
const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').state ?? {}, PREFS_KEY);
const saved = (worker: MockWorker) => (worker.userPrefs.admin?.[KEY] as Pref | undefined)?.templates ?? {};
const activeRows = (page: Page) => page.locator('[data-testid="trend-template-row"][data-active="true"]');

async function openPanel(page: Page) {
  await page.getByTestId('trend-settings').click();
  const panel = page.getByTestId('trend-settings-panel');
  await expect(panel).toBeVisible();
  return panel;
}
const setInt = async (page: Page, name: 'ewoFast' | 'ewoSlow' | 'atrPeriod', value: number) => { await page.getByTestId(`trend-${name}`).fill(String(value)); };
async function saveAs(page: Page, name: string) {
  await page.getByTestId('trend-template-menu').click();
  await page.getByTestId('trend-template-save-as').click();
  await page.getByTestId('trend-template-name').fill(name);
  await page.getByTestId('trend-save-confirm').click();
}

test.describe('ANA-30 Trend-Vorlagen: Panel', () => {
  test('Speichern, Anwenden als Entwurf, ein Häkchen, Überschreiben mit Rückfrage und Löschen', { tag: '@ANA-30' }, async ({ page, worker }) => {
    await open(page, worker);
    const panel = await openPanel(page);

    // Leer: Hinweis, keine Vorlage; das Panel bleibt offen, auch wenn man im Dialog klickt
    await page.getByTestId('trend-template-menu').click();
    await expect(page.getByTestId('trend-template-empty')).toBeVisible();
    await page.keyboard.press('Escape');

    // Speichern unter einem neuen Namen
    await setInt(page, 'ewoFast', 3);
    await setInt(page, 'ewoSlow', 57);
    await setInt(page, 'atrPeriod', 45);
    await saveAs(page, 'NZD H1');
    await expect(panel).toBeVisible();
    await expect.poll(() => saved(worker)['NZD H1']?.atrPeriod).toBe(45);
    expect(saved(worker)['NZD H1']).toMatchObject({ ewoFast: 3, ewoSlow: 57, rule: 'welle382' });
    // Hazır satır yok; die gespeicherte ist die angewendete (Häkchen), mit Zusammenfassung
    await page.getByTestId('trend-template-menu').click();
    await expect(page.getByTestId('trend-template-row')).toHaveCount(1);
    await expect(activeRows(page)).toHaveCount(1);
    await expect(page.getByTestId('trend-template-summary')).toContainText('EWO 3/57');
    await expect(page.getByTestId('trend-template-summary')).toContainText('ATR 45');
    await page.keyboard.press('Escape');

    // Ein Feld ändern: Häkchen weg
    await setInt(page, 'atrPeriod', 30);
    await page.getByTestId('trend-template-menu').click();
    await expect(activeRows(page)).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Zweite Vorlage mit denselben Werten wie die erste: nach dem Speichern nur eine mit Häkchen
    await setInt(page, 'atrPeriod', 45);
    await saveAs(page, 'Kopie');
    await expect.poll(() => Object.keys(saved(worker)).sort()).toEqual(['Kopie', 'NZD H1']);
    await page.getByTestId('trend-template-menu').click();
    await expect(activeRows(page)).toHaveCount(1);
    await expect(activeRows(page)).toContainText('Kopie');
    await page.keyboard.press('Escape');

    // Anwenden ist ein Entwurf: die Linie zeigt ihn, angewendet wird erst mit „Yeniden ara“
    await page.getByTestId('trend-reset').click();
    await confirmReset(page);
    await expect(page.getByTestId('trend-ewoFast')).toHaveValue(String(DEFAULT_TREND_SETTINGS.ewoFast));
    await page.getByTestId('trend-template-menu').click();
    await page.getByTestId('trend-template-row').filter({ hasText: 'NZD H1' }).getByTestId('trend-template-apply').click();
    await expect(page.getByTestId('trend-ewoFast')).toHaveValue('3');
    await expect(page.getByTestId('trend-atrPeriod')).toHaveValue('45');
    await expect(page.getByTestId('trend-confirm')).toBeVisible();
    expect((await stored(page)).trend?.ewoFast ?? DEFAULT_TREND_SETTINGS.ewoFast).toBe(DEFAULT_TREND_SETTINGS.ewoFast);
    await page.getByTestId('trend-confirm-apply').click();
    await expect.poll(async () => (await stored(page)).trend?.ewoFast).toBe(3);
    await page.getByTestId('trend-template-menu').click();
    await expect(activeRows(page)).toHaveCount(1);
    await expect(activeRows(page)).toContainText('NZD H1');
    await page.keyboard.press('Escape');

    // Überschreiben: erst eine Rückfrage mit aktueller und neuer Zusammenfassung; Abbrechen behält den Namen
    await setInt(page, 'ewoFast', 4);
    await page.getByTestId('trend-template-menu').click();
    await page.getByTestId('trend-template-save-as').click();
    await page.getByTestId('trend-template-name').fill('NZD H1');
    await expect(page.getByTestId('trend-save-info')).toHaveText(msg('fib.overwriteUser', { name: 'NZD H1' }));
    await page.getByTestId('trend-save-confirm').click();
    await expect(page.getByTestId('trend-overwrite-confirm')).toBeVisible();
    await expect(page.getByTestId('trend-overwrite-current')).toContainText('EWO 3/57');
    await expect(page.getByTestId('trend-overwrite-next')).toContainText('EWO 4/57');
    expect(saved(worker)['NZD H1'].ewoFast).toBe(3);
    await page.getByTestId('trend-overwrite-cancel').click();
    await expect(page.getByTestId('trend-template-name')).toHaveValue('NZD H1');
    expect(saved(worker)['NZD H1'].ewoFast).toBe(3);
    await page.getByTestId('trend-save-confirm').click();
    await page.getByTestId('trend-overwrite-ok').click();
    await expect.poll(() => saved(worker)['NZD H1']?.ewoFast).toBe(4);
    await expect(page.getByTestId('trend-save-dialog')).toHaveCount(0);

    // Löschen mit Rückfrage; die Einstellungen im Panel bleiben
    await page.getByTestId('trend-template-menu').click();
    await page.getByTestId('trend-template-row').filter({ hasText: 'Kopie' }).getByTestId('trend-template-delete').click();
    await page.getByRole('dialog').getByRole('button', { name: msg('confirm.delete'), exact: true }).click();
    await expect.poll(() => Object.keys(saved(worker))).toEqual(['NZD H1']);
    await expect(page.getByTestId('trend-ewoFast')).toHaveValue('4');
  });

  test('Die Vorlagen kommen aus dem Worker (user_prefs), nicht aus dem Browser', { tag: '@ANA-30' }, async ({ page, worker }) => {
    worker.userPrefs.admin = { ...(worker.userPrefs.admin ?? {}), [KEY]: { templates: { 'Vom Worker': { ...DEFAULT_TREND_SETTINGS, atrPeriod: 21 } } } };
    await open(page, worker);
    await openPanel(page);
    await page.getByTestId('trend-template-menu').click();
    await expect(page.getByTestId('trend-template-row')).toHaveCount(1);
    await expect(page.getByTestId('trend-template-row')).toContainText('Vom Worker');
    await expect(page.getByTestId('trend-template-summary')).toContainText('ATR 21');
  });
});
