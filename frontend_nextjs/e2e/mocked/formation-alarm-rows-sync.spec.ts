/**
 * Produktzeilen und Favoriten-Schalter des Formationsalarms folgen dem Benutzer (1208-A1): sie liegen im Worker unter dem
 * user_prefs-Schlüssel formation_alarm_rows, nicht mehr im Browser. Wert je Konto: `{ fav?, rows?: { Produkt: Bitmaske } }`,
 * Bits: Takip 1, Zorunlu şartlar 2, Hedef 4, Bildirim 8, Ses 16.
 * FRM-52 Alarm-Matrix
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const KEY = 'grid-robot-formation-alarm';
const BACKUP = 'grid-robot-formation-alarm-rows-backup';
const PREF = 'formation_alarm_rows';
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
const local = (page: Page, key = KEY) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
const onWorker = (worker: MockWorker) => worker.userPrefs.admin?.[PREF];
const puts = (worker: MockWorker) => worker.callsTo('PUT', /\/api\/me\/prefs\/formation_alarm_rows/);
/**
 * Warten auf einen Weg über den Mock-Worker (GET /me/prefs, PUT, danach das Aufräumen im Browser). Der Mock läuft im
 * Prozess des Tests: unter Last (CI, mehrere Worker) antwortet er erst nach Sekunden. Gemessen 1208-A2: bis 13 s vom
 * Laden bis zum Aufräumen, PUT allein bis 9 s. Die 7 s der Vorgabe reichen dafür nicht; die Prüfung selbst bleibt gleich.
 */
const ROUND_TRIP = { timeout: 20_000 };

function setup(worker: MockWorker) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.favorites[DEMO_ID] = ['EURUSD', 'GBPJPY'];
}

/** Alter Browser-Eintrag, nur beim ersten Laden dieses Tabs */
const seed = (page: Page, value: Record<string, unknown>) =>
  page.addInitScript(([key, json]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem(key, json);
  }, [KEY, JSON.stringify(value)] as const);

