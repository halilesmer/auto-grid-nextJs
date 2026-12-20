/**
 * Telegram-Registerkarte, Telegram-Spalte der Alarm-Matrix und der Link `/chart?alarm=` (FRM-83, Plan 1219-A1 Phase 3b; Entwurf 1219-A3).
 */
import type { Page } from '@playwright/test';
import { parseRows } from '../../src/lib/formation/alarmRows';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const TAG = { tag: '@FRM-83' };
const rows = (worker: MockWorker) => parseRows(worker.userPrefs.admin?.formation_alarm_rows);

async function openTab(page: Page) {
  await page.getByTestId('settings-open').click();
  await expect(page.getByTestId('settings-dialog')).toBeVisible();
  await page.getByTestId('settings-nav-notifications').click();
  await page.getByTestId('settings-tab-telegram').click();
  await expect(page.getByTestId('settings-telegram')).toBeVisible();
}

test.describe('FRM-83 Telegram-Registerkarte', () => {
  test('Nicht eingerichtet: der Administrator sieht die Schritte, „Bağla“ ist gesperrt; Neu prüfen findet den Schlüssel', TAG, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('settings-telegram')).toHaveAttribute('data-state', 'off');
    await expect(page.getByTestId('telegram-off-steps')).toContainText(msg('sdlg.tg.off.step2'));
    await expect(page.getByTestId('telegram-link')).toBeDisabled();
    await page.getByTestId('telegram-link').locator('xpath=..').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('sdlg.tg.connect.off.hint'));
    worker.telegram.configured = true;
    await page.getByTestId('telegram-recheck').click();
    await expect(page.getByTestId('settings-telegram')).toHaveAttribute('data-state', 'unlinked');
    await expect(page.getByTestId('telegram-link')).toBeEnabled();
  });

  test('Bağlama: Code, Adresse, QR und Restzeit; der Start im Bot wird erkannt; Deneme mesajı; Bağlantıyı kaldır mit Bestätigung', TAG, async ({ page, worker, dashboard }) => {
    worker.telegram.configured = true;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('settings-telegram')).toHaveAttribute('data-state', 'unlinked');
    await page.getByTestId('telegram-link').click();
    await expect(page.getByTestId('settings-telegram')).toHaveAttribute('data-state', 'waiting');
    // Adresse (ohne Chat- oder Kontokennung), Knopf „in Telegram öffnen“, QR nur im Browser gezeichnet
    await expect(page.getByTestId('telegram-link-url')).toHaveText(`t.me/ornek_bot?start=${worker.telegram.codes[0]}`);
    await expect(page.getByTestId('telegram-open')).toHaveAttribute('href', `https://t.me/ornek_bot?start=${worker.telegram.codes[0]}`);
    await expect(page.getByTestId('telegram-qr')).toBeVisible();
    expect(await page.getByTestId('telegram-qr').locator('path').getAttribute('d')).toMatch(/^M\d+,\d+h1v1h-1z/);
    await expect(page.getByTestId('telegram-countdown')).toContainText(/\d:\d\d/);
    // Hinweise der Knöpfe (hooks/RULES.md §5)
    await page.getByTestId('telegram-new-code').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('sdlg.tg.newcode.hint'));
    // „Yeni kod“ macht den alten Code ungültig: der Worker kennt jetzt zwei
    await page.getByTestId('telegram-new-code').click();
    await expect.poll(() => worker.telegram.codes.length).toBe(2);
    await expect(page.getByTestId('telegram-link-url')).toHaveText(`t.me/ornek_bot?start=${worker.telegram.codes[1]}`);
    // Der Benutzer drückt im Bot auf Start: die Registerkarte fragt von selbst und zeigt „Bağlı“
    worker.telegram.linked = true;
    await expect(page.getByTestId('settings-telegram')).toHaveAttribute('data-state', 'linked', { timeout: 15_000 });
    await expect(page.getByTestId('telegram-linked')).toContainText('@ornek_bot');
    // Deneme mesajı
    await page.getByTestId('telegram-test').click();
    await expect(page.getByTestId('telegram-test-sent')).toBeVisible();
    expect(worker.telegram.tests).toBe(1);
    // Kaldırmak braucht eine Bestätigung; „Vazgeç“ lässt die Bindung
    await page.getByTestId('telegram-unlink').click();
    await page.getByRole('button', { name: msg('common.cancel') }).click();
    await expect(page.getByTestId('settings-telegram')).toHaveAttribute('data-state', 'linked');
    await page.getByTestId('telegram-unlink').click();
    const confirm = page.getByRole('dialog').filter({ hasText: msg('sdlg.tg.unlink.title') });
    await expect(confirm).toContainText(msg('sdlg.tg.unlink.text'));
    await confirm.getByRole('button', { name: msg('sdlg.tg.unlink') }).click();
    await expect(page.getByTestId('settings-telegram')).toHaveAttribute('data-state', 'unlinked');
    expect(worker.calls.filter((c) => c.method === 'DELETE' && c.path === '/api/me/telegram')).toHaveLength(1);
  });

  test('Der Bot ist blockiert: Zustand „Bağlantı koptu“ mit neuem Bağla-Knopf', TAG, async ({ page, worker, dashboard }) => {
    worker.telegram.configured = true;
    worker.telegram.linked = true;
    worker.telegram.blocked = true;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-lost')).toContainText(msg('sdlg.tg.lost.title'));
    await expect(page.getByTestId('telegram-link')).toBeEnabled();
  });

  test.describe('Code läuft ab (feste Uhr)', () => {
    test.use({ fakeNow: '2026-12-19T12:00:00Z' });
    test('Nach 10 Minuten bleibt die Karte, Adresse und QR verblassen, „Yeni kod“ steht vorn (A3.3)', TAG, async ({ page, worker, dashboard }) => {
      worker.telegram.configured = true;
      await dashboard.open(DEMO_ID);
      await openTab(page);
      await page.getByTestId('telegram-link').click();
      await expect(page.getByTestId('telegram-countdown')).toContainText('10:00');
      await page.clock.fastForward('09:30');
      await expect(page.getByTestId('telegram-countdown')).toContainText('0:30');
      await expect(page.getByTestId('telegram-waiting')).not.toHaveAttribute('data-expired', /.*/);
      await page.clock.fastForward('00:40');
      await expect(page.getByTestId('telegram-waiting')).toHaveAttribute('data-expired', 'true');
      await expect(page.getByTestId('telegram-countdown')).toContainText(msg('sdlg.tg.expired'));
      await expect(page.getByTestId('telegram-qr')).toHaveAttribute('data-dim', 'true');
      await expect(page.getByTestId('telegram-copy')).toBeDisabled();
      await expect(page.getByTestId('telegram-open')).toHaveAttribute('aria-disabled', 'true');
      // Abgelaufener Code wird nicht mehr abgefragt
      const polls = worker.callsTo('GET', '/api/me/telegram').length;
      await page.clock.fastForward('00:30');
      expect(worker.callsTo('GET', '/api/me/telegram').length).toBe(polls);
      await page.getByTestId('telegram-new-code').click();
      await expect(page.getByTestId('telegram-waiting')).not.toHaveAttribute('data-expired', /.*/);
      await expect(page.getByTestId('telegram-countdown')).toContainText('10:00');
    });
  });
});

