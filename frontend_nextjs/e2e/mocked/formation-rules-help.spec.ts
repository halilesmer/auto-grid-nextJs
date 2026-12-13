/**
 * Fenster „Formasyon kuralları nedir?“ (1208-A7, E1): öffnet an der Kopfzeile der Karte, verschiebbar, verdeckt die Karte nicht; der Reiter
 * „Bu formasyonda“ folgt dem gewählten Kandidaten; Texte des D-Beins nach der Einstellung; Hinweise (UI-07).
 * FRM-70 Formationsregeln: Erklärfenster
 */
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_FORMATION_RULES, type FormationRules } from '../../src/lib/formation/rules';
import { groupZones, makeZone } from '../fixtures/data';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const PREF = 'formation_rules';
const D = DEFAULT_FORMATION_RULES;
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
const FIXTURES = {
  ABCD: { file: 'abcd-buy-h4-02', now: undefined },
  GAR: { file: 'gar-buy-h4-01', now: Date.UTC(2025, 10, 17, 12) / 1000 },
  '2618': { file: 'f2618-buy-h4-01', now: 1761811200 },
  BAT: { file: 'gar-buy-h4-01', now: Date.UTC(2025, 10, 17, 12) / 1000 },
  CYP: { file: 'cyp-buy-h4-01', now: undefined },
  CDT: { file: 'cdt-top-h4-01', now: undefined },
} as const;

