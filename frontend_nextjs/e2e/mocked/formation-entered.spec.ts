/**
 * "İşleme girdim" (1216-A9, FRM-77) auf der Seite /chart: Ballons an der Pille, Kennzeichen beim Worker (Mock), Reiter Girdiklerim, Füllung ohne Frage,
 * Ausstiege mit Bestätigung, Temizle, Filter im Geçmiş-Fenster, Zeilenklick. Die Kerzen sind eine synthetische Gartley (Kauf, Einstieg ≈ 106,417), wie im Handelsblock-Test.
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { seedFixtureTrend } from '../fixtures/formation-trend';
import { H4, zig, type Row } from '../fixtures/formation-rows';
import { openCardTab } from '../fixtures/card';

test.beforeEach(({ page }) => seedFixtureTrend(page));

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`;
const T0 = 1_760_000_000 - (1_760_000_000 % H4);
const GAR = zig([100, 130, 111.46, 122.92, 106.41], [18, 4, 4, 4], 3);
/** Einstieg 106,417: `open` geht ein und bleibt offen */
const STATES: Record<string, Row[]> = {
  open: [[107.5, 108.5, 106.7, 107.5]],
};

async function show(page: Page, worker: MockWorker, state: keyof typeof STATES) {
  const rows = [...GAR, ...STATES[state]].map((r, i) => [T0 + i * H4, r[0], r[1], r[2], r[3]]);
  const now = T0 + rows.length * H4;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  // die letzte M15-Kerze läuft (live_from): ihr Schluss ist der aktuelle Preis, den „İşlemden çıktım“ braucht
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, 107, 107, 107, 107]] };
  worker.state.ratesLive = { M15: now - 900 };
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await openCardTab(page, 'conditions');
  await expect(page.getByTestId('candidate-item').first()).toBeVisible();
}

const marks = (worker: MockWorker) => worker.state.enteredTrades.admin ?? [];
const balloon = (page: Page) => page.getByTestId('entered-balloon');

test('Ballon nach dem Einstieg: Evet, girdim schreibt ein Handels-Kennzeichen; die Pille zeigt işlemdesiniz', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  const pill = page.getByTestId('entered-pill');
  await expect(pill).toHaveAttribute('data-state', 'ask');
  await pill.click();
  await expect(balloon(page).getByTestId('entered-balloon-title')).toHaveText(msg('entered.ask.title'));
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'in');
  await expect.poll(() => marks(worker).length).toBe(1);
  expect(marks(worker)[0]).toMatchObject({ kind: 'trade', state: 'entered', source: 'card', symbol: 'EURUSD', form: 'GAR', from_fill: false });
  await expect(page.getByTestId('entered-mark-lines')).toBeVisible();
  // der Zähler am Reiter zählt den offenen Handel; die Liste zeigt die Zeile
  await expect(page.getByTestId('entered-count')).toHaveText('1');
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-header')).toHaveText(msg('entered.list.all', { orders: 0, open: 1, ended: 0 }));
  await expect(page.getByTestId('entered-open').getByTestId('entered-row')).toHaveCount(1);
});

test('„Hayır“ schreibt eine Antwort ohne Kennzeichen; die Pille fragt weiter', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.no') }).click();
  await expect.poll(() => marks(worker)[0]?.state).toBe('declined');
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'ask');
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-empty')).toBeVisible();
});

test('Der erste Klick auf einen anderen Kandidaten wählt nur; nur die gewählte Pille ist ein Knopf', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  // genau ein Knopf-Pille (die des gewählten Kandidaten) und kein Knopf in einem Knopf
  await expect(page.getByTestId('entered-pill')).toHaveCount(1);
  await expect(page.getByTestId('candidate-item').first().locator('button button')).toHaveCount(0);
  await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'valid');
  await expect(page.getByTestId('candidate-item').first().getByTestId('candidate-select')).toHaveAttribute('aria-pressed', 'true');
});

