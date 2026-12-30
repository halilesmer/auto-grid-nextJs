import type { Page } from '@playwright/test';
import { expect } from './test';

/**
 * Waits until the chart takes the pointer. Until the first view is in place the workspace is `inert` (`interactionReady` in ChartWorkspace.tsx):
 * a click then lands on the box behind it and nothing opens. Candles, the RSI value and also the end of the search (`data-scan-ms`) can come earlier.
 */
export async function chartInteractive(page: Page) {
  await expect(page.locator('[data-testid="chart-workspace"]:not([inert])')).toBeVisible();
}

/**
 * Waits until the chart holds still: the candles of all four timeframes are loaded (also the running candle) and the view has stopped moving.
 *
 * Call it before a pointer gesture at fixed pixels (a drawing tool, a click or a double click on a drawing) and
 * again after each `page.reload()`. It does NOT wait for the end of the formation search (1206-A16 C): the end of the search no longer
 * changes the price scale (the scale reaches the levels of a formation only after the user chose it), and the running candle comes with
 * the rates, not with the search. A heavy search (3–7 s on a CI runner) therefore does not delay the test. A test that looks at the
 * formation itself waits for `data-scan-ms` on its own.
 *
 * "Holds still" is measured, not timed: the visible time range and the heights of the chart panes are the same in three samples in a row
 * (100 ms apart). Before 1206-A16 the function waited for `data-scan-ms` instead (journal 2026-11-16-chart-drawing-tests-scan-race).
 *
 * Only for tests where the search starts by itself (fixture option `formationAsk: 'auto'`, the default): the rates of the four
 * timeframes are requested after the answer "Evet, ara".
 */
export async function chartReady(page: Page) {
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
  // 1218-A1: only a formation timeframe (M15, H1, H4, D1; default H4) loads the candles of the other timeframes (a search starts by hand and there is no search button elsewhere)
  const tf = new URL(page.url()).searchParams.get('tf') ?? 'H4';
  if (['M15', 'H1', 'H4', 'D1'].includes(tf)) await expect(page.getByTestId('chart-page')).toHaveAttribute('data-rates-ready', 'true');
  await chartInteractive(page);
  const signature = () => page.getByTestId('analysis-chart').evaluate((el) => {
    const rows = [...el.querySelectorAll('table tr')].map((row) => Math.round(row.getBoundingClientRect().height));
    const box = el.getBoundingClientRect();
    return `${el.getAttribute('data-visible-range')}|${rows.join(',')}|${Math.round(box.width)}x${Math.round(box.height)}`;
  });
  let previous: string[] = [];
  await expect.poll(async () => {
    previous = [...previous, await signature()].slice(-3);
    return previous.length === 3 && previous.every((value) => value === previous[0]) && !previous[0].startsWith('null');
  }, { intervals: [100] }).toBe(true);
}

/**
 * Hides the formation drawings (toolbar switch "Formasyon çizimleri", FRM-45) for a test about the user's own drawings.
 *
 * Since 1118-A5.1 the chart opens with the latest candles at the default bar spacing, so the formation of the search spreads over
 * the view. The 14 px hit area of its lines (`line-hit`, `pointer-events: stroke`) then can lie under the fixed pixels of the test
 * and takes the pointer events, also while a drawing tool is active (measured with `elementFromPoint`: journal
 * 2026-11-18-chart-view-like-tradingview). The switch is stored in the chart document: it stays after a reload. The formation
 * search still runs and still widens the price axis (`priceRange` does not depend on the switch).
 */
export async function hideFormationDrawings(page: Page) {
  // Only the formation timeframes (D1, H4, H1, M15) have the switch. Decide by the timeframe of the address, not by a count of the
  // switch at this moment: the switch may not be drawn yet, and the formation lines would stay (review of the coordinator, PR 616)
  const tf = new URL(page.url()).searchParams.get('tf');
  if (tf && !['D1', 'H4', 'H1', 'M15'].includes(tf)) return;
  const toggle = page.getByTestId('formation-drawings-toggle');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
}
