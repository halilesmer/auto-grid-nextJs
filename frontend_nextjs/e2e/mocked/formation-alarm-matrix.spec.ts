/**
 * Alarm-Menü als Matrix und Rechtsklick-Menüs (Plan 1202-A3, Entwürfe V05, M11, M12).
 * FRM-52 Alarm-Matrix und Takip als Stufe · FRM-53 Alarm per Rechtsklick
 */
import type { Page } from '@playwright/test';
import { parseRows } from '../../src/lib/formation/alarmRows';
import { rightClickChartCanvas } from '../fixtures/chart-alarm';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const KEY = 'grid-robot-formation-alarm';
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
/** Zeilen und Favoriten-Schalter liegen im Worker (1208-A1) */
const stored = (worker: MockWorker) => parseRows(worker.userPrefs.admin?.formation_alarm_rows);

async function open(page: Page, worker: MockWorker, local: Record<string, unknown> = {}, tab: 'history' | 'settings' = 'settings') {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.favorites[DEMO_ID] = ['EURUSD', 'GBPJPY'];
  await page.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key as string)) localStorage.setItem(key as string, JSON.stringify(value));
  }, [KEY, { enabled: [`${DEMO_ID}|US30`], rules: { [`${DEMO_ID}|US30`]: { events: { watch: true, valid: true, target: false }, system: true, sound: false } }, favoritesEnabled: [DEMO_ID], ...local }] as const);
  await page.goto(URL);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  await page.getByTestId('formation-alarm').click();
  if (tab === 'settings') await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
}

