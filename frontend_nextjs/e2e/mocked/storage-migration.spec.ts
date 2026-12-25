/**
 * UI-41: die alten Browser-Schlüssel `grid-robot-…` ziehen einmal nach `chartfo-…` um (localStorage und sessionStorage).
 * Nur dieser Test nennt das alte Präfix. Die App-Skripte sind meist gesperrt: dann läuft nur, was inline im <head> steht,
 * und kein Store schreibt dazwischen. Alle Werte sind erfunden.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test';

const APP_SCRIPTS = /\/_next\/static\/.*\.js/;

type Entries = Record<string, string>;

/** Vor dem ersten Laden dieses Tabs schreiben, bei Reload nicht noch einmal. */
async function seedOnce(page: Page, local: Entries, session: Entries = {}) {
  await page.addInitScript(
    ([l, s]) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      sessionStorage.setItem('e2e-seeded', '1');
      for (const [k, v] of Object.entries(l)) localStorage.setItem(k, v);
      for (const [k, v] of Object.entries(s)) sessionStorage.setItem(k, v);
    },
    [local, session] as const,
  );
}

/** setItem wirft für diesen Schlüssel: `times`-mal (Speicher voll). */
async function failWrites(page: Page, key: string, times: number) {
  await page.addInitScript(
    ([target, max]) => {
      const original = Storage.prototype.setItem;
      let failed = 0;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === target && failed++ < max) throw new DOMException('full', 'QuotaExceededError');
        original.call(this, k, v);
      };
    },
    [key, times] as const,
  );
}

const read = (page: Page, keys: string[], area: 'localStorage' | 'sessionStorage' = 'localStorage') =>
  page.evaluate(([k, a]) => Object.fromEntries((k as string[]).map((key) => [key, window[a as 'localStorage'].getItem(key)])), [keys, area] as const);

async function openWithoutApp(page: Page) {
  await page.route(APP_SCRIPTS, (route) => route.abort());
  await page.goto('/');
}

test.describe('UI-41 Umzug der Browser-Schlüssel', { tag: '@UI-41' }, () => {
  test('Verbindung, Thema und Sprache sind vor dem ersten Zeichnen umgezogen', async ({ page }) => {
    const connection = JSON.stringify({ state: { baseUrl: 'https://worker.invalid', apiKey: 'erfunden' }, version: 0 });
    const theme = JSON.stringify({ state: { theme: 'light' }, version: 0 });
    const locale = JSON.stringify({ state: { locale: 'de' }, version: 0 });
    await seedOnce(page, { 'grid-robot-connection': connection, 'grid-robot-theme': theme, 'grid-robot-locale': locale });
    await openWithoutApp(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/);
    expect(await read(page, ['chartfo-connection', 'chartfo-theme', 'chartfo-locale', 'grid-robot-connection', 'grid-robot-theme', 'grid-robot-locale'])).toEqual({
      'chartfo-connection': connection,
      'chartfo-theme': theme,
      'chartfo-locale': locale,
      'grid-robot-connection': null,
      'grid-robot-theme': null,
      'grid-robot-locale': null,
    });
  });

  test('die App liest den umgezogenen Eintrag', async ({ page }) => {
    const disconnected = JSON.stringify({ state: { baseUrl: '', apiKey: '' }, version: 0 });
    await seedOnce(page, { 'grid-robot-connection': disconnected });
    await page.goto('/');
    // Ohne Eintrag wäre die Seite über den Startwert des Builds verbunden: der alte „getrennt"-Stand gilt also weiter
    await expect(page.getByTestId('connection-gate')).toBeVisible();
    expect(await read(page, ['chartfo-connection', 'grid-robot-connection'])).toEqual({ 'chartfo-connection': disconnected, 'grid-robot-connection': null });
  });

  test('ein vorhandener neuer Eintrag gewinnt, Bilder und sessionStorage ziehen mit, fremde Schlüssel bleiben', async ({ page }) => {
    const image = 'grid-robot-chart-workspaces-v1-image-abc123';
    const foreign = { 'grid-robotx': 'a', 'mein-grid-robot-x': 'b', 'grid-e2e-test': 'c' };
    await seedOnce(
      page,
      { 'grid-robot-test-a': 'alt', 'chartfo-test-a': 'neu', [image]: 'data:image/png;base64,AAAA', ...foreign },
      { 'grid-robot-test-s': 'sitzung' },
    );
    await openWithoutApp(page);
    expect(await read(page, ['chartfo-test-a', 'grid-robot-test-a', 'chartfo-chart-workspaces-v1-image-abc123', image, ...Object.keys(foreign)])).toEqual({
      'chartfo-test-a': 'neu',
      'grid-robot-test-a': null,
      'chartfo-chart-workspaces-v1-image-abc123': 'data:image/png;base64,AAAA',
      [image]: null,
      ...foreign,
    });
    expect(await read(page, ['chartfo-test-s', 'grid-robot-test-s'], 'sessionStorage')).toEqual({ 'chartfo-test-s': 'sitzung', 'grid-robot-test-s': null });
  });

  test('ein gelöschter Eintrag kommt beim nächsten Laden nicht zurück', async ({ page }) => {
    await seedOnce(page, { 'grid-robot-test-a': 'alt' });
    await openWithoutApp(page);
    expect(await read(page, ['chartfo-test-a'])).toEqual({ 'chartfo-test-a': 'alt' });
    await page.evaluate(() => localStorage.removeItem('chartfo-test-a'));
    await page.reload();
    expect(await read(page, ['chartfo-test-a', 'grid-robot-test-a'])).toEqual({ 'chartfo-test-a': null, 'grid-robot-test-a': null });
  });

  test('scheitert das Schreiben, bleibt der alte Wert und die anderen ziehen um', async ({ page }) => {
    await seedOnce(page, { 'grid-robot-test-a': 'eins', 'grid-robot-test-b': 'zwei', 'grid-robot-test-c': 'drei' });
    await failWrites(page, 'chartfo-test-b', Number.MAX_SAFE_INTEGER);
    await openWithoutApp(page);
    expect(await read(page, ['chartfo-test-a', 'chartfo-test-b', 'chartfo-test-c', 'grid-robot-test-a', 'grid-robot-test-b', 'grid-robot-test-c'])).toEqual({
      'chartfo-test-a': 'eins',
      'chartfo-test-b': null,
      'chartfo-test-c': 'drei',
      'grid-robot-test-a': null,
      'grid-robot-test-b': 'zwei',
      'grid-robot-test-c': null,
    });
  });

  test('passen alt und neu nicht zugleich hinein, wird erst gelöscht und dann geschrieben', async ({ page }) => {
    await seedOnce(page, { 'grid-robot-test-a': 'gross' });
    await failWrites(page, 'chartfo-test-a', 1);
    await openWithoutApp(page);
    expect(await read(page, ['chartfo-test-a', 'grid-robot-test-a'])).toEqual({ 'chartfo-test-a': 'gross', 'grid-robot-test-a': null });
  });
});
