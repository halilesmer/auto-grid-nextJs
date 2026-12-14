/**
 * BKT-35 (saf): Formasyon backtest sekmesinin süzgeç yardımcıları (1208-B1 adım 3): tarih, sembol, formasyon ve zaman dilimi süzgeci,
 * seçeneğin yanındaki sayı (öteki süzgeçleri izler), „daha önce seçilenler“ listesi, iki ek bulgu.
 */
import { expect, test } from '@playwright/test';
import { addRecent, filterBacktestRows, optionCount, RECENT_MAX, removeRecent, savedSymbols, winExtras, type BtFilter } from '../../src/lib/formation/backtestFilter';
import type { HistoryRow } from '../../src/lib/formation/historyView';

const TAG = { tag: '@BKT-35' };
const at = (month: number, day: number) => Date.UTC(2026, month - 1, day) / 1000;

let seq = 0;
const row = (over: Partial<HistoryRow>): HistoryRow => ({
  key: `k${String((seq += 1)).padStart(4, '0')}`, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 1, status: 'target', big_open: false, reentry_open: false,
  end_time: at(1, 5), result_r: 1, entry_time: at(1, 1), valid_at: at(1, 2), partial: false, checked_to: at(4, 1), ...over,
});

const ALL: BtFilter = { symbol: { kind: 'all' }, form: null, tf: null, from: null, to: null };
const FAV = new Set(['EURUSD']);
const DATA = [
  row({ symbol: 'EURUSD', form: 'BUT', tf: 'H4', entry_time: at(1, 3), end_time: at(1, 5) }),
  row({ symbol: 'EURUSD', form: 'GAR', tf: 'D1', entry_time: at(1, 7), end_time: at(1, 9) }),
  row({ symbol: 'XAUUSD', form: 'BUT', tf: 'H1', entry_time: at(2, 1), end_time: at(2, 3), result_r: -1 }),
  row({ symbol: 'XAUUSD', form: 'BAT', tf: 'H4', entry_time: at(2, 8), end_time: at(2, 10), result_r: null }),
  row({ symbol: 'GBPUSD', form: 'BAT', tf: 'M15', entry_time: at(2, 27), end_time: at(3, 1) }),
];

test('filterBacktestRows: sembol (Favoriler, Hepsi, tek ürün, büyük/küçük harf), formasyon ve zaman dilimi', TAG, () => {
  expect(filterBacktestRows(DATA, ALL, FAV)).toHaveLength(5);
  expect(filterBacktestRows(DATA, { ...ALL, symbol: { kind: 'fav' } }, FAV).map((r) => r.symbol)).toEqual(['EURUSD', 'EURUSD']);
  expect(filterBacktestRows(DATA, { ...ALL, symbol: { kind: 'fav' } }, new Set())).toHaveLength(0);
  expect(filterBacktestRows(DATA, { ...ALL, symbol: { kind: 'one', symbol: 'xauusd' } }, FAV)).toHaveLength(2);
  expect(filterBacktestRows(DATA, { ...ALL, form: 'BUT' }, FAV)).toHaveLength(2);
  expect(filterBacktestRows(DATA, { ...ALL, form: 'BUT', tf: 'H1' }, FAV)).toHaveLength(1);
  expect(filterBacktestRows(DATA, { ...ALL, form: 'GAR', tf: 'H1' }, FAV)).toHaveLength(0);
});

test('filterBacktestRows: tarih aralığı giriş anına göre, başlangıç dahil bitiş hariç', TAG, () => {
  const inRange = (from: number | null, to: number | null) => filterBacktestRows(DATA, { ...ALL, from, to }, FAV).length;
  expect(inRange(at(1, 7), at(2, 1))).toBe(1);
  expect(inRange(at(1, 7), at(2, 1) + 1)).toBe(2);
  // Aralıkta açılıp sonrasında kapanan sayılır; aralıktan önce açılıp aralıkta kapanan sayılmaz (1213-A1.4.4.1)
  expect(inRange(at(2, 27), at(2, 28))).toBe(1);
  expect(inRange(at(3, 1), null)).toBe(0);
  expect(inRange(null, at(1, 3))).toBe(0);
  expect(inRange(null, at(1, 3) + 1)).toBe(1);
});

test('optionCount: sayı öteki süzgeçleri izler, kendi boyutunu izlemez; R değeri olmayan satır sayılmaz', TAG, () => {
  // Formasyon süzgeci GAR iken BUT seçeneği hâlâ kendi sayısını gösterir (kendi boyutu atlanır)
  const gar: BtFilter = { ...ALL, form: 'GAR' };
  expect(optionCount(DATA, gar, FAV, 'form', 'BUT')).toBe(2);
  // Zaman dilimi H4 iken BAT: biri R'siz, biri M15 → 0
  const h4: BtFilter = { ...ALL, tf: 'H4' };
  expect(optionCount(DATA, h4, FAV, 'form', 'BAT')).toBe(0);
  expect(optionCount(DATA, h4, FAV, 'form', 'BUT')).toBe(1);
  // Sembol seçeneği: form süzgeci uygulanır, sembol süzgeci atlanır
  expect(optionCount(DATA, { ...ALL, form: 'BUT', symbol: { kind: 'one', symbol: 'GBPUSD' } }, FAV, 'symbol', 'xauusd')).toBe(1);
  // Tarih süzgeci hepsine uygulanır
  expect(optionCount(DATA, { ...ALL, from: at(2, 1) }, FAV, 'tf', 'H4')).toBe(0);
});

test('savedSymbols: satır ve imleçlerin ürünleri, bir kez, harf sırasıyla', TAG, () => {
  expect(savedSymbols(DATA, [{ symbol: 'AUDUSD' }, { symbol: 'EURUSD' }])).toEqual(['AUDUSD', 'EURUSD', 'GBPUSD', 'XAUUSD']);
  expect(savedSymbols([], [])).toEqual([]);
});

test('daha önce seçilenler: en yeni başta, aynı ad bir kez, en çok 30, silinir', TAG, () => {
  expect(addRecent(['A', 'B'], 'C')).toEqual(['C', 'A', 'B']);
  expect(addRecent(['A', 'B', 'C'], 'b')).toEqual(['b', 'A', 'C']);
  const many = Array.from({ length: RECENT_MAX }, (_, i) => `S${i}`);
  const next = addRecent(many, 'NEW');
  expect(next).toHaveLength(RECENT_MAX);
  expect(next[0]).toBe('NEW');
  expect(next).not.toContain(`S${RECENT_MAX - 1}`);
  expect(removeRecent(['A', 'B'], 'a')).toEqual(['B']);
});

test('winExtras: en son kazandıran ürün ve toplam R\'si en yüksek formasyon; kazanan yoksa null, hepsi kayıpsa toplam eksi kalır', TAG, () => {
  const e = winExtras(DATA);
  expect(e.lastWinSymbol).toBe('GBPUSD');
  expect(e.topForm?.stats.totalR).toBe(1);
  expect(['GAR', 'BAT']).toContain(e.topForm?.form);
  const losing = [row({ result_r: -1, symbol: 'EURUSD' }), row({ result_r: -2, form: 'GAR' })];
  const l = winExtras(losing);
  expect(l.lastWinSymbol).toBeNull();
  expect(l.topForm?.form).toBe('BUT');
  expect(l.topForm?.stats.totalR).toBe(-1);
  expect(winExtras([])).toEqual({ lastWinSymbol: null, topForm: null });
});
