/**
 * "İşleme girdim" Aşama 3 (1216-A9.5, FRM-79) /chart sayfasında: MT5 pozisyonu kendiliğinden bağlanır, kartta MT5 satırı ve pil, "Yanlış eşleşme",
 * Girdiklerim listesinde MT5 satırları ve formasyonsuz satır, pencere "Formasyona bağla", Ayarlar › Girdiklerim, kapanan pozisyon.
 * Mum serisi `formation-entered.spec.ts` ile aynı (Gartley, Alış, giriş ≈ 106,417, stop ≈ 100).
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { seedFixtureTrend } from '../fixtures/formation-trend';
import { H4, zig, type Row } from '../fixtures/formation-rows';
import { openCardTab } from '../fixtures/card';
import { VERSION } from '../../src/app/version';

test.beforeEach(({ page }) => seedFixtureTrend(page));

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`;
const T0 = 1_760_000_000 - (1_760_000_000 % H4);
const GAR = zig([100, 130, 111.46, 122.92, 106.41], [18, 4, 4, 4], 3);
const OPEN: Row[] = [[107.5, 108.5, 106.7, 107.5]];
/** Giriş mumunun başlangıcı: seri GAR + OPEN, giriş son mumda */
const ENTRY_TIME = T0 + GAR.length * H4;
const OPENED = ENTRY_TIME + 600;

const position = (over: Record<string, unknown> = {}) => ({ ticket: 11, symbol: 'EURUSD', side: 'buy', volume: 0.3, price_open: 106.5, time: OPENED, profit: 12.5, ...over });
const closedRow = { ticket: 11, symbol: 'EURUSD', side: 'buy', volume: 0.3, price_open: 106.5, price_close: 108, time_open: OPENED, time_close: OPENED + 3600, profit: 41.2 };

function seedAccount(worker: MockWorker, over: Partial<{ positions: unknown[]; orders: unknown[]; closed: unknown[] }> = {}) {
  worker.state.enteredMt5.accounts = [{ account_id: DEMO_ID, name: 'Test Hesabı', ok: true, error: null, currency: 'EUR', positions: [position()], orders: [], closed: [], ...over } as never];
}

async function show(page: Page, worker: MockWorker) {
  const rows = [...GAR, ...OPEN].map((r, i) => [T0 + i * H4, r[0], r[1], r[2], r[3]]);
  const now = T0 + rows.length * H4;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, 107, 107, 107, 107]] };
  worker.state.ratesLive = { M15: now - 900 };
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await openCardTab(page, 'conditions');
  await expect(page.getByTestId('candidate-item').first()).toBeVisible();
}

const marks = (worker: MockWorker) => worker.state.enteredTrades.admin ?? [];
const links = (worker: MockWorker) => worker.state.enteredMt5.links.admin ?? [];
/** Die Liste „Girdiklerim“ (288 px) darf nicht seitwärts laufen: kein Überlauf und kein verschobener Anfang (Fokus oder scrollIntoView schöben sie nach links) */
const noSideways = async (page: Page) => {
  const m = await page.getByTestId('entered-list').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, left: el.scrollLeft }));
  expect(m.scroll).toBeLessThanOrEqual(m.client);
  expect(m.left).toBe(0);
};
const refocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test('MT5 pozisyonu tek adaya uyar: soru yok, işaret MT5 kaynaklı doğar, pil ve MT5 satırı görünür; „Yanlış eşleşme“ bağı ve işareti kaldırır', { tag: '@FRM-79' }, async ({ page, worker }) => {
  seedAccount(worker);
  await show(page, worker);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'in');
  await expect(page.getByTestId('entered-pill-body')).toHaveText(msg('entered.pill.mt5In'));
  await expect.poll(() => links(worker).length).toBe(1);
  expect(links(worker)[0]).toMatchObject({ account_id: DEMO_ID, ticket: 11, declined: false, manual: false });
  expect(marks(worker)[0]).toMatchObject({ kind: 'trade', state: 'entered', source: 'mt5', symbol: 'EURUSD', form: 'GAR' });
  const row = page.getByTestId('entered-mt5-row');
  await expect(row).toContainText('Test Hesabı');
  await expect(row).toContainText(/MT5 · 0[.,]3 /);
  await expect(page.getByTestId('entered-mt5-profit')).toBeVisible();
  // B1: von MT5 gebundenes Kennzeichen: Streifen mit der Meldung und „Yanlış eşleşme“ darin
  const found = page.getByTestId('entered-mt5-found');
  await expect(found).toContainText('EURUSD');
  await expect(found.getByTestId('entered-mt5-wrong')).toBeVisible();
  // kart hesap numarasını göstermez (sürüm yazısı hariç: v0.7.1001 sahte hesap numarasını içerir)
  expect((await page.locator('body').innerText()).replaceAll(VERSION, '')).not.toContain(DEMO_ID);
  // liste: MT5 kaynağı ve hesap adı
  await openCardTab(page, 'entered');
  const listRow = page.getByTestId('entered-open').getByTestId('entered-row');
  await expect(listRow.getByTestId('entered-source')).toHaveText(msg('entered.source.mt5'));
  await expect(listRow.getByTestId('entered-account')).toHaveText('Test Hesabı');
  await expect(page.getByTestId('entered-formless')).toHaveCount(0);
  // Yanlış eşleşme
  await openCardTab(page, 'conditions');
  await page.getByTestId('entered-mt5-wrong').click();
  await expect.poll(() => links(worker)[0]?.declined).toBe(true);
  await expect.poll(() => marks(worker).length).toBe(0);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'ask');
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-formless').getByTestId('entered-row-formless')).toHaveCount(1);
  // kendiliğinden yeniden bağlanmaz
  await refocus(page);
  await page.waitForTimeout(500);
  expect(links(worker)[0]).toMatchObject({ key: null, declined: true });
});

