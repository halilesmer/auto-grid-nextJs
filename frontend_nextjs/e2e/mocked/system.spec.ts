/** SYS · Verbindung & Infrastruktur · UPD · Update und Shutdown. */
import type { Page } from '@playwright/test';
import { DEMO_ID, MT5_PATH, expect, test } from '../fixtures/test';
import { fmt, msg } from '../fixtures/i18n';
import { openHeaderMenu, openSettingsWindow } from '../fixtures/header';

/** Update-Prüfung: Einstellungen → VPS und System → Nach Updates suchen. */
async function openUpdateCheck(page: import('@playwright/test').Page) {
  if (!(await page.getByTestId('settings-dialog').isVisible())) await openSettingsWindow(page);
  await page.getByTestId('settings-nav-system').click();
  await page.getByTestId('settings-tab-update').click();
  await page.getByTestId('settings-sys-check').click();
}
import { cardRoot } from '../fixtures/card';
import { backoffDelayMs, ERROR_AFTER_RETRIES, shouldReportWsError } from '../../src/lib/wsBackoff';

/** WebSocket.CLOSING (der Test läuft in Node, dort gibt es die Konstante nicht) */
const WebSocket_CLOSING = 2;

/** Die Karte startet zu, solange eine Formation gezeichnet wird, und unter 1024 px (UI-22): nach dem Scan aufklappen, dann stehen die Live-Werte da */
async function openCard(page: Page) {
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  const card = cardRoot(page);
  const expand = card.getByRole('button', { name: msg('chart.card.expand'), exact: true });
  if (await expand.count()) await expand.click();
  await card.getByTestId('chart-card-tab-overview').click();
  await expect(card.getByTestId('chart-card-overview')).toBeVisible();
}

