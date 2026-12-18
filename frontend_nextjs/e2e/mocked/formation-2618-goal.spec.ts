/**
 * Zielpfeil der 2618 bei offenem Handel und Hinweis am Punkt K (1218-A6) auf der Seite /chart: echte Kerzen aus dem Mock-Worker.
 * Pfeil vom Kurs zum Ring am Ziel, Abzeichen, Hinweis am Pfeil, Legende („Hedef oku“), Punkt K mit Hinweis „Tetik · fiyatın formasyonu tetiklediği yer“ (Maus und Tastatur).
 * FRM-08 Formationserkennung: 2618, FRM-71 Zielpfeil bei offenem Handel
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

for (const c of [
  // die einzige echte Reihe der Fixtures mit offenem 2618-Handel (Verkauf), CRV ab 1
  { name: 'verkauf', file: 'f2618-sell-h4-03', iso: '2025-10-14T04:00' },
]) {
  test(`offener 2618-Handel (${c.name}): Zielpfeil, Legende und Hinweis am Punkt K`, { tag: ['@FRM-08', '@FRM-71'] }, async ({ page, worker }) => {
    const path = `e2e/fixtures/formation/${c.file}.json`;
    const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const now = Date.parse(`${c.iso}:00Z`) / 1000;
    const eur = worker.state.symbols.find((s) => s.name === 'EURUSD')!;
    if (!worker.state.symbols.some((s) => s.name === fixture.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: fixture.symbol }];
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: fixture.symbol })]) };
    const rows = fixture.bars.filter((b) => b.time + H4 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
    const last = rows[rows.length - 1];
    worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
    await seedFixtureTrend(page, trendOf(fixture.bars), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=2618&tf=H4`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(page.getByTestId('formation-d-arrow')).toHaveAttribute('data-state', 'open');
    await expect(page.getByTestId('formation-goal')).toBeVisible();
    await expect(page.getByTestId('formation-goal-badge')).toContainText(msg('formation.dArrow.goal', { pips: '#' }).split('#')[0]);
    await expect(page.getByTestId('formation-legend')).toContainText(msg('formation.legend.goalArrow'));
    // Hinweis am Pfeil: „son fiyattan“
    await page.getByTestId('formation-goal').locator('foreignObject span').first().hover({ force: true });
    await expect(page.getByRole('tooltip')).toContainText(msg('formation.dArrow.tip.goal.body', { price: '#' }).split('#')[0]);
    await page.mouse.move(5, 5);
    // 1218-A6.8: über dem Punkt bleibt der Zeiger des Charts (kein Hilfe- oder Hand-Zeiger)
    const cursors = await page.evaluate(() => {
      const k = document.querySelector('[data-testid="formation-k-point"] [tabindex="0"]') as HTMLElement;
      let host: HTMLElement | null = k;
      while (host && !host.style.cursor) host = host.parentElement;
      return { k: getComputedStyle(k).cursor, host: host ? getComputedStyle(host).cursor : null };
    });
    expect(cursors.host).not.toBeNull();
    expect(cursors.k).toBe(cursors.host);
    expect(cursors.k).not.toMatch(/^(help|pointer)$/);
    // Punkt K (1218-A6.7): der Hinweis öffnet erst nach 2 s, Maus und Tastatur; ein früher Abgang öffnet nie
    const k = page.getByTestId('formation-k-point').locator('[tabindex="0"]');
    const tip = page.getByRole('tooltip');
    const title = msg('formation.dArrow.tip.k.title', { label: msg('formation.point2618.touch') });
    await k.hover({ force: true });
    await page.waitForTimeout(1500);
    await expect(tip).toHaveCount(0);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(1000);
    await expect(tip).toHaveCount(0);
    await k.hover({ force: true });
    await page.waitForTimeout(1200);
    await expect(tip).toHaveCount(0);
    await expect(tip).toContainText(title, { timeout: 2500 });
    await page.mouse.move(5, 5);
    await expect(tip).toHaveCount(0);
    // Tastatur: dieselbe Verzögerung
    await page.keyboard.press('Shift');
    await k.focus();
    await page.waitForTimeout(1500);
    await expect(tip).toHaveCount(0);
    await expect(tip).toContainText(title, { timeout: 2500 });
    await page.screenshot({ path: test.info().outputPath(`f2618-goal-${c.name}.png`) });
  });
}
