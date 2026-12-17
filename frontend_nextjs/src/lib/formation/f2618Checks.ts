/**
 * 2618: Prüfung je Bedingungs-ID und Zeichnungen Z-2618-01 bis Z-2618-05.
 * `analyze2618` sucht je geladener Zeiteinheit das Doppeltop-Paar (H1, N), das Impulsende I und den Beginn des Impulses und misst die
 * Berührung von 0.618; `check2618Candidate` prüft eigene Punkte.
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (2618-02, 2618-03, 2618-05, 2618-09, 2618-10) heißt ☑ „liegt vor“, bei den
 * Ausschlüssen 2618-09 und 2618-10 also „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“.
 * Das Signal am Einstieg hat keine Zeile: ohne RSI, Wave und Umkehrkerze (E-2). Die Formation ist ein Verkauf nach einem Doppeltop,
 * ein Kauf nach einem Doppelboden.
 */
import { correctionLow, nearEdge, shapeOn, type CdtBase, type CdtPoint, type CdtShape } from './cdt';
import { cdtFormStates, pairsSweep, pivotPairs, type CdtPair } from './cdtBase';
import type { FormationContext } from './context';
import { closedBeyondStop, impulseEnds, secondTop, shapeOf2618, stopEdge, wideAgainst, type F2618Shape } from './f2618';
import { farthestFrom, frozenShape, shapeWithStart } from './f2618Base';
import { legLength, levelPrice, type FibLeg } from './fib';
import { otherSide, outward, wickEnd, zoneGeometry, type ZoneSide } from './frz';
import { CONTEXT_TIMEFRAMES, F2618_PARAMS, FRZ_PARAMS, type ContextTimeframe } from './params';
import { historyStart } from './shownTrade';
import { emergencyStopOf } from './trade';
import { openEntry } from './entryOpen';
import { withTrade, type TradeInput } from './tradeApply';
import { tradeStatusOf } from './tradeStatus';
import type { TrendModel } from './trd';
import { earlierIndexOf, earlierLazy, tradeSearchOf, type Measured } from './tradeSelect';
import { tradeSideOf } from './sig';
import { formationTrendDir } from './trdFormation';
import { buildEnv, envFor, type Env } from './reasons';
import { exemptFor, settle } from './settle';
import { anchorAt, fractalDone, ids, unmeasurable } from './xabcd';
import { TRADE_RULES, type Anchor, type Candidate, type FormationBar, type Check, type CheckState, type Drawing, type RuleKind, type RuleStatus, type Verdict } from './types';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  '2618-01': ['required', 'confirmed'],
  '2618-02': ['required', 'confirmed'],
  '2618-03': ['required', 'confirmed'],
  '2618-04': ['required', 'confirmed'],
  '2618-05': ['required', 'confirmed'],
  '2618-06': ['required', 'confirmed'],
  '2618-07': ['bonus', 'confirmed'],
  '2618-08': ['bonus', 'confirmed'],
  '2618-09': ['exclusion', 'confirmed'],
  '2618-10': ['exclusion', 'confirmed'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const F2618_CHECK_IDS: readonly string[] = Object.keys(RULES);

/** Bedingungen, an denen die Auswahl der Punkte misst: Form, Berührung, Trend und die Ausschlüsse */
const FORM_IDS = ['2618-01', '2618-02', '2618-03', '2618-04', '2618-05', '2618-06'];
const EXCLUSION_IDS = ['2618-09', '2618-10'];
/** Ausschluss, der nur den Einstieg sperrt (1216-A14.1.2): wartet auf die Umkehrkerze, macht die Formation nicht ungültig */
const VETO_ID = '2618-10';

export interface F2618PointsInput {
  tf: ContextTimeframe;
  /** Dochtspitzen: Öffnungszeit der Kerze und Preis */
  h1: Anchor;
  n: Anchor;
  /** Ohne Angabe: der äußerste Docht seit N */
  h2?: Anchor;
  /** Ohne Angabe: das jüngste Impulsende seit H2 */
  i?: Anchor;
}

export interface F2618Analysis {
  tf: ContextTimeframe;
  candidate: Candidate;
}

const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

const mk = (id: string, state: CheckState, value?: number): Check => {
  const [kind, status] = RULES[id];
  return { id, kind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

/** 2618-07: der Einstiegspunkt liegt nahe einem Level 0.382/0.5/0.618 einer größeren Fib-Bewegung dieser oder einer höheren Zeiteinheit */
function atLargerLevel(env: Env, tf: ContextTimeframe, s: F2618Shape, atr: number | null): boolean | null {
  if (atr === null) return null;
  const entry = levelPrice(s.leg, F2618_PARAMS.entryLevel);
  const near = F2618_PARAMS.nearAtr * atr;
  const legs = legsUpTo(env, tf).filter((leg) => legLength(leg) > legLength(s.leg));
  return legs.some((leg) => F2618_PARAMS.confluenceLevels.some((level) => Math.abs(levelPrice(leg, level) - entry) <= near));
}

/** Fib-Bewegungen dieser und der höheren Zeiteinheiten (2618-07), einmal je Umgebung */
const legsMemo = new WeakMap<Env, Map<ContextTimeframe, FibLeg[]>>();
function legsUpTo(env: Env, tf: ContextTimeframe): FibLeg[] {
  let byTf = legsMemo.get(env);
  if (!byTf) legsMemo.set(env, (byTf = new Map()));
  let legs = byTf.get(tf);
  if (!legs) byTf.set(tf, (legs = CONTEXT_TIMEFRAMES.slice(0, CONTEXT_TIMEFRAMES.indexOf(tf) + 1).flatMap((x) => env.fibs.get(x)?.legs ?? [])));
  return legs;
}

const nearTarget = (top: boolean, zone: { top: number; bottom: number }): number => (top ? zone.top : zone.bottom);

/**
 * Einstieg (0.618 der Fib Beginn → I) und das eine Ziel (nahe Kante der Fraktalzone von I, Z-2618-04) eines Handels (1214-A2.3.2); `evaluate` (gezeigter Kandidat) und
 * `lightOf` (Auswahl) lesen beide diese Werte. Reicht die Zone von I weiter als bis 0.618 zurück (meist durch die Manipulationsregel: die Zone reicht bis zu den
 * Körperkanten der Nachbarkerzen), liegt das Ziel hinter dem Einstieg: `behind`, kein Handel. Regelbuch: TP1 = Fraktalzone unter dem Einstieg; −0.272 nicht als Ersatz.
 */
function tradeLevelsOf(bars: readonly FormationBar[], shape: Pick<CdtShape, 'es' | 'cs'>, s: Pick<F2618Shape, 'leg' | 'i'>): { entry: number; tp1: number; behind: boolean } {
  const entry = levelPrice(s.leg, F2618_PARAMS.entryLevel);
  const tp1 = nearTarget(shape.es === 'resistance', zoneGeometry(bars, s.i.idx, shape.cs));
  return { entry, tp1, behind: !(outward(shape.cs, tp1) > outward(shape.cs, entry)) };
}

/** `start`: der Beginn des Impulses, den die Suche zum Schluss der Berührung hatte (frühere Basis); ohne Angabe der Beginn aus den Pivots der Umgebung */
function evaluate(env: Env, tf: ContextTimeframe, c: CdtShape, cdtStates: CheckState[], i: CdtPoint | null, start?: CdtPoint): Candidate {
  const view = env.views.get(tf)!;
  const { bars } = view;
  let s: F2618Shape | null = null;
  if (c.h2 && i) s = start ? shapeWithStart(bars, c, i, start) : shapeOf2618(env, tf, c, i);
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number) => checks.push(mk(id, state, value));

  const form = cdtStates.includes(U) ? U : 'met';
  add('2618-01', cdtStates.includes('unmet') ? 'unmet' : form);

  add('2618-02', s ? flag(s.breakIdx !== null) : U);
  add('2618-03', s ? flag(fractalDone(bars, s.i, c.cs)) : U);
  add('2618-04', s ? flag(fractalDone(bars, s.start, c.es) && outward(c.cs, s.i.price) > outward(c.cs, c.n.price)) : U);
  add('2618-05', s ? flag(s.touch !== null) : U, s?.depth);

  const upTo = s ? (s.touch?.idx ?? s.windowEnd) : null;
  const dir = upTo === null ? null : formationTrendDir(view, upTo);
  const wanted = c.es === 'resistance' ? 'down' : 'up';
  add('2618-06', dir === null ? U : flag(dir === wanted));

  const atr = upTo === null ? null : (view.atr[upTo] ?? null);
  add('2618-07', s ? tri(atLargerLevel(env, tf, s, atr)) : U);
  add('2618-08', flag(F2618_PARAMS.timeframes.includes(tf)));

  const edge = c.h2 ? stopEdge(c, zoneGeometry(bars, c.h2.idx, c.es)) : null;
  add('2618-09', s && edge !== null ? flag(closedBeyondStop(bars, s, edge)) : U);
  add('2618-10', s && s.touch ? tri(wideAgainst(env, tf, c, s.touch.idx)) : U);

  const levels = s ? tradeLevelsOf(bars, c, s) : null;
  const drawings = s && edge !== null ? drawingsOf(env, tf, s, edge, levels!.behind) : [];
  const withDrawings = checks.map((k) => ({
    ...k,
    drawings: [...new Set(drawings.filter((z) => z.rules.includes(k.id)).map((z) => z.id))],
  }));

  const stateOf = (id: string) => checks.find((k) => k.id === id)!.state;
  // Ohne Impulsende (H2 ist die letzte Kerze) fehlt noch alles nach H2: die Formation ist im Aufbau
  const formMissing = s === null || ['2618-02', '2618-03', '2618-04', '2618-05'].some((id) => stateOf(id) === 'unmet');
  // Ohne Berührung kann sich der Trend noch wenden; mit Berührung gilt der Trend dieser Kerze
  const trendMissing = stateOf('2618-06') === 'unmet';
  // Auslöser von „ungültig“: verletzte Form (Doppeltop), Ausschluss, Gegentrend an der Berührung
  const invalidBy = [
    ...(stateOf('2618-01') === 'unmet' ? ['2618-01'] : []),
    ...(trendMissing && s?.touch ? ['2618-06'] : []),
    ...EXCLUSION_IDS.filter((id) => id !== VETO_ID && stateOf(id) === 'met'),
  ];
  // 2618-10 sperrt nur den Einstieg an der Berührung (1216-A14.1.2): die Formation bleibt im Aufbau und wartet auf die Umkehrkerze
  const vetoed = stateOf(VETO_ID) === 'met';
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (formMissing || trendMissing) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('2618', withDrawings));

  const points: Candidate['points'] = {
    H1: anchorAt(bars, c.h1.idx, c.h1.price),
    N: anchorAt(bars, c.n.idx, c.n.price),
  };
  if (c.h2) points.H2 = anchorAt(bars, c.h2.idx, c.h2.price);
  if (s) {
    points.I = anchorAt(bars, s.i.idx, s.i.price);
    if (s.start.idx !== c.h2!.idx) points.S = anchorAt(bars, s.start.idx, s.start.price);
    if (s.touch) points.K = anchorAt(bars, s.touch.idx, s.touch.level);
  }
  const candidate: Candidate = { code: '2618', side: c.side, tf, points, checks: withDrawings, drawings, verdict, invalidBy };
  // Einstieg am Level 0.618 der Fib, Stop an der Kante (2618-09), das eine Ziel an der nahen Kante der Zone von I (Z-2618-04); TP2 (−0.272) bleibt eine Zeichnung (1203-P1.9 a).
  // 1214-A2.3.2: liegt das Ziel hinter dem Einstieg, gibt es kein Ziel und damit keinen Stand (kein Handel)
  const trade: TradeInput = {
    entry: levels?.entry ?? null,
    stop: edge,
    tp1: levels && !levels.behind ? levels.tp1 : null,
    reason: { ...(s ? {} : { entry: '2618-05', tp1: '2618-03' }), ...(edge === null ? { stop: '2618-02' } : {}), ...(levels?.behind ? { tp1: 'targetBehind' } : {}) },
  };
  // Stand nach dem Einstieg: Einstiegskerze = Berührung von 0.618, Not-SL mit der ATR der Kerze davor (1203-P1.3), ein festes Ziel (1203-P1.1, P1.2)
  const out = withTrade(candidate, env, tf, trade, false, s?.touch ? { entryIdx: s.touch.idx, fixed: true, entryBy: 'touch', ...(vetoed ? { veto: VETO_ID } : {}) } : undefined);
  // Gesperrt an der Berührung (1216-A14.1.2): im Aufbau, solange das Fenster der Umkehrkerze offen ist; schließt es ohne Einstieg, ist die Basis verbraucht (ungültig durch 2618-10)
  if (vetoed && verdict === 'valid' && out.trade?.blocked) {
    return out.trade.blocked.wait ? { ...out, verdict: 'forming' } : { ...out, verdict: 'invalid', invalidBy: [...invalidBy, VETO_ID] };
  }
  return out;
}

/** `behind` (1214-A2.3.2): das Ziel liegt hinter dem Einstieg; Z-2618-04 nennt nur den Stop, der Weg zum Ziel (Z-2618-05) fehlt */
function drawingsOf(env: Env, tf: ContextTimeframe, s: F2618Shape, edge: number, behind: boolean): Drawing[] {
  const bars = env.views.get(tf)!.bars;
  const lastTime = bars[bars.length - 1].time;
  const { cdt, start, i, leg } = s;
  const side = cdt.side;
  const entry = levelPrice(leg, F2618_PARAMS.entryLevel);
  const half = levelPrice(leg, F2618_PARAMS.zoneLevel);
  const target2 = levelPrice(leg, -F2618_PARAMS.targetExtension);
  const iZone = zoneGeometry(bars, i.idx, cdt.cs);
  const tp1Edge = cdt.es === 'resistance' ? iZone.top : iZone.bottom;
  const from = s.touch ? bars[s.touch.idx].time : lastTime;
  const out: Drawing[] = [
    {
      id: 'Z-2618-01',
      tool: 'fib',
      anchors: [anchorAt(bars, start.idx, start.price), anchorAt(bars, i.idx, i.price)],
      levels: [F2618_PARAMS.zoneLevel, F2618_PARAMS.entryLevel, -F2618_PARAMS.targetExtension],
      rules: ids('2618', [4, 5]),
      side,
    },
    {
      id: 'Z-2618-02',
      tool: 'zone',
      anchors: [anchorAt(bars, i.idx, Math.min(half, entry)), { time: lastTime, price: Math.max(half, entry) }],
      rules: ids('2618', [5]),
      side,
    },
    {
      id: 'Z-2618-03',
      tool: 'zone',
      anchors: [anchorAt(bars, i.idx, iZone.bottom), { time: lastTime, price: iZone.top }],
      rules: ids('2618', [3]),
      side,
    },
    { id: 'Z-2618-03b', tool: 'hline', anchors: [anchorAt(bars, i.idx, target2)], levels: [-F2618_PARAMS.targetExtension], rules: TRADE_RULES, side },
  ];
  if (behind) {
    out.push({ id: 'Z-2618-04', tool: 'label', anchors: [{ time: lastTime, price: edge }], rules: ids('2618', [9]), side, label: 'stop' });
    return out;
  }
  out.push(
    { id: 'Z-2618-04', tool: 'label', anchors: [{ time: lastTime, price: edge }, { time: lastTime, price: tp1Edge }], rules: ids('2618', [9]), side },
    { id: 'Z-2618-05', tool: 'trendline', anchors: [{ time: from, price: entry }, { time: lastTime, price: tp1Edge }], rules: TRADE_RULES, side },
  );
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('2618', tf, F2618_CHECK_IDS, RULES);

const misses = (cand: Candidate): number =>
  cand.checks.filter((k) => (FORM_IDS.includes(k.id) && k.state === 'unmet') || (EXCLUSION_IDS.includes(k.id) && k.state === 'met')).length;

/** Punkte der Identität des Handels (`pointsKey`): H1 und I. H2 und N hängen an der Wahl des Paares und der Pivots, K ist die Einstiegskerze (steckt im Schlüssel), S der Beginn (das Level steckt im Einstieg) */
export const F2618_IDENTITY = ['H1', 'I'] as const;

/**
 * Laufende Extreme ab einer Kerze, bis `end` (ausschließlich) gerechnet; ein längeres `end` setzt die Rechnung fort, eine kürzere Kerzenliste liest nur den Anfang
 * (`countBelow`, Präfix-stabil). `next`: Sprungzeiger über die I, deren leichter Kandidat bekannt `null` ist (`next[n] === n`: nicht bekannt null; sonst zeigt er weiter)
 */
interface Extremes { end: number; list: CdtPoint[]; next: number[] }

/** Gemerkte Rechnung je Paar (Kontext, Zeiteinheit, erste Kerze der Reihe): Ergebnisse der leichten Kandidaten, Formen und laufende Extreme je H2 */
interface PairMemo {
  ends: Map<number, LightEntry>;
  shapes: Map<number, CdtShape>;
  runs: Map<number, Extremes>;
  /** Leichte Kandidaten, deren Handel vor der letzten Kerze ihrer Messung endete: auf jeder längeren Kerzenliste derselbe Kandidat (siehe `lightOf`) */
  done: Map<number, Candidate>;
  /** Form des Paares und festes H2 (`pairShapeOf`), sobald das feste H2 gefunden ist; `len` = Kerzenzahl der Messung, gilt für jede Liste ab dieser Länge */
  pair?: { len: number; shape: CdtShape; locked: CdtPoint };
  /** längste Kerzenliste, auf der das feste H2 fehlte (kürzere haben es auch nicht; eine längere sucht erst kurz davor weiter) */
  noLock?: number;
}

/** Ergebnisse der leichten Kandidaten je Kontext (fällt mit dem Kontext weg), höchstens so viele Einträge je Kontext */
const LIGHT_MEMO_MAX = 200_000;
type LightEntry = { touch: number; start: CdtPoint } | null;
const lightMemo = new WeakMap<FormationContext, { size: number; byPair: Map<string, PairMemo> }>();
function lightMemoOf(ctx: FormationContext, pairId: string): PairMemo {
  let memo = lightMemo.get(ctx);
  if (!memo) lightMemo.set(ctx, (memo = { size: 0, byPair: new Map() }));
  let byEnds = memo.byPair.get(pairId);
  if (!byEnds) memo.byPair.set(pairId, (byEnds = { ends: new Map(), shapes: new Map(), runs: new Map(), done: new Map() }));
  return byEnds;
}
/** Ein neuer Eintrag im Merkzettel des Kontexts (`add`); über der Obergrenze beginnt der Merkzettel vorher leer */
function lightMemoCount(ctx: FormationContext, add: () => void): void {
  const memo = lightMemo.get(ctx)!;
  if (memo.size >= LIGHT_MEMO_MAX) {
    memo.byPair.clear();
    memo.size = 0;
  }
  add();
  memo.size++;
}
function lightMemoSet(ctx: FormationContext, byEnds: PairMemo, key: number, hit: LightEntry): void {
  lightMemoCount(ctx, () => byEnds.ends.set(key, hit));
}

/** Laufende Extreme der Seite `cs` nach `from`, mindestens bis `end` (ausschließlich) gerechnet, mit Merkzettel `runs` (`runningExtremes`, ohne die Kerzen noch einmal zu lesen) */
function extremesOf(runs: Map<number, Extremes>, id: number, bars: readonly FormationBar[], from: CdtPoint, cs: ZoneSide, end: number): Extremes {
  const stop = Math.min(end, bars.length);
  let known = runs.get(id);
  if (!known) runs.set(id, (known = { end: from.idx + 1, list: [], next: [] }));
  if (known.end >= stop) return known;
  const { list, next } = known;
  let best: CdtPoint | null = list.length > 0 ? list[list.length - 1] : null;
  for (let k = known.end; k < stop; k++) {
    const price = wickEnd(bars[k], cs);
    if (best !== null && outward(cs, price) <= outward(cs, best.price)) continue;
    best = { idx: k, price };
    list.push(best);
    next.push(next.length);
  }
  known.end = stop;
  return known;
}

/** Zahl der Punkte mit Kerze vor `stop` (Punkte aufsteigend nach Kerze) */
function countBelow(list: readonly CdtPoint[], stop: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].idx < stop) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Erstes I ab `n`, dessen leichter Kandidat nicht bekannt `null` ist (Sprungzeiger mit Pfadverkürzung) */
function liveFrom(next: number[], n: number): number {
  let r = n;
  while (r < next.length && next[r] !== r) r = next[r];
  while (n < r) {
    const t = next[n];
    next[n] = r;
    n = t;
  }
  return r;
}

/** Form zu einem früheren H2 eines Paares (N = Korrekturtief bis dahin), gemerkt je H2 */
function shapeAt(memo: PairMemo, bars: readonly FormationBar[], tf: ContextTimeframe, p: CdtPair, h2: CdtPoint): CdtShape {
  let shape = memo.shapes.get(h2.idx);
  if (!shape) memo.shapes.set(h2.idx, (shape = shapeOn(bars, tf, { h1: p.h1, n: correctionLow(bars, p.first, h2, otherSide(p.es)) } as CdtBase, p.es, h2)));
  return shape;
}

const pairKey = ({ es, h1, first }: CdtPair): string => `${es}|${h1.idx}|${first.idx}`;

/** Index der früheren Paare je Kontext und Zeiteinheit; `trend` ist der Trend der jüngsten Messung (seine `spans` nennen die Kerzen, an denen ein Wendepunkt kam oder ging) */
const indexOf = new WeakMap<FormationContext, Map<ContextTimeframe, { index: ReturnType<typeof earlierIndexOf<CdtPair>>; holder: { trend: TrendModel | undefined } }>>();

/** Zu einem leichten Kandidaten: Umgebung, Form, Beginn und der volle Kandidat (erst bei Bedarf gerechnet) */
const lazy = new WeakMap<Candidate, { env: Env; tf: ContextTimeframe; shape: CdtShape; i: CdtPoint; start: CdtPoint; full?: Candidate; misses?: number }>();

/** Basis eines voll gemessenen Kandidaten der letzten Kerze (1210-A16.1); die leichten tragen sie in `lazy` */
const basisOf = new WeakMap<Candidate, { shape: CdtShape; i: CdtPoint | null; start?: CdtPoint }>();

/** 1210-A16.1: dieselbe Form (H1, N, H2, I, Beginn) in der Umgebung `env` der Einstiegskerze */
function atEntryOf(c: Candidate, env: Env): Candidate | null {
  const base = lazy.get(c) ?? basisOf.get(c);
  const tf = c.tf as ContextTimeframe;
  const bars = env.views.get(tf)?.bars;
  if (!base || !bars) return null;
  const { shape, i, start } = base;
  if ((shape.h2 && shape.h2.idx >= bars.length) || (i && i.idx >= bars.length)) return null;
  return evaluate(env, tf, shape, cdtFormStates(env, tf, shape).states, i, start);
}

/** Der volle Kandidat zu einem leichten (nur der gewählte braucht ihn); der Beginn bleibt der vom Einstieg */
function fullOf(c: Candidate): Candidate {
  const l = lazy.get(c);
  if (!l) return c;
  l.full ??= evaluate(l.env, l.tf, l.shape, cdtFormStates(l.env, l.tf, l.shape).states, l.i, l.start);
  return l.full;
}

/**
 * 1214-A2.3.2 (wie TDF, 1214-A2.1): ein Kandidat, der 0.618 berührt hat, dessen Ziel aber hinter dem Einstieg liegt (kein Handel). Bei gleicher Zahl verletzter Bedingungen
 * steht er hinter den übrigen: sonst könnte zum Schluss seiner Berührung er gezeigt werden statt eines Handels, der in derselben Kerze eingeht, und die Regel B verbärge
 * diesen Handel für immer. Vor der Berührung zählt er wie bisher.
 */
const noTradeOf = (c: Candidate): number => ((c.trade?.reason.tp1 === 'targetBehind' && c.points.K) || (c.trade?.blocked && !c.trade.blocked.wait) ? 1 : 0);

/** Wie `misses`, auch für einen leichten Kandidaten */
function missesOf(c: Candidate): number {
  const l = lazy.get(c);
  if (!l) return misses(c);
  l.misses ??= misses(fullOf(c));
  return l.misses;
}

/** Form eines Paares wie bisher (`selectBases` mit `secondTop`: N ist das Korrekturtief bis H2, H2 das erste fertige Fraktal in der Zone von H1) und das feste H2 (`secondTop` ab dem ersten Wendepunkt; undefined, solange es fehlt) */
function shapeAndLock(bars: readonly FormationBar[], tf: ContextTimeframe, p: CdtPair): { shape: CdtShape; locked: CdtPoint | undefined } {
  const cs = otherSide(p.es);
  const locked = secondTop(bars, { h1: p.h1, n: p.first }, p.es);
  const n = correctionLow(bars, p.first, locked ?? null, cs);
  const picked: CdtBase = { h1: p.h1, n };
  return { shape: shapeOn(bars, tf, picked, p.es, secondTop(bars, picked, p.es)), locked };
}

/** `secondTop` (f2618.ts), aber ab Kerze `from`: davor weiß der Aufrufer, dass keine Kerze trifft */
function secondTopFrom(bars: readonly FormationBar[], base: CdtBase, es: ZoneSide, tf: ContextTimeframe, from: number): CdtPoint | undefined {
  const edge = nearEdge(es, zoneGeometry(bars, base.h1.idx, es));
  for (let k = from; k < bars.length; k++) {
    const point = { idx: k, price: wickEnd(bars[k], es) };
    if (outward(es, point.price) >= outward(es, edge) && fractalDone(bars, point, es)) return point;
  }
  return undefined;
}

/**
 * `shapeAndLock` mit Merkzettel des Paares. Ist das feste H2 gefunden, ist beides auf jeder längeren Kerzenliste gleich: das erste fertige Fraktal in der Zone von H1
 * ist fertig (seine rechten Nachbarn sind da), also sind alle Kerzen davor schon voll gemessen; N (Korrekturtief bis dahin) und das zweite `secondTop` (ab N, findet
 * spätestens dasselbe Fraktal) lesen nur Kerzen bis zum festen H2, die Zone von H1 nur H1 und seine Nachbarn.
 */
function pairShapeOf(memo: PairMemo, bars: readonly FormationBar[], tf: ContextTimeframe, p: CdtPair): { shape: CdtShape; locked: CdtPoint | undefined } {
  const len = bars.length;
  if (memo.pair && len >= memo.pair.len) return memo.pair;
  // Fehlte das feste H2 auf `noLock` Kerzen, fehlt es auf jeder kürzeren Liste; auf einer längeren sind die Kerzen bis `noLock − Nachbarn − 1` schon fertig gemessen (ein
  // Fraktal liest nur seine Nachbarn), die Suche beginnt kurz davor (mit Rand)
  const noLock = memo.noLock;
  const from = noLock === undefined ? p.first.idx + 1 : Math.max(p.first.idx + 1, noLock - 2 * FRZ_PARAMS.neighbors - 2);
  const locked = noLock !== undefined && len <= noLock ? undefined : secondTopFrom(bars, { h1: p.h1, n: p.first }, p.es, tf, from);
  if (!locked) {
    memo.noLock = Math.max(noLock ?? 0, len);
    // ohne festes H2: N bleibt der erste Wendepunkt, das zweite `secondTop` (dieselbe Basis) fehlt auch, H2 ist der äußerste Docht seit N (`extremeAfter` in `shapeOn`):
    // das letzte laufende Extrem vor dem Ende (beide zählen nur ein echt weiter außen liegendes Extrem)
    const run = extremesOf(memo.runs, -1, bars, p.first, p.es, len);
    const k = countBelow(run.list, len);
    return { shape: shapeOn(bars, tf, { h1: p.h1, n: p.first }, p.es, k > 0 ? run.list[k - 1] : undefined), locked: undefined };
  }
  const out = shapeAndLock(bars, tf, p);
  if (!memo.pair) memo.pair = { len, shape: out.shape, locked: out.locked! };
  return out;
}

/**
 * Leichter Kandidat einer früheren Basis (Paar H1/N und Impulsende I): Punkte und Handel mit seinem Stand, ohne Prüfungen und Zeichnungen. `null` ohne Handel: keine
 * Berührung von 0.618, Berührung nicht im Verlaufsfenster oder nicht vor der letzten Kerze. Der Beginn gilt der Kerze der Berührung (`frozenShape`).
 */
function lightOf(ctx: FormationContext, env: Env, tf: ContextTimeframe, pair: CdtPair, memo: PairMemo, h2Point: CdtPoint, i: CdtPoint, closed: boolean, windowStart: number): Candidate | null {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const h2Idx = h2Point.idx;
  const getShape = (): CdtShape => shapeAt(memo, bars, tf, pair, h2Point);
  // Der Beginn und die Berührung hängen nur von den Kerzen bis zur Berührung ab: gerechnet und endgültig, sobald die Berührung da ist oder das Fenster von I geschlossen ist (ein
  // neues Extrem jenseits von I). Je Kontext, Zeiteinheit und erste Kerze der Reihe; fällt mit dem Kontext weg (neue Kerzen = neuer Kontext).
  const key = h2Idx * 65536 + i.idx;
  let hit = memo.ends.get(key);
  if (hit === null) return null;
  if (hit === undefined) {
    const shape = getShape();
    const s0 = frozenShape(bars, env.trends.get(tf), shape, i);
    // das H2 muss das sein, das die Suche zum Schluss der Berührung hatte (nur die Kerzen bis dahin)
    const ok = s0.touch !== null && pairShapeOf(memo, bars.slice(0, s0.touch.idx + 1), tf, pair).shape.h2?.idx === h2Idx;
    hit = ok ? { touch: s0.touch!.idx, start: s0.start } : null;
    if (hit !== null || s0.touch !== null || closed) lightMemoSet(ctx, memo, key, hit);
  }
  if (hit === null || hit.touch >= bars.length - 1 || bars[hit.touch].time < windowStart) return null;
  // Endete der Handel vor der letzten Kerze einer früheren Messung, ist der Kandidat auf jeder Kerzenliste, die über das Ende hinausreicht, derselbe: Form und Beginn sind
  // gemerkt, die Berührung, die Zonen von H2 und I (mit ihrer rechten Nachbarkerze), die ATR vor der Berührung und die Zeiten der Punkte hängen nur an Kerzen vor dem Ende,
  // und `tradeStatusOf` hört mit einem Ziel am Ende auf. Ein solcher Kandidat wird nie gezeigt (`finishedBefore`), er geht nur ins Handelsbuch und in die Regel Hayalet.
  const known = memo.done.get(key);
  if (known && known.trade!.status!.endIdx! < bars.length - 1) return known;
  const shape = getShape();
  const h2 = shape.h2!;
  const s = shapeWithStart(bars, shape, i, hit.start);
  if (!s.touch) return null;
  // 1214-A2.3.2: ohne Ziel auf der Gewinnseite kein Handel; die Basis ist mit der Berührung verbraucht (hier liegt sie schon vor der letzten Kerze)
  const { entry, tp1, behind } = tradeLevelsOf(bars, shape, s);
  if (behind) {
    // die Seite des Ziels hängt nur an Kerzen bis zur Berührung (Beginn eingefroren, Zone von I mit ihrer rechten Nachbarkerze): auf jeder Kerzenliste kein Kandidat
    lightMemoSet(ctx, memo, key, null);
    return null;
  }
  const edge = stopEdge(shape, zoneGeometry(bars, h2.idx, shape.es));
  const side = tradeSideOf(shape.es);
  // Einstieg wie in `withTrade` (1214-A2.8, A2.2.1, A2.3.1): Tor mit Spread, bei CRV unter 1 die Umkehrkerze der tieferen Zeiteinheit; ohne Handel zählt die frühere Basis nicht
  // 2618-10 sperrt den Einstieg an der Berührung (1216-A14.1.2): auch der leichte Kandidat steigt erst mit der Umkehrkerze ein
  const veto = wideAgainst(env, tf, shape, s.touch.idx) === true ? { veto: VETO_ID } : {};
  const o = openEntry(env, tf, side, { idx: s.touch.idx, by: 'touch', entry, stop: edge, tp1, second: true, ...veto });
  if (!o.open || o.idx >= bars.length - 1) return null;
  const emergencyStop = emergencyStopOf(o.stop, side, view.atr[o.idx - 1] ?? null);
  const status = tradeStatusOf({ bars, entryIdx: o.idx, side, entry: o.entry, stop: o.stop, emergencyStop, fixed: { tp1 } });
  const points: Candidate['points'] = {
    H1: anchorAt(bars, shape.h1.idx, shape.h1.price),
    N: anchorAt(bars, shape.n.idx, shape.n.price),
    H2: anchorAt(bars, h2.idx, h2.price),
    I: anchorAt(bars, i.idx, i.price),
    K: anchorAt(bars, s.touch.idx, s.touch.level),
  };
  if (s.start.idx !== h2.idx) points.S = anchorAt(bars, s.start.idx, s.start.price);
  const c: Candidate = {
    code: '2618',
    side,
    tf,
    points,
    checks: [],
    drawings: [],
    verdict: 'invalid',
    trade: { entry: o.entry, stop: o.stop, emergencyStop, tp1, reason: {}, status, entryIdx: o.idx, single: true, ...(o.reversal ? { reversal: o.reversal } : {}) } as Candidate['trade'],
  };
  lazy.set(c, { env, tf, shape, i, start: s.start });
  if (status.endIdx !== undefined && status.endIdx < bars.length - 1 && !known) lightMemoCount(ctx, () => memo.done.set(key, c));
  return c;
}

/**
 * Misst die Basen einer Zeiteinheit: die heutigen (voll, die Auswahl zählt ihre verletzten Bedingungen) und die früheren im Verlaufsfenster (1203-P1.5 b, leicht): jedes
 * Impulsende I, dessen Berührung im Fenster und vor der letzten Kerze liegt, auch eines, das ein neues Extrem überholt hat (sein Handel endete dann, steht aber im Handelsbuch),
 * und jedes I früherer Paare. Die heutigen Paare und Impulsenden kommen nur einmal vor (voll).
 */
function measure(ctx: FormationContext, env: Env, tf: ContextTimeframe, now: number): Measured {
  const bars = env.views.get(tf)!.bars;
  const pairs: CdtPair[] = pivotPairs(env, tf);
  const recent: Candidate[] = [];
  /** heutige Impulsenden (Kerze von I) je Paar: voll gemessen, in der früheren Liste übersprungen */
  const covered = new Map<string, Set<number>>();
  const shapes = new Map<string, CdtShape>();
  const tfKey = `${tf}|${bars[0]?.time}|`;
  const lockedOf = new Map<CdtShape, CdtPoint | undefined>();
  for (const p of pairs) {
    const { shape, locked } = pairShapeOf(lightMemoOf(ctx, tfKey + pairKey(p)), bars, tf, p);
    shapes.set(pairKey(p), shape);
    lockedOf.set(shape, locked);
    const cdt = cdtFormStates(env, tf, shape).states;
    const ends: (CdtPoint | null)[] = shape.h2 ? impulseEnds(bars, shape.h2, shape.cs).reverse() : [];
    let coveredOfPair = covered.get(pairKey(p));
    if (!coveredOfPair) covered.set(pairKey(p), (coveredOfPair = new Set()));
    for (const i of ends.length > 0 ? ends : [null]) {
      const c = evaluate(env, tf, shape, cdt, i);
      if (i) coveredOfPair.add(i.idx);
      // 1214-A2.3.2 (wie TDF, 1214-A2.1): ohne Ziel auf der Gewinnseite ist die Basis mit der Berührung verbraucht. Sie zeigt sich einmal, zum Schluss dieser Kerze;
      // danach ist sie kein Kandidat mehr (sonst bliebe eine alte Berührung ohne Handel die aktuelle Formation)
      if (c.trade?.reason.tp1 === 'targetBehind' && c.points.K && c.points.K.time < bars[bars.length - 1].time) continue;
      basisOf.set(c, { shape, i });
      recent.push(c);
    }
  }
  if (bars.length === 0) return { recent, earlier: [] };
  const windowStart = historyStart(tf, now);
  const windowIdx = bars.findIndex((b) => b.time >= windowStart);
  let byTf = indexOf.get(ctx);
  if (!byTf) indexOf.set(ctx, (byTf = new Map()));
  let entry = byTf.get(tf);
  if (!entry) {
    const holder: { trend: TrendModel | undefined } = { trend: undefined };
    // Die Paare ändern sich nur dort, wo ein Wendepunkt kommt oder geht: die Kerzen `from` und `to` der Spannen des Trendzugs
    const changeTimes = () => (holder.trend?.spans ?? []).flatMap((sp) => [sp.from, sp.to]).filter((k) => Number.isFinite(k));
    const sweep = pairsSweep();
    const index = earlierIndexOf<CdtPair>(ctx, { form: '2618', keyOf: pairKey, basesAt: (_all, k) => sweep(holder.trend, k), changeTimes });
    byTf.set(tf, (entry = { index, holder }));
  }
  entry.holder.trend = env.trends.get(tf);
  const gone = entry.index({ tf, bars, windowStart, current: new Set(pairs.map(pairKey)) });
  // das jüngste laufende Extrem nach einem H2 (über alle Kerzen) je Seite: einmal je Messung, nicht je Paar
  const farBy = new Map<ZoneSide, number[]>();
  const farOf = (side: ZoneSide): number[] => {
    let far = farBy.get(side);
    if (!far) farBy.set(side, (far = farthestFrom(bars, side)));
    return far;
  };
  const until0 = bars.length;
  if (until0 <= windowIdx) return { recent, earlier: [] };
  /**
   * Frühere Kandidaten in der Reihenfolge der Schleife. `active` (1205-A2.5): ohne die Kandidaten, deren Handel vor der letzten Kerze einer früheren Messung endete
   * (`memo.done`): in dieser Messung (letzte Kerze nach dem Ende) wären sie derselbe beendete Kandidat oder keiner, zählen also nur für Hayalet und Handelsbuch. Die volle
   * Liste (`active` falsch) misst sie nach und übernimmt die schon gemessenen (`got`): dieselben Kandidaten wie ohne Abkürzung.
   */
  const got = new Map<string, Map<number, Candidate | null>>();
  /** übersprungene beendete Kandidaten (`active`) im Verlaufsfenster, für Hayalet (`ended`) */
  const skipped: Candidate[] = [];
  const collect = (active: boolean): Candidate[] => {
    const earlier: Candidate[] = [];
    for (const p of [...pairs, ...gone]) {
      // Schlüssel des Paares einmal je Paar (vorher je I neu gebaut)
      const pk = pairKey(p);
      const memo = lightMemoOf(ctx, tfKey + pk);
      const known = shapes.get(pk);
      const coveredOfPair = covered.get(pk);
      let gotOfPair = got.get(pk);
      if (!gotOfPair) got.set(pk, (gotOfPair = new Map()));
      const { shape: full, locked } = known ? { shape: known, locked: lockedOf.get(known) } : pairShapeOf(memo, bars, tf, p);
      // H2 zum Schluss der Berührung (die Suche damals sah nur die Kerzen bis dahin): das erste fertige Fraktal in der Zone von H1, bis dahin der äußerste Docht seit N (`shapeOn`).
      // Mögliche H2 sind darum das heutige H2 und jedes laufende Extrem der Seite von H1 seit dem Anfang von N; ob es zur Berührung galt, prüft `lightOf`
      // (die laufenden Extreme sind aufsteigend; das heutige H2 kommt an seinen Platz, ist es schon darunter, gilt das Extrem)
      const run = extremesOf(memo.runs, -1, bars, p.first, p.es, until0);
      const runLen = countBelow(run.list, until0);
      let sorted: readonly CdtPoint[] = run.list;
      let sortedLen = runLen;
      if (full.h2) {
        const at = countBelow(run.list, full.h2.idx); // (≤ runLen: H2 liegt vor der letzten Kerze)
        if (at >= runLen || run.list[at].idx !== full.h2.idx) {
          sorted = [...run.list.slice(0, at), full.h2, ...run.list.slice(at, runLen)];
          sortedLen = sorted.length;
        }
      }
      const far = farOf(otherSide(p.es));
      // fest ist das erste fertige Fraktal in der Zone von H1 (`secondTop`): spätere Extreme ändern es nicht; jedes andere H2 gilt nur bis zum nächsten Extrem jenseits von ihm
      const coveredHere = full.h2?.idx;
      for (let h = 0; h < sortedLen; h++) {
        const h2 = sorted[h];
        // nach dem Fest werden (das Fraktal ist fertig, `FRZ_PARAMS.neighbors` Kerzen später) ändert kein späteres Extrem H2 mehr: nur das feste H2 selbst gilt danach
        // (aufsteigend: alle späteren H2 liegen dann auch dahinter)
        if (locked && h2.idx !== locked.idx && h2.idx >= locked.idx + FRZ_PARAMS.neighbors) break;
        let until = bars.length;
        if (!(locked && h2.idx === locked.idx)) for (let g = h + 1; g < sortedLen; g++) if (outward(p.es, sorted[g].price) > outward(p.es, h2.price)) { until = sorted[g].idx; break; }
        const ext = extremesOf(memo.runs, h2.idx, bars, h2, otherSide(p.es), Math.min(until, until0));
        const exts = ext.list;
        const len = countBelow(exts, Math.min(until, until0));
        // das jüngste laufende Extrem nach H2 (über alle Kerzen): ein früheres I ist durch ein späteres überholt, sein Fenster ist geschlossen
        const lastI = far[h2.idx + 1];
        // das Fenster von I endet am nächsten Extrem (oder dem Ende): liegt es vor dem Verlaufsfenster, gibt es keine Berührung darin. Die Extreme sind aufsteigend: das erste
        // I mit einem Fenster ins Verlaufsfenster ist das vor dem ersten Extrem hinter `windowIdx` (Binärsuche), und ab `bound` kommt keins mehr
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (exts[mid].idx > windowIdx) hi = mid;
          else lo = mid + 1;
        }
        const bound = Math.min(until, until0 - 1, bars.length - 2);
        // ab `lo − 1` reicht jedes Fenster ins Verlaufsfenster; I mit bekannt leerem Kandidaten überspringt der Sprungzeiger
        for (let n = liveFrom(ext.next, Math.max(0, lo - 1)); n < len; n = liveFrom(ext.next, n + 1)) {
          const i = exts[n];
          if (i.idx >= bound) break;
          const key = h2.idx * 65536 + i.idx;
          if (memo.ends.get(key) === null) {
            ext.next[n] = n + 1;
            continue;
          }
          if (h2.idx === coveredHere && coveredOfPair?.has(i.idx)) continue;
          if (active) {
            const done = memo.done.get(key);
            const hit = memo.ends.get(key);
            if (done && hit && done.trade!.status!.endIdx! < bars.length - 1) {
              // was `lightOf` hier liefert: außerhalb des Verlaufsfensters (oder Berührung in der letzten Kerze) keinen Kandidaten, sonst denselben beendeten
              if (hit.touch < bars.length - 1 && bars[hit.touch].time >= windowStart) skipped.push(done);
              continue;
            }
          }
          let c = gotOfPair.get(key);
          if (c === undefined) gotOfPair.set(key, (c = lightOf(ctx, env, tf, p, memo, h2, i, i.idx !== lastI, windowStart)));
          if (memo.ends.get(key) === null) ext.next[n] = n + 1;
          if (c) earlier.push(c);
        }
      }
    }
    return earlier;
  };
  if (!earlierLazy.on) return { recent, earlier: collect(false) };
  let all: Candidate[] | null = null;
  const earlier = collect(true);
  // Hayalet: die gemessenen und die übersprungenen beendeten Kandidaten (die Auswahl filtert nach der Einstiegskerze)
  const ended = (): Candidate[] => [...earlier, ...skipped];
  return { recent, earlier, all: () => (all ??= collect(false)), ended };
}

