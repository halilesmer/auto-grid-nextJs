/**
 * Gemeinsame Auswahl „beim Einstieg gezeigt“ für OBO, LIB, CDT, 2618 und TDF (1203-P1 Schritt 2; 1203-P1.4 = c, 1203-P1.5 = b, Halil 2026-12-03).
 * Dieselben Regeln wie `analyzeXabcd` (xabcd.ts), ohne dessen Basen-Logik: die Formation misst ihre Basen (`measure`), die Auswahl hier ist für alle gleich.
 * `analyzeXabcd` und `abcdChecks.ts` nutzen sie nicht und bleiben unverändert.
 *
 * - Beendeter Handel (1202-A3.1, `finishedBefore`): vor der letzten Kerze beendet, ist er keine Basis mehr; ein Ende in der letzten Kerze zeigt sich einmal.
 * - Regel B (1122-A3.2), träge wie `hidden(top)`: ein eingegangener Handel, der zum Schluss seiner Einstiegskerze nicht gezeigt war, wird nie gezeigt.
 *   Geprüft wird nur der eingegangene Kandidat, der sonst gezeigt würde (`tradeAt` rechnet den früheren Schluss einmal je Kontext); ohne eingegangenen Kandidaten nie.
 * - Vorrang (1121-A1.3): ein eingegangener Handel, der vor der letzten Kerze einging, noch läuft (oder in ihr endet) und nicht verborgen ist, wird gezeigt,
 *   auch wenn die Suche ihn nur noch auf einer früheren Basis findet (`earlier`, Basis und Einstieg am Einstieg eingefroren, 1122-A28.1). Unter mehreren
 *   gilt der zuerst eingegangene; bei gleicher Einstiegskerze die beim Einstieg gezeigten Punkte (`frozenOf`), dann die wenigsten `misses`.
 * - Gleiche Kerze (1202-A3.2.3 = B): endet der Vorrang in der letzten Kerze und trägt die beste Basis einen Handel, der in derselben Kerze eingeht, gilt der neue.
 * - Hayalet (1120-A42.1, 1122-A28.1): derselbe Handel (Schlüssel) auf einer anderen Basis mit anderem Ausgang, nachdem die beim Einstieg gezeigte Basis endete.
 * - Identität: Seite, Einstiegskerze, Einstieg (`tradeKey`) und die Punkte `points`; Punkte, die nach dem Einstieg wandern (CDT `H2`), gehören nicht dazu.
 * - Jede Messung kommt in den Handelsbuch (`noteTrade`), jeder Schluss in die gezeigten Schlüssel (`recordShown`); `ledger.tradeAt` liest `history.ts`.
 *
 * Der Einstieg einer früheren Basis friert die Formation selbst ein: ihr `measure` misst die Basis so, dass Einstieg und Punkte die zur Einstiegskerze bleiben
 * (wie `evaluateFrozenD` bei den Harmoniken). `earlierBases` liefert die Basen; die Formation wählt die Zeiten, zu denen sich ihre Basen ändern.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import type { FormationContext } from './context';
import type { ContextTimeframe } from './params';
import type { Env } from './reasons';
import {
  enteredTrade,
  entryInHistory,
  finishedBefore,
  frozenOf,
  hiddenOf,
  noteTrade,
  pointsKey,
  recordShown,
  shownKeysOf,
  tradeAtOf,
  tradeKey,
  tradeLedgerOf,
  type Shown,
} from './shownTrade';
import type { Candidate, FormationBar } from './types';

type Bars = readonly FormationBar[];

/** Zähler der Suchlast für Tests (Arbeit statt Zeit): `searches` = Auswahlen, `tradeAt` = nachgerechnete frühere Schlüsse, `earlier` = gemessene frühere Basen */
export const tradeSelectWork = { searches: 0, tradeAt: 0, earlier: 0, basesAt: 0 };

/** Ergebnis der Messung einer Zeiteinheit zu einem Zeitpunkt */
export interface Measured {
  /** Kandidaten der heutigen Basen */
  recent: readonly Candidate[];
  /** Kandidaten früherer Basen im Verlaufsfenster (eingefroren); sie zählen nur mit laufendem Handel (Vorrang) */
  earlier?: readonly Candidate[];
}

