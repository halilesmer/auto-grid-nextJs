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
 * - Gültig geht vor (1205-A1.3 = C, Halil 2026-12-05): ist der beste Kandidat der letzten Kerze gültig, hat ein ungültiger laufender Handel keinen Vorrang; ein
 *   gültiger laufender Handel behält ihn. Der ungültige wird übersprungen, ein später eingegangener gültiger laufender Handel zählt weiter. Gegen einen ungültigen
 *   oder im Aufbau stehenden besten Kandidaten behält auch der ungültige laufende Handel den Vorrang. Urteil = das des vollen Kandidaten (`finalize`).
 * - Gleiche Kerze (1202-A3.2.3 = B): endet der Vorrang in der letzten Kerze und trägt die beste Basis einen Handel, der in derselben Kerze eingeht, gilt der neue.
 * - Hayalet (1120-A42.1, 1122-A28.1): derselbe Handel (Schlüssel) auf einer anderen Basis mit anderem Ausgang, nachdem die beim Einstieg gezeigte Basis endete.
 * - Identität: Seite, Einstiegskerze, Einstieg (`tradeKey`) und die Punkte `points`; Punkte, die nach dem Einstieg wandern (CDT `H2`), gehören nicht dazu.
 * - Jede Messung kommt in den Handelsbuch (`deferNotes`, notiert beim Lesen), jeder Schluss in die gezeigten Schlüssel (`recordShown`); `ledger.tradeAt` liest `history.ts`.
 *
 * Der Einstieg einer früheren Basis friert die Formation selbst ein: ihr `measure` misst die Basis so, dass Einstieg und Punkte die zur Einstiegskerze bleiben
 * (wie `evaluateFrozenD` bei den Harmoniken). `earlierBases` liefert die Basen; die Formation wählt die Zeiten, zu denen sich ihre Basen ändern.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import type { FormationContext } from './context';
import type { ContextTimeframe } from './params';
import type { Env } from './reasons';
import {
  deferNotes,
  enteredTrade,
  entryInHistory,
  finishedBefore,
  frozenOf,
  hiddenOf,
  pointsKey,
  recordShown,
  shownKeysOf,
  tradeAtOf,
  tradeLedgerOf,
  type Shown,
} from './shownTrade';
import type { Candidate, FormationBar } from './types';

type Bars = readonly FormationBar[];

/**
 * Zähler der Suchlast für Tests (Arbeit statt Zeit): `searches` = Auswahlen, `tradeAt` = nachgerechnete frühere Schlüsse, `earlier` = gemessene frühere Basen,
 * `indexed` = Einträge, die `earlierIndexOf` je Abfrage ansieht, `listed` = Basen, die es liefert (1204-A2.5)
 */
