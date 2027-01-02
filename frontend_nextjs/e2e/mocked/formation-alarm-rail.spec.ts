/**
 * UI-45 Bildirimler in the right rail of /chart (0102-A1, Halil 2027-01-02): the bell above „Favoriler“, its side panel,
 * the settings window, and the formation card that closes with the panel and opens with one click on a formation line.
 */
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { openAlarm } from '../fixtures/alarm';
import { chartInteractive } from '../fixtures/chart-ready';
import { groupZones, makeZone } from '../fixtures/data';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=ABCD`;
const NOW = 1761192000;
const bars = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8')))).bars;

const bell = (page: Page) => page.getByTestId('formation-alarm');
const side = (page: Page) => page.getByTestId('formation-alarm-side');
const card = (page: Page) => page.locator('[data-testid="chart-panel"][data-panel="card"]');
const favorites = (page: Page) => page.locator('[data-testid="chart-panel"][data-panel="favorites"]');
const legs = (page: Page) => page.getByTestId('formation-overlay').locator('line[data-role="zigzag"]');
const legHit = (page: Page) => page.getByTestId('formation-overlay').locator('[data-testid="line-hit"][data-hit-role="zigzag"]').first();

async function openPage(page: Page, worker: MockWorker, url = URL) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
  await seedFixtureTrend(page, trendOf(bars), true);
  await page.goto(url);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await chartInteractive(page);
}

/** A point of the invisible hit line where it is on top; the chart moves when a panel opens, so wait until the point is stable */
async function linePoint(page: Page, hit: Locator) {
  let point = { x: 0, y: 0 };
  await expect.poll(async () => {
    const found = await hit.evaluate((el) => {
      const line = el as unknown as SVGLineElement, matrix = line.getScreenCTM()!;
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((a) => Number(line.getAttribute(a)));
      for (const t of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
        const p = new DOMPoint(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t).matrixTransform(matrix);
        if (document.elementFromPoint(p.x, p.y) === el) return { x: p.x, y: p.y };
      }
      return null;
    });
    if (found) point = found;
    return found !== null;
  }).toBe(true);
  return point;
}
const clickLine = async (page: Page, options?: Parameters<Page['mouse']['click']>[2]) => {
  const p = await linePoint(page, legHit(page));
  await page.mouse.click(p.x, p.y, options);
};
const right = async (locator: Locator) => { const box = (await locator.boundingBox())!; return box.x + box.width; };

test.describe('UI-45 Bildirimler in the right rail', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Ab 1024 px steht die Glocke in der rechten Leiste über den Favoriten; auf anderen Seiten und darunter in der App-Leiste', { tag: '@UI-45' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await expect(bell(page)).toHaveCount(1);
    await expect(page.getByTestId('chart-rail').getByTestId('formation-alarm')).toBeEnabled();
    await expect(page.getByTestId('app-nav').getByTestId('formation-alarm')).toHaveCount(0);
    const bellBox = (await bell(page).boundingBox())!;
    const favoritesBox = (await page.getByTestId('chart-rail-favorites').boundingBox())!;
    expect(bellBox.y + bellBox.height).toBeLessThanOrEqual(favoritesBox.y);
    await page.getByTestId('app-nav').getByRole('link', { name: msg('nav.stats'), exact: true }).click();
    await expect(page).toHaveURL(/\/stats/);
    await expect(page.getByTestId('app-nav').getByTestId('formation-alarm')).toBeVisible();
    await expect(bell(page)).toHaveCount(1);
    await page.setViewportSize({ width: 900, height: 700 });
    await page.goto(URL);
    await expect(page.getByTestId('chart-rail')).toHaveCount(0);
    await expect(page.getByTestId('app-nav').getByTestId('formation-alarm')).toBeEnabled();
    await expect(bell(page)).toHaveCount(1);
  });

  test('Die Glocke öffnet das Panel neben der Leiste; Bildirimler und Favoriten teilen sich den Platz, die Karte bleibt beim Wechsel', { tag: '@UI-45' }, async ({ page, worker }) => {
    await openPage(page, worker);
    const main = page.getByTestId('formation-main');
    await expect(card(page)).toBeVisible();
    const before = await right(main);
    await bell(page).click();
    await expect(side(page)).toBeVisible();
    await expect(side(page)).toContainText(msg('formation.alarm.panel'));
    await expect(bell(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => before - (await right(main))).toBeCloseTo(288, 0);
    expect(await right(card(page))).toBeLessThanOrEqual((await side(page).boundingBox())!.x + 1);
    await page.getByTestId('chart-rail-favorites').click();
    await expect(side(page)).toHaveCount(0);
    await expect(favorites(page)).toBeVisible();
    await expect(card(page)).toBeVisible();
    await bell(page).click();
    await expect(favorites(page)).toHaveCount(0);
    await expect(card(page)).toBeVisible();
  });

  test('Bildirimler oder Favoriten schließen (Knopf oder X) schließt auch die Karte; die Linien bleiben', { tag: '@UI-45' }, async ({ page, worker }) => {
    await openPage(page, worker);
    const reopen = async (button: Locator) => {
      await button.click();
      if ((await card(page).count()) === 0) await page.getByTestId('chart-rail-card').click();
      await expect(card(page)).toBeVisible();
    };
    for (const [button, panel, close] of [
      [bell(page), side(page), bell(page)],
      [bell(page), side(page), page.getByTestId('formation-alarm-side-close')],
      [page.getByTestId('chart-rail-favorites'), favorites(page), page.getByTestId('chart-rail-favorites')],
      [page.getByTestId('chart-rail-favorites'), favorites(page), page.getByTestId('favorites-panel-close')],
    ]) {
      await reopen(button);
      await close.click();
      await expect(panel).toHaveCount(0);
      await expect(card(page)).toHaveCount(0);
      expect(await legs(page).count()).toBeGreaterThan(1);
    }
  });

  test('Das Einstellungsfenster öffnet aus dem Panel ohne Reiter und liegt ganz über dem Chart', { tag: '@UI-45' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await bell(page).click();
    await page.getByTestId('formation-alarm-settings-open').click();
    const window = page.getByRole('dialog', { name: msg('formation.alarm.menu') });
    await expect(window).toBeVisible();
    await expect(window.getByTestId('formation-alarm-settings')).toBeVisible();
    await expect(window.getByTestId('formation-alarm-status')).toBeVisible();
    await expect(window.getByRole('tab')).toHaveCount(0);
    await expect.poll(async () => { const r = (await window.boundingBox())!; return r.x >= 0 && r.x + r.width <= 1440 && r.y + r.height <= 900 && r.width > 900; }).toBe(true);
    const onTop = await window.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [[r.left + 12, r.bottom - 12], [r.left + 12, r.top + 60], [r.right - 12, r.bottom - 12], [r.left + r.width / 2, r.top + r.height / 2]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    });
    expect(onTop).toBe(true);
    await window.getByTestId('formation-alarm-window-close').click();
    await expect(window).toHaveCount(0);
    await expect(side(page)).toBeVisible();
  });

  test('Im offenen Fenster hat jeder Schalter seinen Namen, und nach oben gezogen bleibt der Kopf unter der App-Leiste', { tag: '@UI-45' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await openAlarm(page, 'settings');
    const window = page.getByRole('dialog', { name: msg('formation.alarm.menu') });
    await expect(window).toBeVisible();
    // Two switches are on the page now (panel and window): each needs its own id, else one label names both
    await expect(page.locator('[id="formation-alarm-active"]')).toHaveCount(1);
    await expect(window.locator('[data-window-header]').getByRole('switch')).toHaveAccessibleName(new RegExp(msg('formation.alarm.active')));
    await window.locator('[data-window-grip]').focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press('Shift+ArrowUp');
    const navBottom = (await page.getByTestId('app-nav').boundingBox())!.height;
    await expect.poll(async () => (await window.locator('[data-window-header]').boundingBox())!.y).toBeGreaterThanOrEqual(navBottom);
  });

  test('Ein Klick auf eine Meldung öffnet die Formationskarte; die Liste bleibt offen', { tag: '@UI-45' }, async ({ page, worker }) => {
    worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid'], at: NOW * 1000 });
    await openPage(page, worker);
    await page.getByTestId('chart-panel-close').click();
    await expect(card(page)).toHaveCount(0);
    await bell(page).click();
    await side(page).getByTestId('formation-alarm-history-item').click();
    await expect(page).toHaveURL(/form=GAR/);
    await expect(card(page)).toBeVisible();
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveAttribute('aria-selected', 'true');
    await expect(side(page)).toBeVisible();
  });

  test('Ein Klick auf eine Formationslinie öffnet und schließt die Karte; Doppelklick, Rechtsklick und Ziehen tun es nicht', { tag: '@UI-45' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await expect(card(page)).toBeVisible();
    await clickLine(page);
    await expect(card(page)).toHaveCount(0);
    await clickLine(page);
    await expect(card(page)).toBeVisible();
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveAttribute('aria-selected', 'true');
    // On another tab the click brings the formation card to the front, it does not close
    await page.getByTestId('chart-card-tab-overview').click();
    await clickLine(page);
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveAttribute('aria-selected', 'true');
    for (const button of ['right', 'double'] as const) {
      const p = await linePoint(page, legHit(page));
      if (button === 'right') await page.mouse.click(p.x, p.y, { button: 'right' });
      else await page.mouse.dblclick(p.x, p.y);
      await expect(page.getByTestId('line-menu')).toBeVisible();
      // Longer than the wait for a second click
      await page.waitForTimeout(600);
      await expect(card(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('line-menu')).toHaveCount(0);
    }
    const p = await linePoint(page, legHit(page));
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 40, p.y + 20, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(600);
    await expect(card(page)).toBeVisible();
  });

  test('In einem Vergangenheits-Stand ist die Glocke der Leiste gesperrt und das Panel zu', { tag: '@UI-45' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await bell(page).click();
    await expect(side(page)).toBeVisible();
    await page.goto(`${URL}&at=2025-10-22T04:00`);
    await expect(page.getByTestId('chart-rail').getByTestId('formation-alarm')).toBeDisabled();
    await expect(side(page)).toHaveCount(0);
  });
});
