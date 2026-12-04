/**
 * Bausteine der 2618 für die gemeinsame Auswahl (1203-P1 Schritt 6): die Pivots, die zu einer früheren Kerze galten (Spannen des Trendzugs), der Beginn des Impulses
 * mit diesen Pivots, alle laufenden Extreme nach H2 (mögliche I) und die Messung von Berührung und Beginn zusammen. `startAt` ist eine Kopie von `startOf` aus `f2618.ts`
 * (dort nicht ausgeführt): `f2618.ts` steht in den Listen mehrerer Formationen, eine Änderung würde ihre Regelversionen anheben (wie `cdtBase.ts` und `trendDirAt.ts`).
 * Das Zusammenführen der Kopien ist ein späterer Schritt (1203-P1.16).
 */
import { cdtCore, depthOf, flag, previousPivotOfSide, type CdtPoint, type CdtShape } from './cdt';
import { legDirOf, type FibLeg } from './fib';
import { measureTouch, breakOf, type F2618Shape } from './f2618';
import { closesBeyond, outward, probeFractal, wickEnd, type ZoneSide } from './frz';
import { CDT_PARAMS, FRZ_PARAMS } from './params';
import type { Env } from './reasons';
import { trendDirAt } from './trendDirAt';
import type { Pivot, PivotSpan, TrendModel } from './trd';
import type { CheckState, FormationBar } from './types';

type Bars = readonly FormationBar[];

/** Die Pivots, die nach Kerze `k` galten (Spannen: gezeichnet ab Kerze `from`, weg ab Kerze `to`), alt → neu; gleich `trend.pivots` der Umgebung zu den ersten k + 1 Kerzen */
export const pivotsAt = (trend: Pick<TrendModel, 'spans'> | undefined, k: number): Pivot[] =>
  (trend?.spans ?? [])
    .filter((sp) => sp.from <= k && k < sp.to)
    .map((sp) => sp.pivot)
    .sort((a, b) => a.idx - b.idx);

/** Beginn des Impulses zu I (E-8) mit gegebenen Pivots: ist I ein Wendepunkt, der Wendepunkt davor auf der Seite von H2 (nicht vor H2), sonst H2 (`startOf` in f2618.ts) */
export function startAt(pivots: readonly Pivot[], s: Pick<CdtShape, 'es' | 'cs'>, h2: CdtPoint, i: CdtPoint): CdtPoint {
  const at = pivots.findIndex((p) => p.idx === i.idx && p.side === s.cs);
  const prev = at > 0 ? pivots[at - 1] : undefined;
  return prev && prev.side === s.es && prev.idx >= h2.idx ? { idx: prev.idx, price: prev.price } : h2;
}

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

/**
 * Die Zustände von CDT-01 bis CDT-06 für ein Paar (Reihenfolge wie `CDT_FORM` in f2618Checks.ts): dieselben Rechnungen wie `evaluate` in cdtChecks.ts für diese sechs Bedingungen
 * (dort nicht ausgeführt, siehe oben), mit der Trendrichtung aus dem Lauf je Reihe (`trendDirAt`) statt `formationTrendDir` je Kerze. 2618 liest nur diese sechs; die übrigen
 * Prüfungen des Doppeltops (RSI, Umkehrkerze, Fib-Level, Zeichnungen) braucht es dafür nicht.
 */
export function cdtFormStates(env: Env, tf: Env['tf'], s: CdtShape): CheckState[] {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const N = FRZ_PARAMS.neighbors;
  const { es, cs, h1, n, h2, zone } = s;
  const fractalDone = (idx: number, side: ZoneSide) => {
    const probe = probeFractal(bars, idx, side);
    return probe.leftBars === N && probe.rightBars === N && probe.beyond === 0;
  };
  const out: CheckState[] = [];
  out.push(flag(fractalDone(h1.idx, es) && h1.price === wickEnd(bars[h1.idx], es)));
  const prev = previousPivotOfSide(env, tf, es, h1.idx);
  if (prev === null) out.push('unmeasurable');
  else {
    let closed = false;
    for (let k = prev.idx + 1; k <= h1.idx; k++) if (closesBeyond(bars[k], prev.price, es)) closed = true;
    out.push(flag(closed));
  }
  out.push(flag(fractalDone(n.idx, cs) && n.price === wickEnd(bars[n.idx], cs)));
  const depth = depthOf(env, tf, es, h1, n.price);
  out.push(depth === null ? 'unmeasurable' : flag(depth >= CDT_PARAMS.minCorrection));
  const core = cdtCore(env, tf, es, h1, h2, zone, (idx) => trendDirAt(view, idx));
  out.push(core.c05, core.c06);
  return out;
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

/** Die Wendepunkte mit Kerze in [lo, hi], die nach Kerze `k` galten, alt → neu: wie `pivotsAt` gefiltert auf den Bereich, ohne alle Spannen zu prüfen */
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
