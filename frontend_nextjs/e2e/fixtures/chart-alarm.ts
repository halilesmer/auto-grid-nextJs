import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/**
 * Rechtsklick auf die freie Zeichenfläche des Formation-Charts (1202-A3): sucht einen Punkt, an dem wirklich die Chart-Leinwand oben liegt
 * (nicht eine Karte oder ein Overlay). Das Menü öffnet erst, wenn der Chart sein Produkt kennt; auf einem langsamen Runner kommt der erste
 * Klick davor an, darum wird der Klick wiederholt, bis das Alarm-Menü steht.
 */
export async function rightClickChartCanvas(page: Page) {
  await expect(async () => {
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
    const hit = await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return `${el?.tagName}.${(el as HTMLElement | null)?.className?.toString().slice(0, 40)}`; }, [point!.x, point!.y]);
    test.info().annotations.push({ type: 'alarm-right-click', description: hit });
    await page.mouse.click(point!.x, point!.y, { button: 'right' });
    test.info().annotations.push({ type: 'alarm-symbol', description: `${await page.getByTestId('free-chart-panel').getAttribute('data-alarm-symbol')} @${Math.round(point!.x)},${Math.round(point!.y)}` });
    await expect(page.getByTestId('symbol-alarm-menu')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}