async function openForm(page: Page, worker: MockWorker, form: keyof typeof FIXTURES, rules?: Partial<FormationRules>) {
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

const dialog = (page: Page) => page.getByRole('dialog', { name: msg('frhelp.title') });
const win = (page: Page) => page.getByTestId('frhelp-window');
const body = (page: Page) => page.getByTestId('frhelp-body');
const openWindow = async (page: Page) => {
  await page.getByTestId('frhelp-open').click();
  await expect(win(page)).toBeVisible();
};
const formTab = (page: Page) => win(page).getByRole('tab').nth(1);
const hover = async (page: Page, target: Locator, text: string) => {
  await page.mouse.move(0, 0);
  await target.hover();
  await expect(page.getByRole('tooltip').filter({ hasText: text })).toBeVisible();
};
/** Die Öffnungsbewegung (Skalierung) muss zu Ende sein, sonst wandert der Kasten */
const settledBox = async (page: Page) => {
  const element = page.locator('[role="dialog"]');
  await expect.poll(() => element.evaluate((el) => getComputedStyle(el).transform)).toBe('none');
  return (await element.boundingBox())!;
};

test.beforeEach(async ({ page }) => {
  await noPriceClock(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test.describe('FRM-70 Fenster der Formationsregeln', { tag: '@FRM-70' }, () => {
  test('öffnet über die Karte, verdeckt nichts und bleibt bedienbar; schließt mit Kreuz und Escape', async ({ page, worker }) => {
    await openForm(page, worker, 'ABCD');
    await openWindow(page);
    await expect(page.getByTestId('modal-backdrop')).toHaveCount(0);
    await expect(win(page).getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    // Karte bedienen, während das Fenster offen ist
    const toggle = page.getByTestId('group-toggle-bonus');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(win(page)).toBeVisible();
    // Escape in der Karte schließt nicht; im Fenster schon
    await page.keyboard.press('Escape');
    await expect(win(page)).toBeVisible();
    await dialog(page).focus();
    await page.keyboard.press('Escape');
    await expect(win(page)).toHaveCount(0);
    await openWindow(page);
    await dialog(page).getByRole('button', { name: msg('ui.close') }).click();
    await expect(win(page)).toHaveCount(0);
  });

  test('im Vollbild der Chartseite liegt das Fenster im Vollbild-Element; beim Schließen geht der Fokus zum Knopf zurück', async ({ page, worker }) => {
    await openForm(page, worker, 'ABCD');
    await page.getByTestId('chart-workspace').getByRole('button', { name: msg('analysis.chart.fullscreen') }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid'))).toBe('chart-page');
    await openWindow(page);
    expect(await win(page).evaluate((el) => Boolean(document.fullscreenElement?.contains(el)))).toBe(true);
    await dialog(page).focus();
    await page.keyboard.press('Escape');
    await expect(win(page)).toHaveCount(0);
    await expect(page.getByTestId('frhelp-open')).toBeFocused();
  });

  test('lässt sich verschieben und merkt sich die Stelle', async ({ page, worker }) => {
    await openForm(page, worker, 'ABCD');
    await openWindow(page);
    const start = await settledBox(page);
    const title = (await dialog(page).getByRole('heading', { name: msg('frhelp.title') }).boundingBox())!;
    const from = { x: title.x + title.width - 4, y: title.y + title.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 200, from.y + 40, { steps: 6 });
    await page.mouse.up();
    const moved = await settledBox(page);
    expect(Math.abs(moved.x - (start.x - 200))).toBeLessThanOrEqual(2);
    expect(Math.abs(moved.y - (start.y + 40))).toBeLessThanOrEqual(2);
    await dialog(page).getByRole('button', { name: msg('ui.close') }).click();
    await openWindow(page);
    const again = await settledBox(page);
    expect(Math.abs(again.x - moved.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(again.y - moved.y)).toBeLessThanOrEqual(2);
  });

  test('„Bu formasyonda“ folgt der gewählten Formation; keine Zeile besteht nur aus einer Regel-ID', async ({ page, worker }) => {
    await openForm(page, worker, 'GAR');
    await openWindow(page);
    await formTab(page).click();
    await expect(win(page)).toHaveAttribute('data-form', 'GAR');
    await expect(formTab(page)).toContainText('Gartley');
    await expect(body(page).locator('[data-help-rule="GAR-05"]')).toBeVisible();

    const bat = page.getByTestId('formation-form-BAT');
    if (await bat.isVisible()) await bat.click();
    else {
      await page.getByTestId('formation-forms-more').click();
      await page.getByTestId('formation-more-BAT').click();
    }
    await expect(win(page)).toHaveAttribute('data-form', 'BAT');
    await expect(formTab(page)).toContainText('Bat');
    await expect(body(page).locator('[data-help-rule="BAT-07"]')).toBeVisible();
    await expect(body(page).locator('[data-help-rule="GAR-05"]')).toHaveCount(0);
    await expect(body(page)).toContainText(msg('frhelp.settings.none'));

    const lines = (await dialog(page).innerText()).split('\n').map((l) => l.trim());
    expect(lines.filter((l) => /^([A-Z]{3}|2618)-\d\d$/.test(l))).toEqual([]);
    for (const item of await body(page).locator('[data-help-rule]').all()) {
      const id = (await item.getAttribute('data-help-rule'))!;
      expect((await item.innerText()).replace(id, '').trim().length, id).toBeGreaterThan(10);
    }
  });

  test('Abschnitte, „Ayarlarda aç“ nur mit Einstellung, Hinweise (UI-07)', { tag: '@UI-07' }, async ({ page, worker }) => {
    await openForm(page, worker, 'GAR');
    await hover(page, page.getByTestId('frhelp-open'), msg('frhelp.button.hint'));
    await openWindow(page);
    await hover(page, win(page).getByRole('tab').first(), msg('frhelp.tab.general.hint'));
    await hover(page, formTab(page), msg('frhelp.tab.form.hint'));
    await page.getByTestId('frhelp-toc-settings').click();
    await expect.poll(() => body(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await hover(page, page.getByTestId('frhelp-toc-settings'), msg('frhelp.sec.settings.hint'));
    // jedes Bedienelement im Fenster hat einen Hinweis
    const bare = await dialog(page).evaluate((root) => [...root.querySelectorAll('button, a[href], input, [role="tab"]')].filter((el) => !el.closest('[data-tooltip-trigger]')).map((el) => el.outerHTML.slice(0, 120)));
    expect(bare).toEqual([]);
    await page.getByTestId('frhelp-settings').click();
    await expect(page.getByTestId('frules')).toHaveAttribute('data-tab', 'gar');
    // das Einstellungsfenster liegt darüber; Escape schließt nur dieses
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings-dialog')).toHaveCount(0);
    await expect(win(page)).toBeVisible();
  });

  for (const form of ['BAT', 'CYP', '2618', 'CDT'] as const) {
    test(`${form} hat keine Einstellung: nur „Kurallar nedir?“, kein „Kuralları ayarla“ und kein „Ayarlarda aç“`, async ({ page, worker }) => {
      await openForm(page, worker, form);
      await expect(page.getByTestId('frhelp-open')).toContainText(msg('frhelp.button'));
      await expect(page.getByTestId('frules-shortcut')).toHaveCount(0);
      await expect(page.getByTestId('frules-chip')).toHaveCount(0);
      await openWindow(page);
      await expect(page.getByTestId('frhelp-settings')).toHaveCount(0);
      await expect(page.getByTestId('frhelp-settings-none')).toBeVisible();
    });
  }

  for (const [name, rules, close, limit] of [
    ['Uzayan AB=CD aus', undefined, 'frhelp.abcd.legs.close.off', 'frhelp.abcd.legs.limit.off'],
    ['an, ausgeschiedene verlängern', { abcdExtended: true }, 'frhelp.abcd.legs.close.extends', 'frhelp.abcd.legs.limit.on'],
    ['an, ausgeschiedene bleiben', { abcdExtended: true, abcdExtendEliminated: false }, 'frhelp.abcd.legs.close.stays', 'frhelp.abcd.legs.limit.on'],
  ] as const) {
    test(`D-Bein: ${name}`, async ({ page, worker }) => {
      await openForm(page, worker, 'ABCD', rules);
      await openWindow(page);
      await formTab(page).click();
      const legs = page.getByTestId('frhelp-legs');
      await expect(legs.getByRole('row').nth(2)).toContainText(msg(close));
      await expect(legs.getByRole('row').nth(5)).toContainText(msg(limit));
    });
  }
});
