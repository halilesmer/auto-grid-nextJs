/**
 * Kurzweg von der Formationskarte zu den Formationsregeln (1208-A8, P4): Knopf „Kuralları ayarla“, Zahnrad an der Bedingungszeile
 * und die Marke „Kural kitabından N fark“ je Formation.
 * FRM-67 Formationsregeln: Kurzweg in der Karte
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_FORMATION_RULES, type FormationRules } from '../../src/lib/formation/rules';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { noPriceClock } from '../fixtures/no-price-clock';

const PREF = 'formation_rules';
const D = DEFAULT_FORMATION_RULES;
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;

type Form = 'ABCD' | 'GAR' | 'BUT' | 'CRB' | 'LIB' | 'OBO' | 'TDF' | 'BAT' | 'CYP' | '2618' | 'CDT';
/** Fixture je Formation, die auf H4 am Suchzeitpunkt einen Kandidaten hat; `now` fehlt = Schluss der letzten Kerze */
const FIXTURES: Record<Form, { file: string; now?: number }> = {
  ABCD: { file: 'abcd-buy-h4-02' },
  GAR: { file: 'gar-buy-h4-01', now: Date.UTC(2025, 10, 17, 12) / 1000 },
  BUT: { file: 'but-buy-h4-02', now: Date.UTC(2025, 9, 23, 16) / 1000 },
  CRB: { file: 'crb-deep-h4-02', now: Date.UTC(2025, 10, 26, 8) / 1000 },
  LIB: { file: 'lib-gone-h4-01', now: 1763064000 },
  OBO: { file: 'obo-sell-h4-01', now: 1763755200 },
  TDF: { file: 'tdf-tri-h4-01', now: 1769644800 },
  BAT: { file: 'gar-buy-h4-01', now: Date.UTC(2025, 10, 17, 12) / 1000 },
  CYP: { file: 'cyp-buy-h4-01' },
  '2618': { file: 'f2618-buy-h4-01', now: 1761811200 },
  CDT: { file: 'cdt-top-h4-01' },
};

