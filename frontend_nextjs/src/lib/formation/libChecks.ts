/**
 * Libra: Prüfung je Bedingungs-ID und Zeichnungen Z-LIB-01 bis Z-LIB-07.
 * `analyzeLib` sucht je geladener Zeiteinheit und je Seite das Paar P1/P2 und das Ende P3 der Wendebewegung und misst die
 * Berührung der Kante des gewählten Einstiegs (Zone oder Level 0.786, E-2 a); `checkLibCandidate` prüft eigene Punkte.
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (LIB-02, LIB-03, LIB-12 bis LIB-15) heißt ☑ „liegt vor“, bei den Ausschlüssen
 * LIB-13 bis LIB-16 also „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“; LIB-09 ist es, solange
 * kein Cypher (gültig oder im Aufbau) derselben Richtung in der Zeiteinheit liegt. LIB-07 gilt nur in M15 (Pflicht); in den anderen Zeiteinheiten steht ☑ als Verstärkung.
 * LIB-11 ist eine Anzeige: der Wert ist das CRV bis TP1 am gewählten Einstieg. Verkauf nach Hochs P1/P2, Kauf nach Tiefs.
 * LIB-15 zählt Schwungpunkte (benachbarte Fraktale einer Seite zählen einmal), LIB-08 baut den inneren AB=CD aus diesen Punkten.
 */
