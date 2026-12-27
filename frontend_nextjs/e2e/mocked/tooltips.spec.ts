/**
 * UI-07 · Hinweise (Tooltips): jede Einstellung, jedes Feld und jeder Button erklärt sich
 * (hooks/RULES.md §5). Der Abdeckungstest schlägt an, sobald ein sichtbares Bedienelement weder
 * in einem Tooltip-Wrapper noch neben einem (i)-Hinweis steht.
 */
import type { Locator, Page } from '@playwright/test';
import { startDisconnected } from '../fixtures/connection';
import { E2E_API_KEY, MOCK_API } from '../fixtures/env';
import { DEMO_ID, RUNNING_METRICS, ZONE_ID, expect, makeZone, openSetup, test, type Dashboard } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { openConnectionDialog, openHeaderMenu, openPageMenu } from '../fixtures/header';
import { cardRoot, openOverview } from '../fixtures/card';
import { nowMs } from '../fixtures/mock-worker';

const CONTROLS =
  'button, a[href], input, select, textarea, [role="switch"], [role="button"], [role="tab"], [role="radio"], [role="combobox"]';

/** Sichtbare Bedienelemente ohne Hinweis. Leere Liste = alles erklärt. */
async function unhinted(page: Page): Promise<string[]> {
  return page.evaluate((selector) => {
    const visible = (el: Element) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const covered = (el: Element) =>
      Boolean(
        el.closest('[data-tooltip-trigger], [data-tooltip-exempt]') ||
          // Feld/Schalter: das umschließende <label> trägt das (i)
          el.closest('label')?.querySelector('[data-tooltip-trigger]') ||
          // Gruppen, in denen Label und Feld getrennte Elemente sind (Kontoformular, Combobox …)
          el.closest('[data-tooltip-scope]')?.querySelector('[data-tooltip-trigger]'),
      );
    return [...document.querySelectorAll(selector)]
      .filter((el) => visible(el) && !covered(el))
      .map((el) => el.outerHTML.slice(0, 160));
  }, CONTROLS);
}

/** Alle Felder der Zonenkarte sichtbar: BOTH ohne Sync, Breakout und „bei Verlassen temizle“ an, Kerzenschluss. */
function fullZone() {
  return makeZone({
    order_type: 'BOTH',
    sync_buy_sell: false,
    is_breakout: true,
    clear_on_exit: true,
    exit_condition: 'Mum Kapanışı',
  });
}

/** Das (i) hinter dem Label eines Zonenfeldes. */
function fieldHint(zone: Locator, label: string): Locator {
  return zone
    .locator('label')
    .filter({ has: zone.page().getByText(label, { exact: true }) })
    .getByTestId('field-hint');
}

async function openMenus(dashboard: Dashboard) {
  const { page } = dashboard;
  await dashboard.zone().getByRole('button', { name: msg('zone.header.menu') }).click();
  await openHeaderMenu(page);
}

