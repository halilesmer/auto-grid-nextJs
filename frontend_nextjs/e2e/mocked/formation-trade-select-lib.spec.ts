/**
 * Ortak seçim yardımcısı (1203-P1 Adım 2, P1.4 = c, P1.5 = b): beş formasyon (OBO, LIB, CDT, 2618, TDF) sonraki PR'larda bu yardımcıyla seçer.
 * Bu PR'da çağıran formasyon yok; testler sentetik bir formasyonla ("TST") çalışır: her kurulum (setup) belli mumlar arasında güncel tabanlar arasında
 * görünür, sonra eski taban olarak kalır; girişi, stopu ve tek hedefi sabittir; durum `tradeStatusOf` ile mumlardan hesaplanır.
 *
 * Ölçülenler: `finishedBefore` (bitmiş işlem seçimden düşer, son mumda biten bir kez görünür), kural B tembel (girişinde gösterilmeyen işlem hiç
 * gösterilmez; giriş yoksa `tradeAt` hiç hesaplanmaz), açık işleme öncelik (eski tabanda koşan işlem daha iyi tabanı yener), aynı mum kuralı
 * (1202-A3.2.3), hayalet kuralı, işlem kimliğinde girişten sonra kayan nokta yok, `recordShown` + `noteTrade` + `ledger.tradeAt`, eski taban araması.
 */
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { buildEnv, type Env } from '../../src/lib/formation/reasons';
import { tradeKey, tradeLedgerOf } from '../../src/lib/formation/shownTrade';
import { earlierBases, earlierIndexOf, tradeSearchOf, tradeSelectWork } from '../../src/lib/formation/tradeSelect';
import { tradeStatusOf } from '../../src/lib/formation/tradeStatus';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';
import { FIXTURE_TREND } from '../fixtures/formation-trend';
import { H4, barsOf, plain, type Row } from '../fixtures/formation-rows';

const select = (title: string, fn: () => void) => test(title, { tag: '@FRM-54' }, fn);

const N = 80;
const FLAT: Row = plain(100, 100);
const STOP: Row = [100, 100.1, 94, 94.5];
const TARGET: Row = [100, 110.5, 99.9, 100];

interface Setup {
  id: string;
  /** Güncel tabanlar arasında görünür: from ≤ son mum ≤ to; to'dan sonra eski taban */
  from: number;
  to: number;
  /** Giriş mumu (girişten önce aday girişsizdir) */
  entryIdx: number;
  entry?: number;
  stop?: number;
  /** Tabanın sabit noktası P'nin mumu (kimlikte); M her kapanışta kayar (kimlikte yok) */
  p?: number;
  misses: number;
}

function series(events: Record<number, Row>, n = N): FormationBar[] {
  return barsOf(Array.from({ length: n }, (_, i) => events[i] ?? FLAT));
}

const closeOf = (bars: FormationBar[], idx: number) => bars[idx].time + H4;

/** Sentetik formasyon: bir bağlam, kurulum listesi, `tradeSearchOf` */
function world(events: Record<number, Row>, setups: Setup[], n = N) {
  const bars = series(events, n);
  const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: FIXTURE_TREND });
  const misses = new WeakMap<Candidate, number>();
  const candidateOf = (s: Setup, env: Env): Candidate => {
    const b = env.views.get('H4')!.bars;
    const last = b.length - 1;
    const entry = s.entry ?? 100;
    const stop = s.stop ?? 95;
    const entered = last >= s.entryIdx;
    const status = entered ? tradeStatusOf({ bars: b, entryIdx: s.entryIdx, side: 'buy', entry, stop, emergencyStop: null, fixed: { tp1: 110 } }) : undefined;
    const c: Candidate = {
      code: 'TST', side: 'buy', tf: 'H4', checks: [], drawings: [], verdict: 'valid',
      points: { P: { time: b[s.p ?? s.from].time, price: entry }, M: { time: b[last].time, price: last } },
      trade: entered
        ? { entry, stop, emergencyStop: null, tp1: 110, reason: {}, status, entryIdx: s.entryIdx, single: true }
        : { entry: null, stop: null, emergencyStop: null, tp1: null, reason: {} },
    };
    misses.set(c, s.misses);
    return c;
  };
  const search = tradeSearchOf(ctx, {
    form: 'TST',
    points: ['P'],
    misses: (c) => misses.get(c) ?? 99,
    compare: (a, b) => (misses.get(a) ?? 99) - (misses.get(b) ?? 99),
    measure: (env, tf) => {
      const last = env.views.get(tf)!.bars.length - 1;
      return {
        recent: setups.filter((s) => s.from <= last && last <= s.to).map((s) => candidateOf(s, env)),
        earlier: setups.filter((s) => s.to < last).map((s) => candidateOf(s, env)),
      };
    },
  });
  /** Son mumu `idx` olan kapanışta gösterilen kurulumun kimliği (P noktasından) */
  const shownAt = (idx: number): string | null => {
    const at = closeOf(bars, idx);
    const c = search.shownAt(buildEnv(ctx, at, 'H4')!, 'H4', at);
    if (!c) return null;
    const pTime = c.points.P.time;
    return setups.find((s) => bars[s.p ?? s.from].time === pTime && (s.entry ?? 100) === (c.trade?.entry ?? s.entry ?? 100))?.id ?? '?';
  };
  return { bars, ctx, search, shownAt };
}

