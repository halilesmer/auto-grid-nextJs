/**
 * UI-39 Dokunma, artı imleç ve fiyat satırı auf dem Telefon-Chart (Plan 1224-A18.3). Echte Berührungen (CDP), keine Maus:
 * Langdruck 500 ms = Rechtsklick, Doppeltipp binnen 350 ms = Doppelklick, ab 240 ms das Fadenkreuz mit der Preiszeile.
 * Die Regeln selbst (Zeiten, 10 px, zwei Finger) prüft chart-phone-touch-lib.spec.ts ohne Browser.
 */
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { nearestDistance } from '../../src/lib/chart/trendHit';
import { chartReady, hideFormationDrawings } from '../fixtures/chart-ready';
import { groupZones, makeZone } from '../fixtures/data';
import { atIso } from '../fixtures/formation-point-arrow';
import { zig } from '../fixtures/formation-rows';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { Finger, type Pt } from '../fixtures/touch';

const TAG = { tag: '@UI-39' };
test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
test.setTimeout(60_000);

const H4 = 14400;
const NOW = Date.parse('2025-11-19T04:00:00Z') / 1000;
const but = named('e2e/fixtures/formation/but-buy-h4-02.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/but-buy-h4-02.json', 'utf-8'))));
const breakc = named('e2e/fixtures/formation/abcd-breakc-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/abcd-breakc-h4-01.json', 'utf-8'))));
const neg = named('e2e/fixtures/formation/abcd-neg-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/abcd-neg-h4-01.json', 'utf-8'))));
const trd = parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/trd-up-d1-01.json', 'utf-8'))).bars;

const chart = (page: Page) => page.getByTestId('analysis-chart');
const row = (page: Page) => page.getByTestId('phone-crosshair-row');
const lineMenu = (page: Page) => page.getByTestId('line-menu');
const alarmMenu = (page: Page) => page.getByTestId('symbol-alarm-menu');
const box = async (l: Locator) => (await l.boundingBox())!;
const center = async (l: Locator): Promise<Pt> => { const b = await box(l); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const logical = (page: Page) => chart(page).getAttribute('data-visible-logical');
/** Hält, bis das Fadenkreuz da ist, und lässt los: so liegt das Abheben sicher vor den 500 ms des Menüs */
async function openCrosshair(page: Page, finger: Finger, p: Pt) {
  // Ein ausgelasteter Rechner liefert das Abheben mitunter erst nach dem Menü: dann schließen und noch einmal (die Zeiten selbst misst `recordTimes`)
  for (let attempt = 0; attempt < 4; attempt++) {
    await finger.down(p);
    await page.waitForFunction(() => document.querySelector('[data-testid="phone-crosshair-row"], [role="menu"]'), undefined, { timeout: 5000 });
    await finger.up();
    if (await row(page).count()) return;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  throw new Error('Das Fadenkreuz blieb nicht offen');
}
/** Schreibt im Browser mit, wann der Finger aufsetzte und wann Preiszeile und Menü kamen (ms) */
const recordTimes = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { times: { down: number; row: number; menu: number } };
  w.times = { down: 0, row: 0, menu: 0 };
  window.addEventListener('touchstart', (e) => { w.times = { down: e.timeStamp, row: 0, menu: 0 }; }, true);
  new MutationObserver(() => {
    if (!w.times.row && document.querySelector('[data-testid="phone-crosshair-row"]')) w.times.row = performance.now();
    if (!w.times.menu && document.querySelector('[role="menu"]')) w.times.menu = performance.now();
  }).observe(document.body, { childList: true, subtree: true });
});
const times = (page: Page) => page.evaluate(() => (window as unknown as { times: { down: number; row: number; menu: number } }).times);
/** Jedes Menü der Seite: es darf nie mehr als eines offen sein */
const menus = (page: Page) => page.locator('[role="menu"]:visible');

interface FormationCase { form: string; fixture: typeof but; now: number }
/** Butterfly, die auf D wartet: Linien, Eintrittslinie, Pfeil, Ring und D-Karte stehen im Chart */
const WAITING: FormationCase = { form: 'BUT', fixture: but, now: NOW };

async function openFormation(page: Page, worker: MockWorker, { form, fixture, now }: FormationCase = WAITING) {
  const eur = worker.state.symbols.find((x) => x.name === 'EURUSD')!;
  if (!worker.state.symbols.some((x) => x.name === fixture.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: fixture.symbol }];
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: fixture.symbol })]) };
  const rows = fixture.bars.filter((b) => b.time + H4 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  await noPriceClock(page);
  await seedFixtureTrend(page, trendOf(fixture.bars), true);
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=${form}&tf=H4`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  if (form === 'BUT') await expect(page.getByTestId('formation-d-arrow')).toBeVisible();
  await chartReady(page);
  return Finger.on(page);
}

/** Gartley mit offenem Handel (wie formation-entered-chart.spec.ts): ein Tipp auf ihre Karte öffnet „İşleme girdim“ */
async function openTraded(page: Page, worker: MockWorker) {
  const first = 1_760_000_000 - (1_760_000_000 % H4);
  const rows = [...zig([100, 130, 111.46, 122.92, 106.41], [18, 4, 4, 4], 3), [107.5, 108.5, 106.7, 107.5]].map((x, i) => [first + i * H4, x[0], x[1], x[2], x[3]]);
  const now = first + rows.length * H4;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, 107, 107, 107, 107]] };
  worker.state.ratesLive = { M15: now - 900 };
  await noPriceClock(page);
  await seedFixtureTrend(page);
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR&tf=H4`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('formation-d-tag-pill')).toHaveAttribute('data-clickable', 'true');
  await chartReady(page);
  return Finger.on(page);
}

