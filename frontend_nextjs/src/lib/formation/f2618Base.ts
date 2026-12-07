/**
 * Bausteine der 2618 für die gemeinsame Auswahl (1203-P1 Schritt 6): der Beginn des Impulses mit den Wendepunkten einer früheren Kerze (`startAt` aus f2618.ts mit
 * `pivotsAt` aus cdtBase.ts), alle laufenden Extreme nach H2 (mögliche I) und die Messung von Berührung und Beginn zusammen. Die Bedingungen CDT-01 bis CDT-06 kommen
 * aus `cdtFormStates` (cdtBase.ts), dieselben wie in cdtChecks.ts (1203-P1.16: vorher Kopien).
 */
import { type CdtPoint, type CdtShape } from './cdt';
import { legDirOf, type FibLeg } from './fib';
import { measureTouch, breakOf, startAt, type F2618Shape } from './f2618';
import { outward, wickEnd, type ZoneSide } from './frz';
import type { Pivot, PivotSpan, TrendModel } from './trd';
import type { FormationBar } from './types';

type Bars = readonly FormationBar[];

/** Alle laufenden Extreme der Seite von N seit H2 (neuer Docht jenseits des bisherigen Extrems), alt → neu, ohne Prüfung des Fraktals: mögliche I eines Handels, der später überholt wurde */
export function runningExtremes(bars: Bars, h2: CdtPoint, cs: ZoneSide, end: number = bars.length): CdtPoint[] {
  const out: CdtPoint[] = [];
  let best: CdtPoint | null = null;
  for (let k = h2.idx + 1; k < Math.min(end, bars.length); k++) {
    const price = wickEnd(bars[k], cs);
    if (best !== null && outward(cs, price) <= outward(cs, best.price)) continue;
    best = { idx: k, price };
    out.push(best);
  }
  return out;
}

/** Form mit gegebenem Beginn (wie `shapeOf2618`, dessen Beginn aus den Pivots der Umgebung kommt) */
export function shapeWithStart(bars: Bars, cdt: CdtShape, i: CdtPoint, start: CdtPoint): F2618Shape {
  const leg: FibLeg = { start, end: i, dir: legDirOf(start.price, i.price) };
  return { cdt, breakIdx: breakOf(bars, cdt, i.idx), i, start, leg, ...measureTouch(bars, cdt, i, start) };
}

/**
 * Form mit dem Beginn, den die Suche zum Schluss der Berührung hatte (Basis und Einstieg frieren am Einstieg ein, 1203-P1.5 b): die Berührung hängt am Level der Fib, das Level am
 * Beginn, der Beginn an den Pivots dieser Kerze. Gesucht wird ein Beginn, der zu den Pivots der Kerze seiner eigenen Berührung passt: Start mit H2 und mit dem Beginn aus den Pivots
 * der letzten Kerze, je höchstens dreimal nachgerechnet. Ohne solchen Beginn gibt es keine Berührung (die Suche zu keinem Schluss hätte diesen Einstieg gezeigt).
 */
export function frozenShape(bars: Bars, trend: Pick<TrendModel, 'spans'> | undefined, cdt: CdtShape, i: CdtPoint): F2618Shape {
  const h2 = cdt.h2!;
  // `startAt` braucht nur die Wendepunkte von H2 bis I (der davor muss nach H2 liegen): sie kommen aus einem nach Kerze sortierten Index der Spannen
  const pivotsAt = (_t: unknown, k: number) => alivePivotsIn(trend, k, h2.idx, i.idx);
  let first: F2618Shape | null = null;
  for (const init of [h2, startAt(pivotsAt(trend, bars.length - 1), cdt, h2, i)]) {
    let s = shapeWithStart(bars, cdt, i, init);
    first ??= s;
    for (let n = 0; n < 3 && s.touch; n++) {
      const next = startAt(pivotsAt(trend, s.touch.idx), cdt, h2, i);
      if (next.idx === s.start.idx && next.price === s.start.price) return s;
      s = shapeWithStart(bars, cdt, i, next);
    }
  }
  return { ...first!, touch: null };
}

const spanIndex = new WeakMap<object, Map<string, { from: number; to: number }[]>>();

/**
 * Die Kerzen, in denen ein Paar (H1, erster Wendepunkt danach) im Trendzug stehen kann: wo beide Wendepunkte zugleich gezeichnet sind (Spannen `from` bis vor `to`). Eine Obermenge
 * der Kerzen, in denen das Paar eine Basis der Suche war (zwischen beiden darf kein weiterer Wendepunkt liegen, das prüft diese Funktion nicht). Eine Berührung außerhalb dieser Kerzen
 * hat die Suche nie als Basis gesehen.
 */
export function pairAlive(trend: Pick<TrendModel, 'spans'> | undefined, h1: CdtPoint, first: CdtPoint): { from: number; to: number }[] {
  if (!trend) return [];
  let byPivot = spanIndex.get(trend);
  if (!byPivot) {
    spanIndex.set(trend, (byPivot = new Map()));
    for (const sp of trend.spans) {
      const key = `${sp.pivot.idx}|${sp.pivot.price}`;
      const list = byPivot.get(key);
      if (list) list.push({ from: sp.from, to: sp.to });
      else byPivot.set(key, [{ from: sp.from, to: sp.to }]);
    }
  }
  const a = byPivot.get(`${h1.idx}|${h1.price}`) ?? [];
  const b = byPivot.get(`${first.idx}|${first.price}`) ?? [];
  const out: { from: number; to: number }[] = [];
  for (const x of a) for (const y of b) {
    const from = Math.max(x.from, y.from);
    const to = Math.min(x.to, y.to);
    if (from < to) out.push({ from, to });
  }
  return out;
}

/** Zu jeder Kerze `k` die erste Kerze mit dem äußersten Docht der Seite `side` in [k, Ende): das jüngste laufende Extrem nach einem H2 an `k − 1` */
export function farthestFrom(bars: Bars, side: ZoneSide): number[] {
  const n = bars.length;
  const out = new Array<number>(n + 1).fill(-1);
  for (let k = n - 1; k >= 0; k--) {
    const next = out[k + 1];
    out[k] = next < 0 || outward(side, wickEnd(bars[k], side)) >= outward(side, wickEnd(bars[next], side)) ? k : next;
  }
  return out;
}

const sortedSpans = new WeakMap<object, PivotSpan[]>();

/** Die Wendepunkte mit Kerze in [lo, hi], die nach Kerze `k` galten, alt → neu: wie `pivotsAt` (cdtBase.ts) gefiltert auf den Bereich, ohne alle Spannen zu prüfen */
export function alivePivotsIn(trend: Pick<TrendModel, 'spans'> | undefined, k: number, lo: number, hi: number): Pivot[] {
  if (!trend) return [];
  let sorted = sortedSpans.get(trend);
  if (!sorted) sortedSpans.set(trend, (sorted = [...trend.spans].sort((a, b) => a.pivot.idx - b.pivot.idx)));
  let a = 0;
  let b = sorted.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (sorted[m].pivot.idx < lo) a = m + 1;
    else b = m;
  }
  const out: Pivot[] = [];
  for (let n = a; n < sorted.length && sorted[n].pivot.idx <= hi; n++) if (sorted[n].from <= k && k < sorted[n].to) out.push(sorted[n].pivot);
  return out;
}
