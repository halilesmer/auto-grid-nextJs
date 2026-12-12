/**
 * Einstellbare Formationsregeln (1208-A8, P3): Bereich „Formasyon kuralları“ im Einstellungsfenster.
 * Jede Kontrolle schreibt den Worker-Wert `formation_rules`; die Suche rechnet mit den angewendeten Regeln;
 * „Kural kitabına dön“ ändert nur den Entwurf, „Vazgeç“ geht auf den angewendeten Stand zurück, „Uygula ve yeniden tara“ wendet an.
 * FRM-66 Formationsregeln: Einstellungsbereich
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_FORMATION_RULES, rulesDiffCount, type FormationRules } from '../../src/lib/formation/rules';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { textOverlaps } from '../fixtures/svg-text-overlap';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { noPriceClock } from '../fixtures/no-price-clock';
import { recordScanRequests, seenRequests } from '../fixtures/scan-requests';

const PREF = 'formation_rules';
const D = DEFAULT_FORMATION_RULES;

type Tab = 'abcd' | 'gar' | 'but' | 'lib' | 'obo';
interface Case { name: string; tab: Tab; pick: (page: Page) => Promise<void>; expected: Partial<FormationRules> }
const sw = (page: Page, key: string) => page.locator(`#frules-${key}`);
const choice = (page: Page, key: string, value: string | number) => page.getByTestId(`frules-${key}-${value}`);

/** Eine Zeile je Kontrolle: der Klick und der Wert, der danach im Worker stehen muss */
const CASES: Case[] = [
  { name: 'C-Tiefe 78,6 %', tab: 'abcd', pick: (p) => choice(p, 'abcdDeepestC', 0.786).click(), expected: { abcdDeepestC: 0.786 } },
  { name: 'C-Tiefe 88,6 %', tab: 'abcd', pick: (p) => choice(p, 'abcdDeepestC', 0.886).click(), expected: { abcdDeepestC: 0.886 } },
  { name: 'C-Tiefe 100 %', tab: 'abcd', pick: (p) => choice(p, 'abcdDeepestC', 1).click(), expected: { abcdDeepestC: 1 } },
  { name: 'Perfect AB=CD kennzeichnen', tab: 'abcd', pick: (p) => choice(p, 'abcdPerfect', 'mark').click(), expected: { abcdPerfect: 'mark' } },
  { name: 'Gartley folgt AB=CD', tab: 'gar', pick: (p) => choice(p, 'gartleyC', 'abcd').click(), expected: { gartleyC: 'abcd' } },
  { name: 'Einstieg nur RSI', tab: 'but', pick: (p) => choice(p, 'harmonicEntry', 'rsi').click(), expected: { harmonicEntry: 'rsi' } },
  { name: 'Einstieg nur Umkehrkerze', tab: 'but', pick: (p) => choice(p, 'harmonicEntry', 'reversal').click(), expected: { harmonicEntry: 'reversal' } },
  { name: 'Einstieg ohne Bedingung', tab: 'but', pick: (p) => choice(p, 'harmonicEntry', 'touch').click(), expected: { harmonicEntry: 'touch' } },
  { name: 'Libra auf M15 aus', tab: 'lib', pick: (p) => sw(p, 'libM15').click(), expected: { libM15: false } },
  { name: 'Libra M15 ohne H4-Trend', tab: 'lib', pick: (p) => sw(p, 'libM15NeedsH4').click(), expected: { libM15NeedsH4: false } },
  { name: 'Kopf-Schulter auf M15', tab: 'obo', pick: (p) => sw(p, 'oboM15').click(), expected: { oboM15: true } },
  { name: 'Trendfortsetzung auf M15', tab: 'obo', pick: (p) => sw(p, 'tdfM15').click(), expected: { tdfM15: true } },
];

async function openRules(page: Page, tab: Tab = 'abcd') {
  await page.getByTestId('settings-open').click();
  await expect(page.getByTestId('settings-dialog')).toBeVisible();
  await page.getByTestId('settings-nav-formationRules').click();
  await expect(page.getByTestId('frules')).toBeVisible();
  await page.getByTestId(`settings-tab-${tab}`).click();
}
const stored = (worker: { userPrefs: Record<string, Record<string, unknown>> }) => (worker.userPrefs.admin?.[PREF] as { rules?: FormationRules } | undefined)?.rules;
const diff = (page: Page) => page.getByTestId('frules-diff');