export const tradeSelectWork = { searches: 0, tradeAt: 0, earlier: 0, basesAt: 0, indexed: 0, listed: 0 };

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
  /**
   * Macht aus dem gewählten Kandidaten den vollen: `measure` darf frühere Basen leicht messen (nur Punkte und Handel, ohne Prüfungen), weil die meisten nie
   * gezeigt werden. Die Auswahl rechnet mit den leichten, der gezeigte (und `recordShown`) ist der volle. Ohne Angabe bleibt der Kandidat.
   */
  finalize?: (c: Candidate) => Candidate;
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
    // Handelsbuch: erst beim Lesen notiert, in derselben Reihenfolge (`deferNotes`); die Suche liest es nicht (1204-A2.5)
    deferNotes(ledger, tf, bars, measured.recent, s.points);
    deferNotes(ledger, tf, bars, earlier, s.points);
    const last = bars.length - 1;
    const ordered = [...measured.recent].sort(s.compare);
    if (last < 0) return ordered[0] ?? null;
    const gone = (c: Candidate) => finishedBefore(c, last);
    const hiddenRaw = hiddenOf(tf, bars, tradeAt);
    // Regel B träge: nur eingegangene Handel vor der letzten Kerze rechnen den früheren Schluss nach (sonst ist `hiddenOf` ohnehin false)
    const hidden = (c: Candidate) => enteredTrade(c) && c.trade!.entryIdx! < last && hiddenRaw(c);
    const frozen = frozenOf(tf, bars, tradeAt, s.points);
    // vor der letzten Kerze beendete Handel je Einstiegskerze (Hayalet), erst gebaut, wenn die Regel gefragt wird (1204-A2.5): derselbe Schlüssel heißt dieselbe
    // Seite, dieselbe Einstiegskerze und derselbe Einstieg (`tradeKey`); die Einstiegskerze trennt vorab ohne Zeichenkette
    let endedByEntry: Map<number, Candidate[]> | null = null;
    const endedAt = (entryIdx: number): Candidate[] | undefined => {
      if (endedByEntry === null) {
        endedByEntry = new Map();
        for (const list of [measured.recent, earlier]) {
          for (const c of list) {
            const endIdx = c.trade?.status?.endIdx;
            if (!enteredTrade(c) || endIdx === undefined || endIdx >= last) continue;
            const group = endedByEntry.get(c.trade!.entryIdx!);
            if (group) group.push(c);
            else endedByEntry.set(c.trade!.entryIdx!, [c]);
          }
        }
      }
      return endedByEntry.get(entryIdx);
    };
    const dur = TIMEFRAME_SEC[tf];
    const ghost = (c: Candidate): boolean => {
      if (!enteredTrade(c) || c.trade!.entryIdx! >= last) return false;
      const entry = String(c.trade!.entry);
      const list = endedAt(c.trade!.entryIdx!)?.filter((e) => e.side === c.side && String(e.trade!.entry) === entry);
      if (!list || list.length === 0) return false;
      const atEntry = tradeAt(tf, bars[c.trade!.entryIdx!].time + dur).points;
      const own = pointsKey(c, s.points);
      // derselbe Ausgang (gleicher Stop, gleiche Endkerze) mit verschobenem Punkt ist kein anderer Handel (1122-A3.2)
      const sameOutcome = (e: Candidate) => c.trade!.stop === (e.trade!.stop ?? null) && c.trade!.status!.endIdx === e.trade!.status!.endIdx;
      return atEntry !== own && list.some((e) => pointsKey(e, s.points) === atEntry && !sameOutcome(e));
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
    // Gültig geht vor (1205-A1.3): das Urteil des besten Kandidaten erst, wenn ein laufender Handel geprüft wird, und einmal
    const verdictOf = (c: Candidate) => (s.finalize ? s.finalize(c) : c).verdict;
    let bestValid: boolean | undefined;
    const outranked = (c: Candidate) => c !== best && (bestValid ??= best !== null && verdictOf(best) === 'valid') && verdictOf(c) === 'invalid';
    for (const c of open) {
      const entryIdx = c.trade!.entryIdx!;
      if (kept !== null && entryIdx > kept.entryIdx) break;
      // übersprungen, nicht abgebrochen: ein später eingegangener gültiger laufender Handel zählt weiter
      if (skip(c) || outranked(c)) continue;
      const unmet = s.misses(c);
      const isFrozen = frozen(c);
      if (kept !== null && (kept.frozen > isFrozen || (kept.frozen === isFrozen && unmet >= kept.unmet))) continue;
      kept = { candidate: c, unmet, entryIdx, frozen: isFrozen };
    }
    const sameCandle = kept !== null && kept.candidate.trade!.status!.endIdx === last && best !== null && enteredTrade(best) && best.trade!.entryIdx === last;
    const picked = (sameCandle ? best : kept?.candidate) ?? best;
    const shown = picked && s.finalize ? s.finalize(picked) : picked;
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

/** Beschreibung der Basen einer Formation für `earlierIndexOf` */
export interface EarlierSpec<B> {
  /** Name der Formation (mit Zeiteinheit und erster Kerze der Schlüssel des Index) */
  form: string;
  keyOf: (b: B) => string;
  /** Die Basen, die zur Kerze `k` galten (nur Kerzen bis `k`) */
  basesAt: (bars: Bars, k: number) => readonly B[];
  /** Kerzen, an denen sich die Basen ändern können (Reihenfolge und doppelte Werte egal); zwischen zwei solchen Kerzen sind die Basen gleich */
  changeTimes: (bars: Bars) => readonly number[];
}

/** Auftreten einer Basis: sie galt von Kerze `from` bis vor Kerze `to` (`Infinity`: bis zur jüngsten gerechneten Kerze) */
interface Span {
  from: number;
  to: number;
  /** die Basis der Spanne (dasselbe Objekt wie in `seen`) */
  owner: Seen<unknown>;
}
interface Seen<B> {
  base: B;
  key: string;
  spans: Span[];
  /** Reihenfolge, in der der Index die Basis zuerst sah (Gleichstand in der Ausgabe) */
  seq: number;
  /** Abfrage, die `young` zuletzt schrieb, und die jüngste Kerze der Basis im Fenster dieser Abfrage (Arbeitsfeld, statt einer Map je Abfrage) */
  query: number;
  young: number;
  /** Letzter Schritt (Änderungskerze) des Aufbaus, in dem die Basis galt, und ob sie im Schritt davor galt (Arbeitsfelder statt Mengen je Schritt) */
  step: number;
  openBefore: boolean;
}
interface BaseIndex<B> {
  /** erste gerechnete Kerze: der Index beginnt eine Fensterlänge vor dem ersten Fenster, das er bediente (nicht an der ersten Kerze der Reihe) */
  start: number;
  done: number;
  seen: Map<string, Seen<B>>;
  /** Basen des letzten Schritts (offen), in der Reihenfolge ihres ersten Auftretens */
  open: Seen<B>[];
  /** Zähler der Schritte (`Seen.step`) */
  steps: number;
  /** alle Spannen in der Reihenfolge ihres Beginns (aufsteigend; dieselben Objekte wie in `seen`) */
  spans: Span[];
  /** Spannen mit `to = Infinity` (noch nicht geschlossen) */
  unclosed: Set<Span>;
  /** längste geschlossene Spanne (`to − from`): eine ältere geschlossene Spanne kann das Fenster nicht erreichen */
  maxLen: number;
  /** Zähler der Abfragen (Stempel in `Seen.query`) */
  queries: number;
}

const emptyIndex = <B>(): Omit<BaseIndex<B>, 'start'> => ({ done: -1, seen: new Map(), open: [], steps: 0, spans: [], unclosed: new Set(), maxLen: 0, queries: 0 });

const indexes = new WeakMap<FormationContext, Map<string, BaseIndex<never>>>();

/** Erste Kerze mit Öffnungszeit ab `time` (Kerzen aufsteigend nach Zeit); −1 ohne solche (wie `findIndex`) */
function firstAtOrAfter(bars: Bars, time: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time >= time) hi = mid;
    else lo = mid + 1;
  }
  return lo < bars.length ? lo : -1;
}

