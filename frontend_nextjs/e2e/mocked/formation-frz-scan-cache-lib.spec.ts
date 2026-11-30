/**
 * Scan-Cache von frz.ts (1130-A1.3): `scanZone` und `fractalIndices` liefern mit Cache genau das, was die einfache Rechnung liefert, in jeder
 * Reihenfolge der Ansichtslängen, und ein ersetztes Kerzenobjekt (neue laufende Kerze) macht den Eintrag ungültig.
 * FRM-08 Formationserkennung
 */
import { expect, test } from '@playwright/test';
import { fractalIndices, scanZone, probeFractal, zoneGeometry, closesBeyond, type ZoneSide } from '../../src/lib/formation/frz';
import { FRZ_PARAMS } from '../../src/lib/formation/params';
import type { FormationBar } from '../../src/lib/formation/types';

const N = FRZ_PARAMS.neighbors;
function series(len: number, seed = 1): FormationBar[] {
  let x = seed;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  let p = 100;
  return Array.from({ length: len }, (_, i) => {
    const open = p;
    const close = p + (rnd() - 0.5) * 2;
    p = close;
    return { time: 1_000_000 + i * 3600, open, high: Math.max(open, close) + rnd(), low: Math.min(open, close) - rnd() };
  }).map((b, i, a) => ({ ...b, close: i + 1 < a.length ? a[i + 1].open : b.open + 0.1 }));
}
/** Einfache Rechnung ohne Cache (Bezug) */
function plainFractals(bars: readonly FormationBar[], side: ZoneSide): number[] {
  const out: number[] = [];
  for (let i = N; i < bars.length - N; i++) {
    const p = probeFractal(bars, i, side);
    if (p.leftBars === N && p.rightBars === N && p.beyond === 0) out.push(i);
  }
  return out;
}
function plainScan(bars: readonly FormationBar[], side: ZoneSide, zone: { top: number; bottom: number; extreme: number }, from: number) {
  let firstBreak: number | null = null;
  let backBreak: number | null = null;
  let wickBreaches = 0;
  for (let k = from; k < bars.length; k++) {
    const b = bars[k];
    if (firstBreak === null) {
      if (closesBeyond(b, zone.extreme, side)) firstBreak = k;
      else if (side === 'resistance' ? b.high > zone.extreme : b.low < zone.extreme) wickBreaches++;
    } else if (backBreak === null && (side === 'resistance' ? b.close < zone.bottom : b.close > zone.top)) backBreak = k;
  }
  return { firstBreak, backBreak, wickBreaches };
}

for (const side of ['resistance', 'support'] as const) {
  test(`Cache gleich der einfachen Rechnung, Längen in beliebiger Reihenfolge (${side})`, { tag: '@FRM-08' }, () => {
    const bars = series(400);
    const lengths = [120, 121, 400, 60, 399, 250, 250, 61, 300, 399, 7 * N];
    for (const n of lengths) {
      const view = bars.slice(0, n);
      expect(fractalIndices(view, side), `fractals n=${n}`).toEqual(plainFractals(view, side));
      for (const i of plainFractals(view, side)) {
        const g = zoneGeometry(view, i, side, 'H1');
        expect(scanZone(view, side, g, i + N + 1), `scan n=${n} i=${i}`).toEqual(plainScan(view, side, g, i + N + 1));
      }
    }
  });
}

test('Ersetzte laufende Kerze: Cache rechnet neu (neues Objekt, andere Werte)', { tag: '@FRM-08' }, () => {
  const bars = series(200);
  const side: ZoneSide = 'resistance';
  const first = bars.slice(0, 150);
  fractalIndices(first, side);
  const g = { top: 100, bottom: 99, extreme: 100 };
  scanZone(first, side, g, 20);
  // Wie mergeTail: die letzte Kerze wird durch ein neues Objekt mit anderem Schluss ersetzt (hier: ein Durchbruch)
  const replaced = [...first.slice(0, 149), { ...first[149], high: 500, close: 400 }];
  expect(fractalIndices(replaced, side)).toEqual(plainFractals(replaced, side));
  expect(scanZone(replaced, side, g, 20)).toEqual(plainScan(replaced, side, g, 20));
  expect(scanZone(replaced, side, g, 20).firstBreak).not.toBeNull();
});