test.describe('FRM-66 Formationsregeln: Einstellungsbereich', () => {
  for (const c of CASES) {
    test(`Kontrolle schreibt den Wert: ${c.name}`, { tag: '@FRM-66' }, async ({ page, worker, dashboard }) => {
      await dashboard.open(DEMO_ID);
      await openRules(page, c.tab);
      await c.pick(page);
      // Vor dem Anwenden steht im Worker noch nichts
      expect(stored(worker)).toBeUndefined();
      await page.getByTestId('frules-apply').click();
      await expect.poll(() => stored(worker)).toEqual({ ...D, ...c.expected });
    });
  }

  test('Zähler „Kural kitabından N fark“, „Kural kitabına dön“ ändert nur den Entwurf', { tag: '@FRM-66' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'abcd');
    await expect(diff(page)).toContainText(msg('sdlg.frules.nodiff'));
    await choice(page, 'abcdDeepestC', 1).click();
    await page.getByTestId('settings-tab-lib').click();
    await sw(page, 'libM15').click();
    await expect(diff(page)).toContainText(msg('sdlg.frules.diff_other', { count: 2 }));
    expect(rulesDiffCount({ ...D, abcdDeepestC: 1, libM15: false })).toBe(2);
    await page.getByTestId('frules-reset').click();
    await expect(diff(page)).toContainText(msg('sdlg.frules.nodiff'));
    await expect(sw(page, 'libM15')).toHaveAttribute('aria-checked', 'true');
    // Nur Entwurf: nichts wurde geschrieben
    expect(worker.callsTo('PUT', /\/api\/me\/prefs\/formation_rules/)).toHaveLength(0);
  });

  test('Gartley-Zeichnung: bei jeder C-Tiefe liegt keine Beschriftung auf einer anderen (1212-A19)', { tag: '@FRM-66' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'gar');
    await choice(page, 'gartleyC', 'abcd').click();
    for (const depth of [0.728, 0.786, 0.886, 1]) {
      await page.getByTestId('settings-tab-abcd').click();
      await choice(page, 'abcdDeepestC', depth).click();
      await page.getByTestId('settings-tab-gar').click();
      expect(await textOverlaps(page.getByTestId('frules-draw-gar')), `Tiefe ${depth}`).toEqual([]);
    }
  });

  test('Der Regelbuch-Wert trägt in jeder Auswahl die Marke „Kural kitabı“', { tag: '@FRM-66' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'abcd');
    await expect(choice(page, 'abcdDeepestC', 0.728).getByTestId('frules-book')).toHaveText(msg('sdlg.frules.book'));
    await expect(choice(page, 'abcdPerfect', 'off').getByTestId('frules-book')).toHaveText(msg('sdlg.frules.book'));
    // je eine Marke pro Auswahlgruppe des Tabs (C-Tiefe und Perfect AB=CD)
    await expect(page.getByTestId('frules-book')).toHaveCount(2);
    await choice(page, 'abcdDeepestC', 1).click();
    // Die Marke bleibt am Regelbuch-Wert, nicht am gewählten
    await expect(choice(page, 'abcdDeepestC', 0.728).getByTestId('frules-book')).toBeVisible();
    await expect(choice(page, 'abcdDeepestC', 1).getByTestId('frules-book')).toHaveCount(0);
    await page.getByTestId('settings-tab-but').click();
    await expect(choice(page, 'harmonicEntry', 'rsiOrReversal').getByTestId('frules-book')).toBeVisible();
    await page.getByTestId('settings-tab-gar').click();
    await expect(choice(page, 'gartleyC', 'x886').getByTestId('frules-book')).toBeVisible();
  });

  test('„Vazgeç“ geht auf den angewendeten Stand zurück, nicht auf die Voreinstellung', { tag: '@FRM-66' }, async ({ page, worker, dashboard }) => {
    worker.userPrefs.admin = { [PREF]: { rules: { ...D, abcdDeepestC: 0.886 } } };
    await dashboard.open(DEMO_ID);
    await openRules(page, 'abcd');
    await expect(choice(page, 'abcdDeepestC', 0.886)).toHaveAttribute('aria-checked', 'true');
    await choice(page, 'abcdDeepestC', 1).click();
    await expect(choice(page, 'abcdDeepestC', 1)).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('frules-cancel').click();
    await expect(choice(page, 'abcdDeepestC', 0.886)).toHaveAttribute('aria-checked', 'true');
    await expect(diff(page)).toContainText(msg('sdlg.frules.diff_other', { count: 1 }));
    expect(worker.callsTo('PUT', /\/api\/me\/prefs\/formation_rules/)).toHaveLength(0);
  });

  test('Anwenden und Vazgeç sind ohne Änderung gesperrt; ungespeicherte Änderung wird gesagt', { tag: '@FRM-66' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'abcd');
    await expect(page.getByTestId('frules-apply')).toBeDisabled();
    await expect(page.getByTestId('frules-cancel')).toBeDisabled();
    await expect(page.getByTestId('frules-pending')).toHaveCount(0);
    await choice(page, 'abcdDeepestC', 0.786).click();
    await expect(page.getByTestId('frules-apply')).toBeEnabled();
    await expect(page.getByTestId('frules-pending')).toBeVisible();
  });

  test('Libra: der H4-Schalter ist ohne Libra auf M15 gesperrt', { tag: '@FRM-66' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'lib');
    await expect(sw(page, 'libM15NeedsH4')).toBeEnabled();
    await sw(page, 'libM15').click();
    await expect(sw(page, 'libM15NeedsH4')).toBeDisabled();
  });

  test('Schreibfehler: der angewendete Stand bleibt, der Entwurf bleibt sichtbar und der Fehler wird gesagt', { tag: '@FRM-66' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'abcd');
    worker.userPrefsFail = true;
    await choice(page, 'abcdDeepestC', 1).click();
    await page.getByTestId('frules-apply').click();
    await expect(page.getByTestId('pref-status-formation_rules')).toHaveAttribute('data-status', 'failed');
    await expect(choice(page, 'abcdDeepestC', 1)).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('frules-apply')).toBeEnabled();
    expect(stored(worker)).toBeUndefined();
  });

  test('Ein gespeicherter Wert im Worker ist beim Öffnen gewählt', { tag: '@FRM-66' }, async ({ page, worker, dashboard }) => {
    worker.userPrefs.admin = { [PREF]: { rules: { ...D, harmonicEntry: 'touch', oboM15: true } } };
    await dashboard.open(DEMO_ID);
    await openRules(page, 'but');
    await expect(choice(page, 'harmonicEntry', 'touch')).toHaveAttribute('aria-checked', 'true');
    await expect(diff(page)).toContainText(msg('sdlg.frules.diff_other', { count: 2 }));
  });

  test('Die Fußzeile sagt im Bereich „Uygula“ statt „anında kaydedilir“; in einem anderen persönlichen Bereich bleibt der alte Text', { tag: '@FRM-66' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'abcd');
    await expect(page.getByTestId('settings-foot')).toHaveAttribute('data-state', 'ok');
    await expect(page.getByTestId('settings-foot-text')).toHaveText(msg('sdlg.foot.ok.formationRules'));
    expect(msg('sdlg.foot.ok.formationRules')).toContain(msg('sdlg.frules.apply'));
    await page.getByTestId('settings-nav-appearance').click();
    await expect(page.getByTestId('settings-foot-text')).toHaveText(msg('sdlg.foot.ok'));
  });

  test('Die Zusammenfassung im Menü nennt den Unterschied zum Regelbuch', { tag: '@FRM-66' }, async ({ page, worker, dashboard }) => {
    worker.userPrefs.admin = { [PREF]: { rules: { ...D, libM15: false } } };
    await dashboard.open(DEMO_ID);
    await page.getByTestId('settings-open').click();
    await expect(page.getByTestId('settings-nav-formationRules')).toBeVisible();
    await expect(page.getByTestId('settings-sum-formationRules')).toHaveText(msg('sdlg.frules.diff_other', { count: 1 }));
  });
});

