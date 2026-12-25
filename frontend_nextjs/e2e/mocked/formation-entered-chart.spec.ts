/**
 * "İşleme girdim", Stufe 2 (1216-A9, FRM-78): Kennzeichnen aus der Karte des Eintrittsetiketts im Chart. Dieselbe Fixture wie formation-entered.spec.ts
 * (synthetische Gartley, Kauf, Einstieg ≈ 106,417; die Karte des D-Pfeils trägt den Stand).
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { chartReady } from '../fixtures/chart-ready';
import { msg } from '../fixtures/i18n';
import { seedFixtureTrend } from '../fixtures/formation-trend';
import { H4, zig, type Row } from '../fixtures/formation-rows';
import { openCardTab } from '../fixtures/card';

test.beforeEach(({ page }) => seedFixtureTrend(page));

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`;
const T0 = 1_760_000_000 - (1_760_000_000 % H4);
const GAR = zig([100, 130, 111.46, 122.92, 106.41], [18, 4, 4, 4], 3);
const OPEN: Row[] = [[107.5, 108.5, 106.7, 107.5]];

async function show(page: Page, worker: MockWorker) {
  const rows = [...GAR, ...OPEN].map((r, i) => [T0 + i * H4, r[0], r[1], r[2], r[3]]);
  const now = T0 + rows.length * H4;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, 107, 107, 107, 107]] };
  worker.state.ratesLive = { M15: now - 900 };
  await page.goto(URL);
  await chartReady(page);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await openCardTab(page, 'conditions');
  await expect(page.getByTestId('entered-pill')).toBeVisible();
}

const marks = (worker: MockWorker) => worker.state.enteredTrades.admin ?? [];
const tagCard = (page: Page) => page.getByTestId('formation-d-tag-pill');
// Die Eingangslinie eines eingegangenen Handels ist die Linie der Rolle „entry“ der Zeichnung (das Niveau des D-Pfeils gibt es nur vor dem Einstieg)
const level = (page: Page) => page.locator('[data-testid="formation-overlay"] line[data-role="entry"]').first();
const menu = (page: Page) => page.getByTestId('entered-menu');

test('Klick auf die Karte öffnet das Menü; „İşleme girdim“ schreibt ein Kennzeichen (source chart), Linie wird dick und dunkel, die Karte trägt „işlemdesiniz“', { tag: '@FRM-78' }, async ({ page, worker }) => {
  await show(page, worker);
  await expect(level(page)).not.toHaveAttribute('data-marked', 'true');
  await expect(tagCard(page)).toHaveAttribute('data-clickable', 'true');
  await tagCard(page).click();
  await expect(menu(page).getByRole('menuitem')).toHaveCount(2);
  await expect(menu(page).getByRole('menuitem', { name: msg('entered.menu.conditions') })).toBeVisible();
  const before = Number(await level(page).getAttribute('data-width'));
  await menu(page).getByRole('menuitem', { name: msg('entered.menu.enter') }).click();
  await expect.poll(() => marks(worker).length).toBe(1);
  expect(marks(worker)[0]).toMatchObject({ kind: 'trade', state: 'entered', source: 'chart', symbol: 'EURUSD', form: 'GAR' });
  await expect(level(page)).toHaveAttribute('data-marked', 'true');
  expect(Number(await level(page).getAttribute('data-width'))).toBeGreaterThan(before);
  await expect(page.getByTestId('formation-d-tag')).toHaveAttribute('data-main', msg('entered.tag.in'));
  // ein Schlüssel: die Pille der Karte zeigt dasselbe Kennzeichen, die Liste hat genau eine Zeile
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'in');
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-row')).toHaveCount(1);
});

test('Kennzeichen aus der Karte und aus dem Chart sind dieselbe Zeile; die Karte im Chart zeigt sie sofort', { tag: '@FRM-78' }, async ({ page, worker }) => {
  await show(page, worker);
  await page.getByTestId('entered-pill').click();
  await page.getByTestId('entered-balloon').getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(1);
  const key = marks(worker)[0].key;
  expect(marks(worker)[0].source).toBe('card');
  await expect(level(page)).toHaveAttribute('data-marked', 'true');
  // aus dem Chart: das Menü zeigt jetzt die Ausstiege derselben Zeile; „Yanlış işaretledim“ löscht sie nach der Bestätigung
  await tagCard(page).click();
  await expect(menu(page).getByRole('menuitem', { name: msg('entered.exit') })).toBeVisible();
  await menu(page).getByRole('menuitem', { name: msg('entered.wrong') }).click();
  await expect(menu(page).getByTestId('entered-balloon-title')).toHaveText(msg('entered.confirm.title'));
  expect(marks(worker)).toHaveLength(1);
  expect(marks(worker)[0].key).toBe(key);
  await menu(page).getByRole('menuitem', { name: msg('entered.confirm.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(0);
  await expect(level(page)).not.toHaveAttribute('data-marked', 'true');
  await expect(page.getByTestId('formation-d-tag')).not.toHaveAttribute('data-main', msg('entered.tag.in'));
});

test('Ziehen der Karte öffnet kein Menü; „Koşulları göster“ zeigt die Bedingungen der Karte', { tag: '@FRM-78' }, async ({ page, worker }) => {
  await show(page, worker);
  const box = (await tagCard(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  await expect(menu(page)).toHaveCount(0);
  await openCardTab(page, 'entered');
  await tagCard(page).click();
  await menu(page).getByRole('menuitem', { name: msg('entered.menu.conditions') }).click();
  await expect(page.getByTestId('candidate-item').first()).toBeVisible();
  expect(marks(worker)).toHaveLength(0);
});

test('Treffer: das Menü (Eingang und Ausstieg) bleibt im Zeichenbereich des Chart; die Trefferfläche deckt die ganze Karte (1440 und 2560 px)', { tag: '@FRM-78' }, async ({ page, worker }) => {
  for (const [w, h] of [[1440, 900], [2560, 1440]] as const) {
    worker.state.enteredTrades.admin = [];
    await page.setViewportSize({ width: w, height: h });
    await show(page, worker);
    // erst das Menü vor dem Kennzeichen (İşleme girdim), dann nach dem Kennzeichen (Ausstiege)
    for (const marked of [false, true]) {
      if (marked) {
        await tagCard(page).click();
        await menu(page).getByRole('menuitem', { name: msg('entered.menu.enter') }).click();
        await expect(level(page)).toHaveAttribute('data-marked', 'true');
      }
      const box = (await tagCard(page).boundingBox())!;
      // jede Ecke der Karte (innen) öffnet das Menü
      for (const [fx, fy] of [[0.08, 0.15], [0.92, 0.85]]) {
        await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
        await expect(menu(page)).toBeVisible();
        const m = (await menu(page).boundingBox())!;
        // das Menü bleibt im Zeichenbereich des Charts: nicht über der Preisachse und nicht über der Karte rechts
        const area = (await page.getByTestId('formation-overlay').boundingBox())!;
        expect(m.x + m.width).toBeLessThanOrEqual(area.x + area.width + 0.5);
        expect(m.y + m.height).toBeLessThanOrEqual(area.y + area.height + 0.5);
        expect(m.x).toBeGreaterThanOrEqual(area.x - 0.5);
        expect(m.y + m.height).toBeLessThanOrEqual(h);
        await page.keyboard.press('Escape');
        await expect(menu(page)).toHaveCount(0);
      }
    }
  }
});

test('Telefon: die Frage steht vollständig in der Überschrift des Blatts, auf Deutsch auch', { tag: '@UI-39' }, async ({ page, worker }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await show(page, worker);
  await page.getByTestId('entered-pill').click();
  await page.getByTestId('entered-balloon').getByRole('menuitem', { name: msg('entered.ask.yes') }).click();
  await expect.poll(() => marks(worker).length).toBe(1);
  await page.getByTestId('entered-pill').click();
  await page.getByTestId('entered-balloon').getByRole('menuitem', { name: msg('entered.wrong') }).click();
  const title = page.getByTestId('entered-balloon-title');
  await expect(title).toHaveText(msg('entered.confirm.title'));
  // auch ein langer Fragetext wird umbrochen, nicht mit „…“ abgeschnitten
  const clipped = await title.evaluate((el) => {
    el.textContent = 'Haben Sie an diesem Einstieg eine Order gesetzt? Haben Sie an diesem Einstieg eine Order gesetzt?';
    const box = el.parentElement!;
    return box.scrollWidth > box.clientWidth + 1 || getComputedStyle(box).textOverflow === 'ellipsis';
  });
  expect(clipped).toBe(false);
});