test('Eşik dışındaki pozisyon formasyonsuz satırdır; „Formasyona bağla“ penceresi gerekçeyi gösterir, gerekçe seçimi engellemez ve eşik ayarı pencereden açılır', { tag: '@FRM-79' }, async ({ page, worker }) => {
  seedAccount(worker, { positions: [position({ price_open: 120 })] });
  await show(page, worker);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'ask');
  await openCardTab(page, 'entered');
  const formless = page.getByTestId('entered-formless').getByTestId('entered-row-formless');
  await expect(formless).toHaveCount(1);
  await expect(formless.getByTestId('entered-account')).toHaveText('Test Hesabı');
  expect(links(worker)).toHaveLength(0);
  await noSideways(page);
  await formless.getByTestId('entered-bind-open').click();
  const dialog = page.getByTestId('entered-bind');
  await expect(dialog.getByTestId('entered-bind-candidate')).toHaveCount(1);
  await noSideways(page);
  // Einstieg mit den Stellen des Produkts wie die Karte (3 Stellen), Abstand als Vielfaches des Stop-Abstands, Öffnungszeit in der Positionszeile
  await expect(dialog.getByTestId('entered-bind-entry')).toHaveText(/^106[.,]417$/);
  await expect(dialog.getByTestId('entered-bind-dist')).toContainText(/\d/);
  await expect(dialog.getByTestId('entered-bind-item')).toContainText(/\d{2}[.:]\d{2}/);
  await expect(dialog.getByTestId('entered-bind-reason')).toHaveText(msg('entered.bind.reason.outside', { ratio: '0,5' }));
  await expect(dialog.getByTestId('entered-bind-footer')).toContainText(msg('entered.bind.footer', { ratio: '0,5' }));
  await expect(dialog.getByTestId('entered-bind-link')).toBeDisabled();
  await dialog.getByTestId('entered-bind-candidate').click();
  await dialog.getByTestId('entered-bind-link').click();
  await expect.poll(() => links(worker)[0]?.manual).toBe(true);
  expect(links(worker)[0]).toMatchObject({ declined: false });
  await expect(page.getByTestId('entered-open').getByTestId('entered-source')).toHaveText(msg('entered.source.mt5Manual'));
  await expect(page.getByTestId('entered-formless')).toHaveCount(0);
});