select('finishedBefore: bitmiş işlem seçimden düşer; bittiği mumda bir kez görünür', () => {
  const w = world({ 15: STOP }, [
    { id: 'A', from: 5, to: N - 1, entryIdx: 10, misses: 0 },
    { id: 'B', from: 5, to: N - 1, entryIdx: 99, p: 6, misses: 1 },
  ]);
  expect(w.shownAt(12)).toBe('A');
  expect(w.shownAt(15)).toBe('A');
  expect(w.shownAt(16)).toBe('B');
  expect(w.shownAt(40)).toBe('B');
});

select('Kural B tembel: girişinde gösterilmeyen işlem gösterilmez; girilmiş aday yoksa tradeAt hiç hesaplanmaz', () => {
  const w = world({}, [
    { id: 'C', from: 25, to: N - 1, entryIdx: 22, misses: 0 },
    { id: 'D', from: 5, to: N - 1, entryIdx: 99, misses: 1 },
  ]);
  expect(w.shownAt(30)).toBe('D');
  const lazy = world({}, [{ id: 'E', from: 5, to: N - 1, entryIdx: 99, misses: 0 }]);
  const before = tradeSelectWork.tradeAt;
  expect(lazy.shownAt(30)).toBe('E');
  expect(tradeSelectWork.tradeAt).toBe(before);
});

select('Açık işleme öncelik: eski tabanda koşan işlem daha iyi güncel tabanı yener; bitince düşer', () => {
  const w = world({ 60: TARGET }, [
    { id: 'F', from: 5, to: 40, entryIdx: 30, misses: 1 },
    { id: 'G', from: 41, to: N - 1, entryIdx: 99, misses: 0 },
  ]);
  expect(w.shownAt(30)).toBe('F');
  expect(w.shownAt(45)).toBe('F');
  expect(w.shownAt(60)).toBe('F');
  expect(w.shownAt(61)).toBe('G');
});

select('Öncelik: güncel tabandaki koşan işlem, girişi Geçmiş penceresinden önce olsa da öncelikli (xabcd gibi; pencere yalnız eski tabanlar için)', () => {
  // H4 penceresi 120 gün = 720 mum; giriş 30. mumda, son mum 790: giriş pencerenin önünde, taban hâlâ güncel
  const n = 800;
  const w = world({}, [
    { id: 'F', from: 5, to: n - 1, entryIdx: 30, misses: 1 },
    { id: 'G', from: 41, to: n - 1, entryIdx: 9999, misses: 0 },
  ], n);
  expect(w.shownAt(790)).toBe('F');
  // eski tabanda (artık güncel değil) aynı işlem: pencere dışı girişle öncelik yok
  const old = world({}, [
    { id: 'F', from: 5, to: 400, entryIdx: 30, misses: 1 },
    { id: 'G', from: 41, to: n - 1, entryIdx: 9999, misses: 0 },
  ], n);
  expect(old.shownAt(790)).toBe('G');
});

select('Aynı mum (1202-A3.2.3): koşan işlem son mumda biter ve en iyi taban aynı mumda girer: yeni giriş gösterilir', () => {
  const w = world({ 60: TARGET }, [
    { id: 'F', from: 5, to: 40, entryIdx: 30, misses: 1 },
    { id: 'H', from: 41, to: N - 1, entryIdx: 60, p: 41, misses: 0 },
  ]);
  expect(w.shownAt(45)).toBe('F');
  expect(w.shownAt(60)).toBe('H');
  expect(w.shownAt(65)).toBe('H');
});

select('Hayalet: girişte gösterilen taban bittikten sonra aynı işlem başka tabanla (başka stopla) geri gelmez', () => {
  const w = world({ 15: STOP }, [
    { id: 'I', from: 5, to: N - 1, entryIdx: 10, stop: 95, misses: 0 },
    { id: 'J', from: 12, to: N - 1, entryIdx: 10, stop: 90, p: 12, misses: 1 },
    { id: 'K', from: 5, to: N - 1, entryIdx: 99, p: 6, misses: 2 },
  ]);
  expect(w.shownAt(10)).toBe('I');
  expect(w.shownAt(20)).toBe('K');
});

