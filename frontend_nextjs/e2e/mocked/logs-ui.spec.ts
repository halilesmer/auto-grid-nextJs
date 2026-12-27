/** LOG · Logs und Worker-Status · UI · Navigation, Theme, PWA, Zonen-Test-Link. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEMO_ID, ZONE_ID, expect, makeZone, openSetup, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import * as messages from '../../src/i18n/messages';
import { openPageMenu, openSettingsWindow, setTheme } from '../fixtures/header';
import { cardRoot, openOverview } from '../fixtures/card';

test.describe('LOG Logs', () => {
  test('Tabs zeigen Robot- und MT5-Log', { tag: '@LOG-01' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await expect(page.getByRole('tab', { name: msg('logs.tab.activity') })).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('tab', { name: msg('logs.tab.robot') }).click();
    await expect(dashboard.logOutput).toContainText('[START] Bot gestartet');
    await expect(dashboard.logOutput).toContainText('3 emir yerleştirildi');

    await page.getByRole('tab', { name: msg('logs.tab.mt5') }).click();
    await expect(dashboard.logOutput).toContainText('buy limit 0.01 USOUSD at 96.750');

    const [call] = worker.callsTo('GET', `/api/logs/${DEMO_ID}`);
    expect(call.query.get('log_type')).toBe('all');
  });

  test('Symbol-Logs zeigen nur das eigene Symbol', { tag: '@LOG-07' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    const card = dashboard.symbolCard(0);
    // Der Streifen unter den Setups ist weg: das Panel öffnet nur über das ⋯-Menü des Setups
    await expect(card.getByRole('button', { name: msg('zone.logs.toggle') })).toHaveCount(0);
    await expect(card.getByTestId('symbol-logs-panel')).toHaveCount(0);
    await dashboard.openSymbolLogs(0);
    const out = card.getByTestId('zone-log-output');
    await expect(out).toContainText('3 emir yerleştirildi');
    await expect(out).not.toContainText('fremde Zone');
    await expect(out).not.toContainText('[Z:');
    // Ein Setup: keine Setup-Nummer vor der Zeile
    await expect(out.getByTestId('log-setup-badge')).toHaveCount(0);
    const call = worker.callsTo('GET', `/api/logs/${DEMO_ID}`).find((c) => c.query.has('zone_id'));
    expect(call?.query.getAll('zone_id')).toEqual([ZONE_ID]);

    // Eine Eingabe im Setup gibt neue Zonen-Objekte mit denselben ids: keine zusätzliche Abfrage,
    // nur die von „Aktualisieren“
    const symbolLogCalls = () => worker.callsTo('GET', `/api/logs/${DEMO_ID}`).filter((c) => c.query.has('zone_id')).length;
    await dashboard.zoneField(msg('zone.field.lot')).fill('0.05');
    await expect(card.getByText(msg('zone.header.unsaved'), { exact: true })).toBeVisible();
    expect(symbolLogCalls()).toBe(1);
    await card.getByRole('button', { name: msg('logs.refresh') }).click();
    await expect.poll(symbolLogCalls).toBe(2);

    // Robot-Tab: Tag als Badge „Symbol · Setup n“ statt Rohtext
    await page.getByRole('tab', { name: msg('logs.tab.robot') }).click();
    await expect(dashboard.logOutput.getByTestId('log-zone-badge').first()).toHaveText(
      msg('logs.zoneBadge', { symbol: 'USOUSD', n: 1 }),
    );
    await expect(dashboard.logOutput).not.toContainText('[Z:');
  });

  test('Symbol-Logs: ein Symbol mit zwei Setups zeigt die Zeilen beider Setups mit Setup-Nummer', { tag: '@LOG-07' }, async ({ page, worker, dashboard }) => {
    // USOUSD mit Setup 1 (zone-a) und Setup 2 (zone-c), XAUUSD mit einem Setup (zone-b)
    worker.setZones(DEMO_ID, [
      makeZone({ id: 'zone-a' }),
      makeZone({ id: 'zone-c', min_price: 80, max_price: 100 }),
      makeZone({ id: 'zone-b', symbol: 'XAUUSD', min_price: 1800, max_price: 2000 }),
    ]);
    worker.state.robotLog[DEMO_ID] = [
      '[2026-09-24 08:00:00] [INFO] [Z:zone-c] C eins',
      '[2026-09-24 08:00:01] [INFO] [Z:zone-b] B fremd',
      '[2026-09-24 08:00:02] [INFO] [Z:zone-a] A zwei',
      '[2026-09-24 08:00:03] [INFO] ohne Setup',
    ];
    await dashboard.open(DEMO_ID);

    const uso = dashboard.symbolCard(0);
    await dashboard.openSymbolLogs(0);
    const usoOut = uso.getByTestId('zone-log-output');
    await expect(usoOut).toContainText('C eins');
    await expect(usoOut).toContainText('A zwei');
    await expect(usoOut).not.toContainText('B fremd');
    await expect(usoOut).not.toContainText('ohne Setup');
    await expect(usoOut).not.toContainText('[Z:');
    await expect(usoOut.getByTestId('log-setup-badge')).toHaveText([
      msg('zone.setup.title', { n: 2 }),
      msg('zone.setup.title', { n: 1 }),
    ]);
    const call = worker.callsTo('GET', `/api/logs/${DEMO_ID}`).find((c) => c.query.has('zone_id'));
    expect(call?.query.getAll('zone_id')).toEqual(['zone-a', 'zone-c']);

    const xau = dashboard.symbolCard(1);
    await dashboard.openSymbolLogs(2);
    const xauOut = xau.getByTestId('zone-log-output');
    await expect(xauOut).toContainText('B fremd');
    await expect(xauOut).not.toContainText('A zwei');
    await expect(xauOut.getByTestId('log-setup-badge')).toHaveCount(0);

    // Robot-Tab: Badge mit Symbol und Setup-Nummer der Symbolkarte
    await page.getByRole('tab', { name: msg('logs.tab.robot') }).click();
    await expect(dashboard.logOutput.getByTestId('log-zone-badge')).toHaveText([
      msg('logs.zoneBadge', { symbol: 'USOUSD', n: 2 }),
      msg('logs.zoneBadge', { symbol: 'XAUUSD', n: 1 }),
      msg('logs.zoneBadge', { symbol: 'USOUSD', n: 1 }),
    ]);
  });

  test('Symbol-Logs: Escape und Klick nach außen schließen das Panel, Schließen-Button ebenso', { tag: '@LOG-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    const card = dashboard.symbolCard(0);
    const panel = card.getByTestId('symbol-logs-panel');
    await dashboard.openSymbolLogs(0);
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();

    await dashboard.openSymbolLogs(0);
    await expect(panel).toBeVisible();
    await page.mouse.click(2, 300); // leerer Rand außerhalb von Karte und Panel
    await expect(panel).toBeHidden();

    await dashboard.openSymbolLogs(0);
    await panel.getByRole('button', { name: msg('zone.logs.close') }).click();
    await expect(panel).toBeHidden();
  });

  test('Logs löschen', { tag: '@LOG-02' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await page.getByRole('tab', { name: msg('logs.tab.robot') }).click();
    await expect(dashboard.logOutput).toContainText('Bot gestartet');
    const clear = page.getByRole('button', { name: msg('logs.clear.all') });

    const confirm = page.getByRole('dialog').filter({ hasText: msg('logs.clearConfirm.title') });

    // Abbrechen: nichts wird gelöscht
    await clear.click();
    await expect(confirm).toContainText('logları temizlemek');
    await confirm.getByRole('button', { name: msg('logs.clearConfirm.cancel') }).click();
    await expect(confirm).toBeHidden();
    expect(worker.callsTo('DELETE', `/api/logs/${DEMO_ID}`)).toHaveLength(0);

    await clear.click();
    await confirm.getByRole('button', { name: msg('logs.clearConfirm.confirm'), exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(dashboard.logOutput).toHaveText(msg('logs.empty.log'));
    await dashboard.refreshLogs();
    await expect(dashboard.logOutput).toHaveText(msg('logs.empty.log'));
    expect(worker.callsTo('DELETE', `/api/logs/${DEMO_ID}`)).toHaveLength(1);

    // Activity-Tab leert nur die Anzeige, ohne Worker-Aufruf
    await page.getByRole('tab', { name: msg('logs.tab.activity') }).click();
    await page.getByRole('button', { name: msg('logs.clear.activity') }).click();
    await expect(dashboard.logOutput).toContainText(msg('logs.empty.activity'));
    expect(worker.callsTo('DELETE', `/api/logs/${DEMO_ID}`)).toHaveLength(1);
  });

  test('Logs als ZIP herunterladen', { tag: '@LOG-03' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: msg('logs.download') }).click();
    expect((await download).suggestedFilename()).toBe(`MT5_Logs_and_Configs_${DEMO_ID}.zip`);
    await expect(dashboard.logOutput).toContainText(msg('logs.download.done', { size: 1 }));
  });

  test('Worker-Status: online, offline nach dem nächsten Polling, wieder online', { tag: '@LOG-04' }, async ({ page, worker, dashboard }) => {
    test.slow(); // wartet einen echten 10-s-Polling-Zyklus ab
    await dashboard.open(DEMO_ID);
    const status = page.getByTestId('worker-status');
    await expect(status).toContainText(msg('logs.status.onlineUpdated', { time: '' }).trim());
    await expect(page.getByText(`${DEMO_ID} · ${msg('logs.refreshEvery', { seconds: 10 })}`)).toBeVisible();

    worker.offline = true;
    await expect(status).toHaveText(msg('logs.status.offline'), { timeout: 15_000 });
    await expect(page.getByText(msg('error.unreachable')).first()).toBeVisible();

    worker.offline = false;
    await dashboard.refreshLogs();
    await expect(status).toContainText(msg('logs.status.online'));
    await expect(dashboard.logOutput).toContainText(msg('logs.restored'));
  });
});

test.describe('UI Oberfläche', () => {
  test('Produktname ist überall ChartFo (1225-A1.1)', { tag: '@UI-01' }, async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('ChartFo');
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'ChartFo');
    await expect(page.getByRole('navigation').getByText('ChartFo', { exact: true })).toBeVisible();
    const manifest = await (await request.get('/manifest.json')).json();
    expect([manifest.name, manifest.short_name]).toEqual(['ChartFo', 'ChartFo']);
    // Kein Text der Oberfläche nennt noch den alten Produktnamen („Auto Grid“ bleibt der Name der Grid-Strategie)
    for (const locale of ['tr', 'en', 'de'] as const) {
      const old = Object.entries(messages[locale]).filter(([, text]) => /grid[ -]?robot/i.test(text)).map(([key]) => key);
      expect(old, locale).toEqual([]);
    }
  });

  for (const [theme, teal, orange] of [['dark', 'rgb(111, 165, 161)', 'rgb(231, 138, 83)'], ['light', 'rgb(74, 114, 114)', 'rgb(201, 99, 43)']]) {
    test(`Logo in der Kopfzeile in den Farben des Designs (${theme}, 1227-A1.1)`, { tag: '@UI-01' }, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('chartfo-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
      await page.goto('/');
      const logo = page.getByTestId('app-nav').locator('a[href="/"]').getByTestId('app-logo').first();
      await expect(logo).toBeVisible();
      expect(await logo.boundingBox()).toMatchObject({ width: 32, height: 32 });
      expect(await logo.locator('path').evaluateAll((paths) => paths.map((path) => getComputedStyle(path).fill))).toEqual([teal, orange]);
    });
  }

  test('Navigation und Version', { tag: '@UI-01' }, async ({ page, dashboard }) => {
    // Mit Konto: ohne Konto oder Kontoliste steht hier die Kontowahl, und das Menü markiert keine Seite (ACC-15)
    await dashboard.open(DEMO_ID);
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link', { name: msg('nav.dashboard') })).toHaveAttribute('aria-current', 'page');

    await nav.getByRole('link', { name: msg('nav.chart') }).click();
    await expect(page).toHaveURL(/\/chart(\?|$)/);
    await expect(page.getByRole('heading', { name: msg('nav.chart'), exact: true })).toBeVisible();
    await expect(page.getByTestId('nav-menu')).toBeHidden();
    await expect(nav.getByRole('link', { name: msg('nav.chart') })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: msg('nav.dashboard') })).not.toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: msg('nav.stats') })).toHaveAttribute('href', '/stats');

    const version = readFileSync(path.join(__dirname, '../../../VERSION'), 'utf-8').trim();
    await expect(nav).toContainText(version);
  });

  test('Theme hell / dunkel / System bleibt erhalten', { tag: '@UI-02' }, async ({ page, dashboard }) => {
    // Theme-Klasse vor dem ersten Rendern festhalten (kein helles Aufblitzen im Dunkelmodus)
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        (window as unknown as { __darkAtLoad: boolean }).__darkAtLoad =
          document.documentElement.classList.contains('dark');
      });
    });
    const html = page.locator('html');
    const darkAtLoad = () => page.evaluate(() => (window as unknown as { __darkAtLoad: boolean }).__darkAtLoad);
    await dashboard.open(null);
    await expect(html).toHaveClass(/\bdark\b/); // Standard: dunkel
    await setTheme(page, 'light');
    await expect(html).not.toHaveClass(/\bdark\b/);

    await page.reload();
    expect(await darkAtLoad()).toBe(false);
    await openSettingsWindow(page);
    await expect(page.getByTestId('settings-theme-light')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    await setTheme(page, 'dark');
    await page.reload();
    expect(await darkAtLoad()).toBe(true);

    // System folgt dem Betriebssystem, auch bei Wechsel zur Laufzeit
    await page.emulateMedia({ colorScheme: 'light' });
    await setTheme(page, 'system');
    await expect(html).not.toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveClass(/\bdark\b/);
  });

  test.describe('Mobil (375px)', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('Header scrollt nicht horizontal', { tag: '@UI-01' }, async ({ page }) => {
      await page.goto('/');
      const nav = page.getByRole('navigation');
      await expect((await openPageMenu(page)).getByRole('link', { name: msg('nav.backtest') })).toBeVisible();
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
      // Logo-Text bleibt einzeilig
      const logo = await nav.getByText('ChartFo', { exact: true }).boundingBox();
      expect(logo!.height).toBeLessThan(24);
    });

    test('Theme-Wahl in den Einstellungen liegt im Fenster und bleibt erhalten', { tag: '@UI-02' }, async ({ page, dashboard }) => {
      await dashboard.open(null);
      const html = page.locator('html');
      await openSettingsWindow(page);
      await page.getByTestId('settings-nav-appearance').click();
      const theme = page.getByTestId('settings-theme');
      await expect(page.getByTestId('settings-theme-dark')).toHaveAttribute('aria-pressed', 'true');
      const box = await theme.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);

      await page.getByTestId('settings-theme-light').click();
      await expect(html).not.toHaveClass(/\bdark\b/);
      await page.reload();
      await openSettingsWindow(page);
      await page.getByTestId('settings-nav-appearance').click();
      await expect(page.getByTestId('settings-theme-light')).toHaveAttribute('aria-pressed', 'true');
    });
  });

  test.describe('PWA', () => {
    test.use({ serviceWorkers: 'allow' });

    test('Service Worker und Manifest', { tag: '@UI-03' }, async ({ page }) => {
      const notFound: string[] = [];
      page.on('response', (res) => {
        if (res.status() === 404) notFound.push(res.url());
      });
      await page.goto('/');
      const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
      expect(scope).toMatch(/localhost:\d+\/$/);

      const manifest = await page.request.get('/manifest.json');
      expect(manifest.ok()).toBe(true);
      expect(await manifest.json()).toMatchObject({ short_name: 'ChartFo', display: 'standalone' });
      // Jedes angegebene Symbol ist da und so groß wie angegeben; PNG-Kopf: Breite ab Byte 16, Farbtyp in Byte 25 (6 = mit Alphakanal)
      const { icons } = (await manifest.json()) as { icons: { src: string; sizes: string; purpose?: string }[] };
      expect(icons.map((icon) => [icon.sizes, icon.purpose ?? 'any'])).toEqual([['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]);
      const apple = page.locator('link[rel="apple-touch-icon"]');
      await expect(apple).toHaveAttribute('sizes', '180x180');
      const appleIcon = { src: (await apple.getAttribute('href'))!, sizes: '180x180', purpose: 'apple' };
      for (const icon of [...icons, appleIcon]) {
        const file = await page.request.get(icon.src);
        expect(file.ok(), icon.src).toBe(true);
        const png = await file.body();
        expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.src).toBe(icon.sizes);
        // Das Telefon schneidet die Ecken selbst: eine durchsichtige Ecke wäre dort schwarz oder weiß
        if (icon.purpose) expect(png[25], `${icon.src} ohne Alphakanal`).not.toBe(6);
      }
      // Symbol im Tab: eigenes Logo in 16, 32 und 48 px (die alte Datei war das Dreieck der Next.js-Vorlage mit vier Größen)
      const ico = await (await page.request.get('/favicon.ico')).body();
      expect(Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i])).toEqual([16, 32, 48]);
      expect(notFound).toEqual([]);
    });
  });

  test('Zonen-Test-Link öffnet /backtest, die Analyse zeigt dieselbe Zone', { tag: '@UI-04' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await dashboard.zone().getByRole('link', { name: msg('zone.header.test') }).click();
    await expect(page).toHaveURL(`/backtest?account=${DEMO_ID}&zone=${ZONE_ID}&tab=grid`);
    await expect(page.getByTestId('zone-select')).toContainText(msg('analysis.zone.option', { symbol: 'USOUSD', n: 1 }));
    await page.getByRole('navigation').getByRole('link', { name: msg('nav.chart') }).click();
    await expect(page).toHaveURL(`/chart?account=${DEMO_ID}`);
    await expect(page.getByTestId('free-chart-panel')).toBeVisible();
    await expect(cardRoot(page)).toBeVisible();
    await expect(cardRoot(page)).toContainText('USOUSD');
    await openOverview(page);
    await expect(page.getByText('90 – 110')).toBeVisible();

    // Stream zeigt ein anderes Symbol → Hinweis, keine Zonenlinien
    await expect.poll(() => worker.openSockets).toBeGreaterThan(0);
    worker.pushMetrics({ price: 1950, symbol: 'XAUUSD' });
    await expect(page.getByRole('alert').filter({ hasText: msg('chart.zone.mismatch.title') })).toBeVisible();
  });

  test('Unbekannte Zone auf /chart', { tag: '@UI-04' }, async ({ page, worker }) => {
    void worker;
    await page.goto(`/chart?account=${DEMO_ID}&zone=gibt-es-nicht&tf=M15`);
    await expect(page.getByRole('alert').filter({ hasText: msg('chart.zone.notFound') })).toContainText(
      msg('chart.zone.notFound.withAccount'),
    );
  });
});
