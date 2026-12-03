/**
 * Basen des Doppeltops für die gemeinsame Auswahl (1203-P1 Schritt 5): H1 und der erste Wendepunkt danach (Anfang von N), die Paare zu früheren Kerzen aus den Spannen des
 * Trendzugs und die Bausteine, die `cdtChecks.ts` dafür braucht. `correctionLow`, `extremeAfter` und `impulseStart` sind Kopien aus `cdt.ts` (dort nicht ausgeführt): eine
 * Änderung von `cdt.ts` würde acht Regelversionen anheben, denn die Datei steht in den Listen von ABCD, GAR, BAT, CYP, LIB, OBO, TDF und 2618 (wie `trendDirAt.ts`).
 */
import { outward, otherSide, wickEnd, type ZoneSide } from './frz';
import type { CdtBase, CdtPoint, CdtShape } from './cdt';
import { CDT_PARAMS } from './params';
import type { Env } from './reasons';
import type { Pivot, PivotSpan, TrendModel } from './trd';
import type { FormationBar } from './types';

type Bars = readonly FormationBar[];

/** Basis mit dem festen Anfang von N (`first`, der erste Wendepunkt nach H1); `n` ist das heutige Korrekturtief bis H2 */
export interface CdtFirstBase extends CdtBase {
  first: CdtPoint;
}

/** Form mit dem festen Anfang von N; eigene Punkte (`checkCdtCandidate`) haben ihn nicht */
export type CdtFirstShape = CdtShape & { first?: CdtPoint };

/** Äußerster Docht auf der Seite `es` nach Kerze `from` (ohne `from`); null ohne spätere Kerze */
export function extremeAfter(bars: Bars, from: number, es: ZoneSide): CdtPoint | null {
  let best: CdtPoint | null = null;
  for (let k = from + 1; k < bars.length; k++) {
    const price = wickEnd(bars[k], es);
    if (best === null || outward(es, price) > outward(es, best.price)) best = { idx: k, price };
  }
  return best;
}

/** N = Korrekturtief: der äußerste Docht auf der Seite von N zwischen dem ersten Wendepunkt nach H1 und H2 (`correctionLow` in cdt.ts); ohne H2 bleibt der erste Wendepunkt */
export function correctionLow(bars: Bars, first: CdtPoint, h2: CdtPoint | null | undefined, cs: ZoneSide): CdtPoint {
  let n = first;
  if (!h2) return n;
  for (let k = first.idx + 1; k < h2.idx; k++) {
    const price = wickEnd(bars[k], cs);
    if (outward(cs, price) > outward(cs, n.price)) n = { idx: k, price };
  }
  return n;
}

/** Preis des Impulsbeginns der Bewegung zu H1 (`impulseStart` in cdt.ts): Beginn der Fib-Messung, die an H1 endet, sonst der Wendepunkt davor */
export function impulseStart(env: Env, tf: Env['tf'], es: ZoneSide, h1: CdtPoint): number | null {
  const leg = env.fibs.get(tf)?.legs.find((l) => l.end.idx === h1.idx);
  if (leg) return leg.start.price;
  const before = [...(env.trends.get(tf)?.pivots ?? [])].reverse().find((p) => p.idx < h1.idx && p.side !== es);
  return before ? before.price : null;
}

/** Paar aus H1 und dem ersten Wendepunkt danach */
export interface CdtPair {
  h1: CdtPoint;
  first: CdtPoint;
  es: ZoneSide;
}

/** Paare aus einer Liste von Wendepunkten (alt → neu), jüngstes Paar zuerst: H1 ist einer der letzten `lookbackPivots` Wendepunkte vor dem jüngsten (wie `selectBases` in cdt.ts) */
export function pairsOf(pivots: readonly Pivot[]): CdtPair[] {
  const pt = (p: Pivot): CdtPoint => ({ idx: p.idx, price: p.price });
  const out: CdtPair[] = [];
  for (let i = pivots.length - 2; i >= Math.max(0, pivots.length - 1 - CDT_PARAMS.lookbackPivots); i--) out.push({ h1: pt(pivots[i]), first: pt(pivots[i + 1]), es: pivots[i].side });
  return out;
}

/** Paare der Umgebung zum Zeitpunkt der Messung */
export const pivotPairs = (env: Env, tf: Env['tf']): CdtPair[] => pairsOf(env.trends.get(tf)?.pivots ?? []);

/**
 * Die Paare nach Kerze `k` aus den Spannen eines späteren Trends (`spans`: Wendepunkt gezeichnet ab Kerze `from`, weg ab Kerze `to`): dieselben wie `pivotPairs` einer Umgebung
 * zu den ersten k + 1 Kerzen, ohne diese Umgebung zu bauen
 */
export const pairsAt = (trend: Pick<TrendModel, 'spans'> | undefined, k: number): CdtPair[] =>
  pairsOf(
    (trend?.spans ?? [])
      .filter((sp) => sp.from <= k && k < sp.to)
      .map((sp) => sp.pivot)
      .sort((a, b) => a.idx - b.idx),
  );

/**
 * Wie `pairsAt`, aber für aufsteigende Kerzen aus einem Lauf über die Spannen (statt jede Kerze alle Spannen zu prüfen): ein Wechsel des Trends oder eine frühere Kerze
 * beginnt den Lauf neu
 */
export function pairsSweep(): (trend: Pick<TrendModel, 'spans'> | undefined, k: number) => CdtPair[] {
  let current: Pick<TrendModel, 'spans'> | undefined;
  let sorted: PivotSpan[] = [];
  let next = 0;
  let alive = new Set<PivotSpan>();
  let last = -1;
  return (trend, k) => {
    if (trend !== current || k < last) {
      current = trend;
      sorted = [...(trend?.spans ?? [])].sort((a, b) => a.from - b.from);
      next = 0;
      alive = new Set();
    }
    last = k;
    while (next < sorted.length && sorted[next].from <= k) alive.add(sorted[next++]);
    for (const sp of alive) if (sp.to <= k) alive.delete(sp);
    return pairsOf([...alive].map((sp) => sp.pivot).sort((a, b) => a.idx - b.idx));
  };
}

/** Korrekturtief eines Paares mit dem heutigen H2 (`secondTopOf` standardmäßig der äußerste Docht seit dem Anfang von N): wie `selectBases` */
export const firstBaseOf = (bars: Bars, p: CdtPair): CdtFirstBase => ({ h1: p.h1, n: correctionLow(bars, p.first, extremeAfter(bars, p.first.idx, p.es), otherSide(p.es)), first: p.first });

export { otherSide };
