/**
 * BKT-32 (saf): formasyon backtest'i sayıları (1208-B1 adım 2): istatistik, gruplar, bulgular, pasta payları, sıralama.
 * Tasarım prototipinde bulunan mantık hataları burada test olarak sabittir.
 */
import { expect, test } from '@playwright/test';
import { backtestStats, findingsOf, groupStats, pieSlices, sortGroups } from '../../src/lib/formation/backtestStats';
import type { HistoryRow } from '../../src/lib/formation/historyView';

const TAG = { tag: '@BKT-32' };

const at = (month: number, day: number, hour = 0) => Date.UTC(2026, month - 1, day, hour) / 1000;

let seq = 0;
const row = (over: Partial<HistoryRow>): HistoryRow => ({
  key: `k${String((seq += 1)).padStart(4, '0')}`, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 1, status: 'target', big_open: false, reentry_open: false,
  end_time: at(1, 5), result_r: 1, entry_time: over.end_time ?? at(1, 5), valid_at: at(1, 2), partial: false, checked_to: at(4, 1), ...over,
});
/** `rs` kadar satır; her biri ayrı günde kapanır */
const rows = (rs: (number | null)[], over: Partial<HistoryRow> = {}, month = 1): HistoryRow[] => rs.map((r, i) => row({ result_r: r, end_time: at(month, i + 1), ...over }));
const times = (n: number, r: number): number[] => Array.from({ length: n }, () => r);

// elle hesap: kapanış sırasıyla +2 −1 | −1 −1 +1,5 | +0,5 ve bir R'siz satır
const HAND = [
  row({ end_time: at(2, 12), result_r: 1.5 }),
  row({ end_time: at(1, 5), result_r: 2 }),
  row({ end_time: at(3, 3), result_r: 0.5 }),
  row({ end_time: at(2, 3), result_r: -1 }),
  row({ end_time: at(1, 20), result_r: -1 }),
  row({ end_time: at(3, 4), result_r: null }),
  row({ end_time: at(2, 7), result_r: -1 }),
];

test('backtestStats: elle hesaplanmış veri (toplam, ortalama, isabet, kâr faktörü, düşüş, aylar, puan)', TAG, () => {
  const s = backtestStats(HAND);
  expect(s.n).toBe(6);
  expect(s.noR).toBe(1);
  expect(s.totalR).toBeCloseTo(1, 10);
  expect(s.avgR).toBeCloseTo(1 / 6, 10);
  expect(s.hitRate).toBeCloseTo(0.5, 10);
  expect(s.profitFactor).toBeCloseTo(4 / 3, 10);
  // birikimli: 2, 1, 0, −1, 0,5, 1 → tepe 2, dip −1
  expect(s.maxDrawdown).toBeCloseTo(3, 10);
  expect(s.months).toEqual([
    { month: '2026-01', totalR: 1, n: 2 },
    { month: '2026-02', totalR: -0.5, n: 3 },
    { month: '2026-03', totalR: 0.5, n: 1 },
  ]);
  expect(s.positiveMonths).toBe(2);
  expect(s.score).toBeCloseTo((1 / 6) * Math.sqrt(6), 10);
  expect(s.confidence).toBe('few');
});

test('result_r null olan satır R hesaplarına girmez, ayrı sayılır', TAG, () => {
  const s = backtestStats(rows([null, null]));
  expect(s).toMatchObject({ n: 0, noR: 2, totalR: 0, avgR: 0, hitRate: 0, profitFactor: null, maxDrawdown: 0, months: [], positiveMonths: 0, score: 0, confidence: 'few' });
  expect(backtestStats(rows([2, null]))).toMatchObject({ n: 1, noR: 1, totalR: 2, avgR: 2, hitRate: 1 });
});

test('kâr faktörü: kayıp yoksa "noLoss", yalnız kayıpsa 0', TAG, () => {
  expect(backtestStats(rows([1, 2])).profitFactor).toBe('noLoss');
  expect(backtestStats(rows([-1, -1])).profitFactor).toBe(0);
  expect(backtestStats(rows([0])).profitFactor).toBeNull();
});

