/**
 * Meldungen des Formationsalarms kommen vom Worker (plan 1219-A1, Phase 4): Verlauf auf dem Worker, Karte beim Öffnen,
 * Aufräumen des alten Browser-Speichers, Warnung bei ausgeschalteter Alarm-Suche des Workers.
 * FRM-84 Meldungen vom Worker
 */
import type { Page } from '@playwright/test';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, expect, test } from '../fixtures/test';

const KEY = 'grid-robot-formation-alarm';
const SEEN = 'grid-robot-formation-alarm-seen';
const URL = `/chart?account=${DEMO_ID}&tf=M15`;
const gartley = (symbol: string) => msg('formation.alarm.notice.both', { form: msg('formation.form.GAR'), side: msg('formation.side.buy'), symbol, tf: 'H4', point: 'D' });

async function init(page: Page, stored: Record<string, unknown>, seen?: number) {
  await page.addInitScript(
    ([key, json, seenKey, seenJson]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, json);
      if (seenJson && !localStorage.getItem(seenKey)) localStorage.setItem(seenKey, seenJson);
    },
    [KEY, JSON.stringify({ prefs: { events: { valid: true, target: true }, forms: ['GAR'], system: false }, enabled: [`${DEMO_ID}|EURUSD`], favoritesEnabled: [], ...stored }), SEEN, seen === undefined ? '' : JSON.stringify({ [`admin|${DEMO_ID}`]: seen })] as const,
  );
}

/** Öffnet den Chart und wartet, bis die Seite wirklich da ist: der erste Aufruf auf einem kalten CI-Server braucht länger als die üblichen 7 s (main-Lauf 51743051237) */
async function openChart(page: Page) {
  await page.goto(URL);
  await expect(page.getByTestId('chart-workspace')).toBeVisible({ timeout: 20_000 });
}

async function openFormationTab(page: Page) {
  await page.getByTestId('settings-open').click();
  await expect(page.getByTestId('settings-dialog')).toBeVisible();
  await page.getByTestId('settings-nav-notifications').click();
  await page.getByTestId('settings-tab-formation').click();
  await expect(page.getByTestId('settings-formation-alarm')).toBeVisible();
}