import { analyzeBat } from './batChecks';
import type { FormationContext } from './context';
import { entryOfCypher } from './cyp';
import { withTrade } from './tradeApply';
import { historyStart } from './shownTrade';
import { earlierIndexOf, tradeSearchOf } from './tradeSelect';
import { emergencyStopOf } from './trade';
import { openEntry } from './entryOpen';
import { tradeStatusOf } from './tradeStatus';
import type { Pivot, TrendModel } from './trd';
import { formationTrendDir } from './trdFormation';
import { analyzeCyp } from './cypChecks';
import { trendDirUpTo } from './f2618';
import { analyzeGar } from './garChecks';
import { closesBeyond, fractalIndices, outward, wickEnd, zoneGeometry, type ZoneSide } from './frz';
import {
  breakOf,
  chooseEntry,
  closedBeyondP2,
  correctionOf,
  pivotsSweep,
  endsOf,
  innerLevels,
  measureTouch,
  pairsOf,
  shapeOfLib,
  swingsAfter,
  targetEdge,
  targetReachedAt,
  type LibBase,
  type LibPoint,
  type LibShape,
} from './lib';
import { FRZ_PARAMS, LIB_PARAMS, type ContextTimeframe } from './params';
import { buildEnv, envFor, type Env } from './reasons';
import { exemptFor, settle } from './settle';
import { divergenceOf, tradeSideOf } from './sig';
import { TRADE_RULES, type Anchor, type Candidate, type Check, type CheckState, type Drawing, type FormationBar, type RuleKind, type RuleStatus, type Side, type Verdict } from './types';
import { anchorAt, fractalDone, ids, unmeasurable } from './xabcd';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'LIB-01': ['required', 'confirmed'],
  'LIB-02': ['required', 'confirmed'],
  'LIB-03': ['required', 'confirmed'],
  'LIB-04': ['required', 'confirmed'],
  'LIB-06': ['bonus', 'confirmed'],
  'LIB-07': ['required', 'secondary'],
  'LIB-08': ['bonus', 'confirmed'],
  'LIB-09': ['bonus', 'confirmed'],
  'LIB-10': ['bonus', 'confirmed'],
  'LIB-11': ['bonus', 'confirmed'],
  'LIB-12': ['required', 'confirmed'],
  'LIB-13': ['exclusion', 'confirmed'],
  'LIB-14': ['exclusion', 'assumption'],
  'LIB-15': ['exclusion', 'assumption'],
  'LIB-16': ['exclusion', 'confirmed'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const LIB_CHECK_IDS: readonly string[] = Object.keys(RULES);

/** Bedingungen, an denen die Auswahl der Punkte misst: Form, Berührung und die Ausschlüsse */
const FORM_IDS = ['LIB-01', 'LIB-02', 'LIB-03', 'LIB-04', 'LIB-07', 'LIB-12'];
const EXCLUSION_IDS = ['LIB-13', 'LIB-14', 'LIB-15', 'LIB-16'];

/** Punkte der Identität des Handels (`pointsKey`): alle liegen ab der Berührung fest (K liegt auf der Berührung, E auf der Einstiegskerze) */
export const LIB_IDENTITY = ['P1', 'P2', 'P3'] as const;

export interface LibPointsInput {
  tf: ContextTimeframe;
  /** Dochtspitzen: Öffnungszeit der Kerze und Preis */
  p1: Anchor;
  p2: Anchor;
  /** Ohne Angabe: das jüngste Ende der Wendebewegung seit P2 */
  p3?: Anchor;
}

export interface LibAnalysis {
  tf: ContextTimeframe;
  candidate: Candidate;
}

/** Ergebnisse von Gartley und Bat für LIB-10; werden nur bei Bedarf gerechnet */
type Harmonics = () => readonly Candidate[];

/** Ergebnisse der Cypher für LIB-09; null in `analyzeLib` mit `withCypher: false` (die Cypher ruft die Libra für CYP-10 selbst auf) */
type Cyphers = (() => readonly Candidate[]) | null;

const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

const mk = (id: string, state: CheckState, value?: number, kind?: RuleKind): Check => {
  const [defaultKind, status] = RULES[id];
  return { id, kind: kind ?? defaultKind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

/** LIB-03: mindestens eine Kerze P2 … P3 ist volumenstark (SIG-34); ohne messbare Kerze null */
function wideMove(wide: readonly (boolean | null)[], p2: LibPoint, p3: LibPoint): boolean | null {
  const flags = wide.slice(p2.idx + 1, p3.idx + 1);
  if (flags.includes(true)) return true;
  return flags.length === 0 || flags.includes(null) ? null : false;
}

/**
 * LIB-10 (Dreierkette): eine gültige Harmonik der Gegenrichtung hat ihr D auf P3, ihre Ziele (0.382 und 0.618 der Fib A → D) sind bis zum
 * Ende der Messung erreicht, und P2 trägt eine Divergenz zu P1 (SIG-13).
 */
function threeChain(env: Env, tf: ContextTimeframe, s: LibShape, harmonics: Harmonics): boolean {
  const view = env.views.get(tf)!;
  const trend = env.trends.get(tf)!;
  const divergence = divergenceOf(trend, s.es, s.p1.idx, s.p2.idx)?.strict === true;
  if (!divergence) return false;
  const time = view.bars[s.p3.idx].time;
  const opposite = tradeSideOf(s.cs);
  return harmonics().some((h) => {
    const { A, D } = h.points;
    if (h.tf !== tf || h.verdict !== 'valid' || h.side !== opposite || !A || !D || D.time !== time) return false;
    return LIB_PARAMS.harmonicTargets.every((level) => {
      // Fib A → D: Level 0 = D, Level 1 = A
      const price = D.price + level * (A.price - D.price);
      for (let k = s.p3.idx + 1; k <= s.windowEnd; k++) if (outward(s.es, wickEnd(view.bars[k], s.es)) >= outward(s.es, price)) return true;
      return false;
    });
  });
}

/**
 * LIB-09: ein Cypher derselben Richtung (gültig oder im Aufbau) hat seinen Einstieg (Level 0.786 der Fib X → C) höchstens `near` vom Libra-Einstieg.
 * Gibt es keinen solchen Cypher in der Zeiteinheit, ist die Bedingung nicht messbar statt ☐: es gibt nichts zu vergleichen.
 */
function cypherAtEntry(cyphers: readonly Candidate[], tf: ContextTimeframe, side: Side, price: number, near: number): CheckState {
  const live = cyphers.filter((k) => k.tf === tf && k.side === side && k.verdict !== 'invalid' && k.points.X !== undefined && k.points.C !== undefined);
  if (live.length === 0) return U;
  return flag(live.some((k) => Math.abs(entryOfCypher(k.points.X, k.points.C) - price) <= near));
}

type TrendAt = (idx: number) => 'up' | 'down' | null;

/** Einstieg eines Handels: Kerze, Preis und Art (Berührung der Kante in der Kerze oder Schluss der Kerze, 1207-A7.1) */
interface EntryAt {
  idx: number;
  price: number;
  by: 'touch' | 'close';
}

/**
 * Messung zu einer Basis: Form, Ziel, gewählter Einstieg (E-2 a), Berührung (nur bei fertigem P3), Korrektur C und der Einstieg des Handels (`enter`; null ohne
 * Berührung oder nach einer Berührung vor dem fertigen P3, die zum Schluss der Reife nicht mehr jenseits der Kante liegt)
 */
interface Measure {
  s: LibShape | null;
  target: number | null;
  entry: ReturnType<typeof chooseEntry> | null;
  /** 1214-A2.3.4: das Ziel liegt von beiden Kanten aus hinter dem Einstieg (`chooseEntry` null), kein Handel */
  behind: boolean;
  c: LibPoint | null;
  enter: EntryAt | null;
}

function measureOf(env: Env, tf: ContextTimeframe, es: ZoneSide, base: LibBase, p3: LibPoint | null, trendAt: TrendAt): Measure {
  const { bars } = env.views.get(tf)!;
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const pivots = env.trends.get(tf)?.pivots ?? [];
  const shape: LibShape | null = p3 ? shapeOfLib(bars, pivots, es, cs, base, p3) : null;
  const target = shape ? targetEdge(cs, zoneGeometry(bars, shape.p3.idx, cs)) : null;
  const entry = shape && target !== null ? chooseEntry(shape, target) : null;
  // LIB-12 und alles, was an der Berührung hängt, messen an der Kante des gewählten Einstiegs (E-2 a), nicht an der zuerst erreichten
  const touched = shape && entry && entry.price !== shape.first ? { ...shape, ...measureTouch(bars, es, cs, shape.p3, entry.price) } : shape;
  // Solange P3 kein fertiges Fraktal ist, gilt keine Berührung: K, LIB-12 und das Ziel warten (die Wendebewegung kann noch weiterlaufen)
  const s = touched && !fractalDone(bars, touched.p3, cs) ? { ...touched, touch: null } : touched;
  const m: Measure = { s, target, entry, behind: shape !== null && target !== null && entry === null, c: s ? s.c : correctionOf(pivots, cs, base.p1, base.p2), enter: null };
  m.enter = enterOf(env, tf, es, base, m, trendAt);
  return m;
}

/**
 * Einstieg des Handels (1207-A7.1, wie 1205-A1.1 bei TDF): P3 ist ein Fraktal und erst zum Schluss der Kerze P3 + Nachbarn fertig (Reife). Liegt die erste
 * Berührung danach, ist sie der Einstieg (in der Kerze, an der Kante). Liegt sie davor oder in der Kerze der Reife, war beim Berühren noch keine Libra da:
 * der Einstieg ist der Schluss der Reife, wenn er jenseits der Kante liegt (Preis = Schluss); sonst gibt es keinen Einstieg, und eine spätere Berührung zählt
 * nicht (sie ist nicht die erste). Das gilt nur für eine Basis, die zum Schluss der Reife gültig ist (1207-A7.2, wie 1205-A1.2): LIB-13 zählt dafür nur
 * Schlüsse bis zur Reife, alle anderen Zustände stehen mit der Berührung fest. Eine andere Basis behält die Berührung als Einstieg, wie bisher.
 */
function enterOf(env: Env, tf: ContextTimeframe, es: ZoneSide, base: LibBase, m: Measure, trendAt: TrendAt): EntryAt | null {
  const { s, entry } = m;
  if (!s || !s.touch || !entry) return null;
  const touch: EntryAt = { idx: s.touch.idx, price: entry.price, by: 'touch' };
  const ripe = s.p3.idx + FRZ_PARAMS.neighbors;
  if (touch.idx > ripe) return touch;
  const fs = formStates(env, tf, es, base, m, trendAt, ripe);
  const validAtRipe = formIds(env, tf).every((id) => fs[id as StateId] === 'met') && EXCLUSION_IDS.every((id) => fs[id as StateId] === 'unmet');
  if (!validAtRipe) return touch;
  const bar = env.views.get(tf)!.bars[ripe];
  return closesBeyond(bar, entry.price, es) ? { idx: ripe, price: bar.close, by: 'close' } : null;
}

/** LIB-07 ist Pflicht: Zeiteinheit aus `needsHigherTrend` (M15), und der Nutzer verlangt den H4-Trend dort (1208-A8) */
const needsH4 = (env: Env, tf: ContextTimeframe): boolean => LIB_PARAMS.needsHigherTrend.includes(tf) && (tf !== 'M15' || env.rules.libM15NeedsH4);

/** Form-Bedingungen der Auswahl: ein LIB-07, das nur Verstärkung ist, zählt nicht mit */
const formIds = (env: Env, tf: ContextTimeframe): string[] => (needsH4(env, tf) ? FORM_IDS : FORM_IDS.filter((id) => id !== 'LIB-07'));

type StateId = 'LIB-01' | 'LIB-02' | 'LIB-03' | 'LIB-04' | 'LIB-07' | 'LIB-12' | 'LIB-13' | 'LIB-14' | 'LIB-15' | 'LIB-16';

/**
 * Zustände der Bedingungen, an denen die Auswahl misst (`FORM_IDS`, `EXCLUSION_IDS`): `evaluate` und die leichte Messung (`lightOf`) lesen dieselben Werte,
 * also zählt `misses` in beiden gleich. Mit `upTo` zählt LIB-13 nur Schlüsse bis zu dieser Kerze (Urteil zum Schluss der Reife, `enterOf`).
 */
function formStates(env: Env, tf: ContextTimeframe, es: ZoneSide, base: LibBase, m: Measure, trendAt: TrendAt, upTo?: number): Record<StateId, CheckState> {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const { p1, p2 } = base;
  const { s, c } = m;
  const last = bars.length - 1;
  // Hat P2 noch keine zwei Kerzen rechts, ist es noch kein Fraktal: nicht messbar statt ☐
  const p2Pending = p2.idx + FRZ_PARAMS.neighbors > last;
  const shapeOk = fractalDone(bars, p1, es) && fractalDone(bars, p2, es) && outward(es, p2.price) > outward(es, p1.price) && c !== null;
  const wanted = es === 'resistance' ? 'down' : 'up';
  const broke = s && c ? breakOf(bars, c, p2, cs, s.p3.idx) : null;
  // Der Trend dreht nach zwei Schlüssen (TRD-17): gemessen mit den Kerzen bis zur Bestätigung von P3 (zwei Nachbarkerzen rechts)
  const confirmed = s ? Math.min(s.p3.idx + FRZ_PARAMS.neighbors, last) : 0;
  const swingsTo = s?.touch ? s.touch.idx : last;
  const h4 = env.trends.get('H4')?.dir ?? null;
  const higherState: CheckState = h4 === null ? U : flag(h4 === wanted);
  return {
    'LIB-01': p2Pending ? U : flag(shapeOk),
    'LIB-02': s ? flag(broke !== null && trendAt(confirmed) === wanted) : U,
    'LIB-03': s ? tri(wideMove(view.wide, p2, s.p3)) : U,
    'LIB-04': s ? flag(fractalDone(bars, s.p3, cs)) : U,
    // Nur M15 braucht die H4-Richtung; sonst ist die Bedingung nicht anwendbar und steht als ☑ (Verstärkung).
    // Verlangt der Nutzer sie auf M15 nicht (1208-A8), steht die gemessene Richtung als Verstärkung da
    'LIB-07': LIB_PARAMS.needsHigherTrend.includes(tf) ? higherState : 'met',
    'LIB-12': s ? flag(s.touch !== null) : U,
    'LIB-13': flag(closedBeyondP2(bars, p2, es, upTo)),
    'LIB-14': s ? flag((s.touch ? s.touch.idx : last) - s.p3.idx > LIB_PARAMS.maxBarsToTouch) : U,
    // bis zur Kerze P3 + Nachbarn kann nach P3 kein Fraktal fertig sein (es braucht die Nachbarn rechts): keine Schwungpunkte, ohne die Liste zu bauen
    'LIB-15': s ? flag(swingsTo - s.p3.idx > FRZ_PARAMS.neighbors && swingsAfter(bars, s.p3, cs, swingsTo).length > LIB_PARAMS.maxFractals) : U,
    'LIB-16': flag(!env.rules.libM15 && tf === 'M15'),
  };
}

function evaluate(env: Env, tf: ContextTimeframe, es: ZoneSide, base: LibBase, p3: LibPoint | null, harmonics: Harmonics, cyphers: Cyphers, trendAt: TrendAt): Candidate {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const { p1, p2 } = base;
  const m = measureOf(env, tf, es, base, p3, trendAt);
  const { s, target, entry, behind, c, enter } = m;
  const fs = formStates(env, tf, es, base, m, trendAt);
  const last = bars.length - 1;
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number, kind?: RuleKind) => checks.push(mk(id, state, value, kind));

  add('LIB-01', fs['LIB-01']);
  add('LIB-02', fs['LIB-02']);
  add('LIB-03', fs['LIB-03']);
  add('LIB-04', fs['LIB-04']);
  add('LIB-06', flag(LIB_PARAMS.timeframes.includes(tf)));
  add('LIB-07', fs['LIB-07'], undefined, needsH4(env, tf) ? 'required' : 'bonus');

  const upTo = s ? (s.touch?.idx ?? s.windowEnd) : null;
  const atr = upTo === null ? null : (view.atr[upTo] ?? null);
  const near = atr === null ? null : LIB_PARAMS.nearAtr * atr;
  const swings = s && upTo !== null ? swingsAfter(bars, s.p3, cs, upTo) : [];
  const inner = s ? innerLevels(swings, s.p3, es, cs) : [];
  add('LIB-08', s && near !== null ? flag(inner.some((level) => Math.abs(level - s.level786) <= near)) : U);
  add('LIB-09', cyphers && s && entry && near !== null ? cypherAtEntry(cyphers(), tf, tradeSideOf(es), entry.price, near) : U);
  add('LIB-10', s ? flag(threeChain(env, tf, s, harmonics)) : U);

  add('LIB-11', entry && entry.crv !== null ? flag(entry.crv >= LIB_PARAMS.minCrv) : U, entry?.crv ?? undefined);
  add('LIB-12', fs['LIB-12']);

  add('LIB-13', fs['LIB-13']);
  add('LIB-14', fs['LIB-14']);
  add('LIB-15', fs['LIB-15']);
  add('LIB-16', fs['LIB-16']);

  const drawings = s && target !== null && entry ? drawingsOf(bars, s, target, { idx: enter?.idx ?? s.touch?.idx ?? null, price: enter?.price ?? entry.price }) : [];
  const withDrawings = checks.map((k) => ({
    ...k,
    drawings: [...new Set(drawings.filter((z) => z.rules.includes(k.id)).map((z) => z.id))],
  }));

  const stateOf = (id: string) => checks.find((k) => k.id === id)!.state;
  const unmet = (id: string) => stateOf(id) === 'unmet';
  // Solange P3 kein fertiges Fraktal ist, kann die Wendebewegung noch weiterlaufen: LIB-02, LIB-03 und LIB-07 warten, im Aufbau
  const p3Done = s !== null && !unmet('LIB-04');
  const causesInvalid = (k: Check) =>
    (EXCLUSION_IDS.includes(k.id) && k.state === 'met') ||
    (k.id === 'LIB-01' && k.state === 'unmet') ||
    (p3Done && ['LIB-02', 'LIB-03', 'LIB-07'].includes(k.id) && k.kind !== 'bonus' && k.state === 'unmet');
  const invalidBy = checks.filter(causesInvalid).map((k) => k.id);
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (!p3Done || unmet('LIB-12')) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('LIB', withDrawings));

  const points: Candidate['points'] = { P1: anchorAt(bars, p1.idx, p1.price), P2: anchorAt(bars, p2.idx, p2.price) };
  if (c) points.C = anchorAt(bars, c.idx, c.price);
  if (s) {
    points.P3 = anchorAt(bars, s.p3.idx, s.p3.price);
    if (s.touch) points.K = anchorAt(bars, s.touch.idx, s.touch.level);
    // Einstieg (CYP-10 vergleicht ihn mit dem Cypher-Einstieg): nach der Berührung der Einstieg des Handels (Berührung oder Schluss der Reife, 1207-A7.1; ohne Einstieg
    // kein E, 1207-A7.3), davor die gewählte Kante an der letzten Kerze
    if (s.touch && enter) points.E = anchorAt(bars, enter.idx, enter.price);
    else if (!s.touch && entry) points.E = anchorAt(bars, last, entry.price);
  }
  const candidate: Candidate = { code: 'LIB', side: tradeSideOf(es), tf, points, checks: withDrawings, drawings, verdict, invalidBy };
  // Einstieg = gewählte Kante (E-2 a), Stop = P2 (Schluss darüber, LIB-13), ein festes Ziel = Fraktalzone von P3 (kein TP2, 1203-P1.10); ohne P3 fehlen Einstieg und Ziel.
  // Stand nach dem Einstieg: Einstiegskerze = Berührung, Not-SL mit der ATR der Kerze davor (Einstieg bei Berührung, 1203-P1.3); Berührung vor dem fertigen P3: Einstieg
  // am Schluss der Reife mit der ATR dieser Kerze, oder kein Einstieg (`enterOf`, 1207-A7.1)
  const entryPrice = s?.touch ? (enter?.price ?? null) : (entry?.price ?? null);
  // ohne gewählte Kante fehlt P3 (LIB-04); mit Kante, aber ohne Einstieg nach der Berührung lag der Schluss der Reife nicht jenseits der Kante (LIB-12)
  // 1214-A2.3.4: liegt das Ziel von beiden Kanten aus hinter dem Einstieg, gibt es weder Einstieg noch Ziel (kein Handel)
  let entryReason: { entry?: string } = {};
  if (behind) entryReason = {};
  else if (!entry) entryReason = { entry: 'LIB-04' };
  else if (entryPrice === null) entryReason = { entry: 'LIB-12' };
  let tp1Reason: { tp1?: string } = {};
  if (target === null) tp1Reason = { tp1: 'LIB-04' };
  else if (behind) tp1Reason = { tp1: 'targetBehind' };
  return withTrade(
    candidate,
    env,
    tf,
    { single: true, entry: entryPrice, stop: p2.price, tp1: behind ? null : target, reason: { ...entryReason, ...tp1Reason } },
    true,
    enter ? { entryIdx: enter.idx, fixed: true, entryBy: enter.by } : undefined,
  );
}

/** `entryAt`: Einstieg auf der Linie Z-LIB-06 (Kerze des Einstiegs, ohne Einstieg die Berührung; `idx` null ohne Berührung: an der letzten Kerze) */
function drawingsOf(bars: readonly FormationBar[], s: LibShape, target: number, entryAt: { idx: number | null; price: number }): Drawing[] {
  const lastTime = bars[bars.length - 1].time;
  const { p1, p2, p3, zone } = s;
  const side = tradeSideOf(s.es);
  const at = (idx: number, price: number): Anchor => ({ time: bars[idx].time, price });
  const reached = targetReachedAt(bars, s, target);
  const out: Drawing[] = [
    { id: 'Z-LIB-01', tool: 'zone', anchors: [at(p1.idx, zone.bottom), { time: lastTime, price: zone.top }], rules: ids('LIB', [12, 13]), side },
    { id: 'Z-LIB-02', tool: 'fib', anchors: [at(p2.idx, p2.price), at(p3.idx, p3.price)], levels: [LIB_PARAMS.entryLevel], rules: ids('LIB', [8, 12]), side },
    {
      id: 'Z-LIB-03',
      tool: 'fib',
      anchors: [at(p2.idx, p2.price), at(p3.idx, p3.price)],
      levels: [LIB_PARAMS.minCorrection, LIB_PARAMS.entryLevel, -LIB_PARAMS.targetExtension],
      rules: TRADE_RULES,
      side,
    },
    { id: 'Z-LIB-04', tool: 'label', anchors: [{ time: lastTime, price: target }], rules: TRADE_RULES, side, label: 'target' },
    { id: 'Z-LIB-05', tool: 'label', anchors: [{ time: lastTime, price: p2.price }], rules: ids('LIB', [13]), side, label: 'stop' },
    {
      id: 'Z-LIB-06',
      tool: 'trendline',
      anchors: [at(p3.idx, p3.price), { time: entryAt.idx !== null ? bars[entryAt.idx].time : lastTime, price: entryAt.price }, { time: lastTime, price: target }],
      rules: ids('LIB', [12]),
      side,
    },
  ];
  if (reached !== null) out.push({ id: 'Z-LIB-07', tool: 'marker', anchors: [at(reached, target)], rules: TRADE_RULES, side });
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('LIB', tf, LIB_CHECK_IDS, RULES);

const misses = (cand: Candidate): number =>
  cand.checks.filter((k) => (FORM_IDS.includes(k.id) && !(k.id === 'LIB-07' && k.kind === 'bonus') && k.state === 'unmet') || (EXCLUSION_IDS.includes(k.id) && k.state === 'met')).length;

/** Gartley und Bat aller geladenen Zeiteinheiten; eine Rechnung je Aufruf von `analyzeLib` */
const harmonicsOf = (ctx: FormationContext, t: number): Harmonics => {
  let cache: readonly Candidate[] | null = null;
  return () => (cache ??= [...analyzeGar(ctx, t), ...analyzeBat(ctx, t)].map((a) => a.candidate));
};

/** Cypher aller geladenen Zeiteinheiten; eine Rechnung je Aufruf von `analyzeLib` */
const cyphersOf = (ctx: FormationContext, t: number, harmonics?: Harmonics): (() => readonly Candidate[]) => {
  let cache: readonly Candidate[] | null = null;
  return () => (cache ??= analyzeCyp(ctx, t, harmonics?.()).map((a) => a.candidate));
};

export interface LibOptions {
  /** false: LIB-09 bleibt nicht messbar (die Cypher rechnet die Libra für CYP-10 ohne Rückweg); Vorgabe true */
  withCypher?: boolean;
  /** schon gerechnete Ergebnisse von Gartley und Bat (LIB-10) und der Cypher (LIB-09); ohne Angabe rechnet `analyzeLib` sie selbst */
  harmonics?: readonly Candidate[];
  cyphers?: readonly Candidate[];
}

/** Arbeitszähler für Tests (Arbeit statt Zeit): volle Messungen (`evaluate`) und leichte (`lightOf`) */
export const libWork = { evaluated: 0, light: 0 };

interface Sided {
  es: ZoneSide;
  pair: LibBase;
  p3: LibPoint | null;
}

const baseKey = ({ es, pair, p3 }: Sided): string => `${es}|${pair.p1.idx}|${pair.p2.idx}|${p3?.idx ?? ''}`;

const SIDES = ['resistance', 'support'] as const;

/** Laufende Extreme der Seite cs nach P2 in einer Reihe (`src`), gerechnet bis vor Kerze `upto`; `done[i]`: Fraktal von `records[i]` fertig, sobald es fertig sein kann */
interface EndsRun {
  src: readonly FormationBar[];
  upto: number;
  records: LibPoint[];
  done: (boolean | undefined)[];
}
const endsRuns = new WeakMap<FormationBar, Map<string, EndsRun>>();

/**
 * `endsOf(bars, p2, cs, (p) => fractalDone(bars, p, cs))`, aber je Reihe nur einmal gerechnet (1204-A2.5): die laufenden Extreme nach P2 hängen nur von den Kerzen bis
 * dahin ab, eine kürzere Ansicht derselben Reihe liest den vorderen Teil. Ein Fraktal ist fertig erst, wenn seine rechten Nachbarn da sind (vorher nie), danach immer
 * gleich (`probeFractal` liest dann dieselben Kerzen). Der Index der früheren Basen und jede Suche zu einem früheren Schluss fragten sonst jede Ansicht von vorn.
 * Gültig wie der Fraktal-Cache: dieselben Kerzenobjekte an der ersten und der letzten benutzten Stelle, sonst beginnt der Lauf neu.
 */
function endsAt(bars: readonly FormationBar[], p2: LibPoint, cs: ZoneSide): LibPoint[] {
  const n = bars.length;
  if (n === 0) return [];
  let byKey = endsRuns.get(bars[0]);
  if (!byKey) endsRuns.set(bars[0], (byKey = new Map()));
  const key = `${cs}|${p2.idx}|${p2.price}`;
  let run = byKey.get(key);
  const at = run ? Math.min(run.upto, n) - 1 : -1;
  if (run && at >= 0 && run.src[at] !== bars[at]) run = undefined;
  if (!run) byKey.set(key, (run = { src: bars, upto: p2.idx + 1, records: [], done: [] }));
  for (let k = run.upto; k < n; k++) {
    const price = wickEnd(bars[k], cs);
    const best = run.records[run.records.length - 1];
    if (best !== undefined && outward(cs, price) <= outward(cs, best.price)) continue;
    run.records.push({ idx: k, price });
  }
  if (run.upto < n) {
    run.upto = n;
    run.src = bars;
  }
  let m = run.records.length;
  while (m > 0 && run.records[m - 1].idx >= n) m--;
  const out: LibPoint[] = [];
  for (let i = 0; i < m; i++) {
    const r = run.records[i];
    // ohne die rechten Nachbarn in dieser Ansicht ist kein Fraktal fertig; mit ihnen gilt der einmal gemessene Stand
    if (r.idx + FRZ_PARAMS.neighbors >= n) continue;
    if (run.done[i] === undefined) run.done[i] = fractalDone(bars, r, cs);
    if (run.done[i]) out.push(r);
  }
  const best = m > 0 ? run.records[m - 1] : null;
  if (best !== null && !out.some((p) => p.idx === best.idx)) out.push(best);
  return out.slice(-LIB_PARAMS.maxEnds);
}

/** Basen (Paar P1/P2 mit je einem Ende P3) beider Seiten zu den Kerzen `bars`, in der Reihenfolge der Messung: Widerstand vor Unterstützung, jüngstes P2, jüngstes P3 zuerst */
function sidedBases(bars: readonly FormationBar[], pivots: readonly Pivot[]): Sided[] {
  const out: Sided[] = [];
  for (const es of SIDES) {
    const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
    for (const pair of pairsOf(pivots, es)) {
      const ends: (LibPoint | null)[] = endsAt(bars, pair.p2, cs).reverse();
      for (const p3 of ends.length > 0 ? ends : [null]) out.push({ es, pair, p3 });
    }
  }
  return out;
}

/** Kerzen, an denen sich die Basen ändern: ein Fraktal wird fertig (Kerze des Fraktals + Nachbarn), auf beiden Seiten */
/** Wendepunkte kommen oder gehen (Spannen des Trendzugs) oder ein Fraktal wird fertig (P3, LIB-01) */
const changeTimesOf = (bars: readonly FormationBar[], trend: TrendModel | undefined): number[] => [
  ...SIDES.flatMap((side) => fractalIndices(bars, side).map((i) => i + FRZ_PARAMS.neighbors)),
  ...(trend?.spans ?? []).flatMap((sp) => [sp.from, sp.to]).filter((k) => Number.isFinite(k)),
];

/** Index der früheren Basen je Kontext */
const indexOf = new WeakMap<FormationContext, Map<ContextTimeframe, { index: ReturnType<typeof earlierIndexOf<Sided>>; holder: { trend: TrendModel | undefined } }>>();

/** Zu einem leichten Kandidaten: Umgebung, Basis und der volle Kandidat (erst bei Bedarf gerechnet); nur für den Test von `compare` (1214-A14.6) dazu exportiert */
export const lazy = new WeakMap<Candidate, { env: Env; tf: ContextTimeframe; base: Sided; main: boolean; full?: Candidate; misses?: number }>();

const trendAtOf = (env: Env, tf: ContextTimeframe) => (idx: number) => formationTrendDir(env.views.get(tf)!, idx);

/** Wie `misses`, auch für einen leichten Kandidaten (aus `formStates`, ohne ihn voll zu rechnen) */
function missesOf(c: Candidate): number {
  const l = lazy.get(c);
  if (!l) return misses(c);
  if (l.misses === undefined) {
    const { es, pair, p3 } = l.base;
    const trendAt = trendAtOf(l.env, l.tf);
    const fs = formStates(l.env, l.tf, es, pair, measureOf(l.env, l.tf, es, pair, p3, trendAt), trendAt);
    l.misses = formIds(l.env, l.tf).filter((id) => fs[id as StateId] === 'unmet').length + EXCLUSION_IDS.filter((id) => fs[id as StateId] === 'met').length;
  }
  return l.misses;
}

/**
 * Leichter Kandidat einer Basis: Punkte P1 bis P3, Einstieg des Handels (`enterOf`), Stop (P2), das eine Ziel und der Stand, so wie `evaluate` sie rechnet; ohne Prüfungen,
 * Zeichnungen und SIG-Zeilen. Die Auswahl rechnet mit den leichten (der Handel ist derselbe, `misses` zählt dieselben Zustände), der gezeigte wird voll gerechnet (`fullOf`).
 * Mit `windowStart` (frühere Basis, 1203-P1.5 b): `null`, wenn der Einstieg fehlt oder nicht im Verlaufsfenster oder nicht vor der letzten Kerze liegt.
 */
function lightOf(env: Env, tf: ContextTimeframe, base: Sided, main: boolean, windowStart?: number): Candidate | null {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const { es, pair, p3 } = base;
  const m = measureOf(env, tf, es, pair, p3, trendAtOf(env, tf));
  const touch = m.s?.touch ?? null;
  const enter = m.enter;
  if (windowStart !== undefined && (enter === null || enter.idx >= bars.length - 1 || bars[enter.idx].time < windowStart)) return null;
  // 1214-A2.3.4 (wie TDF, 1214-A2.1): ohne Ziel auf der Gewinnseite ist die Basis mit der Berührung verbraucht; sie zeigt sich einmal, zum Schluss dieser Kerze
  if (m.behind && touch && touch.idx < bars.length - 1) return null;
  libWork.light++;
  const side = tradeSideOf(es);
  const points: Candidate['points'] = { P1: anchorAt(bars, pair.p1.idx, pair.p1.price), P2: anchorAt(bars, pair.p2.idx, pair.p2.price) };
  if (m.s) points.P3 = anchorAt(bars, m.s.p3.idx, m.s.p3.price);
  if (touch) points.K = anchorAt(bars, touch.idx, touch.level);
  const c: Candidate = { code: 'LIB', side, tf, points, checks: [], drawings: [], verdict: 'invalid' };
  if (m.behind && touch) c.trade = { entry: null, stop: pair.p2.price, emergencyStop: null, tp1: null, reason: { tp1: 'targetBehind' }, single: true };
  // Einstieg wie in `withTrade` (1214-A2.8, A2.2.1, A2.3.1): Tor mit Spread, bei CRV unter 1 die Umkehrkerze der tieferen Zeiteinheit
  if (enter && m.target !== null) {
    const o = openEntry(env, tf, side, { idx: enter.idx, by: enter.by, entry: enter.price, stop: pair.p2.price, tp1: m.target, second: true });
    const atrAt = (idx: number, by: 'touch' | 'close') => view.atr[idx - (by === 'close' ? 0 : 1)] ?? null;
    if (!o.open) {
      // ohne Handel: eine frühere Basis zählt nicht; eine heutige zeigt sich bis zu der Kerze, mit der sie verbraucht ist (Einstiegskerze, bei CRV unter 1 das Ende des Fensters)
      if (windowStart !== undefined || (o.block.endIdx !== undefined && o.block.endIdx < bars.length - 1)) return null;
      c.trade = {
        entry: o.block.by === 'noRisk' ? null : enter.price,
        stop: pair.p2.price,
        emergencyStop: emergencyStopOf(pair.p2.price, side, atrAt(enter.idx, enter.by)),
        tp1: m.target,
        reason: o.block.by === 'noRisk' ? { entry: 'noRisk' } : {},
        single: true,
        blocked: o.block,
      };
    } else {
      // zweiter Einstieg in der letzten Kerze: eine frühere Basis zählt erst mit einem Einstieg davor
      if (windowStart !== undefined && o.idx >= bars.length - 1) return null;
      const emergencyStop = emergencyStopOf(o.stop, side, atrAt(o.idx, o.by));
      const status = tradeStatusOf({ bars, entryIdx: o.idx, side, entry: o.entry, stop: o.stop, emergencyStop, fixed: { tp1: m.target } });
      c.trade = { entry: o.entry, stop: o.stop, emergencyStop, tp1: m.target, reason: {}, status, entryIdx: o.idx, single: true, ...(o.reversal ? { reversal: o.reversal } : {}) };
    }
  }
  lazy.set(c, { env, tf, base, main });
  return c;
}

/**
 * 1210-A16.1: dieselbe Basis (P1, P2, P3) in der Umgebung `env` der Einstiegskerze. LIB-09 und LIB-10 lesen die Suchen von Cypher, Gartley und Bat zu diesem Schluss,
 * wie die Suche damals; ohne Zonen (nur Urteil) und ohne diese Reihen (`options` der Aufrufer) bleiben sie weg: beide sind Verstärkungen
 */
function atEntryOf(c: Candidate, env: Env, ctx: FormationContext, rows: { harmonics: boolean; cyphers: boolean }): Candidate | null {
  const l = lazy.get(c);
  if (!l) return null;
  const { es, pair, p3 } = l.base;
  const bars = env.views.get(l.tf)?.bars;
  if (!bars || pair.p2.idx >= bars.length || (p3 && p3.idx >= bars.length)) return null;
  const full = !env.withZones;
  libWork.evaluated++;
  const harmonics: Harmonics = full && rows.harmonics ? harmonicsOf(ctx, env.t) : () => [];
  return evaluate(env, l.tf, es, pair, p3, harmonics, full && rows.cyphers ? cyphersOf(ctx, env.t, harmonics) : null, trendAtOf(env, l.tf));
}

/** Der volle Kandidat zu einem leichten; nur die Messung der aktuellen Kerze rechnet LIB-09 und LIB-10 (Cypher, Gartley, Bat), ein früherer Schluss braucht sie nicht */
function fullOf(c: Candidate, harmonics: Harmonics, cyphers: Cyphers): Candidate {
  const l = lazy.get(c);
  if (!l) return c;
  if (!l.full) {
    libWork.evaluated++;
    const { es, pair, p3 } = l.base;
    l.full = evaluate(l.env, l.tf, es, pair, p3, l.main ? harmonics : () => [], l.main ? cyphers : null, trendAtOf(l.env, l.tf));
  }
  return l.full;
}

/**
 * 1214-A2.3.4 (wie TDF, 1214-A2.1): eine berührte Basis ohne Ziel auf der Gewinnseite (kein Handel) steht bei gleicher Zahl verletzter Bedingungen hinter den übrigen.
 * Sonst könnte zum Schluss ihrer Berührung sie gezeigt werden statt eines Handels, der in derselben Kerze eingeht, und die Regel B verbärge diesen Handel für immer.
 */
export const noTradeOf = (c: Candidate): number => ((c.trade?.reason.tp1 === 'targetBehind' && c.points.K) || (c.trade?.blocked && !c.trade.blocked.wait) ? 1 : 0);

/** Nur für den Test dazu exportiert (1214-A14.6), das Verhalten ist unverändert. Reihenfolge unter den heutigen Basen: die wenigsten verletzten Form-Bedingungen, bei Gleichstand die mit Handel (`noTradeOf`), dann das jüngste Ende (P3, sonst P2); bei völligem Gleichstand die zuerst gemessene */
export const compare = (a: Candidate, b: Candidate): number => {
  const recent = (c: Candidate) => lazy.get(c)!.base.p3?.idx ?? lazy.get(c)!.base.pair.p2.idx;
  return missesOf(a) - missesOf(b) || noTradeOf(a) - noTradeOf(b) || recent(b) - recent(a);
};

/**
 * Misst die Basen einer Zeiteinheit (leicht, `lightOf`): die heutigen und die früheren im Verlaufsfenster (1203-P1.5 b). Eine frühere Basis zählt nur mit einem
 * Handel, dessen Einstieg im Fenster und vor der letzten Kerze liegt; P1, P2, P3 und die Einstiegskerze liegen ab der Reife von P3 fest.
 */
function measure(ctx: FormationContext, env: Env, tf: ContextTimeframe, at: number, main: boolean): { recent: Candidate[]; earlier: Candidate[] } {
  const bars = env.views.get(tf)!.bars;
  const bases = sidedBases(bars, env.trends.get(tf)?.pivots ?? []);
  // ohne `windowStart` `null` nur für eine berührte Basis, deren Ziel hinter dem Einstieg lag, nach der Berührung (1214-A2.3.4)
  const recent = bases.flatMap((b) => lightOf(env, tf, b, main) ?? []);
  if (bars.length === 0) return { recent, earlier: [] };
  const windowStart = historyStart(tf, at);
  let byTf = indexOf.get(ctx);
  if (!byTf) indexOf.set(ctx, (byTf = new Map()));
  let entry = byTf.get(tf);
  if (!entry) {
    const holder: { trend: TrendModel | undefined } = { trend: undefined };
    const sweep = pivotsSweep();
    const index = earlierIndexOf<Sided>(ctx, {
      form: 'LIB',
      keyOf: baseKey,
      // nur Basen mit P3: ohne P3 gibt es keine Berührung, also nie einen Handel, und `lightOf` liefert für eine frühere Basis `null` (1204-A2.5)
      basesAt: (all, k) => sidedBases(all.slice(0, k + 1), sweep(holder.trend, k)).filter((b) => b.p3 !== null),
      changeTimes: (all) => changeTimesOf(all, holder.trend),
    });
    byTf.set(tf, (entry = { index, holder }));
  }
  entry.holder.trend = env.trends.get(tf);
  const index = entry.index;
  const earlier: Candidate[] = [];
  for (const b of index({ tf, bars, windowStart, current: new Set(bases.map(baseKey)) })) {
    const c = lightOf(env, tf, b, main, windowStart);
    if (c) earlier.push(c);
  }
  return { recent, earlier };
}

/**
 * Sucht je geladener Zeiteinheit (hoch → tief) und Seite Paar P1/P2 und P3; es gilt die gemeinsame Auswahl (`tradeSearchOf`): ein laufender Handel vor den Basen der
 * letzten Kerze, sonst der Kandidat mit den wenigsten verletzten Form-Bedingungen, bei Gleichstand der jüngste
 */
export function analyzeLib(ctx: FormationContext, t: number, options: LibOptions = {}): LibAnalysis[] {
  const tfs = ctx.timeframes();
  const base = tfs.length > 0 ? buildEnv(ctx, t, tfs[0]) : null;
  if (!base) return [];
  const { harmonics: knownHarmonics, cyphers: knownCyphers } = options;
  const harmonics = knownHarmonics ? () => knownHarmonics : harmonicsOf(ctx, t);
  const cypherResults = knownCyphers ? () => knownCyphers : cyphersOf(ctx, t);
  const cyphers = options.withCypher === false ? null : cypherResults;
  const search = tradeSearchOf(ctx, {
    form: 'LIB',
    points: LIB_IDENTITY,
    compare,
    misses: missesOf,
    measure: (env, tf, at) => measure(ctx, env, tf, at, at === t),
    finalize: (c) => fullOf(c, harmonics, cyphers),
    // für die Cypher (CYP-10, `withCypher: false`) zählen LIB-09 und LIB-10 nicht
    variant: options.withCypher === false ? 'ohne Cypher' : '',
    atEntry: (c, env) => atEntryOf(c, env, ctx, { harmonics: options.withCypher !== false, cyphers: options.withCypher !== false }),
  });
  return tfs.map((tf) => ({ tf, candidate: search.shownAt(envFor(base, ctx, t, tf), tf, t) ?? empty(tf) }));
}

/**
 * Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen oder stimmt die Reihenfolge nicht, sind die Prüfungen
 * nicht messbar. `harmonics` ersetzt die gemessenen Ergebnisse von Gartley und Bat (LIB-10), `cyphers` die der Cypher (LIB-09).
 */
export function checkLibCandidate(ctx: FormationContext, t: number, input: LibPointsInput, harmonics?: readonly Candidate[], cyphers?: readonly Candidate[]): Candidate {
  const env = buildEnv(ctx, t, input.tf);
  const bars = env?.views.get(input.tf)?.bars;
  if (!env || !bars) return empty(input.tf);
  const idxOf = (a: Anchor) => bars.findIndex((b) => b.time === a.time);
  const [i1, i2] = [idxOf(input.p1), idxOf(input.p2)];
  const i3 = input.p3 ? idxOf(input.p3) : undefined;
  if (!(i1 >= 0 && i2 > i1 && i3 !== -1 && (i3 === undefined || i3 > i2))) return empty(input.tf);
  const es: ZoneSide = (input.p3 ? input.p3.price < input.p2.price : input.p2.price > input.p1.price) ? 'resistance' : 'support';
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const pair: LibBase = { p1: { idx: i1, price: input.p1.price }, p2: { idx: i2, price: input.p2.price } };
  const p3: LibPoint | null = input.p3 && i3 !== undefined ? { idx: i3, price: input.p3.price } : (endsOf(bars, pair.p2, cs, (p) => fractalDone(bars, p, cs)).pop() ?? null);
  const trendAt = (idx: number) => trendDirUpTo(env, input.tf, idx);
  return evaluate(env, input.tf, es, pair, p3, harmonics ? () => harmonics : harmonicsOf(ctx, t), cyphers ? () => cyphers : cyphersOf(ctx, t), trendAt);
}

