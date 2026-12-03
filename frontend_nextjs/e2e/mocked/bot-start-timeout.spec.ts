/** BOT-08 Start-Anfrage ohne Antwort (Cloudflare 524): nach mehr als 100 s ist das Ergebnis offen, der Bot kann trotzdem starten. */
import type { Page } from '@playwright/test';
import { MOCK_API } from '../fixtures/env';
import { DEMO_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';

// Feste Uhr: page.clock läuft weiter, springt aber mit runFor(); performance.now() springt mit.
test.use({ fakeNow: '2026-12-03T12:00:00Z' });

/** POST /start bleibt offen, bis `release()` gerufen wird, und endet dann ohne Antwort (wie Cloudflare 524: ohne CORS-Kopf, also Netzwerkfehler). */
async function holdStartWithoutResponse(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`${MOCK_API}/api/start**`, async (route) => {
    await gate;
    await route.abort('failed');
  });
  return release;
}

test.describe('BOT Start ohne Antwort', () => {
  for (const seconds of [101, 125]) {
    test(`Ohne Antwort nach ${seconds} s: Ergebnis offen, Status bleibt „Connecting“`, { tag: '@BOT-08' }, async ({ page, worker, dashboard }) => {
      const release = await holdStartWithoutResponse(page);
      await dashboard.open(DEMO_ID);
      const controls = page.getByTestId('bot-controls');
      await controls.getByRole('button', { name: msg('bot.start') }).click();
      await expect(dashboard.botStatus).toHaveText(msg('bot.status.connecting'));

      await page.clock.runFor(seconds * 1000);
      release();

      await expect(dashboard.logOutput).toContainText(msg('bot.activity.startTimeout'));
      await expect(dashboard.logOutput).not.toContainText(msg('bot.activity.startFailed', { message: '' }).trim());
      await expect(controls.getByRole('alert')).toHaveCount(0);
      await expect(dashboard.botStatus).toHaveText(msg('bot.status.connecting'));
      await expect(controls.getByRole('button', { name: msg('bot.connecting') })).toBeDisabled();

      // Der Bot ist doch gestartet: die Live-Daten bringen den Status auf „Running“
      worker.setBotRunning(DEMO_ID);
      worker.setMetrics(DEMO_ID, { mt5_connected: true });
      await page.clock.runFor(3_000);
      await expect(dashboard.botStatus).toHaveText(msg('bot.status.running'));
    });
  }

  test('Ohne Antwort nach 99 s: wie bisher als Fehler angezeigt', { tag: '@BOT-08' }, async ({ page, dashboard }) => {
    const release = await holdStartWithoutResponse(page);
    await dashboard.open(DEMO_ID);
    const controls = page.getByTestId('bot-controls');
    await controls.getByRole('button', { name: msg('bot.start') }).click();

    await page.clock.runFor(99_000);
    release();

    await expect(controls.getByRole('alert')).toContainText(msg('error.unreachable'));
    await expect(dashboard.logOutput).toContainText(msg('error.unreachable'));
    await expect(dashboard.logOutput).not.toContainText(msg('bot.activity.startTimeout'));
    await expect(dashboard.botStatus).toHaveText(msg('bot.status.stopped'));
  });

  test('Fehler mit Antwort nach mehr als 100 s: wie bisher als Fehler angezeigt', { tag: '@BOT-08' }, async ({ page, dashboard }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route(`${MOCK_API}/api/start**`, async (route) => {
      await gate;
      await route.fulfill({
        status: 500,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify({ detail: 'MT5 Connection Failed: Authorization failed' }),
      });
    });
    await dashboard.open(DEMO_ID);
    const controls = page.getByTestId('bot-controls');
    await controls.getByRole('button', { name: msg('bot.start') }).click();
    await page.clock.runFor(125_000);
    release();

    await expect(controls.getByRole('alert')).toContainText('Authorization failed');
    await expect(dashboard.logOutput).not.toContainText(msg('bot.activity.startTimeout'));
    await expect(dashboard.botStatus).toHaveText(msg('bot.status.stopped'));
  });
});
