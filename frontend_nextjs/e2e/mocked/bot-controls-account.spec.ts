/** BOT-09 Bekleyen başlatma ve hatası hesaba aittir (denetim 1227-A3 bulgu 51). */
import type { Page } from '@playwright/test';
import { MOCK_API } from '../fixtures/env';
import { DEMO_ID, LIVE_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';

/** POST /start bleibt offen, bis `release()` gerufen wird, und endet dann mit diesem Fehler. */
async function holdStart(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`${MOCK_API}/api/start**`, async (route) => {
    await gate;
    await route.fulfill({ status: 500, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ detail: 'MT5 kapalı' }) });
  });
  return release;
}

test('A hesabının süren başlatması ve hatası B hesabının düğmesine geçmez', { tag: '@BOT-09' }, async ({ page, dashboard }) => {
  const release = await holdStart(page);
  await dashboard.open(DEMO_ID);
  const controls = page.getByTestId('bot-controls');
  const start = controls.getByRole('button', { name: msg('bot.start') });
  await start.click();
  await expect(controls.getByRole('button', { name: msg('bot.connecting') })).toBeVisible();

  await dashboard.selectAccount(LIVE_ID);
  await expect(start).toBeEnabled();

  const answered = page.waitForResponse((r) => r.url().includes('/api/start'));
  release();
  await answered;
  await expect(start).toBeEnabled();
  // Die Aktivitätszeile nennt den Fehler von A weiter; gemeint ist der Fehlerkasten der Steuerleiste
  await expect(controls.getByText('MT5 kapalı')).toBeHidden();

  // Zurück bei A: sein Fehler steht dort
  await dashboard.selectAccount(DEMO_ID);
  await expect(controls.getByText('MT5 kapalı')).toBeVisible();
});

test('A’ya geri dönünce süren başlatma hâlâ beklemede görünür', { tag: '@BOT-09' }, async ({ page, dashboard }) => {
  const release = await holdStart(page);
  await dashboard.open(DEMO_ID);
  const controls = page.getByTestId('bot-controls');
  await controls.getByRole('button', { name: msg('bot.start') }).click();
  await dashboard.selectAccount(LIVE_ID);
  await expect(controls.getByRole('button', { name: msg('bot.start') })).toBeEnabled();
  await dashboard.selectAccount(DEMO_ID);
  await expect(controls.getByRole('button', { name: msg('bot.connecting') })).toBeDisabled();
  release();
});
