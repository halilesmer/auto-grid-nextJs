/**
 * Rekord-Wendepunkte der Divergenz (SIG-12, `recordPivots` in sig.ts): der Lauf mit dem bisher äußersten Wert ersetzt den Vergleich mit jeder Kopie des Präfixes (O(P²), 1205, TDF-Kosten).
 * Eigenschaftstest: die alte Rechnung steht nur hier und läuft neben der neuen über zufällige Pivot-Folgen (gleiche Preise, nur eine Seite, leere Folge, NaN-Preis).
 */
import { expect, test } from '@playwright/test';
import { outward, type ZoneSide } from '../../src/lib/formation/frz';
import { recordPivots } from '../../src/lib/formation/sig';
import type { Pivot } from '../../src/lib/formation/trd';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-04' }, fn);

/** Die Rechnung vor 1205 (sig.ts `records`), unverändert */
const recordsBefore = (list: readonly Pivot[], side: ZoneSide): Pivot[] =>
  list.filter((p, i) => p.side === side && list.slice(0, i).every((q) => q.side !== side || outward(side, p.price) > outward(side, q.price)));

/** Kleiner deterministischer Zufall (mulberry32), damit ein Fehler wiederholbar ist */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIDES: ZoneSide[] = ['resistance', 'support'];

frm('recordPivots gleicht der alten Rechnung auf 5000 zufälligen Folgen (gleiche Preise, eine Seite, leer, NaN)', () => {
  const next = rng(1205);
  let lists = 0;
  let found = 0;
  for (let n = 0; n < 5000; n++) {
    const len = Math.floor(next() * 40);
    // Preise aus wenigen Stufen: viele Gleichstände
    const levels = 1 + Math.floor(next() * 6);
    const mode = n % 5; // 0: gemischt, 1: nur Widerstand, 2: nur Unterstützung, 3: mit NaN, 4: steigend/fallend
    const list: Pivot[] = [];
    for (let i = 0; i < len; i++) {
      let side: ZoneSide = next() < 0.5 ? 'resistance' : 'support';
      if (mode === 1) side = 'resistance';
      if (mode === 2) side = 'support';
      let price = 100 + Math.floor(next() * levels);
      if (mode === 3 && next() < 0.1) price = Number.NaN;
      if (mode === 4) price = 100 + (next() < 0.7 ? i : -i);
      list.push({ idx: i, doneAt: i + 2, side, price, kind: 'impulse', len: 0 });
    }
    for (const side of SIDES) {
      const before = recordsBefore(list, side);
      const now = recordPivots(list, side);
      expect(now, `Folge ${n}, ${side}`).toEqual(before);
      // dieselben Objekte, nicht nur gleiche Werte
      expect(now.every((p, i) => p === before[i]), `Folge ${n}, ${side}: Objekte`).toBe(true);
      found += now.length;
    }
    lists++;
  }
  expect(lists).toBe(5000);
  expect(found, 'die Folgen haben Rekorde').toBeGreaterThan(1000);
  expect(recordPivots([], 'resistance')).toEqual([]);
});
