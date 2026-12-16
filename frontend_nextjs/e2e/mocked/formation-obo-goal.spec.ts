/**
 * Zielpfeil der Kopf-Schulter bei offenem Handel (1214-A2.7.1) auf der Seite /chart: echte Kerzen aus dem Mock-Worker. Pfeil, Ring, Abzeichen, Hinweis (tr/en/de),
 * Kamera-Bild; dazu Bilder in hellem und dunklem Thema (13 bis 26 Zoll).
 * FRM-71 Zielpfeil bei offenem Handel, FRM-10 Kopf-Schulter
 */
import { readFileSync } from 'node:fs';
import { parseFixture } from '../../src/lib/formation/fixture';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';

const H4 = 14400;

test.beforeEach(({ page }) => noPriceClock(page));

for (const theme of ['light', 'dark']) {
  for (const c of [
    // Kâr/zarar oranı ≥ 1 (2,91 und 1,21), siehe formation-obo-goal-lib.spec.ts
    { name: 'verkauf', file: 'obo-gone-h4-01', iso: '2026-01-05T04:00' },
    { name: 'kauf', file: 'obo-buy-h4-01', iso: '2025-11-18T00:00' },
  ]) {
    test(`offener OBO-Handel (${c.name}, ${theme}): Pfeil zum Ziel, Ring und Abzeichen auf der Seite`, { tag: ['@FRM-71', '@FRM-10'] }, async ({ page, worker }) => {
      const path = `e2e/fixtures/formation/${c.file}.json`;
      const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
      const now = Date.parse(`${c.iso}:00Z`) / 1000;
      const eur = worker.state.symbols.find((s) => s.name === 'EURUSD')!;
      if (!worker.state.symbols.some((s) => s.name === fixture.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: fixture.symbol }];
      worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: fixture.symbol })]) };
      const rows = fixture.bars.filter((b) => b.time + H4 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
      const last = rows[rows.length - 1];
      worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
      await page.addInitScript((value) => localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
      await seedFixtureTrend(page, trendOf(fixture.bars), true);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=OBO&tf=H4`);
      await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
      await expect(page.getByTestId('formation-d-arrow')).toHaveAttribute('data-state', 'open');
      await expect(page.getByTestId('formation-goal')).toBeVisible();
      const prefix = msg('formation.dArrow.goal', { pips: '#' }).split('#')[0];
      await expect(page.getByTestId('formation-goal-badge')).toContainText(prefix);
      // Kamera-Bild: die Gruppe mit dem Zielpfeil ist markiert
      await expect(page.locator('[data-testid="formation-d-badges"] [data-goal]')).toHaveCount(1);
      // Hinweis am Pfeil: der neue Text „kırılım noktasından“
      await page.getByTestId('formation-goal').locator('foreignObject span').first().hover({ force: true });
      await expect(page.getByRole('tooltip')).toContainText(msg('formation.dArrow.tip.goalBreak.body', { price: '#' }).split('#')[0]);
      await page.mouse.move(5, 5);
      await page.screenshot({ path: test.info().outputPath(`obo-goal-${c.name}-${theme}.png`) });
    });
  }
}
