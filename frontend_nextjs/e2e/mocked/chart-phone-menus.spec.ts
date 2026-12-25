/**
 * UI-39 Menüs und Panels der Telefon-Anordnung (Plan 1224-A18, Schritt A18.2): jedes Menü kommt als Blatt von unten (Titel, X, Inhalt rollt),
 * nur eines ist offen, X, ein Tipp daneben und die orange Taste schließen es. Ob das Blatt obenauf liegt, misst `elementFromPoint`.
 * Rechtsklick-Menüs öffnet der Test mit der Maus; langes Drücken und Doppeltipp sind Schritt A18.3.
 */
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { nearestDistance } from '../../src/lib/chart/trendHit';
import { chartReady, hideFormationDrawings } from '../fixtures/chart-ready';
import { groupZones, makeZone } from '../fixtures/data';
import { fixtureTrend, seedFixtureTrend } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';
import { openAppMenu, openNotices } from '../fixtures/phone';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const TAG = { tag: '@UI-39' };
test.setTimeout(90_000);
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const bars = parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8'))).bars;
const SIZES = [[360, 740], [390, 844], [844, 390], [375, 553]] as const;

test.beforeEach(({ page }) => seedFixtureTrend(page, fixtureTrend('gar-buy-h4-01')));

async function open(page: Page, worker: MockWorker, query = '&symbol=EURUSD') {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
  await page.goto(`/chart?account=${DEMO_ID}${query}`);
  await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-bars', /^[1-9]\d*$/);
}

const sheet = (page: Page) => page.locator('[data-phone-sheet]');
const closeX = (page: Page) => page.locator('[data-testid="phone-sheet-close"]:visible').last();
const phoneButton = (page: Page, id: string) => page.locator(`button:has([data-phone-label="${id}"])`).first();
/** Öffnet ein Menü: Taste mit eigener Beschriftung, oder der Pfeil an einer Werkzeug-Taste (`cw.rail.…Menu`) */
const trigger = (page: Page, id: string) => (id.startsWith('cw.') ? page.getByRole('button', { name: msg(id as never), exact: true }) : phoneButton(page, id));

/** Blatt: volle Breite, unten bündig, höchstens bis 52 px unter den oberen Rand, obenauf; Zeilen mindestens 40 px, nichts ragt seitlich heraus */
async function expectSheet(page: Page, panel: Locator = sheet(page).last()) {
  await expect(panel).toBeVisible();
  const { width: w, height: h } = page.viewportSize()!;
  await expect.poll(async () => { const b = (await panel.boundingBox())!; return [Math.round(b.x), Math.round(b.width), Math.round(b.y + b.height), b.y >= 51]; }).toEqual([0, w, h, true]);
  const covered = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [[r.left + 20, r.top + 20], [r.right - 30, r.top + 20], [r.left + r.width / 2, r.bottom - 6], [r.left + r.width / 2, r.top + r.height / 2]]
      .filter(([x, y]) => !el.contains(document.elementFromPoint(x, y))).map(([x, y]) => `${Math.round(x)},${Math.round(y)}`);
  });
  expect(covered, 'Punkte des Blatts, die etwas anderes verdeckt').toEqual([]);
  const x = await panel.getByTestId('phone-sheet-close').first().boundingBox();
  expect(x!.width).toBeGreaterThanOrEqual(43);
  expect(x!.height).toBeGreaterThanOrEqual(43);
  expect(await rowsBelow40(panel), 'Zeilen unter 40 px').toEqual([]);
}
const rowsBelow40 = (panel: Locator) => panel.evaluate((el) => [...el.querySelectorAll<HTMLElement>('button[role^="menuitem"], [data-menu-item]')]
  .filter((b) => b.getClientRects().length > 0 && b.getBoundingClientRect().height < 40)
  .map((b) => b.textContent ?? ''));

const DROPDOWNS = ['alarm', 'more', 'range', 'license', 'layers', 'trendSettings', 'cw.rail.linesMenu', 'cw.rail.fibMenu', 'cw.rail.patternsMenu', 'zoom', 'toolFavorites', 'remove'] as const;

