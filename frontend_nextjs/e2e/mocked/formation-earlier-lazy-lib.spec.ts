/**
 * Kural B'nin geçmiş aramalarında bitmiş eski tabanlar (FRM-59, 1205-A2.5): bir eski tabanın işlemi son mumdan önce bittiyse, o bitişi aşan her mum listesinde aynı bitmiş
 * aday kalır (formasyonun `memo.done`'u). Bu aday yalnız Hayalet kuralı ve defter için sayılır, öncelik (Vorrang) için hiç sayılmaz. Dizin bitişi bir kez işaretler; sonraki
 * aramalar seçime yalnız koşabilecek adayları verir, tam liste yalnız gerekince kurulur (`Measured.all`).
 *
 * 1. İş: geçmiş arama başına seçime giden eski aday sayısı (`tradeSelectWork.earlier / searches`) M15 mock sayfasında (varsayılan trend) sınırlı. Öncesi: arama başına
 *    pencerenin bütün eski tabanları (~300), çoğu bitmiş.
 * 2. Eşdeğerlik: her kapanışta yeni yol = eski yol (`earlierLazy.on = false`: her aramada tam liste, işaret yok, defter hemen), artan, azalan ve rastgele sorgu sırasıyla;
 *    defter (sıra ve içerik) ve geçmiş kaydı (`shownTrades`, yalıtılmış bağlam) da aynı.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { shownTrades } from '../../src/lib/formation/history';
import { DEFAULT_TREND_SETTINGS, type ContextTimeframe, type TrendSettings } from '../../src/lib/formation/params';
import { LOAD_DAYS } from '../../src/lib/formation/requests';
import { scanFormations } from '../../src/lib/formation/scan';
import { clearShownMemo, tradeLedgerOf } from '../../src/lib/formation/shownTrade';
import { crvGate } from '../../src/lib/formation/trade';
import { earlierLazy, tradeSelectWork } from '../../src/lib/formation/tradeSelect';
import type { FormationBar } from '../../src/lib/formation/types';
import { splitDaily } from '../../src/lib/formation/weekly';
import { DAY_SEC } from '../../src/lib/serverTime';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import { CHART_TREND_HL2, named, trendOf } from '../fixtures/formation-trend';
import { EURUSD_H1_0817_0831, EURUSD_H4_0720_0914, type VanishRow } from '../fixtures/formation-vanish-rows';
import { XAUUSD_H1_0928_1008, XAUUSD_H4_0908_1028 } from '../fixtures/formation-vanish-xau-rows';

const lazyTest = (title: string, fn: () => void) => test(title, { tag: '@FRM-59' }, fn);

/** Formasyonlar ortak işlem çekirdeğiyle (`tradeSearchOf`); hangisinin çekirdekte olduğu defterin `tradeAt`'ından okunur */
const CORE_FORMS = ['OBO', 'LIB', 'CDT', '2618', 'TDF'] as const;

/** Mock worker'ın mumları (e2e/fixtures/mock-worker.ts, formasyon serisi): sinüs, D1 dışında hafta sonu yok */
const mid = (t: number) => 97 + 2 * Math.sin(t / 43200) + 0.3 * Math.sin(t / 2700);
function mockBars(tf: number, from: number, to: number): FormationBar[] {
  const out: FormationBar[] = [];
  for (let t = Math.ceil(from / tf) * tf; t < to; t += tf) {
    const wd = new Date(t * 1000).getUTCDay();
    if (tf < 86400 && (wd === 0 || wd === 6)) continue;
    const open = mid(t);
    const close = mid(t + tf);
    out.push({ time: t, open: Number(open.toFixed(3)), high: Number((Math.max(open, close) + 0.05).toFixed(3)), low: Number((Math.min(open, close) - 0.05).toFixed(3)), close: Number(close.toFixed(3)) });
  }
  return out;
}

