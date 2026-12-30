import { defineConfig, devices } from '@playwright/test';
import { E2E_API_KEY, E2E_PORT, MOCK_API } from './e2e/fixtures/env';
import { removeNewerNodeGlobals } from './e2e/fixtures/node-globals';
import { SCAN_HEAVY_GLOBS, SCAN_LATE_GLOBS } from './e2e/fixtures/scan-heavy';

// Tests ohne Browser laufen auf jedem Node wie in CI (Node 22, ohne `localStorage`), SYS-24. Jeder Worker-Prozess lädt diese Datei vor der ersten Testdatei
removeNewerNodeGlobals();

/**
 * Oberflächentests (Funktionskatalog docs/features/features.yaml, Ebenen „e2e“ und „live“).
 *
 * Projekt `mocked` (Standard): Produktions-Build gegen einen gemockten Worker
 * (e2e/fixtures/mock-worker.ts), kein VPS, kein MT5.
 *
 * Projekt `live-demo` (nur mit E2E_LIVE=1): Produktions-Build mit frontend_nextjs/.env.local,
 * also gegen den echten Worker auf dem VPS und das DEMO-Testkonto aus hooks/test-account.local.md.
 * Nur lesend; Handelstests (e2e/live/trading.spec.ts) laufen zusätzlich nur mit E2E_LIVE_DEMO=1.
 * Mit E2E_LIVE_BASE_URL (z. B. http://localhost:3000) wird ein laufender Dev-Server benutzt.
 *
 * Jeder Test trägt die Feature-ID als Tag (z. B. `@ZON-05`), daraus erzeugt
 * scripts/features/update_checklist.py die Checkliste.
 *
 *   npm run test:e2e                      alle gemockten Tests
 *   npm run test:live                     Live-Tests (nur lesend)
 *   npx playwright test --grep @ZON      nur eine Kategorie
 *   npx playwright test --ui             interaktiv
 *
 * Port: lokal aus dem Checkout-Pfad abgeleitet (3300–3999, je Worktree ein anderer),
 * in CI 3100, ein gesetztes E2E_PORT gewinnt (e2e/fixtures/env.ts, SYS-10). Ist der Port
 * belegt, bricht Playwright ab; einen eigenen laufenden Server nimmt es nur mit E2E_REUSE=1.
 *
 * Builds landen in .next-e2e bzw. .next-live (NEXT_DIST_DIR), damit sie neben
 * `npm run dev:frontend` laufen können.
 */
/** Wiederholungen eines fehlgeschlagenen Tests in CI und im Vorab-Check; die einzige Stelle für die Zahl. */
const CI_RETRIES = 1;
const LIVE = process.env.E2E_LIVE === '1';
const LIVE_PORT = Number(process.env.E2E_LIVE_PORT || 3200);
const LIVE_BASE_URL = process.env.E2E_LIVE_BASE_URL;

const mockedServer = {
  command: `npx next build && npx next start -p ${E2E_PORT}`,
  url: `http://localhost:${E2E_PORT}`,
  env: {
    NEXT_DIST_DIR: '.next-e2e',
    NEXT_PUBLIC_API_URL: MOCK_API,
    NEXT_PUBLIC_WORKER_API_KEY: E2E_API_KEY,
    // Schalter nur für den mocked e2e build: Tests der Handelsblock-Darstellung schalten die AB=CD-Einstiegsregel aus (src/lib/formation/entryRuleSwitch.ts)
    NEXT_PUBLIC_E2E_SWITCHES: '1',
    // Mocked tests must not inherit a developer's real VPS SSH configuration.
    VPS_SSH_HOST: '',
    NEXT_TELEMETRY_DISABLED: '1',
  },
};

// NEXT_PUBLIC_* kommen hier bewusst aus .env.local (Next lädt sie beim Build selbst)
const liveServer = {
  command: `npx next build && npx next start -p ${LIVE_PORT}`,
  url: `http://localhost:${LIVE_PORT}`,
  env: { NEXT_DIST_DIR: '.next-live', NEXT_TELEMETRY_DISABLED: '1' },
};

