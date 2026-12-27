/** ACC · Konten: Liste, Anlegen, Duplikat, Bearbeiten, Löschen, Auswahl, Kontowechsel, LIVE/DEMO-Kennzeichnung. */
import { DEMO_ID, LIVE_ID, MT5_PATH, expect, makeZone, test } from '../fixtures/test';
import { fmt, msg } from '../fixtures/i18n';
import { openOverview } from '../fixtures/card';
import { openAppMenu } from '../fixtures/phone';

test.describe('ACC Konten', () => {
  test('Kontoliste zeigt alle Konten', { tag: '@ACC-01' }, async ({ page, dashboard }) => {
    await dashboard.open(null);
    await expect(page.getByText(msg('account.picker.title', { page: msg('nav.dashboard') }))).toBeVisible();
    await expect(page.getByTestId('account-picker-card')).toHaveText([/^DEMOE2E Demo1001 · /, /^LIVEE2E Live2002 · /]);
    await dashboard.selectAccount(DEMO_ID);
    const options = await dashboard.accountOptions();
    await expect(options).toHaveText([/^E2E Demo \(1001\)DEMO$/, /^E2E Live \(2002\)LIVE$/]);
    await dashboard.closeAccountList();
  });

  test('Kontoauswahl lädt Zonen und allgemeine Einstellungen', { tag: '@ACC-06' }, async ({ page, dashboard }) => {
    await dashboard.open(null);
    await expect(page.getByText(msg('account.picker.title', { page: msg('nav.dashboard') }))).toBeVisible();

    await dashboard.selectAccount(DEMO_ID);
    await expect(page.getByText(msg('account.picker.title', { page: msg('nav.dashboard') }))).toBeHidden();
    await expect(page.getByTestId('zone-card')).toHaveCount(1);
    await expect(dashboard.symbolInput()).toHaveValue('USOUSD');
    await expect(page.getByLabel(msg('settings.interval'))).toHaveValue('2');

    // Wechsel auf ein Konto ohne Zonen: alte Zonen verschwinden, Intervall des neuen Kontos
    await dashboard.selectAccount(LIVE_ID);
    await expect(page.getByText(msg('zone.panel.empty.title'))).toBeVisible();
    await expect(page.getByLabel(msg('settings.interval'))).toHaveValue('1');
  });

  test('Kontowechsel lässt keine Laufzeitdaten des vorigen Kontos stehen', { tag: '@ACC-10' }, async ({ page, worker, dashboard }) => {
    worker.setBotRunning(DEMO_ID);
    await dashboard.open(DEMO_ID);
    await expect(dashboard.botStatus).toHaveText(msg('bot.status.running'));
    await expect(page.getByTestId('metric-positions')).toHaveAttribute('data-value', '3');
    await expect(page.getByTestId('metric-profit')).toHaveAttribute('data-value', fmt().money(-12.5));

    // Frisches Konto: Bot läuft nicht, noch keine Metrikdatei (GET /logs → metrics: null)
    await dashboard.selectAccount(LIVE_ID);
    await expect(dashboard.botStatus).toHaveText(msg('bot.status.stopped'));
    await expect(page.getByTestId('metric-positions')).toHaveAttribute('data-value', '0');
    await expect(page.getByTestId('metric-pending')).toHaveAttribute('data-value', '0');
    // Preis-Karte gibt es nicht mehr (#63): G/V des ersten Kontos (-12,50) darf nicht stehen bleiben
    await expect(page.getByTestId('metric-profit')).not.toHaveAttribute('data-value', fmt().money(-12.5));
    await expect(page.getByTestId('metric-profit')).toContainText(msg('metrics.engineStopped'));

    await dashboard.selectAccount(DEMO_ID);
    await expect(dashboard.botStatus).toHaveText(msg('bot.status.running'));
    await expect(page.getByTestId('metric-positions')).toHaveAttribute('data-value', '3');
  });

  test('Stream-Metriken eines anderen Kontos werden ignoriert', { tag: '@ACC-10' }, async ({ page, worker, dashboard }) => {
    worker.setZones(LIVE_ID, [makeZone()]);
    await dashboard.open(LIVE_ID);
    // Client-Navigation: das gewählte Konto bleibt im Store
    await page.getByRole('navigation').getByRole('link', { name: msg('nav.chart') }).click();
    await expect(page).toHaveURL(`/chart?account=${LIVE_ID}`);
    await expect(page.getByTestId('free-chart-panel')).toBeVisible();
    await openOverview(page);
    await expect.poll(() => worker.openSockets).toBeGreaterThan(0);
    const price = page.getByTestId('chart-stat-price');

    worker.pushMetrics({ account_id: LIVE_ID, price: 98.5 });
    await expect(price).toContainText(fmt().number(98.5));

    // Älterer Worker streamt allen das erste Konto → hier nicht anzeigen. Die RSI-Nachricht danach
    // zeigt, dass die DEMO-Nachricht (in Reihenfolge) schon verarbeitet ist.
    worker.pushMetricsToAll({ account_id: DEMO_ID, price: 97.25 });
    worker.pushMetrics({ account_id: LIVE_ID, rsi: 55.123 });
    await expect(page.getByTestId('chart-stat-rsi')).toContainText(
      fmt().number(55.123, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    );
    await expect(price).toContainText(fmt().number(98.5));

    // Ohne account_id (älterer Worker) wird weiter angezeigt
    worker.pushMetricsToAll({ price: 99.75 });
    await expect(price).toContainText(fmt().number(99.75));
  });

  test('Stream folgt dem gewählten Konto', { tag: '@ACC-10' }, async ({ page, worker, dashboard }) => {
    worker.setZones(LIVE_ID, [makeZone()]);
    await dashboard.open(DEMO_ID);
    await expect.poll(() => worker.socketAccounts).toEqual([DEMO_ID]);
    expect(new URL(worker.wsUrls.at(-1)!).searchParams.get('api_key')).toBe('e2e-key');

    // Kontowechsel: alter Stream zu, neuer mit ?account_id= des zweiten Kontos
    await dashboard.selectAccount(LIVE_ID);
    await expect.poll(() => worker.socketAccounts).toEqual([LIVE_ID]);

    await page.getByRole('navigation').getByRole('link', { name: msg('nav.chart') }).click();
    await expect(page).toHaveURL(`/chart?account=${LIVE_ID}`);
    await expect(page.getByTestId('free-chart-panel')).toBeVisible();
    await openOverview(page);
    await expect.poll(() => worker.socketAccounts).toEqual([LIVE_ID]);
    // Der Worker schickt diesem Stream die Metriken des zweiten Kontos (RSI, Live-Preis)
    worker.pushMetrics({ account_id: LIVE_ID, price: 98.5, rsi: 55.123 });
    await expect(page.getByTestId('chart-stat-price')).toContainText(fmt().number(98.5));
    await expect(page.getByTestId('chart-stat-rsi')).toContainText(
      fmt().number(55.123, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    );
  });

  test('LIVE/DEMO-Kennzeichnung', { tag: '@ACC-07' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await expect(page.getByTestId('env-badge')).toHaveText(msg('dashboard.env.demo'));

    await dashboard.selectAccount(LIVE_ID);
    await expect(page.getByTestId('env-badge')).toHaveText(msg('dashboard.env.live'));
  });

  test('Neues Konto: Pflichtfelder und Anlegen', { tag: '@ACC-02' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(null);
    await dashboard.openNewAccount();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: msg('account.dialog.new') })).toBeVisible();

    await dialog.getByRole('button', { name: msg('common.save') }).click();
    for (const message of [
      msg('account.validation.name'),
      msg('account.validation.login'),
      msg('account.validation.password'),
      msg('account.validation.server'),
      msg('account.validation.path'),
    ]) {
      await expect(dialog.getByText(message)).toBeVisible();
    }
    expect(worker.callsTo('POST', '/api/accounts')).toHaveLength(0);

    await dialog.getByPlaceholder(msg('account.form.name.placeholder')).fill('Neues Demo');
    await dialog.getByPlaceholder(msg('account.form.login.placeholder')).fill('3003');
    await dialog.getByPlaceholder(msg('account.form.password.placeholder')).fill('pw-' + 'neu');
    await dialog.getByPlaceholder(msg('account.form.server.placeholder')).fill('Broker-Demo');
    await dialog.getByLabel(msg('account.path.select.aria')).selectOption(MT5_PATH);
    await dialog.getByRole('button', { name: msg('common.save') }).click();

    await expect(dialog).toBeHidden();
    await expect(dashboard.accountSelect).toHaveText('Neues Demo (3003)');
    await expect((await dashboard.accountOptions()).filter({ hasText: 'Neues Demo (3003)' })).toHaveCount(1);
    const [call] = worker.callsTo('POST', '/api/accounts');
    expect(call.body).toMatchObject({ id: '3003', login: 3003, env_type: 'DEMO', mt5_path: MT5_PATH });
  });

  test('Doppelter Login: Rückfrage, kein zweites Konto', { tag: '@ACC-03' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(null);
    await dashboard.openNewAccount();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(msg('account.form.name.placeholder')).fill('Doppelt');
    await dialog.getByPlaceholder(msg('account.form.login.placeholder')).fill(DEMO_ID);
    await dialog.getByPlaceholder(msg('account.form.password.placeholder')).fill('pw-' + 'neu');
    await dialog.getByPlaceholder(msg('account.form.server.placeholder')).fill('Broker-Demo');
    await dialog.getByLabel(msg('account.path.select.aria')).selectOption(MT5_PATH);

    // „Bestehendes bearbeiten?“ (ConfirmModal über dem Formular) bestätigen → Formular wechselt auf das vorhandene Konto
    await dialog.getByRole('button', { name: msg('common.save') }).click();
    // Die Rückfrage liegt im Formular-<dialog> (Top Layer) → innerster passender Dialog
    const question = page.getByRole('dialog').filter({ hasText: msg('account.duplicate.title') }).last();

    // Escape schließt nur die Rückfrage, das Formular bleibt offen
    await expect(question).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question).toBeHidden();
    await expect(dialog.getByRole('heading', { name: msg('account.dialog.new') })).toBeVisible();
    await dialog.getByRole('button', { name: msg('common.save') }).click();

    await expect(question).toContainText(msg('account.duplicate.message', { name: 'E2E Demo', login: DEMO_ID }));
    await question.getByRole('button', { name: msg('account.action.edit'), exact: true }).click();
    await expect(question).toBeHidden();

    await expect(dialog.getByRole('heading', { name: msg('account.dialog.edit') })).toBeVisible();
    await expect(dialog.getByPlaceholder(msg('account.form.name.placeholder'))).toHaveValue('E2E Demo');
    await expect(dashboard.accountSelect).toHaveText(`E2E Demo (${DEMO_ID})`);
    expect(worker.callsTo('POST', '/api/accounts')).toHaveLength(0);
    expect(worker.state.accounts).toHaveLength(2);
  });

  test('Konto bearbeiten: Passwort bleibt, Änderung bleibt erhalten', { tag: '@ACC-04' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accountRow(DEMO_ID).getByRole('button', { name: msg('account.action.editTitle') }).click();
    const dialog = page.locator('dialog');
    const password = dialog.getByPlaceholder(msg('account.form.password.keep'));
    await expect(password).toHaveValue('');

    await dialog.getByPlaceholder(msg('account.form.name.placeholder')).fill('E2E Demo umbenannt');
    await dialog.getByRole('button', { name: msg('common.save') }).click();
    await expect(dialog).toBeHidden();

    const [call] = worker.callsTo('PUT', `/api/accounts/${DEMO_ID}`);
    expect(call.body).toMatchObject({ account_name: 'E2E Demo umbenannt', password: '' });
    expect(worker.state.accounts[0].password).toBe('pw-' + 'demo');

    await page.reload();
    await expect(page.getByTestId('account-picker-card').filter({ hasText: 'E2E Demo umbenannt' })).toHaveCount(1);
  });

  test('Konto löschen', { tag: '@ACC-05' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accountRow(DEMO_ID).getByRole('button', { name: msg('account.action.deleteTitle') }).click();
    const modal = page.getByRole('dialog').filter({ hasText: msg('acc.confirm.delete.title') }).last();
    await expect(modal).toContainText(`E2E Demo (${DEMO_ID}, DEMO)`);
    await expect(modal).toContainText(msg('acc.confirm.delete.info'));
    await expect(modal.getByTestId('account-confirm-warn')).toHaveCount(0);
    await modal.getByRole('button', { name: msg('account.action.delete') }).click();

    await expect(dashboard.accountRow(DEMO_ID)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dashboard.accountSelect).toHaveText(`E2E Live (${LIVE_ID})`);
    await expect((await dashboard.accountOptions()).filter({ hasText: 'E2E Demo (1001)' })).toHaveCount(0);
    expect(worker.callsTo('DELETE', `/api/accounts/${DEMO_ID}`)).toHaveLength(1);
    expect(worker.callsTo('POST', '/api/stop')).toHaveLength(0);
  });

  test('Bot aus den Einstellungen stoppen: erst die Rückfrage, dann POST /stop', { tag: '@ACC-16' }, async ({ page, worker, dashboard }) => {
    worker.setBotRunning(LIVE_ID);
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    const row = dashboard.accountRow(LIVE_ID);
    await expect(row.getByTestId('account-running')).toHaveText(msg('acc.tag.running'));
    await expect(dashboard.accountRow(DEMO_ID).getByRole('button', { name: msg('acc.stop') })).toHaveCount(0);

    await row.getByRole('button', { name: msg('acc.stop') }).click();
    const modal = page.getByRole('dialog').filter({ hasText: msg('acc.confirm.stop.title') }).last();
    await expect(modal).toContainText(`E2E Live (${LIVE_ID}, LIVE)`);
    expect(worker.callsTo('POST', '/api/stop')).toHaveLength(0);
    await modal.getByRole('button', { name: msg('acc.stop') }).click();

    await expect(row.getByTestId('account-running')).toHaveCount(0);
    expect(worker.callsTo('POST', '/api/stop')).toHaveLength(1);
    expect(worker.state.accounts).toHaveLength(2);
  });

  test('Laufenden Bot: Bearbeiten stoppt zuerst, das gewählte Konto bleibt', { tag: ['@ACC-16', '@ACC-04'] }, async ({ page, worker, dashboard }) => {
    worker.setBotRunning(LIVE_ID);
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accountRow(LIVE_ID).getByRole('button', { name: msg('account.action.editTitle') }).click();
    const modal = page.getByRole('dialog').filter({ hasText: msg('acc.confirm.edit.title') }).last();
    await expect(modal.getByTestId('account-confirm-warn')).toHaveText(msg('acc.confirm.edit.warn'));
    await modal.getByRole('button', { name: msg('acc.confirm.edit.label') }).click();

    const dialog = page.locator('dialog');
    const name = dialog.getByPlaceholder(msg('account.form.name.placeholder'));
    await expect(name).toHaveValue('E2E Live');
    expect(worker.callsTo('POST', '/api/stop')).toHaveLength(1);
    await name.fill('E2E Live neu');
    await dialog.getByRole('button', { name: msg('common.save') }).click();
    await expect(dialog).toBeHidden();

    expect(worker.callsTo('PUT', `/api/accounts/${LIVE_ID}`)).toHaveLength(1);
    await expect(dashboard.accountRow(LIVE_ID)).toContainText('E2E Live neu');
    await expect(dashboard.accountRow(DEMO_ID)).toContainText(msg('acc.tag.current'));
    await page.keyboard.press('Escape');
    await expect(dashboard.accountSelect).toHaveText(`E2E Demo (${DEMO_ID})`);
  });

  test('Escape im Kontoformular schließt nur das Formular, nicht die Einstellungen', { tag: '@ACC-16' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accounts.getByRole('button', { name: msg('account.action.new') }).click();
    const dialog = page.locator('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder(msg('account.form.name.placeholder')).focus();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(dashboard.accounts).toBeVisible();
    // Der Fokus kehrt zu „Neues Konto“ zurück und zeigt dessen Hinweis: das erste Escape schließt ihn, das zweite das Fenster
    await expect(page.getByRole('tooltip')).toHaveText(msg('account.action.add.hint'));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(dashboard.accounts).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dashboard.accounts).toBeHidden();
  });

  test('Löschen bei laufendem Bot: Warnung, erst Stopp, dann Löschen', { tag: ['@ACC-16', '@ACC-05'] }, async ({ page, worker, dashboard }) => {
    worker.setBotRunning(DEMO_ID);
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accountRow(DEMO_ID).getByRole('button', { name: msg('account.action.deleteTitle') }).click();
    const modal = page.getByRole('dialog').filter({ hasText: msg('acc.confirm.delete.title.running') }).last();
    await expect(modal.getByTestId('account-confirm-warn')).toHaveText(msg('acc.confirm.delete.warn.one'));
    await expect(modal).toContainText(msg('acc.confirm.delete.info.running'));
    await modal.getByRole('button', { name: msg('acc.confirm.delete.label.running') }).click();

    await expect(dashboard.accountRow(DEMO_ID)).toHaveCount(0);
    expect(worker.callsTo('POST', '/api/stop')).toHaveLength(1);
    expect(worker.callsTo('DELETE', `/api/accounts/${DEMO_ID}`)).toHaveLength(1);
    expect(worker.state.accounts.map((a) => String(a.id))).toEqual([LIVE_ID]);
  });

  test('Lässt sich der Bot nicht stoppen, bleibt das Konto', { tag: '@ACC-16' }, async ({ page, worker, dashboard }) => {
    worker.setBotRunning(DEMO_ID);
    worker.overrides.set('POST /api/stop', { status: 500, body: { detail: 'boom' } });
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accountRow(DEMO_ID).getByRole('button', { name: msg('account.action.deleteTitle') }).click();
    await page.getByRole('button', { name: msg('acc.confirm.delete.label.running') }).click();

    await expect(dashboard.accounts.getByRole('alert')).toHaveText(msg('acc.error.stop', { name: 'E2E Demo', message: 'boom' }));
    await expect(dashboard.accountRow(DEMO_ID)).toBeVisible();
    expect(worker.callsTo('DELETE', `/api/accounts/${DEMO_ID}`)).toHaveLength(0);
  });

  test('Mehrere Konten auf einmal löschen', { tag: ['@ACC-16', '@ACC-05'] }, async ({ page, worker, dashboard }) => {
    worker.setBotRunning(LIVE_ID);
    await dashboard.open(DEMO_ID);
    await dashboard.openAccounts();
    await dashboard.accounts.getByRole('checkbox', { name: msg('acc.selectAll', { n: 2 }) }).click();
    await dashboard.accounts.getByRole('button', { name: msg('acc.deleteSelected', { n: 2 }) }).click();
    const modal = page.getByRole('dialog').filter({ hasText: msg('acc.confirm.delete.title.many', { n: 2 }) }).last();
    await expect(modal.getByTestId('account-confirm-warn')).toHaveText(msg('acc.confirm.delete.warn.many', { names: 'E2E Live' }));
    await modal.getByRole('button', { name: msg('acc.confirm.delete.label.running') }).click();

    await expect(dashboard.accounts).toContainText(msg('acc.empty'));
    expect(worker.callsTo('POST', '/api/stop')).toHaveLength(1);
    expect(worker.state.accounts).toHaveLength(0);
    await page.keyboard.press('Escape');
    await expect(dashboard.accountPicker).toBeVisible();
  });

  test('Ein einziges Konto wird von selbst gewählt, keine Seite fragt danach', { tag: '@ACC-14' }, async ({ page, worker, dashboard }) => {
    worker.state.accounts = worker.state.accounts.filter((a) => String(a.id) === DEMO_ID);
    await dashboard.open(null);
    await expect(dashboard.accountSelect).toHaveText(`E2E Demo (${DEMO_ID})`);
    await expect(page.getByTestId('zone-card')).toHaveCount(1);
    await expect(page.getByTestId('account-picker')).toHaveCount(0);

    // Direkt geöffnete Statistik: das Konto steht ohne Auswahl in der Adresse
    await page.goto('/stats');
    await expect(page).toHaveURL(new RegExp(`account=${DEMO_ID}`));
    await expect(page.getByTestId('account-picker')).toHaveCount(0);
  });

  test('Ohne gewähltes Konto zeigen die Seiten nur die Kontowahl; ein Klick öffnet das Konto', { tag: '@ACC-15' }, async ({ page, worker, dashboard }) => {
    const anna = worker.addUser('Anna');
    worker.setOwner(LIVE_ID, anna.id);
    await dashboard.open(null);
    const picker = dashboard.accountPicker;
    await expect(picker.getByRole('heading', { name: msg('account.picker.title', { page: msg('nav.dashboard') }) })).toBeVisible();
    await expect(picker).toContainText(msg('account.picker.text', { page: msg('nav.dashboard') }));
    const cards = picker.getByTestId('account-picker-card');
    await expect(cards).toHaveCount(2);
    // Verschiedene Besitzer: der Admin sieht sie; ohne Besitzer gehört das Konto dem Admin
    await expect(cards.nth(0)).toContainText(`· ${msg('auth.role.admin')}`);
    await expect(cards.nth(1)).toContainText('· Anna');
    await expect(cards.nth(1)).toContainText('LIVE');
    // Es ist noch keine Seite offen: keine Steuerleiste, kein Menüpunkt als offen markiert
    await expect(page.getByTestId('control-bar')).toHaveCount(0);
    await expect(page.getByTestId('app-nav').locator('[aria-current]')).toHaveCount(0);

    await cards.filter({ hasText: 'E2E Demo' }).click();
    await expect(picker).toHaveCount(0);
    await expect(page.getByTestId('zone-card')).toHaveCount(1);
    await expect(page.getByTestId('control-bar')).toBeVisible();
    await expect(page.getByTestId('app-nav').locator('[aria-current]')).toHaveText(msg('nav.dashboard'));

    // Neu geladene Statistik ohne Konto (die Wahl wird nicht gespeichert): der Klick schreibt das Konto in die Adresse
    await page.goto('/stats');
    await page.getByTestId('account-picker-card').filter({ hasText: 'E2E Live' }).click();
    await expect(page).toHaveURL(new RegExp(`/stats\\?.*account=${LIVE_ID}`));
    await expect(page.getByTestId('account-picker')).toHaveCount(0);
  });

  test('Die Kontowahl steht auf allen vier Seiten an derselben Stelle, ohne Leiste und ohne markierten Menüpunkt', { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const path of ['/', '/chart', '/stats', '/backtest', '/backtest?tab=grid']) {
      await page.goto(path);
      const title = page.getByTestId('account-picker').getByRole('heading');
      await expect(title, path).toBeVisible();
      await expect(page.getByRole('combobox'), path).toHaveCount(0);
      await expect(page.getByRole('tab'), path).toHaveCount(0);
      // Nur die Glocke der App-Leiste (UI-40), keine auf der Seite
      await expect(page.getByTestId('formation-alarm'), path).toHaveCount(1);
      await expect(page.getByTestId('app-nav').getByTestId('formation-alarm'), path).toBeVisible();
      await expect(page.getByTestId('app-nav').locator('[aria-current]'), path).toHaveCount(0);
      // 56 px Navigation + 48 px Abstand
      expect(Math.round((await title.boundingBox())!.y), path).toBe(104);
    }
    // Backtest im Reiter Grid: nach der Wahl steht der Reiter wieder da
    await page.getByTestId('account-picker-card').first().click();
    await expect(page.getByTestId('backtest-controls')).toBeVisible();
  });

  test('Überschrift und Rahmen im Menü nennen die Seite, die nach der Wahl aufgeht', { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    await page.setViewportSize({ width: 1440, height: 900 });
    const nav = page.getByTestId('app-nav');
    const framed = nav.getByRole('link').filter({ has: page.getByTestId('nav-target') });
    await page.goto('/chart');
    for (const [href, key] of [['/chart', 'nav.chart'], ['/stats', 'nav.stats'], ['/backtest', 'nav.backtest'], ['/', 'nav.dashboard']] as const) {
      await nav.locator(`a[href="${href}"]`).filter({ hasText: msg(key) }).click();
      await expect(page.getByTestId('account-picker').getByRole('heading')).toHaveText(msg('account.picker.title', { page: msg(key) }));
      await expect(page.getByTestId('account-picker')).toContainText(msg('account.picker.text', { page: msg(key) }));
      await expect(framed).toHaveText(msg(key));
      await expect(nav.locator('[aria-current]')).toHaveCount(0);
    }
    // Nach der Wahl ist die Seite offen: gefüllt statt umrandet
    await page.getByTestId('account-picker-card').first().click();
    await expect(nav.locator('[aria-current]')).toHaveText(msg('nav.dashboard'));
    await expect(framed).toHaveCount(0);
  });

  test('Kommt die Seite nicht sofort, springt der Rahmen trotzdem mit dem Klick und ein Ring dreht', { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    // Vorab geladene Seiten wechseln sofort; hier wartet /stats wie auf einem langsamen Server
    await page.route(/\/stats[^/]*_rsc/, async (route) => {
      await held;
      await route.continue();
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/chart');
    const nav = page.getByTestId('app-nav');
    const stats = nav.getByRole('link', { name: msg('nav.stats'), exact: true });
    const chart = nav.getByRole('link', { name: msg('nav.chart'), exact: true });
    await expect(chart.getByTestId('nav-target')).toBeVisible();
    await stats.click();
    await expect(stats.getByTestId('nav-target')).toBeVisible();
    await expect(stats.locator('.animate-spin')).toBeVisible();
    await expect(chart.getByTestId('nav-target')).toHaveCount(0);
    await expect(page.getByTestId('account-picker').getByRole('heading')).toHaveText(msg('account.picker.title', { page: msg('nav.stats') }));
    await expect(page).toHaveURL(/\/chart/);
    release();
    await expect(page).toHaveURL(/\/stats/);
    await expect(stats.getByTestId('nav-target')).toBeVisible();
    await expect(stats.locator('.animate-spin')).toHaveCount(0);
  });

  // Am Telefon und im schmalen Fenster schließt der Klick das Menü: das Ziel darf nicht am Link hängen
  for (const [layout, width, height, from, to] of [
    ['Kopfzeile', 1440, 900, '/chart', 'stats'],
    ['☰-Menü im schmalen Fenster', 820, 1100, '/chart', 'stats'],
    ['Telefon, Chart', 390, 664, '/chart', 'stats'],
    ['Telefon, Statistik', 390, 664, '/stats', 'backtest'],
  ] as const) test(`Ein Konto, das vor der angeklickten Seite gewählt wird, öffnet diese Seite und nicht die alte (${layout})`, { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(new RegExp(`/${to}[^/]*_rsc`), async (route) => {
      await held;
      await route.continue();
    });
    await page.setViewportSize({ width, height });
    await page.goto(from);
    if (layout === 'Telefon, Chart') await openAppMenu(page);
    else if (width < 1024) await page.getByTestId('nav-menu').click();
    await page.getByTestId('app-nav').getByRole('link', { name: msg(`nav.${to}`), exact: true }).click();
    await expect(page.getByTestId('account-picker').getByRole('heading')).toHaveText(msg('account.picker.title', { page: msg(`nav.${to}`) }));
    if (width < 1024) await expect(page.getByTestId('nav-menu-panel')).toBeHidden();
    const live = page.getByTestId('account-picker-card').filter({ hasText: 'E2E Live' });
    await live.click();
    await expect(live).toHaveAttribute('aria-busy', 'true');
    await expect(page).toHaveURL(new RegExp(`${from}$`));
    release();
    await expect(page).toHaveURL(new RegExp(`/${to}\\?.*account=${LIVE_ID}`));
    await expect(page.getByTestId('account-picker')).toHaveCount(0);
  });

  test('Ein wartendes Konto verfällt auf einer Seite ohne Kontowahl und geht später nicht von selbst auf', { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(/\/stats[^/]*_rsc/, async (route) => {
      await held;
      await route.continue();
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/chart');
    const nav = page.getByTestId('app-nav');
    await nav.getByRole('link', { name: msg('nav.stats'), exact: true }).click();
    const live = page.getByTestId('account-picker-card').filter({ hasText: 'E2E Live' });
    await live.click();
    await expect(live).toHaveAttribute('aria-busy', 'true');
    await nav.getByRole('button', { name: msg('nav.tools') }).click();
    await page.getByTestId('nav-tool-grid-risk').click();
    await expect(page).toHaveURL(/\/tools\/grid-risk/);
    await expect(page.getByTestId('account-picker')).toHaveCount(0);
    release();
    await nav.getByRole('link', { name: msg('nav.chart'), exact: true }).click();
    await expect(page).toHaveURL(/\/chart/);
    // Der alte Fehler öffnete das Konto erst nach dem Einhängen: kurz warten, dann muss die Wahl noch dastehen
    await page.waitForTimeout(500);
    await expect(live).toBeVisible();
    await expect(live).not.toHaveAttribute('aria-busy', 'true');
    await expect(page).toHaveURL(/\/chart$/);
  });

  test('Bis die Kontoliste da ist, zeigen die Seiten nur „lädt“ und keine Leisten', { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(/\/accounts(\?.*)?$/, async (route) => {
      await held;
      await route.fallback();
    });
    for (const path of ['/', '/stats', '/backtest']) {
      await page.goto(path);
      await expect(page.getByTestId('accounts-loading'), path).toBeVisible();
      await expect(page.getByRole('combobox'), path).toHaveCount(0);
      await expect(page.getByRole('tab'), path).toHaveCount(0);
    }
    release();
    await expect(page.getByTestId('account-picker')).toBeVisible();
  });

  test('Ganz ohne Konten zeigen alle vier Seiten dieselbe Seite mit „Neues Konto“, ohne Leisten', { tag: '@ACC-15' }, async ({ page, worker }) => {
    worker.state.accounts = [];
    await page.setViewportSize({ width: 1440, height: 900 });
    const nav = page.getByTestId('app-nav');
    for (const [path, key] of [['/', 'nav.dashboard'], ['/chart', 'nav.chart'], ['/stats', 'nav.stats'], ['/backtest', 'nav.backtest'], ['/backtest?tab=grid', 'nav.backtest']] as const) {
      await page.goto(path);
      const picker = page.getByTestId('account-picker');
      const title = picker.getByRole('heading');
      await expect(title, path).toHaveText(msg('account.none.title', { page: msg(key) }));
      await expect(picker, path).toContainText(msg('account.none.text', { page: msg(key) }));
      await expect(picker.getByRole('button'), path).toHaveCount(1);
      await expect(picker.getByTestId('account-picker-add'), path).toContainText(msg('account.none.detail'));
      await expect(page.getByRole('combobox'), path).toHaveCount(0);
      await expect(page.getByRole('tab'), path).toHaveCount(0);
      await expect(page.getByTestId('control-bar'), path).toHaveCount(0);
      await expect(nav.locator('[aria-current]'), path).toHaveCount(0);
      await expect(nav.getByRole('link').filter({ has: page.getByTestId('nav-target') }), path).toHaveText(msg(key));
      expect(Math.round((await title.boundingBox())!.y), path).toBe(104);
    }
  });

  test('Das erste Konto öffnet die Seite, auf der es angelegt wurde', { tag: ['@ACC-15', '@ACC-02'] }, async ({ page, worker, dashboard }) => {
    worker.state.accounts = [];
    await page.goto('/stats');
    await dashboard.openNewAccount();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(msg('account.form.name.placeholder')).fill('Erstes Demo');
    await dialog.getByPlaceholder(msg('account.form.login.placeholder')).fill('3003');
    await dialog.getByPlaceholder(msg('account.form.password.placeholder')).fill('pw-' + 'neu');
    await dialog.getByPlaceholder(msg('account.form.server.placeholder')).fill('Broker-Demo');
    await dialog.getByLabel(msg('account.path.select.aria')).selectOption(MT5_PATH);
    await dialog.getByRole('button', { name: msg('common.save') }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/stats\?.*account=3003/);
    await expect(dashboard.accountPicker).toHaveCount(0);
  });

  test('Bekannt leere Kontoliste: ein Menüklick zeigt nicht wieder „lädt“', { tag: '@ACC-15' }, async ({ page, worker }) => {
    worker.state.accounts = [];
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/chart');
    const heading = page.getByTestId('account-picker').getByRole('heading');
    await expect(heading).toBeVisible();
    // Ab jetzt antwortet die Kontoliste nicht mehr
    await page.route(/\/accounts(\?.*)?$/, () => {});
    for (const key of ['nav.stats', 'nav.backtest', 'nav.dashboard', 'nav.chart'] as const) {
      await page.getByTestId('app-nav').getByRole('link', { name: msg(key), exact: true }).click();
      await expect(heading).toHaveText(msg('account.none.title', { page: msg(key) }));
      await expect(page.getByTestId('nav-target').locator('xpath=..').locator('.animate-spin')).toHaveCount(0);
      await expect(page.getByTestId('accounts-loading')).toHaveCount(0);
    }
  });

  for (const path of ['/', '/chart', '/stats', '/backtest']) test(`Kontoliste nicht geladen: ${path} sagt es und lädt auf Klick neu`, { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    let down = true;
    await page.route(/\/accounts(\?.*)?$/, (route) => (down ? route.abort() : route.fallback()));
    await page.goto(path);
    const picker = page.getByTestId('account-picker');
    await expect(picker.getByRole('heading')).toHaveText(msg('account.failed.title'));
    // Ohne Liste kein „Neues Konto“: der Benutzer hat vielleicht schon Konten
    await expect(picker.getByTestId('account-picker-add')).toHaveCount(0);
    const retry = picker.getByTestId('account-picker-retry');
    await retry.click();
    await expect(retry).not.toHaveAttribute('aria-busy', 'true');
    await expect(picker.getByRole('heading')).toHaveText(msg('account.failed.title'));
    down = false;
    await retry.click();
    await expect(picker.getByTestId('account-picker-card')).toHaveCount(2);
  });

  for (const path of ['/chart', '/stats', '/backtest', '/backtest?tab=grid']) test(`Neu geladen mit Konto in der Adresse, Kontoliste nicht geladen: ${path} sagt es und öffnet danach das Konto`, { tag: '@ACC-15' }, async ({ page, worker }) => {
    void worker;
    let down = true;
    await page.route(/\/accounts(\?.*)?$/, (route) => (down ? route.abort() : route.fallback()));
    await page.goto(`${path}${path.includes('?') ? '&' : '?'}account=${LIVE_ID}`);
    await expect(page.getByTestId('account-picker').getByRole('heading')).toHaveText(msg('account.failed.title'));
    await expect(page.getByRole('combobox')).toHaveCount(0);
    down = false;
    await page.getByTestId('account-picker-retry').click();
    await expect(page.getByTestId('account-picker')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`account=${LIVE_ID}`));
    await expect(page.getByRole('combobox', { name: msg('account.select.aria') })).toContainText('E2E Live');
  });

  for (const path of ['/chart', '/stats', '/backtest']) test(`Altes Konto in der Adresse, aber keine Konten mehr: ${path} bietet „Neues Konto“ und öffnet es`, { tag: ['@ACC-15', '@ACC-02'] }, async ({ page, worker, dashboard }) => {
    worker.state.accounts = [];
    await page.goto(`${path}?account=${DEMO_ID}`);
    await expect(page.getByTestId('account-picker').getByRole('heading')).toContainText('MT5');
    await expect(page).not.toHaveURL(/account=/);
    await dashboard.openNewAccount();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(msg('account.form.name.placeholder')).fill('Erstes Demo');
    await dialog.getByPlaceholder(msg('account.form.login.placeholder')).fill('3003');
    await dialog.getByPlaceholder(msg('account.form.password.placeholder')).fill('pw-' + 'neu');
    await dialog.getByPlaceholder(msg('account.form.server.placeholder')).fill('Broker-Demo');
    await dialog.getByLabel(msg('account.path.select.aria')).selectOption(MT5_PATH);
    await dialog.getByRole('button', { name: msg('common.save') }).click();
    await expect(page).toHaveURL(/account=3003/);
    await expect(page.getByTestId('account-picker')).toHaveCount(0);
  });

  test('Letztes Konto anderswo gelöscht: das Dashboard zeigt beim nächsten Öffnen „Neues Konto“ statt der Leiste', { tag: '@ACC-15' }, async ({ page, worker, dashboard }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await dashboard.open(DEMO_ID);
    const nav = page.getByTestId('app-nav');
    await nav.getByRole('link', { name: msg('nav.stats'), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/stats\\?.*account=${DEMO_ID}`));
    worker.state.accounts = [];
    await nav.getByRole('link', { name: msg('nav.dashboard'), exact: true }).click();
    await expect(page.getByTestId('account-picker').getByRole('heading')).toHaveText(msg('account.none.title', { page: msg('nav.dashboard') }));
    await expect(page.getByTestId('control-bar')).toHaveCount(0);
  });

  test('Zweite Zeile: Nummer nur neben einem eigenen Namen, Besitzer nur bei verschiedenen Besitzern', { tag: '@ACC-15' }, async ({ page, worker, dashboard }) => {
    const anna = worker.addUser('Anna');
    worker.setOwner(DEMO_ID, anna.id);
    worker.setOwner(LIVE_ID, anna.id);
    const [demo, live] = worker.state.accounts;
    demo.account_name = DEMO_ID;
    await dashboard.open(null);
    const cards = page.getByTestId('account-picker-card');
    await expect(cards.nth(0)).toHaveText(`DEMO${DEMO_ID}${demo.server}`);
    await expect(cards.nth(1)).toHaveText(`LIVEE2E Live${LIVE_ID} · ${live.server}`);
  });

  test('Neues Konto aus der Kontowahl: das Formular öffnet auch auf /stats, das neue Konto ist gewählt', { tag: ['@ACC-15', '@ACC-02'] }, async ({ page, worker, dashboard }) => {
    void worker;
    await page.goto('/stats');
    await dashboard.openNewAccount();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(msg('account.form.name.placeholder')).fill('Neues Demo');
    await dialog.getByPlaceholder(msg('account.form.login.placeholder')).fill('3003');
    await dialog.getByPlaceholder(msg('account.form.password.placeholder')).fill('pw-' + 'neu');
    await dialog.getByPlaceholder(msg('account.form.server.placeholder')).fill('Broker-Demo');
    await dialog.getByLabel(msg('account.path.select.aria')).selectOption(MT5_PATH);
    await dialog.getByRole('button', { name: msg('common.save') }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/stats\?.*account=3003/);
    await expect(dashboard.accountPicker).toHaveCount(0);
  });

  test('Telefon ohne Konten: oben nur Menü und Name, darunter „Neues Konto“', { tag: ['@ACC-15', '@UI-39'] }, async ({ page, worker }) => {
    worker.state.accounts = [];
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto('/chart');
    await expect(page.getByTestId('account-picker').getByRole('heading')).toHaveText(msg('account.none.title', { page: msg('nav.chart') }));
    await expect(page.getByTestId('phone-start-bar')).toBeVisible();
    await expect(page.getByTestId('chart-topbar')).toHaveCount(0);
    await expect(page.getByTestId('phone-toggle')).toHaveCount(0);
    const box = (await page.getByTestId('account-picker-add').boundingBox())!;
    expect([box.x, box.width]).toEqual([16, 358]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });

  test('Telefon: oben nur Menü und Name, keine orange Taste; nach der Wahl ist die Leiste zurück', { tag: ['@ACC-15', '@UI-39'] }, async ({ page, worker }) => {
    void worker;
    await page.setViewportSize({ width: 390, height: 664 });
    // Die Tasten waren beim letzten Mal ausgeblendet: das Menü muss trotzdem da sein
    await page.addInitScript(() => localStorage.setItem('chartfo-phone-buttons', JSON.stringify({ state: { buttons: false }, version: 0 })));
    await page.goto('/chart');
    await expect(page.getByTestId('account-picker')).toBeVisible();
    await expect(page.getByTestId('phone-toggle')).toHaveCount(0);
    await expect(page.getByTestId('chart-topbar')).toHaveCount(0);
    await expect(page.getByTestId('formation-alarm')).toHaveCount(0);
    await expect(page.getByTestId('phone-start-bar')).toContainText('ChartFo');
    const [first, second] = [page.getByTestId('account-picker-card').nth(0), page.getByTestId('account-picker-card').nth(1)];
    const [a, b] = [(await first.boundingBox())!, (await second.boundingBox())!];
    expect([a.x, a.width, a.height]).toEqual([16, 358, 64]);
    expect(b.y - a.y - a.height).toBe(8);
    await openAppMenu(page);
    await expect(page.getByTestId('app-nav').locator('[aria-current]')).toHaveCount(0);
    // Das Ziel steht am Telefon in der Überschrift und umrandet im Menü (1225-A3.3)
    await expect(page.getByTestId('app-nav').getByRole('link').filter({ has: page.getByTestId('nav-target') })).toHaveText(msg('nav.chart'));
    await page.keyboard.press('Escape');

    await first.click();
    await expect(page.getByTestId('phone-toggle')).toBeVisible();
    await page.getByTestId('phone-toggle').click();
    await expect(page.getByTestId('chart-topbar')).toBeVisible();
  });
});
