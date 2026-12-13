/**
 * Uzayan AB=CD (1208-A8, P6): Einstellung im Fenster mit Zeichnung, Marke am Kandidaten, Zeile ABCD-30 mit Zahnrad und „senin ayarın“, die
 * überschrittenen Stufen im Chart. Reihen: e2e/fixtures/abcd-extended-rows.ts (von Hand gerechnet).
 * FRM-69 Uzayan AB=CD
 */
import type { Locator, Page } from '@playwright/test';
import { DEFAULT_FORMATION_RULES, type FormationRules } from '../../src/lib/formation/rules';
import * as X from '../fixtures/abcd-extended-rows';
import { groupZones, makeZone } from '../fixtures/data';
import { barsOf, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, seedFixtureTrend } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { textOnZones, textOutside, textOverlaps } from '../fixtures/svg-text-overlap';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const PREF = 'formation_rules';
const D = DEFAULT_FORMATION_RULES;
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;

async function open(page: Page, worker: MockWorker, rows: Row[], rules?: Partial<FormationRules>) {
  const series = barsOf(rows, 14400, Date.UTC(2025, 10, 3) / 1000).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = series[series.length - 1];
  const now = last[0] + 14400;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: series, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  if (rules) worker.userPrefs.admin = { [PREF]: { rules: { ...D, ...rules } } };
  await seedFixtureTrend(page, FIXTURE_TREND, true);
  await page.goto(`${URL}&tf=H4&form=ABCD`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, { timeout: 20_000 });
}

const row = (page: Page, id: string) => page.locator(`[data-testid="check-row"][data-rule-id="${id}"]`);
const badge = (page: Page) => page.getByTestId('extended-badge');
const overlay = (page: Page) => page.getByTestId('formation-overlay');
const toggle = (page: Page) => page.getByRole('switch', { name: msg('sdlg.frules.extended.switch') });
const extends_ = (page: Page) => page.getByTestId('frules-abcdExtendEliminated-true');
const stays = (page: Page) => page.getByTestId('frules-abcdExtendEliminated-false');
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

test.describe('FRM-69 Uzayan AB=CD: Einstellung', { tag: '@FRM-69' }, () => {
  test('Aus mit „Kural kitabı: kapalı“; die Zeichnung folgt ohne Überlappung; gespeichert erst mit Uygula', async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page);
    const drawing = page.getByTestId('frules-draw-extended');
    await expect(toggle(page)).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('frules')).toContainText(msg('sdlg.frules.extended.book'));
    await expect(drawing).toHaveAttribute('data-on', 'false');
    await expect(drawing).toContainText('1,382');
    await expect(drawing).toContainText('1,618');
    await expect(drawing).toContainText(msg('sdlg.frules.extended.draw.drop'));
    expect(await textOverlaps(drawing), 'aus').toEqual([]);
    await toggle(page).click();
    await expect(drawing).toHaveAttribute('data-on', 'true');
    await expect(drawing).not.toContainText(msg('sdlg.frules.extended.draw.drop'));
    expect(await textOverlaps(drawing), 'an').toEqual([]);
    expect(stored(worker)).toBeUndefined();
    await page.getByTestId('frules-apply').click();
    await expect.poll(() => stored(worker)).toEqual({ ...D, abcdExtended: true });
  });

  test('Der Schalter erklärt sich (UI-07)', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page);
    // der Hinweis eines Schalters mit Beschriftung sitzt am (i) daneben
    await tooltipOf(page, page.locator('[data-setting="abcdExtended"]').getByTestId('field-hint'), msg('sdlg.frules.extended.switch.hint'));
  });
});

