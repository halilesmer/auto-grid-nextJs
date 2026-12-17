/**
 * Zielpfeil der Trendfortsetzung bei offenem Handel (1213-A1.3) auf der Seite /chart: echte Kerzen aus dem Mock-Worker.
 * FRM-71 Zielpfeil der Trendfortsetzung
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

// 1214-A2.2.1: ein Handel braucht ein Verhältnis von mindestens 1. Vorher standen hier tdf-bowl-h4-01 um 2026-01-20T12:00 (0,43) und tdf-flag-h4-02 um
// 2026-01-29T20:00 (0,98); die Fixtures haben keine offene gültige Verkaufs-Flagge mit Verhältnis ab 1, daher eine Kauf-Flagge (1,84)
for (const c of [
  // 1214-A2.8.2: tdf-bowl-h4-01 um 2026-01-23T16:00 (Verkauf, Verhältnis 0,96) fällt mit der breiteren Manipulationszone des Tiefs unter 1 (Stop 1,37918 → 1,37958): CRV-Sperre, kein offener Handel;
  // die einzige offene gültige Schale der Fixtures mit Verhältnis ab 1 ist ein Kauf
  { name: 'kauf-schale', file: 'tdf-bowl-h4-02', iso: '2025-12-04T16:00' },
  { name: 'kauf-flagge', file: 'abcd-neg-h4-01', iso: '2025-07-11T08:00' },
]) {
  test(`offener TDF-Handel (${c.name}): Pfeil zum Ziel, Ring und Abzeichen auf der Seite`, { tag: '@FRM-71' }, async ({ page, worker }) => {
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
    await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=TDF&tf=H4`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(page.getByTestId('formation-d-arrow')).toHaveAttribute('data-state', 'open');
    await expect(page.getByTestId('formation-d-arrow-line')).toHaveAttribute('data-color', 'var(--muted-foreground)');
    const prefix = msg('formation.dArrow.goal', { pips: '#' }).split('#')[0];
    await expect(page.getByTestId('formation-goal-badge')).toContainText(prefix);
    await page.mouse.move(5, 5);
    // Das Kamera-Bild enthält den Zielpfeil: die Gruppe, die in die Aufnahme kommt, ist markiert
    await expect(page.locator('[data-testid="formation-d-badges"] [data-goal]')).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath(`tdf-goal-${c.name}.png`) });
  });
}
