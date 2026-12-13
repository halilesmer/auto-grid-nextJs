/**
 * BKT-38 (1213-A1.1): /backtest hängt nicht am Broker. Kein Uhr-Hinweis auf beiden Reitern, kein Warten auf die
 * Brokeruhr; ohne Messung gilt der protokollierte Abstand des Workers. Chart und Statistik warnen weiter (ANA-10).
 */
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';

const grid = `/backtest?account=${DEMO_ID}&zone=${ZONE_ID}&range=last7&tab=grid`;
const formation = `/backtest?account=${DEMO_ID}&range=last30&tab=formation`;

test.beforeEach(({}, testInfo) => {
  testInfo.setTimeout(90_000);
});

test.describe('BKT-38 Backtest ohne Broker', () => {
  test('Ohne sichere Brokeruhr: kein Hinweis auf beiden Reitern, ein Lauf startet', { tag: '@BKT-38' }, async ({ page, worker }) => {
    worker.state.brokerClockReliable = false;
    const unsure = page.getByRole('alert').filter({ hasText: msg('analysis.clock.unsure.title') });

    await page.goto(grid);
    await expect(page.getByTestId('bt-run')).toBeEnabled();
    await page.getByTestId('bt-run').click();
    await expect(page.getByTestId('bt-result')).toBeVisible({ timeout: 60_000 });
    await expect(unsure).toHaveCount(0);

    await page.goto(formation);
    await expect(page.getByTestId('bt-filters')).toBeVisible();
    await expect.poll(() => worker.callsTo('GET', `/api/market/${DEMO_ID}/clock`).length).toBeGreaterThan(1);
    await expect(unsure).toHaveCount(0);
  });

  test('Die Brokeruhr antwortet nicht: Ausführen ist trotzdem frei', { tag: '@BKT-38' }, async ({ page, worker }) => {
    worker.overrides.set(`GET /api/market/${DEMO_ID}/clock`, { status: 200, delayMs: 80_000, body: {} });
    await page.goto(grid);
    await expect(page.getByTestId('bt-run')).toBeEnabled();
  });

  test('Protokollierter Abstand: „heute“ ist der Tag der Brokeruhr', { tag: '@BKT-38' }, async ({ page, worker }) => {
    worker.state.brokerClockReliable = false;
    worker.state.brokerLogOffset = 3 * 3600;
    await page.clock.setFixedTime(new Date('2026-12-31T22:30:00Z'));
    await page.goto(`/backtest?account=${DEMO_ID}&range=today&tab=formation`);
    await expect(page.getByTestId('range-trigger')).toContainText('01.01.27');
  });
});