test.describe('UI-07 Hinweise: Abdeckung', () => {
  test('Chart: Oszillatorleiste und Indikatormenü erklären sich', { tag: ['@UI-07', '@ANA-20'] }, async ({ page, worker }) => {
    void worker;
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`);
    const controls = page.getByTestId('oscillator-controls');
    await expect(controls).toBeVisible();
    await controls.getByRole('button', { name: msg('cw.indicatorActions', { indicator: 'RSI' }) }).click();
    await expect(page.getByRole('button', { name: msg('cw.indicatorCopy') })).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
    await page.getByRole('button', { name: msg('cw.indicatorAlarm') }).click();
    await expect(page.getByRole('button', { name: msg('cw.alarmSave') })).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
  });

  test('Dashboard (Bot gestoppt): jedes Bedienelement erklärt sich', { tag: '@UI-07' }, async ({ page, worker, dashboard }) => {
    worker.setZones(DEMO_ID, [fullZone()]);
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    // Ungespeicherte Änderung: schwebende Leiste und „Kaydet“ der Zone erscheinen
    await dashboard.zoneField(msg('zone.field.minPrice')).fill('91');
    await expect(page.getByTestId('unsaved-bar')).toBeVisible();
    await openMenus(dashboard);

    expect(await unhinted(page)).toEqual([]);
    await dashboard.openAccounts();
    await dashboard.accountRow(DEMO_ID).getByRole('checkbox').click();
    expect(await unhinted(page)).toEqual([]);
  });

  test('Dashboard (Bot läuft): jedes Bedienelement erklärt sich', { tag: '@UI-07' }, async ({ page, worker, dashboard }) => {
    worker.setZones(DEMO_ID, [fullZone(), makeZone({ id: 'zone-e2e-2', order_type: 'SELL', is_breakout: true })]);
    worker.setBotRunning(DEMO_ID);
    await dashboard.open(DEMO_ID);
    await expect(dashboard.botStatus).toHaveText(msg('bot.status.running'));
    await openSetup(dashboard.zone(0));
    await openSetup(dashboard.zone(1));

    expect(await unhinted(page)).toEqual([]);
  });

  test('Symbolkarten, Dialog „Sembol Ekle“ und Rückfrage zum letzten Setup', { tag: ['@UI-07', '@ZON-20'] }, async ({ page, worker, dashboard }) => {
    worker.setZones(DEMO_ID, [makeZone(), makeZone({ id: 'zone-e2e-2', symbol: 'XAUUSD', min_price: 1800, max_price: 2000 })]);
    worker.setBotRunning(DEMO_ID);
    await dashboard.open(DEMO_ID);
    await expect(page.getByTestId('symbol-card')).toHaveCount(2);
    await expect(dashboard.symbolCard().getByTestId('zone-market')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);

    await page.getByRole('button', { name: msg('zone.panel.add') }).click();
    const dialog = page.getByTestId('add-symbol-dialog');
    await dialog.getByPlaceholder(msg('zone.symbol.placeholder')).fill('xau');
    await expect(page.getByRole('option', { name: /XAUUSD/ })).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
    // Die offene Vorschlagsliste liegt über den Buttons: Klick neben das Feld schließt sie
    await dialog.getByText(msg('zone.addSymbol.text')).click();
    await dialog.getByRole('button', { name: msg('common.cancel') }).click();
    await expect(dialog).toBeHidden();

    await dashboard.zone(1).getByRole('button', { name: msg('zone.header.menu') }).click();
    await page.getByRole('button', { name: msg('zone.header.delete') }).click();
    await expect(page.getByRole('dialog')).toContainText(msg('zone.delete.last.title'));
    expect(await unhinted(page)).toEqual([]);
  });

  test('Konto-Dialog und Rückfragen', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accounts.getByRole('button', { name: msg('account.action.new') }).click();
    const dialog = page.locator('dialog');
    await expect(dialog).toBeVisible();
    expect(await unhinted(page)).toEqual([]);

    // MT5-Pfad von Hand: anderes Eingabefeld
    await dialog.getByLabel(msg('account.path.custom')).check();
    expect(await unhinted(page)).toEqual([]);
    await dialog.getByRole('button', { name: msg('account.dialog.close') }).click();

    // Rückfrage (Modal mit „Abbrechen“ und Bestätigen)
    await expect(dialog).toBeHidden();
    await dashboard.accountRow(DEMO_ID).getByRole('button', { name: msg('account.action.deleteTitle') }).click();
    await expect(page.getByRole('dialog').filter({ hasText: msg('acc.confirm.delete.title') }).last()).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
  });

  test('Verbindung: Anleitung, Dialog und Trennen-Rückfrage', { tag: '@UI-07' }, async ({ page, worker }) => {
    void worker;
    await startDisconnected(page);
    await page.goto('/');
    await expect(page.getByTestId('connection-gate')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);

    await page.getByTestId('connection-gate-connect').click();
    await expect(page.getByTestId('connection-dialog')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);

    // Verbunden: mit „Trennen" im Dialog und der Rückfrage dahinter
    await page.getByTestId('connection-url').fill(MOCK_API);
    await page.getByTestId('connection-key').fill(E2E_API_KEY);
    await page.getByTestId('connection-test').click();
    await page.getByTestId('connection-connect').click();
    await expect(page.getByTestId('connection-chip')).toHaveAttribute('data-status', 'connected');
    await openConnectionDialog(page);
    await expect(page.getByTestId('connection-disconnect')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
    await page.getByTestId('connection-disconnect').click();
    await expect(page.getByRole('dialog').filter({ hasText: msg('connection.disconnect.title') })).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
  });

  test('Kopfzeile bei 375 px: ☰-Menü und Kopf-Menü erklären sich', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await dashboard.open(DEMO_ID);
    expect(await unhinted(page)).toEqual([]);
    await openPageMenu(page);
    expect(await unhinted(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await openHeaderMenu(page);
    expect(await unhinted(page)).toEqual([]);
  });

  test('Ayarlar: VPS ve sistem', { tag: '@UI-07' }, async ({ page, worker }) => {
    void worker;
    await page.route('**/api/vps/**', async (route) => {
      const action = new URL(route.request().url()).pathname.replace('/api/vps/', '');
      if (action === 'status') {
        return route.fulfill({
          json: {
            ok: true,
            hostname: 'VPS-01',
            version: 'v0.7.71',
            git: { branch: 'main', commit: '6e6011d0' },
            worker: { listening: true, reachable: true, error: null },
            worker_watchdog: true,
            cloudflared: { installed: true, status: 'Running', ready: true, ready_port: 20241, hostname_set: true },
            bots: [{ pid: 4711, account: '12345678' }],
            mt5_terminals: 1,
            session_active: true,
            autologon: true,
            auto_update_minutes: null,
            tasks: { start: { exists: true, state: 'Ready' }, update: { exists: true, state: 'Ready' } },
            elevated: [{ pid: 99, role: 'worker', account: null }],
            boot_time: '2026-09-24T08:00:00',
            uptime_minutes: 125,
          },
        });
      }
      if (action === 'logs') return route.fulfill({ json: { ok: true, log: 'worker', lines: ['Zeile 1'] } });
      return route.fulfill({ json: { ok: true, message: 'ok' } });
    });
    await page.goto('/');
    await page.getByTestId('settings-open').click();
    await page.getByTestId('settings-nav-system').click();
    await expect(page.getByTestId('sys-tunnel-state')).toBeVisible();
    await expect(page.getByTestId('vps-elevated')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
    for (const tab of ['update', 'restart', 'logs']) {
      await page.getByTestId(`settings-tab-${tab}`).click();
      expect(await unhinted(page)).toEqual([]);
    }
  });

  test('Backtest-Seite mit Ergebnis: jedes Bedienelement erklärt sich', { tag: '@UI-07' }, async ({ page, worker }) => {
    void worker;
    await page.goto(`/backtest?account=${DEMO_ID}&zone=${ZONE_ID}&range=last7&tab=grid`);
    await expect(page.getByTestId('backtest-settings')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);

    await page.getByTestId('bt-run').click();
    await expect(page.getByTestId('bt-result')).toBeVisible({ timeout: 60_000 });
    expect(await unhinted(page)).toEqual([]);
  });

  test('Benutzerseite mit Dialogen: jedes Bedienelement erklärt sich', { tag: '@UI-07' }, async ({ page, worker }) => {
    worker.addUser('Anna');
    await page.goto('/users');
    await expect(page.getByTestId('user-row')).toHaveCount(1);
    expect(await unhinted(page)).toEqual([]);

    // „Benutzer anlegen“ und die einmalige Schlüsselanzeige (Modal)
    await page.getByTestId('add-user').click();
    await page.getByTestId('create-user-name').fill('Ben');
    expect(await unhinted(page)).toEqual([]);
    await page.getByTestId('create-user-submit').click();
    await expect(page.getByTestId('key-reveal')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
  });

  test('Statistik-Seite: jedes Bedienelement erklärt sich', { tag: ['@UI-07', '@UI-23'] }, async ({ page, worker }) => {
    void worker;
    await page.goto(`/stats?account=${DEMO_ID}&zone=${ZONE_ID}`);
    await expect(page.getByTestId('stats-tab')).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
  });

  test('Formasyon- und Chart-Seite', { tag: '@UI-07' }, async ({ page, worker, dashboard }) => {
    // 1207-A2: the clock mock with 30 days of history instead of all of it: the same formation buttons, a much shorter search
    worker.state.ratesSince = Math.floor(nowMs() / 1000) - 30 * 86400;
    await page.goto('/chart');
    await expect(page.getByRole('heading', { name: msg('nav.chart'), exact: true })).toBeVisible();
    expect(await unhinted(page)).toEqual([]);

    await dashboard.open(DEMO_ID);
    await dashboard.zone().getByRole('link', { name: msg('zone.header.test') }).click();
    await expect(page).toHaveURL(`/backtest?account=${DEMO_ID}&zone=${ZONE_ID}&tab=grid`);
    expect(await unhinted(page)).toEqual([]);
    await page.getByRole('navigation').getByRole('link', { name: msg('nav.chart') }).click();
    await expect(page).toHaveURL(`/chart?account=${DEMO_ID}`);
    await expect(cardRoot(page)).toBeVisible();
    expect(await unhinted(page)).toEqual([]);
    await openOverview(page);
    await expect(page.getByText(msg('chart.zone.priceRange'), { exact: true })).toBeVisible();
    // Die Karte hängt nicht an der Formationssuche, die Abdeckung schon: erst wenn sie fertig ist, kommen auf /chart die Formations-Knöpfe
    // (formation-form-CRB, formation-form-LIB, formation-forms-more, formation-d-badge; gemessen 95 → 99 Bedienelemente). Diese Wartezeit bleibt hier absichtlich.
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    expect(await unhinted(page)).toEqual([]);
  });
});

test.describe('UI-07 Hinweise: Verhalten', () => {
  test('(i) zeigt beim Hovern den Text, Escape schließt ihn', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    const hint = fieldHint(dashboard.zone(), msg('zone.field.gridStep'));
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toHaveCount(0);

    await hint.hover();
    await expect(tooltip).toContainText(msg('zone.field.gridStep.hint'));
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);

    // Maus weg und wieder her: öffnet erneut; danach nichts bleibt hängen
    await page.mouse.move(0, 0);
    await hint.hover();
    await expect(tooltip).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
  });

  test('Tastaturfokus zeigt den Hinweis', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.minPrice')).focus();
    await page.keyboard.press('Tab'); // → (i) des nächsten Feldes „Max Fiyat“
    await expect(page.getByRole('tooltip')).toHaveText(msg('zone.field.maxPrice.hint'));
  });

  test('Klick auf (i) verändert das Feld nicht', { tag: '@UI-07' }, async ({ page, worker, dashboard }) => {
    worker.setZones(DEMO_ID, [fullZone()]);
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    const sw = dashboard.zoneSwitch(msg('zone.breakout.trendOnly'));
    await expect(sw).toBeChecked();
    // Das (i) sitzt im <label> des Schalters: ein Klick darf ihn nicht umschalten
    await dashboard.zone().locator('label', { hasText: msg('zone.breakout.trendOnly') }).getByTestId('field-hint').click();
    await expect(sw).toBeChecked();
    await expect(page.getByTestId('unsaved-bar')).toBeHidden();
  });

  test('Mausklick auf (i) zeigt den Hinweis sofort, ohne die Verzögerung abzuwarten', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    const hint = fieldHint(dashboard.zone(), msg('zone.field.gridStep'));
    // Erst scrollen und das scroll-Ereignis abwarten: kommt es erst nach dem Klick an, schließt es den Hinweis (Scrollen des Ankers)
    await hint.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await hint.click();
    await expect(page.getByRole('tooltip')).toContainText(msg('zone.field.gridStep.hint'));
    // Ein zweiter Klick lässt ihn offen; erst das Verlassen schließt
    await hint.click();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  });

  test('Deaktivierter Button nennt den Grund', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    // Ohne Änderung ist „Speichern“ beim Prüfintervall gesperrt
    const save = page.getByTestId('general-settings').getByRole('button', { name: msg('common.save') });
    await expect(save).toBeDisabled();
    // Der Wrapper bekommt die Zeigerereignisse (der Button selbst hat pointer-events: none)
    await save.locator('xpath=..').hover();
    await expect(page.getByRole('tooltip')).toHaveText(msg('common.noChanges.hint'));
  });

  test('Der Tooltip liegt im Konto-Dialog über dem Dialog; Escape schließt erst ihn', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(null);
    await dashboard.openNewAccount();
    const dialog = page.locator('dialog');
    await dialog.locator('[data-tooltip-scope]').first().getByTestId('field-hint').hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toHaveText(msg('account.form.name.hint'));

    // Nicht hinter dem modalen <dialog> versteckt: an der Tooltip-Mitte liegt der Tooltip selbst
    // (elementFromPoint überspringt pointer-events:none, daher kurz einschalten)
    const onTop = await tooltip.evaluate((el) => {
      const node = el as HTMLElement;
      node.style.pointerEvents = 'auto';
      const r = node.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      node.style.pointerEvents = '';
      return hit === node || node.contains(hit);
    });
    expect(onTop).toBe(true);

    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('Der Hinweis öffnet auch, wenn Chromium pointerover ohne pointerout sendet', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    const zone = dashboard.zone();
    const hint = fieldHint(zone, msg('zone.field.gridStep'));
    // Nach dem Schließen der Kontoliste meldet Chromium mitunter nur pointerover (relatedTarget liegt im
    // React-Baum), aber kein pointerout. React leitet onPointerEnter dann nicht weiter.
    await hint.evaluate((el, related) => {
      const from = el.closest<HTMLElement>(related)!;
      el.dispatchEvent(
        new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', relatedTarget: from }),
      );
    }, '[data-testid="zone-card"]');
    await expect(page.getByRole('tooltip')).toContainText(msg('zone.field.gridStep.hint'));
  });

  for (const closeBy of ['Klick', 'Escape'] as const) {
    test(`Ein weiteres pointerover öffnet den geschlossenen Hinweis nicht neu (${closeBy})`, { tag: '@UI-07' }, async ({ page, dashboard }) => {
      await dashboard.open(DEMO_ID);
      await openSetup(dashboard.zone());
      const hint = fieldHint(dashboard.zone(), msg('zone.field.gridStep'));
      const tooltip = page.getByRole('tooltip');
      await hint.hover();
      await expect(tooltip).toBeVisible();
      if (closeBy === 'Klick') await page.mouse.down();
      else await page.keyboard.press('Escape');
      await expect(tooltip).toHaveCount(0);
      // Der Zeiger bleibt auf dem Icon; pointerover kommt erneut (Kind-Element, Layoutwechsel)
      await hint.evaluate((el) => el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
      await page.waitForTimeout(600);
      await expect(tooltip).toHaveCount(0);
      await page.mouse.up();
    });
  }

  test('Nicht abgeschnitten in der Zonenkarte (overflow-hidden)', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    const zone = dashboard.zone();
    await fieldHint(zone, msg('zone.field.orderType')).hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    const box = await tooltip.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    // Liegt im Top-Layer und damit nicht im Kartenrahmen gefangen
    expect(await tooltip.evaluate((el) => el.matches(':popover-open'))).toBe(true);
  });

  test('Laufende Bots: Button-Hinweis bei Hover', { tag: '@UI-07' }, async ({ page, worker, dashboard }) => {
    worker.setMetrics(DEMO_ID, RUNNING_METRICS);
    worker.setBotRunning(DEMO_ID);
    await dashboard.open(DEMO_ID);
    await page.getByTestId('bot-controls').getByRole('button', { name: msg('bot.stop') }).hover();
    await expect(page.getByRole('tooltip')).toHaveText(msg('bot.stop.hint'));
  });
});

test.describe('UI-07 Hinweise: Sprache', () => {
  test.use({ appLocale: 'de' });

  test('Der Hinweis folgt der gewählten Sprache', { tag: '@UI-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    await fieldHint(dashboard.zone(), msg('zone.field.gridStep', undefined, 'de')).hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('zone.field.gridStep.hint', undefined, 'de'));
  });
});
