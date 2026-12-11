/**
 * BKT-37 (arayüz): geriye tarama şeridi (1208-B1 adım 4, 2b; karar 1209-B9.1 = A). Mock worker'da kayıt (formation-history-mock.ts: geriye boşluk denetimi dahil),
 * sabit mumlar (boş D1/H4/H1/M5, tek M15 mumu): tarama gerçek kodla koşar, parçalar boş kayıt yazar. Sunucu saati broker saatidir (3 saat ileri).
 */
import { HISTORY_FORMS } from '../../src/lib/formation/history';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import { dayOf } from '../../src/lib/serverTime';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';
import { DEFAULT_FORMATION_RULES, type FormationRules } from '../../src/lib/formation/rules';
import { recordScanRequests, seenRequests } from '../fixtures/scan-requests';
import type { Page } from '@playwright/test';

const TAG = { tag: '@BKT-37' };
const DAY = 86400;
const OFFSET = 3 * 3600;
const SET = setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true });
/** Broker-Jetzt auf M15 abgerundet (die Seite rechnet ebenso) */
const brokerM15 = (iso: string) => Math.floor((Date.parse(iso) / 1000 + OFFSET) / 900) * 900;
/** Feste Uhr (Broker 15:00): die Zahl der Stücke hängt von der Tageszeit ab, mit echter Uhr kippt sie kurz nach Broker-Mitternacht */
const CLOCK = '2026-11-18T12:00:00Z';
const NOW = brokerM15(CLOCK);
/** Kenar saat: broker 00:02. Aralık tam 90 gün olur, dördüncü (kısa) parça kalmaz */
const MIDNIGHT_CLOCK = '2026-12-09T21:02:00Z';
test.use({ fakeNow: CLOCK });
const day = (ago: number, now = NOW) => dayOf(now - ago * DAY);

const trade = (key: string, over: Record<string, unknown> = {}, NOW_ = NOW) => ({
  key, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 1, points: {}, entry: 1.1, stop: 1.09, tp1: 1.11, tp2: 1.12, tp_big: null, run: null,
  entry_time: NOW_ - 9 * DAY, valid_at: NOW_ - 9 * DAY + 14400, status: 'tp12', big_open: false, reentry_open: false, end_time: NOW_ - 8 * DAY, stop_by: 'close', result_r: 1.5, partial: false, checked_to: NOW_, ended: true, updated_at: 1, ...over,
});

/** `from`: Tage zurück, ab denen die Kursoren beginnen (Standard: 10 Tage, wie nach der ersten Suche) */
function seed(worker: MockWorker, symbols = ['EURUSD', 'XAUUSD', 'GBPUSD'], from = 10, now = NOW) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  // M15-Kerze endet genau am Kursorende: die Vorwärtssuche findet nichts nachzuholen
  worker.state.ratesSeries = { D1: [], H4: [], H1: [], M15: [[now - 900, 1, 1, 1, 1]], M5: [] };
  worker.state.favorites[DEMO_ID] = ['EURUSD', 'XAUUSD'];
  const cursors = HISTORY_FORMS.flatMap((form) => symbols.map((symbol) => ({ symbol, form, rule_version: RULE_VERSION[form], scanned_from: now - from * DAY, scanned_to: now, partial_from: null })));
  worker.state.formationHistory[DEMO_ID] = {
    [SET]: { settings: { trend: DEFAULT_TREND_SETTINGS, entryRule: true }, created_at: Date.now() - 120_000, last_used_at: Date.now() - 120_000, trades: { a: trade('a', {}, now) } as never, cursors },
  };
}

