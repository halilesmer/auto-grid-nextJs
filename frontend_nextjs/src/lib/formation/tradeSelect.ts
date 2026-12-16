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
 * - Beendete frühere Basen (1205-A2.5): eine frühere Basis, deren Handel vor der letzten Kerze endete, ist in jeder Messung bis über ihr Ende hinaus derselbe beendete Kandidat
 *   (das Gemerkte der Formation, `memo.done`). Er zählt nur für Hayalet und Handelsbuch, nie für den Vorrang. Die Messung liefert darum nur die Kandidaten, deren Handel
 *   laufen kann (`Measured.earlier`), und die volle Liste erst bei Bedarf (`Measured.all`); der Index merkt sich das Ende (`EarlierSpec.frozenEnd`).
 *
 * - Girişte donma (1210-A16.1 = A, Halil 2026-12-11; wie AB=CD 1130-A1.1 und die Harmoniken 1209-A36): mit Einstieg stehen `checks`, `verdict` und `invalidBy`
 *   (bei OBO und TDF auch `B`, `pointHeld`, `heldPoint`) wie zum Schluss der Einstiegskerze (`atEntry`: die damals gezeigte Basis, `pickedAt`, in der Umgebung dieser Kerze); Handel und
 *   Zeichnungen bleiben die heutigen. Die Wahl der Basis (`compare`, `misses`) liest den laufenden Kandidaten, „gültig geht vor“ das eingefrorene Urteil.
 *   Eigene Punkte (`check…Candidate`) frieren nicht ein.
 *
 * Der Einstieg einer früheren Basis friert die Formation selbst ein: ihr `measure` misst die Basis so, dass Einstieg und Punkte die zur Einstiegskerze bleiben
 * (wie `evaluateFrozenD` bei den Harmoniken). `earlierBases` liefert die Basen; die Formation wählt die Zeiten, zu denen sich ihre Basen ändern.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import type { FormationContext } from './context';
import { usedUpBefore } from './entryOpen';
import type { ContextTimeframe } from './params';
import { buildEnv, buildEnvWithoutZones, type Env } from './reasons';
import {
  deferMeasured,
  enteredTrade,
  entryInHistory,
  entryMemoOf,
  finishedBefore,
  frozenOf,
  hiddenOf,
  isolatedShown,
  pointsKey,
  blockedKey,
  recordShown,
  shownKeysOf,
  tradeAtOf,
  tradeLedgerOf,
  type DeferredNote,
  type Shown,
} from './shownTrade';
import type { Anchor, Candidate, FormationBar } from './types';

type Bars = readonly FormationBar[];

/**
 * Zähler der Suchlast für Tests (Arbeit statt Zeit): `searches` = Auswahlen, `tradeAt` = nachgerechnete frühere Schlüsse, `earlier` = frühere Kandidaten, die die Auswahl
 * bekommt (`Measured.earlier`), `indexed` = Einträge, die `earlierIndexOf` je Abfrage ansieht, `listed` = Basen im Fenster (1204-A2.5), `completed` = volle Listen früherer
 * Kandidaten, die eine Suche baute (`Measured.all`: Hayalet, Handelsbuch; 1205-A2.5)
 */
export const tradeSelectWork = { searches: 0, tradeAt: 0, earlier: 0, basesAt: 0, indexed: 0, listed: 0, completed: 0 };

/**
 * Schalter für Tests (1205-A2.5): `on = false` misst wie vorher jede frühere Basis in jeder Suche (volle Liste, kein gemerktes Ende, Handelsbuch sofort). Die
 * Gleichwertigkeitsprüfung (formation-earlier-lazy-lib.spec.ts) vergleicht beide Wege zu jedem Schluss.
 */
export const earlierLazy = { on: true };