/** M15 sayfasının bağlamı (dört zaman dilimi ve W1, sayfanın yükleme günleri) ve tarama zamanı */
function m15Page(nowIso: string): { ctx: FormationContext; at: number } {
  const now = Date.parse(nowIso) / 1000;
  const dayEnd = Math.floor(now / DAY_SEC) * DAY_SEC + DAY_SEC;
  const from = (days: number) => dayEnd - days * DAY_SEC;
  const upTo = (bars: FormationBar[], tf: number) => bars.filter((b) => b.time <= Math.floor(now / tf) * tf);
  const d1 = mockBars(86400, from(LOAD_DAYS.D1), dayEnd).filter((b) => b.time <= now);
  const m15 = upTo(mockBars(900, from(LOAD_DAYS.M15), dayEnd), 900);
  const daily = splitDaily(d1, []);
  const input = {
    D1: daily.d1,
    W1: daily.w1,
    H4: { bars: upTo(mockBars(14400, from(LOAD_DAYS.H4), dayEnd), 14400), missing: [] },
    H1: { bars: upTo(mockBars(3600, from(LOAD_DAYS.H1), dayEnd), 3600), missing: [] },
    M15: { bars: m15, missing: [] },
  } as ContextInput;
  return { ctx: new FormationContext('USOUSD', input, { trend: DEFAULT_TREND_SETTINGS }), at: m15[m15.length - 1].time };
}

const resetWork = () => {
  for (const k of Object.keys(tradeSelectWork) as (keyof typeof tradeSelectWork)[]) tradeSelectWork[k] = 0;
};

lazyTest('FRM-59: geçmiş arama başına seçime giden eski aday sınırlı (M15 mock sayfası, varsayılan trend)', () => {
  const { ctx, at } = m15Page('2026-12-04T12:21:00Z');
  clearShownMemo();
  resetWork();
  // Ohne CRV-Sperre (1214-A2.2.1): auf den Sinuskerzen haben viele Handel ein CRV unter 1. Mit der Sperre fallen sie weg, mit ihnen die meisten früheren Suchen der Regel B
  // (2026-12-16: 192 statt 1076 Suchen, 9465 statt 28299 frühere Kandidaten); die übrigen Suchen tragen mehr frühere Kandidaten, das Verhältnis misst dann nicht mehr die Mechanik
  crvGate.on = false;
  try {
    scanFormations(ctx, at);
  } finally {
    crvGate.on = true;
  }
  const { searches, tradeAt, earlier, listed } = tradeSelectWork;
  // Kural B'nin geçmiş aramaları gerçekten koştu ve pencerede eski tabanlar vardı (sayaç boş bir taramayı ölçmüyor)
  expect(tradeAt).toBeGreaterThan(100);
  expect(listed).toBeGreaterThan(5000);
  // Arama başına seçime giden eski aday: koşabilecek olanlar. Öncesi: pencerenin bütün eski tabanları (~300 / arama), çoğunun işlemi bitmişti
  expect(earlier / searches, `earlier ${earlier}, searches ${searches}, listed ${listed}`).toBeLessThanOrEqual(40);
});

interface Series {
  name: string;
  symbol: string;
  input: Partial<Record<ContextTimeframe, FormationBar[]>>;
  trend: TrendSettings;
  /** pencere (from, to]: bu aralıkta kapanan her mum sorulur */
  from: number;
  to: number;
}

const rowsToBars = (rows: readonly VanishRow[]): FormationBar[] => rows.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));

/** Tek zaman dilimi; pencere serinin `share` payından sonrası (öncesi trend ve geçmiş penceresi için ön koşu) */
function single(name: string, symbol: string, tf: ContextTimeframe, bars: FormationBar[], trend: TrendSettings, share = 0.4): Series {
  const i0 = Math.max(60, Math.floor(bars.length * share));
  const dur = TIMEFRAME_SEC[tf];
  return { name, symbol, input: { [tf]: bars }, trend, from: bars[i0].time + dur, to: bars[bars.length - 1].time + dur };
}

const fixture = (name: string): Series => {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  return single(name, fx.symbol, fx.timeframe as ContextTimeframe, fx.bars as FormationBar[], trendOf(fx.bars));
};

function xauMulti(): Series {
  const m15 = rowsToBars(XAUUSD_M15_0925_1008);
  const to = m15[m15.length - 1].time + 900;
  const h1 = rowsToBars(XAUUSD_H1_0928_1008).filter((b) => b.time + 3600 <= to);
  const h4 = rowsToBars(XAUUSD_H4_0908_1028).filter((b) => b.time + 4 * 3600 <= to);
  return { name: 'XAUUSD H4+H1+M15', symbol: 'XAUUSD', input: { H4: h4, H1: h1, M15: m15 }, trend: CHART_TREND_HL2, from: to - 3 * 86400, to };
}

