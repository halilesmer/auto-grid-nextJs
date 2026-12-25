/**
 * Pfeilspitzen an Ziel und Einstieg (1224-A20) auf der Seite /chart, auf echten Fixture-Reihen: Messlinie der Trendfortsetzung und der Kopf-Schulter,
 * Weg zum „D?“ vor dem B-Bruch, „H2?“ nach der Berührung, Bağ der Karte. Lage und Neigung rechnet formation-arrow-ends-lib.spec.ts nach.
 * FRM-88 Pfeilspitzen an Ziel und Einstieg
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { chartReady } from '../fixtures/chart-ready';
import { groupZones, makeZone } from '../fixtures/data';
import { atIso, H4 } from '../fixtures/formation-point-arrow';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

interface Case { key: string; form: string; fixture: string; iso: string }

async function open(page: Page, worker: MockWorker, c: Case, theme: 'light' | 'dark') {
  const path = `e2e/fixtures/formation/${c.fixture}.json`;
  const f = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const now = atIso(c.iso);
  const eur = worker.state.symbols.find((x) => x.name === 'EURUSD')!;
  if (!worker.state.symbols.some((x) => x.name === f.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: f.symbol }];
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: f.symbol })]) };
  const rows = f.bars.filter((b) => b.time + H4 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  await seedFixtureTrend(page, trendOf(f.bars), true);
  await page.addInitScript((value) => localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=${c.form}&tf=H4`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await chartReady(page);
  await page.mouse.move(5, 5);
}

/** Pfeil aus Linie und Spitze: waagerechter und senkrechter Weg vom Anfang bis zur Spitze */
const arrowOf = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluate((g) => {
    const l = g.querySelector('line')!;
    const [tx, ty] = g.querySelector('polygon')!.getAttribute('points')!.split(' ')[0].split(',').map(Number);
    return { dx: tx - Number(l.getAttribute('x1')), dy: ty - Number(l.getAttribute('y1')) };
  });

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-88 Pfeilspitzen auf der Seite', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const c of [
      { key: 'tdf', form: 'TDF', fixture: 'abcd-breakc-h4-01', iso: '2026-09-09T04:00', id: 'Z-TDF-03' },
      { key: 'obo', form: 'OBO', fixture: 'abcd-neg-h4-01', iso: '2025-06-12T04:00', id: 'Z-OBO-04' },
    ]) {
      test(`${c.form} ohne offenen Handel: orange Spitze am Ziel, drei Punkte, Legende (${theme})`, { tag: '@FRM-88' }, async ({ page, worker }) => {
        await open(page, worker, c, theme);
        const drawing = page.locator(`[data-drawing="${c.id}"]`);
        await expect(drawing.locator('polygon[data-arrow-head="target"]')).toHaveCount(1);
        await expect(drawing.locator('polygon')).toHaveAttribute('fill', 'var(--warning)');
        await expect(drawing.locator('circle')).toHaveCount(3);
        await expect(page.getByTestId('formation-legend')).toContainText(msg('formation.legend.measureArrow'));
        await page.screenshot({ path: test.info().outputPath(`arrow-ends-${c.key}-${theme}.png`) });
      });
    }

    test(`Butterfly vor dem B-Bruch: Spitze am „D?“, der Hinweis dort bleibt (${theme})`, { tag: '@FRM-88' }, async ({ page, worker }) => {
      await open(page, worker, { key: 'but', form: 'BUT', fixture: 'abcd-breakc-h4-01', iso: '2026-09-11T20:00' }, theme);
      await expect(page.getByTestId('formation-d-arrow')).toHaveAttribute('data-state', 'bBreak');
      const drawings = page.locator('[data-drawing]');
      await expect(drawings.locator('polygon[data-arrow-head="side"]')).toHaveCount(1);
      await expect(drawings.locator('circle[fill="none"]')).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath(`arrow-ends-but-${theme}.png`) });
      await page.getByTestId('ring-hit').hover();
      await expect(page.getByRole('tooltip')).toBeVisible();
    });

    test(`Doppeltop berührt: schräger Pfeil auf die Kante statt des Rings, Bağ der Karte schräg (${theme})`, { tag: '@FRM-88' }, async ({ page, worker }) => {
      await open(page, worker, { key: 'cdt', form: 'CDT', fixture: 'cdt-top-h4-02', iso: '2025-10-22T12:00' }, theme);
      await expect(page.getByTestId('formation-d-marker').locator('circle')).toHaveCount(0);
      const a = await arrowOf(page, 'formation-d-marker-arrow');
      expect(a.dy).toBeCloseTo(-34, 0);
      expect(a.dx / 34).toBeCloseTo(0.3, 1);
      await expect(page.getByTestId('formation-d-tag-leader').locator('circle')).toHaveCount(0);
      const l = await arrowOf(page, 'formation-d-tag-leader');
      expect(l.dx).toBeGreaterThan(0);
      await page.screenshot({ path: test.info().outputPath(`arrow-ends-cdt-${theme}.png`) });
    });
  }

  test('Auge: die hinzugefügte ABCD im Aufbau trägt die Spitze an ihrem „D?“, ohne Ringe', { tag: '@FRM-88' }, async ({ page, worker }) => {
    await open(page, worker, { key: 'eye', form: 'GAR', fixture: 'gar-buy-h4-01', iso: '2025-11-17T12:00' }, 'light');
    await page.getByTestId('chart-topbar').getByTestId('formation-eye-ABCD').click();
    const added = page.locator('[data-added-drawing="ABCD-H4"]');
    await expect(added.locator('polygon[data-arrow-head="side"]')).toHaveCount(1);
    await expect(added.locator('circle[fill="none"]')).toHaveCount(0);
    await expect(page.getByTestId('formation-d-ring')).toHaveCount(0);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('arrow-ends-eye.png') });
  });
});