/** Setzt einen Emir für die Pille des gewählten Kandidaten (Schlüssel aus `data-order-key`) mit dem gegebenen Preis; `price: null` = der Einstieg des Handels */
async function seedOrder(page: Page, worker: MockWorker, price: number | null) {
  const pill = page.getByTestId('entered-pill');
  const orderKey = (await pill.getAttribute('data-order-key'))!;
  let orderPrice = price;
  if (orderPrice === null) {
    // der Einstieg des Handels: einmal „Evet, girdim“, den Preis aus dem Kennzeichen lesen, das Kennzeichen wieder löschen
    await pill.click();
    await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
    await expect.poll(() => marks(worker).length).toBe(1);
    orderPrice = (marks(worker)[0].trade as unknown as { entry: number }).entry;
    worker.state.enteredTrades.admin = [];
  }
  worker.state.enteredTrades.admin = [{
    key: orderKey, kind: 'order', state: 'entered', source: 'card', marked_at: T0 + 10, order_key: orderKey, symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy',
    order_price: orderPrice, kept_price: null, trade: null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 1,
  }];
  return { orderKey, orderPrice };
}

test('Ein Emir mit anderem Preis bleibt „emir verildi“; „Emri iptal ettim“ verlangt eine Bestätigung und löscht ohne Spur', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await seedOrder(page, worker, 100);
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'order');
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-orders').getByTestId('entered-row')).toHaveCount(1);
  await openCardTab(page, 'conditions');
  await page.getByTestId('entered-pill').click();
  await expect(balloon(page).getByRole('menuitem')).toHaveCount(1);
  await balloon(page).getByRole('menuitem', { name: msg('entered.orderCancel') }).click();
  await expect(balloon(page).getByTestId('entered-balloon-title')).toHaveText(msg('entered.confirm.title'));
  await balloon(page).getByRole('menuitem', { name: msg('entered.confirm.no') }).click();
  await expect(balloon(page).getByRole('menuitem', { name: msg('entered.orderCancel') })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(marks(worker)).toHaveLength(1);
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.orderCancel') }).click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.confirm.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(0);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'ask');
});

test('Kein Ballon bei einem Kandidaten im Aufbau', { tag: '@FRM-77' }, async ({ page, worker }) => {
  // nur die Punkte bis C: die Formation ist im Aufbau, die Pille ist kein Knopf
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = GAR.slice(0, 26).map((r, i) => [T0 + i * H4, r[0], r[1], r[2], r[3]]);
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[T0 + rows.length * H4 - 900, 100, 100, 100, 100]] };
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await openCardTab(page, 'conditions');
  await expect(page.getByTestId('entered-pill')).toHaveCount(0);
});

test('Füllung ohne Frage: der Emir wird beim Einstieg zum Handels-Kennzeichen, die Kennzeichen-Zeit bleibt; „Emrim dolmadı“ macht sie rückgängig', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await seedOrder(page, worker, null);
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'in');
  await expect.poll(() => marks(worker)[0]?.kind).toBe('trade');
  expect(marks(worker)).toHaveLength(1);
  expect(marks(worker)[0]).toMatchObject({ from_fill: true, marked_at: T0 + 10 });
  await expect(page.getByTestId('entered-mark-lines')).toContainText(/doldu/);
  await page.getByTestId('entered-pill').click();
  await expect(balloon(page).getByRole('menuitem', { name: msg('entered.exit') })).toBeVisible();
  await expect(balloon(page).getByRole('menuitem', { name: msg('entered.wrong') })).toHaveCount(0);
  await balloon(page).getByRole('menuitem', { name: msg('entered.notFilled') }).click();
  await expect.poll(() => marks(worker).length).toBe(0);
});

test('Ausstiege eines Handels: „Yanlış işaretledim“ mit Bestätigung, „İşlemden çıktım“ beendet; Temizle und Filter', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(1);
  // Yanlış işaretledim: erst Bestätigung, dann gelöscht
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.wrong') }).click();
  await expect(balloon(page).getByTestId('entered-balloon-title')).toHaveText(msg('entered.confirm.title'));
  await balloon(page).getByRole('menuitem', { name: msg('entered.confirm.no') }).click();
  expect(marks(worker)).toHaveLength(1);
  await page.keyboard.press('Escape');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.wrong') }).click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.confirm.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(0);
  // erneut kennzeichnen und aussteigen (der Preis kommt aus der laufenden M15-Kerze des Mocks)
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(1);
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.exit') }).click();
  await expect.poll(() => marks(worker)[0]?.ended).toBe(true);
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-ended').getByTestId('entered-row')).toHaveCount(1);
  await expect(page.getByTestId('entered-ended').getByTestId('entered-row-status')).toHaveAttribute('data-kind', 'exit');
  // Temizle: nur aus der Liste, der Worker behält die Zeile (scope=all)
  await page.getByTestId('entered-clear').click();
  await expect(page.getByTestId('entered-empty')).toBeVisible();
  await expect.poll(() => marks(worker)[0]?.cleared).toBe(true);
  await expect(page.getByTestId('entered-count')).toHaveCount(0);
});