/** Zahl der Spannen mit Beginn höchstens `k` (Spannen aufsteigend nach Beginn) */
function spansFromUpTo(spans: readonly Span[], k: number): number {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].from <= k) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Frühere Basen wie `earlierBases`, aber mit einem Index je Kontext, Formation, Zeiteinheit und erster Kerze, der nur die neuen Änderungskerzen rechnet: wann jede
 * Basis galt (Spannen). `earlierBases` rechnet bei jedem Aufruf alle Kerzen des Fensters neu; bei einer Formation mit vielen Suchen je Lauf (die Regel B ruft die Suche
 * zu früheren Schlüssen auf) kostet das ein Vielfaches des übrigen Laufs (Messung OBO, 1203-P1 Schritt 3).
 * Die Basen früherer Kerzen hängen nur von den Kerzen bis dahin ab, also gilt der Index für jede kürzere Kerzenliste desselben Kontexts.
 * Liefert die Basen, die in einer Kerze von `windowStart` bis vor die letzte Kerze galten und nicht zu `current` (Schlüssel der heutigen Basen) gehören.
 *
 * Abfrage (1204-A2.5): eine Spanne erreicht das Fenster `first … last − 1`, wenn `from ≤ last − 1` und `to > first`. Die Abfrage sieht nur diese Spannen an:
 * die mit `from ≤ last − 1` per Binärsuche, darunter geschlossene nur bis `from > first − maxLen` (ältere enden vor dem Fenster), offene getrennt.
 * Vorher ging sie bei jeder Abfrage alle je gesehenen Basen durch. Ergebnis und Reihenfolge sind gleich: jüngste zuerst, bei Gleichstand die zuerst gesehene.
 */
