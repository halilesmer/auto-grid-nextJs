/**
 * Perfect AB=CD (1208-A8, P5) und die Marke „senin ayarın“ (1212-A12.1): Einstellung im Fenster, Marke und Zeile ABCD-29 in der Karte,
 * Zahnrad, „Yalnız Perfect“ ohne Kandidat für andere AB=CD.
 * FRM-68 Perfect AB=CD
 */
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_FORMATION_RULES, type FormationRules } from '../../src/lib/formation/rules';
import { groupZones, makeZone } from '../fixtures/data';
import { barsOf, zig } from '../fixtures/formation-rows';
import { msg } from '../fixtures/i18n';
import { textOverlaps } from '../fixtures/svg-text-overlap';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { FIXTURE_TREND, named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { noPriceClock } from '../fixtures/no-price-clock';

const PREF = 'formation_rules';
const D = DEFAULT_FORMATION_RULES;
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;

/** AB=CD im Aufbau (D noch nicht erreicht): C bei 0,618 bzw. 0,70 von AB */
const PERFECT = zig([125, 100, 130, 111.46, 122], 8, 3);
// D bleibt unter 115: sonst wäre B, C, D selbst ein Perfect AB=CD und unter „Yalnız Perfect“ die Wahl
const DEEP = zig([125, 100, 130, 109, 115], 8, 3);

async function open(page: Page, worker: MockWorker, form: string, rows: number[][], trend = FIXTURE_TREND, rules?: Partial<FormationRules>) {
  const last = rows[rows.length - 1];
  const now = last[0] + 14400;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  if (rules) worker.userPrefs.admin = { [PREF]: { rules: { ...D, ...rules } } };
  await seedFixtureTrend(page, trend, true);
  await page.goto(`${URL}&tf=H4&form=${form}`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, { timeout: 20_000 });
}

const series = (rows: typeof PERFECT) => barsOf(rows, 14400, Date.UTC(2025, 10, 3) / 1000).map((b) => [b.time, b.open, b.high, b.low, b.close]);
const openAbcd = async (page: Page, worker: MockWorker, rows: typeof PERFECT, rules?: Partial<FormationRules>) => open(page, worker, 'ABCD', series(rows), FIXTURE_TREND, rules);

async function openFixture(page: Page, worker: MockWorker, form: string, file: string, at: number, rules?: Partial<FormationRules>) {
  const path = `e2e/fixtures/formation/${file}.json`;
  const bars = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8')))).bars;
  const rows = bars.filter((b) => b.time + 14400 <= at).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  await open(page, worker, form, rows, trendOf(bars), rules);
}

const row = (page: Page, id: string) => page.locator(`[data-testid="check-row"][data-rule-id="${id}"], [data-testid="veto-row"][data-rule-id="${id}"]`);
const yours = (page: Page) => page.getByTestId('rule-yours');
const badge = (page: Page) => page.getByTestId('perfect-badge');
const perfectChoice = (page: Page, value: string) => page.getByTestId(`frules-abcdPerfect-${value}`);
const stored = (worker: MockWorker) => (worker.userPrefs.admin?.[PREF] as { rules?: FormationRules } | undefined)?.rules;
const openRules = async (page: Page) => {
  await page.getByTestId('settings-open').click();
  await page.getByTestId('settings-nav-formationRules').click();
  await page.getByTestId('settings-tab-abcd').click();
};
const tooltipOf = async (page: Page, target: Locator, text: string) => {
  await page.mouse.move(0, 0);
  await target.hover();
  await expect(page.getByRole('tooltip').filter({ hasText: text })).toBeVisible();
};

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-68 Perfect AB=CD: Einstellung', { tag: '@FRM-68' }, () => {
  test('Drei Werte, „Kural kitabı“ nur an Kapalı; die Wahl wird erst mit Uygula gespeichert; die Zeichnung folgt', async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page);
    const drawing = page.getByTestId('frules-draw-perfect');
    await expect(perfectChoice(page, 'off')).toHaveAttribute('aria-checked', 'true');
    await expect(perfectChoice(page, 'off').getByTestId('frules-book')).toHaveCount(1);
    await expect(perfectChoice(page, 'mark').getByTestId('frules-book')).toHaveCount(0);
    await expect(perfectChoice(page, 'only').getByTestId('frules-book')).toHaveCount(0);
    await expect(drawing).toHaveAttribute('data-mode', 'off');
    await expect(drawing).toContainText('1,618');
    await expect(drawing).toContainText('61,8');
    for (const mode of ['mark', 'only'] as const) {
      await perfectChoice(page, mode).click();
      await expect(drawing).toHaveAttribute('data-mode', mode);
      await expect(page.getByTestId('frules-perfect-desc')).toContainText(msg(`sdlg.frules.perfect.${mode}.desc`));
      expect(await textOverlaps(drawing), mode).toEqual([]);
    }
    expect(stored(worker)).toBeUndefined();
    await page.getByTestId('frules-apply').click();
    await expect.poll(() => stored(worker)).toEqual({ ...D, abcdPerfect: 'only' });
  });

  test('Jede Wahl erklärt sich (UI-07)', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page);
    for (const value of ['off', 'mark', 'only'] as const) await tooltipOf(page, perfectChoice(page, value), msg(`sdlg.frules.perfect.${value}.hint`));
  });
});