test('Nach „İşlemden çıktım“ zeigen Pille, Karte, Menü und Chart „çıktınız“ mit Ergebnis', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'in');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.exit') }).click();
  await expect.poll(() => marks(worker)[0]?.ended).toBe(true);
  await expect.soft(page.getByTestId('entered-pill')).not.toHaveText(msg('entered.pill.in'));
  await expect.soft(page.getByTestId('formation-d-tag')).not.toHaveAttribute('data-main', msg('entered.tag.in'));
  await expect.soft(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'out');
  await expect.soft(page.getByTestId('entered-pill')).toHaveText(msg('entered.result.exit'));
  await expect.soft(page.getByTestId('formation-d-tag')).toHaveAttribute('data-main', msg('entered.result.exit'));
  // kein „açık · pip“ hinter „çıktınız“: der Stand der Formation gehört nicht mehr zum Nutzer
  await expect.soft(page.getByTestId('formation-d-tag')).toHaveAttribute('data-sub', '');
  await expect.soft(page.locator('[data-testid="formation-overlay"] line[data-role="entry"]').first()).not.toHaveAttribute('data-marked', 'true');
  await openCardTab(page, 'conditions');
  await expect.soft(page.getByTestId('entered-mark-exit')).toContainText('107');
  await page.getByTestId('entered-pill').click();
  await expect.soft(balloon(page).getByTestId('entered-balloon-title')).toHaveText(msg('entered.exited.title'));
  await expect.soft(balloon(page).getByTestId('entered-balloon-exit')).toContainText('107');
  await expect.soft(balloon(page).getByTestId('entered-balloon-now')).toHaveCount(0);
  await expect(balloon(page).getByRole('menuitem', { name: msg('entered.exit') })).toHaveCount(0);
  await expect(balloon(page).getByRole('menuitem')).toHaveText([msg('entered.wrong')]);
  await page.keyboard.press('Escape');
  // im Menü des Chart zusätzlich „Koşulları göster“
  await page.getByTestId('formation-d-tag-pill').click();
  const menu = page.getByTestId('entered-menu');
  await expect(menu.getByRole('menuitem')).toHaveText([msg('entered.menu.conditions'), msg('entered.wrong')]);
  // „Yanlış işaretledim“ löscht den Ausstieg mit: die Frage kommt wieder
  await menu.getByRole('menuitem', { name: msg('entered.wrong') }).click();
  await menu.getByRole('menuitem', { name: msg('entered.confirm.yes') }).click();
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'ask');
});

test('Nach „Temizle“ bleibt ein verlassener Handel gekennzeichnet: keine neue Frage, auch nach dem Neuladen', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'in');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.exit') }).click();
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'out');
  await openCardTab(page, 'entered');
  await page.getByTestId('entered-clear').click();
  await expect(page.getByTestId('entered-empty')).toBeVisible();
  await openCardTab(page, 'conditions');
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'out');
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-empty')).toBeVisible();
  await openCardTab(page, 'conditions');
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'out');
  await expect(page.getByTestId('entered-mark-exit')).toContainText('107');
});

test('Stop in der laufenden Kerze: Pille, Karte, Menü und Chart zeigen „bitti“ statt „işlemdesiniz“ und bieten keinen Ausstieg an', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'in');
  // das Nachrechnen hat den Stop gefunden (`ended` ohne `exit`), die Suche sieht den Handel noch offen
  const mark = marks(worker)[0];
  Object.assign(mark.trade!, { status: 'stopped', result_r: -1, end_time: mark.trade!.checked_to, stop_by: 'wick' });
  Object.assign(mark, { ended: true, result_pips: -120 });
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await openCardTab(page, 'conditions');
  const done = msg('entered.done', { result: msg('formation.hist.result.stop') });
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('entered-pill')).toHaveText(done);
  await expect(page.getByTestId('entered-mark-done')).toContainText('120');
  await expect(page.getByTestId('formation-d-tag')).toHaveAttribute('data-main', done);
  await expect(page.getByTestId('formation-d-tag')).toHaveAttribute('data-sub', '');
  await page.getByTestId('entered-pill').click();
  await expect(balloon(page).getByTestId('entered-balloon-title')).toHaveText(done);
  await expect(balloon(page).getByTestId('entered-balloon-now')).toHaveCount(0);
  await expect(balloon(page).getByRole('menuitem')).toHaveText([msg('entered.wrong')]);
});

