/**
 * Libra: der Einstieg wartet auf das fertige P3 (1207-A7, Plan 1203-P1.15, dasselbe Prinzip wie TDF 1205-A1.1).
 * P3 ist ein Fraktal und erst zum Schluss der Kerze P3 + 2 fertig (Reife). Eine Berührung der Kante in Kerze P3 + 1 oder P3 + 2 lag vor diesem Schluss:
 * - die Basis ist zum Schluss der Reife gültig und der Schluss liegt jenseits der Kante: Einstieg am Schluss der Reife, Preis = Schluss (1207-A7.1);
 * - der Schluss liegt nicht jenseits der Kante: kein Einstieg, K bleibt, kein E; eine spätere Berührung zählt nicht (1207-A7.1, 1207-A7.3);
 * - die Basis ist zum Schluss der Reife nicht gültig: die Berührung bleibt der Einstieg, wie bisher (1207-A7.2, wie 1205-A1.2);
 * - das Urteil zum Schluss der Reife zählt LIB-13 nur bis zur Reife: ein späterer Schluss jenseits von P2 (der Stop) nimmt den Einstieg nicht zurück (1207-A7.2).
 * Die Fälle kommen aus der Messung 1203-P1.15 über die 110 Fixtures (Indizes der Kerzen in der Datei).
 * FRM-09 Formationserkennung: Libra; FRM-54 Formationsverlauf
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { historyTrades } from '../../src/lib/formation/history';
import { checkLibCandidate } from '../../src/lib/formation/libChecks';
import type { ContextTimeframe } from '../../src/lib/formation/params';
import type { Candidate } from '../../src/lib/formation/types';
import { named, trendOf } from '../fixtures/formation-trend';

const loadReal = (file: string) => named(`e2e/fixtures/formation/${file}.json`, parseFixture(JSON.parse(readFileSync(`e2e/fixtures/formation/${file}.json`, 'utf-8'))));

interface Base {
  file: string;
  /** Verkauf: P1 und P2 sind Hochs, P3 ein Tief */
  sell: boolean;
  p1: number;
  p2: number;
  p3: number;
}

/** Prüft die Basis zum Schluss der Kerze `upTo` (Index in der Datei); ohne Angabe mit allen Kerzen */
function check(b: Base, upTo?: number): { c: Candidate; bars: ReturnType<typeof loadReal>['bars']; step: number } {
  const fx = loadReal(b.file);
  const tf = fx.timeframe as ContextTimeframe;
  const step = TIMEFRAME_SEC[tf];
  const ctx = new FormationContext(fx.symbol, { [tf]: fx.bars }, { trend: trendOf(fx.bars) });
  const t = fx.bars[upTo ?? fx.bars.length - 1].time + step;
  const at = (i: number, high: boolean) => ({ time: fx.bars[i].time, price: high ? fx.bars[i].high : fx.bars[i].low });
  const c = checkLibCandidate(ctx, t, { tf, p1: at(b.p1, b.sell), p2: at(b.p2, b.sell), p3: at(b.p3, !b.sell) });
  return { c, bars: fx.bars, step };
}

