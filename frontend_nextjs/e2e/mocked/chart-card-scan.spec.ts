/**
 * UI-22 The card does not wait for the formation search (1206-A8). The search runs in a Web Worker and takes seconds on a slow machine.
 * While it runs, the card must open and show what does not depend on it: "Genel bakış" and "İşlemler" (they depend on the setup), and
 * "Koşullar" with its own "searching" line. When the search ends, the card stays open.
 * Here the worker answers 6 s late, so the card has to be open before any search result exists (`data-scan-ms` stays empty until then).
 */
import { DEMO_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { cardRoot, openOverview } from '../fixtures/card';

const SCAN_DELAY_MS = 6_000;

test.beforeEach(async ({ page }) => {
  await page.addInitScript((delay) => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      setTimeout(() => (post as (...a: unknown[]) => void).apply(this, args), delay);
    } as typeof post;
  }, SCAN_DELAY_MS);
});

// Two cases of the layout: from 1024 px the side panel behind the rail, below it the floating card
for (const [name, width] of [['Seitenpanel ab 1024 px', 1280], ['schwebende Karte unter 1024 px', 900]] as const) {
  test(`Karte öffnet und zeigt ihren Inhalt, solange die Formationssuche läuft (${name})`, { tag: '@UI-22' }, async ({ page, worker }) => {
    void worker; // installs the mocked worker
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/chart?account=${DEMO_ID}&tf=M15`);
    await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);

    if (width >= 1024) {
      if ((await page.getByTestId('chart-rail-card').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('chart-rail-card').click();
    } else if (!(await page.getByTestId('chart-card-tab-conditions').count())) {
      await page.getByTestId('chart-card-open').click();
    }
    const card = cardRoot(page);
    await card.getByTestId('chart-card-tab-conditions').click();
    await expect(card).toContainText(msg('chart.formation.searching'));

    const overview = await openOverview(page);
    await expect(overview.getByTestId('chart-card-overview')).toBeVisible();
    await overview.getByTestId('chart-card-tab-trades').click();
    await expect(overview.getByTestId('trades-archive')).toBeVisible();
    // The search has not finished yet: everything above came without its result
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', '');

    // The delay of this test is longer than the default wait, so this wait names its own limit
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, { timeout: SCAN_DELAY_MS + 9_000 });
    await expect(overview.getByTestId('trades-archive')).toBeVisible();
    await overview.getByTestId('chart-card-tab-conditions').click();
    await expect(overview).not.toContainText(msg('chart.formation.searching'));
  });
}