test('Geçmiş-Filter „Girdiklerim“ zeigt auch geleerte Kennzeichen', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  worker.state.favorites[DEMO_ID] = ['EURUSD'];
  const trade = { key: 'GAR|H4|EURUSD|buy|1|1.1', symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', rule_version: 99, points: {}, entry: 1.1, stop: 1.09, tp1: 1.11, tp2: 1.12, tp_big: null, run: null, entry_time: T0, valid_at: T0 + H4, status: 'stopped', big_open: false, reentry_open: false, end_time: T0 + 2 * H4, stop_by: 'close', result_r: -1, partial: false, checked_to: T0 + 3 * H4 };
  worker.state.enteredTrades.admin = [{ key: trade.key, kind: 'trade', state: 'entered', source: 'card', marked_at: T0, order_key: null, symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', order_price: null, trade, kept_price: null, from_fill: false, filled_at: null, exit: null, result_pips: -100, ended: true, cleared: true, updated_at: 1 }];
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  // die Liste zeigt die geleerte Zeile nicht
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-empty')).toBeVisible();
  // das Fenster Geçmiş mit dem Filter zeigt sie
  await page.getByTestId('chart-rail-favorites').click();
  await page.getByTestId('fav-history').click();
  await page.getByTestId('history-filter-entered').click();
  await expect(page.getByTestId('history-row')).toHaveCount(1);
  await expect(page.getByTestId('history-result')).toHaveAttribute('data-kind', 'stop');
});

test('Zeilenklick in Girdiklerim stellt das Symbol um', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  const trade = { key: 'GAR|H4|GBPUSD|buy|1|1.3', symbol: 'GBPUSD', form: 'GAR', tf: 'H4', side: 'buy', rule_version: 99, points: {}, entry: 1.3, stop: 1.29, tp1: 1.31, tp2: 1.32, tp_big: null, run: null, entry_time: T0, valid_at: T0 + H4, status: 'open', big_open: false, reentry_open: false, end_time: null, stop_by: null, result_r: null, partial: false, checked_to: T0 + 3 * H4 };
  worker.state.enteredTrades.admin = [{ key: trade.key, kind: 'trade', state: 'entered', source: 'chart', marked_at: T0, order_key: null, symbol: 'GBPUSD', form: 'GAR', tf: 'H4', side: 'buy', order_price: null, trade, kept_price: null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 1 }];
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await openCardTab(page, 'entered');
  await page.getByTestId('entered-row').click();
  await expect(page).toHaveURL(/symbol=GBPUSD/);
});

test('Ausstiegsballon eines Handels von Hand: zeigt den aktuellen Stand und kein „Emrim dolmadı“', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await show(page, worker, 'open');
  await page.getByTestId('entered-pill').click();
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(1);
  await page.getByTestId('entered-pill').click();
  await expect(balloon(page).getByRole('menuitem', { name: msg('entered.exit') })).toBeEnabled();
  await expect(balloon(page).getByRole('menuitem', { name: msg('entered.notFilled') })).toHaveCount(0);
  await expect(balloon(page).getByTestId('entered-balloon-now')).toBeVisible();
});

test('Ballon bleibt im Panel der Karte; die Zeile in Girdiklerim nennt Zustand und Abstand zum nächsten Niveau', { tag: '@FRM-77' }, async ({ page, worker }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, worker, 'open');
  await page.getByTestId('entered-pill').click();
  const panel = (await page.locator('[data-testid="chart-panel"][data-panel="card"]').boundingBox())!;
  const box = (await balloon(page).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
  expect(box.x).toBeGreaterThanOrEqual(panel.x - 0.5);
  await balloon(page).getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(1);
  await openCardTab(page, 'entered');
  // Preis 107,000: TP1 (115,421) liegt näher als der Stop (97,408)
  const detail = page.getByTestId('entered-row').first().getByTestId('entered-row-detail');
  await expect(detail).toBeVisible();
  await expect(detail).toHaveText(/^TP1/);
});
