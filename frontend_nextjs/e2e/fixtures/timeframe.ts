/** Zeiteinheiten auf dem Desktop (UI-44): in der Leiste stehen die Favoriten, die übrigen im Menü hinter dem Pfeil */
import type { Page } from '@playwright/test';

export async function pickTimeframe(page: Page, tf: string) {
  await page.getByTestId('timeframe-more').click();
  await page.getByTestId(`tf-menu-${tf}`).click();
}