export interface TradeSearch {
  /** Code der Formation: Handelsbuch (`tradeLedgerOf`) und gezeigte Schlüssel je Kontext */
  form: string;
  /** Punkte der Identität (`pointsKey`), ohne Punkte, die nach dem Einstieg wandern */
  points: readonly string[];
  /** Reihenfolge unter den heutigen Basen: negativ, wenn `a` vor `b` gezeigt wird (z. B. wenigste `misses`, dann die jüngste) */
  compare: (a: Candidate, b: Candidate) => number;
  /** Verletzte Form-Bedingungen: unter laufenden Handeln mit gleicher Einstiegskerze gilt der mit den wenigsten */
  misses: (c: Candidate) => number;
  /** Misst die Basen der Zeiteinheit (`env` mit Kerzen bis `at`; ein früherer Schluss kommt ohne Zonen, 1122-A41.1) */
  measure: (env: Env, tf: ContextTimeframe, at: number) => Measured;
}

export interface TradeSearchRun {
  /** Gezeigter Kandidat der Zeiteinheit zum Zeitpunkt `at` (die Suche selbst); merkt sich den Handel als Schlüssel */
  shownAt: (env: Env, tf: ContextTimeframe, at: number) => Candidate | null;
  /** Gezeigter Handel zu einem früheren Schluss (einmal je Kontext gerechnet) */
  tradeAt: (tf: ContextTimeframe, at: number) => Shown;
}

/** Ein Schlüssel-Gültigkeitsbereich je Formation, damit die gezeigten Schlüssel über Aufrufe hinweg je Kontext bestehen */
const scopes = new Map<string, object>();
const scopeOf = (form: string): object => {
  let scope = scopes.get(form);
  if (!scope) scopes.set(form, (scope = { form }));
  return scope;
};

/** Beendeter Handel für die Hayalet-Regel */
interface Ended {
  points: string;
  stop: number | null;
  endIdx: number;
}

/** Suche einer Formation in einem Kontext mit der gemeinsamen Auswahl */
export function tradeSearchOf(ctx: FormationContext, s: TradeSearch): TradeSearchRun {
  const keys = shownKeysOf(ctx, scopeOf(s.form));
  const ledger = tradeLedgerOf(ctx, s.form);
  const shownAt = (env: Env, tf: ContextTimeframe, at: number): Candidate | null => {
    tradeSelectWork.searches++;
    const bars = env.views.get(tf)?.bars ?? [];
    const measured = s.measure(env, tf, at);
    const earlier = measured.earlier ?? [];
    tradeSelectWork.earlier += earlier.length;
    for (const c of measured.recent) noteTrade(ledger, tf, bars, c, s.points);
    for (const c of earlier) noteTrade(ledger, tf, bars, c, s.points);
    const last = bars.length - 1;
    const ordered = [...measured.recent].sort(s.compare);
    if (last < 0) return ordered[0] ?? null;
    const gone = (c: Candidate) => finishedBefore(c, last);
    const hiddenRaw = hiddenOf(tf, bars, tradeAt);
    // Regel B träge: nur eingegangene Handel vor der letzten Kerze rechnen den früheren Schluss nach (sonst ist `hiddenOf` ohnehin false)
    const hidden = (c: Candidate) => enteredTrade(c) && c.trade!.entryIdx! < last && hiddenRaw(c);
    const frozen = frozenOf(tf, bars, tradeAt, s.points);
    // vor der letzten Kerze beendete Handel je Schlüssel (Hayalet)
    const endedByKey = new Map<string, Ended[]>();
    for (const c of [...measured.recent, ...earlier]) {
      const endIdx = c.trade?.status?.endIdx;
      if (!enteredTrade(c) || endIdx === undefined || endIdx >= last) continue;
      const key = tradeKey(c, bars)!;
      endedByKey.set(key, [...(endedByKey.get(key) ?? []), { points: pointsKey(c, s.points), stop: c.trade!.stop ?? null, endIdx }]);
    }
    const dur = TIMEFRAME_SEC[tf];
    const ghost = (c: Candidate): boolean => {
      const list = enteredTrade(c) && c.trade!.entryIdx! < last ? endedByKey.get(tradeKey(c, bars)!) : undefined;
      if (!list) return false;
      const atEntry = tradeAt(tf, bars[c.trade!.entryIdx!].time + dur).points;
      const own = pointsKey(c, s.points);
      // derselbe Ausgang (gleicher Stop, gleiche Endkerze) mit verschobenem Punkt ist kein anderer Handel (1122-A3.2)
      const sameOutcome = (e: Ended) => c.trade!.stop === e.stop && c.trade!.status!.endIdx === e.endIdx;
      return atEntry !== own && list.some((e) => e.points === atEntry && !sameOutcome(e));
    };
    const skip = (c: Candidate) => gone(c) || hidden(c) || ghost(c);
    const best = ordered.find((c) => !skip(c)) ?? null;
    // Vorrang: laufende Handel aus heutigen und früheren Basen. Das Verlaufsfenster ab dem Einstieg (1122-A1.4 a) gilt nur für frühere Basen; eine heutige
    // Basis behält ihren laufenden Handel wie in xabcd. Reihenfolge der heutigen wie `compare`: bei Gleichstand gilt die zuerst gereihte (xabcd: die jüngste)
    const running = (c: Candidate) => {
      if (!enteredTrade(c)) return false;
      const endIdx = c.trade!.status!.endIdx;
      return c.trade!.entryIdx! < last && (endIdx === undefined || endIdx >= last);
    };
    const open = [...ordered.filter(running), ...earlier.filter((c) => running(c) && entryInHistory(tf, bars, c, at))];
    open.sort((x, y) => x.trade!.entryIdx! - y.trade!.entryIdx!);
    let kept: { candidate: Candidate; unmet: number; entryIdx: number; frozen: boolean } | null = null;
    for (const c of open) {
      const entryIdx = c.trade!.entryIdx!;
      if (kept !== null && entryIdx > kept.entryIdx) break;
      if (skip(c)) continue;
      const unmet = s.misses(c);
      const isFrozen = frozen(c);
      if (kept !== null && (kept.frozen > isFrozen || (kept.frozen === isFrozen && unmet >= kept.unmet))) continue;
      kept = { candidate: c, unmet, entryIdx, frozen: isFrozen };
    }
    const sameCandle = kept !== null && kept.candidate.trade!.status!.endIdx === last && best !== null && enteredTrade(best) && best.trade!.entryIdx === last;
    const shown = (sameCandle ? best : kept?.candidate) ?? best;
    recordShown(keys, tf, bars, shown, undefined, s.points);
    return shown;
  };
  // früherer Schluss: ohne Zonen, einmal je Kontext (`tradeAtOf`); `shownAt` ruft es erst nach dieser Zeile
  const tradeAt = tradeAtOf(ctx, keys, (e, tf, at) => {
    tradeSelectWork.tradeAt++;
    return shownAt(e, tf, at);
  });
  ledger.tradeAt = tradeAt;
  return { shownAt, tradeAt };
}