test.describe('FRM-84 Meldungen vom Worker', () => {
  test('Der gemerkte Stand und der Verlauf im Browser werden einmal gelöscht, die übrigen Felder bleiben', { tag: '@FRM-84' }, async ({ page, worker }) => {
    void worker;
    await init(page, { account: DEMO_ID, memory: { [`${DEMO_ID}|EURUSD`]: { k: { valid: true, target: true } } }, history: { [DEMO_ID]: [{ id: 'h', at: 1, key: 'k', symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', events: ['valid'], batch: 'single' }] } });
    await openChart(page);
    await expect.poll(() => page.evaluate((key) => Object.keys(JSON.parse(localStorage.getItem(key) ?? '{}')).sort().join(','), KEY)).not.toMatch(/memory|history/);
    const kept = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), KEY);
    expect(kept.account).toBe(DEMO_ID);
    // Die Felder des Benutzers (enabled, prefs) gehen bei der Übernahme in den Worker; der Stand des Geräts (account) bleibt
    expect(kept.prefs).toBeUndefined();
    // Auch eine spätere Speicherung (Konto wählen) bringt die alten Felder nicht zurück
    await page.reload();
    await expect(page.getByTestId('chart-workspace')).toBeVisible();
    expect(await page.evaluate((key) => 'memory' in JSON.parse(localStorage.getItem(key) ?? '{}') || 'history' in JSON.parse(localStorage.getItem(key) ?? '{}'), KEY)).toBe(false);
  });

  test('Ein neues Gerät ohne gemerkte Nummer zeigt den alten Verlauf nicht als Meldung, merkt aber die höchste Nummer', { tag: '@FRM-84' }, async ({ page, worker }) => {
    for (let i = 0; i < 3; i++) worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid'] });
    await init(page, {});
    await openChart(page);
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), SEEN)).toContain('3');
    await page.waitForTimeout(500);
    await expect(page.getByText(msg('formation.alarm.notice.since', { count: 3 }))).toHaveCount(0);
  });

  test('Beim Öffnen kommen nur Einträge nach der gemerkten Nummer als Karte „seit dem letzten Öffnen“; die Abfrage nennt die Nummer', { tag: '@FRM-84' }, async ({ page, worker }) => {
    for (let i = 0; i < 5; i++) worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid'] });
    await init(page, {}, 3);
    await openChart(page);
    await expect(page.getByText(msg('formation.alarm.notice.since', { count: 2 }))).toBeVisible();
    const calls = worker.callsTo('GET', '/api/me/formation-alarm/history');
    expect(calls.some((c) => c.query.get('since') === '3' && c.query.get('account') === DEMO_ID)).toBe(true);
  });

  for (const count of [1, 5])
    test(`Mit einem Stop darunter fragt die Karte beim Öffnen nicht nach dem Einstieg (${count})`, { tag: '@FRM-85' }, async ({ page, worker }) => {
      for (let i = 0; i < count; i++) worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: [i === 0 ? 'stop' : 'valid'] });
      await init(page, {}, 0);
      await openChart(page);
      await expect(page.getByText(msg('formation.alarm.notice.since.stop', { count }))).toBeVisible();
      await expect(page.getByText(msg('formation.alarm.notice.since', { count }))).toHaveCount(0);
    });

  for (const [event, label] of [['myTp1', 'success'], ['myTp2', 'success'], ['myStop', 'danger']] as const) {
    test(`Meldung eines eigenen Handels (${event}): eigene Karte, Etikett im Verlauf, bei mehreren eine Sammelkarte beim Öffnen`, { tag: '@FRM-86' }, async ({ page, worker }) => {
      worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: [event] });
      await init(page, {}, 0);
      await openChart(page);
      await expect(page.getByText(msg('formation.alarm.notice.since.mine', { count: 1 }))).toBeVisible();
      await page.getByTestId('formation-alarm').click();
      const item = page.getByTestId('formation-alarm-history-item').first().getByText(msg(`formation.alarm.history.event.${event}`));
      await expect(item).toBeVisible();
      await expect(item).toHaveClass(new RegExp(`text-${label}`));
    });
  }

  test('Ein zweites Gerät sieht denselben Verlauf und dieselbe Live-Meldung wie das erste', { tag: '@FRM-84' }, async ({ page, worker, browser }) => {
    const { MockWorker } = await import('../fixtures/mock-worker');
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    const otherWorker = new MockWorker();
    worker.linkDevice(otherWorker);
    await otherWorker.install(otherPage);
    worker.seedAlarm(DEMO_ID, { symbol: 'GBPUSD', form: 'ABCD', tf: 'H1', events: ['valid'] });
    await init(page, {}, 1);
    await init(otherPage, {}, 1);
    await openChart(page);
    await openChart(otherPage);
    for (const p of [page, otherPage]) await expect(p.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    worker.pushAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid', 'target'] });
    await expect(page.getByText(gartley('EURUSD'))).toBeVisible();
    await expect(otherPage.getByText(gartley('EURUSD'))).toBeVisible();
    // Der Verlauf in beiden: die gleichen zwei Einträge
    for (const p of [page, otherPage]) {
      await p.getByTestId('formation-alarm').click();
      await p.getByRole('tab', { name: new RegExp(`^${msg('formation.alarm.tab.history')}`) }).click();
      await expect(p.getByTestId('formation-alarm-history-item')).toHaveCount(2);
    }
    await other.close();
  });

  test('Die Meldung bleibt auch nach einem Verbindungsabbruch nicht verloren: der Browser holt sie nach', { tag: '@FRM-84' }, async ({ page, worker }) => {
    await init(page, {}, 0);
    await openChart(page);
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    worker.wsRefuse = true;
    worker.dropWebSockets();
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'false');
    worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid', 'target'] });
    worker.wsRefuse = false;
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true', { timeout: 30_000 });
    await expect(page.getByText(gartley('EURUSD'))).toBeVisible();
  });

  test('Ist die Alarm-Suche des Workers aus, steht in Einstellungen › Formasyon alarmı eine Warnung', { tag: '@FRM-84' }, async ({ page, worker }) => {
    worker.alarm.enabled = false;
    await init(page, { account: DEMO_ID });
    await openChart(page);
    await openFormationTab(page);
    await expect(page.getByTestId('settings-fa-worker-off')).toContainText(msg('sdlg.fa.workerOff.title'));
    await expect(page.getByTestId('settings-fa-worker-off')).toContainText('FORMATION_ALARM_WORKER');
  });

  test('Läuft die Alarm-Suche des Workers, gibt es keine Warnung', { tag: '@FRM-84' }, async ({ page, worker }) => {
    void worker;
    await init(page, { account: DEMO_ID });
    await openChart(page);
    await openFormationTab(page);
    await expect(page.getByTestId('settings-fa-worker-off')).toHaveCount(0);
  });
});