for (const [width, height] of SIZES) {
  test(`${width} × ${height}: die Menüs der Tasten kommen als Blatt von unten; X, Tipp daneben und die orange Taste schließen`, TAG, async ({ page, worker }) => {
    await page.setViewportSize({ width, height });
    await open(page, worker);
    await chartReady(page);
    for (const id of DROPDOWNS) {
      await test.step(id, async () => {
        await trigger(page, id).click();
        await expectSheet(page);
        await expect(sheet(page)).toHaveCount(1);
        await closeX(page).click();
        await expect(sheet(page)).toHaveCount(0);
      });
    }
    await test.step('Tipp daneben', async () => {
      await phoneButton(page, 'layers').click();
      await expect(sheet(page)).toHaveCount(1);
      await page.mouse.click(width / 2, 30);
      await expect(sheet(page)).toHaveCount(0);
    });
    await test.step('orange Taste', async () => {
      await phoneButton(page, 'layers').click();
      await expect(sheet(page)).toHaveCount(1);
      await page.getByTestId('phone-toggle').click();
      await expect(sheet(page)).toHaveCount(0);
    });
  });
}

test('Titel und längste Texte passen in allen drei Sprachen in das Blatt (360 × 740)', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page, worker);
  for (const lang of ['tr', 'en', 'de']) {
    await page.evaluate((l) => localStorage.setItem('grid-robot-locale', JSON.stringify({ state: { locale: l }, version: 0 })), lang);
    await page.reload();
    await chartReady(page);
    for (const id of ['alarm', 'layers', 'trendSettings', 'range', 'license']) {
      await phoneButton(page, id).click();
      await expectSheet(page);
      const wide = await sheet(page).last().evaluate((el) => [...el.querySelectorAll('*')].filter((x) => {
        const r = x.getBoundingClientRect();
        // Waagerecht rollende Tabellen (Alarm) dürfen breiter sein: gemessen wird, was nicht in einem Rollbereich liegt
        return r.width > 0 && r.right > innerWidth + 0.5 && !x.parentElement?.closest('[class*="overflow-x-auto"]');
      }).length);
      expect(wide, `${lang} ${id}`).toBe(0);
      await closeX(page).click();
    }
  }
});