/**
 * Frühere Basen im Verlaufsfenster (1203-P1.5 b, wie `historicBases` der Harmoniken): die Basen, die zu einer früheren Kerze `k` galten (`basesAt(k)`,
 * nur Kerzen bis `k`), jüngste zuerst, jede einmal (`keyOf`), ohne die Basen der letzten Kerze. `at` = die jüngste Kerze, zu der die Basis galt.
 * `times` (absteigend): nur diese Kerzen (z. B. wo sich die Wendepunkte der Formation änderten); ohne Angabe jede Kerze im Fenster. Die erste Kerze im Fenster
 * kommt immer dazu: eine Basis, die vor dem Fenster entstand und in das Fenster reicht, fehlt sonst (wie `inWindow` in `historicBases`).
 */
export function earlierBases<B>(o: {
  bars: Bars;
  windowStart: number;
  basesAt: (k: number) => readonly B[];
  keyOf: (b: B) => string;
  times?: Iterable<number>;
}): { base: B; at: number }[] {
  const last = o.bars.length - 1;
  if (last < 0) return [];
  const seen = new Set<string>(o.basesAt(last).map(o.keyOf));
  tradeSelectWork.basesAt++;
  const out: { base: B; at: number }[] = [];
  const times = o.times ?? (function* () {
    for (let k = last - 1; k >= 0 && o.bars[k].time >= o.windowStart; k--) yield k;
  })();
  const first = o.bars.findIndex((b) => b.time >= o.windowStart);
  const visit = (k: number) => {
    tradeSelectWork.basesAt++;
    for (const b of o.basesAt(k)) {
      const key = o.keyOf(b);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ base: b, at: k });
    }
  };
  let firstSeen = false;
  for (const k of times) {
    if (k >= last || k < 0 || o.bars[k].time < o.windowStart) continue;
    if (k === first) firstSeen = true;
    visit(k);
  }
  if (!firstSeen && first >= 0 && first < last) visit(first);
  return out;
}