test.describe('FRM-69 Uzayan AB=CD: ausgeschiedene Kandidaten (1212-A22.2)', { tag: '@FRM-69' }, () => {
  test('Ohne Uzayan AB=CD gesperrt und erklärt; A ist Voreinstellung; B ändert Zeichnung und Zähler und wird mit Uygula gespeichert', async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openRules(page);
    const drawing = page.getByTestId('frules-draw-extended');
    await expect(extends_(page)).toBeDisabled();
    await expect(stays(page)).toBeDisabled();
    await expect(extends_(page)).toHaveAttribute('aria-checked', 'true');
    await expect(extends_(page)).toContainText(msg('sdlg.frules.extended.elim.default'));
    // gesperrt: der Zeiger fällt auf den Hinweis-Rahmen um den Knopf
    await tooltipOf(page, stays(page).locator('xpath=..'), msg('sdlg.frules.extended.elim.disabled.hint'));

    await toggle(page).click();
    await expect(extends_(page)).toBeEnabled();
    await expect(drawing).toHaveAttribute('data-eliminated', 'extends');
    await expect(drawing).toContainText(msg('sdlg.frules.extended.draw.ended'));
    await expect(drawing).toContainText(msg('sdlg.frules.extended.draw.again'));
    await expect(drawing).not.toContainText(msg('sdlg.frules.extended.draw.stays'));
    expect(await textOverlaps(drawing), 'A: Schrift auf Schrift').toEqual([]);
    expect(await textOnZones(drawing), 'A: Schrift auf Zone').toEqual([]);
    await tooltipOf(page, extends_(page), msg('sdlg.frules.extended.elim.extends.hint'));

    await stays(page).click();
    await expect(stays(page)).toHaveAttribute('aria-checked', 'true');
    await expect(drawing).toHaveAttribute('data-eliminated', 'stays');
    await expect(drawing).toContainText(msg('sdlg.frules.extended.draw.stays'));
    await expect(drawing).toContainText(msg('sdlg.frules.extended.draw.clean'));
    await expect(drawing).not.toContainText(msg('sdlg.frules.extended.draw.again'));
    expect(await textOverlaps(drawing), 'B: Schrift auf Schrift').toEqual([]);
    expect(await textOnZones(drawing), 'B: Schrift auf Zone').toEqual([]);
    await tooltipOf(page, stays(page), msg('sdlg.frules.extended.elim.stays.hint'));
    await expect(page.getByTestId('frules-diff')).toHaveText(msg('sdlg.frules.diff', { count: 2 }));

    expect(stored(worker)).toBeUndefined();
    await page.getByTestId('frules-apply').click();
    await expect.poll(() => stored(worker)).toEqual({ ...D, abcdExtended: true, abcdExtendEliminated: false });

    // Ausschalten: die Wahl bleibt sichtbar, hat aber keine Wirkung und zählt nicht
    await toggle(page).click();
    await expect(stays(page)).toBeDisabled();
    await expect(page.getByTestId('frules-diff')).toHaveText(msg('sdlg.frules.nodiff'));
    // gespeichert und neu geladen: die Wahl B bleibt, auch wenn Uzayan AB=CD aus ist
    await page.getByTestId('frules-apply').click();
    await expect.poll(() => stored(worker)).toEqual({ ...D, abcdExtendEliminated: false });
    await page.reload();
    await openRules(page);
    await expect(toggle(page)).toHaveAttribute('aria-checked', 'false');
    await expect(stays(page)).toHaveAttribute('aria-checked', 'true');
  });
});

// Die Grenz-Beschriftung oben rechts steht in jedem Zustand und ist in jeder Sprache anders lang (A8-P8)
for (const lang of ['tr', 'en', 'de'] as const) {
  test.describe(`FRM-69 Uzayan AB=CD: Zeichnung (${lang})`, { tag: '@FRM-69' }, () => {
    test.use({ appLocale: lang });

    test(`Grenz-Beschriftung: kein Text auf Text oder Zone, keiner ragt hinaus (${lang})`, async ({ page, dashboard }) => {
      await dashboard.open(DEMO_ID);
      await openRules(page);
      const drawing = page.getByTestId('frules-draw-extended');
      const check = async (state: string) => {
        await expect(drawing).toContainText(msg('sdlg.frules.extended.draw.limit', undefined, lang));
        expect(await textOverlaps(drawing), `${state}: Schrift auf Schrift`).toEqual([]);
        expect(await textOnZones(drawing), `${state}: Schrift auf Zone`).toEqual([]);
        expect(await textOutside(drawing), `${state}: Schrift außerhalb`).toEqual([]);
      };
      await expect(drawing).toHaveAttribute('data-on', 'false');
      await check('aus');
      await page.getByRole('switch', { name: msg('sdlg.frules.extended.switch', undefined, lang) }).click();
      await expect(drawing).toHaveAttribute('data-eliminated', 'extends');
      await check('an, A');
      await stays(page).click();
      await expect(drawing).toHaveAttribute('data-eliminated', 'stays');
      await check('an, B');
    });
  });
}

