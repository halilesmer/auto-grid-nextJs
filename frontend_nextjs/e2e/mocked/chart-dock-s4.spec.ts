import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { fixtureTrend, seedFixtureTrend } from '../fixtures/formation-trend';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';

// Serbest paket yerleşimi, S4: ürün ve aksiyon paketleri, hesap çapası (UI-17, plan 1106-A1 ve karar 1106-A4.1). Tek grafik (1107-A21, U4-4a): mod paketi yok;
// üç adres (form=, zone=, symbol=) aynı sayfayı açar, testler eski bağlantıların hepsinde çalışır.
const FORMATION = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`;
const SETUP = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tf=H1`;
const FREE = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`;
const STATS = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tab=stats`;
const storageKey = 'grid-robot-chart-workspaces-v1';
test.setTimeout(60_000);
test.use({ viewport: { width: 1440, height: 900 } });
test.beforeEach(({ page, worker }) => {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  return seedFixtureTrend(page, fixtureTrend('gar-buy-h4-01'));
});

const pkg = (page: Page, id: string) => page.locator(`[data-dock-pkg="${id}"]`);
const handle = (page: Page, id: string) => page.getByTestId(`dock-handle-${id}`);
const row = (page: Page, zone: 'row1' | 'row2' | 'bottom') => page.getByTestId(`dock-row-${zone}`);
const stored = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').dockLayout ?? null, storageKey);
const wrapOrder = (page: Page, zone: 'row1' | 'row2') => row(page, zone).locator('> [data-dock-wrap]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.dockWrap));
async function go(page: Page, url: string) {
  await page.goto(url);
  await expect(row(page, 'row1')).toBeVisible();
  await expect(pkg(page, 'symbol')).toBeVisible();
}
const noScroll = async (page: Page, width: number) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
/** Satır 1 tek satır: bütün paket kutularının dikey merkezi aynı çizgide (iki satıra kırılsa merkezler ayrılırdı) ve satır en çok bir yüksek kontrol kadar yüksek */
const singleLine = async (page: Page) => {
  const centers = await row(page, 'row1').locator('> [data-dock-wrap]').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }));
  expect(centers.length).toBeGreaterThan(2);
  expect(Math.max(...centers) - Math.min(...centers), 'Satır 1 merkezleri').toBeLessThanOrEqual(4);
  expect(await row(page, 'row1').evaluate(e => e.getBoundingClientRect().height)).toBeLessThan(52);
};

test('(a) Ürün paketini Satır 1\'de aksiyonların sağına sürükle, yeniden yükle: yer korunur', { tag: '@UI-17' }, async ({ page }) => {
  await go(page, FORMATION);
  expect(await wrapOrder(page, 'row1')).toEqual(['symbol', 'account', 'actions']);
  const start = (await handle(page, 'symbol').boundingBox())!;
  const r1 = (await row(page, 'row1').boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + 30, start.y + 4, { steps: 5 });
  await page.mouse.move(r1.x + r1.width - 6, r1.y + r1.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await stored(page))?.row1).toEqual(['account', 'actions', 'symbol']);
  expect(await wrapOrder(page, 'row1')).toEqual(['account', 'actions', 'symbol']);
  await page.reload();
  await expect(pkg(page, 'symbol')).toBeVisible();
  // Yeniden yüklemeden sonra kutular önce eklenme sırasıyla durur; yerleştirme bir kare sonra sıralar (aynı kesin sıra, yalnız bekleyerek)
  await expect.poll(() => wrapOrder(page, 'row1')).toEqual(['account', 'actions', 'symbol']);
});

for (const [name, url] of [['Formation', FORMATION], ['Setup', SETUP], ['Frei', FREE]] as const) {
  test(`(b) ${name}: hesap çapasında tutamaç ve menü yok, 720 px'te görünür; Satır 1 tek satır`, { tag: '@UI-17' }, async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 800 });
    await go(page, url);
    const anchor = page.getByTestId('dock-account');
    await expect(anchor).toBeVisible();
    await expect(page.getByTestId('dock-handle-account')).toHaveCount(0);
    await expect(row(page, 'row1').getByRole('combobox', { name: msg('account.select.aria') })).toBeVisible();
    expect(await wrapOrder(page, 'row1')).toContain('account');
    await singleLine(page);
    await noScroll(page, 720);
    // Hesap ok menüsüne girmez: ok menüsü bulunan hiçbir paket hesabı barındırmaz
    for (const more of await page.getByTestId('dock-more').all()) {
      if (!(await more.isVisible())) continue;
      await more.click();
      await expect(page.getByTestId('dock-more-menu').getByRole('combobox', { name: msg('account.select.aria') })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
  });
}