const url = (fromAgo: number, now = NOW) => `/backtest?account=${DEMO_ID}&tab=formation&from=${day(fromAgo, now)}&to=${day(0, now)}`;
const strip = (page: Page, id: 'missing' | 'running' | 'stopped' | 'done' | 'limit') => page.getByTestId(`bt-back-${id}`);
const cursorStart = (worker: MockWorker, symbol: string) => Math.min(...worker.state.formationHistory[DEMO_ID][SET].cursors.filter((c) => c.symbol === symbol).map((c) => c.scanned_from));

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('BKT Geriye tarama şeridi', () => {
  // 1208-A8 P2: die Aufträge der Rückwärtssuche tragen die Regeln des Satzes; vor dem Lesen der Einstellungen ist der Knopf zu und der Selbststart wartet
  const RULES: FormationRules = { ...DEFAULT_FORMATION_RULES, abcdDeepestC: 1, oboM15: !DEFAULT_FORMATION_RULES.oboM15 };
  const SET_R = setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true, rules: RULES });

  test('Rückwärtssuche mit abweichenden Regeln: der Auftrag an den Such-Worker trägt sie, der Satz ist der eigene', { tag: '@FRM-65' }, async ({ page, worker }) => {
    seed(worker);
    // Der Satz der Voreinstellung bleibt; der mit den Regeln ist der aktuelle und hat dieselben Kursoren
    const base = worker.state.formationHistory[DEMO_ID][SET];
    worker.state.formationHistory[DEMO_ID] = { [SET]: base, [SET_R]: { ...base, settings: { trend: DEFAULT_TREND_SETTINGS, entryRule: true, rules: RULES }, trades: {} as never } };
    worker.userPrefs.admin = { formation_rules: { rules: RULES } };
    await recordScanRequests(page);
    await page.goto(url(100));
    await expect(strip(page, 'missing')).toBeVisible();
    await page.getByTestId('bt-back-start').click();
    await expect(strip(page, 'done')).toBeVisible({ timeout: 20_000 });
    const requests = await seenRequests(page);
    expect(requests.length).toBeGreaterThan(0);
    for (const r of requests) expect(r.rules, `Auftrag ${r.id} ${r.symbol}`).toEqual(RULES);
    expect(worker.callsTo('POST', /formation-history\/.*\/sync$/).every((c) => (c.body as { set_key: string }).set_key === SET_R)).toBe(true);
  });

  test('Vor dem Lesen der Einstellungen gibt es keine Suche und keinen offenen Knopf „Geriye tara“; danach geht er auf', { tag: '@FRM-65' }, async ({ page, worker }) => {
    seed(worker);
    worker.userPrefsGetDelayMs = 3000;
    await page.goto(url(100));
    // Der Satz wird erst nach dem Lesen der Einstellungen gelesen und gesucht: bis dahin zeigt der Streifen keinen Knopf, es geht nichts an den Worker
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('bt-back-start')).toHaveCount(0);
    expect(worker.formationHistorySyncs).toHaveLength(0);
    await expect(strip(page, 'missing')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('bt-back-start')).toBeEnabled();
    expect(worker.formationHistorySyncs).toHaveLength(0);
  });

  test('Favoriler: eksik aralık, ürün sayısı ve düğme; tarama yalnız düğmeyle başlar; parçalar en yeniden en eskiye yazılır; sonunda "bitti" kaybolur', TAG, async ({ page, worker }) => {
    seed(worker);
    await page.goto(url(100));
    await expect(strip(page, 'missing')).toBeVisible();
    // 2 favori ürün, 90 günlük eksik; kendiliğinden başlamaz
    await expect(strip(page, 'missing')).toContainText(`${msg('btf.back.start')}`);
    await expect(strip(page, 'missing')).toContainText(day(100).slice(8, 10) + '.' + day(100).slice(5, 7));
    await page.waitForTimeout(1200);
    expect(worker.formationHistorySyncs).toHaveLength(0);

    worker.formationHistorySyncDelayMs = 150;
    await page.getByTestId('bt-back-start').click();
    await expect(strip(page, 'done')).toBeVisible({ timeout: 20_000 });
    // her ürün için 4 parça (90 gün ve birkaç saat = 30 + 30 + 30 + kısa), en yeniden en eskiye, bitişik
    for (const symbol of ['EURUSD', 'XAUUSD']) {
      const mine = worker.formationHistorySyncs.filter((s) => s.symbol === symbol);
      expect(mine).toHaveLength(4);
      expect(mine.map((s) => s.scanned_to)).toEqual([NOW - 10 * DAY, mine[0].scanned_from, mine[1].scanned_from, mine[2].scanned_from]);
      expect(cursorStart(worker, symbol)).toBe(mine[3].scanned_from);
      expect(Math.abs(mine[3].scanned_from - (NOW - 100 * DAY))).toBeLessThan(DAY);
    }
    // GBPUSD favori değil: dokunulmadı
    expect(cursorStart(worker, 'GBPUSD')).toBe(NOW - 10 * DAY);
    await expect(strip(page, 'done')).toContainText(msg('btf.back.done', { products: 2, trades: '1' }).split('·')[0]);
    await expect(strip(page, 'done')).toBeHidden({ timeout: 10_000 });
    await expect(page.getByTestId('bt-back').locator('[data-testid^="bt-back-"]')).toHaveCount(0);
  });

  test('Tek ürün seçiliyse tarama kendiliğinden başlar (ileri taramadan sonra), düğme gerekmez', TAG, async ({ page, worker }) => {
    seed(worker);
    worker.formationHistorySyncDelayMs = 150;
    await page.addInitScript((acc) => localStorage.setItem('grid-robot-bt-formation', JSON.stringify({ state: { recent: { [acc]: ['GBPUSD'] } }, version: 1 })), DEMO_ID);
    await page.goto(url(100));
    await expect(strip(page, 'missing')).toBeVisible();
    await page.getByTestId('bt-symbol-trigger').click();
    await page.locator('[data-testid="bt-symbol-item"][data-symbol="GBPUSD"]').getByRole('button').first().click();
    await expect(strip(page, 'done')).toBeVisible({ timeout: 20_000 });
    expect(worker.formationHistorySyncs.length).toBeGreaterThan(0);
    expect(new Set(worker.formationHistorySyncs.map((s) => s.symbol))).toEqual(new Set(['GBPUSD']));
    expect(cursorStart(worker, 'GBPUSD')).toBeLessThan(NOW - 99 * DAY);
  });

  test('Taranıyor: ürün i/N, ay j/M, ilerleme çubuğu, kalan süre; Durdur parça sınırında durur, Devam et kayıtlı başlangıçtan sürer', TAG, async ({ page, worker }) => {
    seed(worker);
    worker.formationHistorySyncDelayMs = 700;
    await page.goto(url(100));
    await page.getByTestId('bt-back-start').click();
    const text = page.getByTestId('bt-back-text');
    await expect(strip(page, 'running')).toBeVisible();
    await expect(text).toContainText('EURUSD');
    await expect(text).toContainText(msg('btf.back.running', { i: 1, n: 2, symbol: 'EURUSD', j: 1, m: 4 }));
    await expect(page.getByTestId('bt-back-remaining')).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^\d+$/);
    await page.getByTestId('bt-back-stop').click();
    await expect(strip(page, 'stopped')).toBeVisible({ timeout: 10_000 });
    const written = worker.formationHistorySyncs.length;
    expect(written).toBeGreaterThan(0);
    expect(written).toBeLessThan(8);
    const reached = cursorStart(worker, 'EURUSD');
    expect(reached).toBeLessThan(NOW - 10 * DAY);
    await page.waitForTimeout(900);
    expect(worker.formationHistorySyncs).toHaveLength(written);

    // devam: ilk parça kayıtlı başlangıçta biter; eski parçalar yeniden taranmaz
    worker.formationHistorySyncDelayMs = 50;
    await page.getByTestId('bt-back-resume').click();
    await expect(strip(page, 'done')).toBeVisible({ timeout: 20_000 });
    const after = worker.formationHistorySyncs.slice(written);
    expect(after[0].scanned_to).toBe(reached);
    expect(cursorStart(worker, 'EURUSD')).toBeLessThan(NOW - 99 * DAY);
    expect(cursorStart(worker, 'XAUUSD')).toBeLessThan(NOW - 99 * DAY);
  });

  test('Her parça yazılınca görünümler yeni satırları okur', TAG, async ({ page, worker }) => {
    seed(worker);
    worker.formationHistorySyncDelayMs = 400;
    const reads: string[] = [];
    page.on('request', (r) => r.method() === 'GET' && /\/api\/formation-history\/[^/]+\?/.test(r.url()) && reads.push(r.url()));
    await page.goto(url(100));
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    const before = reads.length;
    await page.getByTestId('bt-back-start').click();
    // ilk parça yazılınca (sync kaydı) kayda bir işlem eklenir; görünüm bunu işlem süresince okur
    await expect.poll(() => worker.formationHistorySyncs.length, { timeout: 10_000 }).toBeGreaterThan(0);
    const set = worker.state.formationHistory[DEMO_ID][SET];
    set.trades.b = trade('b', { form: 'GAR', tf: 'D1', symbol: 'EURUSD' }) as never;
    await expect(strip(page, 'done')).toBeVisible({ timeout: 20_000 });
    expect(reads.length).toBeGreaterThan(before);
    await expect(page.getByTestId('bt-pie-row-GAR')).toBeVisible();
  });

  test('12 aydan eski aralık: uyarı satırı; taranabilen kısım tamamsa başka şerit yok', TAG, async ({ page, worker }) => {
    seed(worker, ['EURUSD', 'XAUUSD', 'GBPUSD'], 370);
    await page.goto(url(500));
    await expect(strip(page, 'limit')).toBeVisible();
    await expect(strip(page, 'limit')).toContainText(day(365).slice(8, 10) + '.' + day(365).slice(5, 7));
    await expect(strip(page, 'missing')).toHaveCount(0);
    await expect(strip(page, 'running')).toHaveCount(0);
    expect(worker.formationHistorySyncs).toHaveLength(0);
  });

  test('Tarih süzgeci "Tümü": 12 aya kadar önerilir; tek ürün dahil yalnız "Geriye tara" ile başlar (1209-B16.1)', TAG, async ({ page, worker }) => {
    seed(worker);
    worker.formationHistorySyncDelayMs = 150;
    await page.addInitScript((acc) => localStorage.setItem('grid-robot-bt-formation', JSON.stringify({ state: { recent: { [acc]: ['GBPUSD'] } }, version: 1 })), DEMO_ID);
    await page.goto(`/backtest?account=${DEMO_ID}&tab=formation&range=all`);
    // Favoriler: iki ürün, sınır uyarısı yok (aralık sınırdan eski seçilmedi)
    await expect(strip(page, 'missing')).toContainText(msg('btf.back.products', { count: 2 }));
    await expect(strip(page, 'missing')).toContainText(day(365).slice(8, 10) + '.' + day(365).slice(5, 7));
    await expect(strip(page, 'limit')).toHaveCount(0);
    await page.getByTestId('bt-symbol-trigger').click();
    await page.locator('[data-testid="bt-symbol-item"][data-symbol="GBPUSD"]').getByRole('button').first().click();
    await expect(strip(page, 'missing')).toContainText(msg('btf.back.products', { count: 1 }));
    await page.waitForTimeout(1200);
    expect(worker.formationHistorySyncs).toHaveLength(0);
    await page.getByTestId('bt-back-start').click();
    await expect(strip(page, 'running')).toBeVisible();
    await expect.poll(() => worker.formationHistorySyncs.length, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(new Set(worker.formationHistorySyncs.map((s) => s.symbol))).toEqual(new Set(['GBPUSD']));
    await page.getByTestId('bt-back-stop').click();
    await expect(strip(page, 'stopped')).toContainText(msg('btf.back.products', { count: 1 }));
  });

  test('Eksik aralık yoksa şerit görünmez', TAG, async ({ page, worker }) => {
    seed(worker, ['EURUSD', 'XAUUSD', 'GBPUSD'], 120);
    await page.goto(url(100));
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByTestId('bt-back').locator('[data-testid^="bt-back-"]')).toHaveCount(0);
    expect(worker.formationHistorySyncs).toHaveLength(0);
  });
});

test.describe('BKT Geriye tarama: broker gece yarısı', () => {
  test.use({ fakeNow: MIDNIGHT_CLOCK });

  test('Aralık tam 90 gün: ürün başına 3 parça, kısa dördüncü parça yok', TAG, async ({ page, worker }) => {
    const now = brokerM15(MIDNIGHT_CLOCK);
    seed(worker, ['EURUSD', 'XAUUSD', 'GBPUSD'], 10, now);
    await page.goto(url(100, now));
    await page.getByTestId('bt-back-start').click();
    await expect(strip(page, 'done')).toBeVisible({ timeout: 20_000 });
    for (const symbol of ['EURUSD', 'XAUUSD']) {
      const mine = worker.formationHistorySyncs.filter((s) => s.symbol === symbol);
      expect(mine).toHaveLength(3);
      expect(mine.map((s) => s.scanned_to - s.scanned_from)).toEqual([30 * DAY, 30 * DAY, 30 * DAY]);
      expect(cursorStart(worker, symbol)).toBe(now - 100 * DAY);
    }
  });
});
