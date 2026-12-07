/**
 * Basen des Doppeltops für die gemeinsame Auswahl (1203-P1 Schritt 5): H1 und der erste Wendepunkt danach (Anfang von N), die Paare zu früheren Kerzen aus den Spannen des
 * Trendzugs, die Bedingungen CDT-01 bis CDT-06 einer Form (CDT und 2618) und die Bausteine, die `cdtChecks.ts` dafür braucht. `correctionLow`, `extremeAfter` und
 * `impulseStart` kommen aus `cdt.ts` (1203-P1.16: vorher Kopien, damit eine Änderung von `cdt.ts` die Regelversionen nicht anhob; seit der Golden je Formation braucht
 * eine Änderung ohne andere Ausgabe keine neue Version).
 */
import { cdtCore, correctionLow, depthOf, extremeAfter, flag, previousPivotOfSide, type CdtBase, type CdtPoint, type CdtShape } from './cdt';
import { closesBeyond, otherSide, probeFractal, wickEnd, type ZoneSide } from './frz';
import { CDT_PARAMS, FRZ_PARAMS } from './params';
import type { Env } from './reasons';
import type { Pivot, PivotSpan, TrendModel } from './trd';
import type { CheckState, FormationBar } from './types';

type Bars = readonly FormationBar[];

/** Basis mit dem festen Anfang von N (`first`, der erste Wendepunkt nach H1); `n` ist das heutige Korrekturtief bis H2 */
export interface CdtFirstBase extends CdtBase {
  first: CdtPoint;
}

/** Form mit dem festen Anfang von N; eigene Punkte (`checkCdtCandidate`) haben ihn nicht */
export type CdtFirstShape = CdtShape & { first?: CdtPoint };

/** Paar aus H1 und dem ersten Wendepunkt danach */
export interface CdtPair {
  h1: CdtPoint;
  first: CdtPoint;
  es: ZoneSide;
}

/** Paare aus einer Liste von Wendepunkten (alt → neu), jüngstes Paar zuerst: H1 ist einer der letzten `lookbackPivots` Wendepunkte vor dem jüngsten */
export function pairsOf(pivots: readonly Pivot[]): CdtPair[] {
  const pt = (p: Pivot): CdtPoint => ({ idx: p.idx, price: p.price });
  const out: CdtPair[] = [];
  for (let i = pivots.length - 2; i >= Math.max(0, pivots.length - 1 - CDT_PARAMS.lookbackPivots); i--) out.push({ h1: pt(pivots[i]), first: pt(pivots[i + 1]), es: pivots[i].side });
  return out;
}

/** Paare der Umgebung zum Zeitpunkt der Messung */
export const pivotPairs = (env: Env, tf: Env['tf']): CdtPair[] => pairsOf(env.trends.get(tf)?.pivots ?? []);

/** Die Wendepunkte, die nach Kerze `k` galten (Spannen: gezeichnet ab Kerze `from`, weg ab Kerze `to`), alt → neu; gleich `trend.pivots` der Umgebung zu den ersten k + 1 Kerzen */
export const pivotsAt = (trend: Pick<TrendModel, 'spans'> | undefined, k: number): Pivot[] =>
  (trend?.spans ?? [])
    .filter((sp) => sp.from <= k && k < sp.to)
    .map((sp) => sp.pivot)
    .sort((a, b) => a.idx - b.idx);

/**
 * Die Paare nach Kerze `k` aus den Spannen eines späteren Trends: dieselben wie `pivotPairs` einer Umgebung zu den ersten k + 1 Kerzen, ohne diese Umgebung zu bauen
 */
export const pairsAt = (trend: Pick<TrendModel, 'spans'> | undefined, k: number): CdtPair[] => pairsOf(pivotsAt(trend, k));

/**
 * Wie `pairsAt`, aber für aufsteigende Kerzen aus einem Lauf über die Spannen (statt jede Kerze alle Spannen zu prüfen): ein Wechsel des Trends oder eine frühere Kerze
 * beginnt den Lauf neu
 */