test('(c) Dar pencerede aksiyonlar ok menüsünde; menüdeki düğme ipucu taşır ve çalışır', { tag: '@UI-17' }, async ({ page }) => {
  // 640 px: paket düzeninin en dar penceresi (UI-39: altında telefon çerçevesi)
  // Zil ve Koşullar düğmesi satırdan çıktı (UI-40): üç paket artık sığar; satırı Düzen paketi doldurur
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ version: 1, dockLayout: { row1: ['symbol', 'account', 'actions', 'edit'], row2: ['timeframes', 'formations'], bottom: ['view', 'indicators', 'window'], free: {}, pos: {} } })), storageKey);
  await page.setViewportSize({ width: 640, height: 800 });
  await go(page, FORMATION);
  await expect(pkg(page, 'actions')).toBeVisible();
  const more = pkg(page, 'actions').getByTestId('dock-more');
  await expect(more).toBeVisible();
  await singleLine(page);
  await noScroll(page, 640);
  await more.click();
  const menu = page.getByTestId('dock-more-menu');
  await expect(menu).toBeVisible();
  const first = menu.locator('button:visible').first();
  await first.hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await first.click();
  // Tıklama ya menüyü kapatır ya da düğmenin kendi paneli açılır
  await expect.poll(async () => (await menu.count()) === 0 || (await first.getAttribute('aria-expanded')) === 'true').toBe(true);
});

test('(d) Yerleşim bağlantıdan bağımsız: zaman dilimleri alt çubuğa taşınınca her bağlantıda orada, formasyonlar paketi de hep var; varsayılan Satır 2\'de', { tag: '@UI-17' }, async ({ page, worker }) => {
  await go(page, FORMATION);
  await expect(row(page, 'row2').locator('[data-dock-pkg="timeframes"]')).toBeVisible();
  // Zaman dilimlerini alt çubuğa taşı; Setup bağlantısında da orada durur
  await handle(page, 'timeframes').click();
  await page.getByTestId('dock-move-bottom').click();
  await expect.poll(async () => (await stored(page))?.bottom).toContain('timeframes');
  const formationStored = await stored(page);
  await go(page, SETUP);
  await expect(row(page, 'bottom').locator('[data-dock-pkg="timeframes"]').getByTestId('timeframe-select')).toBeVisible();
  // Tek grafik: formasyon paketi (Formations) Setup bağlantısında da var
  await expect(pkg(page, 'formations')).toHaveCount(1);
  expect(await stored(page)).toEqual(formationStored);
  await go(page, FORMATION);
  await expect(row(page, 'bottom').locator('[data-dock-pkg="timeframes"]')).toBeVisible();
  expect(await stored(page)).toEqual(formationStored);
  // Varsayılan Setup: zaman dilimleri Satır 2'de
  // S7: the dock layout is a user preference. A fresh start needs an empty cache and no value on the worker.
  delete worker.userPrefs.admin?.chart_dock;
  await page.evaluate(key => localStorage.removeItem(key), storageKey);
  await go(page, SETUP);
  await expect(row(page, 'row2').locator('[data-dock-pkg="timeframes"]').getByTestId('timeframe-select')).toBeVisible();
  expect(await wrapOrder(page, 'row1')).toEqual(['symbol', 'account', 'actions']);
});

test('(e) Ürün paketi: her bağlantıda (Frei, Setup) sembol seçimi; setup seçimi (zone-select) yalnız İstatistik görünümünde', { tag: '@UI-17' }, async ({ page }) => {
  await go(page, FREE);
  await expect(pkg(page, 'symbol').getByTestId('formation-symbol')).toBeVisible();
  await expect(pkg(page, 'symbol').getByTestId('zone-select')).toHaveCount(0);
  await go(page, SETUP);
  await expect(pkg(page, 'symbol').getByTestId('formation-symbol')).toBeVisible();
  await expect(pkg(page, 'symbol').getByTestId('zone-select')).toHaveCount(0);
  // Setup seçimi İstatistik görünümünde kalır (paket düzeni yok)
  await page.goto(STATS);
  await expect(page.getByTestId('zone-select')).toBeVisible();
});

