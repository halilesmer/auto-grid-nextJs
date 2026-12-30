/**
 * Formasyon çizgilerini seçmek (1230-A1.2), menüyü sürüklemek (A1.3) ve adların eksendeki fiyata bağlanması (A1.1).
 * FRM-97 Seçici menüde ve grafik ayarlarında · FRM-98 Giriş, Stop, Hedef adı eksende · UI-43 sürüklenen menü
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { groupZones, makeZone } from '../fixtures/data';
import { chartInteractive } from '../fixtures/chart-ready';
import { msg } from '../fixtures/i18n';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const FORMING = { file: 'gar-buy-h4-01', now: 1761192000, form: 'ABCD' };
/** Butterfly, açık işlem: giriş, stop ve iki hedef (formation-d-arrow.spec.ts, „done“) */
const OPEN_TRADE = { file: 'but-sell-h4-01', now: Date.UTC(2026, 1, 19, 8) / 1000, form: 'BUT' };

async function openPage(page: Page, worker: MockWorker, { file, now, form } = FORMING) {
  const path = `e2e/fixtures/formation/${file}.json`;
  const { bars } = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = bars.filter((b) => b.time + 14400 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  await seedFixtureTrend(page, trendOf(bars), true);
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=${form}`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await chartInteractive(page);
}
const overlay = (page: Page) => page.getByTestId('formation-overlay');
const legs = (page: Page) => overlay(page).locator('line[data-role="zigzag"]');
const menu = (page: Page) => page.getByTestId('line-menu');
const picker = (page: Page) => menu(page).getByTestId('formation-line-picker');
const chip = (page: Page, id: string) => picker(page).locator(`[data-testid="line-chip"][data-line="${id}"]`);

/** Menüyü bir çizginin üstünde açar; fare odağı kaydırmasın diye olayla */
async function openMenu(page: Page, at = { x: 420, y: 220 }) {
  await overlay(page).locator('[data-testid="line-hit"]').first().evaluate((el, p) => {
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, button: 2 }));
  }, at);
  await expect(menu(page)).toBeVisible();
}
async function openPicker(page: Page) {
  await openMenu(page);
  await menu(page).getByTestId('formation-lines-open').click();
  await expect(picker(page)).toBeVisible();
}

test('Menüden bir çizgi kapatılır: çizgi gider, sayı düşer, kayıt yalnız bu formasyona yazılır, „Hepsini göster“ geri getirir', { tag: '@FRM-97' }, async ({ page, worker }) => {
  await openPage(page, worker);
  await expect(legs(page).first()).toBeAttached();
  await openPicker(page);
  await expect(chip(page, 'legs')).toHaveAttribute('aria-checked', 'true');
  // Sayı yalnız grubun bir kısmı kapalıyken yazar (1230-A2.1)
  const count = picker(page).locator('[data-group="shape"]').getByTestId('line-count');
  await expect(count).toHaveCount(0);
  await chip(page, 'legs').click();
  await expect(count).toHaveText('1/2');
  await expect(chip(page, 'legs')).toHaveAttribute('aria-checked', 'false');
  await expect(legs(page)).toHaveCount(0);
  await expect(picker(page).locator('[data-group="shape"]').getByRole('menuitemcheckbox').first()).toHaveAttribute('aria-checked', 'mixed');
  await expect.poll(() => (worker.userPrefs.admin?.formation_style as { hidden?: unknown } | undefined)?.hidden).toEqual({ ABCD: ['legs'] });
  await menu(page).getByRole('menuitem', { name: msg('formation.lines.showAll'), exact: true }).click();
  await expect(legs(page).first()).toBeAttached();
  await expect(menu(page)).toBeVisible();
  await expect(picker(page).getByTestId('line-count')).toHaveCount(0);
});

test('Grup satırı hepsini birden kapatır; „Yalnız işlem kalsın“ formasyonun çizgilerini gizler; Geri önceki menüye döner', { tag: '@FRM-97' }, async ({ page, worker }) => {
  await openPage(page, worker);
  await openPicker(page);
  const shape = picker(page).locator('[data-group="shape"]').getByRole('menuitemcheckbox').first();
  await shape.click();
  await expect(shape).toHaveAttribute('aria-checked', 'false');
  await expect(picker(page).locator('[data-group="shape"]').getByTestId('line-count')).toHaveCount(0);
  await expect(legs(page)).toHaveCount(0);
  await menu(page).getByRole('menuitem', { name: msg('formation.lines.tradeOnly'), exact: true }).click();
  await expect(overlay(page).locator('line[data-role="ratio"], line[data-role="target"], rect[data-role="zone"]')).toHaveCount(0);
  await expect(chip(page, 'stop')).toHaveAttribute('aria-checked', 'true');
  await menu(page).getByRole('menuitem', { name: msg('formation.lines.back'), exact: true }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(menu(page).getByTestId('formation-lines-open')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
});

test('Bilgi ikonu grubun bütün çizgilerini açıklar, çizginin üstünde yalnız kendi açıklaması çıkar', { tag: '@FRM-97' }, async ({ page, worker }) => {
  await openPage(page, worker);
  await openPicker(page);
  const zones = picker(page).locator('[data-group="levels"]');
  await zones.getByTestId('field-hint').hover();
  const info = page.getByTestId('line-group-info').filter({ visible: true }).first();
  await expect(info).toContainText(msg('formation.lines.group.levels.hint'));
  await expect(info).toContainText(msg('formation.lines.about.levelOne'));
  await expect(info).toContainText(msg('formation.lines.about.bigTarget'));
  const box = (await info.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await chip(page, 'AB0.382').hover();
  await expect(page.getByText(msg('formation.lines.about.ABCD.AB0.382')).filter({ visible: true }).first()).toBeVisible();
});

test('Grafik ayarları: formasyon seçilir, çizgi kapanır; Vazgeç geri alır, arama çizgiyi bulur', { tag: '@FRM-97' }, async ({ page, worker }) => {
  await openPage(page, worker);
  await page.getByTestId('workspace-settings').click();
  const dialog = page.getByTestId('chart-workspace-settings');
  await dialog.getByRole('button', { name: msg('cw.overlays'), exact: true }).click();
  const block = dialog.getByTestId('formation-lines-block');
  await expect(block.getByTestId('formation-line-picker')).toHaveAttribute('data-form', 'ABCD');
  await block.locator('[data-line="legs"]').click();
  await expect(legs(page)).toHaveCount(0);
  await block.getByRole('button', { name: msg('formation.form.GAR'), exact: true }).click();
  await expect(block.locator('[data-line="legs"]')).toHaveAttribute('aria-checked', 'true');
  await dialog.getByRole('button', { name: msg('cw.cancel'), exact: true }).click();
  await expect(legs(page).first()).toBeAttached();
});

test('Menü üst satırından sürüklenir, içi değişince yerinde kalır, ekrandan çıkmaz, yeniden açılınca tıklanan yerdedir', { tag: '@UI-43' }, async ({ page, worker }) => {
  await openPage(page, worker);
  await openMenu(page);
  const start = (await menu(page).boundingBox())!;
  const head = (await menu(page).getByTestId('menu-handle').boundingBox())!;
  const grab = { x: head.x + head.width - 12, y: head.y + head.height / 2 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 180, grab.y + 60, { steps: 5 });
  await page.mouse.up();
  const moved = (await menu(page).boundingBox())!;
  expect(moved.x - start.x).toBeCloseTo(180, 0);
  await menu(page).getByTestId('formation-lines-open').click();
  await expect(picker(page)).toBeVisible();
  expect((await menu(page).boundingBox())!.x).toBeCloseTo(moved.x, 0);
  // Tutamakta ok tuşları taşır, Home geri koyar
  await menu(page).locator('[data-window-grip]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await menu(page).boundingBox())!.x).toBeCloseTo(moved.x - 16, 0);
  await page.keyboard.press('Home');
  await expect.poll(async () => (await menu(page).boundingBox())!.x).toBeCloseTo(start.x, 0);
  // Ekranın dışına çekilemez
  const at = (await menu(page).getByTestId('menu-handle').boundingBox())!;
  await page.mouse.move(at.x + at.width - 12, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(-300, -300, { steps: 4 });
  await page.mouse.up();
  const edge = (await menu(page).boundingBox())!;
  expect(edge.x).toBeGreaterThanOrEqual(0);
  expect(edge.y).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Escape');
  await openMenu(page);
  expect((await menu(page).boundingBox())!.x).toBeCloseTo(start.x, 0);
});

test('Giriş, Stop ve Hedef adı eksendeki fiyatla birlikte gelir: çizimde yazısı yok, çizgiler ad sütunundan önce biter', { tag: '@FRM-98' }, async ({ page, worker }) => {
  await openPage(page, worker, OPEN_TRADE);
  const root = page.locator('[data-axis-names]').first();
  await expect(root).toHaveAttribute('data-axis-levels', /entry:[\d.]+\|stop:[\d.]+\|target:[\d.]+\|target:[\d.]+/);
  const names = (['entry', 'stop', 'target1', 'target2'] as const).map((k) => msg(`formation.draw.${k}`));
  await expect(root).toHaveAttribute('data-axis-names', names.join('|'));
  const texts = await overlay(page).locator('text').allTextContents();
  for (const name of names) expect(texts).not.toContain(name);
  const draw = Number(await root.getAttribute('data-draw-width'));
  const ends = await overlay(page).locator('line[data-role="ratio"], line[data-role="stop"], line[data-role="takeProfit"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('x2'))));
  expect(ends.length).toBeGreaterThan(0);
  for (const x of ends) expect(x).toBeLessThanOrEqual(draw);
  if (process.env.SHOT_OUT) await page.screenshot({ path: `${process.env.SHOT_OUT}/axis-names.png` });
});

test('Giriş ve stop çizgisi kapalıyken ad ve fiyat eksende kalır', { tag: '@FRM-98' }, async ({ page, worker }) => {
  await openPage(page, worker, OPEN_TRADE);
  const root = page.locator('[data-axis-names]').first();
  const before = await root.getAttribute('data-axis-names');
  await openPicker(page);
  for (const id of ['entry', 'stop', 'targets']) await chip(page, id).click();
  await expect(chip(page, 'targets')).toHaveAttribute('aria-checked', 'false');
  await expect(root).toHaveAttribute('data-axis-names', before!);
  if (process.env.SHOT_OUT) await page.screenshot({ path: `${process.env.SHOT_OUT}/picker.png` });
});