const server = LIVE ? liveServer : mockedServer;

/**
 * Lokale Worker (SYS-11): E2E_WORKERS, sonst 3 statt der Hälfte der Kerne. Auf dem 8-Kern-Mac
 * laufen oft mehrere Sitzungen; mehr Browser machen den Lauf nicht schneller, nur die Zeitlimits
 * knapper (Messung: docs/journal/2026-11-05-heavy-run-lock.md). CI bleibt bei Playwrights Standard.
 */
const LOCAL_WORKERS = Number(process.env.E2E_WORKERS) || 3;
function resolveWorkers(): number | undefined {
  if (LIVE) return 1;
  if (process.env.CI) return undefined;
  return LOCAL_WORKERS;
}
const workers = resolveWorkers();

export default defineConfig({
  testDir: './e2e',
  fullyParallel: !LIVE,
  // Live: nacheinander, damit der VPS/Tunnel nicht mit parallelen Browsern belastet wird
  workers,
  forbidOnly: !!process.env.CI,
  // Eine Wiederholung in CI und in scripts/features/precheck.sh (setzt E2E_PRECHECK=1); sonst keine,
  // damit run.sh und ein Lauf von Hand einen oynak-Test sofort zeigen (1116-A8.4).
  retries: process.env.CI || process.env.E2E_PRECHECK === '1' ? CI_RETRIES : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: LIVE ? 90_000 : 30_000,
  expect: { timeout: LIVE ? 20_000 : 7_000 },
  use: {
    baseURL: LIVE ? (LIVE_BASE_URL ?? server.url) : server.url,
    trace: 'retain-on-failure',
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    // Service Worker würden Anfragen an page.route vorbei leiten; UI-03 schaltet sie gezielt ein
    serviceWorkers: 'block',
  },
  projects: LIVE
    ? [{ name: 'live-demo', testDir: './e2e/live', use: { ...devices['Desktop Chrome'] } }]
    : [
        // Ağır formasyon taraması (SYS-22, 1206-A16): diese Dateien warten auf eine Suche, die in CI 3–7 s dauert. Zwei
        // gleichzeitige Suchen auf einem Runner (2 Kerne) machen beide langsamer, und das 7-s-Warten läuft ab. Darum ein
        // Worker für dieses Projekt; alle anderen Tests laufen parallel weiter. --shard teilt die Tests in Projektreihenfolge:
        // mocked-scan zuerst legt die schweren Tests an den Anfang von Shard 1, die Kette läuft dort von Beginn an, und der
        // zweite Worker nimmt die übrigen Tests. mocked-late (schwere Suche ohne Warten) zuletzt, damit dessen Suchen nicht
        // neben der Kette laufen (Messung: e2e/fixtures/scan-heavy.ts).
        { name: 'mocked-scan', testDir: './e2e/mocked', testMatch: SCAN_HEAVY_GLOBS, workers: 1, use: { ...devices['Desktop Chrome'] } },
        { name: 'mocked', testDir: './e2e/mocked', testIgnore: [...SCAN_HEAVY_GLOBS, ...SCAN_LATE_GLOBS], use: { ...devices['Desktop Chrome'] } },
        { name: 'mocked-late', testDir: './e2e/mocked', testMatch: SCAN_LATE_GLOBS, use: { ...devices['Desktop Chrome'] } },
      ],
  webServer:
    LIVE && LIVE_BASE_URL
      ? undefined
      : {
          ...server,
          // Nie einen fremden Server weiterverwenden (anderer Worktree = anderer Build, SYS-10).
          // Nur für einen von Hand gestarteten Server im Dev-Loop: E2E_REUSE=1.
          reuseExistingServer: process.env.E2E_REUSE === '1',
          timeout: 240_000,
          stdout: 'ignore',
          stderr: 'pipe',
        },
});