test('Girdiklerim ayarı: dişli bölümü açar ve alanı çerçeveler; seçim anında kaydedilir; yeni eşik yalnız bağsız pozisyonları etkiler', { tag: '@FRM-79' }, async ({ page, worker }) => {
  worker.userPrefs.admin = { entered_match: { ratio: 0.25 } };
  // açılış 109: stop mesafesi ≈ 6,4; 0,25 × 6,4 = 1,6 < 2,6 ≤ 0,5 × 6,4 = 3,2
  seedAccount(worker, { positions: [position({ price_open: 109 })] });
  await show(page, worker);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'ask');
  expect(links(worker)).toHaveLength(0);
  await openCardTab(page, 'entered');
  await expect(page.getByTestId('entered-formless').getByTestId('entered-row-formless')).toHaveCount(1);
  await page.getByTestId('entered-gear').click();
  await expect(page.getByTestId('settings-pane')).toHaveAttribute('data-section', 'entered');
  // A910: Bandzeichnung folgt der gewählten Schwelle; das erste Beispiel (0,4 × Stop-Abstand) liegt bei 0,25 außerhalb
  const band = page.getByTestId('entered-draw-band');
  await expect(band).toHaveAttribute('data-half', '20');
  await expect(page.getByTestId('entered-draw-sample').first()).toHaveAttribute('data-inside', 'false');
  const field = page.locator('[data-setting="enteredRatio"]');
  await expect(field).toHaveAttribute('data-flash', 'true');
  await expect(page.getByTestId('entered-ratio-0.25')).toHaveAttribute('aria-checked', 'true');
  expect(await page.getByTestId('settings-body').getByRole('radio').count()).toBe(4);
  await page.getByTestId('entered-ratio-0.5').click();
  await expect.poll(() => worker.userPrefs.admin?.entered_match).toEqual({ ratio: 0.5 });
  await expect(band).toHaveAttribute('data-half', '40');
  await expect(page.getByTestId('entered-draw-sample').first()).toHaveAttribute('data-inside', 'true');
  await expect(page.getByTestId('entered-draw-sample').last()).toHaveAttribute('data-inside', 'false');
  await page.keyboard.press('Escape');
  // yeni eşikle bağsız pozisyon kendiliğinden bağlanır
  await expect.poll(() => links(worker).length).toBe(1);
  expect(links(worker)[0]).toMatchObject({ manual: false, declined: false });
});

test('Kapanan MT5 pozisyonu: bağlı işaret biter, Biten bölümü gerçek MT5 sonucunu (para) gösterir', { tag: '@FRM-79' }, async ({ page, worker }) => {
  seedAccount(worker);
  await show(page, worker);
  await expect.poll(() => links(worker).length).toBe(1);
  seedAccount(worker, { positions: [], closed: [closedRow] });
  await refocus(page);
  await expect.poll(() => marks(worker)[0]?.ended).toBe(true);
  expect(marks(worker)[0]).toMatchObject({ exit: { price: 108, time: closedRow.time_close } });
  await openCardTab(page, 'entered');
  const ended = page.getByTestId('entered-ended').getByTestId('entered-row');
  await expect(ended).toHaveCount(1);
  await expect(ended.getByTestId('entered-row-mt5-result')).toContainText('EUR');
  await expect(ended.getByTestId('entered-row-mt5-result')).toContainText('41');
});

test('Bekleyen MT5 emrine bağlı işaret „emir · MT5“ gösterir; emir MT5\'te kaybolunca işaret gider', { tag: '@FRM-79' }, async ({ page, worker }) => {
  // Girilmemiş aday için arayüz sabitesi yok (kural: formation-entered-match-lib.spec.ts); burada emir işareti ve bağı elle kurulur (emir fiyatı girişten farklı)
  seedAccount(worker);
  await show(page, worker);
  const orderKey = (await page.getByTestId('entered-pill').getAttribute('data-order-key'))!;
  worker.state.enteredTrades.admin = [{
    key: orderKey, kind: 'order', state: 'entered', source: 'mt5', marked_at: T0 + 10, order_key: orderKey, symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy',
    order_price: 100, kept_price: null, trade: null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 1,
  } as never];
  worker.state.enteredMt5.links.admin = [{ account_id: DEMO_ID, ticket: 21, key: orderKey, declined: false, manual: false }];
  seedAccount(worker, { positions: [], orders: [{ ticket: 21, symbol: 'EURUSD', side: 'buy', type: 2, volume: 0.1, price: 100, time: ENTRY_TIME - 100 }] });
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('entered-pill')).toHaveAttribute('data-state', 'order');
  await expect(page.getByTestId('entered-pill-body')).toHaveText(msg('entered.pill.mt5Order'));
  seedAccount(worker, { positions: [], orders: [] });
  await refocus(page);
  await expect.poll(() => marks(worker).length).toBe(0);
});