test('düşüş sıfırdan başlar; aynı anda kapananlar tek adımdır (satır adı sırası sonucu değiştirmez)', TAG, () => {
  expect(backtestStats(rows([-1, -1, 3])).maxDrawdown).toBe(2);
  const same = (a: number, b: number) => [row({ key: 'a', result_r: a, end_time: at(1, 1) }), row({ key: 'b', result_r: b, end_time: at(1, 1) })];
  expect(backtestStats(same(2, -1)).maxDrawdown).toBe(0);
  expect(backtestStats(same(-1, 2)).maxDrawdown).toBe(0);
});

test('düşüş kapanış zamanına göre hesaplanır: girdi sırası ya da mumun açılışı değil', TAG, () => {
  const shuffled = [row({ result_r: -1, end_time: at(1, 1) }), row({ result_r: 3, end_time: at(1, 3) }), row({ result_r: -1, end_time: at(1, 2) })];
  expect(backtestStats(shuffled).maxDrawdown).toBe(2);
  // D1 mumu önce açılır ama H1 mumundan sonra kapanır: +3, −1, −1
  const mixed = [
    row({ tf: 'D1', result_r: -1, end_time: at(1, 1) }),
    row({ tf: 'H1', result_r: 3, end_time: at(1, 1, 12) }),
    row({ tf: 'H1', result_r: -1, end_time: at(1, 3) }),
  ];
  expect(backtestStats(mixed).maxDrawdown).toBe(2);
});

test('ay: işlemin açıldığı UTC ayı; düşüş yine kapanış sırasıyla (1213-A1.4.4.2)', TAG, () => {
  expect(backtestStats([row({ entry_time: at(1, 31, 20), end_time: at(3, 1) })]).months[0].month).toBe('2026-01');
  expect(backtestStats([row({ entry_time: at(2, 1), end_time: at(2, 2) })]).months[0].month).toBe('2026-02');
  // açılış sırası +1, −1; kapanış sırası −1, +1 → tepe 0'dan düşüş 1
  const crossed = [row({ result_r: 1, entry_time: at(1, 1), end_time: at(3, 1) }), row({ result_r: -1, entry_time: at(1, 2), end_time: at(2, 1) })];
  expect(backtestStats(crossed).maxDrawdown).toBe(1);
});

test('yuvarlama artığı artı ay ya da kâr sayılmaz', TAG, () => {
  const s = backtestStats(rows([0.1, 0.2, -0.3]));
  expect(s.totalR).toBe(0);
  expect(s.positiveMonths).toBe(0);
  expect(s.score).toBe(0);
});

test('güven etiketi: few, robust, promising, weak', TAG, () => {
  expect(backtestStats(rows(times(7, 3))).confidence).toBe('few');
  expect(backtestStats(rows(times(8, 1))).confidence).toBe('robust');
  expect(backtestStats(rows([1, 1, 1, 1, -0.5, -0.5, -0.5, -0.5])).confidence).toBe('promising');
  expect(backtestStats(rows(times(8, -1))).confidence).toBe('weak');
  // sınırlar: puan tam 1,5 sağlam değil, 1,75 sağlam; puan 0 umut verici değil
  expect(backtestStats(rows(times(16, 0.375))).confidence).toBe('promising');
  expect(backtestStats(rows(times(16, 0.4375))).confidence).toBe('robust');
  expect(backtestStats(rows(times(8, 0))).confidence).toBe('weak');
  // puan yüksek ama üç aydan ikisi ekside: sağlam değil
  const oneMonth = [...rows(times(10, 2)), ...rows([-0.1], {}, 2), ...rows([-0.1], {}, 3)];
  expect(backtestStats(oneMonth).score).toBeGreaterThan(1.5);
  expect(backtestStats(oneMonth).confidence).toBe('promising');
  // yalnız bir eksi ay: sağlam
  expect(backtestStats([...rows(times(10, 2)), ...rows([1], {}, 2), ...rows([-0.1], {}, 3)]).confidence).toBe('robust');
});

