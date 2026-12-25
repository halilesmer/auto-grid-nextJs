/**
 * UI-39 Leiste der gewählten Zeichnung in der Telefon-Anordnung (Plan 1224-A18, Schritt A18.4): sind die Tasten sichtbar, steht sie an der
 * Stelle der unteren Leiste; sind sie aus, unten im Chart über der Zeitachse. Jeder Knopf ist erreichbar (`elementFromPoint`),
 * die Auswahlfelder öffnen über der Leiste und bleiben auf dem Bildschirm. Bedient wird mit dem Finger.
 */
import type { Locator, Page } from '@playwright/test';
import { chartReady, hideFormationDrawings } from '../fixtures/chart-ready';
import { msg, type Lang } from '../fixtures/i18n';
import { DEMO_ID, expect, test } from '../fixtures/test';

const TAG = { tag: '@UI-39' };
const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`;
const SIZES = [[360, 740], [390, 844], [844, 390], [375, 553]] as const;
const LINE_BUTTONS = ['template', 'color', 'width', 'style', 'settings', 'lock', 'remove', 'more'];
// Die Kerzen des Mocks hängen von der Uhr ab (siehe chart-floating-bar.spec.ts)
test.use({ fakeNow: '2026-12-02T09:00:00Z', hasTouch: true });
test.setTimeout(90_000);

const bar = (page: Page) => page.getByTestId('drawing-floating-toolbar');
const box = async (locator: Locator) => (await locator.boundingBox())!;

async function stored(page: Page) {
  return page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('grid-robot-chart-workspaces-v1') || '{}').documents ?? {})
    .flatMap((d) => JSON.parse((d as { drawings: string }).drawings || '[]')) as { kind: string; locked?: boolean; style: { width?: number } }[]);
}

/** Ohne Mıknatıs liegen die Punkte einer Zeichnung genau unter dem Finger */
async function magnetOff(page: Page, lang: Lang = 'tr') {
  const magnet = page.getByRole('button', { name: msg('cw.magnet', undefined, lang), exact: true });
  if ((await magnet.getAttribute('aria-pressed')) === 'true') await magnet.tap();
  await chartReady(page);
}

/** Zeichnet mit dem Finger eine Trendlinie und wählt sie durch einen Tipp auf ihre Mitte */
async function drawLine(page: Page, lang: Lang = 'tr') {
  await chartReady(page);
  await hideFormationDrawings(page);
  await page.getByRole('button', { name: msg('cw.rail.linesMenu', undefined, lang), exact: true }).tap();
  await page.getByTestId('tool-trend-line').tap();
  const c = await box(page.getByTestId('analysis-chart'));
  const a = { x: c.x + 40, y: c.y + c.height * 0.25 }, b = { x: c.x + 150, y: c.y + c.height * 0.45 };
  await page.touchscreen.tap(a.x, a.y);
  await page.touchscreen.tap(b.x, b.y);
  await expect.poll(async () => (await stored(page)).length).toBe(1);
  await page.waitForTimeout(600);
  if (!(await bar(page).isVisible())) await page.touchscreen.tap((a.x + b.x) / 2, (a.y + b.y) / 2);
  await expect(bar(page)).toBeVisible();
}

/** Knöpfe (nach dem Heranrollen einer waagerecht rollenden Reihe), deren Mitte etwas anderes verdeckt, die zu klein sind oder deren Text abgeschnitten ist */
const unreachable = (container: Locator) => container.evaluate((el) => [...el.querySelectorAll<HTMLElement>('button')].flatMap((button) => {
  button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = button.getBoundingClientRect(), name = button.dataset.testid ?? button.textContent ?? '?';
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const clipped = [button, ...button.querySelectorAll<HTMLElement>('*')].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible');
  const spills = [...button.querySelectorAll<HTMLElement>('span')].some((n) => { const c = n.getBoundingClientRect(); return c.width > 0 && (c.left < r.left - 0.5 || c.right > r.right + 0.5); });
  return [spills && `${name}: Text ragt heraus`, // Ein ausgeschalteter Knopf trägt die Hülle seines Hinweises über sich
  !(button.matches(':disabled') ? button.parentElement! : button).contains(top) && `${name}: verdeckt`, (r.width < 36 || r.height < 36) && `${name}: ${Math.round(r.width)}×${Math.round(r.height)}`,
    (r.left < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) && `${name}: außerhalb`, clipped && `${name}: abgeschnitten`].filter(Boolean);
}));

for (const [width, height] of SIZES) {
  test(`${width} × ${height}: die Leiste der Zeichnung ersetzt die untere Leiste und steht bei ausgeblendeten Tasten im Chart`, TAG, async ({ page, worker }) => {
    void worker;
    await page.setViewportSize({ width, height });
    await page.goto(URL);
    await drawLine(page);
    await test.step('Tasten sichtbar', async () => {
      const b = await box(bar(page)), bottom = await box(page.getByTestId('phone-bottom'));
      expect([Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]).toEqual([Math.round(bottom.x), Math.round(bottom.y), Math.round(bottom.width), Math.round(bottom.height)]);
      for (const id of LINE_BUTTONS) await expect(page.getByTestId(`fbar-${id}`)).toBeVisible();
      await expect(page.getByTestId('fbar-handle')).toHaveCount(0);
      expect(await unreachable(bar(page))).toEqual([]);
    });
    await test.step('Auswahlfelder über der Leiste', async () => {
      for (const id of ['template', 'color', 'width', 'style']) {
        await page.getByTestId(`fbar-${id}`).tap();
        const pop = page.getByTestId(`fbar-pop-${id}`);
        await expect(pop).toBeVisible();
        const p = await box(pop), b = await box(bar(page));
        expect(p.y + p.height).toBeLessThanOrEqual(b.y + 0.5);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x + p.width).toBeLessThanOrEqual(width + 0.5);
        expect(await unreachable(pop), id).toEqual([]);
        await page.getByTestId(`fbar-${id}`).tap();
        await expect(pop).toHaveCount(0);
      }
    });
    await test.step('Tasten aus: die Auswahl bleibt, die Leiste steht über der Zeitachse', async () => {
      await page.getByTestId('phone-toggle').tap();
      await expect(page.getByTestId('phone-bottom')).toBeHidden();
      await expect(bar(page)).toBeVisible();
      await expect.poll(async () => { const b = await box(bar(page)), c = await box(page.getByTestId('analysis-chart')); return [Math.round(b.x - c.x), Math.round(b.width - c.width), b.y + b.height <= c.y + c.height - 20, b.y + b.height >= c.y + c.height - 40]; }).toEqual([0, 0, true, true]);
      // Bei 360 px passen alle acht Knöpfe nebeneinander: nichts muss erst herangerollt werden
      expect(await bar(page).evaluate((el) => [...el.querySelectorAll('button')].filter((n) => n.getBoundingClientRect().right > innerWidth + 0.5).map((n) => n.getAttribute('data-testid')))).toEqual([]);
      expect(await unreachable(bar(page))).toEqual([]);
      await page.getByTestId('fbar-color').tap();
      const p = await box(page.getByTestId('fbar-pop-color'));
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(await unreachable(page.getByTestId('fbar-pop-color'))).toEqual([]);
      await page.getByTestId('fbar-color').tap();
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('Kalinlik, Sperre, „Diger“ und Loeschen wirken mit dem Finger', TAG, async ({ page, worker }) => {
  void worker;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL);
  await drawLine(page);
  await page.getByTestId('fbar-width').tap();
  await page.getByTestId('fbar-width-3').tap();
  await expect.poll(async () => (await stored(page))[0].style.width).toBe(3);
  await page.getByTestId('fbar-lock').tap();
  await expect.poll(async () => (await stored(page))[0].locked).toBe(true);
  await expect(page.getByTestId('fbar-remove')).toBeDisabled();
  await page.getByTestId('fbar-lock').tap();
  await page.getByTestId('fbar-more').tap();
  const menu = page.getByTestId('drawing-context-menu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await page.getByTestId('fbar-remove').tap();
  await expect.poll(async () => (await stored(page)).length).toBe(0);
  await expect(page.getByTestId('phone-bottom').getByTestId('workspace-toolbar')).toBeVisible();
});

for (const lang of ['de', 'en'] as const) {
  test.describe(lang, () => {
    test.use({ appLocale: lang });
    test(`Die Leiste hat in ${lang} Platz (360 × 740)`, TAG, async ({ page, worker }) => {
      void worker;
      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto(URL);
      await drawLine(page, lang);
      expect(await unreachable(bar(page))).toEqual([]);
    });
  });
}

test('Geri al und Yinele stehen in der Leiste; Tippen hält die Auswahl und öffnet kein Kreuz; beim Ziehen verschwindet die Leiste', TAG, async ({ page, worker }) => {
  void worker;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL);
  await chartReady(page);
  await magnetOff(page);
  await drawLine(page);
  const c = await box(page.getByTestId('analysis-chart'));
  const mid = { x: c.x + 95, y: c.y + c.height * 0.35 };
  const width1 = async () => (await stored(page))[0].style.width;
  const before = await width1();
  await expect(page.getByTestId('fbar-redo')).toBeDisabled();
  await page.getByTestId('fbar-width').tap();
  await page.getByTestId('fbar-pop-width').getByRole('button').last().tap();
  await expect.poll(width1).not.toBe(before);
  await page.getByTestId('fbar-width').tap();
  await page.getByTestId('fbar-undo').tap();
  await expect.poll(width1).toBe(before);
  // Wie im Web lädt „Geri al“ die Zeichnungen neu und hebt die Auswahl auf
  await page.waitForTimeout(600);
  if (!(await bar(page).isVisible())) await page.touchscreen.tap(mid.x, mid.y);
  await expect(bar(page)).toBeVisible();
  await page.getByTestId('fbar-lock').tap();
  await page.getByTestId('fbar-lock').tap();
  await expect(bar(page)).toBeVisible();
  await expect(page.getByTestId('phone-crosshair-row')).toHaveCount(0);
  await page.waitForTimeout(600);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
  await touch('touchStart', mid.x, mid.y);
  for (let i = 1; i <= 5; i++) await touch('touchMove', mid.x + i * 10, mid.y + i * 8);
  await expect(bar(page)).toBeHidden();
  await touch('touchEnd');
  await expect(bar(page)).toBeVisible();
  await expect(page.getByTestId('phone-crosshair-row')).toHaveCount(0);
});

for (const lang of ['tr', 'en', 'de'] as const) test.describe(`Leiste für Text und Rechteck ${lang}`, () => {
  test.use({ appLocale: lang });
  for (const [width, height] of SIZES) for (const [group, tool] of [['textMenu', 'text'], ['shapesMenu', 'rectangle']] as const) {
    test(`${width} × ${height} ${lang} ${tool}: alle Knöpfe passen, mit und ohne Tasten`, TAG, async ({ page, worker }) => {
      void worker;
      await page.setViewportSize({ width, height });
      await page.goto(URL);
      await chartReady(page);
      await hideFormationDrawings(page);
      await magnetOff(page, lang);
      await page.getByRole('button', { name: msg(`cw.rail.${group}`, undefined, lang), exact: true }).tap();
      await page.getByTestId(`tool-${tool}`).tap();
      const c = await box(page.getByTestId('analysis-chart'));
      const a = { x: c.x + 60, y: c.y + c.height * 0.3 }, b = { x: c.x + 140, y: c.y + c.height * 0.5 };
      await page.touchscreen.tap(a.x, a.y);
      if (tool === 'rectangle') await page.touchscreen.tap(b.x, b.y);
      else {
        await page.getByRole('dialog').locator('textarea').fill('Not');
        await page.getByRole('dialog').getByRole('button').last().tap();
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      await expect.poll(async () => (await stored(page)).length).toBe(1);
      await page.waitForTimeout(600);
      // Der Text steht neben seinem Punkt: die Stelle hängt von der Schrift ab
      for (const [dx, dy] of tool === 'text' ? [[8, 0], [8, 8], [16, 10], [4, -6], [24, 6]] : [[0, (b.y - a.y) / 2]]) {
        if (await bar(page).isVisible()) break;
        await page.touchscreen.tap(a.x + dx, a.y + dy);
        await page.waitForTimeout(500);
      }
      await expect(bar(page)).toBeVisible();
      expect(await unreachable(bar(page))).toEqual([]);
      await page.getByTestId('phone-toggle').tap();
      await expect(page.getByTestId('phone-bottom')).toBeHidden();
      expect(await unreachable(bar(page))).toEqual([]);
    });
  }
});

test('Nach einem Tipp öffnet sich kein Hinweis an der Stelle, unter der etwas Neues erscheint', TAG, async ({ page, worker }) => {
  void worker;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL);
  await chartReady(page);
  await magnetOff(page);
  await drawLine(page);
  const quiet = async (step: string) => { await page.waitForTimeout(1500); await expect(page.getByRole('tooltip'), step).toHaveCount(0); };
  await quiet('nach dem Wählen');
  await page.getByTestId('fbar-more').tap();
  await quiet('Blatt „Daha fazla“');
  await page.getByTestId('phone-sheet-close').last().tap();
  await quiet('Blatt zu');
  await page.locator('[data-system-row="rsi"] button').tap();
  await quiet('RSI-Menü');
});
