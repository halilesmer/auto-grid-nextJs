/**
 * BKT-34 (saf): formasyon backtest'inde "işlemin grafiği" penceresinin çizim verisi (1208-B1 adım 6):
 * görünür aralık, noktalar, çizgiler, bant, sonuç işareti ve grafik sayfasının adresi.
 */
import { expect, test } from '@playwright/test';
import type { Bar } from '../../src/lib/analysis/candles';
import type { HistoryRecord } from '../../src/lib/formation/history';
import { CONTEXT_BARS, tradeChartHref, tradeChartModel, tradeRatesRange } from '../../src/lib/formation/tradeChart';

const TAG = { tag: '@BKT-34' };

const H4 = 14400;
const T0 = Date.UTC(2026, 0, 5) / 1000;
const at = (i: number) => T0 + i * H4;
/** 100 mum; kapanış = sıra numarası (işaretin fiyatı tanınsın) */
const BARS: Bar[] = Array.from({ length: 100 }, (_, i) => ({ time: at(i), open: i, high: i + 1, low: i - 1, close: i }));
const p = (i: number, price: number) => ({ time: at(i), price });

const rec = (over: Partial<HistoryRecord> = {}): HistoryRecord => ({
  key: 'k', symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', rule_version: 1,
  // anahtar sırası bilerek karışık: noktalar zamana göre dizilmeli
  points: { D: p(52, 30), X: p(20, 20), B: p(36, 45), A: p(28, 60), C: p(44, 55) },
  entry: 32, stop: 15, tp1: 45, tp2: 58, tp_big: null,
  run: {} as HistoryRecord['run'],
  entry_time: at(53), valid_at: at(54), status: 'tp12', big_open: false, reentry_open: false, end_time: at(70), stop_by: null, result_r: 2, partial: false, checked_to: at(100),
  ...over,
});

test('biten işlem: aralık, noktalar, çizgiler, bant ve sonuç işareti', TAG, () => {
  const m = tradeChartModel(rec(), BARS)!;
  expect(m.bars[0].time).toBe(at(20 - CONTEXT_BARS));
  expect(m.bars[m.bars.length - 1].time).toBe(at(70 + CONTEXT_BARS));
  expect(m.points.map((x) => x.name)).toEqual(['X', 'A', 'B', 'C', 'D']);
  // alışta etiket tepede yukarıda, dipte aşağıda
  expect(m.points.map((x) => x.above)).toEqual([false, true, false, true, false]);
  expect(m.levels).toEqual([{ kind: 'stop', price: 15 }, { kind: 'entry', price: 32 }, { kind: 'tp1', price: 45 }, { kind: 'tp2', price: 58 }]);
  expect(m.levelsFrom).toBe(at(52));
  expect(m.band).toEqual({ from: at(20), to: at(70) });
  expect(m.end).toEqual({ time: at(70), price: 58, tone: 'win' });
});

test('AB=CD (X yok): ilk nokta A; büyük hedef çizgisi eklenir', TAG, () => {
  const m = tradeChartModel(rec({ form: 'ABCD', points: { A: p(28, 60), B: p(36, 45), C: p(44, 55), D: p(52, 30) }, tp_big: 70, status: 'tp123', result_r: 3 }), BARS)!;
  expect(m.points.map((x) => x.name)).toEqual(['A', 'B', 'C', 'D']);
  expect(m.bars[0].time).toBe(at(28 - CONTEXT_BARS));
  expect(m.band.from).toBe(at(28));
  expect(m.levels.at(-1)).toEqual({ kind: 'tpBig', price: 70 });
  expect(m.end.price).toBe(70);
});

test('açık işlem: son muma kadar, işaret son kapanışta; büyük hedefi açık TP2 de açıktır', TAG, () => {
  for (const open of [rec({ status: 'open', end_time: null, result_r: null }), rec({ status: 'tp12', big_open: true, result_r: null })]) {
    const m = tradeChartModel(open, BARS)!;
    expect(m.bars[m.bars.length - 1].time).toBe(at(99));
    expect(m.band.to).toBe(at(99));
    expect(m.end).toEqual({ time: at(99), price: 99, tone: 'open' });
  }
});

test('satış, tek hedef (tp2 ve büyük hedef yok): iki çizgi eksik, etiket yönü fiyattan gelir', TAG, () => {
  const m = tradeChartModel(
    rec({ side: 'sell', points: { X: p(20, 60), A: p(28, 20), B: p(36, 45), C: p(44, 25), D: p(52, 55) }, entry: 53, stop: 65, tp1: 40, tp2: null, status: 'target', result_r: 1.1 }),
    BARS,
  )!;
  expect(m.points.map((x) => x.above)).toEqual([true, false, true, false, true]);
  expect(m.levels.map((x) => x.kind)).toEqual(['stop', 'entry', 'tp1']);
  expect(m.end).toEqual({ time: at(70), price: 40, tone: 'win' });
});

test('stop ile biten: işaret stop fiyatında, zarar; başa baş girişte', TAG, () => {
  expect(tradeChartModel(rec({ status: 'stopped', end_time: at(58), result_r: -1 }), BARS)!.end).toEqual({ time: at(58), price: 15, tone: 'loss' });
  expect(tradeChartModel(rec({ status: 'breakeven', result_r: 0 }), BARS)!.end).toEqual({ time: at(70), price: 32, tone: 'flat' });
});

test('mumlar formasyonu ya da bitişi kapsamıyorsa çizim yok; sağda eksik bağlam sorun değil', TAG, () => {
  expect(tradeChartModel(rec(), [])).toBeNull();
  expect(tradeChartModel(rec(), BARS.slice(25))).toBeNull();
  expect(tradeChartModel(rec(), BARS.slice(0, 60))).toBeNull();
  expect(tradeChartModel(rec(), BARS.slice(0, 72))!.bars.at(-1)!.time).toBe(at(71));
});

test('mum isteği: ilk noktadan önce paylı başlar; biten işlemde bitişten sonra, açıkta şimdiye kadar', TAG, () => {
  const now = at(1000);
  const done = tradeRatesRange(rec(), now);
  expect(done.from).toBeLessThanOrEqual(at(20 - CONTEXT_BARS));
  expect(done.to).toBeGreaterThan(at(70 + CONTEXT_BARS));
  expect(done.to).toBeLessThan(now);
  const open = tradeRatesRange(rec({ status: 'open', end_time: null }), now);
  expect(open.to).toBe(now + 86400);
});

test('grafik sayfası adresi: Geçmiş satırıyla aynı görünüm (bitiş mumunun kapanışı); açık işlem canlı', TAG, () => {
  const url = new URL(tradeChartHref(rec({ tf: 'H1', end_time: Date.UTC(2026, 0, 5, 10) / 1000 }), 'acc-1'), 'http://x');
  expect(url.pathname).toBe('/chart');
  expect(Object.fromEntries(url.searchParams)).toEqual({ account: 'acc-1', symbol: 'EURUSD', form: 'GAR', tf: 'H1', at: '2026-01-05T11:00' });
  const open = new URL(tradeChartHref(rec({ tf: 'H1', status: 'open', end_time: null }), null), 'http://x');
  expect(Object.fromEntries(open.searchParams)).toEqual({ symbol: 'EURUSD', form: 'GAR', tf: 'H1' });
});
