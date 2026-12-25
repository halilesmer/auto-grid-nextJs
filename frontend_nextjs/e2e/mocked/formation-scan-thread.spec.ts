/**
 * FRM-30 (1225-A3.4): die Suche der Alarm-Produkte rechnet im Web Worker, nicht im Hauptthread der Seite.
 * Vorher blockierte jedes Produkt die Seite, auch auf der Kontowahl und auf Seiten ohne Chart: Klicks warteten.
 */
import type { Page } from '@playwright/test';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';

const PRODUCTS = ['EURUSD', 'XAUUSD'];
type Probe = Window & { __scans: string[] };

/** Merkt sich, welche Produkte an einen Web Worker gehen */
async function open(page: Page, worker: MockWorker) {
  const end = Math.floor(Date.now() / 86_400_000) * 86_400;
  const rows = (step: number) => Array.from({ length: 200 }, (_, i) => {
    const o = 1.1 + Math.sin(i / 9) * 0.01;
    const c = 1.1 + Math.sin((i + 1) / 9) * 0.01;
    return [end - (200 - i) * step, o, Math.max(o, c) + 0.0005, Math.min(o, c) - 0.0005, c];
  });
  worker.state.ratesSeries = { D1: rows(86_400), H4: rows(14_400), H1: rows(3600), M15: rows(900) };
  await page.addInitScript(([id, symbols]) => {
    localStorage.setItem('grid-robot-formation-alarm', JSON.stringify({ enabled: symbols.map((s) => `${id}|${s}`), rules: {}, favoritesEnabled: [], account: id }));
    const probe = window as unknown as Probe;
    probe.__scans = [];
    const post = Worker.prototype.postMessage as (this: Worker, message: unknown, options?: unknown) => void;
    Worker.prototype.postMessage = function (this: Worker, message: unknown, options?: unknown) {
      const symbol = (message as { symbol?: unknown } | null)?.symbol;
      if (typeof symbol === 'string') probe.__scans.push(symbol);
      return post.call(this, message, options);
    } as typeof Worker.prototype.postMessage;
  }, [DEMO_ID, PRODUCTS] as const);
  await page.goto('/chart');
}

test('Auf der Kontowahl rechnet die Alarm-Suche im Web Worker, jedes Produkt einmal', { tag: '@FRM-30' }, async ({ page, worker }) => {
  await open(page, worker);
  await expect(page.getByTestId('account-picker')).toBeVisible();
  await expect.poll(() => page.evaluate(() => [...(window as unknown as Probe).__scans].sort()), { timeout: 20_000 }).toEqual([...PRODUCTS].sort());
});
