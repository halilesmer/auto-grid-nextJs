import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** Rechtsklick auf die freie Zeichenfläche des Formation-Charts (1202-A3): sucht einen Punkt, an dem wirklich die Chart-Leinwand oben liegt (nicht eine Karte oder ein Overlay) */
export async function rightClickChartCanvas(page: Page) {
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
}
