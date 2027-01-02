/**
 * FRM-76 Formation strip per product (1216-A12): the button "Formasyon tablosu" at the end of the timeframe row opens a card with one row per formation and
 * four cells (M15 H1 H4 D1); a cell shows the state (valid, forming, watch); a click switches the chart to this timeframe and shows only this formation.
 * The favorites row opens the same strip below the product.
 * gar-buy-h4-01 at 2025-11-17 12:00: Gartley valid, ABCD / Bat / Crab forming, all on H4.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { stripRows, stripTotals } from '../../src/lib/formation/stripRows';
import type { FormedHit } from '../../src/lib/formation/scan';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { expectTotalsUnderCells } from '../fixtures/strip-card';

const GAR = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8')))).bars;
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tf=H1`;

async function open(page: Page, worker: MockWorker) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = GAR.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedFixtureTrend(page, trendOf(GAR), true);
  await page.goto(URL);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
}

test.describe('FRM-76 Formationsleiste', () => {
  test('stripRows: Zeile je Formation, Zustand je Zeiteinheit, Summe nur der gültigen', { tag: '@FRM-76' }, () => {
    const hits: FormedHit[] = [
      { form: 'ABCD', tf: 'H4' },
      { form: 'ABCD', tf: 'D1', forming: true },
      { form: 'GAR', tf: 'M15', forming: true, watch: true, watchOnly: true },
      { form: 'GAR', tf: 'H1' },
    ];
    const rows = stripRows(hits);
    expect(rows.map((r) => r.form)).toEqual(['ABCD', 'GAR']);
    expect(rows[0].cells).toEqual({ H4: 'valid', D1: 'forming' });
    expect(rows[1].cells).toEqual({ M15: 'watch', H1: 'valid' });
    expect(stripTotals(rows)).toEqual({ D1: 0, H4: 1, H1: 1, M15: 0 });
    expect(stripRows(undefined)).toEqual([]);
  });

  test('Knopf zeigt die Summe der Badges, Karte zeigt Zustände, Klick auf eine Zelle zeigt nur diese Formation', { tag: '@FRM-76' }, async ({ page, worker }) => {
    await open(page, worker);
    // 1218-A1: only a searched timeframe shows its candidates and its badge: search the four timeframes
    for (const tf of ['M15', 'H1', 'H4', 'D1']) {
      await page.getByTestId(`timeframe-${tf}`).click();
      if (await page.getByTestId('formation-scan').count() > 0) await page.getByTestId('formation-scan').click();
      await expect(page.getByTestId('formation-scan')).toHaveCount(0);
    }
    await expect(page.getByTestId('timeframe-select').locator('[data-state="none"]')).toHaveCount(0);
    const button = page.getByTestId('formation-strip-button');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    const badges = await page.getByTestId('timeframe-select').getByTestId('hit-badge').allInnerTexts();
    const sum = badges.reduce((a, b) => a + Number(b), 0);
    await expect(page.getByTestId('formation-strip-total')).toHaveText(String(sum));
    expect(sum).toBeGreaterThan(0);

    await button.click();
    const card = page.getByTestId('formation-strip-card');
    await expect(card).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(card.getByTestId('strip-cell-GAR-H4')).toHaveAttribute('data-state', 'valid');
    await expect(card.getByTestId('strip-cell-ABCD-H4')).toHaveAttribute('data-state', 'forming');
    await expect(card.getByTestId('strip-cell-GAR-M15')).toHaveAttribute('data-state', 'none');
    // Gartley gültig; ABCD, Bat und Crab sind nur im Aufbau und zählen nicht
    await expect(card.getByTestId('strip-total-H4')).toHaveText('1');
    await expect(page.getByTestId('timeframe-H4').getByTestId('hit-badge')).toHaveText('1');
    await expectTotalsUnderCells(card);

    // the card sits centered below the button
    const bb = (await button.boundingBox())!;
    const cb = (await card.boundingBox())!;
    expect(cb.y).toBeGreaterThanOrEqual(bb.y + bb.height);
    expect(Math.abs(cb.x + cb.width / 2 - (bb.x + bb.width / 2))).toBeLessThanOrEqual(2);

    // a click on empty space outside closes it
    await page.mouse.click(5, (page.viewportSize()?.height ?? 700) - 5);
    await expect(card).toHaveCount(0);
    await button.click();
    await expect(card).toBeVisible();

    // X closes, the button opens it again
    await card.getByTestId('formation-strip-close').click();
    await expect(card).toHaveCount(0);
    await button.click();

    // a cell: the card closes, the chart goes to H4 and shows only Gartley
    await page.getByTestId('strip-cell-GAR-H4').click();
    await expect(page.getByTestId('formation-strip-card')).toHaveCount(0);
    // H4 is the default timeframe, so it is not in the address
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await expect(page).toHaveURL(/form=GAR/);
    await expect(page.locator('[data-added-drawing]')).toHaveCount(0);
  });
});
