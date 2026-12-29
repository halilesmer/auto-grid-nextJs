/**
 * FRM-89 (Entwurf 1228-A7): die Schrittliste im verbundenen Telegram-Reiter. Ein Test je Zustand der Liste.
 */
import type { Page } from '@playwright/test';
import { parseRows } from '../../src/lib/formation/alarmRows';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, LIVE_ID, expect, test, type MockWorker } from '../fixtures/test';

const TAG = { tag: '@FRM-89' };
/** Masken der Produktzeile (alarmRows.ts): valid 2, target 4, Zeiteinheiten aus 32–256, Telegram 512 */
const ROW = 6;
const ROW_DEAD = ROW + 32 + 64 + 128 + 256;
const ROW_TG = ROW + 512;

interface Seed {
  prefs?: Record<string, unknown>;
  rows?: Record<string, { fav?: true; rows?: Record<string, number> }>;
  favorites?: string[];
  single?: boolean;
}

function seed(worker: MockWorker, { prefs = {}, rows, favorites = [], single = true }: Seed = {}) {
  worker.telegram.configured = true;
  worker.telegram.linked = true;
  if (single) worker.state.accounts = worker.state.accounts.slice(0, 1);
  worker.state.favorites[DEMO_ID] = favorites;
  worker.userPrefs.admin = { formation_alarm: prefs, ...(rows ? { formation_alarm_rows: rows } : {}) };
}

const stored = (worker: MockWorker) => parseRows(worker.userPrefs.admin?.formation_alarm_rows);
const prefs = (worker: MockWorker) => worker.userPrefs.admin?.formation_alarm as { telegram?: boolean; active?: boolean; system?: boolean } | undefined;

async function openTab(page: Page, path = '/') {
  await page.goto(path);
  await page.getByTestId('settings-open').click();
  await expect(page.getByTestId('settings-dialog')).toBeVisible();
  await page.getByTestId('settings-nav-notifications').click();
  await page.getByTestId('settings-tab-telegram').click();
  await expect(page.getByTestId('row-telegram-status')).toBeVisible();
}

/** Nur der Knopf des nächsten Schritts ist da */
async function expectStep(page: Page, n: 1 | 2 | 3) {
  for (const i of [1, 2, 3]) {
    let state = 'wait';
    if (i < n) state = 'done';
    else if (i === n) state = 'now';
    await expect(page.getByTestId(`telegram-step-${i}`)).toHaveAttribute('data-state', state);
  }
  await expect(page.getByTestId('row-telegram-status').getByRole('button')).not.toHaveCount(0);
}