test('Die Karte ist ein Blatt: alle fünf Reiter erreichbar, der Inhalt rollt, Tipp daneben und die orange Taste schließen', TAG, async ({ page, worker }) => {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await open(page, worker);
    await chartReady(page);
    const card = page.getByTestId('chart-floating-card');
    await page.getByTestId('chart-card-open').click();
    await expectSheet(page, card);
    for (const tab of ['conditions', 'favorites', 'overview', 'trades', 'entered']) {
      await card.getByTestId(`chart-card-tab-${tab}`).click();
      await expect(card.getByTestId(`chart-card-tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
      await expectSheet(page, card);
    }
    await page.mouse.click(width / 2, 30);
    await expect(card).toHaveCount(0);
    await page.getByTestId('phone-favorites').click();
    await expectSheet(page, card);
    await closeX(page).click();
    await expect(card).toHaveCount(0);
    await page.getByTestId('chart-card-open').click();
    await page.getByTestId('phone-toggle').click();
    await expect(card).toHaveCount(0);
    await page.getByTestId('phone-toggle').click();
  }
});

test('Es ist immer nur ein Blatt offen: Karte, Menü, App-Menü und Hinweise lösen sich ab', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker, '&symbol=EURUSD&zone=yok');
  await chartReady(page);
  await page.getByTestId('chart-card-open').click();
  await expect(sheet(page)).toHaveCount(1);
  await phoneButton(page, 'alarm').click();
  await expect(page.getByTestId('chart-floating-card')).toHaveCount(0);
  await expect(sheet(page)).toHaveCount(1);
  await openAppMenu(page);
  await expect(sheet(page)).toHaveCount(1);
  await expectSheet(page);
  await expect(sheet(page)).toContainText('Grid Robot');
  await closeX(page).click();
  await expect(page.getByTestId('app-nav')).toBeHidden();
  await openNotices(page);
  await expectSheet(page);
  await expect(sheet(page)).toHaveCount(1);
  await page.mouse.click(195, 30);
  await expect(page.getByTestId('phone-notices-list')).toBeHidden();
});

test('App-Menü: „Verbindung ändern“ öffnet das Fenster darüber, „Bot stoppen“ erreicht die Rückfrage', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await openAppMenu(page);
  await expectSheet(page);
  await page.getByTestId('connection-change').click();
  const dialog = page.locator('[role="dialog"][aria-modal="true"]');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  if (!(await sheet(page).count())) await openAppMenu(page);
  await page.getByTestId('header-stop-bot').click();
  await expect(page.locator('[role="dialog"][aria-modal="true"]')).toBeVisible();
});

test('Rechtsklick auf die freie Chartfläche: Alarm-Menü als Blatt, auch bei ausgeblendeten Tasten', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await chartReady(page);
  for (const hidden of [false, true]) {
    if (hidden) await page.getByTestId('phone-toggle').click();
    const c = (await page.getByTestId('analysis-chart').boundingBox())!;
    // Freie Zeichenfläche (keine Formationslinie, keine Karte)
    const free = await page.evaluate(() => {
      const r = document.querySelector('[data-testid="analysis-chart"]')!.getBoundingClientRect();
      for (let y = r.top + r.height * 0.2; y < r.bottom - 40; y += 17) for (let x = r.left + 20; x < r.right - 80; x += 23) {
        if (document.elementFromPoint(x, y) instanceof HTMLCanvasElement) return { x, y };
      }
      return { x: r.left, y: r.top };
    });
    await page.mouse.click(free.x, free.y, { button: 'right' });
    await expectSheet(page);
    await expect(page.getByTestId('symbol-alarm-menu')).toBeVisible();
    await closeX(page).click();
    await expect(sheet(page)).toHaveCount(0);
  }
});

test('Zeichnung: Werkzeug aus dem Blatt, Rechtsklick öffnet das Menü als Blatt, „Kilitle“ wirkt', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker, '&symbol=EURUSD&tf=H4&range=7d');
  await chartReady(page);
  await hideFormationDrawings(page);
  // Ohne Magnet: sonst rasten beide Ankerpunkte auf denselben Kurs ein
  const magnet = phoneButton(page, 'magnet');
  if ((await magnet.getAttribute('aria-pressed')) === 'true') await magnet.click();
  await trigger(page, 'cw.rail.fibMenu').click();
  await page.getByTestId('tool-fib-retracement').click();
  await expect(sheet(page)).toHaveCount(0);
  const c = (await page.getByTestId('analysis-chart').boundingBox())!;
  const y1 = c.y + c.height * 0.25, y2 = y1 + 70; // beide im Kurs-Bereich (darunter liegen RSI und EWO)
  // Beide Punkte links der letzten Kerze (rechts davon verschwindet eine Zeichnung, bekannt aus A18.1)
  await page.mouse.click(c.x + c.width * 0.12, y1);
  await page.mouse.move(c.x + c.width * 0.3, (y1 + y2) / 2);
  await page.mouse.click(c.x + c.width * 0.42, y2);
  await page.waitForTimeout(800);
  // Die Skala wächst nach dem Zeichnen (Fib-Stufen): die Stelle der Zeichnung wird gesucht, ein Blatt zum Chart dazwischen wieder geschlossen
  const menu = page.getByTestId('drawing-context-menu');
  let at = { x: 0, y: 0 };
  search: for (let dy = 0.2; dy < 0.55; dy += 0.012) {
    for (const dx of [0.27, 0.35, 0.2, 0.4, 0.15]) {
      at = { x: c.x + c.width * dx, y: c.y + c.height * dy };
      await page.mouse.move(at.x, at.y);
      await page.waitForTimeout(150);
      await page.mouse.click(at.x, at.y, { button: 'right' });
      if (await menu.count()) break search;
      if (await sheet(page).count()) await closeX(page).click();
      await expect(sheet(page)).toHaveCount(0);
    }
  }
  await expectSheet(page, menu);
  await page.getByTestId('ctx-lock').click();
  await expect(menu).toHaveCount(0);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.getByTestId('ctx-lock')).toHaveText(msg('ctx.unlock'));
});

test('Linien-Menü der Formation als Blatt', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker, `&zone=${ZONE_ID}&form=GAR`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await chartReady(page);
  const lines = page.getByTestId('formation-overlay').locator('[data-testid="line-hit"]');
  await expect(lines.first()).toBeAttached();
  const point = await lines.evaluateAll((els) => {
    for (const el of els) {
      const line = el as unknown as SVGLineElement, m = line.getScreenCTM()!;
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((a) => Number(line.getAttribute(a)));
      for (const t of [0.5, 0.3, 0.7, 0.2, 0.8]) {
        const p = new DOMPoint(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t).matrixTransform(m);
        if (document.elementFromPoint(p.x, p.y) === el) return { x: p.x, y: p.y };
      }
    }
    return null;
  });
  expect(point).not.toBeNull();
  await page.mouse.click(point!.x, point!.y, { button: 'right' });
  await expectSheet(page);
  await expect(page.getByTestId('line-menu')).toBeVisible();
  // Der Titel steht einmal, im Kopf des Blatts
  const title = await page.getByTestId('line-menu').getAttribute('aria-label');
  await expect(page.getByTestId('line-menu').getByText(title!, { exact: true })).toHaveCount(1);
});

test('Trend-Menü als Blatt', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('grid-robot-analysis-prefs', JSON.stringify({ state: { showTrend: true, trend: { rule: 'groesse' } }, version: 0 })));
  await open(page, worker);
  await chartReady(page);
  const chart = page.getByTestId('analysis-chart');
  await expect(chart).toHaveAttribute('data-trend-segments', /\d/);
  const c = (await chart.boundingBox())!;
  const segs = (await chart.getAttribute('data-trend-segments'))!.split(';').map((s) => {
    const [x1, y1, x2, y2] = s.split(',').map(Number);
    return { x1: c.x + x1, y1: c.y + y1, x2: c.x + x2, y2: c.y + y2 };
  });
  const candidates = segs.flatMap((s) => [0.5, 0.3, 0.7, 0.2, 0.8].map((t) => ({ x: s.x1 + (s.x2 - s.x1) * t, y: s.y1 + (s.y2 - s.y1) * t })));
  const free = await page.evaluate((pts) => {
    const el = document.querySelector('[data-testid="analysis-chart"]')!;
    return pts.filter((p) => [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].every(([dx, dy]) => el.contains(document.elementFromPoint(p.x + dx, p.y + dy))));
  }, candidates);
  expect(free.length).toBeGreaterThan(0);
  expect(nearestDistance(segs, free[0].x, free[0].y)).toBeLessThan(3);
  await page.mouse.move(free[0].x, free[0].y);
  await page.mouse.click(free[0].x, free[0].y, { button: 'right' });
  await expectSheet(page);
  await expect(page.getByTestId('trend-menu')).toBeVisible();
});

test('Große Fenster passen: Einstellungen, Indikatoren und Alarm-Tabelle rollen, die Schließen-Taste ist erreichbar', TAG, async ({ page, worker }) => {
  const reachable = async (dialog: Locator) => {
    await expect(dialog).toBeVisible();
    const { width, height } = page.viewportSize()!;
    await expect.poll(async () => { const b = (await dialog.boundingBox())!; return b.x >= -0.5 && b.y >= -0.5 && b.x + b.width <= width + 0.5 && b.y + b.height <= height + 0.5; }).toBe(true);
    const close = dialog.getByRole('button', { name: msg('ui.close'), exact: true }).first();
    expect(await close.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })).toBe(true);
    await close.click();
    await expect(dialog).toHaveCount(0);
  };
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await open(page, worker);
    await chartReady(page);
    await test.step(`Arbeitsbereich ${width}`, async () => {
      await page.getByTestId('workspace-settings').click();
      // Seitenliste und Fußleiste überlappen sich nicht (quer ist das Fenster niedrig)
      const hidden = await page.getByTestId('chart-workspace-settings').locator('nav').evaluate((nav) =>
        nav.scrollHeight > nav.clientHeight + 1 && getComputedStyle(nav).overflowY === 'visible');
      expect(hidden, 'die Seitenliste läuft ohne Rollen über die Fußleiste').toBe(false);
      await reachable(page.locator('[role="dialog"][aria-modal="true"]').last());
    });
    await test.step(`Indikatoren ${width}`, async () => {
      await phoneButton(page, 'indicators').click();
      await reachable(page.locator('[role="dialog"][aria-modal="true"]').last());
    });
  }
});

test('Gruppenblatt: eine Überschrift ohne „▸“; App-Menü: „Haber“ füllt seine Spalte; Alarm-Einstellungen passen', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await chartReady(page);
  await page.getByRole('button', { name: msg('cw.rail.linesMenu'), exact: true }).click();
  const title = msg('cw.rail.linesMenu').replace(' ▸', '');
  await expect(sheet(page).getByText(title, { exact: true }).locator('visible=true')).toHaveCount(1);
  await expect(sheet(page)).not.toContainText('▸');
  await closeX(page).click();

  await openAppMenu(page);
  const widths = await Promise.all(['news-button', 'settings-open'].map(async (id) => (await page.getByTestId(id).locator('visible=true').boundingBox())!.width));
  expect(Math.abs(widths[0] - widths[1])).toBeLessThanOrEqual(1);
  await closeX(page).click();

  await trigger(page, 'alarm').click();
  await sheet(page).getByRole('tab', { name: msg('formation.alarm.tab.settings'), exact: true }).click();
  await expectSheet(page);
  expect(await sheet(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>('*')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'hidden' && !n.classList.contains('truncate') && !n.classList.contains('sr-only')).map((n) => n.className))).toEqual([]);
});

test('Die Taste „Koşullar“ oben schließt die offene Karte wieder; ein Tipp auf den Abdunkler eines Fensters aus der Karte lässt sie offen', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, worker);
  await chartReady(page);
  const card = page.getByTestId('chart-floating-card');
  await page.getByTestId('formation-status-chip').click();
  await expect(card).toBeVisible();
  await page.getByTestId('formation-status-chip').click();
  await expect(card).toHaveCount(0);
  await page.getByTestId('formation-status-chip').click();
  await expect(card).toBeVisible();
  // quer: unter 640 px füllt das Fenster den Schirm, dort gibt es keinen Abdunkler zum Antippen
  await page.setViewportSize({ width: 844, height: 390 });
  await card.getByTestId('frules-shortcut').click();
  await expect(page.getByTestId('modal-backdrop')).toBeVisible();
  await page.getByTestId('modal-backdrop').click({ position: { x: 5, y: 5 } });
  await expect(page.getByTestId('modal-backdrop')).toHaveCount(0);
  await expect(card).toBeVisible();
});

test('Nachrichten quer: die Karte rollt, nichts wird abgeschnitten', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page, worker);
  await openAppMenu(page);
  await page.getByTestId('news-button').click();
  await expect(page.getByTestId('news-card')).toBeVisible();
  await expect(page.getByTestId('news-scroll')).toHaveCSS('overflow-y', 'auto');
});

test.describe('mit Finger', () => {
  test.use({ hasTouch: true });
  test('ein Tipp auf den Chart schließt das Blatt (Menü und App-Menü)', TAG, async ({ page, worker }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, worker);
    await chartReady(page);
    for (const opener of [() => phoneButton(page, 'layers').tap(), () => page.getByTestId('phone-menu').tap()]) {
      await opener();
      await expect(sheet(page)).toHaveCount(1);
      const box = (await sheet(page).boundingBox())!;
      // eine freie Stelle der Chartfläche über dem Blatt
      const free = await page.evaluate((top) => {
        for (let y = top - 30; y > 180; y -= 13) for (let x = 90; x < 300; x += 17) if (document.elementFromPoint(x, y) instanceof HTMLCanvasElement) return { x, y };
        return null;
      }, box.y);
      expect(free, 'freie Chartfläche über dem Blatt').not.toBeNull();
      await page.touchscreen.tap(free!.x, free!.y);
      await expect(sheet(page)).toHaveCount(0);
    }
  });
});

test('Der letzte Hinweis geht weg, ein neuer kommt: das Blatt bleibt zu, nur die Taste zeigt ihn', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // ohne verlässliche Server-Uhr gibt es die Zeile „Broker UTC+…“ nicht: alle Hinweise lassen sich schließen
  worker.state.brokerClockReliable = false;
  await open(page, worker, '&symbol=EURUSD&zone=yok');
  await chartReady(page);
  const chip = page.getByTestId('phone-notices');
  await expect(chip).toBeVisible();
  await openNotices(page);
  // alle Hinweise einzeln schließen (Server-Uhr und Setup)
  const dismiss = page.getByTestId('phone-notices-list').getByTestId('notice-dismiss');
  await expect(dismiss).toHaveCount(2);
  await dismiss.first().click();
  await dismiss.first().click();
  await expect(chip).toHaveCount(0);
  // neuer Hinweis: auf M30 werden keine Formationen gezeichnet
  await phoneButton(page, 'more').click();
  await sheet(page).getByRole('button', { name: /^M30/ }).or(sheet(page).getByRole('radio', { name: /^M30/ })).or(sheet(page).getByRole('menuitem', { name: /^M30/ })).click();
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('phone-notices-list')).toBeHidden();
  await expect(sheet(page)).toHaveCount(0);
});