async function openForm(page: Page, worker: MockWorker, form: Form, rules?: Partial<FormationRules>) {
  const { file, now: at } = FIXTURES[form];
  const path = `e2e/fixtures/formation/${file}.json`;
  const bars = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8')))).bars;
  const now = at ?? bars[bars.length - 1].time + 14400;
  const rows = bars.filter((b) => b.time + 14400 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  if (rules) worker.userPrefs.admin = { [PREF]: { rules: { ...D, ...rules } } };
  await seedFixtureTrend(page, trendOf(bars), true);
  await page.goto(`${URL}&tf=H4&form=${form}`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, { timeout: 20_000 });
  await expect(page.getByTestId('formation-checklist')).toBeVisible();
}

const openButton = (page: Page) => page.getByTestId('frules-shortcut');
const chip = (page: Page) => page.getByTestId('frules-chip');
const row = (page: Page, id: string) => page.locator(`[data-testid="check-row"][data-rule-id="${id}"], [data-testid="veto-row"][data-rule-id="${id}"]`);
const gear = (page: Page, id: string) => row(page, id).getByTestId('rule-gear');
const setting = (page: Page, key: keyof FormationRules) => page.locator(`[data-setting="${key}"]`);
const tabOf = async (page: Page, tab: string) => {
  await expect(page.getByTestId(`settings-tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('frules')).toHaveAttribute('data-tab', tab);
};
const closeSettings = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-dialog')).toHaveCount(0);
};

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-67 Knopf „Kuralları ayarla“', { tag: '@FRM-67' }, () => {
  for (const [form, tab] of [['ABCD', 'abcd'], ['GAR', 'gar'], ['BUT', 'but'], ['CRB', 'but'], ['LIB', 'lib'], ['OBO', 'obo'], ['TDF', 'obo']] as const) {
    test(`${form} öffnet den Tab ${tab}, ohne eine Einstellung zu markieren`, async ({ page, worker }) => {
      await openForm(page, worker, form);
      await openButton(page).click();
      await tabOf(page, tab);
      await expect(page.locator('[data-flash]')).toHaveCount(0);
    });
  }

  for (const form of ['BAT', 'CYP', '2618', 'CDT'] as const) {
    test(`${form} hat keinen Knopf, keine Marke und kein Zahnrad`, async ({ page, worker }) => {
      await openForm(page, worker, form, { libM15: false, abcdDeepestC: 0.886, harmonicEntry: 'touch' });
      await expect(openButton(page)).toHaveCount(0);
      await expect(chip(page)).toHaveCount(0);
      await expect(page.getByTestId('rule-gear')).toHaveCount(0);
    });
  }
});

test.describe('FRM-67 Zahnrad an der Bedingung', { tag: '@FRM-67' }, () => {
  const CASES: [Form, string, string, keyof FormationRules][] = [
    ['ABCD', 'ABCD-06', 'abcd', 'abcdDeepestC'],
    ['GAR', 'GAR-08', 'gar', 'gartleyC'],
    ['BUT', 'BUT-13', 'but', 'harmonicEntry'],
    ['CRB', 'CRB-13', 'but', 'harmonicEntry'],
    ['LIB', 'LIB-16', 'lib', 'libM15'],
    ['LIB', 'LIB-07', 'lib', 'libM15NeedsH4'],
    ['OBO', 'OBO-14', 'obo', 'oboM15'],
    ['TDF', 'TDF-08', 'obo', 'tdfM15'],
  ];
  for (const [form, id, tab, key] of CASES) {
    test(`${id} markiert ${key}: sichtbar, fokussiert, Rahmen für einige Sekunden`, async ({ page, worker }) => {
      await openForm(page, worker, form);
      await gear(page, id).click();
      await tabOf(page, tab);
      await expect(setting(page, key)).toHaveAttribute('data-flash', 'true');
      await expect(setting(page, key)).toBeInViewport();
      await expect.poll(() => setting(page, key).evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
      await expect(page.locator('[data-flash]')).toHaveCount(1);
      await expect(setting(page, key)).not.toHaveAttribute('data-flash', 'true', { timeout: 6_000 });
    });
  }

  test('Zahnrad nur an Bedingungen mit Einstellung', async ({ page, worker }) => {
    await openForm(page, worker, 'GAR');
    await expect(page.getByTestId('rule-gear')).toHaveCount(1);
    await expect(row(page, 'GAR-03').getByTestId('rule-gear')).toHaveCount(0);
  });

  test('Ein altes Ziel bleibt nicht liegen: Öffnen über das Zahnrad der Kopfzeile markiert nichts', async ({ page, worker }) => {
    await openForm(page, worker, 'GAR');
    await gear(page, 'GAR-08').click();
    await expect(setting(page, 'gartleyC')).toHaveAttribute('data-flash', 'true');
    await closeSettings(page);
    await page.getByTestId('settings-open').click();
    await expect(page.getByTestId('settings-dialog')).toBeVisible();
    await page.getByTestId('settings-nav-formationRules').click();
    await expect(page.getByTestId('frules')).toBeVisible();
    await expect(page.locator('[data-flash]')).toHaveCount(0);
  });

  test('Ein zweites Zahnrad öffnet seinen eigenen Tab, auch wenn das Fenster zuvor auf einem anderen stand', async ({ page, worker }) => {
    await openForm(page, worker, 'LIB');
    await gear(page, 'LIB-16').click();
    await tabOf(page, 'lib');
    await page.getByTestId('settings-tab-abcd').click();
    await closeSettings(page);
    await gear(page, 'LIB-07').click();
    await tabOf(page, 'lib');
    await expect(setting(page, 'libM15NeedsH4')).toHaveAttribute('data-flash', 'true');
  });

  test('Gesperrter Unterschalter (Libra auf M15 aus): der Rahmen steht trotzdem und der Fokus bleibt bei ihm', async ({ page, worker }) => {
    await openForm(page, worker, 'LIB', { libM15: false });
    await gear(page, 'LIB-07').click();
    await expect(setting(page, 'libM15NeedsH4')).toHaveAttribute('data-flash', 'true');
    await expect.poll(() => setting(page, 'libM15NeedsH4').evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
  });
  test('Gesperrter Bereich (Einstellungen nicht ladbar): der Fokus liegt trotzdem auf der Einstellung', async ({ page, worker }) => {
    worker.userPrefsGetFailures = 99;
    await openForm(page, worker, 'GAR');
    await gear(page, 'GAR-08').click();
    await expect(page.getByTestId('frules')).toHaveAttribute('disabled', '');
    await expect(setting(page, 'gartleyC')).toHaveAttribute('data-flash', 'true');
    await expect.poll(() => setting(page, 'gartleyC').evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
  });

  test('Niedriger Bildschirm: die feste Fußleiste verdeckt die markierte Einstellung nicht', async ({ page, worker }) => {
    for (const height of [720, 640, 560]) {
      await page.setViewportSize({ width: 1280, height });
      await openForm(page, worker, 'TDF');
      await gear(page, 'TDF-08').click();
      await expect(setting(page, 'tdfM15')).toHaveAttribute('data-flash', 'true');
      // Unterkante der Einstellung über der Oberkante der haftenden Fußleiste
      const covered = () => setting(page, 'tdfM15').evaluate((el) => el.getBoundingClientRect().bottom - document.querySelector('[data-testid="frules-apply"]')!.closest('.sticky')!.getBoundingClientRect().top);
      await expect.poll(covered, { message: `Höhe ${height}`, timeout: 3_000 }).toBeLessThanOrEqual(1);
    }
  });

});

test.describe('FRM-67 Marke „Kural kitabından N fark“', { tag: '@FRM-67' }, () => {
  test('Mit der Voreinstellung keine Marke', async ({ page, worker }) => {
    await openForm(page, worker, 'LIB');
    await expect(chip(page)).toHaveCount(0);
  });

  test('Libra auf M15 aus: die Libra zählt 1, die AB=CD zeigt keine Marke', async ({ page, worker }) => {
    await openForm(page, worker, 'LIB', { libM15: false });
    await expect(chip(page)).toHaveText(msg('sdlg.frules.diff_one', { count: 1 }));
    await openForm(page, worker, 'ABCD', { libM15: false });
    await expect(chip(page)).toHaveCount(0);
  });

  test('Die Marke zählt den angewendeten Stand, nicht den Entwurf, und öffnet den Tab', async ({ page, worker }) => {
    await openForm(page, worker, 'GAR', { gartleyC: 'abcd' });
    await expect(chip(page)).toHaveText(msg('sdlg.frules.diff_one', { count: 1 }));
    await chip(page).click();
    await tabOf(page, 'gar');
    await page.getByTestId('frules-gartleyC-x886').click();
    await closeSettings(page);
    await expect(chip(page)).toHaveText(msg('sdlg.frules.diff_one', { count: 1 }));
  });
});

test.describe('FRM-67 Bedingungstexte und Hinweise', { tag: '@FRM-67' }, () => {
  test('ABCD-06 nennt die eingestellte tiefste C', async ({ page, worker }) => {
    await openForm(page, worker, 'ABCD', { abcdDeepestC: 0.886 });
    await expect(row(page, 'ABCD-06')).toContainText('(C en fazla %88,6)');
  });

  test('GAR-08 nennt die Obergrenze der AB=CD', async ({ page, worker }) => {
    await openForm(page, worker, 'GAR', { gartleyC: 'abcd' });
    await expect(row(page, 'GAR-08')).toContainText('en fazla Fib 0,728');
  });

  test('Knopf, Marke und Zahnrad erklären sich (UI-07)', { tag: '@UI-07' }, async ({ page, worker }) => {
    await openForm(page, worker, 'GAR', { gartleyC: 'abcd' });
    for (const [target, hint] of [[openButton(page), 'formation.frules.open.hint'], [chip(page), 'formation.frules.chip.hint'], [gear(page, 'GAR-08'), 'formation.frules.gear.hint']] as const) {
      await page.mouse.move(0, 0);
      await target.hover();
      await expect(page.getByRole('tooltip').filter({ hasText: msg(hint) })).toBeVisible();
    }
    await expect(openButton(page)).toContainText(msg('formation.frules.open'));
  });
});
