/**
 * UI-44 Favoriten der Zeiteinheiten: in der Leiste stehen nur die Favoriten (Vorgabe M15 H1 H4 D1), der Pfeil öffnet alle neun mit Stern.
 * Eine gewählte Zeiteinheit ohne Stern kommt nicht in die Leiste; der Pfeil zeigt sie als gewählt.
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';
import { pickTimeframe } from '../fixtures/timeframe';

const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD`;
const bar = (page: Page) => page.getByTestId('timeframe-select').locator('[data-testid^="timeframe-"]:not([data-testid="timeframe-more"])');
const shown = (page: Page) => bar(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!.replace('timeframe-', '')));
const param = (page: Page, key: string) => new globalThis.URL(page.url()).searchParams.get(key);

async function open(page: Page, worker: MockWorker) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(URL);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
}

test.describe('UI-44 Favoriten der Zeiteinheiten', () => {
  test('Leiste zeigt die Favoriten, das Menü alle neun; eine Wahl ohne Stern steht nur am Pfeil', { tag: '@UI-44' }, async ({ page, worker }) => {
    await open(page, worker);
    expect(await shown(page)).toEqual(['M15', 'H1', 'H4', 'D1']);
    const more = page.getByTestId('timeframe-more');
    await expect(more).not.toHaveAttribute('data-value');
    await more.click();
    await expect(page.locator('[data-testid^="tf-menu-"]')).toHaveCount(9);
    await expect(page.getByTestId('tf-star-H4')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tf-star-M1')).toHaveAttribute('aria-pressed', 'false');
    // Keyboard: after a choice the focus is on the arrow, not on the page
    await page.getByTestId('tf-menu-M1').press('Enter');
    await expect(more).toBeFocused();
    await expect.poll(() => param(page, 'tf')).toBe('M1');
    await expect(more).toHaveAttribute('data-value', 'M1');
    expect(await shown(page)).toEqual(['M15', 'H1', 'H4', 'D1']);
    await page.getByTestId('timeframe-H4').click();
    await expect(more).not.toHaveAttribute('data-value');
  });

  test('Stern fügt hinzu und entfernt, die Reihenfolge bleibt tief → hoch, die Wahl überlebt das Neuladen', { tag: '@UI-44' }, async ({ page, worker }) => {
    await open(page, worker);
    await page.getByTestId('timeframe-more').click();
    await page.getByTestId('tf-star-M5').click();
    await page.getByTestId('tf-star-D1').click();
    expect(await shown(page)).toEqual(['M5', 'M15', 'H1', 'H4']);
    await page.reload();
    await expect(page.getByTestId('timeframe-M5')).toBeVisible();
    expect(await shown(page)).toEqual(['M5', 'M15', 'H1', 'H4']);
    await pickTimeframe(page, 'D1');
    await expect(page.getByTestId('timeframe-more')).toHaveAttribute('data-value', 'D1');
  });

  test('In der unteren Leiste öffnet das Menü nach oben und bleibt im Bild', { tag: '@UI-44' }, async ({ page, worker }) => {
    await open(page, worker);
    await page.getByTestId('dock-handle-timeframes').click();
    await page.getByTestId('dock-move-bottom').click();
    const more = page.getByTestId('timeframe-more');
    await more.click();
    const first = page.getByTestId('tf-menu-M1');
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('tf-menu-MN')).toBeInViewport({ ratio: 1 });
    expect((await page.getByTestId('tf-menu-MN').boundingBox())!.y).toBeLessThan((await more.boundingBox())!.y);
  });
});