test.describe('FRM-68 Perfect AB=CD: Karte', { tag: '@FRM-68' }, () => {
  test('Kapalı: keine Marke, keine Zeile, kein „senin ayarın“', async ({ page, worker }) => {
    await openAbcd(page, worker, PERFECT);
    await expect(page.getByTestId('formation-checklist')).toBeVisible();
    await expect(badge(page)).toHaveCount(0);
    await expect(row(page, 'ABCD-29')).toHaveCount(0);
    await expect(yours(page)).toHaveCount(0);
  });

  test('İşaretle: Marke am Kandidaten, Zeile ABCD-29 mit Zahnrad und „senin ayarın“; Zahnrad markiert die Einstellung', async ({ page, worker }) => {
    await openAbcd(page, worker, PERFECT, { abcdPerfect: 'mark' });
    await expect(badge(page)).toHaveText(msg('formation.mark.perfect'));
    await expect(row(page, 'ABCD-29')).toHaveAttribute('data-state', 'met');
    await expect(row(page, 'ABCD-29').getByTestId('rule-yours')).toHaveText(msg('formation.frules.yours'));
    await expect(yours(page)).toHaveCount(1);
    // Die Marke steht zwischen Text und Zahnrad
    const x = async (l: Locator) => (await l.boundingBox())!.x;
    expect(await x(row(page, 'ABCD-29').getByTestId('rule-yours'))).toBeLessThan(await x(row(page, 'ABCD-29').getByTestId('rule-gear')));
    await tooltipOf(page, badge(page), msg('formation.mark.perfect.hint'));
    // ein Hinweis am Kandidaten, nicht zwei übereinander
    await expect(page.getByRole('tooltip')).toHaveCount(1);
    await tooltipOf(page, row(page, 'ABCD-29').getByTestId('rule-yours'), msg('formation.frules.yours.hint'));
    await row(page, 'ABCD-29').getByTestId('rule-gear').click();
    await expect(page.locator('[data-setting="abcdPerfect"]')).toHaveAttribute('data-flash', 'true');
    await expect(page.getByTestId('settings-tab-abcd')).toHaveAttribute('aria-selected', 'true');
  });

  test('İşaretle: ein anderes AB=CD bleibt, ohne Marke und ohne Zeile', async ({ page, worker }) => {
    await openAbcd(page, worker, DEEP, { abcdPerfect: 'mark' });
    await expect(page.getByTestId('candidate-item')).toHaveCount(1);
    await expect(badge(page)).toHaveCount(0);
    await expect(row(page, 'ABCD-29')).toHaveCount(0);
  });

  // Ohne AB=CD-Kandidat zeigt die Seite eine andere Formation (oder keine): gezählt werden die AB=CD-Zeilen
  const abcdRows = (page: Page) => page.locator('[data-testid="check-row"][data-rule-id^="ABCD-"]');

  test('Yalnız Perfect: ein anderes AB=CD ist nicht in der Karte', async ({ page, worker }) => {
    await openAbcd(page, worker, DEEP, { abcdPerfect: 'only' });
    await expect(abcdRows(page)).toHaveCount(0);
    await expect(badge(page)).toHaveCount(0);
  });

  test('Yalnız Perfect: das Perfect AB=CD bleibt, mit Marke', async ({ page, worker }) => {
    await openAbcd(page, worker, PERFECT, { abcdPerfect: 'only' });
    await expect(abcdRows(page).first()).toBeVisible();
    await expect(badge(page)).toHaveCount(1);
  });
});

test.describe('FRM-68 Marke „senin ayarın“', { tag: '@FRM-68' }, () => {
  const LIB = { file: 'lib-gone-h4-01', at: 1763064000 };
  const GAR = { file: 'gar-buy-h4-01', at: Date.UTC(2025, 10, 17, 12) / 1000 };

  test('Voreinstellung: an keiner Zeile', async ({ page, worker }) => {
    await openFixture(page, worker, 'GAR', GAR.file, GAR.at);
    await expect(row(page, 'GAR-08')).toBeVisible();
    await expect(yours(page)).toHaveCount(0);
  });

  test('Nur an der geänderten Zeile; der Entwurf zählt nicht', async ({ page, worker }) => {
    await openFixture(page, worker, 'GAR', GAR.file, GAR.at, { gartleyC: 'abcd' });
    await expect(row(page, 'GAR-08').getByTestId('rule-yours')).toBeVisible();
    await expect(yours(page)).toHaveCount(1);
    await row(page, 'GAR-08').getByTestId('rule-gear').click();
    await page.getByTestId('frules-gartleyC-x886').click();
    await page.keyboard.press('Escape');
    await expect(yours(page)).toHaveCount(1);
  });

  test('Libra auf M15 aus: LIB-16 trägt die Marke, LIB-07 nicht', async ({ page, worker }) => {
    await openFixture(page, worker, 'LIB', LIB.file, LIB.at, { libM15: false, libM15NeedsH4: false });
    await expect(row(page, 'LIB-16').getByTestId('rule-yours')).toBeVisible();
    await expect(row(page, 'LIB-07')).toBeVisible();
    await expect(row(page, 'LIB-07').getByTestId('rule-yours')).toHaveCount(0);
  });
});