test.describe('Libra: Einstieg erst mit fertigem P3 (1207-A7)', { tag: '@FRM-09' }, () => {
  test('Berührung in P3 + 1, Schluss der Reife jenseits der Kante: Einstieg am Schluss von P3 + 2 (Kauf, D1)', () => {
    const b: Base = { file: 'trd-ref-d1-usdjpy', sell: false, p1: 225, p2: 231, p3: 237 };
    const { c, bars } = check(b, 239);
    expect(c.verdict).toBe('valid');
    expect(c.points.K.time).toBe(bars[238].time);
    expect(c.points.K.price).toBeCloseTo(147.849, 6);
    expect(c.points.E.time).toBe(bars[239].time);
    expect(c.points.E.price).toBe(bars[239].close);
    expect(c.trade?.entryIdx).toBe(239);
    expect(c.trade?.entry).toBe(bars[239].close);
    // der Schluss liegt jenseits der Kante (Kauf: unter der Kante)
    expect(bars[239].close).toBeLessThan(147.849);
  });

  test('Berührung in der Kerze der Reife (P3 + 2): Einstieg am Schluss dieser Kerze, Preis = Schluss statt Kante', () => {
    const b: Base = { file: 'obo-gone-h4-01', sell: false, p1: 193, p2: 196, p3: 201 };
    const { c, bars } = check(b, 203);
    expect(c.verdict).toBe('valid');
    expect(c.points.K.time).toBe(bars[203].time);
    expect(c.trade?.entryIdx).toBe(203);
    expect(c.trade?.entry).toBe(bars[203].close);
    expect(c.trade?.entry).not.toBeCloseTo(0.79148668, 8);
  });

  test('Schluss der Reife nicht jenseits der Kante: kein Einstieg, K bleibt, kein E; eine spätere Berührung zählt nicht (Verkauf)', () => {
    const b: Base = { file: 'cyp-lib-h4-01', sell: true, p1: 30, p2: 33, p3: 37 };
    for (const upTo of [39, undefined]) {
      const { c, bars } = check(b, upTo);
      expect(c.verdict).toBe('valid');
      expect(c.points.K.time).toBe(bars[38].time);
      expect(c.points.E).toBeUndefined();
      expect(c.trade?.entry).toBeNull();
      expect(c.trade?.entryIdx).toBeUndefined();
      expect(c.trade?.reason.entry).toBe('LIB-12');
      expect(bars[39].close).toBeLessThan(c.points.K.price);
    }
  });

  test('Urteil zum Schluss der Reife: ein späterer Schluss jenseits von P2 (LIB-13) nimmt den Einstieg nicht zurück', () => {
    const b: Base = { file: 'obo-buy-h4-01', sell: false, p1: 95, p2: 99, p3: 103 };
    const ripe = check(b, 105);
    expect(ripe.c.verdict).toBe('valid');
    expect(ripe.c.trade?.entryIdx).toBe(105);
    const later = check(b);
    expect(later.c.verdict).toBe('invalid');
    expect(later.c.invalidBy).toEqual(['LIB-13']);
    expect(later.c.trade?.entryIdx).toBe(105);
    expect(later.c.trade?.entry).toBe(ripe.c.trade?.entry);
    expect(later.c.trade?.entry).toBe(later.bars[105].close);
    expect(later.c.points.E).toEqual(ripe.c.points.E);
    expect(later.c.trade?.status?.kind).toBe('stopped');
  });

  test('kein Blick in die Zukunft: andere Kerzen nach dem Schluss der Reife ändern weder Einstieg noch fehlenden Einstieg', () => {
    for (const [b, ripe] of [
      [{ file: 'obo-buy-h4-01', sell: false, p1: 95, p2: 99, p3: 103 }, 105],
      [{ file: 'cyp-lib-h4-01', sell: true, p1: 30, p2: 33, p3: 37 }, 39],
    ] as const) {
      const fx = loadReal(b.file);
      const tf = fx.timeframe as ContextTimeframe;
      const step = TIMEFRAME_SEC[tf];
      const at = (bars: typeof fx.bars, i: number, high: boolean) => ({ time: bars[i].time, price: high ? bars[i].high : bars[i].low });
      const entryWith = (bars: typeof fx.bars) => {
        const ctx = new FormationContext(fx.symbol, { [tf]: bars }, { trend: trendOf(fx.bars) });
        const c = checkLibCandidate(ctx, bars[bars.length - 1].time + step, { tf, p1: at(bars, b.p1, b.sell), p2: at(bars, b.p2, b.sell), p3: at(bars, b.p3, !b.sell) });
        return { idx: c.trade?.entryIdx ?? null, entry: c.trade?.entry ?? null, E: c.points.E ?? null };
      };
      // nach der Reife: ein Sprung über P2 hinaus und zurück, dann flach
      const p2 = fx.bars[b.p2];
      const far = b.sell ? p2.high * 1.01 : p2.low * 0.99;
      const changed = fx.bars.map((x, i) => (i <= ripe ? x : { ...x, open: far, high: Math.max(far, x.close) * 1.001, low: Math.min(far, x.close) * 0.999, close: i % 2 ? far : x.close }));
      expect(entryWith(changed), b.file).toEqual(entryWith(fx.bars));
    }
  });

  test('Basis zum Schluss der Reife nicht gültig: die Berührung bleibt der Einstieg, wie bisher (1205-A1.2)', () => {
    const b: Base = { file: 'obo-buy-h4-01', sell: false, p1: 88, p2: 91, p3: 103 };
    const { c, bars } = check(b, 105);
    expect(c.verdict).not.toBe('valid');
    expect(c.points.K.time).toBe(bars[104].time);
    expect(c.trade?.entryIdx).toBe(104);
    expect(c.trade?.entry).toBeCloseTo(1.39887248, 8);
    expect(c.points.E.time).toBe(bars[104].time);
  });
});

test('Verlauf: kein Libra-Handel steigt vor dem fertigen P3 ein; ein Einstieg in der Kerze der Reife ist ihr Schluss (1207-A7)', { tag: ['@FRM-09', '@FRM-54'] }, () => {
  test.setTimeout(120_000);
  let ripeEntries = 0;
  for (const file of ['abcd-buy-h4-02', 'obo-gone-h4-01', 'enc-buy-h4-01', 'trd-ref-d1-usdjpy', 'cyp-lib-h4-01', 'obo-buy-h4-01']) {
    const fx = loadReal(file);
    const tf = fx.timeframe as ContextTimeframe;
    const ctx = new FormationContext(fx.symbol, { [tf]: fx.bars }, { trend: trendOf(fx.bars) });
    const idx = (time: number) => fx.bars.findIndex((x) => x.time === time);
    for (const r of historyTrades(ctx, fx.bars[0].time, fx.bars[fx.bars.length - 1].time + TIMEFRAME_SEC[tf], ['LIB'])) {
      const p3 = idx(r.points.P3.time);
      const k = idx(r.entry_time);
      expect(k, `${file} ${r.key}`).toBeGreaterThanOrEqual(p3 + 2);
      if (k === p3 + 2) {
        expect(r.entry, `${file} ${r.key}`).toBe(fx.bars[k].close);
        ripeEntries++;
      }
    }
  }
  // die Fälle oben: obo-gone 203 und trd-ref-d1-usdjpy 239 (wenn gezeigt), dazu weitere aus der Messung
  expect(ripeEntries).toBeGreaterThan(0);
});

test('Verlauf: eine Berührung in der Kerze der Reife, deren Schluss zurückgelaufen ist, ist kein Handel mehr (enc-buy-h4-01, vorher Einstieg 104,52611)', { tag: ['@FRM-09', '@FRM-54'] }, () => {
  const fx = loadReal('enc-buy-h4-01');
  const tf = fx.timeframe as ContextTimeframe;
  const ctx = new FormationContext(fx.symbol, { [tf]: fx.bars }, { trend: trendOf(fx.bars) });
  const trades = historyTrades(ctx, fx.bars[0].time, fx.bars[fx.bars.length - 1].time + TIMEFRAME_SEC[tf], ['LIB']);
  expect(trades.some((r) => r.entry_time === fx.bars[231].time)).toBe(false);
  expect(trades.length).toBeGreaterThan(0);
});
