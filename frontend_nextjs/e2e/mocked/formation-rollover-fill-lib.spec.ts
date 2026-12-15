/**
 * 1214-A2.1 (FRM-73): Gün dönümü (rollover) fitili yapıda sayılmaz, işlem sonucu emir türüne göre hesaplanır.
 * Gerçek EURGBP H1 mumları (02.12. 19:00 – 03.12. 02:00 Brokerzeit); 03.12. 00:00 Mumu: Bid 0,83184'e sıçrar, Spread 190 Punkt.
 * Sütunlar `co/ch/cl/al/ah` Worker'ın `clean_columns` çıktısıdır (tests/unit/test_rollover_clean.py aynı M5 verisinden).
 */
import { expect, test } from '@playwright/test';
import { barsOf } from '../../src/lib/analysis/candles';
import { weeklyFromDaily } from '../../src/lib/analysis/calendarBars';
import { fillEnd } from '../../src/lib/formation/frz';
import { measureTouch } from '../../src/lib/formation/lib';
import { tradeStatusOf } from '../../src/lib/formation/tradeStatus';
import type { FormationBar } from '../../src/lib/formation/types';

const tag = { tag: '@FRM-73' };
const ROWS = [
  { time: 1796238000, open: 0.83311, high: 0.83318, low: 0.83286, close: 0.83288, co: 0.83311, ch: 0.83318, cl: 0.83286, al: 0.83296, ah: 0.83328 },
  { time: 1796241600, open: 0.83288, high: 0.83295, low: 0.83271, close: 0.83279, co: 0.83288, ch: 0.83295, cl: 0.83271, al: 0.83281, ah: 0.83305 },
  { time: 1796245200, open: 0.83279, high: 0.83282, low: 0.83266, close: 0.83275, co: 0.83279, ch: 0.83282, cl: 0.83266, al: 0.83276, ah: 0.83292 },
  { time: 1796248800, open: 0.83275, high: 0.83281, low: 0.83262, close: 0.83272, co: 0.83275, ch: 0.83281, cl: 0.83262, al: 0.83272, ah: 0.83291 },
  { time: 1796252400, open: 0.83273, high: 0.83285, low: 0.83271, close: 0.83282, co: 0.83273, ch: 0.83285, cl: 0.83271, al: 0.83281, ah: 0.83297 },
  { time: 1796256000, open: 0.83184, high: 0.83306, low: 0.83184, close: 0.83259, co: 0.83287, ch: 0.83291, cl: 0.83259, al: 0.83254, ah: 0.83376 },
  { time: 1796259600, open: 0.83273, high: 0.83301, low: 0.83271, close: 0.833, co: 0.83273, ch: 0.83301, cl: 0.83271, al: 0.83282, ah: 0.83311 },
  { time: 1796263200, open: 0.833, high: 0.83308, low: 0.83287, close: 0.83298, co: 0.833, ch: 0.83308, cl: 0.83287, al: 0.83297, ah: 0.83318 },
];
const cols = (clean: boolean) => ({
  t: ROWS.map((r) => r.time), o: ROWS.map((r) => r.open), h: ROWS.map((r) => r.high), l: ROWS.map((r) => r.low), c: ROWS.map((r) => r.close),
  ...(clean ? { co: ROWS.map((r) => r.co), ch: ROWS.map((r) => r.ch), cl: ROWS.map((r) => r.cl), al: ROWS.map((r) => r.al), ah: ROWS.map((r) => r.ah) } : {}),
});
const cleanBars = (): FormationBar[] => barsOf(cols(true), 3600).bars;
const rawBars = (): FormationBar[] => barsOf(cols(false), 3600).bars;
const ROLL = 5; // 03.12. 00:00
const SELL = { side: 'sell' as const, entry: 0.83288, stop: 0.83342, emergencyStop: 0.8345, fixed: { tp1: 0.83229 } };

test('barsOf: Struktur sauber, Bid/Ask-Felder gesetzt; ohne clean-Spalten wie bisher', tag, () => {
  const b = cleanBars()[ROLL];
  expect(b).toMatchObject({ open: 0.83287, high: 0.83291, low: 0.83259, bidLow: 0.83184, bidHigh: 0.83306, askLow: 0.83254, askHigh: 0.83376 });
  const raw = rawBars()[ROLL];
  expect(raw).toEqual({ time: 1796256000, open: 0.83184, high: 0.83306, low: 0.83184, close: 0.83259 });
});

