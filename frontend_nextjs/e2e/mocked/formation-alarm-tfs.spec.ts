/**
 * Formationsalarm: Zeiteinheiten in der Matrix und verschiebbares Fenster (Plan 1215-A1).
 * FRM-74 Zeiteinheiten-Spalten, Erbe und Kopie, „Hepsi“ unberührt, Fenster 970 px, gleiche Höhe, Verschieben
 */
import { openAlarm } from '../fixtures/alarm';
import type { Locator, Page } from '@playwright/test';
import { parseRows } from '../../src/lib/formation/alarmRows';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const KEY = 'chartfo-formation-alarm';
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
const TFS = ['M15', 'H1', 'H4', 'D1'] as const;
const stored = (worker: MockWorker) => parseRows(worker.userPrefs.admin?.formation_alarm_rows);

async function open(page: Page, worker: MockWorker, tab: 'history' | 'settings' = 'settings', path = URL) {
  await page.setViewportSize({ width: 1440, height: 900 });
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.favorites[DEMO_ID] = ['EURUSD'];
  // US30: alter Eintrag ohne Zeiteinheiten (vor 1215-A1)
  await page.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key as string)) localStorage.setItem(key as string, JSON.stringify(value));
  }, [KEY, { enabled: [`${DEMO_ID}|US30`], rules: { [`${DEMO_ID}|US30`]: { events: { watch: true, valid: true, target: false }, system: false, sound: false } }, favoritesEnabled: [DEMO_ID] }] as const);
  await page.goto(path);
  if (path === URL) await expect(page.getByTestId('chart-topbar')).toBeVisible();
  else await expect(page.getByTestId('formation-alarm')).toBeEnabled();
  await openAlarm(page, tab);
}

const panel = (page: Page) => page.getByRole('dialog', { name: msg('formation.alarm.menu') });

/** Einblend-Animation und Layout setzen sich: das Kästchen zweimal gleich gemessen */
async function stableBox(l: Locator) {
  let prev = await l.boundingBox();
  for (let i = 0; i < 40; i++) {
    await l.page().waitForTimeout(50);
    const cur = await l.boundingBox();
    if (prev && cur && prev.x === cur.x && prev.y === cur.y && prev.width === cur.width && prev.height === cur.height) return cur;
    prev = cur;
  }
  return prev!;
}

