/**
 * Harmoniklerin zon satırları (FRM-60, 1206-A4): `zoneRectAt` (xabcd.ts) her zon üyesinin fraktal mumunu arar. Önce her çağrıda `findIndex` bütün mumları
 * baştan tarıyordu; bugünkü arama geçmiş penceresindeki her tabanı zonlu ölçtüğünden (M15 sayfasında ~2000 ölçüm) bu, harmonik payının en büyük parçasıydı.
 * Şimdi mum dizisi başına bir kez zaman → indeks tablosu kurulur.
 *
 * 1. İş: aynı mum dizisiyle tekrarlanan çağrılarda okunan mum sayısı, dizinin bir kez okunmasıyla sınırlı. Öncesi: her çağrıda üye başına bütün dizi.
 * 2. Eşdeğerlik: her kapanışta harmoniklerin zonlu taraması (aday, kontroller, hüküm, işlem), defter ve geçmiş kaydı tabloyla ve `findIndex` ile aynı
 *    (`zoneTimeIndex.on = false`); kapanışlar artan, azalan ve rastgele sırayla sorulur (tablo görünüm başına kurulur, sıra onu bozmamalı).
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { shownTrades } from '../../src/lib/formation/history';
import type { ContextTimeframe, TrendSettings } from '../../src/lib/formation/params';
import type { Env } from '../../src/lib/formation/reasons';
import { scanFormations, type ScanFormation } from '../../src/lib/formation/scan';
import { clearShownMemo, tradeLedgerOf } from '../../src/lib/formation/shownTrade';
import type { FormationBar } from '../../src/lib/formation/types';
import { zoneRectAt, zoneTimeIndex } from '../../src/lib/formation/xabcd';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import { CHART_TREND_HL2, named, trendOf } from '../fixtures/formation-trend';
import { EURUSD_H4_0720_0914, type VanishRow } from '../fixtures/formation-vanish-rows';
import { XAUUSD_H1_0928_1008, XAUUSD_H4_0908_1028 } from '../fixtures/formation-vanish-xau-rows';

const zoneTest = (title: string, fn: () => void) => test(title, { tag: '@FRM-60' }, fn);

/** `zoneRectAt` kullanan formasyonlar (zon satırları GAR-10, BAT-11, BUT-12, CRB-12, CYP-09) */
const HARMONICS = ['GAR', 'BAT', 'BUT', 'CRB', 'CYP'] as const satisfies readonly ScanFormation[];
const ZONE_RULES = new Set(['GAR-10', 'BAT-11', 'BUT-12', 'CRB-12', 'CYP-09']);