export function pairsSweep(): (trend: Pick<TrendModel, 'spans'> | undefined, k: number) => CdtPair[] {
  let current: Pick<TrendModel, 'spans'> | undefined;
  let byFrom: PivotSpan[] = [];
  let byTo: PivotSpan[] = [];
  let nextFrom = 0;
  let nextTo = 0;
  let pos = new Map<PivotSpan, number>();
  let alive: PivotSpan[] = [];
  let last = -1;
    // 1204-A2.5: die lebenden Spannen bleiben nach (Kerze des Wendepunkts, Reihenfolge nach Beginn) sortiert; vorher wurde die ganze Menge bei jeder Kerze
    // kopiert, durchsucht und sortiert. Lebend nach Kerze k: Beginn ≤ k und nicht Ende ≤ k (dieselbe Menge wie Hinzufügen und Löschen der Menge).
  const at = (sp: PivotSpan): number => {
    let lo = 0;
    let hi = alive.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const a = alive[mid];
      if (a.pivot.idx - sp.pivot.idx < 0 || (a.pivot.idx === sp.pivot.idx && pos.get(a)! < pos.get(sp)!)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return (trend, k) => {
    if (trend !== current || k < last) {
      current = trend;
      byFrom = [...(trend?.spans ?? [])].sort((a, b) => a.from - b.from);
      pos = new Map(byFrom.map((sp, i) => [sp, i]));
      byTo = byFrom.filter((sp) => Number.isFinite(sp.to)).sort((a, b) => a.to - b.to);
      nextFrom = 0;
      nextTo = 0;
      alive = [];
    }
    last = k;
    while (nextFrom < byFrom.length && byFrom[nextFrom].from <= k) {
      const sp = byFrom[nextFrom++];
      if (sp.to <= k) continue;
      alive.splice(at(sp), 0, sp);
    }
    while (nextTo < byTo.length && byTo[nextTo].to <= k) {
      const sp = byTo[nextTo++];
      const i = at(sp);
      if (alive[i] === sp) alive.splice(i, 1);
    }
    return pairsOf(alive.map((sp) => sp.pivot));
  };
}

/** Korrekturtief eines Paares mit dem heutigen H2 (der äußerste Docht seit dem Anfang von N) */
export const firstBaseOf = (bars: Bars, p: CdtPair): CdtFirstBase => ({ h1: p.h1, n: correctionLow(bars, p.first, extremeAfter(bars, p.first.idx, p.es), otherSide(p.es)), first: p.first });

/**
 * Die Bedingungen CDT-01 bis CDT-06 einer Form (Form, Verhältnisse, Vortrend; Reihenfolge der Prüfungen), die Tiefe der Korrektur (CDT-04, null ohne Impulsbeginn) und
 * die vier Bedingungen von `cdtCore` (CDT-12 und CDT-15 liest cdtChecks.ts daraus).
 * `evaluate` in cdtChecks.ts und 2618 (`CDT_FORM` in f2618Checks.ts) lesen dieselben Werte.
 */
export function cdtFormStates(env: Env, tf: Env['tf'], s: CdtShape): { states: CheckState[]; depth: number | null; core: ReturnType<typeof cdtCore> } {
  const { bars } = env.views.get(tf)!;
  const N = FRZ_PARAMS.neighbors;
  const { es, cs, h1, n, h2, zone } = s;
  const fractalDone = (idx: number, side: ZoneSide) => {
    const probe = probeFractal(bars, idx, side);
    return probe.leftBars === N && probe.rightBars === N && probe.beyond === 0;
  };
  const states: CheckState[] = [];
  states.push(flag(fractalDone(h1.idx, es) && h1.price === wickEnd(bars[h1.idx], es)));
  const prev = previousPivotOfSide(env, tf, es, h1.idx);
  if (prev === null) states.push('unmeasurable');
  else {
    let closed = false;
    for (let k = prev.idx + 1; k <= h1.idx; k++) if (closesBeyond(bars[k], prev.price, es)) closed = true;
    states.push(flag(closed));
  }
  states.push(flag(fractalDone(n.idx, cs) && n.price === wickEnd(bars[n.idx], cs)));
  const depth = depthOf(env, tf, es, h1, n.price);
  states.push(depth === null ? 'unmeasurable' : flag(depth >= CDT_PARAMS.minCorrection));
  // Trendrichtung bei H2 (CDT-06): `formationTrendDir` liest sie aus dem Lauf je Reihe (`TrendTape`)
  const core = cdtCore(env, tf, es, h1, h2, zone);
  states.push(core.c05, core.c06);
  return { states, depth, core };
}

export { otherSide };