export function earlierIndexOf<B>(ctx: FormationContext, spec: EarlierSpec<B>): (o: { tf: ContextTimeframe; bars: Bars; windowStart: number; current: ReadonlySet<string> }) => B[] {
  return ({ tf, bars, windowStart, current }) => {
    const last = bars.length - 1;
    if (last < 1) return [];
    let byId = indexes.get(ctx);
    if (!byId) indexes.set(ctx, (byId = new Map()));
    const id = `${spec.form}|${tf}|${bars[0].time}`;
    let ix = byId.get(id) as BaseIndex<B> | undefined;
    if (!ix) byId.set(id, (ix = { start: 0, ...emptyIndex<B>() }) as BaseIndex<never>);
    ix = ix as BaseIndex<B>;
    const first = firstAtOrAfter(bars, windowStart);
    if (first < 0) return [];
    // ein früheres Fenster als der Index deckt: neu aufbauen, mit einer Fensterlänge Vorlauf (Suchen zu früheren Schlüssen reichen höchstens so weit zurück)
    if (ix.done >= 0 && first < ix.start) Object.assign(ix, emptyIndex<B>());
    if (ix.done < 0) ix.start = Math.max(0, first - 3 * Math.max(1, last - first));
    // neue Änderungskerzen bis vor die letzte Kerze, aufsteigend; reicht die Liste nicht über den Index hinaus, gibt es keine
    const ts = last - 1 > ix.done ? [...new Set(spec.changeTimes(bars))].filter((k) => k > ix.done && k >= ix.start && k < last).sort((a, b) => a - b) : [];
    for (const k of ts) {
      tradeSelectWork.basesAt++;
      const step = ++ix.steps;
      const now: Seen<B>[] = [];
      for (const b of spec.basesAt(bars, k)) {
        const key = spec.keyOf(b);
        let e = ix.seen.get(key);
        if (!e) ix.seen.set(key, (e = { base: b, key, spans: [], seq: ix.seen.size, query: -1, young: -1, step: -1, openBefore: false }));
        // erstes Auftreten in diesem Schritt: galt sie im Schritt davor? (dieselbe Basis zweimal in einem Schritt liest denselben Stand, wie vorher die Menge)
        if (e.step !== step) {
          e.openBefore = e.step === step - 1;
          e.step = step;
          now.push(e);
        }
        if (!e.openBefore) {
          const span: Span = { from: k, to: Infinity, owner: e };
          e.spans.push(span);
          ix.spans.push(span);
          ix.unclosed.add(span);
        }
      }
      for (const e of ix.open) {
        if (e.step === step) continue;
        const span = e.spans[e.spans.length - 1];
        span.to = k;
        ix.unclosed.delete(span);
        ix.maxLen = Math.max(ix.maxLen, k - span.from);
      }
      ix.open = now;
      ix.done = k;
    }
    // die erste Kerze im Fenster: eine Basis, die vor dem Fenster begann und in das Fenster reicht, gilt dort (Spannen mit `max(from, first)`)
    if (first > last - 1) return [];
    const stamp = ++ix.queries;
    const hits: Seen<B>[] = [];
    const take = (sp: Span) => {
      tradeSelectWork.indexed++;
      if (sp.from > last - 1 || sp.to <= first) return;
      const e = sp.owner as Seen<B>;
      const y = Math.min(sp.to - 1, last - 1);
      if (e.query !== stamp) {
        e.query = stamp;
        e.young = y;
        if (!current.has(e.key)) hits.push(e);
      } else if (y > e.young) e.young = y;
    };
    for (const sp of ix.unclosed) take(sp);
    for (let i = spansFromUpTo(ix.spans, last - 1) - 1; i >= 0; i--) {
      const sp = ix.spans[i];
      if (sp.from + ix.maxLen <= first) break;
      if (sp.to !== Infinity) take(sp);
    }
    tradeSelectWork.listed += hits.length;
    // jüngste zuerst (wie `earlierBases`), bei Gleichstand in der Reihenfolge, in der der Index die Basen zuerst sah
    return hits.sort((a, b) => b.young - a.young || a.seq - b.seq).map((e) => e.base);
  };
}