async function openMatrix(page: Page) {
  await expect(page.getByTestId('formation-alarm')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('formation-alarm').click();
  await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
}

const favoritesSwitch = (page: Page) => page.getByRole('switch', { name: msg('formation.alarm.favorites') });

test.describe('FRM-52 Zeilen im Worker', () => {
  test('Eine Produktzeile und der Favoriten-Schalter gehen in den Worker und kommen mit leerem Browser zurück', { tag: '@FRM-52' }, async ({ page, worker }) => {
    test.slow();
    setup(worker);
    await page.goto(URL);
    await openMatrix(page);
    await favoritesSwitch(page).click();
    await page.getByTestId('alarm-cell-EURUSD-sound').click();
    // Start ist die Zeile Favoriten (Zorunlu şartlar 2 + Hedef 4), dazu Ses 16
    await expect.poll(() => onWorker(worker), ROUND_TRIP).toEqual({ [DEMO_ID]: { fav: true, rows: { EURUSD: 22 } } });
    const stored = await local(page);
    expect(stored?.enabled).toBeUndefined();
    expect(stored?.rules).toBeUndefined();
    expect(stored?.favoritesEnabled).toBeUndefined();

    // Anderes Gerät: nichts im Browser
    await page.evaluate(() => localStorage.removeItem('grid-robot-formation-alarm'));
    await page.reload();
    await openMatrix(page);
    await expect(page.getByTestId('alarm-row-EURUSD')).toHaveAttribute('data-own', 'true');
    await expect(page.getByTestId('alarm-cell-EURUSD-sound')).toHaveAttribute('aria-checked', 'true');
    await expect(favoritesSwitch(page)).toBeChecked();

    // ↺ entfernt die Zeile auch im Worker
    await page.getByTestId('formation-alarm-extra-EURUSD').click();
    await expect.poll(() => onWorker(worker), ROUND_TRIP).toEqual({ [DEMO_ID]: { fav: true } });
  });

  test('Alte Browser-Zeilen werden einmal hochgeladen und aus dem Browser entfernt; eine Zeile ohne Regel erbt die Zeile Favoriten', { tag: '@FRM-52' }, async ({ page, worker }) => {
    test.slow();
    setup(worker);
    await seed(page, {
      enabled: [`${DEMO_ID}|US30`, `${DEMO_ID}|XAUUSD`],
      rules: { [`${DEMO_ID}|US30`]: { events: { watch: true, valid: true, target: false }, system: true, sound: false } },
      favoritesEnabled: [DEMO_ID],
      account: DEMO_ID,
    });
    await page.goto(URL);
    await expect.poll(() => onWorker(worker), ROUND_TRIP).toEqual({ [DEMO_ID]: { fav: true, rows: { US30: 11, XAUUSD: 6 } } });
    await expect.poll(async () => (await local(page))?.enabled, ROUND_TRIP).toBeUndefined();
    const rest = await local(page);
    expect(rest.rules).toBeUndefined();
    expect(rest.favoritesEnabled).toBeUndefined();
    expect(rest.account).toBe(DEMO_ID);
    await openMatrix(page);
    await expect(page.getByTestId('alarm-cell-US30-watch')).toHaveAttribute('aria-checked', 'true');
    expect(puts(worker)).toHaveLength(1);
  });

  test('Der Worker gewinnt: ein zweites Gerät mit alten Zeilen schreibt nichts und sichert sie im Browser', { tag: '@FRM-52' }, async ({ page, worker }) => {
    test.slow();
    setup(worker);
    worker.userPrefs.admin = { [PREF]: { [DEMO_ID]: { rows: { US30: 4 } } } };
    await seed(page, { enabled: [`${DEMO_ID}|XAUUSD`], favoritesEnabled: [DEMO_ID] });
    await page.goto(URL);
    await openMatrix(page);
    await expect(page.getByTestId('alarm-row-US30')).toBeVisible();
    await expect(page.getByTestId('alarm-row-XAUUSD')).toHaveCount(0);
    await expect(favoritesSwitch(page)).not.toBeChecked();
    await expect.poll(async () => (await local(page))?.enabled, ROUND_TRIP).toBeUndefined();
    expect(await local(page, BACKUP)).toEqual({ [DEMO_ID]: { fav: true, rows: { XAUUSD: 6 } } });
    expect(puts(worker)).toHaveLength(0);
  });

  test('Ein leerer Browser legt im Worker nichts an: das Gerät mit Zeilen kann sie noch hochladen', { tag: '@FRM-52' }, async ({ page, worker }) => {
    test.slow();
    setup(worker);
    await seed(page, { enabled: [], rules: {}, favoritesEnabled: [], account: DEMO_ID });
    await page.goto(URL);
    await openMatrix(page);
    await expect(page.getByTestId('alarm-row-EURUSD')).toBeVisible();
    await page.waitForTimeout(500);
    expect(puts(worker)).toHaveLength(0);
    expect(onWorker(worker)).toBeUndefined();
  });

  test('Zeilen eines anderen Benutzers in diesem Browser werden weder hochgeladen noch gelöscht', { tag: '@FRM-52' }, async ({ page, worker }) => {
    test.slow();
    setup(worker);
    await seed(page, { enabled: [`${DEMO_ID}|US30`], favoritesEnabled: [DEMO_ID] });
    await page.addInitScript(() => {
      if (!localStorage.getItem('grid-robot-chart-prefs-owner')) localStorage.setItem('grid-robot-chart-prefs-owner', 'u_other');
    });
    await page.goto(URL);
    await openMatrix(page);
    await expect(page.getByTestId('alarm-row-EURUSD')).toBeVisible();
    await expect(page.getByTestId('alarm-row-US30')).toHaveCount(0);
    // Zweites Laden: der Besitzer des Browser-Speichers ist jetzt der Angemeldete, die Zeilen gehören weiter dem anderen
    await page.reload();
    await openMatrix(page);
    await expect(page.getByTestId('alarm-row-EURUSD')).toBeVisible();
    await expect(page.getByTestId('alarm-row-US30')).toHaveCount(0);
    expect((await local(page))?.enabled).toEqual([`${DEMO_ID}|US30`]);
    expect(puts(worker)).toHaveLength(0);
  });

  test('Der Besitzer der alten Zeilen lädt sie hoch, auch nachdem ein anderer diesen Browser benutzt hat', { tag: '@FRM-52' }, async ({ page, worker }) => {
    test.slow();
    setup(worker);
    await seed(page, { enabled: [`${DEMO_ID}|US30`] });
    await page.addInitScript(() => {
      localStorage.setItem('grid-robot-chart-prefs-owner', 'u_other');
      localStorage.setItem('grid-robot-formation-alarm-rows-owner', 'admin');
    });
    await page.goto(URL);
    await expect.poll(() => onWorker(worker), ROUND_TRIP).toEqual({ [DEMO_ID]: { rows: { US30: 6 } } });
  });

  test('Vor dem Lesen aus dem Worker wird keine Zeile geschrieben', { tag: '@FRM-52' }, async ({ page, worker }) => {
    test.slow();
    setup(worker);
    worker.userPrefs.admin = { [PREF]: { [DEMO_ID]: { rows: { US30: 4 } } } };
    // Der Klick muss vor dem Ende des Lesens liegen: unter Last braucht openMatrix allein mehr als 6 s (1208-A2).
    // Unter PUT_TIMEOUT_MS (15 s) des Lesens bleiben, sonst bricht die App das Lesen ab und versucht es erneut.
    worker.userPrefsGetDelayMs = 12_000;
    await page.goto(URL);
    await openMatrix(page);
    await page.getByTestId('alarm-cell-EURUSD-sound').click();
    await expect(page.getByText(msg('prefs.toast.notloaded'))).toBeVisible();
    await expect(page.getByTestId('alarm-row-US30')).toBeVisible({ timeout: 35_000 });
    expect(puts(worker)).toHaveLength(0);
    expect(onWorker(worker)).toEqual({ [DEMO_ID]: { rows: { US30: 4 } } });
  });
});