/** Ergebnis der Messung einer Zeiteinheit zu einem Zeitpunkt */
export interface Measured {
  /** Kandidaten der heutigen Basen */
  recent: readonly Candidate[];
  /**
   * Kandidaten früherer Basen im Verlaufsfenster (eingefroren); sie zählen nur mit laufendem Handel (Vorrang). Mit `all` nur ein Teil: jeder Kandidat aus `all`, dessen
   * Handel zur letzten Kerze läuft, steht darin, in derselben Reihenfolge wie in `all`
   */
  earlier?: readonly Candidate[];
  /**
   * Alle Kandidaten früherer Basen, wie ohne Abkürzung gemessen (dieselben Kandidaten, dieselbe Reihenfolge); erst gebaut, wenn Hayalet oder Handelsbuch sie lesen, und
   * nur solange die Suche läuft (die Umgebung der Messung). Ohne Angabe ist `earlier` die volle Liste.
   */
  all?: () => readonly Candidate[];
  /**
   * Für Hayalet: mindestens die Kandidaten aus `all`, deren Handel in der Kerze `entryIdx` einging und vor der letzten Kerze endete (weitere darf es liefern, die Auswahl
   * filtert); ohne `all` vollständig zu bauen. Ohne Angabe liest Hayalet `all`.
   */
  ended?: (entryIdx: number) => readonly Candidate[];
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
  /**
   * 1210-A16.1: der volle Kandidat der Basis von `c` (so wie `measure` ihn lieferte), gemessen in `env` mit Kerzen bis zum Einstiegsschluss; `null`, wenn die Basis
   * dort nicht messbar ist. Ohne Zonen (`env.withZones` gesetzt) zählt nur das Urteil: Verstärkungen aus anderen Suchen dürfen dann fehlen.
   */
  atEntry?: (c: Candidate, env: Env) => Candidate | null;
  /** Unterscheidet Suchen derselben Formation, deren Ablesung am Einstieg andere Zeilen trägt (LIB ohne Cypher für CYP-10) */
  variant?: string;
}

/** Was am Einstieg friert: Prüfliste, Urteil, Gründe, der Zielpunkt `B` und der gehaltene Bruch */
type EntryReading = Pick<Candidate, 'checks' | 'verdict' | 'invalidBy' | 'pointHeld' | 'heldPoint'> & { B?: Anchor };
/** Gemerkte Ablesung: der Handel der Basis, die die Suche zu jenem Schluss wählte, und ihre Messung; `null` ohne messbare Basis */
type Remembered = { side: Candidate['side']; entry: number; reading: EntryReading } | null;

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

/** Prüfliste, Urteil und `invalidBy` (mit `B` und dem gehaltenen Bruch) aus der Messung am Einstieg; Handel, übrige Punkte und Zeichnungen bleiben die von `full` */
function withEntryReading(full: Candidate, entry: EntryReading): Candidate {
  const checks = entry.checks.map((k) => ({ ...k, drawings: [...new Set(full.drawings.filter((d) => d.rules.includes(k.id)).map((d) => d.id))] }));
  const rest = { ...full };
  delete rest.pointHeld;
  delete rest.heldPoint;
  const points = { ...full.points };
  delete points.B;
  if (entry.B) points.B = entry.B;
  return { ...rest, points, checks, verdict: entry.verdict, invalidBy: entry.invalidBy, ...(entry.pointHeld ? { pointHeld: true, heldPoint: entry.heldPoint } : {}) };
}

/**
 * Je Kontext: Formation, Zeiteinheit und Schluss → der Kandidat, den die Suche dort wählte (vor `finalize`). Für die Girişte-Donma: die Basis, die zum
 * Einstiegsschluss gezeigt war, nicht die heutige (derselbe Handel kann auf eine Basis wandern, die erst später entsteht, z. B. mit dem zweiten Tief der Flagge).
 */
const pickedStore = new WeakMap<FormationContext, Map<string, Candidate | null>>();