/**
 * Sucht je geladener Zeiteinheit (hoch → tief) Doppeltop-Paar und Impulsende; es gilt die gemeinsame Auswahl (`tradeSearchOf`): ein laufender Handel vor den Basen der letzten
 * Kerze, sonst das Paar mit den wenigsten verletzten Form-Bedingungen, bei Gleichstand das jüngste
 */
export function analyze2618(ctx: FormationContext, t: number): F2618Analysis[] {
  const tfs = ctx.timeframes();
  const base = tfs.length > 0 ? buildEnv(ctx, t, tfs[0]) : null;
  if (!base) return [];
  const search = tradeSearchOf(ctx, {
    form: '2618',
    points: F2618_IDENTITY,
    compare: (a, b) => missesOf(a) - missesOf(b) || noTradeOf(a) - noTradeOf(b),
    misses: missesOf,
    measure: (env, tf, now) => measure(ctx, env, tf, now),
    finalize: fullOf,
    atEntry: atEntryOf,
  });
  return tfs.map((tf) => ({ tf, candidate: search.shownAt(envFor(base, ctx, t, tf), tf, t) ?? empty(tf) }));
}

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen oder stimmt die Reihenfolge nicht, sind die Prüfungen nicht messbar */
export function check2618Candidate(ctx: FormationContext, t: number, input: F2618PointsInput): Candidate {
  const env = buildEnv(ctx, t, input.tf);
  const bars = env?.views.get(input.tf)?.bars;
  if (!env || !bars) return empty(input.tf);
  const idxOf = (a: Anchor) => bars.findIndex((b) => b.time === a.time);
  const [i1, i2] = [idxOf(input.h1), idxOf(input.n)];
  const idxH2 = input.h2 ? idxOf(input.h2) : undefined;
  const idxI = input.i ? idxOf(input.i) : undefined;
  const ordered = i1 >= 0 && i2 > i1 && idxH2 !== -1 && idxI !== -1 && (idxH2 === undefined || idxH2 > i2) && (idxI === undefined || (idxH2 ?? i2) < idxI);
  if (!ordered) return empty(input.tf);
  const es: ZoneSide = input.h1.price > input.n.price ? 'resistance' : 'support';
  const base: CdtBase = { h1: { idx: i1, price: input.h1.price }, n: { idx: i2, price: input.n.price } };
  const h2: CdtPoint | undefined = input.h2 && idxH2 !== undefined ? { idx: idxH2, price: input.h2.price } : secondTop(bars, base, es);
  const shape = shapeOn(bars, input.tf, base, es, h2);
  if (shape.h2 && idxI !== undefined && idxI <= shape.h2.idx) return empty(input.tf);
  const cdt = cdtFormStates(env, input.tf, shape).states;
  let end: CdtPoint | null = null;
  if (input.i && idxI !== undefined) end = { idx: idxI, price: input.i.price };
  else if (shape.h2) end = impulseEnds(bars, shape.h2, shape.cs).pop() ?? null;
  return evaluate(env, input.tf, shape, cdt, end);
}