const FIXTURES = [
  'obo-buy-h4-01',
  'obo-buy-h4-02',
  'obo-sell-h4-01',
  'obo-gone-h4-01',
  'obo-libra-h4-01',
  'f2618-buy-h4-01',
  'f2618-sell-h4-01',
  'f2618-sell-h4-02',
  'f2618-sell-h4-03',
  'f2618-open-h4-01',
  'f2618-vol-h4-01',
  'lib-buy-h4-01',
  'lib-gone-h4-01',
  'lib-zigzag-h4-01',
  'cdt-top-h4-01',
  'cdt-bottom-h4-01',
  'tdf-flag-h4-01',
  'tdf-tri-h4-01',
  'tdf-bowl-h4-01',
  'tdf-box-h4-01',
];

const SERIES: (() => Series)[] = [
  ...FIXTURES.map((n) => () => fixture(n)),
  () => single('EURUSD H1', 'EURUSD', 'H1', rowsToBars(EURUSD_H1_0817_0831), CHART_TREND_HL2, 0.35),
  () => single('EURUSD H4', 'EURUSD', 'H4', rowsToBars(EURUSD_H4_0720_0914), CHART_TREND_HL2, 0.35),
  () => single('XAUUSD M15', 'XAUUSD', 'M15', rowsToBars(XAUUSD_M15_0925_1008), CHART_TREND_HL2, 0.35),
  xauMulti,
];

const contextOf = (s: Series) => new FormationContext(s.symbol, Object.fromEntries(Object.entries(s.input).map(([tf, bars]) => [tf, { bars, missing: [] }])), { trend: s.trend });

/** Pencerede kapanan her (zaman dilimi, kapanış) çifti */
const closesOf = (s: Series): [ContextTimeframe, number][] =>
  (Object.keys(s.input) as ContextTimeframe[]).flatMap((tf) =>
    s.input[tf]!.map((b) => [tf, b.time + TIMEFRAME_SEC[tf]] as [ContextTimeframe, number]).filter(([, c]) => c > s.from && c <= s.to),
  );

/** Tohumlu karıştırma (testi tekrarlanabilir tutar) */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = [...list];
  let x = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    const j = (x >>> 0) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

type Order = 'asc' | 'desc' | 'random';

/**
 * Bir yolla (`lazy`) ve bir sırayla bütün kapanışların gösterilen işlemi ve sonda defter. Önce pencerenin ilk kapanışında bir tarama (çekirdek formasyonların aramasını
 * ve defterin `tradeAt`'ını kurar), sonra her formasyon için her kapanış sırayla sorulur; defter en sonda okunur (yeni yolda ertelenen yeniden ölçümler o an koşar).
 */
function runOf(s: Series, lazy: boolean, order: Order): { shown: Map<string, string>; ledger: string[] } {
  earlierLazy.on = lazy;
  try {
    clearShownMemo();
    const ctx = contextOf(s);
    const closes = closesOf(s);
    scanFormations(ctx, Math.min(...closes.map(([, c]) => c)));
    const sorted = [...closes].sort((a, b) => a[1] - b[1]);
    const asked = { asc: sorted, desc: [...sorted].reverse(), random: shuffled(closes, 0x1205a25) }[order];
    const shown = new Map<string, string>();
    const ledger: string[] = [];
    for (const form of CORE_FORMS) {
      const book = tradeLedgerOf(ctx, form);
      const tradeAt = book.tradeAt;
      if (!tradeAt) continue;
      for (const [tf, c] of asked) {
        const r = tradeAt(tf, c);
        shown.set(`${form}|${tf}|${c}`, `${r.key}|${r.points}|${r.verdict}`);
      }
      for (const t of book.trades.values()) {
        const tr = t.candidate.trade!;
        ledger.push(
          [form, t.tf, t.key, t.points, t.entryTime, t.endTime, t.measuredTo, t.candidate.verdict, tr.stop, tr.tp1, tr.tp2, tr.status!.kind, tr.status!.endIdx, JSON.stringify(t.candidate.points)].join('|'),
        );
      }
    }
    return { shown, ledger };
  } finally {
    earlierLazy.on = true;
  }
}