test('groupStats: boyut başına ve birleşik; işlemi (R) olmayan grup listeye girmez', TAG, () => {
  const data = [
    ...rows([1, 1], { form: 'BUT', tf: 'H4', symbol: 'EURUSD' }),
    ...rows([-1], { form: 'BUT', tf: 'H1', symbol: 'XAUUSD' }),
    ...rows([2], { form: 'GAR', tf: 'H4', symbol: 'XAUUSD' }),
    ...rows([null], { form: 'CYP', tf: 'D1', symbol: 'GBPUSD' }),
  ];
  expect(groupStats(data, ['form']).map((g) => [g.form, g.stats.n])).toEqual([['GAR', 1], ['BUT', 3]]);
  expect(groupStats(data, ['tf']).map((g) => g.tf)).toEqual(['H4', 'H1']);
  expect(groupStats(data, ['symbol']).map((g) => g.symbol).sort()).toEqual(['EURUSD', 'XAUUSD']);
  expect(groupStats(data, ['form', 'tf']).map((g) => g.key).sort()).toEqual(['BUT|H1', 'BUT|H4', 'GAR|H4']);
  const three = groupStats(data, ['form', 'tf', 'symbol']);
  expect(three).toHaveLength(3);
  expect(three.find((g) => g.key === 'BUT|H4|EURUSD')).toMatchObject({ form: 'BUT', tf: 'H4', symbol: 'EURUSD', stats: { n: 2, totalR: 2 } });
  expect(three.find((g) => g.key === 'BUT|H4|EURUSD')!.rows).toHaveLength(2);
});

test('sortGroups: puan, toplam R, ortalama R, işlem sayısı; girdi değişmez', TAG, () => {
  const groups = groupStats(
    [...rows([5], { form: 'GAR' }), ...rows(times(20, 0.5), { form: 'BUT' }), ...rows(times(4, 3), { form: 'CYP' })],
    ['form'],
  );
  const before = groups.map((g) => g.form);
  expect(sortGroups(groups, 'score').map((g) => g.form)).toEqual(['CYP', 'GAR', 'BUT']);
  expect(sortGroups(groups, 'totalR').map((g) => g.form)).toEqual(['CYP', 'BUT', 'GAR']);
  expect(sortGroups(groups, 'avgR').map((g) => g.form)).toEqual(['GAR', 'CYP', 'BUT']);
  expect(sortGroups(groups, 'n').map((g) => g.form)).toEqual(['BUT', 'CYP', 'GAR']);
  expect(groups.map((g) => g.form)).toEqual(before);
});

test('findingsOf: boş girdi → empty, hiçbir "en iyi" yok, çökme yok', TAG, () => {
  const nothing = { empty: true, enough: false, best: null, bestSymbolOfBest: null, bestTf: null, worstTf: null, bestSymbol: null, worstSymbol: null, avoid: null };
  expect(findingsOf([])).toEqual(nothing);
  expect(findingsOf(rows([null]))).toEqual(nothing);
  expect(backtestStats([])).toMatchObject({ n: 0, noR: 0, totalR: 0, score: 0 });
  expect(groupStats([], ['form', 'tf'])).toEqual([]);
  expect(pieSlices([])).toEqual([]);
});

test('findingsOf: tek kombinasyon → en sağlam o, kaçınılacak yok; kayıpta olsa da ikisi birden olmaz', TAG, () => {
  const good = findingsOf(rows(times(8, 1)));
  expect(good).toMatchObject({ empty: false, enough: true, avoid: null, best: { form: 'BUT', tf: 'H4' } });
  expect(good.bestSymbolOfBest?.symbol).toBe('EURUSD');
  const bad = findingsOf(rows(times(8, -1)));
  expect(bad.best).toMatchObject({ form: 'BUT', tf: 'H4' });
  expect(bad.avoid).toBeNull();
});

test('findingsOf: tek zaman dilimi ve tek ürün → "en zayıf" yok', TAG, () => {
  const f = findingsOf(rows([1, -1]));
  expect(f.bestTf?.tf).toBe('H4');
  expect(f.worstTf).toBeNull();
  expect(f.bestSymbol?.symbol).toBe('EURUSD');
  expect(f.worstSymbol).toBeNull();
});

test('findingsOf: R işlemi olmayan zaman dilimi ve ürün en iyi sayılmaz', TAG, () => {
  const f = findingsOf([...rows([-1], { tf: 'H4' }), ...rows([null], { tf: 'D1', symbol: 'XAUUSD' })]);
  expect(f.bestTf?.tf).toBe('H4');
  expect(f.worstTf).toBeNull();
  expect(f.bestSymbol?.symbol).toBe('EURUSD');
  expect(f.worstSymbol).toBeNull();
});