/** Freier Chart ohne Formation (H1, 7 Tage) für Zeichnungen und RSI */
async function openFree(page: Page, worker: MockWorker) {
  expect(worker.state.symbols.some((x) => x.name === 'EURUSD')).toBe(true);
  await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`);
  await chartReady(page);
  await hideFormationDrawings(page);
  await expect(chart(page)).toHaveAttribute('data-bars', /^[1-9]/);
  // Ohne Mıknatıs liegen die Punkte einer Zeichnung genau unter dem Finger
  const magnet = page.getByRole('button', { name: msg('cw.magnet'), exact: true });
  if ((await magnet.getAttribute('aria-pressed')) === 'true') await magnet.click();
  await chartReady(page);
  return Finger.on(page);
}

/** Punkt auf einer Trefferlinie der Formation, der auf der Zeichenfläche liegt und von den anderen Rollen weit genug weg ist */
async function onLine(page: Page, id: string, role?: string): Promise<Pt> {
  const p = await page.evaluate(([testid, wanted]) => {
    const area = document.querySelector('[data-testid="analysis-chart"]')!.getBoundingClientRect();
    const ends = (el: Element) => (el.getAttribute('points')?.split(' ').map((q) => q.split(',').map(Number)) ?? [['x1', 'y1'], ['x2', 'y2']].map((n) => n.map((k) => Number(el.getAttribute(k)))));
    const toPage = (el: Element, [x, y]: number[]) => { const m = (el as SVGGraphicsElement).getScreenCTM()!; return [x + m.e, y + m.f]; };
    const far = (el: Element, x: number, y: number) => {
      const pts = ends(el).map((q) => toPage(el, q)); let best = Infinity;
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], dx = pts[i][0] - ax, dy = pts[i][1] - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
      }
      return best;
    };
    const all = [...document.querySelectorAll('[data-testid="line-hit"], [data-testid="entry-hit"], [data-testid="distance-hit"]')];
    let best: { x: number; y: number; gap: number } | null = null;
    for (const el of all.filter((e) => e.getAttribute('data-testid') === testid && (!wanted || e.getAttribute('data-hit-role') === wanted))) {
      const pts = ends(el).map((q) => toPage(el, q));
      for (let t = 0.05; t < 1; t += 0.05) {
        const x = pts[0][0] + (pts[1][0] - pts[0][0]) * t, y = pts[0][1] + (pts[1][1] - pts[0][1]) * t;
        if (x < area.left + 12 || x > area.right - 80 || y < area.top + 60 || y > area.bottom - 60) continue;
        const top = document.elementFromPoint(x, y);
        if (!top || !(top instanceof HTMLCanvasElement || top === el)) continue;
        const gap = Math.min(...all.filter((o) => o !== el && o.getAttribute('data-hit-role') !== el.getAttribute('data-hit-role')).map((o) => far(o, x, y)), 99);
        if (!best || gap > best.gap) best = { x, y, gap };
      }
    }
    return best;
  }, [id, role ?? ''] as const);
  expect(p, `kein freier Punkt auf ${id} ${role ?? ''}`).not.toBeNull();
  return p!;
}

/** Zeichenfläche ohne jede Linie in der Nähe (Formation, Trend) */
async function emptyPoint(page: Page): Promise<Pt> {
  const b = await box(chart(page));
  const segs = ((await chart(page).getAttribute('data-trend-segments')) ?? '').split(';').filter(Boolean).map((s) => { const [x1, y1, x2, y2] = s.split(',').map(Number); return { x1: b.x + x1, y1: b.y + y1, x2: b.x + x2, y2: b.y + y2 }; });
  const lines = await page.evaluate(() => [...document.querySelectorAll('[data-testid="line-hit"], [data-testid="entry-hit"], [data-testid="distance-hit"]')].flatMap((el) => {
    const m = (el as SVGGraphicsElement).getScreenCTM(); if (!m) return [];
    const pts = el.getAttribute('points')?.split(' ').map((q) => q.split(',').map(Number)) ?? [['x1', 'y1'], ['x2', 'y2']].map((n) => n.map((k) => Number(el.getAttribute(k))));
    return pts.slice(1).map((q, i) => ({ x1: pts[i][0] + m.e, y1: pts[i][1] + m.f, x2: q[0] + m.e, y2: q[1] + m.f }));
  }));
  // Nur im Kursbereich: in einem Oszillator-Bereich steht rechts der letzten Kerze kein Wert
  const price = (await page.getByTestId('chart-workspace').locator('table').first().locator('tr').first().boundingBox())!;
  let best = { x: 0, y: 0, gap: -1 };
  for (let y = b.y + 50; y < Math.min(b.y + b.height * 0.6, price.y + price.height - 4); y += 12) for (let x = b.x + 20; x < b.x + b.width - 90; x += 12) {
    const free = await page.evaluate(([px, py]) => document.elementFromPoint(px, py) instanceof HTMLCanvasElement, [x, y]);
    const gap = free ? nearestDistance([...segs, ...lines], x, y) : -1;
    if (gap > best.gap) best = { x, y, gap };
    if (gap > 60) return { x, y };
  }
  expect(best.gap, 'kein leerer Punkt im Chart').toBeGreaterThan(20);
  return best;
}

const drawings = (page: Page) => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('chartfo-chart-workspaces-v1') || '{}').documents ?? {}).flatMap((d) => JSON.parse((d as { drawings: string }).drawings || '[]')) as { id: string; kind: string; points: { price: number; time: number }[] }[]);
async function pickTool(page: Page, group: 'fibMenu' | 'linesMenu' | 'textMenu', kind: string) {
  await page.getByRole('button', { name: msg(`cw.rail.${group}`), exact: true }).click();
  await page.getByTestId(`tool-${kind}`).click();
}
const removeSelected = async (page: Page) => {
  await page.getByRole('button', { name: msg('cw.rail.trash'), exact: true }).click();
  return page.getByRole('button', { name: msg('cw.rail.removeSelected'), exact: true });
};
/** Ist eine Zeichnung gewählt? Die Taste „Seçileni kaldır“ sagt es; danach schließt das Menü wieder */
async function expectSelected(page: Page, selected: boolean) {
  const button = await removeSelected(page);
  if (selected) await expect(button).toBeEnabled(); else await expect(button).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(button).toHaveCount(0);
}

test.describe('Langdruck öffnet das Menü des Rechtsklicks', () => {
  const targets: [string, (page: Page) => Promise<Pt>, string][] = [
    ['Formationslinie', (p) => onLine(p, 'line-hit', 'zigzag'), 'line-menu'],
    ['Eintrittslinie', (p) => onLine(p, 'entry-hit'), 'line-menu'],
    ['D-Karte', (p) => center(p.getByTestId('formation-d-tag-pill')), 'line-menu'],
    ['Ring am D', (p) => center(p.getByTestId('ring-hit')), 'line-menu'],
    ['leerer Chart', emptyPoint, 'symbol-alarm-menu'],
  ];
  for (const [name, find, id] of targets) test(`${name}: nach 500 ms ein Menü, früher keines; Abheben löst nichts aus`, TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    const p = await find(page);
    // Früh losgelassen: kein Rechtsklick-Menü (die D-Karte öffnet beim Tippen ihr eigenes)
    if (id === 'symbol-alarm-menu' || name.endsWith('linie')) await openCrosshair(page, finger, p); else await finger.press(p, 280);
    await page.waitForTimeout(300);
    await expect(page.getByTestId(id)).toHaveCount(0);
    await page.keyboard.press('Escape');
    if (await row(page).count()) await finger.tap(p);
    await expect(row(page)).toHaveCount(0);
    await recordTimes(page);
    await page.waitForTimeout(400);
    await page.evaluate(() => { const w = window as unknown as { clicks: number }; w.clicks = 0; window.addEventListener('click', () => { w.clicks++; }, true); });
    await finger.hold(p, 620);
    await expect(page.getByTestId(id)).toBeVisible();
    const at = await times(page);
    expect(at.menu - at.down).toBeGreaterThanOrEqual(495);
    await finger.up();
    await page.waitForTimeout(400);
    await expect(page.getByTestId(id)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
    expect(await page.evaluate(() => (window as unknown as { clicks: number }).clicks)).toBe(0);
    await expect(row(page)).toHaveCount(0);
  });

  test('Trendlinie: Langdruck und Doppeltipp öffnen das Trendmenü', TAG, async ({ page, worker }) => {
    await page.addInitScript(() => localStorage.setItem('chartfo-analysis-prefs', JSON.stringify({ state: { showTrend: true, trend: { rule: 'groesse' } }, version: 0 })));
    worker.state.ratesSeries = { D1: trd.map((b) => [b.time, b.open, b.high, b.low, b.close]) };
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=D1&range=all`);
    await expect(chart(page)).toHaveAttribute('data-trend-segments', /\d/);
    await chartReady(page);
    await hideFormationDrawings(page);
    const finger = await Finger.on(page), b = await box(chart(page));
    const seg = (await chart(page).getAttribute('data-trend-segments'))!.split(';').map((s) => s.split(',').map(Number));
    const mids = seg.map(([x1, y1, x2, y2]) => ({ x: b.x + (x1 + x2) / 2, y: b.y + (y1 + y2) / 2 }));
    const p = mids.find((m) => m.x > b.x + 10 && m.x < b.x + b.width - 80 && m.y > b.y + 60)!;
    // 5 px neben der Linie: der Finger trifft nicht genau
    await finger.press({ x: p.x + 5, y: p.y }, 620);
    await expect(page.getByTestId('trend-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await finger.doubleTap(p);
    await expect(page.getByTestId('trend-menu')).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });

  test('Browser meldet selbst einen Rechtsklick (Android): trotzdem ein einziges Menü', TAG, async ({ page, worker }) => {
    // Vor der Seite angemeldet: zählt auch, was die Seite danach verschluckt
    await page.addInitScript(() => { const w = window as unknown as { native: number }; w.native = 0; window.addEventListener('contextmenu', (e) => { if (e.isTrusted) w.native++; }, true); });
    const finger = await openFormation(page, worker);
    await finger.nativeLongPress(await onLine(page, 'line-hit', 'zigzag'));
    await expect(lineMenu(page)).toBeVisible();
    await page.waitForTimeout(300);
    await expect(menus(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await finger.nativeLongPress(await emptyPoint(page));
    await expect(alarmMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await finger.nativeLongPress(await center(page.getByTestId('formation-d-tag-pill')));
    await expect(lineMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
    // Chromium auf Linux (CI) meldet beim Langdruck keinen eigenen Rechtsklick; dort misst der nächste Test, der ihn selbst schickt
    if (process.platform !== 'linux') expect(await page.evaluate(() => (window as unknown as { native: number }).native), 'der Browser hat keinen eigenen Rechtsklick gemeldet').toBeGreaterThan(0);
  });

  test('Rechtsklick des Browsers während des Langdrucks, vor und nach unserem Menü: es bleibt bei einem Menü', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    /** Wie Android: `contextmenu` an das Element unter dem Finger; true, wenn die Seite es verschluckt hat */
    const browserMenu = (p: Pt) => page.evaluate(([x, y]) => !document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2, pointerType: 'touch' })), [p.x, p.y]);
    for (const [p, id] of [[await onLine(page, 'line-hit', 'zigzag'), 'line-menu'], [await emptyPoint(page), 'symbol-alarm-menu'], [await center(page.getByTestId('formation-d-tag-pill')), 'line-menu']] as const) {
      await finger.hold(p, 300);
      expect(await browserMenu(p)).toBe(true);
      await expect(page.getByTestId(id)).toBeVisible();
      expect(await browserMenu(p)).toBe(true);
      await finger.up();
      await page.waitForTimeout(200);
      await expect(page.getByTestId(id)).toBeVisible();
      await expect(menus(page)).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(menus(page)).toHaveCount(0);
      await page.waitForTimeout(800);
    }
  });

  test('Mausklick rechts öffnet das Menü auch bei Telefonbreite, auf einer Formationslinie deren Menü', TAG, async ({ page, worker }) => {
    await openFormation(page, worker);
    const p = await emptyPoint(page), line = await onLine(page, 'line-hit', 'zigzag');
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(alarmMenu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(alarmMenu(page)).toHaveCount(0);
    await page.mouse.move(line.x, line.y, { steps: 3 });
    await page.mouse.click(line.x, line.y, { button: 'right' });
    await expect(lineMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });

  test('Ein Daumen, der auf einer Taste liegt, zählt nicht: Langdruck geht, frühes Abheben öffnet nichts', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    const p = await emptyPoint(page), thumb = await center(page.getByTestId('phone-toggle'));
    await finger.down(thumb);
    await Promise.all([finger.down(thumb, p), finger.liftSecond(p)]);
    await page.waitForTimeout(700);
    await expect(row(page)).toHaveCount(0);
    await expect(menus(page)).toHaveCount(0);
    await finger.down(thumb, p);
    await expect(alarmMenu(page)).toBeVisible();
    await finger.cancel();
    await expect(menus(page)).toHaveCount(1);
  });

  test('Eine mit dem Auge dazu gezeigte Formation ist nicht anklickbar: auf ihrer Linie öffnet das Menü des leeren Charts', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    // Nur die dazu gezeigte bleibt im Chart: die gewählte ist ausgeblendet
    const eyes = page.locator('[data-testid^="formation-eye-"][aria-pressed="false"]:visible');
    const added = page.locator('[data-added-drawing]');
    for (let i = 0; i < await eyes.count() && !(await added.locator('[data-testid="line-hit"]').count()); i++) await eyes.nth(i).click();
    await expect(added.locator('[data-testid="line-hit"]').first()).toBeAttached();
    await page.locator('[data-testid="formation-eye-BUT"]').click();
    await expect(page.locator('[data-drawing]')).toHaveCount(0);
    await finger.press(await onLine(page, 'line-hit'), 620);
    await expect(alarmMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });

  test('Ein Tipp auf den Chart schließt die offene Karte „Tablo“', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    await page.getByTestId('formation-strip-button').click();
    const card = page.getByTestId('formation-strip-card');
    await expect(card).toBeVisible();
    const b = await box(chart(page)), c = await box(card);
    await finger.tap({ x: b.x + 40, y: Math.max(c.y + c.height + 30, b.y + 60) });
    await expect(card).toHaveCount(0);
  });

  test('Schieben, zweiter Finger und abgebrochene Berührung öffnen kein Menü', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    const p = await emptyPoint(page);
    await finger.startMove(p, { x: p.x + 20, y: p.y }); await page.waitForTimeout(650); await finger.up();
    await expect(menus(page)).toHaveCount(0);
    await expect(row(page)).toHaveCount(0);
    await Promise.all([finger.down(p), finger.down(p, { x: p.x + 60, y: p.y + 40 })]); await page.waitForTimeout(650); await finger.up();
    await expect(menus(page)).toHaveCount(0);
    await expect(row(page)).toHaveCount(0);
    await Promise.all([finger.down(p), finger.cancel()]); await page.waitForTimeout(650);
    await expect(menus(page)).toHaveCount(0);
    await expect(row(page)).toHaveCount(0);
  });
});

