/**
 * Zielpfeil der Libra bei offenem Handel auf der Seite /chart (1222-A3): echte Kerzen aus dem Mock-Worker, ohne und mit erfülltem Veto (grau, gepunktet, blass, „veto“ im Abzeichen).
 * FRM-09 Formationserkennung: Libra, FRM-71 Zielpfeil bei offenem Handel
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
  { name: 'ohne Veto', file: 'lib-swing-h4-01', iso: '2025-10-20T08:00', veto: false },
  { name: 'mit Veto', file: 'lib-gone-h4-01', iso: '2025-11-13T20:00', veto: true },
]) {
  test(`offener Libra-Handel ${c.name}: Zielpfeil und Legende`, { tag: ['@FRM-09', '@FRM-71'] }, async ({ page, worker }) => {
    const path = `e2e/fixtures/formation/${c.file}.json`;
    const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const now = Date.parse(`${c.iso}:00Z`) / 1000;
    const eur = worker.state.symbols.find((s) => s.name === 'EURUSD')!;
    if (!worker.state.symbols.some((s) => s.name === fixture.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: fixture.symbol }];
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: fixture.symbol })]) };
    const bars = fixture.bars.filter((b) => b.time + H4 <= now);
    const rows = bars.map((b) => [b.time, b.open, b.high, b.low, b.close]);
    const last = rows[rows.length - 1];
    worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
    await seedFixtureTrend(page, trendOf(bars), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=LIB&tf=H4`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(page.getByTestId('formation-d-arrow')).toHaveAttribute('data-state', 'open');
    await expect(page.getByTestId('formation-goal-badge')).toContainText(msg('formation.dArrow.goal', { pips: '#' }).split('#')[0]);
    await expect(page.getByTestId('formation-legend')).toContainText(msg('formation.legend.goalArrow'));
    const arrow = page.getByTestId('formation-d-arrow-line');
    // Standard „Ok rengi = Gri“: grau mit und ohne Veto; unterschieden wird an Punktierung, Blässe und Abzeichen
    await expect(arrow).toHaveAttribute('data-color', 'var(--muted-foreground)');
    const line = arrow.locator('line').first();
    if (c.veto) {
      await expect(line).toHaveAttribute('stroke-dasharray', '1 6');
      await expect(line).not.toHaveClass(/d-arrow-flow/);
      await expect(arrow).toHaveAttribute('opacity', '0.55');
      await expect(page.getByTestId('formation-goal-badge')).toContainText(msg('formation.dArrow.goalVeto', { pips: '#' }).split('#')[0]);
    } else {
      await expect(line).not.toHaveAttribute('stroke-dasharray', '1 6');
      await expect(arrow).not.toHaveAttribute('opacity');
      await expect(page.getByTestId('formation-goal-badge')).not.toContainText('veto');
    }
    await page.screenshot({ path: test.info().outputPath(`lib-goal-${c.veto ? 'veto' : 'plain'}.png`) });
  });
}
