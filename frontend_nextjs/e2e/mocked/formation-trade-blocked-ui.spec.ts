/**
 * Seite /chart, Reiter „Bedingungen“: Handelsblock ohne Handel zeigt keine Ergebnis-Kästen (1214-A2.5.2 = A, Halil 2026-12-17).
 * „İşlem yok“ (Verhältnis, Spread, ungültig) und „Dönüş mumu bekleniyor“: das Verhältnis, Einstieg, Stop und Ziel bleiben, die Kästen „Sonuç (risk = 1)“ entfallen.
 * Mit dem zweiten Einstieg über die Umkehrkerze (kein `blocked`) stehen sie mit dem neuen Einstieg und Stop. Mit `E2E_SHOT=<Ordner>` schreibt der Test Aufnahmen (1440 px, hell und dunkel).
 * FRM-75 Einstiegs-Tor · FRM-39 Handelsblock
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';

const H4 = 14400;
type Series = number[][];

test.beforeEach(({ page }) => noPriceClock(page));

const cases: { name: string; iso: string; spread?: number; h1?: (price: number) => Series; state: 'wait' | 'none'; block: string; sub: string }[] = [
  { name: 'wait', iso: '2026-01-20T12:00', state: 'wait', block: 'crv', sub: 'formation.trade.status.wait.sub' },
  // 1216-A14.2 = B: der Spread der Einstiegskerze sperrt den direkten Einstieg, die Formation wartet auf die Umkehrkerze (vorher: „İşlem yok“, Basis verbraucht)
  { name: 'spread', iso: '2026-01-23T16:00', spread: 100, state: 'wait', block: 'spread', sub: 'formation.trade.status.wait.sub.spread' },
  { name: 'invalid', iso: '2025-12-26T16:00', state: 'none', block: 'invalid', sub: '' },
];

async function open(page: Page, worker: import('../fixtures/test').MockWorker, iso: string, form: string, opts: { spread?: number; h1?: Series } = {}) {
  const path = 'e2e/fixtures/formation/tdf-bowl-h4-01.json';
  const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const now = Date.parse(`${iso}:00Z`) / 1000;
  const eur = worker.state.symbols.find((s) => s.name === 'EURUSD')!;
  if (!worker.state.symbols.some((s) => s.name === fixture.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: fixture.symbol }];
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: fixture.symbol })]) };
  const rows = fixture.bars.filter((b) => b.time + H4 <= now).map((b, i, a) => [b.time, b.open, b.high, b.low, b.close, ...(opts.spread !== undefined ? [i === a.length - 1 ? opts.spread : 0] : [])]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: opts.h1 ?? [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  await seedFixtureTrend(page, trendOf(fixture.bars), true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=${form}&tf=H4`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await page.getByTestId('chart-card-tab-conditions').click();
  await expect(page.getByTestId('trade-block')).toBeVisible();
  return { rows, now };
}

const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOT;
  if (!dir) return;
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.classList.toggle('dark', t === 'dark'), theme);
    await page.getByTestId('trade-block').screenshot({ path: `${dir}/${name}-${theme}.png` });
  }
};

for (const c of cases) {
  test(`ohne Handel (${c.name}): Statuszeile, Verhältnis und Werte bleiben, keine Ergebnis-Kästen`, { tag: ['@FRM-39', '@FRM-75'] }, async ({ page, worker }) => {
    await open(page, worker, c.iso, 'TDF', { spread: c.spread });
    const block = page.getByTestId('trade-block');
    const line = block.getByTestId('trade-status');
    await expect(line).toHaveAttribute('data-status', c.state);
    await expect(line).toHaveAttribute('data-block', c.block);
    if (c.sub) await expect(block.getByTestId('trade-status-sub')).toContainText(msg(c.sub as never));
    await expect(block.getByTestId('trade-crv')).toBeVisible();
    await expect(block.getByTestId('trade-outcomes')).toHaveCount(0);
    await expect(block.locator('[data-testid^="trade-outcome-"]')).toHaveCount(0);
    await shot(page, `blocked-${c.name}`);
  });
}

// Zweiter Einstieg (SIG-29, 1214-A2.3.1): Verkaufs-TDF (tdf-bowl-h4-01, Verhältnis direkt 0,43) um 16:00. H1 ruhig bei 1,3820 (über dem Ziel 1,381, unter der Spanne), dann eine Aufwärtskerze (13:00) und ihr Engulf nach unten (14:00)
// mit dem Hoch in der Spanne zwischen Einstieg und Stop. Kein `blocked`: die Statuszeile ist weg, die Kästen stehen mit dem neuen Einstieg und Stop.
test('zweiter Einstieg über die Umkehrkerze: keine Sperre, Ergebnis-Kästen stehen', { tag: ['@FRM-39', '@FRM-75'] }, async ({ page, worker }) => {
  const now = Date.parse('2026-01-20T16:00:00Z') / 1000;
  const h1: Series = [];
  for (let t = now - 3600 * 150; t < now; t += 3600) h1.push([t, 1.382, 1.38205, 1.38195, 1.382]);
  const at = (h: number) => h1.findIndex((r) => r[0] === Date.parse(`2026-01-20T${h}:00:00Z`) / 1000);
  h1[at(13)] = [h1[at(13)][0], 1.3833, 1.3836, 1.3832, 1.3835];
  h1[at(14)] = [h1[at(14)][0], 1.3835, 1.3836, 1.3828, 1.3829];
  await open(page, worker, '2026-01-20T16:00', 'TDF', { h1 });
  const block = page.getByTestId('trade-block');
  await expect(block.locator('[data-testid="trade-status"][data-block]')).toHaveCount(0);
  await expect(block.getByTestId('trade-outcomes')).toBeVisible();
  await shot(page, 'second-entry');
});