/** Geçmiş kaydı (yalıtılmış bağlam: defter her aramada hemen yazılır) */
function historyOf(s: Series, lazy: boolean): string[] {
  earlierLazy.on = lazy;
  try {
    clearShownMemo();
    return shownTrades(contextOf(s), s.from, s.to).map((t) => `${t.form}|${t.tf}|${t.key}|${t.points}|${t.verdict}|${t.entryTime}`);
  } finally {
    earlierLazy.on = true;
  }
}

/** Defterin içeriği (sıra dahil), her çekirdek formasyon için */
function ledgerOf(ctx: FormationContext): string[] {
  const out: string[] = [];
  for (const form of CORE_FORMS) {
    for (const t of tradeLedgerOf(ctx, form).trades.values()) {
      const tr = t.candidate.trade!;
      out.push([form, t.tf, t.key, t.points, t.entryTime, t.endTime, t.measuredTo, t.candidate.verdict, tr.stop, tr.tp1, tr.status!.kind, tr.status!.endIdx, JSON.stringify(t.candidate.points)].join('|'));
    }
  }
  return out;
}

lazyTest('FRM-59: ertelenen defter sonradan okununca aynı: son mum yerinde değişse de, yeni mumla yeni bağlam kurulsa da (M15 mock sayfası)', () => {
  const NOW = '2026-12-04T12:21:00Z';
  // hemen okunan defter (tarama biter bitmez)
  clearShownMemo();
  const first = m15Page(NOW);
  scanFormations(first.ctx, first.at);
  const now = ledgerOf(first.ctx);
  expect(now.length, 'defterde işlem var').toBeGreaterThan(50);
  // ertelenen yeniden ölçüm mum dizisi tutmaz, `at` kapanışına kadarki mumları bağlamdan yeniden keser: bağlamın son iki mumu (canlı mum ve son kapanmış mum) yerinde
  // güncellenir, sonra okunur. Geçmiş aramaların kapanışları bu mumlardan öncedir, sonuç aynı kalır
  clearShownMemo();
  const live = m15Page(NOW);
  scanFormations(live.ctx, live.at);
  for (const tf of live.ctx.timeframes()) {
    for (const bar of live.ctx.series(tf)!.bars.slice(-2)) Object.assign(bar, { high: bar.high + 5, low: bar.low - 5, close: bar.close + 3 });
  }
  expect(ledgerOf(live.ctx), 'son mum yerinde değişti').toEqual(now);
  // bağlam yeni mumla yenilenir (sayfa her yeni mumda yeni bir bağlam kurar, merkzettel ortak): eski bağlamın defteri sonra okunur
  clearShownMemo();
  const old = m15Page(NOW);
  scanFormations(old.ctx, old.at);
  const next = m15Page('2026-12-04T12:36:00Z');
  scanFormations(next.ctx, next.at);
  expect(ledgerOf(old.ctx), 'yeni mumla yeni bağlam').toEqual(now);
});

lazyTest('FRM-59: her kapanışta gösterilen işlem, defter ve geçmiş kaydı eski yolla aynı (artan, azalan, rastgele sıra)', () => {
  test.setTimeout(600_000);
  let compared = 0;
  let entered = 0;
  for (const make of SERIES) {
    const s = make();
    let reference: Map<string, string> | null = null;
    for (const order of ['asc', 'desc', 'random'] as const) {
      const old = runOf(s, false, order);
      const now = runOf(s, true, order);
      expect([...now.shown], `${s.name} (${order}): gösterilen`).toEqual([...old.shown]);
      expect(now.ledger, `${s.name} (${order}): defter`).toEqual(old.ledger);
      // zamandan bağımsız: gösterilen işlem sorgu sırasına bağlı değil
      if (reference === null) reference = old.shown;
      else expect([...old.shown].sort(), `${s.name} (${order}): sıra`).toEqual([...reference].sort());
      compared += old.shown.size;
      entered += [...old.shown.values()].filter((v) => !v.startsWith('null|')).length;
    }
    expect(historyOf(s, true), `${s.name}: geçmiş kaydı`).toEqual(historyOf(s, false));
  }
  // Ön koşul: kapanışlar gerçekten soruldu ve gösterilen işlemler vardı
  expect(compared).toBeGreaterThan(5000);
  expect(entered).toBeGreaterThan(200);
});