/** Suche einer Formation in einem Kontext mit der gemeinsamen Auswahl */
export function tradeSearchOf(ctx: FormationContext, s: TradeSearch): TradeSearchRun {
  const keys = shownKeysOf(ctx, scopeOf(s.form));
  const ledger = tradeLedgerOf(ctx, s.form);
  let picks = pickedStore.get(ctx);
  if (!picks) pickedStore.set(ctx, (picks = new Map()));
  const pickId = (tf: ContextTimeframe, at: number) => `${s.form}|${tf}|${at}`;
  /** Die Wahl der Suche zum Schluss `at`; ohne gemerkte (Schlüssel aus dem Merkzettel der Reihe) wird sie einmal nachgerechnet */
  const pickedAt = (tf: ContextTimeframe, at: number): Candidate | null => {
    const id = pickId(tf, at);
    if (!picks.has(id)) {
      const e = buildEnvWithoutZones(ctx, at, tf);
      if (e) search(e, tf, at, true);
      if (!picks.has(id)) picks.set(id, null);
    }
    return picks.get(id)!;
  };
  const memo = entryMemoOf(ctx);
  /** Die Ablesung der Basis, die die Suche zum Schluss `at` wählte; einmal je Reihe und Schluss gerechnet (E: sonst suchte jede neue Kerze LIB-09 und LIB-10 neu) */
  const readingAt = (raw: Candidate, entryIdx: number, tf: ContextTimeframe, at: number, zones: boolean): Remembered => {
    const id = `${s.form}|${s.variant ?? ''}|${tf}|${zones ? 'z' : ''}|${at}`;
    if (memo.has(id)) return memo.get(id) as Remembered;
    const base = pickedAt(tf, at) ?? raw;
    const entryEnv = zones ? buildEnv(ctx, at, tf) : buildEnvWithoutZones(ctx, at, tf);
    let out: Remembered = null;
    if (base.trade?.entryIdx === entryIdx && base.trade.entry != null && entryEnv && entryEnv.views.get(tf)?.bars.length === entryIdx + 1) {
      const e = s.atEntry!(base, entryEnv);
      if (e) {
        const reading: EntryReading = { checks: e.checks, verdict: e.verdict, invalidBy: e.invalidBy, pointHeld: e.pointHeld, heldPoint: e.heldPoint, B: e.points.B };
        out = { side: base.side, entry: base.trade.entry, reading };
      }
    }
    memo.set(id, out);
    return out;
  };
  /** `zones` falsch: nur für das Urteil (liest in OBO, LIB, CDT, 2618 und TDF keine Zone), ohne die Zonen der Einstiegskerze */
  const frozenAtEntry = (raw: Candidate, full: Candidate, env: Env, tf: ContextTimeframe, zones = true): Candidate => {
    const bars = env.views.get(tf)?.bars ?? [];
    const last = bars.length - 1;
    const entryIdx = full.trade?.entryIdx;
    // vor der letzten Kerze beendete Handel scheiden aus der Suche aus (1202-A3.1): nicht noch einmal messen
    if (!s.atEntry || entryIdx === undefined || entryIdx >= last || finishedBefore(full, last)) return full;
    const at = bars[entryIdx].time + TIMEFRAME_SEC[tf];
    const found = readingAt(raw, entryIdx, tf, at, zones);
    // nur derselbe Handel (die Suche zeigt keinen eingegangenen Handel, den sie zum Einstiegsschluss nicht zeigte, Regel B)
    return found && found.side === full.side && found.entry === full.trade!.entry ? withEntryReading(full, found.reading) : full;
  };
  /** `early`: Suche eines früheren Schlusses (`tradeAt`, Umgebung ohne Zonen aus `buildEnvWithoutZones`), sonst die Suche selbst */
  const search = (env: Env, tf: ContextTimeframe, at: number, early: boolean): Candidate | null => {
    tradeSelectWork.searches++;
    const bars = env.views.get(tf)?.bars ?? [];
    const measured = record(() => s.measure(env, tf, at));
    const earlier = measured.earlier ?? [];
    tradeSelectWork.earlier += earlier.length;
    // volle Liste der früheren Kandidaten (Hayalet, Handelsbuch): einmal je Suche und erst bei Bedarf (1205-A2.5)
    let full: readonly Candidate[] | null = measured.all ? null : earlier;
    const allEarlier = (): readonly Candidate[] => {
      if (full === null) {
        tradeSelectWork.completed++;
        full = measured.all!();
      }
      return full;
    };
    // Handelsbuch: erst beim Lesen notiert, in derselben Reihenfolge (`deferMeasured`); die Suche liest es nicht (1204-A2.5). Eine frühere Suche eines Kontexts, den
    // niemand abschirmt (die Seite: ihr Handelsbuch liest niemand), merkt sich statt der Listen ihre Abfragen des Index und misst beim Lesen nach (`rerunOf`)
    const rerun = early && measured.all && !isolatedShown(ctx) ? rerunOf(measured.recorded, tf, at) : null;
    deferMeasured(ledger, tf, bars, measured.recent, allEarlier, rerun, s.points);
    const last = bars.length - 1;
    const ordered = [...measured.recent].sort(s.compare);
    if (last < 0) return ordered[0] ?? null;
    // 1214-A2.2: eine Basis ohne Handel (Tor, Fenster der Umkehrkerze geschlossen) ist wie ein beendeter Handel mit ihrer Kerze verbraucht (`usedUpBefore`)
    const gone = (c: Candidate) => finishedBefore(c, last) || usedUpBefore(c, last);
    const hiddenRaw = hiddenOf(tf, bars, tradeAt);
    // Regel B träge: nur eingegangene Handel vor der letzten Kerze rechnen den früheren Schluss nach (sonst ist `hiddenOf` ohnehin false). Ebenso eine Basis ohne Handel mit
    // direktem Einstieg (1214-A2.2: CRV unter 1, wartet auf die Umkehrkerze): war sie zum Schluss der Kerze des direkten Einstiegs nicht die gezeigte, wird sie nie gezeigt
    const blockedHidden = (c: Candidate) => {
      const key = blockedKey(c, bars);
      return key !== null && c.trade!.blocked!.idx! < last && (tradeAt(tf, bars[c.trade!.blocked!.idx!].time + TIMEFRAME_SEC[tf]).blocked ?? null) !== key;
    };
    const hidden = (c: Candidate) => (enteredTrade(c) && c.trade!.entryIdx! < last && hiddenRaw(c)) || blockedHidden(c);
    const frozen = frozenOf(tf, bars, tradeAt, s.points);
    // vor der letzten Kerze beendete Handel je Einstiegskerze (Hayalet), erst gebaut, wenn die Regel gefragt wird (1204-A2.5): derselbe Schlüssel heißt dieselbe
    // Seite, dieselbe Einstiegskerze und derselbe Einstieg (`tradeKey`); die Einstiegskerze trennt vorab ohne Zeichenkette. Die früheren Kandidaten nur dieser
    // Einstiegskerze (`Measured.ended`), sonst die volle Liste (1205-A2.5)
    const endedByEntry = new Map<number, Candidate[]>();
    const endedAt = (entryIdx: number): Candidate[] | undefined => {
      let group = endedByEntry.get(entryIdx);
      if (group === undefined) {
        group = [];
        for (const list of [measured.recent, measured.ended ? measured.ended(entryIdx) : allEarlier()]) {
          for (const c of list) {
            const endIdx = c.trade?.status?.endIdx;
            if (enteredTrade(c) && endIdx !== undefined && endIdx < last && c.trade!.entryIdx === entryIdx) group.push(c);
          }
        }
        endedByEntry.set(entryIdx, group);
      }
      return group.length > 0 ? group : undefined;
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
    let best = ordered.find((c) => !skip(c)) ?? null;
    // 1214-A2.2: eine wartende Basis in der Kerze ihres direkten Einstiegs (`TradeBlock.now`) weicht einem Handel, der in derselben Kerze eingeht, bei gleicher Zahl verletzter
    // Bedingungen; sonst verbärge Regel B diesen Handel für immer (wie `noTradeOf` der Formationen für Basen ohne Aussicht auf einen Handel)
    if (best?.trade?.blocked?.now) {
      const unmet = s.misses(best);
      const entering = ordered.find((c) => !skip(c) && enteredTrade(c) && c.trade!.entryIdx === last && s.misses(c) === unmet);
      if (entering) best = entering;
    }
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
    const verdictOf = (c: Candidate) => frozenAtEntry(c, s.finalize ? s.finalize(c) : c, env, tf, false).verdict;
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
    picks.set(pickId(tf, bars[last].time + dur), picked);
    const chosen = picked && s.finalize ? s.finalize(picked) : picked;
    recordShown(keys, tf, bars, chosen, undefined, s.points);
    // frühere Schlüsse (`early`) brauchen nur Handel und Punkte; ihr Urteil zählt zum Einstiegsschluss selbst (dort friert nichts ein)
    return picked && chosen && !early ? frozenAtEntry(picked, chosen, env, tf) : chosen;
  };
  const shownAt = (env: Env, tf: ContextTimeframe, at: number): Candidate | null => search(env, tf, at, false);
  /**
   * Nachmessung einer früheren Suche beim Lesen des Handelsbuchs: dieselbe Umgebung (ohne Zonen, wie `tradeAtOf`), dieselbe Messung; die Abfragen des Index kommen aus der
   * Aufzeichnung der Suche (`replay`), also dieselben Basen in derselben Reihenfolge, auch wenn der Index inzwischen neu gebaut wurde
   */
  const rerunOf =
    (recorded: Recording, tf: ContextTimeframe, at: number) =>
    (): DeferredNote[] => {
      const env = buildEnvWithoutZones(ctx, at, tf);
      if (!env) return [];
      const bars = env.views.get(tf)?.bars ?? [];
      const m = replay(recorded, () => s.measure(env, tf, at));
      return [
        { tf, bars, list: m.recent, names: s.points },
        { tf, bars, list: m.all ? m.all() : (m.earlier ?? []), names: s.points },
      ];
    };
  // früherer Schluss: ohne Zonen, einmal je Kontext (`tradeAtOf`); `search` ruft es erst nach dieser Zeile
  const tradeAt = tradeAtOf(ctx, keys, (e, tf, at) => {
    tradeSelectWork.tradeAt++;
    return search(e, tf, at, true);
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
  /**
   * Beendeter Handel bleibt beendet (1205-A2.5): misst `light` (in `measure`) eine Basis mit einem Handel, der vor der letzten Kerze endete, liefert sie in jeder Messung
   * mit einer Kerzenliste über dieses Ende hinaus einen Kandidaten mit demselben beendeten Handel oder keinen (das Gemerkte der Formation, `memo.done`). Dann merkt sich der
   * Index das Ende und gibt die Basis solchen Messungen nur in der vollen Liste (`EarlierLight.all`).
   */
  frozenEnd?: boolean;
}

/** Abfrage der früheren Basen: Zeiteinheit, Kerzen bis zur letzten, Beginn des Verlaufsfensters, Schlüssel der heutigen Basen */
export interface EarlierQuery {
  tf: ContextTimeframe;
  bars: Bars;
  windowStart: number;
  current: ReadonlySet<string>;
}

/** Gemessene frühere Basen (`EarlierIndex.measure`): die Kandidaten, deren Handel laufen kann, und die volle Liste (Reihenfolge des Index) erst bei Bedarf */
export interface EarlierLight {
  active: Candidate[];
  /** fehlt, wenn `active` schon die volle Liste ist (`earlierLazy.on = false`, ohne `frozenEnd` oder beim Abspielen) */
  all?: () => Candidate[];
  /** die Kandidaten aus `all`, deren Handel in der Kerze `entryIdx` einging und vor der letzten Kerze endete, und weitere (`Measured.ended`) */
  ended?: (entryIdx: number) => Candidate[];
}

/** Index der früheren Basen: die Abfrage (Basen, jüngste zuerst) und die Messung mit dem leichten Kandidaten der Formation (`light`, `null` = kein Kandidat) */
export interface EarlierIndex<B> {
  (o: EarlierQuery): B[];
  measure: (o: EarlierQuery, light: (b: B) => Candidate | null) => EarlierLight;
  /** nimmt eine Basis heraus, die in keiner Abfrage mehr zählt (TDF, 1205-A2; siehe `earlierIndexOf`) */
  retire: (o: { tf: ContextTimeframe; bars: Bars; key: string }) => void;
}

/**
 * Aufzeichnung der Index-Abfragen einer Messung (1205-A2.5): je Index die Ergebnisse in der Reihenfolge der Abfragen. Die Nachmessung beim Lesen des Handelsbuchs (`rerunOf`)
 * spielt sie ab: dieselben Basen in derselben Reihenfolge wie in der Suche, auch wenn der Index inzwischen neu gebaut wurde (ein früheres Fenster setzt ihn zurück, die
 * Reihenfolge bei gleichem `young` folgt dann dem neuen Aufbau).
 */
type Recording = Map<object, unknown[]>;
let recorder: Recording | null = null;
let player: Recording | null = null;

/** Misst mit Aufzeichnung der Index-Abfragen */
function record(fn: () => Measured): Measured & { recorded: Recording } {
  const outer = recorder;
  const recorded: Recording = new Map();
  recorder = recorded;
  try {
    return { ...fn(), recorded };
  } finally {
    recorder = outer;
  }
}

/** Misst mit den aufgezeichneten Index-Abfragen */
function replay(recorded: Recording, fn: () => Measured): Measured {
  const outer = [recorder, player] as const;
  recorder = null;
  player = new Map([...recorded].map(([k, v]) => [k, [...v]]));
  try {
    return fn();
  } finally {
    [recorder, player] = outer;
  }
}

/** Ergebnis einer Abfrage: aus der Aufzeichnung (beim Abspielen) oder gerechnet (und aufgezeichnet) */
function recorded<T>(self: object, compute: () => T): T {
  const played = player?.get(self);
  if (played && played.length > 0) return played.shift() as T;
  const out = compute();
  if (recorder) {
    const list = recorder.get(self);
    if (list) list.push(out);
    else recorder.set(self, [out]);
  }
  return out;
}

/** Auftreten einer Basis: sie galt von Kerze `from` bis vor Kerze `to` (`Infinity`: bis zur jüngsten gerechneten Kerze) */
interface Span {
  from: number;
  to: number;
  /** die Basis der Spanne (dasselbe Objekt wie in `seen`) */
  owner: Seen<unknown>;
  /** die Basis ist ausgeschieden (`retire`): die Spanne zählt nicht mehr und fällt beim nächsten Verdichten aus `spans` */
  dead?: true;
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
  /** Endkerze des beendeten Handels (`EarlierSpec.frozenEnd`); `Infinity`, solange keiner gemessen ist */
  ended: number;
  /** Einstiegskerze dieses Handels (mit `ended` gesetzt) */
  entry: number;
  /** ausgeschieden (`retire`): kommt in keiner Abfrage und keinem weiteren Schritt mehr vor */
  retired?: true;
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
  /** tote Spannen in `spans` (verdichtet, sobald es ein Viertel ist) */
  dead: number;
}

const emptyIndex = <B>(): Omit<BaseIndex<B>, 'start'> => ({ done: -1, seen: new Map(), open: [], steps: 0, spans: [], unclosed: new Set(), maxLen: 0, queries: 0, dead: 0 });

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
 *
 * Messung (`measure`, 1205-A2.5): misst die Basen mit `light` der Formation. Mit `frozenEnd` merkt sich der Index das Ende eines beendeten Handels; eine Messung, deren letzte
 * Kerze nach diesem Ende liegt, misst die Basis nicht (`active` ohne sie) und hält nur ihren Platz im Fenster fest (`young` und `seq`, ohne Sortierung). Die volle Liste
 * (`all`) sortiert diese Plätze wie die Abfrage und misst die übrigen Basen mit demselben `light` nach: dieselben Kandidaten in derselben Reihenfolge wie ohne Abkürzung.
 *
 * `retire` (TDF, 1205-A2): die Formation nimmt eine Basis heraus, die in keiner Abfrage mehr zählt, gleich zu welchem Schluss (z. B. zum Schluss ihrer Einstiegskerze nicht unter den Basen).
 * Sie kommt danach in keiner Abfrage und keinem Schritt mehr vor; Spannen, Reihenfolge (`seq`) und Ergebnis der übrigen Basen bleiben, wie sie sind (`maxLen` bleibt eine obere
 * Grenze der übrigen geschlossenen Spannen). Ein Neuaufbau (früheres Fenster) vergisst es; die Formation muss die Basis dann selbst überspringen.
 */
export function earlierIndexOf<B>(ctx: FormationContext, spec: EarlierSpec<B>): EarlierIndex<B> {
  /** Kennung dieses Index in der Aufzeichnung der Abfragen (`recorded`) */
  const self = {};
  const retire = ({ tf, bars, key }: { tf: ContextTimeframe; bars: Bars; key: string }) => {
    if (bars.length === 0) return;
    const ix = indexes.get(ctx)?.get(`${spec.form}|${tf}|${bars[0].time}`) as BaseIndex<B> | undefined;
    const e = ix?.seen.get(key);
    if (!ix || !e || e.retired) return;
    e.retired = true;
    for (const sp of e.spans) {
      ix.unclosed.delete(sp);
      sp.dead = true;
      ix.dead++;
    }
    if (ix.dead * 4 > ix.spans.length) {
      ix.spans = ix.spans.filter((sp) => !sp.dead);
      ix.dead = 0;
    }
  };
  /** Index der Reihe, gerechnet bis vor die letzte Kerze; `null` ohne Fenster */
  const prepare = ({ tf, bars, windowStart }: EarlierQuery): { ix: BaseIndex<B>; first: number; last: number } | null => {
    const last = bars.length - 1;
    if (last < 1) return null;
    let byId = indexes.get(ctx);
    if (!byId) indexes.set(ctx, (byId = new Map()));
    const id = `${spec.form}|${tf}|${bars[0].time}`;
    let ix = byId.get(id) as BaseIndex<B> | undefined;
    if (!ix) byId.set(id, (ix = { start: 0, ...emptyIndex<B>() }) as BaseIndex<never>);
    const index = ix as BaseIndex<B>;
    const first = firstAtOrAfter(bars, windowStart);
    if (first < 0) return null;
    // ein früheres Fenster als der Index deckt: neu aufbauen, mit einer Fensterlänge Vorlauf (Suchen zu früheren Schlüssen reichen höchstens so weit zurück)
    if (index.done >= 0 && first < index.start) Object.assign(index, emptyIndex<B>());
    if (index.done < 0) index.start = Math.max(0, first - 3 * Math.max(1, last - first));
    // neue Änderungskerzen bis vor die letzte Kerze, aufsteigend; reicht die Liste nicht über den Index hinaus, gibt es keine
    const ts = last - 1 > index.done ? [...new Set(spec.changeTimes(bars))].filter((k) => k > index.done && k >= index.start && k < last).sort((a, b) => a - b) : [];
    for (const k of ts) {
      tradeSelectWork.basesAt++;
      const step = ++index.steps;
      const now: Seen<B>[] = [];
      for (const b of spec.basesAt(bars, k)) {
        const key = spec.keyOf(b);
        let e = index.seen.get(key);
        if (e?.retired) continue;
        if (!e) index.seen.set(key, (e = { base: b, key, spans: [], seq: index.seen.size, query: -1, young: -1, step: -1, openBefore: false, ended: Infinity, entry: -1 }));
        // erstes Auftreten in diesem Schritt: galt sie im Schritt davor? (dieselbe Basis zweimal in einem Schritt liest denselben Stand, wie vorher die Menge)
        if (e.step !== step) {
          e.openBefore = e.step === step - 1;
          e.step = step;
          now.push(e);
        }
        if (!e.openBefore) {
          const span: Span = { from: k, to: Infinity, owner: e };
          e.spans.push(span);
          index.spans.push(span);
          index.unclosed.add(span);
        }
      }
      for (const e of index.open) {
        if (e.step === step || e.retired) continue;
        const span = e.spans[e.spans.length - 1];
        span.to = k;
        index.unclosed.delete(span);
        index.maxLen = Math.max(index.maxLen, k - span.from);
      }
      index.open = now;
      index.done = k;
    }
    // die erste Kerze im Fenster: eine Basis, die vor dem Fenster begann und in das Fenster reicht, gilt dort (Spannen mit `max(from, first)`)
    return first > last - 1 ? null : { ix: index, first, last };
  };
  /** Basen im Fenster `first … last − 1` ohne die heutigen, jede einmal, mit ihrer jüngsten Kerze darin (`young`), unsortiert */
  const scan = (ix: BaseIndex<B>, first: number, last: number, current: ReadonlySet<string>): Seen<B>[] => {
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
      if (sp.to !== Infinity && !sp.dead) take(sp);
    }
    tradeSelectWork.listed += hits.length;
    return hits;
  };
  // jüngste zuerst (wie `earlierBases`), bei Gleichstand in der Reihenfolge, in der der Index die Basen zuerst sah
  const byYoung = (a: { young: number; seq: number }, b: { young: number; seq: number }) => b.young - a.young || a.seq - b.seq;
  const query = (o: EarlierQuery): B[] =>
    recorded(self, () => {
      const r = prepare(o);
      // die Basen (nicht die Arbeitsfelder) kommen in die Aufzeichnung: eine spätere Abfrage überschreibt `young`
      return r ? scan(r.ix, r.first, r.last, o.current).sort(byYoung).map((e) => e.base) : [];
    });
  /**
   * Plätze der Basen im Fenster einer Messung (parallele Listen, ohne ein Objekt je Basis): die Basis, ihre jüngste Kerze im Fenster (festgehalten, weil eine spätere Abfrage
   * das Arbeitsfeld `young` überschreibt; `seq` ändert sich nie) und die Stellen der Basen ohne gemerktes Ende vor der letzten Kerze (`active`)
   */
  interface Places {
    es: Seen<B>[];
    youngs: number[];
    active: number[];
  }
  const measure = (o: EarlierQuery, light: (b: B) => Candidate | null): EarlierLight => {
    const lazy = earlierLazy.on && spec.frozenEnd === true;
    const last = o.bars.length - 1;
    const places = recorded(self, (): Places => {
      const r = prepare(o);
      const es = r ? scan(r.ix, r.first, r.last, o.current) : [];
      const youngs = new Array<number>(es.length);
      const active: number[] = [];
      for (let k = 0; k < es.length; k++) {
        youngs[k] = es[k].young;
        if (!lazy || es[k].ended >= last) active.push(k);
      }
      return { es, youngs, active };
    });
    const { es, youngs } = places;
    const got = new Map<Seen<B>, Candidate | null>();
    const lightOf = (e: Seen<B>): Candidate | null => {
      if (got.has(e)) return got.get(e)!;
      const c = light(e.base);
      got.set(e, c);
      // beendet vor der letzten Kerze: in jeder Messung über das Ende hinaus derselbe beendete Handel oder kein Kandidat (`frozenEnd`)
      const endIdx = c && enteredTrade(c) ? c.trade!.status!.endIdx : undefined;
      if (lazy && endIdx !== undefined && endIdx < last && endIdx < e.ended) {
        e.ended = endIdx;
        e.entry = c!.trade!.entryIdx!;
      }
      return c;
    };
    // jüngste zuerst, bei Gleichstand die zuerst gesehene Basis (wie die Abfrage)
    const measured = (at: number[]): Candidate[] => {
      at.sort((x, y) => youngs[y] - youngs[x] || es[x].seq - es[y].seq);
      const out: Candidate[] = [];
      for (const k of at) {
        const c = lightOf(es[k]);
        if (c) out.push(c);
      }
      return out;
    };
    const every = () => Array.from(es.keys());
    // ohne Abkürzung oder abgespielt (Nachmessung für den Handelsbuch): die volle Liste
    if (!lazy || player !== null) return { active: measured(every()) };
    const active = measured([...places.active]);
    let full: Candidate[] | null = null;
    // nicht gemessene Plätze je Einstiegskerze ihres beendeten Handels (Hayalet): nur diese misst `ended` nach
    let byEntry: Map<number, Seen<B>[]> | null = null;
    const ended = (entryIdx: number): Candidate[] => {
      if (byEntry === null) {
        byEntry = new Map();
        const on = new Set(places.active);
        for (let k = 0; k < es.length; k++) {
          if (on.has(k)) continue;
          const list = byEntry.get(es[k].entry);
          if (list) list.push(es[k]);
          else byEntry.set(es[k].entry, [es[k]]);
        }
      }
      const out = [...active];
      for (const e of byEntry.get(entryIdx) ?? []) {
        const c = lightOf(e);
        if (c) out.push(c);
      }
      return out;
    };
    return { active, all: () => (full ??= measured(every())), ended };
  };
  return Object.assign(query, { measure, retire });
}