test.describe('FRM-89 Telegram-Schrittliste', () => {
  test.beforeEach(async ({ page }) => {
    // Erlaubnis des Browsers „noch nicht gefragt“; jede Frage wird gezählt (1228-A7.1.4)
    await page.addInitScript(() => {
      const w = window as unknown as { __asked: number };
      w.__asked = 0;
      Object.defineProperty(Notification, 'permission', { get: () => 'default' });
      Notification.requestPermission = () => {
        w.__asked += 1;
        return Promise.resolve('default');
      };
    });
  });

  test('Kein Konto: „Hesap ekle“ öffnet das Kontoformular', TAG, async ({ page, worker }) => {
    seed(worker);
    worker.state.accounts = [];
    await openTab(page);
    await expectStep(page, 1);
    await expect(page.getByTestId('row-telegram-status')).toContainText(msg('sdlg.tg.account.none'));
    await page.getByTestId('telegram-add-account').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('sdlg.tg.account.add.hint'));
    await page.getByTestId('telegram-add-account').click();
    await expect(page.getByRole('dialog').filter({ hasText: msg('account.dialog.new') })).toBeVisible();
  });

  test('Zwei Konten ohne Wahl: ein Knopf je Konto; die Wahl gilt nur für den Alarm (1228-A7.1.3)', TAG, async ({ page, worker }) => {
    seed(worker, { single: false });
    await openTab(page);
    await expectStep(page, 1);
    await expect(page.getByTestId(`telegram-account-${LIVE_ID}`)).toBeVisible();
    await page.getByTestId(`telegram-account-${DEMO_ID}`).click();
    await expectStep(page, 2);
    await expect(page.getByTestId('telegram-step-1')).toContainText('E2E Demo');
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem('chartfo-formation-alarm') ?? '{}') as { account?: string });
    expect(local.account).toBe(DEMO_ID);
    // Die Kontowahl der App bleibt leer
    expect(new URL(page.url()).searchParams.get('account')).toBeNull();
    await page.getByRole('button', { name: msg('sdlg.close') }).click();
    await expect(page.getByText(msg('account.picker.title').split('{page}')[1]!.trim())).toBeVisible();
  });

  test('Alarm aus: „Alarmı aç“, gespeicherte Auswahl kommt zurück, dann ist die Liste fertig', TAG, async ({ page, worker }) => {
    seed(worker, { prefs: { active: false }, rows: { [DEMO_ID]: { rows: { XAUUSD: ROW_TG } } } });
    await openTab(page);
    await expectStep(page, 2);
    await expect(page.getByTestId('telegram-step-2')).toContainText(msg('sdlg.tg.product.off'));
    await expect(page.getByTestId('telegram-step-3')).toContainText(msg('sdlg.tg.tick.kept'));
    await page.getByTestId('telegram-alarm-on').click();
    await expect(page.getByTestId('telegram-ready')).toContainText(msg('sdlg.tg.on'));
    await expect.poll(() => prefs(worker)?.active).toBe(true);
  });

  test('Zwei Konten ohne Wahl, nur das zweite sendet: „Alarm tablosunu aç“ zeigt dessen Tabelle, die Kontowahl bleibt leer (1228-A7.1.9)', TAG, async ({ page, worker }) => {
    seed(worker, { single: false, rows: { [LIVE_ID]: { rows: { XAUUSD: ROW_TG } } } });
    await openTab(page);
    await expect(page.getByTestId('telegram-ready')).toContainText(msg('sdlg.tg.on'));
    await page.getByTestId('telegram-open-table').click();
    await expect(page.getByTestId('alarm-matrix')).toContainText('XAUUSD');
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem('chartfo-formation-alarm') ?? '{}') as { account?: string });
    expect(local.account).toBe(LIVE_ID);
    expect(new URL(page.url()).searchParams.get('account')).toBeNull();
  });

  test('Angehakt, aber hinter der Produktgrenze: Schritt 3 nennt die Grenze und öffnet die Tabelle', TAG, async ({ page, worker, dashboard }) => {
    // Das erste Konto füllt die 50 Plätze mit Zeilen ohne Häkchen
    const full = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`P${i}`, ROW]));
    seed(worker, { single: false, rows: { [DEMO_ID]: { rows: full }, [LIVE_ID]: { rows: { XAUUSD: ROW_TG } } } });
    await dashboard.open(LIVE_ID);
    await page.getByTestId('settings-open').click();
    await page.getByTestId('settings-nav-notifications').click();
    await page.getByTestId('settings-tab-telegram').click();
    await expectStep(page, 3);
    await expect(page.getByTestId('telegram-step-3')).toContainText(msg('sdlg.tg.tick.limit', { count: 50 }));
    await expect(page.getByTestId('telegram-tick-on')).toHaveCount(0);
    await page.getByTestId('telegram-open-table').click();
    await expect(page.getByTestId('alarm-matrix')).toContainText('XAUUSD');
  });

  test('Zeile ohne Zeiteinheit: „Alarm tablosunu aç“ schließt die Einstellungen und öffnet die Glocke auf den Einstellungen (1228-A7.1.5)', TAG, async ({ page, worker }) => {
    seed(worker, { rows: { [DEMO_ID]: { rows: { XAUUSD: ROW_DEAD } } } });
    await openTab(page);
    await expectStep(page, 2);
    await expect(page.getByTestId('telegram-step-2')).toContainText(msg('sdlg.tg.product.dead.tfs', { list: 'XAUUSD' }));
    await page.getByTestId('telegram-open-table').click();
    await expect(page.getByTestId('settings-dialog')).toBeHidden();
    await expect(page.getByTestId('alarm-matrix')).toBeVisible();
  });

  test('Favoriten an, Liste leer: „Ürün ekle“ sucht im Reiter und legt den Favoriten an', TAG, async ({ page, worker }) => {
    seed(worker, { rows: { [DEMO_ID]: { fav: true, rows: {} } } });
    await openTab(page);
    await expect(page.getByTestId('telegram-step-2')).toContainText(msg('sdlg.tg.product.emptyFavorites'));
    await page.getByTestId('telegram-add-product').click();
    await page.getByTestId('alarm-add-option-EURUSD').click();
    await expectStep(page, 3);
    await expect.poll(() => worker.state.favorites[DEMO_ID]).toEqual(['EURUSD']);
    await expect(page.getByTestId('telegram-step-2')).toContainText(msg('sdlg.tg.group.favorites', { count: 1 }));
  });

  test('Favoriten vorhanden, Zeile aus: Alarm an ohne Frage nach der Erlaubnis; die Meldung nennt Telegram als offen', TAG, async ({ page, worker }) => {
    seed(worker, { favorites: ['EURUSD', 'XAUUSD'] });
    await openTab(page);
    await expect(page.getByTestId('telegram-step-2')).toContainText(msg('sdlg.tg.product.favoritesOff', { count: 2 }));
    await page.getByTestId('telegram-favorites-on').click();
    await expectStep(page, 3);
    await expect(page.getByText(msg('formation.alarm.favorites.enabled'))).toBeVisible();
    await expect.poll(() => stored(worker).favoritesEnabled).toEqual([DEMO_ID]);
    expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(0);
    expect(prefs(worker)?.system ?? false).toBe(false);
  });

  test('Kein Produkt: hinzufügen, dann „Telegram’ı aç“ in allen Zeilen mit Alarm; die Liste wird zu einer Zeile', TAG, async ({ page, worker }) => {
    seed(worker);
    await openTab(page);
    await expect(page.getByTestId('telegram-step-2')).toContainText(msg('sdlg.tg.product.noProduct'));
    await page.getByTestId('telegram-add-product').click();
    await page.getByTestId('alarm-add-option-EURUSD').click();
    await expectStep(page, 3);
    await page.getByTestId('telegram-tick-on').click();
    await expect(page.getByTestId('telegram-ready')).toContainText(msg('sdlg.tg.sent', { list: 'EURUSD' }));
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|EURUSD`]?.telegram).toBe(true);
    // Die Zeile Favoriten ist aus: ihr Häkchen bleibt
    expect(prefs(worker)?.telegram ?? false).toBe(false);
  });

  test('Mit Telegram-Häkchen verspricht die Meldung „Alarm an“ die Telegram-Nachricht', TAG, async ({ page, worker }) => {
    seed(worker, { prefs: { telegram: true }, favorites: ['EURUSD'] });
    await openTab(page);
    await page.getByTestId('telegram-favorites-on').click();
    await expect(page.getByText(msg('formation.alarm.favorites.enabled.telegram'))).toBeVisible();
    await expect(page.getByTestId('telegram-ready')).toBeVisible();
  });

  test('Nur ein Teil geht an Telegram: die Zeile sagt welcher, ohne Warnung', TAG, async ({ page, worker }) => {
    seed(worker, { rows: { [DEMO_ID]: { fav: true, rows: { XAUUSD: ROW_TG } } }, favorites: ['EURUSD', 'GBPJPY'] });
    await openTab(page);
    const ready = page.getByTestId('telegram-ready');
    await expect(ready).toContainText(msg('sdlg.tg.sent', { list: 'XAUUSD' }));
    await expect(ready).toContainText(msg('sdlg.tg.rest', { list: msg('sdlg.tg.group.favorites', { count: 2 }) }));
  });

  test('Zwei Konten, nur das zweite sendet: „Mesajlar açık“ mit Kontoname; sind seine Favoriten nicht lesbar, „Yeniden dene“', TAG, async ({ page, worker }) => {
    seed(worker, { single: false, prefs: { telegram: true }, rows: { [LIVE_ID]: { fav: true, rows: {} } } });
    worker.state.favorites[LIVE_ID] = ['XAUUSD'];
    let broken = true;
    await page.route(`**/api/favorites/${LIVE_ID}`, (route) => (broken ? route.fulfill({ status: 500, json: { detail: 'x' } }) : route.fallback()));
    await openTab(page);
    await expect(page.getByTestId('telegram-unknown')).toBeVisible();
    broken = false;
    await page.getByTestId('telegram-list-retry').click();
    await expect(page.getByTestId('telegram-ready')).toContainText(`${msg('sdlg.tg.group.favorites', { count: 1 })} (E2E Live)`);
  });

  test('Gewähltes Konto anderswo gelöscht: die Liste bleibt nicht beim Laden hängen', TAG, async ({ page, worker, dashboard }) => {
    seed(worker, { single: false });
    await dashboard.open(LIVE_ID);
    worker.state.accounts = worker.state.accounts.filter((a) => String(a.login) !== LIVE_ID);
    await page.getByTestId('settings-open').click();
    await page.getByTestId('settings-nav-accounts').click();
    await expect(page.getByTestId('settings-dialog').getByText('E2E Live')).toHaveCount(0);
    await page.getByTestId('settings-nav-notifications').click();
    await page.getByTestId('settings-tab-telegram').click();
    await expectStep(page, 2);
  });

  test('Späteres Lesen der Einstellungen scheitert: nicht mehr „Mesajlar açık“, sondern „Yeniden dene“', TAG, async ({ page, worker }) => {
    seed(worker, { rows: { [DEMO_ID]: { rows: { XAUUSD: ROW_TG } } } });
    let broken = false;
    await page.route('**/api/me/prefs', (route) => (broken && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { detail: 'x' } }) : route.fallback()));
    await openTab(page);
    await expect(page.getByTestId('telegram-ready')).toBeVisible();
    // Verbindung fällt aus und kommt zurück: die Einstellungen werden neu gelesen (1115-A7.3), und dieses Lesen scheitert
    worker.overrides.set('GET /api/system/platform', { status: 401, body: { detail: 'Invalid or missing API key' } });
    const probed = page.waitForResponse((r) => r.url().includes('/api/system/platform') && r.status() === 401);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await probed;
    broken = true;
    worker.overrides.delete('GET /api/system/platform');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByTestId('telegram-unknown')).toBeVisible();
    await expect(page.getByTestId('telegram-ready')).toHaveCount(0);
  });

  for (const [name, active, serverOn, forms] of [
    ['Hauptschalter aus', false, true, undefined],
    ['Suche auf dem Server aus', true, false, undefined],
    ['Keine Formation gewählt', true, true, []],
  ] as const) {
    test(`${name}: die Meldung „Alarm an“ verspricht kein Telegram`, TAG, async ({ page, worker }) => {
      seed(worker, { prefs: { active, telegram: true, ...(forms ? { forms } : {}) } });
      worker.alarm.enabled = serverOn;
      await page.goto(`/?account=${DEMO_ID}`);
      await page.getByTestId('formation-alarm').click();
      await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
      await page.getByTestId('alarm-add').click();
      await page.getByTestId('alarm-add-menu-extras').click();
      await page.getByTestId('alarm-add-option-EURUSD').click();
      await expect(page.getByText(msg('formation.alarm.enabled', { symbol: 'EURUSD' }))).toBeVisible();
      await expect(page.getByText(msg('formation.alarm.enabled.telegram', { symbol: 'EURUSD' }))).toHaveCount(0);
    });
  }

  test('Vergangenheits-Ansicht des Charts: „Alarm tablosunu aç“ ist gesperrt und sagt warum', TAG, async ({ page, worker }) => {
    seed(worker, { rows: { [DEMO_ID]: { rows: { XAUUSD: ROW_TG } } } });
    await openTab(page, `/chart?account=${DEMO_ID}&at=2025-10-23T04:00`);
    const button = page.getByTestId('telegram-open-table');
    await expect(button).toBeDisabled();
    await button.hover({ force: true });
    await expect(page.getByRole('tooltip').filter({ hasText: msg('formation.alarm.menu.past.hint') })).toBeVisible();
  });

  test('Gewähltes Konto anderswo gelöscht, Favoriten leer: „Ürün ekle“ speichert beim übrigen Konto', TAG, async ({ page, worker, dashboard }) => {
    seed(worker, { single: false, rows: { [DEMO_ID]: { fav: true, rows: {} } } });
    await dashboard.open(LIVE_ID);
    worker.state.accounts = worker.state.accounts.filter((a) => String(a.login) !== LIVE_ID);
    await page.getByTestId('settings-open').click();
    await page.getByTestId('settings-nav-accounts').click();
    await expect(page.getByTestId('settings-dialog').getByText('E2E Live')).toHaveCount(0);
    await page.getByTestId('settings-nav-notifications').click();
    await page.getByTestId('settings-tab-telegram').click();
    await page.getByTestId('telegram-add-product').click();
    await page.getByTestId('alarm-add-option-EURUSD').click();
    await expect.poll(() => worker.state.favorites[DEMO_ID]).toEqual(['EURUSD']);
    await expectStep(page, 3);
  });

  test('Suche auf dem Server aus: kurze Warnung statt der Liste', TAG, async ({ page, worker }) => {
    seed(worker, { rows: { [DEMO_ID]: { rows: { XAUUSD: ROW_TG } } } });
    worker.alarm.enabled = false;
    await openTab(page);
    await expect(page.getByTestId('telegram-scan-off')).toContainText(msg('sdlg.tg.off.scan.title'));
    await expect(page.getByTestId('telegram-ready')).toHaveCount(0);
  });

  test('Einstellungen nicht lesbar: „Yeniden dene“, nie „Mesajlar açık“; der zweite Versuch gelingt', TAG, async ({ page, worker }) => {
    seed(worker, { rows: { [DEMO_ID]: { rows: { XAUUSD: ROW_TG } } } });
    let broken = true;
    await page.route('**/api/me/prefs', (route) => (broken && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { detail: 'x' } }) : route.fallback()));
    await openTab(page);
    await expect(page.getByTestId('telegram-unknown')).toContainText(msg('sdlg.tg.unknown'));
    await expect(page.getByText(msg('sdlg.tg.on'))).toHaveCount(0);
    broken = false;
    await page.getByTestId('telegram-list-retry').click();
    await expect(page.getByTestId('telegram-ready')).toBeVisible();
  });
});