for (const [name, url] of [['Setup', SETUP], ['Frei', FREE]] as const) {
  test(`(f) ${name} 720 px: aksiyonlar paketi Zeitraum ve araçları taşır, Satır 1 tek satır`, { tag: '@UI-17' }, async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 800 });
    await go(page, url);
    const actions = pkg(page, 'actions');
    await expect(actions).toBeVisible();
    // Since 1107-A21 the package holds the formation actions too (kept in the row). At 720 px the range may stand in the arrow menu with the tabs; it stays reachable
    const rangeInRow = await actions.getByTestId('range-trigger').isVisible();
    await expect(row(page, 'row2')).toBeVisible();
    await singleLine(page);
    await noScroll(page, 720);
    // A4.10/A4.17.2: Aksiyonlar okunun menüsü tam olarak ölçülen liste. Seit UI-23 gibt es dort keine Reiter Chart/Statistik mehr
    await expect(page.getByTestId('chart-topbar').getByRole('tab')).toHaveCount(0);
    // Ohne die Reiter passt das Paket bei 720 px oft ganz in die Zeile: dann gibt es kein ok-Menü, und der Lizenzknopf steht in der Zeile
    if (!(await actions.getByTestId('dock-more').isVisible())) {
      await expect(actions.getByRole('button', { name: msg('analysis.license') })).toBeVisible();
      return;
    }
    await actions.getByTestId('dock-more').click();
    const menu = page.getByTestId('dock-more-menu');
    // Since 1107-A21 the package also holds the formation actions (past moment, image): at this width they may stand in the menu too. The license is the last item
    const wanted = [`button:${msg('analysis.license')}`];
    // A range that left the row stands in this menu (the menu draws the hidden items again, A4.17.2): it is visible there and opens its picker
    if (!rangeInRow) {
      const inMenu = menu.getByTestId('range-trigger');
      await expect(inMenu).toBeVisible();
      await inMenu.click();
      await expect(page.getByTestId('range-panel')).toBeVisible();
      await page.keyboard.press('Escape');
      if (!(await menu.isVisible())) await actions.getByTestId('dock-more').click();
    }
    const listed = await menu.locator('button:visible, [role=tab]:visible').evaluateAll(b => b.map(x => `${x.getAttribute('role') ?? 'button'}:${x.getAttribute('aria-label') ?? x.textContent?.trim()}`));
    expect(listed.filter(x => wanted.includes(x))).toEqual(wanted);
    expect(listed.filter(x => x.startsWith('tab:'))).toEqual([]);
  });
}

test('(g) Statistik-Seite: der Menüpunkt „Chart“ führt zurück zum Chart', { tag: ['@UI-17', '@UI-23'] }, async ({ page }) => {
  await page.goto(STATS);
  await expect(page).toHaveURL(/\/stats\?/);
  await page.getByTestId('app-nav').getByRole('link', { name: msg('nav.chart'), exact: true }).click();
  await expect(page).toHaveURL(/\/chart/);
  await expect(page.getByTestId('chart-page')).toBeVisible();
});

test('Varsayılan Satır 1 sırası: tam olarak ürün, hesap, aksiyonlar (mod paketi çizilmez)', { tag: '@UI-17' }, async ({ page }) => {
  for (const url of [FORMATION, SETUP, FREE]) {
    await go(page, url);
    expect(await wrapOrder(page, 'row1')).toEqual(['symbol', 'account', 'actions']);
    await expect(pkg(page, 'mode')).toHaveCount(0);
  }
});

for (const width of [1176, 1304, 1520, 1820]) {
  test(`Başlık–grafik çakışması ${width} px: Formation, Setup, Frei`, { tag: '@UI-17' }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const url of [FORMATION, SETUP, FREE]) {
      await go(page, url);
      const gap = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="formation-toolbar"], [data-testid="chart-topbar"]')!.getBoundingClientRect().bottom;
        const main = document.querySelector<HTMLElement>('[data-testid="formation-main"]')!;
        const top = parseFloat(getComputedStyle(main).getPropertyValue('--chart-top')) + main.getBoundingClientRect().top;
        return { bar, top };
      });
      // Grafik üst payı başlığın altında: çakışma 0
      expect(Math.abs(gap.top - gap.bar), url).toBeLessThanOrEqual(1);
    }
  });
}