test.describe('FRM-69 Uzayan AB=CD: Karte und Chart', { tag: '@FRM-69' }, () => {
  test('Aus: keine Marke und keine Zeile', async ({ page, worker }) => {
    await open(page, worker, X.after(X.TOUCH_1382));
    await expect(page.getByTestId('formation-checklist')).toBeVisible();
    await expect(badge(page)).toHaveCount(0);
    await expect(row(page, 'ABCD-30')).toHaveCount(0);
    await expect(overlay(page)).not.toContainText(msg('formation.draw.passedLevelOne'));
  });

  test('An: Marke „Uzayan AB=CD · 1,382“, Zeile ABCD-30 mit Zahnrad und „senin ayarın“, altes und neues Level im Chart', async ({ page, worker }) => {
    await open(page, worker, X.after(X.TOUCH_1382), { abcdExtended: true });
    await expect(badge(page)).toHaveText(msg('formation.mark.extended', { k: '1,382' }));
    await expect(row(page, 'ABCD-30')).toHaveAttribute('data-state', 'met');
    await expect(row(page, 'ABCD-30')).toContainText('1,382');
    await expect(row(page, 'ABCD-30').getByTestId('rule-yours')).toHaveText(msg('formation.frules.yours'));
    const info = row(page, 'ABCD-30').getByTestId('rule-info');
    await expect(info).toHaveText(msg('formation.mark.info'));
    await tooltipOf(page, info, msg('formation.mark.info.hint'));
    await expect(overlay(page)).toContainText(msg('formation.draw.ext1382'));
    await expect(overlay(page)).toContainText(msg('formation.draw.passedLevelOne'));
    // die Schrift der überschrittenen Stufe steht frei, nicht unter den Beschriftungen am rechten Rand
    const hits = await textOverlaps(overlay(page));
    expect(hits.filter((x) => x.includes(msg('formation.draw.passedLevelOne')))).toEqual([]);
    await tooltipOf(page, badge(page), msg('formation.mark.extended.hint', { k: '1,382' }));
    await row(page, 'ABCD-30').getByTestId('rule-gear').click();
    await expect(page.locator('[data-setting="abcdExtended"]')).toHaveAttribute('data-flash', 'true');
    await expect(page.getByTestId('settings-tab-abcd')).toHaveAttribute('aria-selected', 'true');
  });

  test('An, zweite Stufe: Marke 1,618 und beide überschrittenen Level', async ({ page, worker }) => {
    await open(page, worker, X.after(X.TOUCH_1618), { abcdExtended: true });
    await expect(badge(page)).toHaveText(msg('formation.mark.extended', { k: '1,618' }));
    await expect(overlay(page)).toContainText(msg('formation.draw.ext1618'));
    await expect(overlay(page)).toContainText(msg('formation.draw.passedLevelOne'));
    await expect(overlay(page)).toContainText(msg('formation.draw.passed1382'));
    await expect(row(page, 'ABCD-30')).toContainText('„Seviye 1“ satırları 1,618 seviyesini ölçer');
    // der Handelsblock nennt die erreichte Stufe, nicht „Level 1“
    const trade = page.getByTestId('trade-block');
    await expect(trade).toContainText(msg('formation.trade.status.open.sub.ext', { k: '1,618' }));
    await expect(trade).not.toContainText(msg('formation.trade.status.open.sub'));
    await expect(trade).toContainText('1,618 seviyesine');
    await expect(trade).not.toContainText('seviye 1’e');
  });
});