test.describe('FRM-52 Alarm-Matrix', () => {
  test('Geschichte links, Einstellungen rechts; das Menü öffnet auf dem Verlauf und ist 760 px breit', { tag: '@FRM-52' }, async ({ page, worker }) => {
    await open(page, worker, {}, 'history');
    const tabs = page.getByTestId('formation-alarm-panel').getByRole('tab');
    await expect(tabs.first()).toContainText(msg('formation.alarm.tab.history'));
    await expect(tabs.last()).toContainText(msg('formation.alarm.tab.settings'));
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    const width = (await page.getByTestId('formation-alarm-panel').evaluate((el) => (el.parentElement ?? el).getBoundingClientRect().width));
    expect(Math.round(width)).toBe(760);
  });

  test('Spalten, Gruppenköpfe und Zeilen: Alle Favoriten und jedes Produkt mit eigenem Alarm', { tag: '@FRM-52' }, async ({ page, worker }) => {
    await open(page, worker);
    const matrix = page.getByTestId('alarm-matrix');
    for (const key of ['scope', 'all', 'watch', 'valid', 'target', 'system', 'sound'] as const) await expect(matrix).toContainText(msg(`formation.alarm.col.${key}` as 'formation.alarm.col.all'));
    await expect(matrix).toContainText(msg('formation.alarm.group.stages'));
    await expect(matrix).toContainText(msg('formation.alarm.group.channels'));
    await expect(page.getByTestId('alarm-row-favorites')).toContainText(msg('formation.alarm.favorites'));
    await expect(page.getByTestId('alarm-row-US30')).toContainText('US30');
    await expect(page.getByTestId('alarm-cell-US30-watch')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('alarm-cell-US30-target')).toHaveAttribute('aria-checked', 'false');
    // Das Produkt lässt sich über × entfernen
    await page.getByTestId('formation-alarm-extra-US30').click();
    await expect(page.getByTestId('alarm-row-US30')).toHaveCount(0);
    await expect.poll(() => stored(worker).enabled).toEqual([]);
  });

  test('Bereiche Favoriler und Eklenenler: jeder Favorit hat eine Zeile, leere Kästchen erben, Klick legt eine eigene Zeile an, ↺ löscht sie', { tag: '@FRM-52' }, async ({ page, worker }) => {
    await open(page, worker);
    await expect(page.getByTestId('alarm-section-favorites')).toContainText(msg('formation.alarm.section.favorites'));
    await expect(page.getByTestId('alarm-section-extras')).toContainText(msg('formation.alarm.section.extras'));
    for (const symbol of ['EURUSD', 'GBPJPY']) await expect(page.getByTestId(`alarm-row-${symbol}`)).toHaveAttribute('data-own', 'false');
    // geerbt: Werte der Gruppenzeile, leer gezeichnet
    const target = page.getByTestId('alarm-cell-EURUSD-target');
    await expect(target).toHaveAttribute('data-inherited', 'true');
    const before = await target.getAttribute('aria-checked');
    const box = await page.getByTestId('alarm-cell-EURUSD-sound').boundingBox();
    await target.click();
    await expect(page.getByTestId('alarm-row-EURUSD')).toHaveAttribute('data-own', 'true');
    await expect(target).not.toHaveAttribute('data-inherited', 'true');
    await expect(target).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
    await expect.poll(() => stored(worker).enabled).toContain(`${DEMO_ID}|EURUSD`);
    // Das ↺ hat seinen Platz schon vorher: keine Spalte verschiebt sich
    expect((await page.getByTestId('alarm-cell-EURUSD-sound').boundingBox())!.x).toBeCloseTo(box!.x, 0);
    await page.getByTestId('formation-alarm-extra-EURUSD').click();
    await expect(page.getByTestId('alarm-row-EURUSD')).toHaveAttribute('data-own', 'false');
    await expect.poll(() => stored(worker).enabled).not.toContain(`${DEMO_ID}|EURUSD`);
    // US30 ist kein Favorit: Bereich Eklenenler
    await expect(page.getByTestId('alarm-row-US30')).toBeVisible();
  });

  test('Hinweise erklären geerbt (umrandet), eigen (gefüllt) und ↺', { tag: '@FRM-52' }, async ({ page, worker }) => {
    await open(page, worker);
    const tooltip = page.getByRole('tooltip');
    const column = msg('formation.alarm.col.target');
    const target = page.getByTestId('alarm-cell-EURUSD-target');
    await target.hover();
    await expect(tooltip).toContainText(msg('formation.alarm.cell.inherited.hint', { scope: 'EURUSD', column }));
    await page.mouse.move(0, 0);
    await target.click();
    await expect(page.getByTestId('alarm-row-EURUSD')).toHaveAttribute('data-own', 'true');
    await page.mouse.move(0, 0);
    await target.hover();
    await expect(tooltip).toContainText(msg('formation.alarm.cell.target.hint', { scope: 'EURUSD' }));
    await expect(tooltip).toContainText(msg('formation.alarm.cell.own.note', { scope: 'EURUSD' }));
    await page.mouse.move(0, 0);
    await page.getByTestId('formation-alarm-extra-EURUSD').hover();
    await expect(tooltip).toContainText(msg('formation.alarm.row.reset.hint', { symbol: 'EURUSD' }));
    // Die Zeile Favoriten und Produkte unter Eklenenler bekommen den Hinweis „eigen“ nicht
    await page.mouse.move(0, 0);
    await page.getByTestId('alarm-cell-US30-target').hover();
    await expect(tooltip).toContainText(msg('formation.alarm.cell.target.hint', { scope: 'US30' }));
    await expect(tooltip).not.toContainText(msg('formation.alarm.cell.own.note', { scope: 'US30' }));
  });

  test('Bereiche klappen auf und zu und bleiben nach dem Neuladen so', { tag: '@FRM-52' }, async ({ page, worker }) => {
    // zwei volle Seitenaufbauten
    test.slow();
    await open(page, worker);
    await page.getByTestId('alarm-section-extras').click();
    await expect(page.getByTestId('alarm-section-extras')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('alarm-row-US30')).toHaveCount(0);
    await page.getByTestId('alarm-section-favorites').click();
    await expect(page.getByTestId('alarm-row-favorites')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('formation-alarm')).toBeEnabled({ timeout: 30_000 });
    await page.getByTestId('formation-alarm').click();
    await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
    await expect(page.getByTestId('alarm-section-extras')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('alarm-row-US30')).toHaveCount(0);
    await page.getByTestId('alarm-section-extras').click();
    await expect(page.getByTestId('alarm-row-US30')).toBeVisible();
  });

  test('+ fügt ein Produkt hinzu: oben mit Auswahl des Bereichs, am Bereich direkt; Favoriler schreibt die Favoritenliste', { tag: '@FRM-52' }, async ({ page, worker }) => {
    // Die Klicks warten auf die Favoriten-Suche der Seite (Hauptthread). Auf dem CI-Runner dauert der Test 23–29 s (main) von 30 s und lief einmal über (32 s, PR 793);
    // die Suche selbst ist nicht langsamer geworden (Journal 2026-12-09-frz16-every-tf-ewo-close). Nur die Zeit, keine Prüfung ändert sich.
    test.slow();
    await open(page, worker);
    await page.getByTestId('alarm-add').click();
    await expect(page.getByTestId('alarm-add-menu')).toBeVisible();
    await page.getByTestId('alarm-add-menu-extras').click();
    // EURUSD ist Favorit und fehlt in der Liste
    await expect(page.getByTestId('alarm-add-option-XAUUSD')).toBeVisible();
    await expect(page.getByTestId('alarm-add-option-EURUSD')).toHaveCount(0);
    await page.getByTestId('alarm-add-option-XAUUSD').click();
    await expect(page.getByTestId('alarm-row-XAUUSD')).toBeVisible();
    await expect.poll(() => stored(worker).enabled).toContain(`${DEMO_ID}|XAUUSD`);
    await page.getByTestId('alarm-add-favorites').click();
    await page.getByTestId('alarm-add-search').fill('uso');
    await page.getByTestId('alarm-add-option-USOUSD').click();
    await expect.poll(() => worker.state.favorites[DEMO_ID]).toContain('USOUSD');
    await expect(page.getByTestId('alarm-row-USOUSD')).toHaveAttribute('data-own', 'false');
  });

  test('Hepsi: drei Zustände je Zeile und im Kopf, Zeile setzt und löscht alle Felder', { tag: '@FRM-52' }, async ({ page, worker }) => {
    worker.userPrefs.admin = { formation_alarm: { active: true, events: { watch: true, valid: true, target: true }, forms: ['ABCD'], system: true, sound: true } };
    // Erlaubnis „default“: die Spalte Bildirim ist nicht gesperrt, „Hepsi“ erfasst sie
    await page.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { get: () => 'default' });
      Notification.requestPermission = () => new Promise(() => {});
    });
    await open(page, worker);
    // Alle Favoriten: alles an → all; US30: teils → mixed; Kopf: mixed
    await expect(page.getByTestId('alarm-all-favorites')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('alarm-all-US30')).toHaveAttribute('aria-checked', 'mixed');
    await expect(page.getByTestId('alarm-all-header')).toHaveAttribute('aria-checked', 'mixed');
    // Klick auf „mixed“ wählt alles
    await page.getByTestId('alarm-all-US30').click();
    await expect(page.getByTestId('alarm-all-US30')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('alarm-all-header')).toHaveAttribute('aria-checked', 'true');
    // Klick auf „all“ im Kopf löscht alle Zeilen
    await page.getByTestId('alarm-all-header').click();
    for (const row of ['favorites', 'US30']) await expect(page.getByTestId(`alarm-all-${row}`)).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => worker.userPrefs.admin.formation_alarm).toMatchObject({ events: { watch: false, valid: false, target: false }, system: false, sound: false });
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|US30`]).toEqual({ events: { watch: false, valid: false, target: false }, system: false, sound: false, telegram: false, tfs: { M15: true, H1: true, H4: true, D1: true } });
    // Eine einzelne Zelle macht die Zeile wieder „mixed“
    await page.getByTestId('alarm-cell-US30-sound').click();
    await expect(page.getByTestId('alarm-all-US30')).toHaveAttribute('aria-checked', 'mixed');
  });

  test('Zelle der Zeile „Alle Favoriten“ geht in den Worker, Zelle eines Produkts in dessen Zeile; Takip ist neu und aus', { tag: '@FRM-52' }, async ({ page, worker }) => {
    worker.userPrefs.admin = { formation_alarm: { active: true, events: { valid: true, target: true }, forms: ['ABCD'], system: false, sound: false } };
    await open(page, worker);
    // Ein alter Wert ohne Takip: Takip ist aus
    await expect(page.getByTestId('alarm-cell-favorites-watch')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('alarm-cell-favorites-watch').click();
    await expect.poll(() => worker.userPrefs.admin.formation_alarm).toMatchObject({ events: { watch: true, valid: true, target: true } });
    await page.getByTestId('alarm-cell-US30-target').click();
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|US30`]?.events.target).toBe(true);
  });

  test('Ohne Erlaubnis des Browsers ist die Spalte Bildirim blass und gesperrt, der Hinweis sagt warum', { tag: '@FRM-52' }, async ({ page, worker }) => {
    await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'denied' }));
    await open(page, worker);
    const cell = page.getByTestId('alarm-cell-US30-system');
    await expect(cell).toHaveAttribute('aria-disabled', 'true');
    await expect(cell).toHaveAttribute('aria-checked', 'false');
    await cell.click({ force: true });
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|US30`]?.system).toBe(true);
    // Der Zeiger stand schon auf der Zelle: erst weg, dann hin, sonst gibt es kein Enter-Ereignis
    await page.mouse.move(0, 0);
    await cell.hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('formation.alarm.cell.system.blocked.hint'), { timeout: 10_000 });
  });

  test('Die alten Abschnitte Alarm-Schalter, Weitere Produkte, Ereignisse und Kanäle sind weg', { tag: '@FRM-52' }, async ({ page, worker }) => {
    await open(page, worker);
    const panel = page.getByTestId('formation-alarm-panel');
    await expect(panel.locator('#formation-alarm-enabled')).toHaveCount(0);
    await expect(panel.getByText(msg('formation.alarm.extras'), { exact: true })).toHaveCount(0);
    await expect(panel.locator('#formation-alarm-valid, #formation-alarm-target, #formation-alarm-system, #formation-alarm-sound')).toHaveCount(0);
    await expect(page.getByTestId('formation-alarm-banner')).toBeVisible();
    await expect(page.getByTestId('formation-alarm-form-ABCD')).toBeVisible();
  });

  test('Rollbalken im Menü sind in Ruhe unsichtbar und erscheinen beim Überfahren', { tag: '@FRM-52' }, async ({ page, worker }) => {
    await open(page, worker);
    const matrix = page.locator('[data-testid="alarm-matrix"] .alarm-scroll');
    const color = () => matrix.evaluate((el) => getComputedStyle(el).scrollbarColor);
    expect(await color()).toContain('rgba(0, 0, 0, 0)');
    await matrix.hover();
    expect(await color()).not.toBe('rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)');
  });
});

test.describe('FRM-53 Alarm per Rechtsklick', () => {
  const chartRightClick = rightClickChartCanvas;

  test('Grafik: Alarm für ein Produkt ohne Favorit anlegen, ändern und entfernen', { tag: '@FRM-53' }, async ({ page, worker }) => {
    await open(page, worker, { favoritesEnabled: [], enabled: [], rules: {} }, 'history');
    await page.keyboard.press('Escape');
    await chartRightClick(page);
    await page.getByRole('menuitem', { name: new RegExp(`^${msg('formation.alarm.ctx.create')}`) }).click();
    await page.getByTestId('symbol-alarm-create').click();
    await expect.poll(() => stored(worker).enabled).toEqual([`${DEMO_ID}|EURUSD`]);
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|EURUSD`]).toMatchObject({ events: { watch: false, valid: true, target: true } });
    // Zweiter Rechtsklick: Alarmı düzenle ändert sofort, Alarmı kaldır löscht die Zeile
    await chartRightClick(page);
    await page.getByRole('menuitem', { name: new RegExp(`^${msg('formation.alarm.ctx.edit')}`) }).click();
    await page.getByRole('menuitemcheckbox', { name: msg('formation.alarm.event.watch') }).click();
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|EURUSD`]?.events.watch).toBe(true);
    await page.keyboard.press('Escape');
    await chartRightClick(page);
    await page.getByRole('menuitem', { name: msg('formation.alarm.ctx.remove') }).click();
    await expect.poll(() => stored(worker).enabled).toEqual([]);
  });

  test('Favorit mit Alle Favoriten: das Menü nennt den vorhandenen Alarm; „ayrı aşamalar“ legt eine eigene Zeile an', { tag: '@FRM-53' }, async ({ page, worker }) => {
    await open(page, worker, { enabled: [], rules: {} }, 'history');
    await page.keyboard.press('Escape');
    await chartRightClick(page);
    await expect(page.getByTestId('symbol-alarm-favorite-note')).toContainText(msg('formation.alarm.ctx.favorite.on'));
    await page.getByRole('menuitem', { name: new RegExp(`^${msg('formation.alarm.ctx.separate')}`) }).click();
    await page.getByTestId('symbol-alarm-create').click();
    await expect.poll(() => stored(worker).enabled).toEqual([`${DEMO_ID}|EURUSD`]);
  });

  test('Rechtsklick auf eine Zeichnung oder ein Bedienelement öffnet das Alarm-Menü nicht', { tag: '@FRM-53' }, async ({ page, worker }) => {
    await open(page, worker, {}, 'history');
    await page.keyboard.press('Escape');
    await page.getByTestId('formation-alarm').click({ button: 'right' });
    await expect(page.getByTestId('symbol-alarm-menu')).toHaveCount(0);
  });

  test('Favoriten-Liste: Rechtsklick auf eine Zeile legt den Alarm an, die Glocke steht neben dem Produkt', { tag: '@FRM-53' }, async ({ page, worker }) => {
    await open(page, worker, { favoritesEnabled: [], enabled: [], rules: {} }, 'history');
    await page.keyboard.press('Escape');
    await page.getByTestId('chart-rail-favorites').click();
    const row = page.locator('[data-testid="favorites-row"][data-symbol="GBPJPY"]');
    await expect(row).toBeVisible();
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: new RegExp(`^${msg('formation.alarm.ctx.create')}`) }).click();
    await page.getByTestId('symbol-alarm-create').click();
    await expect(row.getByTestId('favorites-row-alarm')).toBeVisible();
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: msg('formation.alarm.ctx.remove') }).click();
    await expect(row.getByTestId('favorites-row-alarm')).toHaveCount(0);
  });
});