// Plan 1106-A4.3: Satır 1 kırılmaz ve hiçbir paketin içi kırılmaz. 720 px'teki yükseklikler 1440 px'tekilere tam eşit (aralık değil).
for (const [name, url] of [['Formation', FORMATION], ['Setup', SETUP], ['Frei', FREE]] as const) {
  test(`(h) ${name}: Satır 1 ve her paket kutusu 720 px'te 1440 px'tekiyle aynı yükseklikte`, { tag: '@UI-17' }, async ({ page }) => {
    const heights = () => row(page, 'row1').evaluate(r => ({ row: r.getBoundingClientRect().height, wraps: Object.fromEntries([...r.querySelectorAll(':scope > [data-dock-wrap]')].map(w => [(w as HTMLElement).dataset.dockWrap!, w.getBoundingClientRect().height])) }));
    await go(page, url);
    const wide = await heights();
    await page.setViewportSize({ width: 720, height: 800 });
    await expect(pkg(page, 'symbol')).toBeVisible();
    await expect.poll(async () => (await heights()).row).toBe(wide.row);
    const narrow = await heights();
    console.log(`UI17-HEIGHTS ${name} 1440=${wide.row} 720=${narrow.row} wraps1440=${JSON.stringify(wide.wraps)} wraps720=${JSON.stringify(narrow.wraps)}`);
    // A4.4: kutu yalnız kısalabilir (plan 1106-A4.4) (uzun düğmeler menüye girince); iç kırılma kutuyu uzatırdı
    for (const id of Object.keys(wide.wraps)) expect(narrow.wraps[id], `paket kutusu ${id}`).toBeLessThanOrEqual(wide.wraps[id]);
  });
}

// Plan 1106-A4.10 ve A4.17.1: hiçbir paket kutusu Satır 1'in dışına taşmaz, kutunun içindeki görünen öğeler kutunun dışına çıkmaz,
// ve hesap çapasının içeriği (DEMO işareti dahil) hiçbir şeyin altında kalmaz.
// 812 × 375 telefon çerçevesidir (UI-39): aynı ölçü orada chart-dock-s5 „Yatay“ testlerinde; paketler burada 812 × 600 ile
for (const [w, h] of [[640, 800], [720, 800], [812, 600], [1024, 800], [1176, 800], [1440, 900]] as const) {
  test(`Satır 1 ${w} × ${h}: paket kutuları satırın, görünen öğeler kutunun içinde; hesap çapası açık (Formation, Setup, Frei)`, { tag: '@UI-17' }, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    for (const url of [FORMATION, SETUP, FREE]) {
      await go(page, url);
      await expect(page.getByTestId('dock-account')).toBeVisible();
      const out = await row(page, 'row1').evaluate(r => {
        const b = r.getBoundingClientRect(), bad: { id?: string; what: string }[] = [];
        for (const wrap of r.querySelectorAll<HTMLElement>(':scope > [data-dock-wrap]')) {
          const x = wrap.getBoundingClientRect();
          if (x.left < b.left - 0.5 || x.right > b.right + 0.5) bad.push({ id: wrap.dataset.dockWrap, what: 'satır dışı' });
          for (const el of wrap.querySelectorAll<HTMLElement>('*')) {
            const c = el.getBoundingClientRect();
            if (c.width === 0 || c.height === 0 || el.closest('[hidden]')) continue;
            if (c.left < x.left - 0.5 || c.right > x.right + 0.5) { bad.push({ id: wrap.dataset.dockWrap, what: `${el.tagName}:${el.getAttribute('data-testid') ?? ''} taşar ${Math.round(c.left - x.left)}/${Math.round(x.right - c.right)}` }); break; }
          }
        }
        return bad;
      });
      expect(out, `${url} ${w}`).toEqual([]);
      // Hesap çapası: sol (+2 px) ve sağ (−2 px, DEMO işareti) kenarın üstünde çapanın kendisi durur (komşu kutu binmemiş)
      const covered = await page.getByTestId('dock-account').evaluate(a => {
        const c = a.getBoundingClientRect(), y = c.top + c.height / 2;
        return [c.left + 2, c.right - 2].map(x => { const e = document.elementFromPoint(x, y); return !e || !a.contains(e); });
      });
      expect(covered, `${url} ${w}: hesap çapasının [sol, sağ] kenarı örtülü`).toEqual([false, false]);
    }
  });
}

test('Setup 1176 px: mod düğmeleri ve mod paketi yok; ürün ve aksiyonlar paketi tam görünür', { tag: '@UI-17' }, async ({ page }) => {
  await page.setViewportSize({ width: 1176, height: 800 });
  await go(page, SETUP);
  await expect(page.locator('[data-testid="chart-mode"], [data-testid^="chart-mode-"], [data-dock-pkg="mode"]')).toHaveCount(0);
  await expect(pkg(page, 'symbol')).toBeVisible();
  await expect(pkg(page, 'actions')).toBeVisible();
});
