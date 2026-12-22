/** Die Karte des Charts (1107-A21.22): ab lg das Seitenpanel hinter der rechten Leiste, darunter die schwebende Karte. Karte und Favoriten sind ab lg getrennte Panels (beide können offen sein, 1201-A1); `chart-panel` trägt `data-panel`. */
import type { Locator, Page } from '@playwright/test';

import { expect } from './test';
import { msg } from './i18n';

export type CardTabId = 'conditions' | 'favorites' | 'overview' | 'trades' | 'entered';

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
  // `isVisible()` wartet nicht: direkt nach dem Laden ist noch nichts gezeichnet, der Helfer nähme sonst ab lg den Weg der schwebenden Karte (CI, PR 900)
  await expect(rail.or(page.getByTestId('chart-card-open')).or(page.getByTestId('chart-floating-card')).filter({ visible: true }).first()).toBeVisible();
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

/**
 * Öffnet die Karte auf „Genel bakış“ und wartet, bis ihr Inhalt da ist. Wartet NICHT auf die Formationssuche (1206-A8):
 * die Karte hängt nicht an ihr. Seit U4-4b (PR 460, 2026-11-08) schließt keine gezeichnete Formation die Karte mehr, der Zustand kommt aus
 * `useFormationSidebar` (ab 1024 px beim ersten Besuch offen, darunter zu). Die Suche läuft im Web Worker; „Genel bakış“ und „İşlemler“ hängen am
 * Setup, nicht an ihr. Mit der Suche gibt es keine Verbindung, die ein Test hier absichern müsste (Messung mit um 6 s verzögerter Suche: Karte
 * nach 235 ms offen, ab 1024 px und darunter; journal 2026-12-06-card-not-tied-to-scan). Tests, die die Suche brauchen
 * (Formationen, Zeichnungen, fester Pixel, Hinweis-Abdeckung), warten selbst darauf (`chartReady`, `data-scan-ms`).
 */
export async function openOverview(page: Page): Promise<Locator> {
  const card = cardRoot(page);
  const expand = card.getByRole('button', { name: msg('chart.card.expand'), exact: true });
  if (await expand.count()) await expand.click();
  await card.getByTestId('chart-card-tab-overview').click();
  await expect(card.getByTestId('chart-card-overview')).toBeVisible();
  return card;
}
