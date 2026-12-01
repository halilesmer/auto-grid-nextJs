/** Die Karte des Charts (1107-A21.22): ab lg das Seitenpanel hinter der rechten Leiste, darunter die schwebende Karte. Karte und Favoriten sind ab lg getrennte Panels (beide können offen sein, 1201-A1); `chart-panel` trägt `data-panel`. */
import type { Locator, Page } from '@playwright/test';

import { msg } from './i18n';

export type CardTabId = 'conditions' | 'favorites' | 'overview' | 'trades';

/** Der Rahmen der Karte: `chart-panel` (ab lg) oder `chart-floating-card` (darunter) */
export const cardRoot = (page: Page): Locator => page.locator('[data-testid="chart-panel"][data-panel="card"], [data-testid="chart-floating-card"]');
/** Das Favoriten-Panel ab lg (steht rechts neben der Karte, 1201-A1) */
export const favoritesRoot = (page: Page): Locator => page.locator('[data-testid="chart-panel"][data-panel="favorites"]');

/**
 * Öffnet die Karte, falls nötig, und wählt den Reiter. Ab lg: Knopf „Karte“ der Leiste (Favoriten: Knopf „Favoriten“, ein eigenes Panel statt eines Reiters);
 * darunter: Taste „Karte“ bzw. Aufklappen der schwebenden Karte.
 */
export async function openCardTab(page: Page, id: CardTabId): Promise<Locator> {
  const rail = page.getByTestId('chart-rail');
  if (await rail.isVisible()) {
    if (id === 'favorites') {
      if ((await page.getByTestId('chart-rail-favorites').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('chart-rail-favorites').click();
      return favoritesRoot(page);
    }
    if ((await page.getByTestId('chart-rail-card').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('chart-rail-card').click();
    await page.getByTestId(`chart-card-tab-${id}`).click();
    return cardRoot(page);
  }
  const card = page.getByTestId('chart-floating-card');
  if (!(await page.getByTestId(`chart-card-tab-${id}`).count())) {
    if (await page.getByTestId('chart-card-open').isVisible()) await page.getByTestId('chart-card-open').click();
    else await card.getByRole('button', { name: msg('chart.card.expand'), exact: true }).click();
  }
  await page.getByTestId(`chart-card-tab-${id}`).click();
  return card;
}