/** Sichtbare Bedienelemente ohne Hinweis (wie in tooltips.spec.ts, UI-07) */
const CONTROLS = 'button, a[href], input, select, textarea, [role="switch"], [role="button"], [role="tab"], [role="radio"], [role="combobox"]';
const unhinted = (page: Page) => page.getByTestId('settings-pane').evaluate((root, selector) => {
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const covered = (el: Element) => Boolean(
    el.closest('[data-tooltip-trigger], [data-tooltip-exempt]') ||
    el.closest('label')?.querySelector('[data-tooltip-trigger]') ||
    el.closest('[data-tooltip-scope]')?.querySelector('[data-tooltip-trigger]'),
  );
  return [...root.querySelectorAll(selector)].filter((el) => visible(el) && !covered(el)).map((el) => el.outerHTML.slice(0, 160));
}, CONTROLS);

test.describe('FRM-66 UI-07 Hinweise im Bereich Formasyon kuralları', () => {
  test('Auf jeder Registerkarte erklärt sich jedes Bedienelement', { tag: ['@FRM-66', '@UI-07'] }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page, 'abcd');
    for (const tab of ['abcd', 'gar', 'but', 'lib', 'obo'] as const) {
      await page.getByTestId(`settings-tab-${tab}`).click();
      expect(await unhinted(page), `Registerkarte ${tab}`).toEqual([]);
    }
  });
});

// ---- Suche: die Aufträge an den Such-Worker tragen die angewendeten Regeln -----------------------------------------
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const bars = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8')))).bars;
const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
const TREND = trendOf(bars);

test.describe('FRM-66 Suche mit den angewendeten Regeln', () => {
  test.beforeEach(({ page }) => noPriceClock(page));

  test('„Uygula ve yeniden tara“: die neue Suche trägt die Regeln; vor dem Anwenden ändert der Entwurf keine Suche', { tag: '@FRM-66' }, async ({ page, worker }) => {
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
    worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, 1, 1, 1, 1]] };
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await recordScanRequests(page);
    await page.clock.setFixedTime(new Date(NOW * 1000));
    await seedFixtureTrend(page, TREND, true);
    await page.goto(URL);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, { timeout: 20_000 });
    await openRules(page, 'abcd');
    await choice(page, 'abcdDeepestC', 1).click();
    const before = (await seenRequests(page)).length;
    await page.waitForTimeout(800);
    // Entwurf allein: keine neue Suche
    expect((await seenRequests(page)).length).toBe(before);
    await page.getByTestId('frules-apply').click();
    await expect.poll(async () => (await seenRequests(page)).slice(before).filter((r) => r.rules?.abcdDeepestC === 1).length).toBeGreaterThan(0);
    expect(stored(worker)).toEqual({ ...D, abcdDeepestC: 1 });
  });
});
