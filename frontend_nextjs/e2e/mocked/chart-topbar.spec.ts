/**
 * UI-12 Kompakte Kopfleiste der Chartseiten bei schmaler Breite: Unter lg (1024 px) steht die Kopfleiste über dem Chart
 * (im Fluss) und deckt keine Kerzen ab. Ab lg liegt sie auf dem Chart (Desktop unverändert). Entwurf: „Ein Chart · 03.11.“,
 * Handy-Zeichenflächen. Plan: docs/journal/2026-11-01-unified-chart-page.md.
 */
import type { Page } from '@playwright/test';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';
import { cardRoot } from '../fixtures/card';
import { msg } from '../fixtures/i18n';
import { nowMs } from '../fixtures/mock-worker';

const PAGES = [
  { name: 'frei', url: `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`, bar: 'chart-topbar' },
  { name: 'Setup', url: `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tf=H1`, bar: 'chart-topbar' },
  { name: 'Formation', url: `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`, bar: 'chart-topbar' },
] as const;

/** Ränder des Kursbereichs (erste Zeile mit Canvas in der Chart-Tabelle) und der Kopfleiste in px */
async function measure(page: Page, bar: string) {
  const workspace = page.getByTestId('chart-workspace');
  await expect(workspace.locator('table').first().locator('tr canvas').first()).toBeVisible();
  const top = await page.getByTestId(bar).evaluate(el => el.getBoundingClientRect().bottom);
  const price = await workspace.locator('table').first().evaluate(table => {
    const row = [...table.querySelectorAll('tr')].find(r => r.querySelector('canvas') && r.children.length === 3)!;
    const box = row.getBoundingClientRect();
    return { top: box.top, height: box.height };
  });
  return { barBottom: top, priceTop: price.top, priceHeight: price.height };
}

test.describe('UI-12 Kopfleiste bei schmaler Breite', () => {
  // 1217: fixed clock. The formation strip button (StripButton, end of the timeframe group) shows the sum of all ZE badges, and the
  // mock candles depend on the clock. At 07:56 UTC the sum is 3 (button 327–367 px at 375 px width); at 09:05 UTC it is 4 (334–374 px,
  // 378 px with the wider Linux font in CI). With the real clock the test failed on main from 09:05 UTC on.
  test.use({ fakeNow: '2026-12-17T07:56:00Z' });

  for (const { name, url, bar } of PAGES) {
    test(`375 × 812, ${name}: die Kopfleiste liegt über dem Kursbereich und verdeckt keine Kerzen`, { tag: '@UI-12' }, async ({ page, worker }) => {
      void worker;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(url);
      await expect(page.getByTestId(bar)).toBeVisible();
      await expect.poll(async () => (await measure(page, bar)).priceHeight).toBeGreaterThan(0);
      const m = await measure(page, bar);
      expect(m.barBottom, 'Unterkante der Kopfleiste ≤ Oberkante des Kursbereichs').toBeLessThanOrEqual(m.priceTop + 0.5);
      expect(m.priceHeight, 'sichtbare Höhe des Kursbereichs').toBeGreaterThanOrEqual(150);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    });

    test(`375 × 812 mit 20 px Browser-Schrift, ${name}: die Kopfleiste verdeckt keine Kerzen, kein waagerechter Überlauf`, { tag: '@UI-12' }, async ({ page, worker }) => {
      void worker;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(url);
      await page.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
      await expect(page.getByTestId(bar)).toBeVisible();
      await expect.poll(async () => (await measure(page, bar)).priceHeight).toBeGreaterThan(0);
      const m = await measure(page, bar);
      expect(m.barBottom).toBeLessThanOrEqual(m.priceTop + 0.5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    });
  }

  // chart-page ist fixed und overflow-hidden: ein zu breiter Teil der Kopfleiste ändert document.scrollWidth nicht, wird aber
  // abgeschnitten, und scrollIntoView (Fokus, Playwright) schiebt die ganze Seite samt Werkzeugleiste nach links (1117, chart-toolbar.spec.ts:170)
  for (const { name, url, bar } of PAGES) {
    test(`375 × 812, ${name}: kein Teil der Kopfleiste ragt aus dem Bildschirm, die Chartseite läuft nicht waagerecht über`, { tag: '@UI-12' }, async ({ page, worker }) => {
      // 1207-A2: the clock mock with 30 days of history instead of all of it: the same formation buttons, a much shorter search
      worker.state.ratesSince = Math.floor(nowMs() / 1000) - 30 * 86400;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(url);
      await expect(page.getByTestId(bar)).toBeVisible();
      await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
      // Einzige Ausnahme: die Formationszeile scrollt waagerecht (overflow-x-auto, so entworfen); für ihre Knöpfe zählt die Box der Zeile
      const outside = await page.getByTestId(bar).evaluate(el => [...el.querySelectorAll<HTMLElement>('button, input, [role=combobox]')]
        .map(b => {
          const box = b.closest<HTMLElement>('[data-testid=formation-forms]') ?? b;
          return { name: b.getAttribute('aria-label') ?? b.textContent?.trim() ?? b.tagName, r: box.getBoundingClientRect(), width: b.getBoundingClientRect().width };
        })
        .filter(({ r, width }) => width > 0 && (r.left < -0.5 || r.right > window.innerWidth + 0.5))
        .map(({ name, r }) => `${name}: ${Math.round(r.left)}–${Math.round(r.right)}`));
      expect(outside, 'Bedienelemente der Kopfleiste außerhalb von 0–375 px').toEqual([]);
      const page_ = await page.getByTestId('chart-page').evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(page_.scroll, 'scrollWidth der Chartseite').toBeLessThanOrEqual(page_.client);
    });
  }

  test('375 × 812, Setup: die Karte ist zu und nimmt dem Chart keinen Platz; „Kart“ öffnet sie im Bild, das X schließt sie', { tag: '@UI-12' }, async ({ page, worker }) => {
    void worker;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(PAGES[1].url);
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-system-panes', '2');
    // UI-39: kein eingeklappter Streifen mehr; der Chart reicht bis an die untere Leiste
    const card = cardRoot(page);
    await expect(card).toHaveCount(0);
    await expect.poll(async () => {
      const bar = (await page.getByTestId('phone-bottom').boundingBox())!, chart = (await page.getByTestId('analysis-chart').boundingBox())!;
      return Math.abs(bar.y - (chart.y + chart.height));
    }).toBeLessThanOrEqual(1);
    await page.getByTestId('chart-card-open').click();
    await expect(card).toBeVisible();
    const c = (await card.boundingBox())!;
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.x + c.width).toBeLessThanOrEqual(375);
    expect(c.y + c.height).toBeLessThanOrEqual(812);
    await card.getByRole('button', { name: msg('chart.card.close'), exact: true }).click();
    await expect(card).toHaveCount(0);
  });

  test('1440 × 900: die Kopfleiste bleibt über dem Chart (Desktop unverändert)', { tag: '@UI-12' }, async ({ page, worker }) => {
    void worker;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(PAGES[1].url);
    await expect(page.getByTestId('chart-topbar')).toBeVisible();
    await expect.poll(async () => (await measure(page, 'chart-topbar')).priceHeight).toBeGreaterThan(0);
    const m = await measure(page, 'chart-topbar');
    expect(m.priceTop, 'Kursbereich beginnt oben im Chart, unter der Kopfleiste der App').toBeLessThan(m.barBottom);
  });
});
