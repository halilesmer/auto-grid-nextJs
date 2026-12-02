import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * Rechtsklick auf die freie Zeichenfläche des Formation-Charts (1202-A3): sucht einen Punkt, an dem wirklich die Chart-Leinwand oben liegt
 * (nicht eine Karte oder ein Overlay). Das Menü öffnet erst, wenn der Chart sein Produkt kennt; auf einem langsamen Runner kommt der erste
 * Klick davor an, darum wird der Klick wiederholt, bis das Alarm-Menü steht.
 */
export async function rightClickChartCanvas(page: Page) {
  await expect(async () => {
    const point = await page.evaluate(() => {
      const rect = document.querySelector('[data-testid="formation-chart"]')!.getBoundingClientRect();
      for (let fy = 0.9; fy > 0.1; fy -= 0.1) {
        for (let fx = 0.1; fx < 0.9; fx += 0.1) {
          const x = rect.x + rect.width * fx;
          const y = rect.y + rect.height * fy;
          if (document.elementFromPoint(x, y)?.tagName === 'CANVAS') return { x, y };
        }
      }
      return null;
    });
    expect(point, 'eine freie Stelle der Chart-Leinwand').not.toBeNull();
    await page.mouse.click(point!.x, point!.y, { button: 'right' });
    await expect(page.getByTestId('symbol-alarm-menu')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}