test.describe('SYS Verbindung', () => {
  test('WebSocket verbindet mit API-Schlüssel und nach Abbruch neu', { tag: '@SYS-02' }, async ({ page, worker }) => {
    // Die Analyse-Seite zeigt den Live-Chart erst mit gewähltem Konto; der Stream gehört diesem Konto
    await page.goto(`/chart?account=${DEMO_ID}&tf=M15`);
    await openCard(page);
    await expect.poll(() => worker.socketAccounts).toEqual([DEMO_ID]);
    expect(new URL(worker.wsUrls.at(-1)!).searchParams.get('api_key')).toBe('e2e-key');
    const connects = worker.wsUrls.length;

    worker.pushMetrics({ price: 97.25 });
    await expect(page.getByTestId('chart-stat-price')).toContainText(fmt().number(97.25, { maximumFractionDigits: 8 }));

    // Worker-Neustart: Verbindung weg → Client verbindet sich nach 1 s selbst wieder
    worker.dropWebSockets();
    await expect.poll(() => worker.openSockets, { timeout: 5_000 }).toBe(1);
    expect(worker.wsUrls).toHaveLength(connects + 1);
    worker.pushMetrics({ price: 98.5 });
    await expect(page.getByTestId('chart-stat-price')).toContainText(fmt().number(98.5));
  });

  for (const event of ['online', 'visibilitychange'] as const) {
    test(`WebSocket gibt nie auf und versucht es bei „${event}“ sofort neu`, { tag: '@SYS-02' }, async ({ page, worker }) => {
      await page.goto(`/chart?account=${DEMO_ID}&tf=M15`);
      await openCard(page);
      await expect.poll(() => worker.openSockets).toBe(1);

      // Der Worker (Tunnel) ist weg: Versuche nach 1 s, 2 s, dann wäre der nächste erst nach 4 s dran
      worker.wsRefuse = true;
      const before = worker.wsUrls.length;
      worker.dropWebSockets();
      await expect.poll(() => worker.wsUrls.length, { timeout: 8_000 }).toBeGreaterThanOrEqual(before + 2);
      expect(worker.openSockets).toBe(0);

      // Wieder erreichbar; das Ereignis stößt den Versuch an, ohne die Pause abzuwarten
      worker.wsRefuse = false;
      await page.evaluate((name) => (name === 'online' ? window : document).dispatchEvent(new Event(name)), event);
      await expect.poll(() => worker.openSockets, { timeout: 1_500 }).toBe(1);
    });
  }

  test('Pause und Fehlertext der WebSocket-Wiederverbindung (reine Funktionen)', { tag: '@SYS-02' }, () => {
    const delays = [0, 1, 2, 3, 4, 5, 6, 20, 1000].map(backoffDelayMs);
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000]);
    // Der Fehlertext erscheint ab dem 10. Fehlversuch; die Versuche enden dadurch nicht
    expect(shouldReportWsError(ERROR_AFTER_RETRIES - 1)).toBe(false);
    expect(shouldReportWsError(ERROR_AFTER_RETRIES)).toBe(true);
    expect(shouldReportWsError(500)).toBe(true);
  });

  test('WebSocket versucht es nach mehr als 10 Fehlversuchen weiter und verbindet sich wieder', { tag: '@SYS-02' }, async ({ page, worker }) => {
    await page.goto(`/chart?account=${DEMO_ID}&tf=M15`);
    await openCard(page);
    await expect.poll(() => worker.openSockets).toBe(1);

    // Ab jetzt läuft die Uhr der Seite von Hand; der Worker ist weg
    await page.clock.install();
    worker.wsRefuse = true;
    const before = worker.wsUrls.length;
    worker.dropWebSockets();
    for (let attempt = 1; attempt <= ERROR_AFTER_RETRIES + 3; attempt++) {
      await expect.poll(async () => {
        await page.clock.runFor(31_000);
        return worker.wsUrls.length;
      }, { timeout: 10_000 }).toBeGreaterThanOrEqual(before + attempt);
    }
    // 13 Fehlversuche, also über der Grenze für den Fehlertext, und die Versuche gehen weiter
    expect(worker.wsUrls.length).toBeGreaterThanOrEqual(before + ERROR_AFTER_RETRIES + 3);
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'false');

    worker.wsRefuse = false;
    await expect.poll(async () => {
      await page.clock.runFor(31_000);
      return worker.openSockets;
    }, { timeout: 10_000 }).toBe(1);
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
  });

  test('Ein alter Socket (CLOSING) stört den neuen nicht', { tag: '@SYS-02' }, async ({ page, worker }) => {
    // Alle Sockets der Seite merken, damit der Test den ersten gezielt schließen kann
    await page.addInitScript(() => {
      const Real = window.WebSocket;
      const all: WebSocket[] = [];
      (window as unknown as { __sockets: WebSocket[] }).__sockets = all;
      window.WebSocket = class extends Real {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          all.push(this);
        }
      } as typeof WebSocket;
    });
    await page.goto(`/chart?account=${DEMO_ID}&tf=M15`);
    await openCard(page);
    await expect.poll(() => worker.openSockets).toBe(1);
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    const before = worker.wsUrls.length;

    // In einem Zug: der Socket ist CLOSING, dann kommt „online“ und öffnet einen neuen
    const state = await page.evaluate(() => {
      const first = (window as unknown as { __sockets: WebSocket[] }).__sockets[0];
      first.close();
      const closing = first.readyState;
      window.dispatchEvent(new Event('online'));
      return closing;
    });
    expect(state).toBe(WebSocket_CLOSING);
    await expect.poll(() => worker.wsUrls.length).toBe(before + 1);
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');

    // Das onclose des alten Sockets kommt erst jetzt, nachdem der neue offen ist (der Testserver schließt von
    // sich aus nicht fertig): die Verbindung gilt weiter als offen, und es folgt kein neuer Versuch
    await page.evaluate(() => {
      const first = (window as unknown as { __sockets: WebSocket[] }).__sockets[0];
      first.dispatchEvent(new CloseEvent('close', { code: 1006 }));
    });
    await page.waitForTimeout(2_500);
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    expect(worker.wsUrls).toHaveLength(before + 1);
  });

  test('MT5-Scanner und eigener Pfad', { tag: '@SYS-04' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(null);
    await dashboard.openAccountMenu();
    await page.getByRole('button', { name: msg('account.action.add') }).click();
    const dialog = page.getByRole('dialog');
    const select = dialog.getByLabel(msg('account.path.select.aria'));
    await expect(select.locator('option')).toHaveText([
      msg('account.path.select.placeholder'),
      MT5_PATH,
      'C:/Program Files/MT5_EC_Demo/terminal64.exe',
    ]);

    await dialog.getByLabel(msg('account.path.custom')).check();
    await expect(select).toBeHidden();
    await expect(dialog.getByLabel(msg('account.path.custom.aria'))).toBeVisible();

    // Scan-Fehler: Hinweis + Textfeld für den Pfad
    await dialog.getByLabel(msg('account.path.custom')).uncheck();
    worker.overrides.set('GET /api/system/scan-mt5', { status: 500, body: { detail: 'boom' } });
    await dialog.getByRole('button', { name: msg('account.path.rescan') }).click();
    await expect(dialog.getByText(msg('account.path.scanFailed'), { exact: false })).toBeVisible();
    await expect(dialog.getByLabel(msg('account.path.custom.aria'))).toBeVisible();
  });

  test('Gespeicherter Pfad außerhalb der Scan-Liste öffnet „eigener Pfad“', { tag: '@SYS-04' }, async ({ page, worker, dashboard }) => {
    worker.state.accounts[0].mt5_path = 'D:/Portable/MT5/terminal64.exe';
    await dashboard.open(DEMO_ID);
    await dashboard.openAccountMenu();
    await page.getByRole('button', { name: msg('account.action.editTitle') }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel(msg('account.path.custom'))).toBeChecked();
    await expect(dialog.getByLabel(msg('account.path.custom.aria'))).toHaveValue('D:/Portable/MT5/terminal64.exe');
  });
});

