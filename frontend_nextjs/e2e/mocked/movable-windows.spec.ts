/**
 * UI-32 Taşınabilir pencereler (plan 1201-A2): her pencere boş yerinden sürüklenir, konum bu tarayıcıda hatırlanır,
 * başlık her zaman ekranda kalır, soru pencereleri açan pencerenin ortasında açılır, her „varsayılana dön“ önce sorar.
 */
import type { Locator, Page } from '@playwright/test';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, expect, test } from '../fixtures/test';

const FREE = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=last7`;
const VIEW = { width: 1440, height: 900 };

async function openSettings(page: Page) {
  await page.setViewportSize(VIEW);
  await page.goto(FREE);
  await page.getByTestId('workspace-settings').click();
  const dialog = page.getByTestId('chart-workspace-settings');
  await expect(dialog).toBeVisible();
  return page.getByRole('dialog').first();
}

/** Açılış animasyonu (ölçek 0,97 → 1) bitmeden ölçülen kutu birkaç piksel kayar: kutu iki okumada aynı olana kadar beklenir. */
const boxOf = async (l: Locator) => {
  let prev = await l.boundingBox();
  for (let i = 0; i < 40; i++) {
    await l.page().waitForTimeout(50);
    const cur = await l.boundingBox();
    if (prev && cur && prev.x === cur.x && prev.y === cur.y && prev.width === cur.width && prev.height === cur.height) return cur;
    prev = cur;
  }
  return prev!;
};

/** Pencerenin kenar boşluğundaki (içerik olmayan) bir nokta: sol kenardan 6 px, ortada. */
async function emptySpot(dialog: Locator) {
  const b = await boxOf(dialog);
  return { x: b.x + 6, y: b.y + b.height / 2 };
}

async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}

test('Boş yerden sürükleme pencereyi taşır, düğmeden sürükleme taşımaz', { tag: '@UI-32' }, async ({ page, worker }) => {
  void worker;
  const dialog = await openSettings(page);
  const start = await boxOf(dialog);
  const button = dialog.locator('button:not([aria-label])').first();
  const bb = await boxOf(button);
  await dragBy(page, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }, 120, 60);
  expect(await boxOf(dialog)).toEqual(start);

  await dragBy(page, await emptySpot(dialog), 120, 60);
  const moved = await boxOf(dialog);
  expect(Math.abs(moved.x - (start.x + 120))).toBeLessThanOrEqual(2);
  expect(Math.abs(moved.y - (start.y + 60))).toBeLessThanOrEqual(2);
  await expect(dialog).toBeVisible();
});

test('Konum yenilemeden sonra aynı kalır; kayıt pencere kimliğiyle tutulur', { tag: '@UI-32' }, async ({ page, worker }) => {
  void worker;
  const dialog = await openSettings(page);
  const start = await boxOf(dialog);
  await dragBy(page, await emptySpot(dialog), -150, 40);
  const moved = await boxOf(dialog);
  expect(Math.abs(moved.x - (start.x - 150))).toBeLessThanOrEqual(2);
  const stored = await page.evaluate(() => localStorage.getItem('grid-robot-window-positions'));
  expect(stored).toContain('chart-settings');

  const saved = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
  await page.addInitScript(json => { for (const [k, v] of Object.entries(JSON.parse(json) as Record<string, string>)) localStorage.setItem(k, v); }, saved);
  await page.reload();
  await page.getByTestId('workspace-settings').click();
  const again = await boxOf(page.getByRole('dialog').first());
  expect(Math.abs(again.x - moved.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(again.y - moved.y)).toBeLessThanOrEqual(2);
});

test('Başlık ekranda kalır: sağa/aşağıya ve sola atılan pencere en az 140 piksel gösterir', { tag: '@UI-32' }, async ({ page, worker }) => {
  void worker;
  const dialog = await openSettings(page);
  await dragBy(page, await emptySpot(dialog), 900, 700);
  const header = dialog.locator('[data-window-header]');
  let b = await boxOf(dialog);
  let h = await boxOf(header);
  expect(b.x).toBeLessThanOrEqual(VIEW.width - 140 + 1);
  expect(h.y + h.height).toBeLessThanOrEqual(VIEW.height + 1);
  await dragBy(page, { x: b.x + 6, y: Math.min(b.y + b.height / 2, VIEW.height - 20) }, -3000, -3000);
  b = await boxOf(dialog);
  h = await boxOf(header);
  expect(b.x + b.width).toBeGreaterThanOrEqual(140 - 1);
  expect(b.y).toBeGreaterThanOrEqual(-1);
  expect(h.y).toBeGreaterThanOrEqual(-1);
});

test('Başlığa çift tık ortalar ve kaydı siler; tutamak oklarla hareket eder, Home ortalar', { tag: '@UI-32' }, async ({ page, worker }) => {
  void worker;
  const dialog = await openSettings(page);
  const start = await boxOf(dialog);
  await dragBy(page, await emptySpot(dialog), 100, 80);
  await dialog.getByRole('heading').first().dblclick();
  const centered = await boxOf(dialog);
  expect(Math.abs(centered.x - start.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(centered.y - start.y)).toBeLessThanOrEqual(2);
  expect(await page.evaluate(() => localStorage.getItem('grid-robot-window-positions') ?? '{}')).not.toContain('chart-settings');

  const grip = dialog.getByRole('button', { name: msg('ui.window.move'), exact: true });
  await grip.focus();
  await page.keyboard.press('ArrowRight');
  expect(Math.round((await boxOf(dialog)).x - start.x)).toBe(16);
  await page.keyboard.press('Shift+ArrowDown');
  expect(Math.round((await boxOf(dialog)).y - start.y)).toBe(64);
  await page.keyboard.press('Home');
  const home = await boxOf(dialog);
  expect(Math.abs(home.x - start.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(home.y - start.y)).toBeLessThanOrEqual(1);
});

test('Dışarıda bırakılan sürükleme pencereyi kapatmaz; dışarı tıklama kapatır', { tag: '@UI-32' }, async ({ page, worker }) => {
  void worker;
  const dialog = await openSettings(page);
  const from = await emptySpot(dialog);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(5, 5, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByRole('dialog').first()).toBeVisible();
  await page.mouse.click(2, VIEW.height - 2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Sıfırlama sorusu açan pencerenin ortasında ve tamamen ekranda açılır; Vazgeç hiçbir şeyi değiştirmez', { tag: '@UI-32' }, async ({ page, worker }) => {
  void worker;
  const dialog = await openSettings(page);
  const menu = dialog.getByRole('button', { name: msg('cw.template'), exact: true });
  await dragBy(page, await emptySpot(dialog), 280, 0);
  const parent = await boxOf(dialog);
  await menu.click();
  await dialog.getByRole('button', { name: msg('cw.reset'), exact: true }).click();

  const question = page.getByRole('dialog').filter({ hasText: msg('reset.confirm.title') });
  await expect(question).toBeVisible();
  const q = await boxOf(question);
  expect(Math.abs(q.x + q.width / 2 - (parent.x + parent.width / 2))).toBeLessThanOrEqual(2 + Math.max(0, q.x < 0 ? -q.x : 0) + Math.max(0, q.x + q.width - VIEW.width));
  expect(q.x).toBeGreaterThanOrEqual(-1);
  expect(q.x + q.width).toBeLessThanOrEqual(VIEW.width + 1);
  expect(q.y).toBeGreaterThanOrEqual(-1);
  expect(q.y + q.height).toBeLessThanOrEqual(VIEW.height + 1);

  await question.getByRole('button', { name: msg('reset.confirm.cancel'), exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(await boxOf(dialog)).toEqual(parent);
  expect(await page.evaluate(() => localStorage.getItem('grid-robot-window-positions'))).toContain('chart-settings');
});

test('Araç çubuğunu sıfırla da önce sorar; onaylayınca uygulanır', { tag: '@UI-32' }, async ({ page, worker }) => {
  void worker;
  await page.setViewportSize(VIEW);
  await page.goto(FREE);
  await expect(page.getByTestId('workspace-toolbar')).toBeVisible();
  // Bir grubu serbest alana taşı: yerleşim artık otomatik değildir, sıfırlama düğmesi açılır
  await page.getByTestId('dock-handle-edit').click();
  await page.getByTestId('dock-move-free').click();
  await page.getByTestId('workspace-settings').click();
  const reset = page.getByTestId('settings-toolbar-reset');
  await expect(reset).toBeEnabled();
  await reset.click();
  const question = page.getByRole('dialog').filter({ hasText: msg('reset.confirm.title') });
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: msg('reset.confirm.ok'), exact: true }).click();
  await expect(reset).toBeDisabled();
});
