/**
 * `test` mit gemocktem Worker. Jeder Test bekommt einen eigenen MockWorker (frische Daten),
 * der vor dem ersten Seitenaufruf installiert ist.
 *
 *   test('…', { tag: '@ZON-05' }, async ({ page, worker, dashboard }) => { … })
 *
 * Sprache der Oberfläche: Standard `tr` (= Standardsprache der App, kein Eintrag nötig). Andere Sprache je
 * Datei/Block mit `test.use({ appLocale: 'de' })`. Der Wert landet vor dem ersten Seitenaufruf im localStorage,
 * überschreibt aber keine Auswahl, die ein Test selbst getroffen hat (Reload behält sie).
 */
import { test as base, expect } from '@playwright/test';
import { Dashboard, openSetup } from './dashboard';
import { MockWorker, setFakeNow } from './mock-worker';
import { SESSION_OPENED_KEY } from '../../src/lib/firstOpen';

export { expect, Dashboard, openSetup };
export * from './data';
export type { MockWorker };

// Fixture-Callback heißt `provide` statt `use`: sonst hält react-hooks/rules-of-hooks ihn für React.use
/** 1218-A1: `auto` presses the search button of the formation row at once (most tests need the search); `manual` leaves it to the test (FRM-48) */
export type FormationAsk = 'auto' | 'manual';

export type AppLocale = 'tr' | 'en' | 'de';

export const LOCALE_STORAGE_KEY = 'grid-robot-locale';

export const test = base.extend<{ worker: MockWorker; dashboard: Dashboard; appLocale: AppLocale; fakeNow: string | null; formationAsk: FormationAsk; firstOpen: boolean }>({
  // UI-35: `false` = the tab counts as already opened, so `/` stays the dashboard (most tests open `/`); `true` = a fresh tab (redirect to /chart)
  firstOpen: [false, { option: true }],
  formationAsk: ['auto', { option: true }],
  appLocale: ['tr', { option: true }],
  // Feste Uhr (ISO) für Tests, deren Mock-Kerzen von der Uhrzeit abhängen (Sinuskurve in MockWorker.rates); null = echte Uhr
  fakeNow: [null, { option: true }],
  page: async ({ page, appLocale, fakeNow, formationAsk, firstOpen }, provide) => {
    setFakeNow(fakeNow);
    if (!firstOpen) await page.addInitScript((key) => sessionStorage.setItem(key, '1'), SESSION_OPENED_KEY);
    if (formationAsk === 'auto') {
      // 1218-A1: a search starts by hand; this observer presses the search button of the formation row once the chart is there (once per symbol and timeframe)
      await page.addInitScript(() => {
        const pressed = new Set<string>();
        const press = () => {
          const button = document.querySelector<HTMLButtonElement>('[data-testid="formation-scan"]');
          const key = `${location.search}`;
          if (!button || pressed.has(key)) return;
          pressed.add(key);
          button.click();
        };
        // The favorites are searched by hand since 1218-A1; most tests need their results: the e2e build searches all favorites by itself (OneChart, flag below)
        (window as unknown as { __e2eScanFavorites?: boolean }).__e2eScanFavorites = true;
        new MutationObserver(press).observe(document, { childList: true, subtree: true });
      });
    }
    if (appLocale !== 'tr') {
      await page.addInitScript(
        ([key, locale]) => {
          if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ state: { locale }, version: 0 }));
        },
        [LOCALE_STORAGE_KEY, appLocale],
      );
    }
    const clock = fakeNow ?? process.env.E2E_FAKE_NOW;
    if (clock) await page.clock.install({ time: new Date(clock) });
    await provide(page);
    setFakeNow(null);
  },
  worker: async ({ page }, provide) => {
    const worker = new MockWorker();
    await worker.install(page);
    await provide(worker);
    // Jede Worker-Anfrage muss den API-Schlüssel senden, und der Mock muss sie kennen
    expect(worker.unauthorized, 'Worker-Aufrufe ohne X-API-Key').toEqual([]);
    expect(worker.unhandled, 'Worker-Endpunkte, die der Mock nicht kennt').toEqual([]);
    expect(worker.zonesPayloads, 'Einstellungen mit ZONES gespeichert (ZON-19: nur SYMBOLS)').toEqual([]);
  },
  dashboard: async ({ page, worker, appLocale }, provide) => {
    void worker; // stellt sicher, dass der Mock vor dem ersten Seitenaufruf installiert ist
    await provide(new Dashboard(page, appLocale));
  },
});