test.describe('UPD System', () => {
  test('Update-Prüfung', { tag: '@UPD-01' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openUpdateCheck(page);
    const modal = page.getByRole('dialog').last();
    await expect(modal).toContainText(msg('update.upToDate'));
    await expect(modal).toContainText('v0.7.62');
    await modal.getByRole('button', { name: msg('common.close'), exact: true }).last().click();

    worker.state.update = { has_update: true, local_ver: 'v0.7.61', remote_ver: 'v0.7.62' };
    await openUpdateCheck(page);
    await expect(modal).toContainText(msg('update.available'));
    await expect(modal).toContainText('v0.7.61v0.7.62');
    await expect(modal.getByRole('button', { name: msg('update.apply') })).toBeVisible();
  });

  test('Update anwenden lädt die Seite neu', { tag: '@UPD-02' }, async ({ page, worker, dashboard }) => {
    worker.state.update = { has_update: true, local_ver: 'v0.7.61', remote_ver: 'v0.7.62' };
    await dashboard.open(DEMO_ID);
    await openUpdateCheck(page);

    const reloaded = page.waitForEvent('framenavigated');
    await page.getByRole('button', { name: msg('update.apply') }).click();
    await reloaded;
    expect(worker.callsTo('POST', '/api/system/update')).toHaveLength(1);
    expect(worker.callsTo('POST', '/api/system/update')[0].query.get('branch')).toBe('main');
  });

  test('Fehlgeschlagenes Update zeigt die Meldung', { tag: '@UPD-02' }, async ({ page, worker, dashboard }) => {
    worker.state.update = { has_update: true, local_ver: 'v0.7.61', remote_ver: 'v0.7.62' };
    worker.overrides.set('POST /api/system/update', { status: 500, body: { detail: 'git pull fehlgeschlagen' } });
    await dashboard.open(DEMO_ID);
    await openUpdateCheck(page);
    const message = await dashboard.withDialog(() =>
      page.getByRole('button', { name: msg('update.apply') }).click(),
    );
    expect(message).toBe('git pull fehlgeschlagen');
  });

  test('System herunterfahren stoppt den Bot', { tag: '@UPD-03' }, async ({ page, worker, dashboard }) => {
    worker.setBotRunning(DEMO_ID);
    await dashboard.open(DEMO_ID);
    await openHeaderMenu(page);
    await page.getByTestId('header-stop-bot').click();
    const modal = page.getByRole('dialog').last();
    await expect(modal).toContainText(msg('dashboard.shutdown.message', { account: 'E2E Demo', env: msg('dashboard.env.demo') }));
    await modal.getByRole('button', { name: msg('dashboard.shutdown.confirm') }).click();
    await expect.poll(() => worker.callsTo('POST', '/api/stop').length).toBe(1);
    expect(worker.callsTo('POST', '/api/stop')[0].query.get('account_id')).toBe(DEMO_ID);
  });
});

test.describe('UPD Bot stoppen: Fehler und Wiederholung (1115-A10 F1)', () => {
  const stopFlow = async (page: Page) => {
    await openHeaderMenu(page);
    await page.getByTestId('header-stop-bot').click();
    const modal = page.getByRole('dialog').last();
    await modal.getByRole('button', { name: msg('dashboard.shutdown.confirm') }).click();
  };

  test('Fehler beim Stoppen: Fehler-Toast mit Grund, Fenster bleibt nicht im Ladezustand, Seite wird nicht geschlossen', { tag: '@UPD-03' }, async ({ page, worker, dashboard }) => {
    await page.addInitScript(() => {
      (window as unknown as { __closed: number }).__closed = 0;
      window.close = () => {
        (window as unknown as { __closed: number }).__closed += 1;
      };
    });
    worker.setBotRunning(DEMO_ID);
    await dashboard.open(DEMO_ID);
    worker.overrides.set('POST /api/stop', { status: 500, body: { detail: 'stop kaputt' } });
    await stopFlow(page);
    await expect(page.getByText('stop kaputt')).toBeVisible();
    await expect(page.getByText(msg('dashboard.shutdown.failed')).first()).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __closed: number }).__closed)).toBe(0);

    // Zweiter Versuch: das Fenster ist nicht in „loading“ hängen geblieben
    worker.overrides.delete('POST /api/stop');
    await stopFlow(page);
    await expect.poll(() => worker.callsTo('POST', '/api/stop').length).toBe(2);
    await expect(page.getByText(msg('dashboard.shutdown.done')).first()).toBeVisible();
  });
});
