import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { chartInteractive } from './chart-ready';

/**
 * Rechtsklick auf die freie Zeichenfläche des Formation-Charts (1202-A3): sucht einen Punkt, an dem wirklich die Chart-Leinwand oben liegt
 * (nicht eine Karte oder ein Overlay). Das Menü öffnet erst, wenn der Chart sein Produkt kennt; darauf wird zuerst gewartet
 * (`data-alarm-symbol`), dann folgt genau ein Klick ohne Wiederholung (1202-A8.1).
 */
export async function rightClickChartCanvas(page: Page) {
  // Der Chart kennt sein Produkt, erst dann öffnet der Rechtsklick das Alarm-Menü
  await expect(page.getByTestId('free-chart-panel')).not.toHaveAttribute('data-alarm-symbol', '');
  await chartInteractive(page);
  const point = await page.evaluate(() => {
    const rect = document.querySelector('[data-testid="formation-chart"]')!.getBoundingClientRect();
    // Nur der Kursbereich (oberes Drittel bis Mitte): darunter liegen RSI und EWO mit eigenen Linien-Menüs, rechts die Preisachse
    for (let fy = 0.3; fy <= 0.5; fy += 0.05) {
      for (let fx = 0.15; fx <= 0.5; fx += 0.05) {
        const x = rect.x + rect.width * fx;
        const y = rect.y + rect.height * fy;
        if (document.elementFromPoint(x, y)?.tagName === 'CANVAS') return { x, y };
      }
    }
    return null;
  });
  expect(point, 'eine freie Stelle der Chart-Leinwand').not.toBeNull();
  test.info().annotations.push({ type: 'alarm-right-click', description: `@${Math.round(point!.x)},${Math.round(point!.y)}` });
  await page.mouse.click(point!.x, point!.y, { button: 'right' });
  await expect(page.getByTestId('symbol-alarm-menu')).toBeVisible();
}