select('Kimlik ve defter: kayan nokta (M) kimlikte yok; recordShown, noteTrade ve ledger.tradeAt dolu', () => {
  const w = world({ 60: TARGET }, [
    { id: 'F', from: 5, to: 40, entryIdx: 30, misses: 1 },
    { id: 'G', from: 41, to: N - 1, entryIdx: 99, misses: 0 },
  ]);
  for (const idx of [30, 35, 45, 61]) w.shownAt(idx);
  const ledger = tradeLedgerOf(w.ctx, 'TST');
  // F her kapanışta başka M ile ölçüldü; kimlik P ile tek işlem kalır
  const trades = [...ledger.trades.values()];
  expect(trades).toHaveLength(1);
  expect(trades[0].points).toBe(`${w.bars[5].time}@100`);
  expect(trades[0].endTime).toBe(w.bars[60].time);
  const shown = ledger.tradeAt!('H4', closeOf(w.bars, 30));
  expect(shown.key).toBe(tradeKey(trades[0].candidate, w.bars));
  expect(shown.points).toBe(trades[0].points);
  expect(shown.verdict).toBe('valid');
  // daha önce sorulmamış bir kapanış zonsuz yeniden hesaplanır (giriş mumu)
  expect(ledger.tradeAt!('H4', closeOf(w.bars, 33)).key).toBe(shown.key);
});

select('Defter okunduktan sonra yeni ölçüm hemen deftere girer: canlı yineleyici aynı döngüde görür (1204-A2.5, history.ts)', () => {
  const w = world({}, [
    { id: 'F', from: 5, to: N - 1, entryIdx: 30, misses: 0 },
    { id: 'H', from: 41, to: N - 1, entryIdx: 50, p: 41, entry: 101, misses: 1 },
  ]);
  w.shownAt(35);
  const ledger = tradeLedgerOf(w.ctx, 'TST');
  const seen: string[] = [];
  // history.ts gezer gibi: canlı yineleyici, döngüde yeni bir kapanış hesaplanır (tradeAt gibi); onun yeni işlemi aynı döngüde görünür
  for (const tr of ledger.trades.values()) {
    seen.push(tr.points);
    if (seen.length === 1) w.shownAt(55);
  }
  expect(seen).toEqual([`${w.bars[5].time}@100`, `${w.bars[41].time}@101`]);
});

select('earlierBases: pencere içindeki eski tabanlar, en yeni önce, her taban bir kez, güncel tabanlar hariç', () => {
  const bars = series({});
  const basesAt = (k: number) => [{ id: `b${Math.floor(k / 10)}` }, { id: 'always' }];
  const out = earlierBases({ bars, windowStart: bars[25].time, basesAt, keyOf: (b) => b.id });
  expect(out.map((o) => [o.base.id, o.at])).toEqual([['b6', 69], ['b5', 59], ['b4', 49], ['b3', 39], ['b2', 29]]);
  // yalnız değişim zamanları verilse de pencerenin ilk mumu bakılır: oradan pencereye uzanan taban kaçmaz
  const sparse = earlierBases({ bars, windowStart: bars[25].time, basesAt, keyOf: (b) => b.id, times: [69] });
  expect(sparse.map((o) => [o.base.id, o.at])).toEqual([['b6', 69], ['b2', 25]]);
});

select('earlierIndexOf: aynı eski tabanlar kümesi (earlierBases ile), artımlı; kısa mum listesi aynı indeksi kullanır', () => {
  const bars = series({});
  const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: FIXTURE_TREND });
  // tabanlar her 10 mumda değişir; "always" hep geçerli, "gone" yalnız 30-49 arası, "back" 20-29 ve 60 sonrası
  const basesAt = (_: readonly FormationBar[], k: number) => [
    { id: `b${Math.floor(k / 10)}` },
    { id: 'always' },
    ...(k >= 30 && k < 50 ? [{ id: 'gone' }] : []),
    ...((k >= 20 && k < 30) || k >= 60 ? [{ id: 'back' }] : []),
  ];
  const changeTimes = () => [9, 19, 29, 39, 49, 59, 69].map((k) => k + 1);
  const index = earlierIndexOf<{ id: string }>(ctx, { form: 'TST-INDEX', keyOf: (b) => b.id, basesAt, changeTimes });
  const ids = (xs: { id: string }[]) => xs.map((b) => b.id).sort();
  const viaHelper = (windowStart: number, current: string[]) =>
    ids(earlierBases({ bars, windowStart, basesAt: (k) => basesAt(bars, k), keyOf: (b) => b.id, times: changeTimes().filter((k) => k < bars.length - 1) }).map((o) => o.base).filter((b) => !current.includes(b.id)));
  const current = ['b7', 'always', 'back'];
  for (const start of [25, 45, 65]) expect(ids(index({ tf: 'H4', bars, windowStart: bars[start].time, current: new Set(current) })), `Fenster ab ${start}`).toEqual(viaHelper(bars[start].time, current));
  // eine kürzere Liste (früherer Schluss) findet nur Tabanlar, die bis dahin galten
  const head = bars.slice(0, 41);
  expect(ids(index({ tf: 'H4', bars: head, windowStart: bars[0].time, current: new Set(['b4', 'always', 'gone']) }))).toEqual(['b1', 'b2', 'b3', 'back']);
});