test.describe('FRM-74 Zeiteinheiten im Formationsalarm', () => {
  test('Vier Spalten hinter den Kanälen; alte Zeilen haben alle vier an', { tag: '@FRM-74' }, async ({ page, worker }) => {
    await open(page, worker);
    const matrix = page.getByTestId('alarm-matrix');
    await expect(matrix).toContainText(msg('formation.alarm.matrix'));
    await expect(matrix).toContainText(msg('formation.alarm.group.tfs'));
    const xs: number[] = [];
    for (const field of ['sound', ...TFS]) xs.push((await page.getByTestId(`alarm-cell-US30-${field}`).boundingBox())!.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs); // Reihenfolge Ses, M15, H1, H4, D1
    for (const tf of TFS) {
      await expect(page.getByTestId(`alarm-cell-US30-${tf}`)).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByTestId(`alarm-cell-favorites-${tf}`)).toHaveAttribute('aria-checked', 'true');
    }
    await expect(page.getByTestId('alarm-dead-US30')).toHaveCount(0);
    // Jede neue Spalte hat einen Hinweis
    for (const tf of TFS) await expect(page.getByTestId(`alarm-cell-US30-${tf}`)).toBeVisible();
  });

  test('Hepsi (Zeile und Kopf) berührt die Zeiteinheiten nicht', { tag: '@FRM-74' }, async ({ page, worker }) => {
    await open(page, worker);
    await page.getByTestId('alarm-cell-US30-H4').click();
    await expect(page.getByTestId('alarm-cell-US30-H4')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('alarm-all-US30').click();
    await page.getByTestId('alarm-all-header').click();
    await page.getByTestId('alarm-all-header').click();
    await expect(page.getByTestId('alarm-cell-US30-H4')).toHaveAttribute('aria-checked', 'false');
    for (const tf of ['M15', 'H1', 'D1'] as const) await expect(page.getByTestId(`alarm-cell-US30-${tf}`)).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|US30`]?.tfs).toEqual({ M15: true, H1: true, H4: false, D1: true });
  });

  test('Erbe und Kopie: ein Klick kopiert die Favoriten-Zeile; ohne Zeiteinheit steht „bildirmez“; ↺ stellt zurück', { tag: '@FRM-74' }, async ({ page, worker }) => {
    await open(page, worker);
    // Favoriten-Zeile: M15 aus → der erbende Favorit zeigt es als umrandeten, leeren Haken
    await page.getByTestId('alarm-cell-favorites-M15').click();
    const inherited = page.getByTestId('alarm-cell-EURUSD-M15');
    await expect(inherited).toHaveAttribute('data-inherited', 'true');
    await expect(inherited).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('alarm-cell-EURUSD-H1')).toHaveAttribute('aria-checked', 'true');
    // Klick auf H1: Kopie der Favoriten-Zeile mit H1 aus
    await page.getByTestId('alarm-cell-EURUSD-H1').click();
    await expect(page.getByTestId('alarm-row-EURUSD')).toHaveAttribute('data-own', 'true');
    await expect.poll(() => stored(worker).rules[`${DEMO_ID}|EURUSD`]?.tfs).toEqual({ M15: false, H1: false, H4: true, D1: true });
    await expect(page.getByTestId('alarm-dead-EURUSD')).toHaveCount(0);
    for (const tf of ['H4', 'D1'] as const) await page.getByTestId(`alarm-cell-EURUSD-${tf}`).click();
    await expect(page.getByTestId('alarm-dead-EURUSD')).toContainText(msg('formation.alarm.row.dead'));
    await page.getByTestId('formation-alarm-extra-EURUSD').click(); // ↺
    await expect(page.getByTestId('alarm-row-EURUSD')).toHaveAttribute('data-own', 'false');
    await expect(page.getByTestId('alarm-dead-EURUSD')).toHaveCount(0);
  });

  test('Fenster 970 px; Geschichte und Einstellungen gleich hoch', { tag: '@FRM-74' }, async ({ page, worker }) => {
    // The menu with the two tabs is the one of the app bar; on /chart the rail has no tabs (UI-45)
    await open(page, worker, 'history', `/stats?account=${DEMO_ID}`);
    const p = panel(page);
    const history = await stableBox(p);
    expect(Math.round(history.width)).toBe(970);
    await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
    const settings = await stableBox(p);
    expect(Math.round(settings.height)).toBe(Math.round(history.height));
    expect(Math.round(settings.y)).toBe(Math.round(history.y));
    expect(history.height).toBeLessThanOrEqual(720 + 2);
  });

  test('Verschieben: Ziehen an leerer Stelle, Position bleibt, Doppelklick auf den Tutamak bringt zurück, Außenklick schließt', { tag: '@FRM-74' }, async ({ page, worker }) => {
    await open(page, worker);
    const p = panel(page);
    const start = await stableBox(p);
    // Ohne gemerkten Platz gleitet das Fenster ganz ins Bild (1222-A1.5); die gemerkte Position zählt ab dem Platz unter der Glocke
    const home = await p.evaluate((el) => parseFloat(el.style.translate) || 0);
    const grip = p.locator('[data-window-grip]');
    // Von der Statuszeile (leere Stelle) ziehen
    const spot = { x: start.x + start.width - 40, y: start.y + 40 };
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x - 60, spot.y + 40, { steps: 4 });
    await page.mouse.move(spot.x - 120, spot.y + 80, { steps: 4 });
    await page.mouse.up();
    const moved = await stableBox(p);
    expect(Math.abs(moved.x - (start.x - 120))).toBeLessThanOrEqual(2);
    expect(Math.abs(moved.y - (start.y + 80))).toBeLessThanOrEqual(2);
    // Der Tippen am Ende schließt nicht, das Menü bleibt offen
    await expect(p).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('chartfo-window-positions') ?? '{}')['formation-alarm-rail'])).toEqual({ dx: home - 120, dy: 80 });
    // Doppelklick auf den Tutamak: zurück unter die Glocke (nicht in die Mitte)
    await grip.dblclick();
    const back = await stableBox(p);
    expect(Math.abs(back.x - start.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(back.y - start.y)).toBeLessThanOrEqual(2);
    // Ränder: nach oben ziehen kann den Kopf nicht aus dem Bild schieben
    await grip.focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press('Shift+ArrowUp');
    expect((await stableBox(p)).y).toBeGreaterThanOrEqual(-1);
    await page.keyboard.press('Home');
    expect(Math.abs((await stableBox(p)).y - start.y)).toBeLessThanOrEqual(2);
    // Klick außerhalb schließt wie bisher
    await page.mouse.click(5, 880);
    await expect(p).toHaveCount(0);
  });
});