zoneTest('FRM-60: zon üyesinin mumu, mum dizisi başına bir kez aranır (okunan mum sayısı)', () => {
  const tf: ContextTimeframe = 'H1';
  const dur = TIMEFRAME_SEC[tf];
  const plain: FormationBar[] = Array.from({ length: 2000 }, (_, i) => ({ time: 1_700_000_000 + i * dur, open: 1, high: 2, low: 0.5, close: 1.5 }));
  let reads = 0;
  const bars = new Proxy(plain, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const env = { views: new Map([[tf, { bars }]]) } as unknown as Env;
  // üyeler dizinin sonunda: `findIndex` her biri için neredeyse bütün diziyi okur
  const members = [1990, 1993, 1996].map((i) => ({ time: plain[i - 10].time, rect: { top: 2 + i / 1e4, bottom: 1 } }));
  const zone = { tf, members };
  const calls = 200;
  let met = 0;
  for (let k = 0; k < calls; k++) if (zoneRectAt(env, zone, plain[plain.length - 1].time + dur) !== null) met++;
  // ön koşul: zon her çağrıda görünür (üyelerin fraktalı ve sağ komşuları kapandı)
  expect(met).toBe(calls);
  // bir kez bütün dizi (tablo) + çağrı ve üye başına birkaç okuma; öncesi: çağrı ve üye başına ~1980 okuma (~1,2 milyon)
  expect(reads, `okunan mum ${reads}`).toBeLessThanOrEqual(plain.length + 4 * calls * members.length);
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

/** Tek zaman dilimi; pencere serinin `share` payından sonrası (öncesi trend, zonlar ve geçmiş penceresi için ön koşu) */
function single(name: string, symbol: string, tf: ContextTimeframe, bars: FormationBar[], trend: TrendSettings, share: number): Series {
  const i0 = Math.max(60, Math.floor(bars.length * share));
  const dur = TIMEFRAME_SEC[tf];
  return { name, symbol, input: { [tf]: bars }, trend, from: bars[i0].time + dur, to: bars[bars.length - 1].time + dur };
}

const fixture = (name: string): Series => {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  return single(name, fx.symbol, fx.timeframe as ContextTimeframe, fx.bars as FormationBar[], trendOf(fx.bars), 0.6);
};

/** Üç zaman dilimi: zonlar formasyonun ve daha yüksek zaman diliminin mumlarından (`zoneTfCounts`), her biri kendi mum dizisiyle */
function xauMulti(): Series {
  const m15 = rowsToBars(XAUUSD_M15_0925_1008);
  const to = m15[m15.length - 1].time + 900;
  const h1 = rowsToBars(XAUUSD_H1_0928_1008).filter((b) => b.time + 3600 <= to);
  const h4 = rowsToBars(XAUUSD_H4_0908_1028).filter((b) => b.time + 4 * 3600 <= to);
  return { name: 'XAUUSD H4+H1+M15', symbol: 'XAUUSD', input: { H4: h4, H1: h1, M15: m15 }, trend: CHART_TREND_HL2, from: to - 86400, to };
}

const FIXTURES = ['gar-buy-h4-01', 'gar-sell-h4-01', 'bat-buy-h4-01', 'bat-sell-h4-01', 'but-buy-h4-01', 'but-sell-h4-01', 'crb-buy-h4-01', 'crb-sell-h4-01', 'cyp-buy-h4-01', 'cyp-sell-h4-01', 'cyp-lib-h4-01'];

const SERIES: (() => Series)[] = [...FIXTURES.map((n) => () => fixture(n)), () => single('EURUSD H4', 'EURUSD', 'H4', rowsToBars(EURUSD_H4_0720_0914), CHART_TREND_HL2, 0.6), xauMulti];

const contextOf = (s: Series) => new FormationContext(s.symbol, Object.fromEntries(Object.entries(s.input).map(([tf, bars]) => [tf, { bars, missing: [] }])), { trend: s.trend });

/** Pencerede kapanan her kapanış (bütün zaman dilimleri) */
const closesOf = (s: Series): number[] => [
  ...new Set((Object.keys(s.input) as ContextTimeframe[]).flatMap((tf) => s.input[tf]!.map((b) => b.time + TIMEFRAME_SEC[tf]).filter((c) => c > s.from && c <= s.to))),
];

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

/** Bir yolla (`indexed`) ve bir sırayla her kapanışın harmonik taraması (aday bütünüyle) ve sonda defter; zon satırı karşılanan aday sayısı ön koşul için */
function runOf(s: Series, indexed: boolean, order: Order): { scans: Map<number, string>; ledger: string[]; zoneMet: number } {
  zoneTimeIndex.on = indexed;
  try {
    clearShownMemo();
    const ctx = contextOf(s);
    const sorted = closesOf(s).sort((a, b) => a - b);
    const asked = { asc: sorted, desc: [...sorted].reverse(), random: shuffled(sorted, 0x1206a4) }[order];
    const scans = new Map<number, string>();
    let zoneMet = 0;
    for (const c of asked) {
      const hits = scanFormations(ctx, c, HARMONICS);
      zoneMet += hits.filter((h) => h.candidate.checks.some((k) => ZONE_RULES.has(k.id) && k.state === 'met')).length;
      scans.set(c, JSON.stringify(hits));
    }
    const ledger: string[] = [];
    for (const form of HARMONICS) {
      for (const t of tradeLedgerOf(ctx, form).trades.values()) ledger.push(`${form}|${t.tf}|${t.key}|${t.points}|${t.entryTime}|${t.endTime}|${t.measuredTo}|${JSON.stringify(t.candidate)}`);
    }
    return { scans, ledger, zoneMet };
  } finally {
    zoneTimeIndex.on = true;
  }
}

/** Geçmiş kaydı (yalıtılmış bağlam, zonlu tam ölçüm) */
function historyOf(s: Series, indexed: boolean): string {
  zoneTimeIndex.on = indexed;
  try {
    clearShownMemo();
    return JSON.stringify(shownTrades(contextOf(s), s.from, s.to).filter((t) => (HARMONICS as readonly string[]).includes(t.form)));
  } finally {
    zoneTimeIndex.on = true;
  }
}

zoneTest('FRM-60: her kapanışta harmonik taraması, defter ve geçmiş kaydı findIndex yoluyla aynı (artan, azalan, rastgele sıra)', () => {
  test.setTimeout(900_000);
  let compared = 0;
  let zoneMet = 0;
  let recorded = 0;
  for (const make of SERIES) {
    const s = make();
    for (const order of ['asc', 'desc', 'random'] as const) {
      const old = runOf(s, false, order);
      const now = runOf(s, true, order);
      expect(now.scans.size, `${s.name} (${order}): kapanış sayısı`).toBe(old.scans.size);
      for (const [c, scan] of old.scans) expect(now.scans.get(c), `${s.name} (${order}): kapanış ${c}`).toBe(scan);
      expect(now.ledger, `${s.name} (${order}): defter`).toEqual(old.ledger);
      compared += old.scans.size;
      zoneMet += old.zoneMet;
    }
    const oldHistory = historyOf(s, false);
    expect(historyOf(s, true), `${s.name}: geçmiş kaydı`).toBe(oldHistory);
    recorded += (JSON.parse(oldHistory) as unknown[]).length;
  }
  // Ön koşul: kapanışlar gerçekten soruldu, zon satırları karşılandı (tablo sonuca giriyor) ve geçmiş kaydında harmonik işlem vardı
  expect(compared).toBeGreaterThan(1000);
  expect(zoneMet, 'zon satırı karşılanan aday').toBeGreaterThan(100);
  expect(recorded, 'geçmiş kaydında harmonik işlem').toBeGreaterThan(5);
});