async function openMatrix(page: Page, worker: MockWorker) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.favorites[DEMO_ID] = ['EURUSD'];
  worker.telegram.configured = true;
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}`);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  await page.getByTestId('formation-alarm').click();
  await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
  await expect(page.getByTestId('alarm-matrix')).toBeVisible();
}

test.describe('FRM-83 Telegram-Spalte der Alarm-Matrix', () => {
  test('Ohne Bindung gesperrt: die Spalte steht hinter „Ses“, ein Klick öffnet Ayarlar › Bildirimler › Telegram; „Hepsi“ lässt die Spalte aus', TAG, async ({ page, worker }) => {
    await openMatrix(page, worker);
    await expect(page.getByTestId('alarm-matrix')).toContainText(msg('formation.alarm.col.telegram'));
    const cells = ['alarm-cell-favorites-sound', 'alarm-cell-favorites-telegram', 'alarm-cell-favorites-M15'];
    const xs = await Promise.all(cells.map(async (id) => (await page.getByTestId(id).boundingBox())!.x));
    expect(xs[0]).toBeLessThan(xs[1]);
    expect(xs[1]).toBeLessThan(xs[2]);
    const cell = page.getByTestId('alarm-cell-favorites-telegram');
    await expect(cell).toHaveAttribute('aria-disabled', 'true');
    await cell.hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('formation.alarm.cell.telegram.blocked.hint'));
    // „Hepsi“ der Zeile: alles außer Telegram
    await page.getByTestId('alarm-all-favorites').click();
    await expect(page.getByTestId('alarm-cell-favorites-valid')).toHaveAttribute('aria-checked', 'true');
    await expect(cell).toHaveAttribute('aria-checked', 'false');
    // A3.5: Klick auf das gesperrte Kästchen öffnet die Registerkarte
    await cell.click({ force: true }); // aria-disabled: Playwright hält das Kästchen für gesperrt, der Klick geht trotzdem an die Seite
    await expect(page.getByTestId('settings-dialog')).toBeVisible();
    await expect(page.getByTestId('settings-telegram')).toBeVisible();
    await expect(page.getByTestId('settings-tab-telegram')).toHaveAttribute('aria-selected', 'true');
  });

  test('Mit Bindung: „Hepsi“ wählt Telegram mit, Maske Bit 9 steht im Worker; nach „Bağlantıyı kaldır“ bleibt das Häkchen gespeichert, ist aber gesperrt (A3.4)', TAG, async ({ page, worker }) => {
    worker.telegram.linked = true;
    await openMatrix(page, worker);
    const cell = page.getByTestId('alarm-cell-EURUSD-telegram');
    await expect(cell).not.toHaveAttribute('aria-disabled', 'true');
    // Eigene Zeile für EURUSD: ein Klick auf das Telegram-Kästchen
    await cell.click();
    await expect(page.getByTestId('alarm-row-EURUSD')).toHaveAttribute('data-own', 'true');
    await expect(cell).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => rows(worker).rules[`${DEMO_ID}|EURUSD`]?.telegram).toBe(true);
    await page.getByTestId('alarm-all-EURUSD').click();
    await expect(page.getByTestId('alarm-cell-EURUSD-watch')).toHaveAttribute('aria-checked', 'true');
    await expect(cell).toHaveAttribute('aria-checked', 'true');
    // Bindung weg (der Worker hat sie gelöst): Sperre, Häkchen gespeichert
    worker.telegram.linked = false;
    await page.reload();
    await page.getByTestId('formation-alarm').click();
    await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
    await expect(page.getByTestId('alarm-cell-EURUSD-telegram')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('alarm-cell-EURUSD-telegram')).toHaveAttribute('aria-checked', 'false');
    expect(rows(worker).rules[`${DEMO_ID}|EURUSD`]?.telegram).toBe(true);
  });
});

test.describe('FRM-83 Link /chart?alarm=', () => {
  test('Öffnet Konto, Produkt, Formation und Zeiteinheit des Eintrags', TAG, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    worker.telegram.entries[7] = { id: 7, account_id: DEMO_ID, key: 'k', symbol: 'EURUSD', form: 'ABCD', tf: 'H1', side: 'buy', at: 1_797_000_000, batch: 'single', events: ['valid'], channels: null, trade: null };
    await page.goto('/chart?alarm=7');
    await expect.poll(() => new URL(page.url()).searchParams.get('symbol')).toBe('EURUSD');
    const params = new URL(page.url()).searchParams;
    expect([params.get('account'), params.get('form'), params.get('tf'), params.get('alarm')]).toEqual([DEMO_ID, 'ABCD', 'H1', null]);
    expect(worker.callsTo('GET', '/api/me/formation-alarm/entry/7')).toHaveLength(1);
  });

  test('Fehlender Eintrag und ungültige Nummer: freundlicher Hinweis, die Seite bleibt beim Chart', TAG, async ({ page, worker }) => {
    await page.goto('/chart?alarm=999');
    await expect(page.getByText(msg('formation.alarmLink.notFound'))).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('alarm')).toBeNull();
    await page.goto('/chart?alarm=1%2F..%2Fx');
    await expect(page.getByText(msg('formation.alarmLink.notFound'))).toBeVisible();
    // Die ungültige Nummer geht nie in einen Pfad: nur die erste Anfrage
    expect(worker.calls.filter((c) => c.path.startsWith('/api/me/formation-alarm/entry/')).map((c) => c.path)).toEqual(['/api/me/formation-alarm/entry/999']);
  });
});
