/**
 * BKT-33: die Seite /backtest hat die Reiter „Formation | Grid“ (Plan 1208-B1, Schritt 1).
 * Der Reiter steht in der Adresse (`tab=`); ohne oder mit unbekanntem Wert gilt Formation (seit Schritt 6).
 */
import type { Page } from '@playwright/test';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';

const URL = `/backtest?account=${DEMO_ID}&zone=${ZONE_ID}&range=last7`;

const GRID = `${URL}&tab=grid`;

const gridTab = (page: Page) => page.getByRole('tab', { name: msg('backtest.tab.grid'), exact: true });
const formationTab = (page: Page) => page.getByRole('tab', { name: msg('backtest.tab.formation'), exact: true });
const param = (page: Page, key: string) => new globalThis.URL(page.url()).searchParams.get(key);

async function expectGrid(page: Page) {
  await expect(gridTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('backtest-controls')).toBeVisible();
  await expect(page.getByTestId('bt-model-limits')).toBeVisible();
  await expect(page.getByTestId('bt-formation')).toBeHidden();
}

async function expectFormation(page: Page) {
  await expect(formationTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('bt-formation')).toBeVisible();
  await expect(page.getByTestId('bt-filters')).toBeVisible();
  await expect(page.getByTestId('backtest-controls')).toBeHidden();
}

test.describe('BKT Backtest-Reiter', () => {
  test('ohne und mit unbekanntem tab= zeigt die Seite Formation', { tag: '@BKT-33' }, async ({ page, worker }) => {
    void worker;
    await page.goto(URL);
    await expect(page.getByRole('heading', { name: msg('backtest.title'), exact: true })).toHaveCount(1);
    await expectFormation(page);
    expect(param(page, 'tab')).toBeNull();

    await page.goto(`${URL}&tab=xyz`);
    await expectFormation(page);

    await page.goto(GRID);
    await expectGrid(page);
  });

  test('Reiterwechsel schreibt tab=, behält die übrigen Parameter und übersteht das Neuladen', { tag: '@BKT-33' }, async ({ page, worker }) => {
    void worker;
    await page.goto(GRID);
    await expectGrid(page);

    await formationTab(page).click();
    await expect.poll(() => param(page, 'tab')).toBe('formation');
    await expectFormation(page);
    expect(param(page, 'account')).toBe(DEMO_ID);
    expect(param(page, 'zone')).toBe(ZONE_ID);
    expect(param(page, 'range')).toBe('last7');

    await page.reload();
    await expectFormation(page);

    await gridTab(page).click();
    await expect.poll(() => param(page, 'tab')).toBe('grid');
    await expectGrid(page);
    expect(param(page, 'account')).toBe(DEMO_ID);
    expect(param(page, 'zone')).toBe(ZONE_ID);
    expect(param(page, 'range')).toBe('last7');

    // Die Grid-Seite schreibt ihre Parameter, ohne den Reiter zu verlieren
    await expect(page.getByTestId('bt-setup')).toBeVisible(); // kommt das Setup nach dem Klick, ist das Panel wieder zu (backtest-exact-range)
    await page.getByTestId('range-trigger').click();
    await page.getByTestId('range-preset-last30').click();
    await expect.poll(() => param(page, 'range')).toBe('last30');
    expect(param(page, 'tab')).toBe('grid');
  });

  test('Grid behält seinen Zustand, wenn man kurz auf Formation wechselt; Pfeiltasten wählen den Reiter', { tag: '@BKT-33' }, async ({ page, worker }) => {
    void worker;
    await page.goto(GRID);
    const live = page.getByTestId('bt-live-toggle');
    await live.click();
    await expect(live).toHaveAttribute('aria-pressed', 'true');

    await gridTab(page).focus();
    await page.keyboard.press('ArrowLeft');
    await expectFormation(page);
    await expect(formationTab(page)).toBeFocused();
    // Das versteckte Grid behält seine Breite: ein Chart, der jetzt entsteht (Lauf endet im Hintergrund), richtet sich
    // sonst bei Breite 0 aus und bleibt nach der Rückkehr zusammengedrückt
    expect(await page.locator('#bt-panel-grid').evaluate((el) => el.clientWidth)).toBeGreaterThan(0);

    await page.keyboard.press('ArrowRight');
    await expectGrid(page);
    await expect(gridTab(page)).toBeFocused();
    await expect(live).toHaveAttribute('aria-pressed', 'true');
  });
});