test.describe('Doppeltipp öffnet das Menü des Doppelklicks', () => {
  test('Formationslinie: binnen 350 ms ja, danach nein; zwei verschiedene Stellen nein', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    const p = await onLine(page, 'line-hit', 'zigzag');
    await finger.doubleTap(p, 420);
    await page.waitForTimeout(300);
    await expect(menus(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await finger.doubleTap(p, 120, { x: p.x, y: p.y + 45 });
    await page.waitForTimeout(300);
    await expect(menus(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await finger.doubleTap(p, 150);
    await expect(lineMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });

  test('D-Karte: ein Tipp öffnet „İşleme girdim“, der Doppeltipp nur das Linienmenü', TAG, async ({ page, worker }) => {
    const finger = await openTraded(page, worker);
    const p = await center(page.getByTestId('formation-d-tag-pill'));
    await finger.tap(p);
    await expect(page.getByTestId('entered-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await finger.doubleTap(p, 120);
    await expect(lineMenu(page)).toBeVisible();
    await page.waitForTimeout(300);
    await expect(menus(page)).toHaveCount(1);
  });

  test('Einstellung „Çizgi menüsü“ gilt auch für den Finger', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    const p = await onLine(page, 'line-hit', 'zigzag');
    const set = async (mode: string) => {
      await page.getByTestId('workspace-settings').click();
      const dialog = page.getByTestId('chart-workspace-settings');
      await dialog.getByRole('button', { name: msg('cw.canvas'), exact: true }).click();
      await dialog.getByLabel(msg('cw.lineMenu'), { exact: true }).selectOption(mode);
      await dialog.getByRole('button', { name: msg('cw.apply'), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await chartReady(page);
    };
    await set('right');
    await finger.doubleTap(p); await page.waitForTimeout(300);
    await expect(menus(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await finger.press(p, 620);
    await expect(lineMenu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await set('double');
    // Das Fenster hat die Maus bedient; nach ihr trifft die erste Berührung noch die Trefferfläche der Linie
    await finger.tap(await emptyPoint(page)); await page.waitForTimeout(400);
    await finger.press(p, 620); await page.waitForTimeout(200);
    await expect(menus(page)).toHaveCount(0);
    // Kein Menü: das Fadenkreuz bleibt offen, ein kurzer Tipp schließt es
    await expect(row(page)).toBeVisible();
    await finger.tap(p);
    await expect(row(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await finger.doubleTap(p);
    await expect(lineMenu(page)).toBeVisible();
  });
});

test.describe('Artı imleç', () => {
  test('öffnet nach 240 ms, bleibt nach dem Abheben, folgt dem Finger, ein kurzer Tipp schließt nur ihn; danach schiebt der Finger den Chart', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    const p = await emptyPoint(page), b = await box(chart(page));
    await recordTimes(page);
    await openCrosshair(page, finger, p);
    const opened = await times(page);
    expect(opened.row - opened.down).toBeGreaterThanOrEqual(235);
    await page.waitForTimeout(400);
    await expect(row(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(0);
    const at = async () => ({ x: Number(await row(page).getAttribute('data-x')), y: Number(await row(page).getAttribute('data-y')) });
    const first = await at();
    expect(Math.abs(first.x - (p.x - b.x))).toBeLessThan(2);
    expect(Math.abs(first.y - (p.y - b.y))).toBeLessThan(2);
    // Der Finger setzt woanders auf: das Kreuz geht um denselben Weg, der Chart steht
    const view = await logical(page), from = { x: b.x + b.width * 0.3, y: b.y + b.height * 0.45 };
    await finger.drag(from, { x: from.x + 40, y: from.y + 30 });
    const second = await at();
    expect(second.x - first.x).toBeCloseTo(40, 0);
    expect(second.y - first.y).toBeCloseTo(30, 0);
    expect(await logical(page)).toBe(view);
    await expect(row(page)).toBeVisible();
    await page.waitForTimeout(400);
    await finger.tap(from);
    await expect(row(page)).toHaveCount(0);
    expect(await logical(page)).toBe(view);
    await expect(menus(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await finger.drag(p, { x: p.x + 60, y: p.y });
    await expect.poll(() => logical(page)).not.toBe(view);
    await expect(row(page)).toHaveCount(0);
  });

  test('D-Karte und Ring öffnen kein Fadenkreuz', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    for (const id of ['formation-d-tag-pill', 'ring-hit']) {
      await finger.hold(await center(page.getByTestId(id)), 380);
      await expect(row(page)).toHaveCount(0);
      await finger.up();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
  });

  test('RSI: das Kreuz geht aus dem Kerzenbereich hinein und lässt sich dort anfassen; die Legende zeigt den Wert dieser Kerze', TAG, async ({ page, worker }) => {
    const finger = await openFree(page, worker);
    const panes = await page.evaluate(() => [...document.querySelectorAll('[data-testid="chart-workspace"] table')[0].querySelectorAll('tr')].filter((r) => r.querySelector('canvas') && r.children.length === 3).map((r) => { const q = r.getBoundingClientRect(); return { top: q.top, bottom: q.bottom }; }));
    const b = await box(chart(page)), rsi = { x: b.x + b.width * 0.3, y: (panes[1].top + panes[1].bottom) / 2 };
    const value = page.locator('[data-indicator-value="RSI"]').first();
    const latest = await value.innerText();
    const start = { x: b.x + b.width * 0.35, y: panes[0].bottom - 40 };
    // Ein Zug, noch mit demselben Finger, bis in den RSI-Bereich (mehr als 10 px, also kein Menü); kam das Menü vor der ersten Bewegung, noch einmal
    for (let attempt = 0; attempt < 4; attempt++) {
      await finger.down(start);
      await page.waitForFunction(() => document.querySelector('[data-testid="phone-crosshair-row"], [role="menu"]'));
      await finger.move({ x: start.x, y: start.y + 20 });
      if (await row(page).count()) break;
      await finger.up(); await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    }
    await expect(row(page)).toHaveAttribute('data-pane', '0');
    await finger.slide({ x: start.x, y: start.y + 20 }, rsi);
    await expect(row(page)).toHaveAttribute('data-pane', '1');
    await finger.up();
    await expect(row(page)).toHaveAttribute('data-pane', '1');
    await expect(value).not.toHaveText(latest);
    const view = await logical(page), x = Number(await row(page).getAttribute('data-x'));
    await finger.drag(rsi, { x: rsi.x + 35, y: rsi.y });
    expect(Number(await row(page).getAttribute('data-x')) - x).toBeCloseTo(35, 0);
    expect(await logical(page)).toBe(view);
    await page.waitForTimeout(400);
    await finger.tap(rsi);
    await expect(row(page)).toHaveCount(0);
    await expect(value).toHaveText(latest);
    // Direkt im RSI-Bereich öffnen
    await page.waitForTimeout(400);
    await openCrosshair(page, finger, rsi);
    await expect(row(page)).toHaveAttribute('data-pane', '1');
  });

  test('Eine gewählte Zeichnung bleibt gewählt; erst ein kurzer Tipp ins Leere wählt sie ab', TAG, async ({ page, worker }) => {
    const finger = await openFree(page, worker);
    const b = await box(chart(page));
    await pickTool(page, 'linesMenu', 'trend-line');
    await finger.tap({ x: b.x + 20, y: b.y + 120 });
    await page.waitForTimeout(80);
    await finger.tap({ x: b.x + 120, y: b.y + 170 });
    await expect.poll(async () => (await drawings(page)).length).toBe(1);
    await expectSelected(page, true);
    const empty = { x: b.x + 60, y: b.y + 230 };
    await page.waitForTimeout(700);
    await openCrosshair(page, finger, empty);
    await expect(row(page)).toBeVisible();
    await expectSelected(page, true);
    await finger.tap(empty);
    await expect(row(page)).toHaveCount(0);
    await expectSelected(page, true);
    await page.waitForTimeout(400);
    await finger.tap(empty);
    await expectSelected(page, false);
    // Tipp auf die Linie wählt sie, Ziehen verschiebt sie (wie die Maus)
    const on = { x: b.x + 70, y: b.y + 145 }, before = (await drawings(page))[0].points[0].price;
    await page.waitForTimeout(400);
    await finger.tap(on);
    await expectSelected(page, true);
    const view = await logical(page);
    await finger.drag(on, { x: on.x, y: on.y + 40 });
    await expect.poll(async () => (await drawings(page))[0].points[0].price).not.toBe(before);
    expect(await logical(page)).toBe(view);
    // Erst ruhig halten, dann ziehen (genaues Verschieben): die Zeichnung geht mit, es kommt kein Fadenkreuz dazwischen
    const from = { x: on.x, y: on.y + 40 };
    let moved = false;
    for (let attempt = 0; attempt < 4 && !moved; attempt++) {
      const price = (await drawings(page))[0].points[0].price;
      await page.waitForTimeout(500);
      await finger.hold(from, 300);
      const held = { row: await row(page).count(), menu: await menus(page).count() };
      await finger.slide(from, { x: from.x, y: from.y - 40 }); await finger.up();
      expect(held.row).toBe(0);
      // Ausgelasteter Rechner: aus dem Halten wurde ein Langdruck; schließen und noch einmal
      if (held.menu || await menus(page).count()) { await page.keyboard.press('Escape'); continue; }
      await expect.poll(async () => (await drawings(page))[0].points[0].price).toBeGreaterThan(price);
      moved = true;
    }
    expect(moved).toBe(true);
    expect(await logical(page)).toBe(view);
  });

  test('Zwei Finger zoomen, auch bei offenem Kreuz; weder Menü noch neues Kreuz', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    const p = await emptyPoint(page), b = await box(chart(page));
    const span = async () => { const [a, z] = (await logical(page))!.split(',').map(Number); return z - a; };
    const pinch = async () => {
      // Beide Finger liegen auf der Zeichenfläche, auch der linke (daneben sind Tasten)
      const a = { x: b.x + 70, y: p.y }, z = { x: b.x + 130, y: p.y };
      await Promise.all([finger.down(a), finger.down(a, z)]);
      for (let i = 1; i <= 8; i++) { await finger.move({ x: a.x - i * 4, y: a.y }, { x: z.x + i * 4, y: z.y }); await page.waitForTimeout(16); }
      await finger.up();
    };
    const wide = await span();
    await pinch();
    await expect.poll(span).toBeLessThan(wide * 0.9);
    await expect(menus(page)).toHaveCount(0);
    await expect(row(page)).toHaveCount(0);
    // Bei offenem Kreuz ebenso; das Kreuz bleibt stehen, und danach folgt es wieder einem Finger
    await openCrosshair(page, finger, p);
    const before = await span();
    await pinch();
    await expect.poll(span).toBeLessThan(before * 0.9);
    await expect(menus(page)).toHaveCount(0);
    await expect(row(page)).toHaveCount(1);
    const x = Number(await row(page).getAttribute('data-x')), view = await logical(page);
    await finger.drag(p, { x: p.x + 40, y: p.y });
    await expect.poll(async () => Number(await row(page).getAttribute('data-x'))).toBeGreaterThan(x + 30);
    expect(await logical(page)).toBe(view);
  });
});

test.describe('Fiyat satırı', () => {
  for (const [width, height] of [[360, 740], [390, 844], [844, 390], [375, 553]] as const) test(`${width} × ${height}: Werte der Kerze, 40 px mit und 26 px ohne Tasten, nichts verdeckt sie`, TAG, async ({ page, worker }) => {
    await page.setViewportSize({ width, height });
    const finger = await openFormation(page, worker);
    const check = async (expected: number) => {
      await openCrosshair(page, finger, await emptyPoint(page));
      await expect(row(page)).toBeVisible();
      expect((await box(row(page))).height).toBeCloseTo(expected, 0);
      const time = Number(await row(page).getAttribute('data-time')), candle = but.bars.find((k) => k.time === time)!;
      expect(candle, `keine Kerze zur Zeit ${time}`).toBeTruthy();
      for (const k of ['open', 'high', 'low', 'close'] as const) {
        const cell = page.getByTestId(`phone-ohlc-${k}`);
        const text = await cell.innerText();
        expect(text).toContain(msg(`phone.ohlc.${k}`));
        const digits = text.replace(/\u00a0/g, ' ').trim().split(/\s+/).pop()!;
        expect(digits.replace(',', '.')).toBe(candle[k].toFixed(digits.split(/[.,]/)[1].length));
        // Ganz sichtbar: nichts liegt darüber, nichts ist abgeschnitten
        expect(await cell.evaluate((el) => {
          const r = el.getBoundingClientRect(), bar = el.closest('[data-testid="phone-crosshair-row"]') as HTMLElement, q = bar.getBoundingClientRect();
          const before = bar.style.pointerEvents; bar.style.pointerEvents = 'auto';
          const top = [[r.left + 2, r.top + r.height / 2], [r.right - 2, r.top + r.height / 2]].every(([x, y]) => bar.contains(document.elementFromPoint(x, y)));
          bar.style.pointerEvents = before;
          return top && r.left >= q.left && r.right <= q.right + 0.5 && r.top >= q.top && r.bottom <= q.bottom + 0.5;
        }), k).toBe(true);
      }
    };
    await check(40);
    // Die orange Taste ändert nur die Tasten: das Kreuz bleibt offen, die Zeile wird einzeilig
    await page.getByTestId('phone-toggle').click();
    await expect(row(page)).toBeVisible();
    await expect.poll(async () => Math.round((await box(row(page))).height)).toBe(26);
    await page.waitForTimeout(400);
    await finger.tap(await emptyPoint(page));
    await expect(row(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await check(26);
    // Die Zeile endet vor der orangen Taste
    const bar = await box(row(page)), toggle = await box(page.getByTestId('phone-toggle'));
    expect(bar.x + bar.width).toBeLessThanOrEqual(toggle.x + 0.5);
  });

  test('Rechts der letzten Kerze steht der leere Zustand; Hinweise und Namen rücken unter die Zeile', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    // Ein Indikator im Kerzenbereich: sein Name steht oben im Chart
    await page.getByRole('button', { name: msg('cw.indicators'), exact: true }).click();
    await page.getByRole('button', { name: '+ SMA', exact: true }).first().click();
    await page.keyboard.press('Escape');
    const name = page.locator('[data-indicator-row]').filter({ hasText: 'SMA' }).first();
    await expect(name).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const nameTop = (await box(name)).y;
    const b = await box(chart(page)), p = { x: b.x + b.width * 0.3, y: b.y + b.height * 0.4 };
    await openCrosshair(page, finger, p);
    await expect(row(page)).toHaveAttribute('data-empty', 'false');
    const covered = await box(row(page));
    await expect.poll(async () => (await box(name)).y).toBeGreaterThanOrEqual(covered.y + covered.height);
    // Ganz nach rechts: dort ist keine Kerze mehr
    await finger.drag(p, { x: b.x + b.width - 60, y: p.y });
    await expect(row(page)).toHaveAttribute('data-empty', 'true');
    await expect(row(page)).toHaveText(msg('analysis.chart.noData'));
    await expect(page.getByTestId('phone-ohlc-open')).toHaveCount(0);
    const bar = await box(row(page));
    await expect.poll(async () => (await box(page.getByTestId('phone-notices'))).y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    // Kreuz zu: der Name steht wieder an seinem Platz
    await page.waitForTimeout(400);
    await finger.tap(p);
    await expect(row(page)).toHaveCount(0);
    await expect.poll(async () => (await box(name)).y).toBeCloseTo(nameTop, 0);
  });

  test('Tasten aus: das Preisschild der Achse bleibt unter der orangen Taste', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    await page.getByTestId('phone-toggle').click();
    await chartReady(page);
    const b = await box(chart(page)), p = { x: b.x + b.width * 0.3, y: b.y + 200 };
    await openCrosshair(page, finger, p);
    await expect(page.getByTestId('phone-crosshair-label')).toHaveCount(0);
    await finger.drag(p, { x: p.x, y: p.y - 190 });
    const label = page.getByTestId('phone-crosshair-label');
    await expect(label).toBeVisible();
    const l = await box(label), toggle = await box(page.getByTestId('phone-toggle'));
    expect(l.y).toBeGreaterThanOrEqual(toggle.y + toggle.height - 0.5);
    expect(l.x + l.width).toBeLessThanOrEqual(b.x + b.width + 0.5);
    await expect(label).toHaveText(/^\d+[.,]\d{3,5}$/);
  });
});

for (const appLocale of ['en', 'de'] as const) test.describe(`Fiyat satırı ${appLocale}`, () => {
  test.use({ appLocale });
  test(`Wörter in ${appLocale} passen bei 360 px in beide Zeilenformen`, TAG, async ({ page, worker }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const finger = await openFormation(page, worker);
    const b = await box(chart(page));
    await openCrosshair(page, finger, { x: b.x + b.width * 0.35, y: b.y + b.height * 0.4 });
    const fits = () => row(page).evaluate((el) => el.scrollWidth <= el.clientWidth && [...el.children].every((c) => c.getBoundingClientRect().right <= el.getBoundingClientRect().right + 0.5));
    expect(await fits()).toBe(true);
    await page.getByTestId('phone-toggle').click();
    await expect.poll(async () => Math.round((await box(row(page))).height)).toBe(26);
    expect(await fits()).toBe(true);
  });
});

test.describe('Zeichnungen', () => {
  test('Werkzeug gewählt: zwei Tipps setzen zwei Punkte, langes Halten öffnet weder Menü noch Kreuz', TAG, async ({ page, worker }) => {
    const finger = await openFree(page, worker);
    const b = await box(chart(page)), a = { x: b.x + 20, y: b.y + 120 }, z = { x: b.x + 120, y: b.y + 200 };
    // Ein offenes Kreuz schließt, sobald ein Werkzeug gewählt ist: der erste Tipp ist schon ein Punkt
    await openCrosshair(page, finger, a);
    await pickTool(page, 'fibMenu', 'fib-retracement');
    await expect(row(page)).toHaveCount(0);
    await finger.hold(a, 650);
    await expect(menus(page)).toHaveCount(0);
    await expect(row(page)).toHaveCount(0);
    await finger.up();
    expect((await drawings(page)).length).toBe(0);
    await finger.press(z, 650);
    await expect.poll(async () => (await drawings(page)).length).toBe(1);
    await page.waitForTimeout(300);
    await expect(menus(page)).toHaveCount(0);
    await expect(row(page)).toHaveCount(0);
    await expect(page.getByTestId('fib-dialog')).toHaveCount(0);
  });

  test('Rechts der letzten Kerze: ein Tipp setzt dort den Punkt, die Linie bleibt und nimmt Tipp und Langdruck an; das Kreuz geht auch dorthin', TAG, async ({ page, worker }) => {
    const finger = await openFree(page, worker);
    const b = await box(chart(page)), last = Number((await chart(page).getAttribute('data-last-bar'))!.split(':')[0]);
    const a = { x: b.x + 70, y: b.y + 230 }, z = { x: b.x + 186, y: b.y + 250 };
    await pickTool(page, 'linesMenu', 'trend-line');
    await finger.tap(a); await page.waitForTimeout(80); await finger.tap(z);
    await expect.poll(async () => (await drawings(page)).length).toBe(1);
    expect(Math.max(...(await drawings(page))[0].points.map((p) => p.time)), 'der zweite Punkt liegt nicht rechts der letzten Kerze').toBeGreaterThan(last);
    await page.waitForTimeout(500);
    // Auf der Linie, rechts der letzten Kerze
    const on = { x: z.x - 6, y: z.y - (6 * (z.y - a.y)) / (z.x - a.x) };
    await finger.tap({ x: a.x, y: b.y + 60 });
    await expectSelected(page, false);
    await page.waitForTimeout(400);
    await finger.tap(on);
    await expectSelected(page, true);
    await page.waitForTimeout(400);
    await finger.press(on, 620);
    await expect(page.getByTestId('drawing-context-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await openCrosshair(page, finger, { x: z.x, y: b.y + 60 });
    await expect(row(page)).toHaveAttribute('data-empty', 'true');
  });

  test('Fibonacci: Langdruck öffnet das Zeichnungsmenü, Doppeltipp das Fenster', TAG, async ({ page, worker }) => {
    const finger = await openFree(page, worker);
    const b = await box(chart(page)), a = { x: b.x + 20, y: b.y + 120 }, z = { x: b.x + 120, y: b.y + 220 }, mid = { x: b.x + 70, y: b.y + 170 };
    await pickTool(page, 'fibMenu', 'fib-retracement');
    await finger.tap(a); await page.waitForTimeout(80); await finger.tap(z);
    await expect.poll(async () => (await drawings(page)).length).toBe(1);
    await page.waitForTimeout(800);
    await finger.press(mid, 620);
    await expect(page.getByTestId('drawing-context-menu')).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(menus(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await finger.doubleTap(mid);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(menus(page)).toHaveCount(0);
  });

  test('Text: Doppeltipp öffnet den Editor, ein Tipp nicht', TAG, async ({ page, worker }) => {
    const finger = await openFree(page, worker);
    const b = await box(chart(page)), at = { x: b.x + 30, y: b.y + 200 };
    await pickTool(page, 'textMenu', 'text');
    await finger.tap(at);
    // Das Blatt des Werkzeug-Menüs blendet noch aus: gemeint ist das Fenster
    const editor = page.locator('[role="dialog"][aria-modal="true"]');
    await expect(editor).toBeVisible();
    await editor.getByRole('textbox').fill('Deneme metni');
    await editor.getByRole('button', { name: msg('cw.apply'), exact: true }).click();
    await expect(editor).toHaveCount(0);
    await page.waitForTimeout(800);
    const on = { x: at.x + 25, y: at.y + 8 };
    await finger.tap(on);
    await page.waitForTimeout(500);
    await expect(editor).toHaveCount(0);
    await finger.doubleTap(on);
    await expect(editor).toBeVisible();
  });
});

// Feste Uhr: der Mock rechnet die Kerzen aus der Uhrzeit. In einem langen Anstieg steht der RSI über 75, seine Linie liegt dann oben im Bereich unter der
// Zeile „RSI“ (34 von 116 px), und weder Maus noch Finger erreichen sie dort (29.12.2026, 12–20 Uhr). Um 10:20 liegt sie an allen drei Stellen frei
test.describe('Gösterge çizgisi bei fester Uhr', () => {
  test.use({ fakeNow: '2026-12-28T10:20:00Z' });
  test('Gösterge çizgisi: Langdruck und Doppeltipp auf die RSI-Linie öffnen ihr Menü', TAG, async ({ page, worker }) => {
    const finger = await openFree(page, worker);
    const legend = page.locator('[data-indicator-row="RSI"]').first();
    const pane = await legend.evaluate((el) => {
      const top = el.getBoundingClientRect().top;
      const r = [...document.querySelectorAll('[data-testid="chart-workspace"] table tr')].filter((q) => q.querySelector('canvas') && q.children.length === 3).map((q) => q.getBoundingClientRect()).filter((q) => q.top <= top + 1).at(-1)!;
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    // Die Linie sucht die Maus (das Kreuz meldet den Treffer), berührt wird sie mit dem Finger. Die Zeile zeigt den Treffer einen Frame nach der Bewegung
    const frames = () => page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
    let at: Pt | null = null;
    for (const f of [0.35, 0.5, 0.25]) for (let y = pane.y + 24; y < pane.y + pane.height - 4 && !at; y += 3) {
      const x = pane.x + pane.width * f;
      await page.mouse.move(x, y); await frames();
      if ((await legend.getAttribute('data-emphasis')) === 'hover') at = { x, y };
    }
    expect(at, 'RSI-Linie nicht gefunden').not.toBeNull();
    await page.mouse.move(5, 5);
    await finger.press(at!, 620);
    await expect(page.getByTestId('indicator-line-menu')).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await finger.doubleTap(at!);
    await expect(page.getByTestId('indicator-line-menu')).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });
});

test('Produktliste: Langdruck auf eine Zeile öffnet das Alarm-Menü des Produkts und wählt es nicht', TAG, async ({ page, worker }) => {
  const finger = await openFormation(page, worker);
  const input = page.getByTestId('formation-symbol').locator('input'), before = await input.inputValue();
  await input.click();
  await input.fill('XAU');
  const option = page.getByTestId('formation-symbol').getByRole('option').first();
  await expect(option).toBeVisible();
  await finger.press(await center(option.locator('.font-mono').first()), 620);
  await expect(alarmMenu(page)).toBeVisible();
  await page.waitForTimeout(300);
  await expect(alarmMenu(page)).toBeVisible();
  await expect(menus(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Auch die Beschreibung in der zweiten Zeile gehört zum Eintrag
  await input.click();
  await input.fill('XAU');
  await finger.press(await center(option.locator('.line-clamp-1')), 620);
  await expect(alarmMenu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  // Mehr als 10 px Weg (Liste rollen) und ein kurzer Druck öffnen es nicht
  await input.click();
  await input.fill('XAU');
  await expect(option).toBeVisible();
  const p = await center(option.locator('.font-mono').first());
  await finger.startMove(p, { x: p.x, y: p.y + 25 }); await page.waitForTimeout(650); await finger.cancel();
  await expect(alarmMenu(page)).toHaveCount(0);
  // Zwei Finger ebenso wenig
  await Promise.all([finger.down(p), finger.down(p, { x: p.x + 40, y: p.y })]); await page.waitForTimeout(650); await finger.cancel();
  await expect(alarmMenu(page)).toHaveCount(0);
  expect(new URL(page.url()).search).not.toContain('XAU');
  expect(before).not.toBe('');
});

test('Tablet: Langdruck öffnet weder Preiszeile noch ein zusätzliches Menü der Telefon-Anordnung', TAG, async ({ page, worker }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  const finger = await openFormation(page, worker);
  const p = await emptyPoint(page);
  await finger.press(p, 620);
  await page.waitForTimeout(200);
  await expect(row(page)).toHaveCount(0);
  await expect(menus(page)).toHaveCount(0);
});

test.describe('Blätter von unten (A18.2) unter dem Finger', () => {
  const SIZES = [[360, 740], [390, 844], [844, 390], [375, 553]] as const;
  const sheets = (page: Page) => page.locator('[data-phone-sheet]:visible');
  const underSheet = (page: Page, p: Pt) => page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-phone-sheet]'), [p.x, p.y]);
  /** Zählt Klicks und schreibt mit, welche Blätter nacheinander offen waren (leer = keines) */
  const record = (page: Page) => page.evaluate(() => {
    const w = window as unknown as { clicks: number; seen: string[] };
    const open = () => [...document.querySelectorAll<HTMLElement>('[data-phone-sheet]')].filter((x) => x.getClientRects().length).map((x) => x.dataset.testid ?? x.getAttribute('aria-label') ?? '?').join('+');
    w.clicks = 0; w.seen = [open()];
    window.addEventListener('click', () => { w.clicks++; }, true);
    new MutationObserver(() => { const now = open(); if (now !== w.seen[w.seen.length - 1]) w.seen.push(now); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-phone-sheet'] });
  });
  const recorded = (page: Page) => page.evaluate(() => { const w = window as unknown as { clicks: number; seen: string[] }; return { clicks: w.clicks, seen: w.seen }; });
  /** Tiefster Punkt der Zeichenfläche: dort liegt nach 500 ms das Blatt unter dem Finger */
  const lowPoint = (page: Page): Promise<Pt> => page.evaluate(() => {
    const r = document.querySelector('[data-testid="analysis-chart"]')!.getBoundingClientRect(), x = r.left + r.width * 0.35;
    for (let y = r.bottom - 36; y > r.top; y -= 4) if (document.elementFromPoint(x, y) instanceof HTMLCanvasElement) return { x, y };
    throw new Error('keine Zeichenfläche');
  });

  for (const [width, height] of SIZES) test(`${width} × ${height}: das neue Blatt liegt unter dem Finger, das Abheben drückt darin nichts und schließt es nicht`, TAG, async ({ page, worker }) => {
    await page.setViewportSize({ width, height });
    const finger = await openFormation(page, worker);
    // Ohne Tasten reicht der Chart bis an den unteren Rand
    await page.getByTestId('phone-toggle').click();
    await chartReady(page);
    const p = await lowPoint(page);
    for (const native of [false, true]) {
      await record(page);
      if (native) await finger.nativeLongPress(p);
      else {
        await finger.down(p);
        await expect(menus(page)).toHaveCount(1);
        expect(await underSheet(page, p), 'das Blatt reicht nicht bis unter den Finger').toBe(true);
        await finger.up();
      }
      await page.waitForTimeout(500);
      await expect(menus(page)).toHaveCount(1);
      await expect(sheets(page)).toHaveCount(1);
      const { clicks, seen } = await recorded(page);
      expect(clicks).toBe(0);
      expect(seen, 'nur ein Menü, einmal geöffnet').toHaveLength(2);
      await page.keyboard.press('Escape');
      await expect(menus(page)).toHaveCount(0);
      await page.waitForTimeout(800);
    }
  });

  const PANELS: [string, (page: Page) => Promise<void>][] = [
    ['Menü einer Taste', (page) => page.locator('button:has([data-phone-label="layers"])').first().click()],
    ['Karte', (page) => page.getByTestId('chart-card-open').click()],
    ['App-Menü', (page) => page.getByTestId('phone-menu').click()],
    ['Hinweise', (page) => page.getByTestId('phone-notices').click()],
  ];
  for (const [name, open] of PANELS) test(`Offenes Blatt (${name}): der Druck auf den Chart schließt es, nach 500 ms öffnet das Menü einmal`, TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    await open(page);
    await expect(sheets(page)).toHaveCount(1);
    const p = await emptyPoint(page);
    await record(page);
    await finger.down(p);
    await expect(alarmMenu(page)).toBeVisible();
    await finger.up();
    await page.waitForTimeout(400);
    const { clicks, seen } = await recorded(page);
    expect(clicks).toBe(0);
    expect(seen).toHaveLength(3);
    expect(seen.slice(1)).toEqual(['', 'symbol-alarm-menu']);
    // Ein kurzer Tipp daneben schließt auch dieses Menü und öffnet keines
    await finger.tap(p);
    await expect(sheets(page)).toHaveCount(0);
  });

  test('D-Karte unter dem Blatt: der zweite Tipp trifft das Blatt, es zählt aber der Doppeltipp auf die Karte', TAG, async ({ page, worker }) => {
    let covered = 0;
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      const finger = await openTraded(page, worker);
      const p = await center(page.getByTestId('formation-d-tag-pill'));
      await finger.tap(p);
      await expect(page.getByTestId('entered-menu')).toBeVisible();
      if (await underSheet(page, p)) covered++;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      await record(page);
      await finger.doubleTap(p, 150);
      await expect(lineMenu(page)).toBeVisible();
      await page.waitForTimeout(400);
      await expect(menus(page)).toHaveCount(1);
      // Der Klick des ersten Tipps gehört zur Karte; der zweite trifft keine Zeile des Blatts
      const { clicks, seen } = await recorded(page);
      expect(clicks, `${width} × ${height}`).toBeLessThanOrEqual(1);
      expect(seen.at(-1)).toBe('line-menu');
      expect(worker.state.enteredTrades.admin ?? []).toEqual([]);
      await page.keyboard.press('Escape');
    }
    expect(covered, 'in keiner Größe liegt das Blatt über der Karte').toBeGreaterThan(0);
  });

  test('D-Karte unter dem Blatt: Wischen im Blatt gleich nach dem Tipp öffnet kein Linienmenü', TAG, async ({ page, worker }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const finger = await openTraded(page, worker);
    const p = await center(page.getByTestId('formation-d-tag-pill'));
    await finger.tap(p);
    await finger.drag(p, { x: p.x, y: p.y - 60 });
    expect(await underSheet(page, p)).toBe(true);
    await page.waitForTimeout(400);
    await expect(lineMenu(page)).toHaveCount(0);
    await expect(page.getByTestId('entered-menu')).toBeVisible();
  });

  test('Favoriten in der Karte: Langdruck auf eine Zeile öffnet das Alarm-Menü des Produkts; Karte und Produkt bleiben', TAG, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['XAUUSD', 'EURUSD'];
    const finger = await openFormation(page, worker), url = page.url();
    await page.getByTestId('phone-favorites').click();
    const line = page.getByTestId('favorites-row').filter({ hasText: 'XAUUSD' });
    const p = await center(line.locator('.font-mono').first());
    await finger.press(p, 620);
    await expect(alarmMenu(page)).toBeVisible();
    await page.waitForTimeout(400);
    await expect(menus(page)).toHaveCount(1);
    await expect(page.getByTestId('chart-floating-card')).toBeVisible();
    expect(page.url()).toBe(url);
  });
});

test.describe('Schräge Pfeile (FRM-88) unter dem Finger', () => {
  test('OBO: Langdruck auf die Pfeilspitze am Ziel öffnet das Menü ihrer Linie', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker, { form: 'OBO', fixture: neg, now: atIso('2025-06-12T04:00') });
    const tip = await page.locator('[data-drawing="Z-OBO-04"] polygon[data-arrow-head="target"]').evaluate((el) => {
      const m = (el as SVGGraphicsElement).getScreenCTM()!, [x, y] = el.getAttribute('points')!.split(' ')[0].split(',').map(Number);
      return { x: x + m.e, y: y + m.f };
    });
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [tip.x, tip.y]), 'die Spitze liegt nicht im sichtbaren Chart').toMatch(/canvas|line/i);
    await finger.press(tip, 620);
    await expect(lineMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });

  test('Butterfly vor dem B-Bruch: Langdruck auf den Weg zum „D?“ öffnet das Linienmenü', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker, { form: 'BUT', fixture: breakc, now: atIso('2026-09-11T20:00') });
    await expect(page.locator('[data-drawing] polygon[data-arrow-head="side"]')).toHaveCount(1);
    await finger.press(await onLine(page, 'line-hit', 'expected'), 620);
    await expect(lineMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });

  test('Abstandspfeil: Langdruck öffnet sein Linienmenü', TAG, async ({ page, worker }) => {
    const finger = await openFormation(page, worker);
    await finger.press(await onLine(page, 'distance-hit'), 620);
    await expect(lineMenu(page)).toBeVisible();
    await expect(menus(page)).toHaveCount(1);
  });
});