test('barsOf ohne clean: Chart zeichnet die rohen Kerzen und ignoriert die Spalten', tag, () => {
  expect(barsOf(cols(true), 3600, false).bars).toEqual(rawBars());
});

test('Trend devamı Satış: Rollover-Bid-Dip erreicht das Ziel nicht mehr (Ask-Tief 0,83254 > 0,83229)', tag, () => {
  const before = tradeStatusOf({ bars: rawBars(), entryIdx: 0, ...SELL });
  expect(before.kind).toBe('target');
  expect(before.endIdx).toBe(ROLL);
  const after = tradeStatusOf({ bars: cleanBars(), entryIdx: 0, ...SELL });
  expect(after.kind).toBe('open');
});

test('Kauf: Not-SL füllt am Roh-Bid, auch wenn die saubere Kerze nicht so tief reicht', tag, () => {
  const buy = { side: 'buy' as const, entry: 0.83288, stop: 0.83, emergencyStop: 0.8320, fixed: { tp1: 0.84 } };
  const s = tradeStatusOf({ bars: cleanBars(), entryIdx: 0, ...buy });
  expect(s.kind).toBe('stopped');
  expect(s.stopBy).toBe('wick');
  expect(s.endIdx).toBe(ROLL);
});

test('Verkauf: Not-SL füllt am Ask (askHigh 0,83376 ≥ 0,8337), nicht am Bid-Hoch 0,83306', tag, () => {
  const s = tradeStatusOf({ bars: cleanBars(), entryIdx: 0, ...SELL, emergencyStop: 0.8337 });
  expect(s.kind).toBe('stopped');
  expect(s.stopBy).toBe('wick');
  expect(tradeStatusOf({ bars: rawBars(), entryIdx: 0, ...SELL, emergencyStop: 0.8337 }).kind).toBe('target');
});

test('Ohne Bid/Ask-Felder: gleiches Ergebnis wie bisher (Uyumluluk)', tag, () => {
  const plain = cleanBars().map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
  expect(tradeStatusOf({ bars: plain, entryIdx: 0, ...SELL }).kind).toBe('open'); // saubere Struktur-Kerze erreicht das Ziel nicht
});

test('fillEnd: Widerstand Bid-Hoch, Unterstützung Ask-Tief (Rückfall Bid, dann Tief)', tag, () => {
  const b: FormationBar = { time: 1, open: 1, high: 1.2, low: 0.9, close: 1, bidHigh: 1.3, bidLow: 0.8, askLow: 0.95 };
  expect(fillEnd(b, 'resistance')).toBe(1.3);
  expect(fillEnd(b, 'support')).toBe(0.95);
  expect(fillEnd({ ...b, askLow: undefined }, 'support')).toBe(0.8);
  expect(fillEnd({ time: 1, open: 1, high: 1.2, low: 0.9, close: 1 }, 'support')).toBe(0.9);
});

test('Libra-Einstieg (Kauf, Berührung): Ask-Tief über der Kante = keine Berührung', tag, () => {
  const bars: FormationBar[] = [
    { time: 0, open: 1, high: 1, low: 1, close: 1 },
    { time: 1, open: 1, high: 1, low: 0.9, close: 1, bidLow: 0.9, askLow: 0.93 },
  ];
  const p3 = { idx: 0, price: 1.0 };
  expect(measureTouch(bars, 'support', 'resistance', p3, 0.92).touch).toBeNull();
  expect(measureTouch(bars, 'support', 'resistance', p3, 0.94).touch?.idx).toBe(1);
  expect(measureTouch(bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })), 'support', 'resistance', p3, 0.92).touch?.idx).toBe(1);
});

test('W1 aus D1: Bid/Ask-Felder werden mit min/max zusammengefasst', tag, () => {
  const d = (time: number, extra: Partial<FormationBar>): FormationBar => ({ time, open: 1, high: 2, low: 0.5, close: 1, ...extra });
  const [w] = weeklyFromDaily([d(1796083200, { bidLow: 0.3, askHigh: 2.5, askLow: 0.6 }), d(1796169600, { bidLow: 0.4, askHigh: 2.9, askLow: 0.4, bidHigh: 2.2 })]);
  expect(w).toMatchObject({ bidLow: 0.3, askHigh: 2.9, askLow: 0.4, bidHigh: 2.2 });
});
