/**
 * BKT-36 (saf): formasyon backtest'inin dokuz ek görünümünün hesapları (1208-B1 adım 5): birikimli eğri, saçılım noktaları, övülebilir kombinasyonlar, ay tablosu.
 */
import { expect, test } from '@playwright/test';
import { equityCurve, monthGrid, robustCombos, scatterOf } from '../../src/lib/formation/backtestStats';
import type { HistoryRow } from '../../src/lib/formation/historyView';

const TAG = { tag: '@BKT-36' };
const at = (month: number, day: number) => Date.UTC(2026, month - 1, day) / 1000;

let seq = 0;
const row = (over: Partial<HistoryRow>): HistoryRow => ({
  key: `k${String((seq += 1)).padStart(4, '0')}`, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 1, status: 'target', big_open: false, reentry_open: false,
  end_time: at(1, 5), result_r: 1, entry_time: at(1, 1), valid_at: at(1, 2), partial: false, checked_to: at(4, 1), ...over,
});
/** Her satır ayrı günde kapanır */
const rows = (rs: (number | null)[], over: Partial<HistoryRow> = {}, month = 1): HistoryRow[] => rs.map((r, i) => row({ result_r: r, end_time: at(month, i + 1), ...over }));
const times = (n: number, r: number): number[] => Array.from({ length: n }, () => r);

test('equityCurve: 0\'dan başlar, kapanış sırasıyla birikir; sıra girdiye bağlı değildir', TAG, () => {
  const list = rows([2, -1, 0.5]);
  expect(equityCurve(list)).toEqual([0, 2, 1, 1.5]);
  expect(equityCurve([...list].reverse())).toEqual([0, 2, 1, 1.5]);
});

test('equityCurve: aynı anda kapananlar tek adım, R değeri olmayan satır girmez, boş girdi [0]', TAG, () => {
  const same = [row({ end_time: at(1, 3), result_r: 1 }), row({ end_time: at(1, 3), result_r: -1 }), row({ end_time: at(1, 4), result_r: 2 })];
  expect(equityCurve(same)).toEqual([0, 0, 2]);
  expect(equityCurve(rows([null, 1.5]))).toEqual([0, 1.5]);
  expect(equityCurve([])).toEqual([0]);
  // yuvarlama artığı sıfır sayılır
  expect(equityCurve(rows([0.1, 0.2, -0.3])).at(-1)).toBe(0);
});

test('scatterOf: en az 3 işlemli kombinasyonlar; eksen sınırı en uç noktanın %10 üstü, en az 10 işlem ve 0,5 R', TAG, () => {
  const data = [...rows(times(3, 1), { form: 'BUT', tf: 'H4' }), ...rows(times(2, 1), { form: 'GAR', tf: 'D1' }), ...rows([null, null, null], { form: 'BAT', tf: 'H1' })];
  const s = scatterOf(data);
  expect(s.points.map((p) => p.key)).toEqual(['BUT|H4']);
  expect(s.xMax).toBe(10);
  expect(s.yMax).toBeCloseTo(1.1, 10);
  expect(s.points[0]).toMatchObject({ n: 3, avgR: 1, totalR: 3, fx: 0.3 });
  expect(s.points[0].fy).toBeCloseTo(1 / 1.1, 10);
  expect(s.points[0].radius).toBeCloseTo(6.5, 10);
  expect(s.zoneFrom).toBeCloseTo(0.8, 10);
  const big = scatterOf(rows(times(25, 0.1)));
  expect(big.xMax).toBe(28); // 25 × 1,1 yukarı yuvarlanır
  expect(big.yMax).toBe(0.5);
  expect(big.points[0].fx).toBeCloseTo(25 / 28, 10);
  expect(scatterOf([])).toMatchObject({ points: [], xMax: 10, yMax: 0.5 });
});

test('scatterOf: yarıçap en çok 19, kaybeden noktanın dikey yeri eksi', TAG, () => {
  const s = scatterOf([...rows(times(40, 1), { form: 'BUT', tf: 'H4' }), ...rows(times(4, -0.5), { form: 'CRB', tf: 'M15' })]);
  const win = s.points.find((p) => p.form === 'BUT');
  const lose = s.points.find((p) => p.form === 'CRB');
  expect(win?.radius).toBe(19);
  expect(lose?.fy).toBeCloseTo(-0.5 / 1.1, 10);
});

test('robustCombos: toplamı artıda olmayan hiç girmez; en az 3 yeterli örnekli varsa yalnız onlar', TAG, () => {
  // 8+ işlem: A (kazanır), B (kazanır), C (kazanır); D az örnek ama yüksek puanlı
  const big = (form: 'BUT' | 'GAR' | 'BAT', r: number) => rows([...times(8, r), 0.5], { form, tf: 'H4' });
  const data = [...big('BUT', 1), ...big('GAR', 0.5), ...big('BAT', 0.2), ...rows(times(3, 2), { form: 'CRB', tf: 'H4' })];
  expect(robustCombos(data).map((g) => g.form)).toEqual(['BUT', 'GAR', 'BAT']);
  // yeterli örnekli yalnız iki taneyse az örnekliler de girer
  expect(robustCombos([...big('BUT', 1), ...big('GAR', 0.5), ...rows(times(3, 2), { form: 'CRB', tf: 'H4' })]).map((g) => g.form)).toEqual(['CRB', 'BUT', 'GAR']);
});

test('robustCombos: bütün kombinasyonlar kaybediyorsa boş; sıfır toplam övülmez', TAG, () => {
  expect(robustCombos(rows(times(9, -0.5)))).toEqual([]);
  expect(robustCombos(rows([1, -1, 1, -1]))).toEqual([]);
  expect(robustCombos([])).toEqual([]);
});

test('monthGrid: işlem olan aylar sıralı, işlemsiz hücre null, artı ay sayısı formasyon başına', TAG, () => {
  const data = [...rows([2, -1], { form: 'BUT' }, 1), ...rows([-3], { form: 'BUT' }, 3), ...rows([1, 1], { form: 'GAR' }, 2)];
  const g = monthGrid(data);
  expect(g.months).toEqual(['2026-01', '2026-02', '2026-03']);
  const but = g.rows.find((r) => r.form === 'BUT');
  const gar = g.rows.find((r) => r.form === 'GAR');
  expect(but?.cells).toEqual([{ month: '2026-01', totalR: 1, n: 2 }, null, { month: '2026-03', totalR: -3, n: 1 }]);
  expect(but).toMatchObject({ positiveMonths: 1, activeMonths: 2 });
  expect(gar?.cells).toEqual([null, { month: '2026-02', totalR: 2, n: 2 }, null]);
  expect(gar).toMatchObject({ positiveMonths: 1, activeMonths: 1 });
  expect(monthGrid([])).toEqual({ months: [], rows: [] });
});