test('findingsOf: yeterli örnek varsa en sağlam yalnız n ≥ 8 arasından; yoksa enough = false', TAG, () => {
  const lucky = rows([10], { form: 'GAR' });
  const solid = rows(times(8, 0.5), { form: 'BUT' });
  expect(findingsOf([...lucky, ...solid])).toMatchObject({ enough: true, best: { form: 'BUT' } });
  const few = findingsOf([...lucky, ...rows(times(7, 0.5), { form: 'BUT' })]);
  expect(few).toMatchObject({ enough: false, best: { form: 'GAR' }, avoid: null });
});

test('findingsOf: en sağlam, ortalamaya ya da toplama göre değil puana göre seçilir', TAG, () => {
  // puan: BUT 3,39 · GAR 4 · CYP 2,5 | ortalamada BUT, toplamda CYP önde
  const f = findingsOf([...rows(times(8, 1.2), { form: 'BUT' }), ...rows(times(25, 0.8), { form: 'GAR' }), ...rows(times(100, 0.25), { form: 'CYP' })]);
  expect(f.best?.form).toBe('GAR');
});

test('findingsOf: en sağlam kombinasyonun en iyi ürünü yalnız o kombinasyonun satırlarından', TAG, () => {
  const f = findingsOf([
    ...rows(times(6, 1), { form: 'BUT', symbol: 'EURUSD' }),
    ...rows(times(2, 3), { form: 'BUT', symbol: 'XAUUSD' }),
    ...rows([9], { form: 'GAR', tf: 'H1', symbol: 'GBPUSD' }),
  ]);
  expect(f.best).toMatchObject({ form: 'BUT', tf: 'H4' });
  expect(f.bestSymbolOfBest).toMatchObject({ symbol: 'XAUUSD', stats: { n: 2 } });
  expect(f.bestTf?.tf).toBe('H1');
  expect(f.worstTf?.tf).toBe('H4');
  expect(f.bestSymbol?.symbol).toBe('GBPUSD');
  expect(f.worstSymbol?.symbol).toBe('EURUSD');
});

test('findingsOf: kaçınılacak yalnız n ≥ 8 ve toplam R < 0', TAG, () => {
  const best = rows(times(8, 2), { form: 'BUT' });
  // n ≥ 8 ama kârda olan en düşük kombinasyon kaçınılacak sayılmaz
  expect(findingsOf([...best, ...rows(times(8, 0.1), { form: 'GAR' })]).avoid).toBeNull();
  // zararda ama az örnek
  expect(findingsOf([...best, ...rows(times(7, -1), { form: 'GAR' })]).avoid).toBeNull();
  // toplamı sıfır olan (eksi yuvarlama artığıyla) kaçınılacak değil
  expect(findingsOf([...best, ...rows([-0.1, -0.2, 0.3, 0, 0, 0, 0, 0], { form: 'GAR' })]).avoid).toBeNull();
  // iki aday: puanı en düşük olan
  const f = findingsOf([...best, ...rows(times(8, -0.5), { form: 'GAR' }), ...rows(times(9, -1), { form: 'CYP' }), ...rows(times(3, -5), { form: 'BAT' })]);
  expect(f.avoid).toMatchObject({ form: 'CYP', tf: 'H4' });
});

test('pieSlices: formasyon başına kazanan sayısı, kazananlar içindeki pay ve kendi isabeti', TAG, () => {
  const slices = pieSlices([
    ...rows([1, 1, 1, -1], { form: 'BUT' }),
    ...rows([2, -1, null], { form: 'GAR' }),
    ...rows([-1], { form: 'CYP' }),
    ...rows([null], { form: 'BAT' }),
  ]);
  expect(slices).toEqual([
    { form: 'BUT', wins: 3, share: 0.75, n: 4, hitRate: 0.75 },
    { form: 'GAR', wins: 1, share: 0.25, n: 2, hitRate: 0.5 },
    { form: 'CYP', wins: 0, share: 0, n: 1, hitRate: 0 },
  ]);
  // puanı yüksek olan değil, kazananı çok olan önde
  expect(pieSlices([...rows([5], { form: 'GAR' }), ...rows([1, 1, -2], { form: 'BUT' })]).map((s) => s.form)).toEqual(['BUT', 'GAR']);
  expect(pieSlices(rows([-1]))).toEqual([{ form: 'BUT', wins: 0, share: 0, n: 1, hitRate: 0 }]);
});
