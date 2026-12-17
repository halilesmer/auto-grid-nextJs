/**
 * AB=CD (ABCD): Prüfung je Bedingungs-ID und Zeichnungen Z-ABCD-01 bis Z-ABCD-10.
 * `analyzeAbcd` sucht je geladener Zeiteinheit die letzten Punkte A, B, C aus den Wendepunkten und misst D;
 * `checkAbcdCandidate` prüft eigene Punkte, auch wenn sie keine Formation ergeben (Zeichnung und ☐ gibt es trotzdem).
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (ABCD-03, ABCD-07, ABCD-08, ABCD-21 bis ABCD-26) heißt ☑
 * „liegt vor“, bei Ausschlüssen also „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“.
 * Die Art von ABCD-19 und ABCD-20 hängt von anderen Bedingungen ab und steht im Feld `kind` des Ergebnisses.
 */
import type { FormationContext } from './context';
import { closesBeyond, countTests, outward, probeFractal, wickEnd, type Rect, type ZoneSide } from './frz';
import {
  depthOk,
  dReached,
  entryIdxOf,
  extensionPrice,
  extremeAfter,
  gapToRect,
  innerLevels,
  selectOrder,
  shapeOf,
  shortfall,
  timeframeExcluded,
  trendBreaksC,
  type AbcdPoint,
  type AbcdPoints,
  type AbcdStage,
  type AbcdShape,
} from './abcd';
import { levelPrice, legLength, type FibLeg } from './fib';
import { wideAgainst } from './f2618';
import { ABCD_PARAMS, BAT_PARAMS, CONTEXT_TIMEFRAMES, FRZ_PARAMS, GAR_PARAMS, HARMONIC_PARAMS, type CandleTimeframe, type ContextTimeframe } from './params';
import { emergencyStopOf, entryGate, fibPrice, strongZoneAt, targetEnd } from './trade';
import { tradeStatusOf } from './tradeStatus';
import { abcdTrade, withTrade, type TradeInput } from './tradeApply';
import type { TradeStatus } from './tradeStatus';
import { legDir, type TrendModel } from './trd';
import { abcdIsCdt } from './cdt';
import { evaluate as evaluateBat } from './batChecks';
import { evaluate as evaluateGar } from './garChecks';
import { buildEnv, buildEnvWithoutZones, dirSide, envFor, higherTrendTf, lowerTfOf, neighborTf, touches, type Env } from './reasons';
import { reversalAt } from './reversal';
import { earlyReversalOf, type EarlyReversal } from './earlyReversal';
import { reentryOf, reentryWindowOpen } from './reentry';
import { enteredTrade, entryInHistory, finishedBefore, hiddenOf, historyStart, noteTrade, pointsKey as shownPointsKey, recordShown, shownKeysOf, tradeAtOf, tradeKey, tradeLedgerOf, type LedgerTrade } from './shownTrade';
import { cLegOf, lowerAbcdAt, lowerCandleAt, noPeakDivergence } from './cLeg';
import { exemptFor, settle } from './settle';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { levelXA, ordered, pipOf, shapeOfX, SIG38_WAIT } from './xabcd';
import { divergenceOf, engulfAt, engulfZones, rsiExtreme, zoneSideOf } from './sig';
import { TRADE_RULES, type Trade, type Anchor, type Candidate, type Check, type CheckState, type Drawing, type FormationBar, type RuleKind, type RuleStatus, type Verdict } from './types';

const N = FRZ_PARAMS.neighbors;

/** Arbeitszähler der AB=CD-Suche (Arbeitsgrenze im Test, nicht Zeit): `full` = volle Kandidatenmessungen (`evaluateFull`) */
export const abcdWork = { full: 0 };

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'ABCD-01': ['required', 'confirmed'],
  'ABCD-02': ['required', 'assumption'],
  'ABCD-03': ['required', 'confirmed'],
  'ABCD-04': ['required', 'confirmed'],
  'ABCD-05': ['required', 'secondary'],
  'ABCD-06': ['required', 'confirmed'],
  'ABCD-07': ['required', 'confirmed'],
  'ABCD-08': ['required', 'assumption'],
  'ABCD-09': ['bonus', 'secondary'],
  'ABCD-10': ['required', 'confirmed'],
  'ABCD-11': ['required', 'assumption'],
  'ABCD-12': ['bonus', 'confirmed'],
  'ABCD-13': ['bonus', 'confirmed'],
  'ABCD-14': ['bonus', 'confirmed'],
  'ABCD-15': ['bonus', 'confirmed'],
  'ABCD-16': ['bonus', 'confirmed'],
  'ABCD-17': ['bonus', 'confirmed'],
  'ABCD-18': ['bonus', 'assumption'],
  'ABCD-19': ['bonus', 'confirmed'],
  'ABCD-20': ['bonus', 'confirmed'],
  'ABCD-21': ['exclusion', 'confirmed'],
  'ABCD-22': ['exclusion', 'confirmed'],
  'ABCD-23': ['exclusion', 'assumption'],
  'ABCD-24': ['exclusion', 'confirmed'],
  'ABCD-25': ['exclusion', 'confirmed'],
  'ABCD-26': ['exclusion', 'assumption'],
  'ABCD-27': ['exclusion', 'assumption'],
  'ABCD-28': ['bonus', 'assumption'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const ABCD_CHECK_IDS: readonly string[] = Object.keys(RULES);

/**
 * ABCD-29 (Perfect AB=CD, 1208-A8, Annahme) steht nicht in `ABCD_CHECK_IDS`: die Zeile gibt es nur, wenn die Einstellung sie verlangt und das
 * AB=CD perfect ist. Sie ist reine Verstärkung; mit der Voreinstellung ändert sich keine Ausgabe.
 */
const perfectCheck = (): Check => ({ id: 'ABCD-29', kind: 'bonus', status: 'assumption', state: 'met', drawings: [] });

/**
 * ABCD-30 (Uzayan AB=CD, 1208-A8, Annahme): die Zeile gibt es nur am verlängerten AB=CD, Wert = Stufe (1,382 oder 1,618). Nur Auskunft
 * (`info`): sie zählt nicht in die Punkte. Wie ABCD-29 nicht in `ABCD_CHECK_IDS`.
 */
const extendedCheck = (stage: AbcdStage): Check => ({ id: 'ABCD-30', kind: 'bonus', status: 'assumption', state: 'met', value: stage.ratio, info: true, drawings: [] });

/** Zweites Level der D-Zone, wenn keines nahe Level 1 liegt: die −0,272-Extension; beim verlängerten AB=CD nur das Toleranzband vor dem Level */
function zoneFallback(s: AbcdShape): number {
  if (!s.stage) return extensionPrice(s, ABCD_PARAMS.minExtension);
  return s.level1 - (s.es === 'resistance' ? 1 : -1) * ABCD_PARAMS.tolerance * s.len;
}

/**
 * Verlängertes AB=CD: D (äußerster Docht seit C) kann älter sein als die Einstiegskerze (Docht der auslösenden Kerze). Der Stand beginnt dann mit
 * diesem D, sonst zählte er eine andere TP1 als die gezeigte. Am Level 1 ist es stets die Einstiegskerze selbst: keine Angabe.
 */
const statusExtreme = (bars: readonly FormationBar[], s: AbcdShape, entryIdx: number): { extreme?: number } => {
  const d = s.stage ? extremeAfter(bars, s.c.idx, s.es, entryIdx) : null;
  return d ? { extreme: d.price } : {};
};

/** Schlüssel eines Tripels samt Stufe für die Merker je Kontext */
const tripleKey = (tf: ContextTimeframe, bars: readonly FormationBar[], p: AbcdPoints) =>
  `${tf}|${bars[p.a.idx].time}|${bars[p.b.idx].time}|${bars[p.c.idx].time}|${p.c.price}|${p.stage?.ratio ?? 1}`;

/**
 * Perfect: C liegt bei 0,618 von AB, dann fällt BC × 1,618 auf das Level 1. Gemessen am D-Ziel (1212-A16.1): |Level 1 − (C ± 1,618 × BC)| höchstens
 * „nahe“ wie ABCD-28; das erreichte D zählt nicht. Die ATR ist die am D (wie ABCD-28), nach dem Erreichen von Level 1 eingefroren an dem D bis zur
 * ersten Kerze dort: spätere Kerzen ändern das Ergebnis eines Handels nicht. Ohne ATR nicht perfect.
 */
function isPerfect(view: NonNullable<ReturnType<Env['views']['get']>>, p: AbcdPoints): boolean {
  const { bars } = view;
  const s = shapeOf(bars, p);
  const k1 = entryIdxOf(bars, s);
  const d = k1 === null ? s.d : shapeOf(bars, p, undefined, k1).d;
  const atr = view.atr[d ? d.idx : bars.length - 1] ?? null;
  const target = p.c.price + ABCD_PARAMS.bcInversion[0] * (p.b.price - p.c.price);
  return atr !== null && Math.abs(s.level1 - target) <= ABCD_PARAMS.nearAtr * atr;
}

export interface AbcdPointsInput {
  tf: ContextTimeframe;
  /** Dochtspitzen: Öffnungszeit der Kerze und Preis */
  a: Anchor;
  b: Anchor;
  c: Anchor;
  /** Ohne Angabe: der äußerste Docht seit C */
  d?: Anchor;
}

export interface AbcdAnalysis {
  tf: ContextTimeframe;
  candidate: Candidate;
  /**
   * Nur wenn ein laufender Handel Vorrang hat (1122-A1.3): der Kandidat, den die Punktwahl ohne Vorrang gezeigt hätte.
   * Er ist verdeckt, solange der laufende Handel dauert (Messung im Verlaufsscan, keine Anzeige).
   */
  displaced?: Candidate;
}

const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? 'unmeasurable' : flag(v));
const U: CheckState = 'unmeasurable';

const mk = (id: string, state: CheckState, value?: number, kind?: RuleKind): Check => {
  const [defaultKind, status] = RULES[id];
  return { id, kind: kind ?? defaultKind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

interface NearZone {
  rect: Rect;
  tf: ContextTimeframe;
  /** Tests der Fraktalzone vor der D-Kerze (ohne D selbst); Engulf-Zonen haben keine Zählung */
  testsBeforeD: number;
}

/**
 * Zonen am Level 1 des Tripels (Ort des D, ABCD-10/13): Fraktal- und Engulf-Zonen der Handelsseite im Abstand `near`, die nicht erst das D selbst bildet
 * (Zirkelschluss). Eine Quelle für ABCD-13 und die Ausnahme des ersten Tests bei ABCD-27.
 */
function nearZonesOf(frz: Env['frz'], bars: readonly FormationBar[], view: NonNullable<ReturnType<Env['views']['get']>>, s: AbcdShape, near: number | null, tf: ContextTimeframe): NearZone[] {
  const { side, d } = s;
  const tradeZone = zoneSideOf(side);
  const out: NearZone[] = [];
  const dTime = d ? bars[d.idx].time : Infinity;
  const testsBefore = (z: { rect: Rect; fractalTimes: number[] }): number => {
    if (!d) return 0;
    const lastFractal = Math.max(...z.fractalTimes.map((ft) => bars.findIndex((b) => b.time === ft)));
    return countTests(bars, tradeZone, z.rect, lastFractal + N + 1, d.idx - 1, () => false, []);
  };
  if (near === null) return out;
  for (const z of [...frz.zones, ...frz.reversed]) {
    const formedByD = z.fractalTimes.every((ft) => ft >= dTime);
    if (z.side === tradeZone && !formedByD && gapToRect(z.rect, s.level1) <= near) out.push({ rect: z.rect, tf: z.tf, testsBeforeD: testsBefore(z) });
  }
  for (const z of engulfZones(bars, view.wide)) {
    const formedByD = d !== null && z.idx >= d.idx;
    if (z.holds && z.side === side && !formedByD && gapToRect(z.rect, s.level1) <= near) out.push({ rect: z.rect, tf, testsBeforeD: 0 });
  }
  return out;
}

/**
 * ABCD-27 (SIG-38): am Einstieg an Level 1 (RSI-Weg, Kerze k1 = letzte Kerze von `E`) eine volumenstarke Kerze gegen den Trade an der Berührung (k1 oder die Kerze davor,
 * wie 2618-10). Ausnahme: der erste Test der Zone am D (ABCD-13 ☑). Der Umkehrweg ist nicht betroffen: seine letzte Kerze ist die Umkehrkerze in Trade-Richtung.
 * Die Zonen werden nur gebaut, wenn die Kerze auffällt.
 */
function sig38At(E: Env, zonesOf: () => Env | null, s: AbcdShape, near: number | null, rsiPath: boolean): boolean {
  const { tf } = E;
  const view = E.views.get(tf)!;
  const last = view.bars.length - 1;
  if (!rsiPath || !dReached(s) || entryIdxOf(view.bars, s) !== last || wideAgainst(E, tf, { es: s.es }, last) !== true) return false;
  const ZE = zonesOf();
  const zones = nearZonesOf(ZE ? ZE.frz : { zones: [], reversed: [] }, view.bars, view, s, near, tf);
  return !(zones.length > 0 && zones.every((z) => z.testsBeforeD === 0));
}

/** Urteil „nicht ungültig“ von Gartley und Bat je Umgebung und Form (Code + Form als Schlüssel): Level-Umfeld und Stop-Anker am Einstieg fragen dieselbe Form oft zweimal */
const harmonicHolds = new WeakMap<Env, Map<string, boolean>>();

/**
 * ABCD-16: Gartley oder Bat auf denselben A, B, C (X = Wendepunkt vor A), nicht ungültig, mit D-Ziel in der Zone Z-ABCD-04.
 * Toleranz der Zone: HARMONIC_PARAMS.touchPips (wie GAR-05). Gartley-D-Ziel: 0.786 von X → A (GAR-07);
 * Bat-D-Ziel: 0.886 von X → A (BAT-07). Ohne X nicht messbar.
 */
function harmonicD(env: Env, p: AbcdPoints, dInput: AbcdPoint | undefined, pip: number, zoneOf: () => [number, number]): CheckState {
  const { tf } = env;
  const { pivots } = env.trends.get(tf)!;
  const bars = env.views.get(tf)!.bars;
  const at = pivots.findIndex((q) => q.idx === p.a.idx);
  const x = at > 0 ? pivots[at - 1] : null;
  if (!x) return U;
  const s = shapeOfX(bars, { x: { idx: x.idx, price: x.price }, a: p.a, b: p.b, c: p.c }, dInput);
  if (!ordered(s)) return 'unmet';
  const zone = zoneOf();
  const tol = HARMONIC_PARAMS.touchPips * pip;
  const inZone = (price: number) => price >= zone[0] - tol && price <= zone[1] + tol;
  const gartley = inZone(levelXA(s, GAR_PARAMS.dAtX.level));
  const bat = inZone(levelXA(s, BAT_PARAMS.dLevel));
  let memo = harmonicHolds.get(env);
  if (!memo) harmonicHolds.set(env, (memo = new Map()));
  const known = memo;
  const holds = (hit: boolean, code: 'GAR' | 'BAT', evaluate: typeof evaluateGar) => {
    if (!hit) return false;
    const key = `${code}|${pip}|${JSON.stringify(s)}`;
    let ok = known.get(key);
    if (ok === undefined) known.set(key, (ok = evaluate(env, tf, s, pip).verdict !== 'invalid'));
    return ok;
  };
  return flag(holds(gartley, 'GAR', evaluateGar) || holds(bat, 'BAT', evaluateBat));
}

/** X der harmonischen Formation auf denselben A, B, C: der Wendepunkt vor A; null, wenn es keinen gibt */
function harmonicXOf(env: Env, p: AbcdPoints): number | null {
  const { pivots } = env.trends.get(env.tf)!;
  const at = pivots.findIndex((q) => q.idx === p.a.idx);
  return at > 0 ? pivots[at - 1].price : null;
}

/** Großes AB=CD-Ziel: Versatz A − X und Aktivierungspreis A */
interface BigTarget {
  offset: number;
  activation: number;
}

/** Stellt die Umgebung zum Zeitpunkt der Einstiegskerze her; der Aufrufer wertet dort das große Ziel aus */
type AtEntry = ((entryTime: number) => Env | null) & { ctx?: FormationContext; tf?: ContextTimeframe };

export function evaluate(env: Env, p: AbcdPoints, dInput: AbcdPoint | undefined, pip: number, atEntry?: AtEntry): Candidate {
  return evaluateFull(env, p, dInput, pip, atEntry).candidate;
}

/**
 * Umfeld von Level 1: Nähe (ABCD_PARAMS.nearAtr × ATR am D bzw. an der letzten Kerze), innere Level (ABCD-09), zweite Level (ABCD-15) und
 * harmonisches D (ABCD-16) im Band zwischen Level 1 und dem nächsten zweiten Level. Gemeinsam für die Prüfung und die Rechnung am Einstieg.
 */
function levelContextOf(env: Env, p: AbcdPoints, s: AbcdShape, dInput: AbcdPoint | undefined, pip: number) {
  const { tf } = env;
  const view = env.views.get(tf)!;
  const last = view.bars.length - 1;
  const atr = view.atr[s.d ? s.d.idx : last] ?? null;
  const near = atr !== null ? ABCD_PARAMS.nearAtr * atr : null;
  const inner = innerLevels(env.trends.get(tf)!, s);
  const isNear = (level: number) => near !== null && Math.abs(level - s.level1) <= near;
  // zweites Level nahe Level 1 (ABCD-15): −0.272 von A → B, 0.618 einer größeren Gegenbewegung, innere Bewegung
  let second: number[] | undefined;
  const secondLevels = (): number[] => {
    if (second) return second;
    const higherTf = neighborTf(env, tf, -1);
    const bigLegs: FibLeg[] = [...env.fibs.get(tf)!.legs, ...(higherTf ? (env.fibs.get(higherTf)?.legs ?? []) : [])].filter(
      (leg) => (leg.dir === 'up') !== (s.es === 'resistance') && legLength(leg) > s.len,
    );
    return (second = [extensionPrice(s, ABCD_PARAMS.minExtension), ...bigLegs.map((leg) => levelPrice(leg, ABCD_PARAMS.confluenceLevel)), ...inner]);
  };
  let zoneMemo: [number, number] | undefined;
  const zone = (): [number, number] => {
    if (zoneMemo) return zoneMemo;
    const zonePrices = [s.level1, secondLevels().find(isNear) ?? zoneFallback(s)];
    return (zoneMemo = [Math.min(...zonePrices), Math.max(...zonePrices)]);
  };
  const harmonic: CheckState = near === null ? U : harmonicD(env, p, dInput, pip, zone);
  return { near, inner, isNear, secondLevels, zone, harmonic };
}

/** Stop eingefroren (HDL-14): `from` der Kerze, die Level 1 (mit Toleranz) zuerst erreicht; Divergenz und Harmonik gelten an dieser Kerze. Nur bei erreichtem D. */
function frozenAt(env: Env, p: AbcdPoints, s: AbcdShape, near: number | null, zone: () => [number, number], pip: number): { idx: number; from: AbcdPoint } {
  const bars = env.views.get(env.tf)!.bars;
  const k = entryIdxOf(bars, s)!;
  const dk: AbcdPoint = { idx: k, price: wickEnd(bars[k], s.es) };
  const divK = divergenceOf(env.trends.get(env.tf)!, s.es, s.b.idx, k);
  const divHolds = !!divK && divK.a.wave !== null && divK.b.wave !== null && divK.tie;
  const harmonicK = !divHolds && near !== null && harmonicD(env, p, dk, pip, zone) === 'met';
  return { idx: k, from: divHolds || harmonicK ? s.a : s.c };
}

/** 1114-A4.3: großes AB=CD-Ziel nur bei harmonischem D mit bekanntem X; Versatz = A − X (Kauf: nach oben, Verkauf: nach unten) */
function bigTargetOf(env: Env, p: AbcdPoints, s: AbcdShape, harmonic: CheckState): BigTarget | null {
  const xPrice = harmonic === 'met' ? harmonicXOf(env, p) : null;
  return xPrice === null ? null : { offset: s.a.price - xPrice, activation: s.a.price };
}

/**
 * Rechnung in der Einstiegsumgebung: großes Ziel und Stop-Anker, wie `evaluateFull` sie ohne `atEntry` liefert, ohne die übrigen Prüfungen
 * (Zonen, Signale, Erken dönüş, Wiedereinstieg, Zeichnungen hängen nicht daran; 1122-B5).
 */
function entryFactsOf(env: Env, p: AbcdPoints, dInput: AbcdPoint | undefined, pip: number): { big: BigTarget | null; frozenFrom: AbcdPoint | null } {
  const s = shapeOf(env.views.get(env.tf)!.bars, p, dInput);
  const { near, zone, harmonic } = levelContextOf(env, p, s, dInput, pip);
  const frozen = dReached(s) && s.d ? frozenAt(env, p, s, near, zone, pip) : null;
  return { big: bigTargetOf(env, p, s, harmonic), frozenFrom: frozen?.from ?? null };
}

/**
 * Einstiegskerze und eingefrorene Fakten des Handels (Halil 2026-11-16): Ob es das große Ziel gibt und von wo der Stop gemessen wird (A oder C),
 * entscheiden nur die Daten bis zur Einstiegskerze. Spätere Kerzen ändern X-Schluss (GAR-18), Zonen, innere Wendepunkte und Wave-Werte der
 * Divergenz; das darf einen offenen Handel nicht umdeuten. Eine Rechnung in der Einstiegsumgebung für beides. `entryBig` fehlt ohne diese Rechnung
 * (dann gilt das große Ziel der aktuellen Umgebung). `current` liefert das Umfeld von Level 1 der aktuellen Umgebung; gerechnet wird es nur,
 * wenn die Einstiegsumgebung keinen Stop-Anker gibt.
 */
function frozenFactsOf(
  env: Env,
  p: AbcdPoints,
  s: AbcdShape,
  dInput: AbcdPoint | undefined,
  pip: number,
  atEntry: AtEntry | undefined,
  current: () => { near: number | null; zone: () => [number, number] },
): { freezeIdx: number; frozenFrom: AbcdPoint | null; entryBig: BigTarget | null | undefined } {
  const { tf } = env;
  const bars = env.views.get(tf)!.bars;
  const last = bars.length - 1;
  const { d } = s;
  if (!dReached(s) || !d) return { freezeIdx: d ? d.idx : last, frozenFrom: null, entryBig: undefined };
  const freezeIdx = entryIdxOf(bars, s)!;
  let frozenFrom: AbcdPoint | null = null;
  let entryBig: BigTarget | null | undefined;
  if (atEntry && freezeIdx < last) {
    const entryEnv = atEntry(bars[freezeIdx].time);
    const entryBars = entryEnv?.views.get(tf)?.bars;
    if (entryEnv && entryBars && entryBars.length > freezeIdx) {
      const dk: AbcdPoint = { idx: freezeIdx, price: wickEnd(bars[freezeIdx], s.es) };
      const probeD = dInput && dInput.idx <= freezeIdx ? dInput : undefined;
      const entryD = dInput && !probeD ? dk : probeD;
      const atK = entryFactsOf(entryEnv, p, entryD, pip);
      entryBig = atK.big;
      frozenFrom = atK.frozenFrom;
    }
  }
  if (!frozenFrom) {
    const { near, zone } = current();
    frozenFrom = frozenAt(env, p, s, near, zone, pip).from;
  }
  return { freezeIdx, frozenFrom, entryBig };
}

/** Form-Bedingungen: hält eine nicht, trägt das Tripel keinen Handel (1126-A20.2, Regelbuch-Abnahmefall abcd-neg-h4-01) */
const FORM_IDS = ['ABCD-01', 'ABCD-02', 'ABCD-04', 'ABCD-05', 'ABCD-06'];

/**
 * ABCD-01, Trendbezug (1126-A13.2): AB ist ein Impuls im Trend der Zeiteinheit. Ist B ein Wendepunkt des Trendzugs (gleicher Index und Seite),
 * zählt dessen Art; sonst die Richtung von AB gegen die Trendrichtung.
 */
export function abIsImpulse(trend: TrendModel, s: AbcdShape): boolean {
  const pivot = trend.pivots.find((q) => q.idx === s.b.idx && q.side === s.es);
  if (pivot) return pivot.kind === 'impulse';
  return trend.dir !== null && legDir(s.es) === trend.dir;
}

/** ABCD-01, -02, -04, -05, -06 des Tripels `s` (dieselbe Messung wie in `evaluateFull`): wahr, wenn alle halten */
function formHolds(bars: readonly FormationBar[], s: AbcdShape, trend: TrendModel, deepestC: number): boolean {
  const { es, cs } = s;
  const fractalDone = (idx: number, sideOf: typeof es) => {
    const probe = probeFractal(bars, idx, sideOf);
    return probe.leftBars === N && probe.rightBars === N && probe.beyond === 0;
  };
  const depth = s.depth ?? undefined;
  return (
    s.a.idx < s.b.idx &&
    s.b.idx < s.c.idx &&
    abIsImpulse(trend, s) &&
    s.a.price === wickEnd(bars[s.a.idx], cs) &&
    s.b.price === wickEnd(bars[s.b.idx], es) &&
    s.c.price === wickEnd(bars[s.c.idx], cs) &&
    fractalDone(s.b.idx, es) &&
    fractalDone(s.c.idx, cs) &&
    depth !== undefined &&
    depth >= ABCD_PARAMS.minCorrection &&
    depth <= 1 &&
    depth <= deepestC
  );
}

/**
 * Nur der Handel eines Tripels für die Wahl in `analyzeAbcd` (ohne D-Eingabe): Seite, Punkte A bis D, Einstieg, Stop, Stand und Einstiegskerze,
 * dieselben Werte wie `evaluateFull`. Einstieg und Stand hängen nicht am Urteil, an Zonen, Signalen oder Zeichnungen, nur an der Form, der
 * Einstiegsumgebung (`frozenFactsOf`) und der ATR. Prüfliste, Zeichnungen und Urteil fehlen: nie anzeigen, für die Anzeige `evaluate` rechnen.
 */
export function tradeOnlyOf(env: Env, p: AbcdPoints, pip: number, atEntry: AtEntry, limit?: number): Candidate {
  const { tf } = env;
  const view = env.views.get(tf)!;
  const { bars } = view;
  // D friert am Ende des Handels ein (1124-A2.1): zweite Messung mit D bis zur Endkerze
  if (limit === undefined) {
    const first = tradeOnlyOf(env, p, pip, atEntry, bars.length - 1);
    const endIdx = first.trade?.status?.endIdx;
    return endIdx !== undefined && endIdx < bars.length - 1 ? tradeOnlyOf(env, p, pip, atEntry, endIdx) : first;
  }
  const s = shapeOf(bars, p, undefined, limit);
  const { d } = s;
  const points: Candidate['points'] = {
    A: { time: bars[s.a.idx].time, price: s.a.price },
    B: { time: bars[s.b.idx].time, price: s.b.price },
    C: { time: bars[s.c.idx].time, price: s.c.price },
  };
  if (d) points.D = { time: bars[d.idx].time, price: d.price };
  const bare: Candidate = { code: 'ABCD', side: s.side, tf, points, checks: [], drawings: [], verdict: 'forming' };
  if (!dReached(s) || !d || !formHolds(bars, s, env.trends.get(tf)!, env.rules.abcdDeepestC)) return bare;
  // 1126-A20.2.1.2: nur ein Handel, dessen Kandidat zum Schluss der Einstiegskerze gültig ist; der Umkehrweg steigt am Schluss der Umkehrkerze ein
  const rule = atEntry.ctx ? entryRuleOf(env, p, atEntry) : null;
  if (atEntry.ctx && (!rule || rule.state !== 'entered')) return bare;
  if (rule?.path === 'turn') {
    const tt = turnTradeOf(env, p, s, rule.idx, pip, atEntry);
    // Einstiegs-Tor wie in `withTrade` (1214-A2.8, A2.8.1: Spread der Umkehrkerze `rule.idx`)
    if (!tt || tt.input.entry === null || tt.input.stop === null || entryGate({ entry: tt.input.entry, stop: tt.input.stop, tp1: null, spread: bars[rule.idx].spread }, s.side)) return bare;
    const trade = { entry: tt.input.entry, stop: tt.input.stop, emergencyStop: null, tp1: null, reason: {}, sig29: null, status: tt.status, entryIdx: rule.idx } as unknown as Trade;
    return { ...bare, trade };
  }
  let level: ReturnType<typeof levelContextOf> | undefined;
  const current = () => (level ??= levelContextOf(env, p, s, undefined, pip));
  const { freezeIdx, frozenFrom, entryBig } = frozenFactsOf(env, p, s, undefined, pip, atEntry, current);
  const big = entryBig !== undefined ? entryBig : bigTargetOf(env, p, s, current().harmonic);
  const input = abcdTrade({ from: frozenFrom, frozenFrom, d, level1: s.level1, reached: true, missed: 0, targets: ABCD_PARAMS.targets, divergence: false, big, strongZone: false, reachedRule: 'ABCD-08' });
  // Einstiegs-Tor wie in `withTrade` (1214-A2.8, A2.2.1: CRV an TP1 am Einstieg; A2.8.1: Spread der Einstiegskerze `freezeIdx`, wie `openEntry` mit Lauf)
  if (input.entry === null || input.stop === null || !frozenFrom || entryGate({ entry: input.entry, stop: input.stop, tp1: input.tp1AtEntry ?? input.tp1, spread: bars[freezeIdx]?.spread }, s.side)) return bare;
  const status = tradeStatusOf({
    bars,
    entryIdx: freezeIdx,
    side: s.side,
    entry: input.entry,
    stop: input.stop,
    emergencyStop: emergencyStopOf(input.stop, s.side, bars.length > 0 ? (view.atr[freezeIdx - 1] ?? null) : null),
    from: frozenFrom.price,
    targets: ABCD_PARAMS.targets,
    ...statusExtreme(bars, s, freezeIdx),
    ...(big ? { big } : {}),
  });
  const trade = { entry: input.entry, stop: input.stop, emergencyStop: null, tp1: null, reason: {}, sig29: null, status, entryIdx: freezeIdx } as unknown as Trade;
  return { ...bare, trade };
}

// 1126-A20.2.1.2: Einstiegsregel. Der Handel geht nur ein, wenn der Kandidat zum Schluss der Einstiegskerze gültig ist (kein `causesInvalid`).

interface EntryChecks {
  invalid: string | null;
  s17: CheckState;
  s18: CheckState;
  rsi: number | null;
  s20: CheckState | null;
  waiting: boolean;
}

/** Umkehrkerze (ABCD-20) zuerst nur im Band um D (ohne Zonen); `needZones`, wenn eine starke Engulf-Kerze das Band verfehlt (eine Zone könnte sie tragen) */
function reversalBandOnly(env: Env, tf: ContextTimeframe, side: 'buy' | 'sell', anchor: AbcdPoint, scans: readonly CandleTimeframe[]): { state: CheckState; needZones: boolean } {
  const base = env.views.get(tf);
  const atr = base ? (base.atr[anchor.idx] ?? null) : null;
  if (!base || atr === null) return { state: 'unmeasurable', needZones: false };
  const near = ABCD_PARAMS.nearAtr * atr;
  const band: Rect = { top: anchor.price + near, bottom: anchor.price - near };
  const from = base.bars[anchor.idx].time;
  let unknown = false;
  let needZones = false;
  for (const x of scans) {
    const view = env.views.get(x);
    if (!view) continue;
    for (let k = view.bars.length - 1; k >= 0 && view.bars[k].time >= from; k--) {
      const e = engulfAt(view.bars, view.wide, k, side);
      if (!e) continue;
      const strong = [e.prevWide, ...(e.count === 2 ? [e.engulfWide] : [])];
      if (strong.some((w) => w === false)) continue;
      if (!view.bars.slice(e.prevIdx, e.idx + 1).some((b) => touches(band, b))) {
        needZones = true;
        continue;
      }
      if (strong.some((w) => w === null)) unknown = true;
      else return { state: 'met', needZones: false };
    }
  }
  return { state: unknown ? 'unmeasurable' : 'unmet', needZones };
}

/**
 * Prüfungen, die am Schluss der letzten Kerze von `E` über „ungültig“ entscheiden (`causesInvalid` in `evaluateFull`), in billiger Reihenfolge mit frühem Ausstieg.
 * Zonen (FRZ) nur, wenn ABCD-10, ABCD-22 oder ABCD-20 sie brauchen (`zonesOf`).
 */
export function entryChecksAt(E: Env, zonesOf: () => Env | null, p: AbcdPoints, withReversal: boolean, dirAt?: (idx: number) => 'up' | 'down' | null, zoneChecks = true, afterSig38 = false): EntryChecks {
  const { tf } = E;
  const view = E.views.get(tf)!;
  const trend = E.trends.get(tf)!;
  const { bars } = view;
  const last = bars.length - 1;
  const s = shapeOf(bars, p);
  const { es, side, d } = s;
  let out: EntryChecks = { invalid: null, s17: U, s18: U, rsi: null, s20: null, waiting: false };
  const fail = (id: string) => ({ ...out, invalid: id });
  if (!d || !formHolds(bars, s, trend, E.rules.abcdDeepestC)) return fail('form');
  if (timeframeExcluded(tf)) return fail('ABCD-25');
  const reached = dReached(s);
  if (trendBreaksC(trend, s, reached ? entryIdxOf(bars, s) : null)) return fail('ABCD-26');
  let strong = 0;
  let nNarrow = 0;
  let anyFlag = false;
  for (let k = s.c.idx + 1; k <= d.idx; k++) {
    if (view.wide[k] !== null) anyFlag = true;
    const toward = es === 'resistance' ? bars[k].close > bars[k].open : bars[k].close < bars[k].open;
    if (view.wide[k] === true && toward) strong++;
    if (view.narrow[k] === true) nNarrow++;
  }
  if (anyFlag && strong >= ABCD_PARAMS.wideBars && strong > nNarrow) return fail('ABCD-23');
  let beyondB = false;
  for (let k = s.c.idx + 1; k <= last && !beyondB; k++) if (closesBeyond(bars[k], s.b.price, es)) beyondB = true;
  const waiting = !beyondB || !reached;
  const rsiD = view.rsi[d.idx] ?? null;
  const nearExtreme = (value: number) => (side === 'sell' ? value >= ABCD_PARAMS.rsiNear.sell : value <= ABCD_PARAMS.rsiNear.buy);
  out = { ...out, waiting, rsi: rsiD, s17: rsiD === null ? U : flag(!!rsiExtreme(rsiD, side)), s18: rsiD === null ? U : flag(nearExtreme(rsiD)) };
  const higherTf = neighborTf(E, tf, -1);
  // Trend der nächsthöheren Zeiteinheit (ABCD-14, ABCD-21): auf D1 ist das W1 (1208-A6.3.1); die Fib-Legs unten bleiben bei `higherTf` (W1 hat keine Fib)
  const trendTf = higherTrendTf(E, tf);
  const higherDir = trendTf ? (E.trends.get(trendTf)?.dir ?? null) : null;
  if (higherDir && dirSide(higherDir) !== side) {
    const div = divergenceOf(trend, es, s.b.idx, d.idx);
    // ABCD-21 ☑ (Gegentrend ohne Divergenz) ist dasselbe wie ABCD-19 ☐ als Pflicht
    if (div && div.a.wave !== null && div.b.wave !== null && !div.tie) return fail('ABCD-21');
  }
  const cdt24 = abcdIsCdt(E, tf, es, s.b, s.d, dirAt);
  if (cdt24 === 'met') return fail('ABCD-24');
  const atr = view.atr[d.idx] ?? null;
  const near = atr !== null ? ABCD_PARAMS.nearAtr * atr : null;
  let zonesE: Env | null | undefined;
  const Z = () => {
    if (zonesE === undefined) {
      zonesE = zonesOf();
    }
    return zonesE;
  };
  let need10 = !waiting && near !== null;
  if (need10 && near !== null) {
    const isNear = (level: number) => Math.abs(level - s.level1) <= near;
    const bigLegs: FibLeg[] = [...E.fibs.get(tf)!.legs, ...(higherTf ? (E.fibs.get(higherTf)?.legs ?? []) : [])].filter(
      (leg) => (leg.dir === 'up') !== (s.es === 'resistance') && legLength(leg) > s.len,
    );
    if (isNear(extensionPrice(s, ABCD_PARAMS.minExtension)) || bigLegs.some((leg) => isNear(levelPrice(leg, ABCD_PARAMS.confluenceLevel))) || innerLevels(trend, s).some(isNear)) need10 = false;
  }
  let need22 = false;
  if (near !== null) for (let k = d.idx; k <= last && !need22; k++) if (side === 'sell' ? bars[k].close > s.level1 - near : bars[k].close < s.level1 + near) need22 = true;
  // ABCD-27 (SIG-38): am Einstieg an Level 1 (RSI-Weg, Kerze k1) eine volumenstarke Kerze gegen den Trade an der Berührung (k1 oder die Kerze davor).
  // Ausnahme: der erste Test der Zone am D (ABCD-13 ☑). Der Umkehrweg ist nicht betroffen: seine letzte Kerze ist die Umkehrkerze in Trade-Richtung.
  // 1216-A14.1.2: nach der SIG-38-Sperre (`afterSig38`) ist ABCD-27 kein Ausschluss mehr: das AB=CD wartet auf die Umkehrkerze
  if (zoneChecks && !afterSig38 && sig38At(E, Z, s, near, out.s17 === 'met' || out.s18 === 'met')) return fail('ABCD-27');
  if (zoneChecks && (need10 || need22) && near !== null) {
    const ZE = Z();
    const frz = ZE ? ZE.frz : { zones: [], reversed: [] };
    const tradeZone = zoneSideOf(side);
    const dTime = bars[d.idx].time;
    const nearRects: Rect[] = [];
    for (const z of [...frz.zones, ...frz.reversed]) {
      const formedByD = z.fractalTimes.every((ft) => ft >= dTime);
      if (z.side === tradeZone && !formedByD && gapToRect(z.rect, s.level1) <= near) nearRects.push(z.rect);
    }
    for (const z of engulfZones(bars, view.wide)) {
      if (z.holds && z.side === side && z.idx < d.idx && gapToRect(z.rect, s.level1) <= near) nearRects.push(z.rect);
    }
    if (need10 && nearRects.length === 0) return fail('ABCD-10');
    if (need22) {
      const atD = [...nearRects];
      for (const z of frz.reversed) if (z.side !== tradeZone && gapToRect(z.rect, s.level1) <= near) atD.push(z.rect);
      const beyond = atD.some((r) => {
        for (let k = d.idx; k <= last; k++) if (side === 'sell' ? bars[k].close > r.top : bars[k].close < r.bottom) return true;
        return false;
      });
      if (beyond) return fail('ABCD-22');
    }
  }
  const rsiPath = out.s17 === 'met' || out.s18 === 'met';
  // nach der SIG-38-Sperre zählt die Umkehrkerze auch bei RSI im Extrem (der RSI-Weg ist gesperrt)
  if (withReversal && (!rsiPath || afterSig38)) {
    const lowerTf = lowerTfOf(E, tf);
    const scans = lowerTf ? [tf, lowerTf] : [tf];
    const band = reversalBandOnly(E, tf, side, d, scans);
    let st = band.state;
    if (st !== 'met' && band.needZones) {
      const ZE = Z();
      st = ZE ? reversalAt(ZE, tf, side, d, scans) : st;
    }
    out = { ...out, s20: st };
  }
  return out;
}

export interface EntryRule {
  state: 'entered' | 'waiting' | 'dead';
  path: 'rsi' | 'turn';
  /** Kerze, die Level 1 zuerst erreicht (HDL-14) */
  k1: number;
  /** entered: Einstiegskerze; dead: Kerze des Ausschlusses; waiting: zuletzt geprüfte Kerze */
  idx: number;
  invalid?: string;
  /** Zustände am Einstieg (Annahme 1126-A20.2.1.2.2) */
  s17?: CheckState;
  s18?: CheckState;
  rsi?: number | null;
  s20?: CheckState | null;
  /** Zonen-Ausschlüsse (ABCD-10, ABCD-22) geprüft bis zu dieser Kerze; beim Warten nur auf Anfrage (`exact`) */
  zonesTo: number;
  /** 1216-A14.1.2: SIG-38 (ABCD-27) hat den Einstieg an Level 1 gesperrt; der Kandidat wartet auf die Umkehrkerze, statt auszufallen */
  sig38?: true;
}

/**
 * Schluss jenseits einer Zone am D (ABCD-22), je Kontext und Tripel: bis `to` erledigt, `hitIdx` = erste Kerze mit einem solchen Schluss (1130-A1.5);
 * nach ihr wird nicht weiter gesucht.
 * Die Kerze statt eines Ja/Nein: eine spätere Frage nach einem früheren Zeitpunkt darf einen späteren Schluss nicht sehen (1213-A5.1).
 */
const closeBeyondStore = new WeakMap<FormationContext, Map<string, { to: number; hitIdx: number | null }>>();

/**
 * Zonen zum Schluss einer Kerze je Kontext: `closesBeyondZoneAt` fragt dieselbe Kerze für jedes Tripel, jede Stufe und jeden früheren Suchzeitpunkt.
 * Gemerkt werden nur die Zonen, nicht die Umgebung.
 */
const zonesStore = new WeakMap<FormationContext, Map<string, (Env['frz'] & { engulf: ReturnType<typeof engulfZones> }) | null>>();

function zonesAtClose(ctx: FormationContext, tf: ContextTimeframe, time: number) {
  let store = zonesStore.get(ctx);
  if (!store) zonesStore.set(ctx, (store = new Map()));
  const key = `${tf}|${time}`;
  let out = store.get(key);
  if (out === undefined) {
    const env = buildEnv(ctx, time + TIMEFRAME_SEC[tf], tf);
    const view = env?.views.get(tf);
    store.set(key, (out = env && view ? { zones: env.frz.zones, reversed: env.frz.reversed, engulf: engulfZones(view.bars, view.wide) } : null));
  }
  return out;
}

/**
 * Zonen am Level von `sk` zum Schluss der Kerze `k` (die Zonen, an denen ABCD-22 misst): höchstens `near` von Level 1 entfernt, nicht erst durch D
 * gebildet. null, wenn die Zonen dort nicht gebaut werden können.
 */
function levelZonesAt(ctx: FormationContext, tf: ContextTimeframe, bars: readonly FormationBar[], sk: AbcdShape, near: number, k: number): Rect[] | null {
  const zonesK = zonesAtClose(ctx, tf, bars[k].time);
  if (!zonesK || !sk.d) return null;
  const tradeZone = zoneSideOf(sk.side);
  const dTime = bars[sk.d.idx].time;
  const rects: Rect[] = [];
  for (const z of [...zonesK.zones, ...zonesK.reversed]) {
    if (z.side === tradeZone && !z.fractalTimes.every((ft) => ft >= dTime) && gapToRect(z.rect, sk.level1) <= near) rects.push(z.rect);
  }
  for (const z of zonesK.engulf) {
    if (z.holds && z.side === sk.side && z.idx < sk.d.idx && gapToRect(z.rect, sk.level1) <= near) rects.push(z.rect);
  }
  for (const z of zonesK.reversed) if (z.side !== tradeZone && gapToRect(z.rect, sk.level1) <= near) rects.push(z.rect);
  return rects;
}

/** ABCD-22 an der Kerze `k` in deren eigener Umgebung (Zonen und D wie dort): Schluss jenseits einer Zone am D-Ziel; ohne ATR oder Zone nein */
function closesBeyondZoneAt(env: Env, p: AbcdPoints, ctx: FormationContext, k: number): boolean {
  const { tf } = env;
  const bars = env.views.get(tf)!.bars;
  const sk = shapeOf(bars, p, undefined, k);
  const dk = sk.d;
  if (!dk) return false;
  const atr = env.views.get(tf)!.atr[dk.idx] ?? null;
  if (atr === null) return false;
  const near = ABCD_PARAMS.nearAtr * atr;
  const close = bars[k].close;
  // wie `need22` in `entryChecksAt`: nur ein Schluss nahe oder jenseits von Level 1 braucht die Zonen
  if (!(sk.side === 'sell' ? close > sk.level1 - near : close < sk.level1 + near)) return false;
  return (levelZonesAt(ctx, tf, bars, sk, near, k) ?? []).some((r) => (sk.side === 'sell' ? close > r.top : close < r.bottom));
}

/** Schluss der Kerze `bar` jenseits der Linie `ABCD_PARAMS.maxCdAb` × AB ab C */
function closesPastLine(bar: FormationBar, p: AbcdPoints, es: AbcdShape['es'], len: number): boolean {
  return outward(es, bar.close) - outward(es, p.c.price) > ABCD_PARAMS.maxCdAb * len;
}

/**
 * 1213-A10 (nur „Uzayan AB=CD“): schloss bis zur letzten Kerze eine Kerze jenseits der Linie 1,618 × AB, während an ihr keine Zone am Level des
 * AB=CD lag? Dann hält die Linie den Platz der Zone: mit diesem Schluss lebt das AB=CD nicht mehr. Mit Zone entscheidet allein ABCD-22. Nur Kerzen bis
 * zur letzten.
 */
function closedPastLineWithoutZone(env: Env, p: AbcdPoints, ctx: FormationContext): boolean {
  const { tf } = env;
  const { bars, atr } = env.views.get(tf)!;
  const { es, len } = shapeOf(bars, p);
  for (let k = p.c.idx + 1; k < bars.length; k++) {
    if (!closesPastLine(bars[k], p, es, len)) continue;
    const sk = shapeOf(bars, p, undefined, k);
    const a = sk.d ? (atr[sk.d.idx] ?? null) : null;
    if (a !== null && levelZonesAt(ctx, tf, bars, sk, ABCD_PARAMS.nearAtr * a, k)?.length === 0) return true;
  }
  return false;
}

/** Stufenwechsel je Kontext und Tripel: bis `to` geprüfte Kerzen; `done`: am Level war schon ein Handel offen, es rückt nicht mehr */
const stageStore = new WeakMap<FormationContext, Map<string, { to: number; steps: AbcdStage[]; done: boolean }>>();

/**
 * Stufe eines Tripels zum Schluss der letzten Kerze von `env` (1208-A8, P6; nur mit der Einstellung). Jede Kerze nach C wird in ihrer eigenen Umgebung
 * geprüft: schließt sie jenseits der Zone am D-Ziel (ABCD-22), rückt das Ziel auf 1,382, dann auf 1,618 (1212-A20.1); eine Kerze kann beide Schritte
 * auslösen. War am Level in einer früheren Kerze ein Handel eröffnet, rückt es nicht (1212-A20.2), mit „Ausgeschiedene nicht verlängern“ auch nicht
 * nach einem Ausschluss durch eine andere Regel (1212-A22.2 B). Ein Docht über 1,618 × AB hinaus beendet die Stufen nicht: am Level 1,618 entscheidet
 * der Schluss jenseits der Zone (1212-A42.1). Das Ergebnis hängt nur von Kerzen bis dahin ab.
 */
function abcdStaged(env: Env, p: AbcdPoints, ctx: FormationContext, pip: number, atEntry: AtEntry): AbcdPoints {
  if (!env.rules.abcdExtended) return p;
  const { tf } = env;
  const bars = env.views.get(tf)!.bars;
  const last = bars.length - 1;
  let store = stageStore.get(ctx);
  if (!store) stageStore.set(ctx, (store = new Map()));
  // Eigene Punkte (ohne Einstiegsregel) und die Suche haben je ihr Einstiegsmodell
  const key = `${tripleKey(tf, bars, p)}|${atEntry.ctx ? 'rule' : 'touch'}`;
  let st = store.get(key);
  if (!st) store.set(key, (st = { to: p.c.idx, steps: [], done: false }));
  const at = (stage: AbcdStage | undefined): AbcdPoints => (stage ? { a: p.a, b: p.b, c: p.c, stage } : p);
  const { es, len } = shapeOf(bars, p);
  for (let k = st.to + 1; k <= last && !st.done; k++) {
    for (let next = ABCD_PARAMS.extendTo[st.steps.length]; next !== undefined; next = ABCD_PARAMS.extendTo[st.steps.length]) {
      const here = at(st.steps[st.steps.length - 1]);
      if (!closesBeyondZoneAt(env, here, ctx, k)) break;
      if (tradeOpenedBefore(env, here, pip, atEntry, k) || (!env.rules.abcdExtendEliminated && eliminatedByOtherRule(env, here, ctx, pip, atEntry, k))) {
        st.done = true;
        break;
      }
      st.steps.push({ ratio: next, after: k });
    }
    if (closesPastLine(bars[k], p, es, len)) st.done = true;
  }
  st.to = Math.max(st.to, last);
  return at(st.steps.filter((x) => x.after <= last).at(-1));
}

/**
 * Ist das AB=CD an seinem Level bis zum Schluss der Kerze `k` durch eine andere Regel als ABCD-22 ausgeschieden (1212-A22.2, B)? Jede Kerze ab `k1`
 * (Level erreicht) wird mit den Prüfungen der Einstiegsregel gemessen, nicht an deren gemerktem ersten Grund: der hängt davon ab, was früher gefragt
 * wurde. Wer nur auf die Umkehrkerze wartet, ist nicht ausgeschieden; nach einem Einstieg der Regel zählt nichts mehr (die Liste friert dort ein).
 * An der Kerze `k` gehört ABCD-10 zum Schluss selbst (1212-A43.1): er bricht die Zone am D, die ABCD-10 trug. Früher ausgefallen zählt es.
 * Ohne Einstiegsregel (eigene Punkte) und solange das Level nicht erreicht ist, gilt das Urteil an der Kerze `k`; ABCD-20 fehlt dort nur, weil die
 * Umkehrkerze noch aussteht. Nur Kerzen bis `k`.
 */
function eliminatedByOtherRule(env: Env, p: AbcdPoints, ctx: FormationContext, pip: number, atEntry: AtEntry, k: number): boolean {
  const { tf } = env;
  const bars = env.views.get(tf)!.bars;
  const k1 = entryIdxOf(bars, shapeOf(bars, p, undefined, k));
  if (atEntry.ctx && k1 !== null) {
    const rule = entryRuleOf(env, p, atEntry);
    const to = rule?.state === 'entered' ? Math.min(rule.idx, k) : k;
    const checksAt = entryChecker(ctx, tf, bars, p);
    for (let j = k1; j <= to; j++) {
      // SIG-38 scheidet nicht aus (1216-A14.1.2): wer auf die Umkehrkerze wartet, ist nicht ausgeschieden
      const id = checksAt(j, true, true).invalid;
      if (id && id !== 'ABCD-22' && !(id === 'ABCD-10' && j === k)) return true;
    }
    return false;
  }
  const atK = buildEnv(ctx, bars[k].time + TIMEFRAME_SEC[tf], tf)!;
  return (evaluate(atK, p, undefined, pip).invalidBy ?? []).some((id) => !['ABCD-22', 'ABCD-10', 'ABCD-20'].includes(id));
}

/** War am D-Ziel von `p` vor der Kerze `k` ein Handel eröffnet? Mit Einstiegsregel nach ihrer Entscheidung, sonst die Berührung */
function tradeOpenedBefore(env: Env, p: AbcdPoints, pip: number, atEntry: AtEntry, k: number): boolean {
  const bars = env.views.get(env.tf)!.bars;
  const s = shapeOf(bars, p, undefined, k);
  const k1 = entryIdxOf(bars, s);
  if (k1 === null || k1 >= k) return false;
  if (!atEntry.ctx) return true;
  const rule = entryRuleOf(env, p, atEntry);
  if (rule?.state !== 'entered' || rule.idx >= k) return false;
  return rule.path === 'rsi' || turnTradeOf(env, p, shapeOf(bars, p), rule.idx, pip, atEntry) !== null;
}

/**
 * ABCD-22 bleibt ☑ (1130-A1.5): ein Schluss jenseits der Zone am D ist ein Ereignis (Schlussstopp). Geprüft wird jede Kerze von k1 (Level 1 erreicht)
 * bis vor der letzten, je in ihrer eigenen Umgebung (Zonen und D wie an dieser Kerze); die letzte misst `evaluateFull` selbst. Das Ergebnis hängt nur
 * von Kerzen bis dahin ab und wächst je Suche um die neuen Kerzen. Nicht erfasst: Schlüsse vor k1 (nur das heutige D misst sie).
 */
export function closedBeyondEarlier(env: Env, p: AbcdPoints, ctx: FormationContext): boolean {
  const { tf } = env;
  const bars = env.views.get(tf)!.bars;
  const last = bars.length - 1;
  const k1 = entryIdxOf(bars, shapeOf(bars, p));
  if (k1 === null) return false;
  let store = closeBeyondStore.get(ctx);
  if (!store) closeBeyondStore.set(ctx, (store = new Map()));
  const key = tripleKey(tf, bars, p);
  const st = store.get(key) ?? { to: k1 - 1, hitIdx: null };
  for (let k = st.to + 1; k < last && st.hitIdx === null; k++) if (closesBeyondZoneAt(env, p, ctx, k)) st.hitIdx = k;
  st.to = Math.max(st.to, last - 1);
  store.set(key, st);
  return st.hitIdx !== null && st.hitIdx < last;
}

/** Die Prüfungen der Einstiegsregel an der Kerze `k` in deren eigener Umgebung; Zonen und Umkehrkerze je nach `zoneChecks` */
function entryChecker(ctx: FormationContext, tf: ContextTimeframe, bars: readonly FormationBar[], p: AbcdPoints) {
  const dur = TIMEFRAME_SEC[tf];
  const envAt = (k: number) => buildEnvWithoutZones(ctx, bars[k].time + dur, tf);
  // CDT-06 in ABCD-24: Trendrichtung nach den Kerzen bis D aus dem Präfix-Trend des Kontexts (gleich `formationTrend(view, idx)`, FRM-18), nicht neu gebaut
  const dirAt = (idx: number) => envAt(idx)?.trends.get(tf)?.dir ?? null;
  const zonesAt = (k: number) => () => buildEnv(ctx, bars[k].time + dur, tf);
  return (k: number, zoneChecks: boolean, afterSig38 = false) => entryChecksAt(envAt(k)!, zonesAt(k), p, !zoneChecks, dirAt, zoneChecks, afterSig38);
}

/** Entscheidungen der Einstiegsregel je Kontext und Tripel: hängen nur von Kerzen bis zur Entscheidung ab */
const entryRuleStore = new WeakMap<FormationContext, Map<string, EntryRule>>();

/**
 * Einstiegsregel 1126-A20.2.1.2 eines Tripels zum Schluss der letzten Kerze von `env`: RSI am D im Extrem → Einstieg an Level 1 in der Kerze `k1`, nur wenn
 * der Kandidat zu ihrem Schluss gültig ist; sonst wartet der Handel auf die Umkehrkerze (ABCD-20) ab `k1`, und der erste Ausschluss davor ist endgültig.
 * null, solange Level 1 nicht erreicht ist.
 */
export function entryRuleOf(env: Env, p: AbcdPoints, atEntry: AtEntry, exact = false): EntryRule | null {
  const { tf } = env;
  const bars = env.views.get(tf)!.bars;
  const last = bars.length - 1;
  const s = shapeOf(bars, p);
  const k1 = entryIdxOf(bars, s);
  if (k1 === null) return null;
  const ctx = atEntry.ctx!;
  let store = entryRuleStore.get(ctx);
  if (!store) entryRuleStore.set(ctx, (store = new Map()));
  const key = tripleKey(tf, bars, p);
  // eine spätere Entscheidung ist zum Schluss von `last` noch offen
  const asOfLast = (r: EntryRule): EntryRule => {
    if (r.state !== 'waiting' && r.idx <= last) return r;
    return { state: 'waiting', path: r.path, k1, idx: Math.min(r.idx, last), zonesTo: Math.min(r.zonesTo, last), ...(r.sig38 ? { sig38: true as const } : {}) };
  };
  const checksAt = entryChecker(ctx, tf, bars, p);
  const dead = (k: number, id: string, path: EntryRule['path'], zonesTo = k, sig38 = false): EntryRule => ({ state: 'dead', path, k1, idx: k, invalid: id, zonesTo, ...(sig38 ? { sig38: true as const } : {}) });
  /** Zonen-Ausschlüsse der Kerzen nach `r.zonesTo` bis `to` in Reihenfolge; der erste ist endgültig (Annahme 1126-A20.2.1.2.1) */
  const zonesUpTo = (r: EntryRule, to: number): EntryRule | null => {
    for (let k = r.zonesTo + 1; k <= to; k++) {
      const z = checksAt(k, true, !!r.sig38);
      if (z.invalid) return dead(k, z.invalid, r.path, k, !!r.sig38);
    }
    return null;
  };
  let r = store.get(key);
  if (!r) {
    // k1: Ausschlüsse ohne Zonen, RSI am D und (Umkehrweg) ABCD-20
    const c1 = checksAt(k1, false);
    if (c1.invalid) r = dead(k1, c1.invalid, c1.s17 === 'met' || c1.s18 === 'met' ? 'rsi' : 'turn');
    else if (c1.s17 === 'met' || c1.s18 === 'met') {
      // RSI-Weg: Einstieg an Level 1 nur, wenn auch die Zonen-Ausschlüsse zum Schluss von k1 nicht greifen
      const z = checksAt(k1, true);
      if (z.invalid === 'ABCD-27') {
        // 1216-A14.1.2: SIG-38 sperrt den Einstieg an Level 1, ohne den Kandidaten zu beenden: er wartet auf die Umkehrkerze ab k1; die übrigen Zonen-Ausschlüsse von k1 gelten weiter
        const z2 = checksAt(k1, true, true);
        r = z2.invalid ? dead(k1, z2.invalid, 'rsi', k1, true) : { state: 'waiting', path: 'turn', k1, idx: k1 - 1, zonesTo: k1, sig38: true };
      } else if (z.invalid) r = dead(k1, z.invalid, 'rsi');
      else r = { state: 'entered', path: 'rsi', k1, idx: k1, s17: c1.s17, s18: c1.s18, rsi: c1.rsi, s20: null, zonesTo: k1 };
    } else r = { state: 'waiting', path: 'turn', k1, idx: k1 - 1, zonesTo: k1 - 1 };
  }
  // Umkehrweg: die erste Kerze mit ABCD-20 ☑ ohne Ausschluss davor. Ausschlüsse ohne Zonen je Kerze; die Zonen erst, wenn eine Umkehrkerze da ist
  // (für die Wahl sind Warten und Ausschluss gleich: kein Handel), für die Anzeige (`exact`) bis zur letzten Kerze
  for (let k = r.idx + 1; r.state === 'waiting' && k <= last; k++) {
    const ck = checksAt(k, false, !!r.sig38);
    if (ck.invalid) {
      // für die Wahl genügt „kein Handel“; ob ein Zonen-Ausschluss früher kam, prüft erst die Anzeige (`exact`)
      r = dead(k, ck.invalid, 'turn', r.zonesTo, !!r.sig38);
    } else if (ck.s20 === 'met') {
      const cur: EntryRule = r;
      r = zonesUpTo(cur, k - 1) ?? (() => {
        const z = checksAt(k, true, !!cur.sig38);
        if (z.invalid) return dead(k, z.invalid, 'turn', k, !!cur.sig38);
        return { state: 'entered', path: 'turn', k1, idx: k, s17: ck.s17, s18: ck.s18, rsi: ck.rsi, s20: ck.s20, zonesTo: k, ...(cur.sig38 ? { sig38: true as const } : {}) } as EntryRule;
      })();
    } else {
      // RSI erst an einem späteren D im Extrem: der Weg bleibt die Umkehrkerze (1126-A20.2.1.2, Entscheidung 1)
      r = { ...r, idx: k };
    }
    store.set(key, r);
  }
  store.set(key, r);
  const view = asOfLast(r);
  // Anzeige: wartet der Kandidat zum Schluss von `last`, entscheidet ein Zonen-Ausschluss bis dahin zwischen „im Aufbau“ und „ungültig“
  if (exact && view.state === 'waiting' && view.zonesTo < last) {
    const z = zonesUpTo(view, last);
    r = z ?? { ...r, zonesTo: Math.max(r.zonesTo, last) };
    store.set(key, r);
    return asOfLast(r);
  }
  return view;
}

/** Ziel-Fib-Start an Kerze `k` mit dem D `dk` (wie `frozenAt`, aber an einer beliebigen Kerze): A bei Divergenz oder harmonischem D, sonst C */
function fromAtK(env: Env, p: AbcdPoints, s: AbcdShape, k: number, dk: AbcdPoint, pip: number): AbcdPoint {
  const { near, zone } = levelContextOf(env, p, s, undefined, pip);
  const divK = divergenceOf(env.trends.get(env.tf)!, s.es, s.b.idx, k);
  const divHolds = !!divK && divK.a.wave !== null && divK.b.wave !== null && divK.tie;
  const harmonicK = !divHolds && near !== null && harmonicD(env, p, dk, pip, zone) === 'met';
  return divHolds || harmonicK ? s.a : s.c;
}

/** Handel des Umkehrwegs: Einstieg am Schluss der Umkehrkerze `kt`, Stop = Abstand Einstieg → TP1 (Ziel-Fib an `kt`) gegen die Position */
function turnTradeOf(env: Env, p: AbcdPoints, s: AbcdShape, kt: number, pip: number, atEntry: AtEntry): { input: TradeInput; frozenFrom: AbcdPoint; status: TradeStatus; big: BigTarget | null } | null {
  const { tf } = env;
  const view = env.views.get(tf)!;
  const { bars } = view;
  const Et = kt < bars.length - 1 ? atEntry(bars[kt].time) : env;
  if (!Et) return null;
  const st = shapeOf(Et.views.get(tf)!.bars, p);
  if (!st.d) return null;
  const from = fromAtK(Et, p, st, kt, st.d, pip);
  const big = bigTargetOf(Et, p, st, levelContextOf(Et, p, st, undefined, pip).harmonic);
  const T = ABCD_PARAMS.targets;
  const entry = bars[kt].close;
  const tp1At = fibPrice(from.price, st.d.price, T.tp1);
  // liegt das Ziel schon hinter dem Schluss der Umkehrkerze (nicht auf der Gewinnseite), gibt es keinen Handel (Entscheidung 4)
  if (s.side === 'buy' ? tp1At <= entry : tp1At >= entry) return null;
  const stop = 2 * entry - tp1At;
  const d = s.d!;
  const end = targetEnd(from.price, d.price, stop);
  const input: TradeInput = {
    entry,
    stop,
    tp1: fibPrice(from.price, end, T.tp1),
    tp1AtEntry: tp1At,
    tp2: fibPrice(from.price, end, T.tp2),
    tp2AtEntry: fibPrice(from.price, st.d.price, T.tp2),
    ...(big ? { tpBig: end + big.offset, tpBigAtEntry: st.d.price + big.offset, tpBigActivation: big.activation } : {}),
    reason: {},
  };
  const status = tradeStatusOf({
    bars,
    entryIdx: kt,
    side: s.side,
    entry,
    stop,
    emergencyStop: emergencyStopOf(stop, s.side, view.atr[kt] ?? null),
    from: from.price,
    targets: T,
    extreme: st.d.price,
    ...(big ? { big } : {}),
  });
  return { input, frozenFrom: from, status, big };
}

function evaluateFull(
  env: Env,
  p: AbcdPoints,
  dInput: AbcdPoint | undefined,
  pip: number,
  atEntry?: AtEntry,
  limit?: number,
  forcedRule?: EntryRule,
): { candidate: Candidate; big: BigTarget | null; frozenFrom: AbcdPoint | null } {
  // D friert am Ende des Handels ein (1124-A2.1): zweite Messung mit D bis zur Endkerze; eigene Punkte mit D bleiben unberührt
  if (limit === undefined && dInput === undefined) {
    const nBars = env.views.get(env.tf)!.bars.length;
    const first = evaluateFull(env, p, dInput, pip, atEntry, nBars - 1);
    const endIdx = first.candidate.trade?.status?.endIdx;
    return endIdx !== undefined && endIdx < nBars - 1 ? evaluateFull(env, p, dInput, pip, atEntry, endIdx) : first;
  }
  abcdWork.full++;
  const { tf } = env;
  const view = env.views.get(tf)!;
  const trend = env.trends.get(tf)!;
  const { bars } = view;
  const last = bars.length - 1;
  const s = shapeOf(bars, p, dInput, limit);
  const { es, cs, side, d } = s;
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number, kind?: RuleKind) => checks.push(mk(id, state, value, kind));

  // Form
  const fractalDone = (idx: number, sideOf: typeof es) => {
    const probe = probeFractal(bars, idx, sideOf);
    return probe.leftBars === N && probe.rightBars === N && probe.beyond === 0;
  };
  add(
    'ABCD-01',
    flag(
      s.a.idx < s.b.idx &&
        s.b.idx < s.c.idx &&
        abIsImpulse(trend, s) &&
        s.a.price === wickEnd(bars[s.a.idx], cs) &&
        s.b.price === wickEnd(bars[s.b.idx], es) &&
        s.c.price === wickEnd(bars[s.c.idx], cs),
    ),
  );
  add('ABCD-02', flag(fractalDone(s.b.idx, es) && fractalDone(s.c.idx, cs)));
  let beyondB = false;
  for (let k = s.c.idx + 1; k <= last; k++) if (closesBeyond(bars[k], s.b.price, es)) beyondB = true;
  add('ABCD-03', flag(beyondB));
  const depth = s.depth ?? undefined;
  add('ABCD-04', flag(depth !== undefined && depth >= ABCD_PARAMS.minCorrection), depth);
  add('ABCD-05', flag(depth !== undefined && depth <= 1), depth);
  // 100 % (1208-A8): die Regel gibt es dann nicht, es bleibt ABCD-05
  const { abcdDeepestC } = env.rules;
  if (abcdDeepestC < 1) add('ABCD-06', flag(depth !== undefined && depth <= abcdDeepestC), depth);
  add('ABCD-07', flag(!!d && s.touched !== false && outward(es, d.price) >= outward(es, s.level1)), shortfall(s) ?? undefined);
  const reached = dReached(s);
  add('ABCD-08', flag(reached), shortfall(s) ?? undefined);

  // Ort und Kontext (gemessen an Level 1)
  const level = levelContextOf(env, p, s, dInput, pip);
  const { near, inner, isNear, harmonic } = level;
  const secondLevels = level.secondLevels();
  const tradeZone = zoneSideOf(side);
  const nearZones = nearZonesOf(env.frz, bars, view, s, near, tf);
  const lowerTf = lowerTfOf(env, tf);

  add('ABCD-09', near === null ? U : flag(inner.some(isNear)));

  const confluent = secondLevels.filter(isNear);
  const hasConfluence = confluent.length > 0;

  add('ABCD-10', near === null ? U : flag(nearZones.length > 0 || hasConfluence));
  add('ABCD-11', near === null ? U : 'met', near ?? undefined);
  const tfRank = CONTEXT_TIMEFRAMES.indexOf(tf);
  // ABCD-12 (1208-A6.3.2, Halil: A): nur Zonen einer höheren Zeiteinheit als der Formation, auf jeder Zeiteinheit gleich (wie G10). Auf D1 gibt es keine:
  // W1 hat keine Zonen (FRZ-27), die eigene D1-Zone zählt nicht, also nicht messbar
  const isHigher = (x: ContextTimeframe) => CONTEXT_TIMEFRAMES.indexOf(x) < tfRank;
  const higherZones = nearZones.filter((z) => isHigher(z.tf));
  const higherLoaded = CONTEXT_TIMEFRAMES.some((x) => isHigher(x) && env.views.has(x));
  if (near === null || (higherZones.length === 0 && !higherLoaded)) add('ABCD-12', U);
  else add('ABCD-12', flag(higherZones.length > 0));
  add('ABCD-13', nearZones.length === 0 ? U : flag(nearZones.every((z) => z.testsBeforeD === 0)));
  // Trend der nächsthöheren Zeiteinheit (ABCD-14, ABCD-19 bedingt, ABCD-21): auf D1 ist das W1 (1208-A6.3.1)
  const trendTf = higherTrendTf(env, tf);
  const higherDir = trendTf ? (env.trends.get(trendTf)?.dir ?? null) : null;
  const withTrend = higherDir ? dirSide(higherDir) === side : null;
  add('ABCD-14', tri(withTrend));
  add('ABCD-15', near === null ? U : flag(hasConfluence), confluent.length);
  add('ABCD-16', harmonic);

  // Signal am D
  const rsiD = d ? (view.rsi[d.idx] ?? null) : null;
  const rsi17 = rsiD === null ? null : rsiExtreme(rsiD, side);
  const nearExtreme = (value: number) => (side === 'sell' ? value >= ABCD_PARAMS.rsiNear.sell : value <= ABCD_PARAMS.rsiNear.buy);
  const rsi18 = rsiD === null ? null : nearExtreme(rsiD);
  add('ABCD-17', tri(rsi17), rsiD ?? undefined);
  add('ABCD-18', tri(rsi18), rsiD ?? undefined);
  const div = d ? divergenceOf(trend, es, s.b.idx, d.idx) : null;
  const divState: CheckState = !div || div.a.wave === null || div.b.wave === null ? U : flag(div.tie);
  const counter = withTrend === null ? null : !withTrend;
  add('ABCD-19', divState, undefined, counter === true ? 'required' : 'bonus');
  const reversal: CheckState = d ? reversalAt(env, tf, side, d, lowerTf ? [tf, lowerTf] : [tf]) : U;
  const noRsi = checks.find((c) => c.id === 'ABCD-17')!.state === 'unmet' && checks.find((c) => c.id === 'ABCD-18')!.state === 'unmet';
  add('ABCD-20', reversal, undefined, noRsi ? 'required' : 'bonus');

  // Ausschluss
  if (counter === null) add('ABCD-21', U);
  else if (!counter) add('ABCD-21', 'unmet');
  else add('ABCD-21', divState === U ? U : flag(divState !== 'met'));
  // Eine Zone, durch die der Kurs schon geschlossen hat, wechselt die Rolle (FRZ-35): sie steht dann bei den gedrehten Zonen
  const broken: NearZone[] = [];
  if (near !== null) {
    for (const z of env.frz.reversed) {
      if (z.side !== tradeZone && gapToRect(z.rect, s.level1) <= near) broken.push({ rect: z.rect, tf: z.tf, testsBeforeD: 0 });
    }
  }
  const zonesAtD = [...nearZones, ...broken];
  // 1130-A1.5: ein Schluss jenseits der Zone ist ein Ereignis; war er an einer früheren Kerze in deren Umgebung da, bleibt ABCD-22 ☑
  const stuck = dInput === undefined && atEntry?.ctx ? closedBeyondEarlier(env, p, atEntry.ctx) : false;
  if (stuck) {
    add('ABCD-22', 'met');
  } else if (!d || zonesAtD.length === 0) {
    add('ABCD-22', U);
  } else {
    const closedBeyond = zonesAtD.some((z) => {
      for (let k = d.idx; k <= last; k++) {
        if (side === 'sell' ? bars[k].close > z.rect.top : bars[k].close < z.rect.bottom) return true;
      }
      return false;
    });
    add('ABCD-22', flag(closedBeyond));
  }
  if (!d) {
    add('ABCD-23', U);
  } else {
    const flags = view.wide.slice(s.c.idx + 1, d.idx + 1);
    let strong = 0;
    let nNarrow = 0;
    for (let k = s.c.idx + 1; k <= d.idx; k++) {
      const toward = es === 'resistance' ? bars[k].close > bars[k].open : bars[k].close < bars[k].open;
      if (view.wide[k] === true && toward) strong++;
      if (view.narrow[k] === true) nNarrow++;
    }
    // Decision 1126-A20.2.1.1 (Halil, 2026-11-27, Option C): das D-Bein ist impulsiv wie in SIG-37 (mehr volumenstarke als schmale Kerzen), mit Untergrenze wideBars
    add('ABCD-23', flags.every((w) => w === null) ? U : flag(strong >= ABCD_PARAMS.wideBars && strong > nNarrow), strong);
  }
  add('ABCD-24', abcdIsCdt(env, tf, es, s.b, s.d));
  add('ABCD-25', flag(timeframeExcluded(tf)));

  // Ziel-Fib wie Z-ABCD-05 vor dem Einstieg: ab A bei Divergenz oder Harmonik, sonst ab C (danach `targetFrom`)
  const from = divState === 'met' || harmonic === 'met' ? s.a : s.c;
  const facts = frozenFactsOf(env, p, s, dInput, pip, atEntry, () => level);
  const { frozenFrom, freezeIdx } = facts;
  // Decision 1120-A35.1: nach dem Einstieg läuft die Ziel-Fib (TP1, TP2, TP3, Stand, Z-ABCD-05) ab dem eingefrorenen `from` der Einstiegskerze;
  // eine spätere Divergenz oder Harmonik am weitergelaufenen D ändert den Start nicht mehr. Vor dem Einstieg gilt das aktuelle `from`.
  const targetFrom = frozenFrom ?? from;
  // ABCD-26 nach der Einstiegskerze: ein Bruch von C ab dem Einstieg ist der Weg zum Ziel
  add('ABCD-26', flag(trendBreaksC(trend, s, reached && d ? freezeIdx : null)));
  const rule = forcedRule ?? (dInput === undefined && reached && d && atEntry?.ctx ? entryRuleOf(env, p, atEntry, true) : null);
  // ABCD-27 (SIG-38) folgt der Entscheidung der Einstiegsregel: nach dem Einstieg friert die Liste ein, spätere Kerzen ändern sie nicht
  const rsiAtD = checks.some((c) => (c.id === 'ABCD-17' || c.id === 'ABCD-18') && c.state === 'met');
  let state27: CheckState = U;
  if (rule) state27 = flag(!!rule.sig38);
  else if (d && reached) state27 = flag(sig38At(env, () => env, s, near, rsiAtD));
  add('ABCD-27', state27);
  // ABCD-28 (Annahme, Halil 1208-A6.2.6): D nahe einer BC-Inversion (CD/BC = 1.618, 2, 2.618). D und ATR wie ABCD-11 (`near`: ATR am äußersten Docht D);
  // reine Verstärkung, ohne Einfluss auf Urteil, Einstieg, Stop und Ziel. Wert: Faktor des nächsten Levels.
  if (!d || near === null) {
    add('ABCD-28', U);
  } else {
    const bcLen = Math.abs(s.b.price - s.c.price);
    const dLen = Math.abs(d.price - s.c.price);
    const ks = ABCD_PARAMS.bcInversion;
    const nearestK = ks.reduce((best, k) => (Math.abs(dLen - k * bcLen) < Math.abs(dLen - best * bcLen) ? k : best), ks[0]);
    add('ABCD-28', flag(Math.abs(dLen - nearestK * bcLen) <= near), nearestK);
  }
  // Perfect ist eine Eigenschaft von C: gemessen am Level 1, auch beim verlängerten AB=CD
  if (env.rules.abcdPerfect !== 'off' && isPerfect(view, { a: p.a, b: p.b, c: p.c })) checks.push(perfectCheck());
  if (p.stage) checks.push(extendedCheck(p.stage));
  if (rule?.state === 'entered') {
    for (const [id, st] of [['ABCD-17', rule.s17], ['ABCD-18', rule.s18]] as const) checks[checks.findIndex((c) => c.id === id)] = mk(id, st ?? U, rule.rsi ?? undefined);
    const noRsiE = rule.s17 === 'unmet' && rule.s18 === 'unmet';
    const i20 = checks.findIndex((c) => c.id === 'ABCD-20');
    checks[i20] = mk('ABCD-20', rule.path === 'turn' ? (rule.s20 ?? U) : checks[i20].state, undefined, noRsiE ? 'required' : 'bonus');
  }
  const stateOf = (id: string) => checks.find((c) => c.id === id)!.state;
  // ABCD-03 und ABCD-08 warten auf den Endpunkt (im Aufbau); ABCD-07 (streng) ist durch die Toleranz von ABCD-08 ersetzt.
  // Die übrigen Pflichten zählen nur, solange kein Endpunkt wartet.
  const waiting = stateOf('ABCD-03') === 'unmet' || stateOf('ABCD-08') === 'unmet';
  const causesInvalid = (c: Check) =>
    (['ABCD-21', 'ABCD-22', 'ABCD-23', 'ABCD-24', 'ABCD-25', 'ABCD-26'].includes(c.id) && c.state === 'met') ||
    (['ABCD-01', 'ABCD-02', 'ABCD-04', 'ABCD-05', 'ABCD-06'].includes(c.id) && c.state === 'unmet') ||
    (!waiting && c.kind === 'required' && c.state === 'unmet' && c.id !== 'ABCD-07' && !(rule?.state === 'waiting' && c.id === 'ABCD-20'));
  const invalidBy = checks.filter(causesInvalid).map((c) => c.id);
  // Gleitkomma-Rauschen (Docht genau auf Level 1) zählt nicht als verfehlt
  const gap = d ? Math.max(0, outward(es, s.level1) - outward(es, d.price)) : 0;
  const missed = gap > 1e-9 * s.len ? gap : 0;
  // A4.2.8: sehr starke Zone der Gegenseite am TP1 des Einstiegs (nur Hinweis)
  const tp1Entry = frozenFrom ? fibPrice(frozenFrom.price, s.level1, ABCD_PARAMS.targets.tp1) : null;
  const strongZone = tp1Entry !== null && strongZoneAt([...env.frz.zones, ...env.frz.reversed], tp1Entry, side);
  // 1114-A4.5: Erken dönüş. Das Urteil bleibt „im Aufbau“; ein ungültiger Kandidat bekommt ihn nicht
  const lowerView = lowerTf ? env.views.get(lowerTf) : undefined;
  const early =
    invalidBy.length === 0 && !reached && d && !p.stage
      ? earlyReversalOf({
          bars,
          wide: view.wide,
          s,
          reached,
          zones: [...env.frz.zones, ...env.frz.reversed],
          engulfZones: engulfZones(bars, view.wide),
          sec: TIMEFRAME_SEC[tf],
          // 1119-A35.1.1: der Engulf wird wie bei ABCD-20 auch in der nächstkleineren Zeiteinheit gesucht (SIG-28)
          ...(lowerView && lowerTf ? { lower: { bars: lowerView.bars, wide: lowerView.wide, sec: TIMEFRAME_SEC[lowerTf] } } : {}),
        })
      : null;
  const big = facts.entryBig !== undefined ? facts.entryBig : bigTargetOf(env, p, s, harmonic);
  let input = abcdTrade({
    from: targetFrom,
    frozenFrom,
    d: d ?? null,
    level1: s.level1,
    reached,
    missed,
    targets: ABCD_PARAMS.targets,
    divergence: divState === 'met',
    big,
    strongZone,
    reachedRule: 'ABCD-08',
  });
  let tradeIdx = freezeIdx;
  let turn: ReturnType<typeof turnTradeOf> = null;
  let noTrade = rule?.state === 'dead';
  if (rule?.state === 'waiting') {
    const why = rule.sig38 ? SIG38_WAIT : 'ABCD-20';
    input = { entry: null, stop: null, tp1: null, reason: { entry: why, stop: why, tp1: why } };
  }
  if (rule?.state === 'entered' && rule.path === 'turn') {
    turn = turnTradeOf(env, p, s, rule.idx, pip, atEntry!);
    if (turn) {
      input = { ...turn.input, ...(divState === 'met' && input.tp3 !== undefined ? { tp3: input.tp3 } : {}) };
      tradeIdx = rule.idx;
    } else noTrade = true;
  }
  // 1120-A14.2: Ziel am Einstieg festgelegt, harmonisches D (ABCD-16) heute nicht mehr erfüllt → nur Hinweis
  if (big && harmonic !== 'met') input.tpBigHarmonicBroken = true;
  if (early) {
    // Kein Fibo-Ziel, kein Anteil, kein Stand nach dem Einstieg (A4.5.3)
    input.entry = early.entry;
    input.stop = early.stop;
    input.tp1 = early.target1;
    input.reason = early.target1 === null ? { tp1: 'noZone' } : {};
    input.earlyReversal = { target2: early.target2, gap: early.gap };
    input.entryAtrIdx = early.lower ? early.idx - 1 : early.idx;
  }
  // 1114-A4.2 b: Stand nach dem Einstieg; der Not-SL ist derselbe wie im Handelsblock (Schluss-Stop ± ATR(14))
  // Nach dem Einstieg zählt die ATR, die beim Einstieg bekannt war (die Vergangenheit ändert sich nicht): ein Einstieg in der Kerze (Level 1, Berührung)
  // kennt nur die ATR der Kerze davor; der Schluss einer Kerze (Engulf der Formations-Zeiteinheit) kennt die der Kerze selbst
  const atrAt = (i: number) => (bars.length > 0 ? (view.atr[i] ?? null) : null);
  const atrNow = atrAt(last);
  const measuredStatus =
    !early && reached && d && input.entry !== null && input.stop !== null
      ? tradeStatusOf({
          bars,
          entryIdx: freezeIdx,
          side,
          entry: input.entry,
          stop: input.stop,
          emergencyStop: emergencyStopOf(input.stop, side, atrAt(freezeIdx - 1)),
          from: targetFrom.price,
          targets: ABCD_PARAMS.targets,
          ...statusExtreme(bars, s, freezeIdx),
          ...(big ? { big } : {}),
        })
      : null;
  const status = turn ? turn.status : measuredStatus;
  if (status) {
    input.status = status;
    input.entryAtrIdx = turn ? tradeIdx : freezeIdx - 1;
  }
  // 1114-A4.4: Wiedereinstieg in die Engulf-Zone am D nach TP1 und TP2 (oder nur der Hinweis nach TP1); der erste Handel bleibt unberührt
  const reentry =
    status && d && status.tp1Fill !== undefined
      ? reentryOf({ bars, side, dIdx: d.idx, entryIdx: tradeIdx, status, diagKey: `${s.side}|${bars[s.a.idx]?.time}|${bars[s.b.idx]?.time}|${bars[s.c.idx]?.time}`, engulfZones: engulfZones(bars, view.wide), zones: [...env.frz.zones, ...env.frz.reversed] })
      : null;
  if (reentry?.kind === 'reentry') {
    input.reentry = { entry: reentry.entry, stop: reentry.stop, emergencyStop: emergencyStopOf(reentry.stop, side, atrAt(reentry.idx - 1)), target: reentry.target, target2: reentry.target2 };
  } else if (reentry?.kind === 'tp1Only') {
    input.reentryTp1Only = true;
  }
  // C-Bein (2026-11-16): vor Level 1 ein Handel von C Richtung D, gegen den AB=CD-Handel; nur der Handelsblock zeigt es, Prüfliste und Urteil bleiben
  if (!reached && !early && !p.stage) {
    const cLeg = cLegOf({
      bars,
      s,
      reached,
      early: false,
      withTrend,
      noDivergence: noPeakDivergence(trend, s),
      engulfZones: engulfZones(bars, view.wide),
      zones: [...env.frz.zones, ...env.frz.reversed],
      candle: lowerCandleAt(env, tf, s),
      lowerAbcd: lowerAbcdAt(env, tf, s),
      atr: atrNow,
      deepestC: env.rules.abcdDeepestC,
    });
    if (cLeg) input.cLeg = cLeg;
  }
  const drawings = drawingsOf(env, s, reached, divState === 'met', turn ? turn.frozenFrom : targetFrom, secondLevels.find(isNear), input.stop, tradeIdx, status, early, input.tpBig ?? null, early ? null : input.entry);
  const withDrawings = checks.map((c) => ({
    ...c,
    drawings: [...new Set(drawings.filter((x) => x.rules.includes(c.id)).map((x) => x.id))],
  }));

  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  // ohne Einstiegsregel (eigene Punkte) lässt SIG-38 an der Berührung das AB=CD ebenfalls im Aufbau (1216-A14.1.2)
  else if (waiting || rule?.state === 'waiting' || (!rule && state27 === 'met')) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('ABCD', withDrawings));

  const points: Candidate['points'] = {
    A: { time: bars[s.a.idx].time, price: s.a.price },
    B: { time: bars[s.b.idx].time, price: s.b.price },
    C: { time: bars[s.c.idx].time, price: s.c.price },
  };
  if (d) points.D = { time: bars[d.idx].time, price: d.price };
  const candidate: Candidate = { code: 'ABCD', side, tf, points, checks: withDrawings, drawings, verdict, invalidBy };
  // Decision 1130-A1.1 (Halil, 2026-11-30, A): mit Einstieg friert die ganze Liste samt Urteil am Einstiegskerzen-Stand ein; nach dem Einstieg
  // zeigt nur der Handelsblock Neues (Schluss-Stop, Not-Stop, TP1, TP2). Messung in der Umgebung der Einstiegskerze (mit Zonen), Handel und Zeichnungen wie heute.
  if (!forcedRule && rule?.state === 'entered' && rule.idx < last && atEntry?.ctx && atEntry.tf) {
    const entryEnv = buildEnv(atEntry.ctx, bars[rule.idx].time + TIMEFRAME_SEC[tf], tf);
    if (entryEnv && entryEnv.views.get(tf)!.bars.length === rule.idx + 1) {
      const frozen = evaluateFull(entryEnv, p, undefined, pip, undefined, rule.idx, rule).candidate;
      candidate.checks = frozen.checks.map((c) => ({ ...c, drawings: [...new Set(drawings.filter((x) => x.rules.includes(c.id)).map((x) => x.id))] }));
      candidate.verdict = frozen.verdict;
      candidate.invalidBy = frozen.invalidBy;
    }
  }
  // 1126-A20.2: hält eine Form-Bedingung nicht, gibt es keinen Handel; Prüfliste, Urteil und die Zeichnungen der Form bleiben
  if (noTrade || checks.some((c) => FORM_IDS.includes(c.id) && c.state === 'unmet')) {
    candidate.drawings = candidate.drawings.filter((x) => x.rules !== TRADE_RULES);
    return { candidate, big, frozenFrom };
  }
  const traded = withTrade(candidate, env, tf, input, false);
  // Einstiegskerze für den Vorrang laufender Handel in `analyzeAbcd` (1122-A1.3)
  if (status && traded.trade) traded.trade = { ...traded.trade, entryIdx: tradeIdx };
  // 1214-A2.8.1: `withTrade` ohne Lauf prüft das Tor ohne Spread (der gilt an der Einstiegskerze). Ist der Handel eingegangen, gilt hier der Spread der Einstiegskerze
  // wie in `openEntry` und in `tradeOnlyOf`; Einstieg und Stop bleiben zur Anzeige, der Stand entfällt
  const t = traded.trade;
  if (status && t && !t.blocked && t.entry !== null && t.stop !== null && entryGate({ entry: t.entry, stop: t.stop, tp1: input.tp1AtEntry ?? input.tp1, spread: bars[tradeIdx]?.spread }, side) === 'spread') {
    const blocked = { ...t, blocked: { by: 'spread' as const, endIdx: tradeIdx, idx: tradeIdx } };
    delete blocked.status;
    delete blocked.entryIdx;
    traded.trade = blocked;
  }
  return { candidate: traded, big, frozenFrom };
}

function drawingsOf(env: Env, s: AbcdShape, reached: boolean, divergence: boolean, from: AbcdPoint, second: number | undefined, stop: number | null, freezeIdx: number, status: TradeStatus | null, early: EarlyReversal | null, bigTarget: number | null, entry: number | null): Drawing[] {
  const bars = env.views.get(env.tf)!.bars;
  const at = (idx: number, price: number): Anchor => ({ time: bars[idx].time, price });
  const lastTime = bars[bars.length - 1].time;
  const ids = (list: number[]) => list.map((n) => `ABCD-${String(n).padStart(2, '0')}`);
  const { side } = s;
  const zig = [at(s.a.idx, s.a.price), at(s.b.idx, s.b.price), at(s.c.idx, s.c.price)];
  if (s.d && reached) zig.push(at(s.d.idx, s.d.price));
  const secondPrice = second ?? zoneFallback(s);
  const out: Drawing[] = [
    { id: 'Z-ABCD-01', tool: 'zigzag', anchors: zig, rules: ids([1, 2, 3]), side },
    { id: 'Z-ABCD-02', tool: 'hline', anchors: [at(s.b.idx, s.level1)], levels: [1], rules: ids([7, 8]), side },
    {
      id: 'Z-ABCD-03',
      tool: 'fib',
      anchors: [at(s.a.idx, s.a.price), at(s.b.idx, s.b.price)],
      levels: [ABCD_PARAMS.minCorrection, -ABCD_PARAMS.minExtension],
      rules: ids([4, 6]),
      side,
    },
    {
      id: 'Z-ABCD-04',
      tool: 'zone',
      anchors: [at(s.c.idx, Math.min(s.level1, secondPrice)), { time: lastTime, price: Math.max(s.level1, secondPrice) }],
      rules: ids([9, 15, 16]),
      side,
    },
    { id: 'Z-ABCD-06', tool: 'label', anchors: [{ time: lastTime, price: s.level1 }], ...(s.stage ? { label: s.stage.ratio === ABCD_PARAMS.extendTo[0] ? 'ext1382' : 'ext1618' } : {}), rules: ids([7]), side },
  ];
  // Verlängert: die überschrittenen Stufen bleiben als Linie mit Beschriftung stehen
  if (s.stage) {
    const passed = [1, ...ABCD_PARAMS.extendTo.filter((r) => r < s.stage!.ratio)];
    passed.forEach((ratio, i) => {
      const price = s.c.price + ratio * (s.b.price - s.a.price);
      out.push({ id: `Z-ABCD-${13 + 2 * i}`, tool: 'hline', anchors: [at(s.b.idx, price)], rules: ids([30]), side });
      out.push({ id: `Z-ABCD-${14 + 2 * i}`, tool: 'label', anchors: [at(s.b.idx, price)], label: i === 0 ? 'passedLevelOne' : 'passed1382', rules: ids([30]), side });
    });
  }
  if (s.d && reached) {
    // Start der Ziel-Fib: A bei Divergenz oder Harmonik, sonst C; nach dem Einstieg eingefroren (1120-A35.1)
    const levels = [ABCD_PARAMS.targets.tp1, ABCD_PARAMS.targets.tp2, ...(divergence ? [ABCD_PARAMS.targets.divergence] : [])];
    // Ende höchstens am Stop wie TP1/TP2 im Handel (1121-A14.1); der Punkt D bleibt am Docht
    out.push({ id: 'Z-ABCD-05', tool: 'fib', anchors: [at(from.idx, from.price), at(s.d.idx, targetEnd(from.price, s.d.price, stop))], levels, rules: TRADE_RULES, side });
    // Der Stop ist eingefroren und steht als eigene Linie (nicht mehr als Level der mitlaufenden Ziel-Fib)
    // Nach TP1 steht der Stop auf dem Einstieg: Linie ab der TP1-Kerze (1114-A4.2 b)
    if (stop !== null) {
      const moved = status?.stopMovedIdx;
      const shown = status && moved !== undefined ? status.stopNow : stop;
      out.push({ id: 'Z-ABCD-07', tool: 'hline', anchors: [at(moved ?? freezeIdx, shown)], rules: TRADE_RULES, side });
      out.push({ id: 'Z-ABCD-08', tool: 'label', anchors: [{ time: lastTime, price: shown }], label: 'stop', rules: TRADE_RULES, side });
    }
  }
  // 1124-F2.6: Einstiegslinie ab der Einstiegskerze mit Beschriftung (blau); der Einstieg liegt an Level 1
  if (s.d && reached && entry !== null) {
    out.push({ id: 'Z-ABCD-11', tool: 'hline', anchors: [at(freezeIdx, entry)], label: 'entry', rules: TRADE_RULES, side });
    out.push({ id: 'Z-ABCD-12', tool: 'label', anchors: [{ time: lastTime, price: entry }], label: 'entry', rules: TRADE_RULES, side });
  }
  // 1114-A4.3: großes AB=CD-Ziel als eine Linie mit Beschriftung (läuft mit dem äußersten Docht wie die Ziel-Fib)
  if (s.d && reached && bigTarget !== null) {
    out.push({ id: 'Z-ABCD-09', tool: 'hline', anchors: [at(freezeIdx, bigTarget)], rules: TRADE_RULES, side });
    out.push({ id: 'Z-ABCD-10', tool: 'label', anchors: [{ time: lastTime, price: bigTarget }], label: 'bigTarget', rules: TRADE_RULES, side });
  }
  // Erken dönüş: der Stop (ferne Zonenkante) steht auf Z-ABCD-07/08 ab der Engulf-Kerze
  if (early && !reached) {
    out.push({ id: 'Z-ABCD-07', tool: 'hline', anchors: [at(early.idx, early.stop)], rules: TRADE_RULES, side });
    out.push({ id: 'Z-ABCD-08', tool: 'label', anchors: [{ time: lastTime, price: early.stop }], label: 'stop', rules: TRADE_RULES, side });
  }
  return out;
}

function unmeasurable(tf: ContextTimeframe, deepestC: number): Candidate {
  // 100 % (1208-A8): ABCD-06 gibt es dann nicht
  const checks = ABCD_CHECK_IDS.filter((id) => id !== 'ABCD-06' || deepestC < 1).map((id) => mk(id, U));
  return { code: 'ABCD', side: 'buy', tf, points: {}, checks, drawings: [], verdict: 'forming' };
}

/** Umgebung zum Ende der Einstiegskerze (Schlusszeit = Beginn + Dauer der Zeiteinheit) für das eingefrorene große Ziel */
export function entryEnvOf(ctx: FormationContext, tf: ContextTimeframe, withEntryRule = false): AtEntry {
  // Ohne Zonen (1122-A41.1): am Einstieg zählen nur das große Ziel und der Stop-Anker (A oder C); beide hängen an Divergenz und harmonischem D
  // (Urteil von Gartley/Bat, deren Zonenzeilen nur Bonus sind), nicht an Zonen. Wie `tradeAtOf`: in einer Suche einmal je Zeitpunkt gerechnet
  const f = ((entryTime: number) => buildEnvWithoutZones(ctx, entryTime + TIMEFRAME_SEC[tf], tf)) as AtEntry;
  // Einstiegsregel (1126-A20.2.1.2) nur in der Suche; eigene Punkte (`checkAbcdCandidate`) behalten den Einstieg an Level 1
  if (withEntryRule) f.ctx = ctx;
  f.tf = tf;
  return f;
}

/**
 * Basen ohne Vorrang je Kontext (`${tf}|A|B|C` → Öffnungszeit der Kerze, ab der sie ausscheiden): beendeter Handel (ab der Kerze nach dem Ende)
 * oder beim Einstieg nicht gezeigt (ab der Kerze nach dem Einstieg). Beides hängt nur von Kerzen bis dahin ab und ändert sich danach nicht;
 * frühere Zeiten rechnen weiter voll. Spart die Neubewertung alter Basen in jedem Scan.
 */
const noPriority = new WeakMap<FormationContext, Map<string, number>>();

/**
 * Beendete Handel je Kontext: Handels-Schlüssel (`tradeKey`) → Punkte (`pointsKey` aus shownTrade.ts) und Öffnungszeit der Endkerze. Das Ende
 * hängt nur von Kerzen bis dahin ab; eine Suche zählt nur Enden vor ihrer letzten Kerze (kein Blick in die Zukunft).
 */
const endedTradesStore = new WeakMap<FormationContext, Map<string, { points: string; stop: number | null; endTime: number }[]>>();

/** Tripel eines gemessenen AB=CD-Kandidaten (nur Handel, `tradeOnlyOf`): für die volle Messung des Formationsverlaufs (`abcdFullAt`) */
const tripleOf = new WeakMap<Candidate, AbcdPoints>();

/**
 * Volle Messung (Urteil, Prüfliste, Handelsblock) eines Handels aus dem Handelsbuch zum Zeitpunkt `at`, wie die Suche sie für den gezeigten Kandidaten rechnet
 * (mit Zonen und Einstiegsregel). `null`, wenn das Tripel nicht bekannt ist oder die Kerzen zu `at` es nicht tragen.
 */
export function abcdFullAt(ctx: FormationContext, trade: LedgerTrade, at: number): Candidate | null {
  const p = tripleOf.get(trade.candidate);
  const env = p ? buildEnv(ctx, at, trade.tf) : null;
  if (!p || !env) return null;
  // die Kerzen eines Kontexts beginnen zu jeder Zeit mit derselben Kerze (`FormationContext.at`): die Indizes des Tripels gelten weiter
  if (env.views.get(trade.tf)!.bars.length <= p.c.idx) return null;
  return evaluate(env, p, undefined, pipOf(ctx.symbol), entryEnvOf(ctx, trade.tf, ctx.entryRule));
}

/** Schlüsselraum der AB=CD-Suche in den gezeigten Handeln je Kontext (`shownKeysOf`) */
const ABCD_SCOPE = {};

/**
 * Frühere C eines Tripels: Dochtspitzen auf der Seite von C zwischen B und dem jetzigen C mit gültiger Korrekturtiefe (1122-A1.4 c).
 * War eine davon beim Einstieg das C der Wahl, hat der Trend den Wendepunkt danach auf das jetzige C gerückt.
 */
function earlierCs(bars: readonly FormationBar[], p: AbcdPoints, deepestC: number): AbcdPoints[] {
  const cSide: ZoneSide = p.b.price > p.a.price ? 'support' : 'resistance';
  const out: AbcdPoints[] = [];
  for (let k = p.b.idx + 1; k < p.c.idx; k++) {
    const price = wickEnd(bars[k], cSide);
    const tip = (j: number) => j > p.b.idx && j < p.c.idx && outward(cSide, wickEnd(bars[j], cSide)) >= outward(cSide, price);
    if (tip(k - 1) || tip(k + 1)) continue;
    const q = { a: p.a, b: p.b, c: { idx: k, price } };
    if (depthOk(q, deepestC)) out.push(q);
  }
  return out;
}

/**
 * AB=CD beendet (1202-A3.1, die einzige Definition für Suche und Aufzeichnung): ein Handel, der vor der Kerze `last` endete (`finishedBefore`), außer
 * TP1 und TP2 sind genommen (`tp12`) und das Fenster des Wiedereinstiegs ist offen (`reentryWindowOpen`, 1114-A4.4: eine Engulf-Zone am D ist nicht
 * verbraucht). Dann ist ein neuer Handel möglich und das AB=CD bleibt aktuell, wie der offene Rest beim großen Ziel. Stop und Rest am Einstieg
 * (`stopped`, `breakeven`) und alle drei Ziele (`tp123`) enden immer. `wide` sind die breiten Kerzen der Ansicht (für die Engulf-Zonen).
 */
export function abcdFinishedBefore(c: Candidate, last: number, bars: readonly FormationBar[], wide: Parameters<typeof engulfZones>[1]): boolean {
  if (!finishedBefore(c, last)) return false;
  const status = c.trade!.status!;
  if (status.kind !== 'tp12' || !c.points.D) return true;
  const dTime = c.points.D.time;
  const dIdx = bars.findIndex((b) => b.time === dTime);
  return dIdx < 0 || !reentryWindowOpen({ bars, side: c.side, dIdx, status, engulfZones: engulfZones(bars, wide) });
}

/**
 * 1123-A (Entscheidung b1, Halil 2026-11-23): ein beendeter Handel, dessen D-Bein weiter als `ABCD_PARAMS.maxCdAb` × AB läuft, hat die
 * Proportion verloren; das AB=CD wird nicht mehr gewählt. Gemessen erst nach der Endkerze (das Ende zeigt sich einmal, 1120-A42.1); ein
 * laufender Handel ist nie betroffen (Vorrang 1122-A1.3). Vor dem Einstieg kann D nicht über Level 1 hinaus sein (Einstieg an Level 1).
 * 1212-A42.1 (1213-A6, nur mit „Uzayan AB=CD“): ohne Handel nimmt der Docht allein ein oluşan oder gültiges AB=CD nicht weg (`alive`); erst wenn es
 * ungültig ist (am Level 1,618 der Schluss jenseits der Zone, ABCD-22, ohne Zone am Level der Schluss jenseits der Linie, 1213-A10, oder eine andere
 * Regel), gilt die Oberlinie wie sonst. Die Stufen laufen unabhängig von der Wahl weiter (`abcdStaged`).
 */
function proportionLost(c: Candidate, last: number, bars: readonly FormationBar[], p: AbcdPoints | undefined, alive: () => boolean): boolean {
  const endIdx = c.trade?.status?.endIdx;
  const { A, B } = c.points;
  // 1123-A und 1126-A20.2: ohne Handel (Form verfehlt) gilt die Oberlinie sofort. Ein Tripel mit gültiger Form und ohne Einstieg hat D in aller Regel höchstens an Level 1 (CD ≤ AB)
  // Wartet das AB=CD nach der SIG-38-Sperre (1216-A14.1.2), trägt es einen Handelsblock ohne Einstieg; für die Oberlinie zählt es wie ohne Handel (wie vorher, als SIG-38 es ausschloss)
  const noTrade = c.trade === undefined || c.trade.reason.entry === SIG38_WAIT;
  if (endIdx === undefined ? !noTrade : endIdx >= last) return false;
  if (!A || !B || !p) return false;
  // Gemessen am äußersten Docht bis zur letzten Kerze, nicht am eingefrorenen D des Handels (1124-A2.1): die Regel misst, wie weit das D-Bein weiterlief
  const d = shapeOf(bars, p).d;
  if (!d) return false;
  const ab = Math.abs(B.price - A.price);
  if (!(ab > 0 && Math.abs(d.price - p.c.price) > ABCD_PARAMS.maxCdAb * ab)) return false;
  return !(noTrade && alive());
}

/**
 * Sucht je geladener Zeiteinheit (hoch → tief) die Punkte A, B, C in der Reihenfolge von `selectOrder` und misst D.
 * Ein Handel, der vor der letzten Kerze endete (`abcdFinishedBefore`, 1202-A3.1; nach TP2 mit offenem Fenster des Wiedereinstiegs nicht), wird nicht mehr gewählt, ebenso ein Tripel mit verlorener Proportion
 * (`proportionLost`, 1123-A); es gilt die nächste in der Reihenfolge oder keine (Halil 2026-12-02: „tarama her zaman güncel formasyonu arar“).
 * Ein eingegangener Handel, der zum Schluss seiner Einstiegskerze nicht gezeigt war, wird nie gezeigt: trägt die Wahl einen solchen Handel, gilt die
 * nächste in der Reihenfolge ohne ihn (1122-A1.4 b, wie 1122-A3.2 der Harmoniken). „Gezeigt“ ist das Ergebnis dieser Suche zu jenem Schluss (nach
 * Auslassen und Vorrang, `shownTrade.ts`); die Identität des Handels hat keine Wendepunkte (1122-A1.4 c).
 * Vorrang hat ein eingegangener Handel, der vor der letzten Kerze einging, noch läuft oder in der letzten Kerze endet und nicht verborgen ist. So fällt
 * er erst nach seinem Ende weg und zeigt sein Ende einmal (1122-A1.3 = Regel 1121-A1.3 der Harmoniken, Entscheidung 1120-A42.1). Gesucht wird unter
 * allen drei aufeinanderfolgenden Wendepunkten und ihren früheren C (`earlierCs`: das C beim Einstieg, wenn der Trend den Wendepunkt danach rückt),
 * deren Einstieg im Verlaufsfenster liegt (`HISTORY_DAYS`, 1122-A1.4 a); die Suche endet bei einem C, das ein weiteres Fenster davor liegt.
 * Unter mehreren gilt der zuerst eingegangene, bei gleicher Einstiegskerze der jüngste.
 */
export function analyzeAbcd(ctx: FormationContext, t: number, options: { entryRule?: boolean } = {}): AbcdAnalysis[] {
  // `entryRule: false` misst die Suchmechanik (Vorrang, Verborgen, Hayalet, Proportion) ohne die Einstiegsregel 1126-A20.2.1.2; nur für Tests dieser Mechanik
  const withEntryRule = options.entryRule ?? ctx.entryRule;
  const tfs = ctx.timeframes();
  const base = tfs.length > 0 ? buildEnv(ctx, t, tfs[0]) : null;
  if (!base) return [];
  const pip = pipOf(ctx.symbol);
  const keys = shownKeysOf(ctx, ABCD_SCOPE);
  let skipMap = noPriority.get(ctx);
  if (!skipMap) noPriority.set(ctx, (skipMap = new Map()));
  const skip = skipMap;
  let endedTrades = endedTradesStore.get(ctx);
  if (!endedTrades) endedTradesStore.set(ctx, (endedTrades = new Map()));
  const endedOf = endedTrades;
  // Handelsbuch der eingegangenen Handel (Formationsverlauf, 1202-A3): nur notiert, die Suche liest ihn nicht
  const ledger = tradeLedgerOf(ctx, 'ABCD');

  /** Gezeigter Kandidat der Zeiteinheit zum Zeitpunkt `at` und die Wahl ohne Vorrang; merkt sich den gezeigten Handel */
  const search = (env: Env, tf: ContextTimeframe, at: number, full: boolean): { shown: Candidate | null; picked: Candidate | null } => {
    const pivots = env.trends.get(tf)!.pivots;
    const bars = env.views.get(tf)!.bars;
    const order = selectOrder(pivots, ctx.rules.abcdDeepestC);
    if (order.length === 0) {
      recordShown(keys, tf, bars, null);
      return { shown: null, picked: null };
    }
    const atEntry = entryEnvOf(ctx, tf, withEntryRule);
    const last = bars.length - 1;
    const pointsKey = (p: AbcdPoints) => `${tf}|${bars[p.a.idx].time}|${bars[p.b.idx].time}|${bars[p.c.idx].time}`;
    // je Tripel einmal gemessen; für die Wahl genügt der Handel (`tradeOnlyOf`), voll gemessen wird nur das Ergebnis
    const measured = new Map<string, Candidate>();
    const pointsOf = new Map<Candidate, AbcdPoints>();
    const candidateFor = (p: AbcdPoints) => {
      const key = pointsKey(p);
      let c = measured.get(key);
      if (!c) {
        const staged = abcdStaged(env, p, ctx, pip, atEntry);
        measured.set(key, (c = tradeOnlyOf(env, staged, pip, atEntry)));
        pointsOf.set(c, staged);
        tripleOf.set(c, staged);
        noteTrade(ledger, tf, bars, c);
        noteEnded(c);
      }
      return c;
    };
    // beendeter Handel: Schlüssel, Punkte und Endzeit für die Hayalet-Prüfung
    const noteEnded = (c: Candidate) => {
      const endIdx = c.trade?.status?.endIdx;
      if (!enteredTrade(c) || endIdx === undefined) return;
      const k = tradeKey(c, bars)!;
      const e = { points: shownPointsKey(c), stop: c.trade!.stop ?? null, endTime: bars[endIdx].time };
      const list = endedOf.get(k) ?? [];
      if (!list.some((x) => x.points === e.points && x.endTime === e.endTime)) endedOf.set(k, [...list, e]);
    };
    const hidden = hiddenOf(tf, bars, tradeAt);
    // „Yalnız Perfect“ (1208-A8): ein anderes AB=CD gibt es für die Suche nicht (nicht gewählt, kein Vorrang, nicht im Handelsbuch)
    const view = env.views.get(tf)!;
    const wanted = (p: AbcdPoints) => ctx.rules.abcdPerfect !== 'only' || isPerfect(view, p);
    const picks = order.filter(wanted);
    // Hayalet (1120-A42.1, wie bei den Harmoniken): derselbe Handel mit anderen Punkten, nachdem der beim Einstieg gezeigte vor der letzten Kerze
    // endete. Die Identität hat keine Wendepunkte (1122-A1.4 c), also ließe Regel B ihn durch; er käme mit anderem Stand wieder.
    const ghost = (c: Candidate): boolean => {
      const list = enteredTrade(c) && c.trade!.entryIdx! < last ? endedOf.get(tradeKey(c, bars)!) : undefined;
      if (!list) return false;
      const atEntryPoints = tradeAt(tf, bars[c.trade!.entryIdx!].time + TIMEFRAME_SEC[tf]).points;
      // derselbe Ausgang (gleicher Stop, gleiche Endkerze) mit verschobenem Wendepunkt ist derselbe Handel (1122-A1.4 c)
      const endIdx = c.trade!.status!.endIdx;
      const sameOutcome = (e: { stop: number | null; endTime: number }) => c.trade!.stop === e.stop && endIdx !== undefined && bars[endIdx].time === e.endTime;
      return atEntryPoints !== shownPointsKey(c) && list.some((e) => e.points === atEntryPoints && e.endTime < bars[last].time && !sameOutcome(e));
    };
    // Beendeter Handel (1202-A3.1, `abcdFinishedBefore`): vor der letzten Kerze beendet, wird das Tripel nicht mehr gewählt; es gilt das nächste in der
    // Reihenfolge oder keins. Offenes Fenster des Wiedereinstiegs nach TP2: bleibt (1114-A4.4). Ein Ende in der letzten Kerze zeigt sich einmal (1120-A42.1).
    // Vorher fiel ein beendeter Handel nur mit verlorener Proportion (1123-A) weg
    const wide = env.views.get(tf)!.wide;
    // „Uzayan AB=CD“ (1212-A42.1, 1213-A6): „lebt“ = ohne Handel noch oluşan oder gültig. Ein Ausschluss der Einstiegsregel ist endgültig, auch wenn das
    // Urteil der letzten Kerze wieder „gültig“ zeigt; „entered“ ohne Handel (Ziel schon hinter dem Schluss) bekommt keinen mehr. Gerechnet nur, wenn der
    // Docht schon über der Oberlinie liegt
    const alive = (c: Candidate): boolean => {
      if (!ctx.rules.abcdExtended) return false;
      const p = pointsOf.get(c)!;
      const rule = atEntry.ctx ? entryRuleOf(env, p, atEntry, true) : null;
      if (rule && rule.state !== 'waiting') return false;
      // ohne Zone am Level entscheidet der Schluss jenseits der Linie (1213-A10)
      if (closedPastLineWithoutZone(env, p, ctx)) return false;
      return evaluate(env, p, undefined, pip, atEntry).verdict !== 'invalid';
    };
    const gone = (c: Candidate) => abcdFinishedBefore(c, last, bars, wide) || proportionLost(c, last, bars, pointsOf.get(c), () => alive(c));
    let picked: Candidate | null = null;
    for (const p of picks) {
      const c = candidateFor(p);
      if (!hidden(c) && !gone(c)) {
        picked = c;
        break;
      }
    }
    const pt = (q: (typeof pivots)[number]): AbcdPoint => ({ idx: q.idx, price: q.price });
    // Vorrang: unter allen Tripeln (und ihren früheren C) mit Einstieg im Fenster vor der letzten Kerze der zuerst eingegangene, der läuft und nicht
    // verborgen ist. Die Einstiegskerze kommt ohne Messung aus der Form (`entryIdxOf`); gemessen wird in Einstiegsreihenfolge bis zum ersten Treffer.
    const start = historyStart(tf, at);
    const queue: { p: AbcdPoints; key: string; entryIdx: number; order: number }[] = [];
    const enqueue = (p: AbcdPoints) => {
      if (!wanted(p)) return;
      const key = pointsKey(p);
      const from = skip.get(key);
      if (from !== undefined && bars[last].time >= from) return;
      const entryIdx = entryIdxOf(bars, shapeOf(bars, abcdStaged(env, p, ctx, pip, atEntry)));
      if (entryIdx === null || entryIdx >= last || bars[entryIdx].time < start) return;
      queue.push({ p, key, entryIdx, order: queue.length });
    };
    const searchFrom = historyStart(tf, start);
    for (let j = pivots.length - 1; j >= 2; j--) {
      const p: AbcdPoints = { a: pt(pivots[j - 2]), b: pt(pivots[j - 1]), c: pt(pivots[j]) };
      if (bars[p.c.idx].time < searchFrom) break;
      enqueue(p);
      for (const q of earlierCs(bars, p, ctx.rules.abcdDeepestC)) enqueue(q);
    }
    // gleiche Einstiegskerze: das jüngere Tripel zuerst (Reihenfolge der Suche)
    queue.sort((x, y) => x.entryIdx - y.entryIdx || x.order - y.order);
    let found: Candidate | null = null;
    let foundOrder = 0;
    for (const { p, key, entryIdx: lowerBound, order } of queue) {
      // 1126-A20.2.1.2: die Einstiegskerze aus der Form (`k1`) ist nur die frühestmögliche; der Umkehrweg steigt später ein
      if (found && lowerBound > found.trade!.entryIdx!) break;
      const candidate = candidateFor(p);
      if (!enteredTrade(candidate)) continue;
      const endIdx = candidate.trade!.status!.endIdx;
      const entryIdx = candidate.trade!.entryIdx!;
      if (endIdx !== undefined && endIdx < last) {
        skip.set(key, bars[endIdx + 1].time);
        continue;
      }
      // in der letzten Kerze eingegangen: noch nie gezeigt, also kein Vorrang (gezeigt wird er nur als Wahl)
      if (entryIdx === last || !entryInHistory(tf, bars, candidate, at)) continue;
      if (hidden(candidate)) {
        skip.set(key, bars[entryIdx + 1].time);
        continue;
      }
      // die übrigen Tripel derselben Einstiegskerze zuerst messen: ein beendeter, beim Einstieg gezeigter steht dann in `endedOf`
      for (const q of queue) if (q.entryIdx === entryIdx) candidateFor(q.p);
      if (ghost(candidate)) continue;
      const e = candidate.trade!.entryIdx!;
      if (!found || e < found.trade!.entryIdx! || (e === found.trade!.entryIdx! && order < foundOrder)) {
        found = candidate;
        foundOrder = order;
      }
    }
    if (picked && ghost(picked)) {
      picked = null;
      for (const p of picks) {
        const c = candidateFor(p);
        if (!hidden(c) && !ghost(c) && !gone(c)) {
          picked = c;
          break;
        }
      }
    }
    const shown = found ?? picked;
    if (!full) {
      // zu einem früheren Schluss nur der Handel, kein Urteil
      recordShown(keys, tf, bars, shown, null);
      return { shown, picked };
    }
    const fullOf = (c: Candidate | null) => (c ? evaluate(env, pointsOf.get(c)!, undefined, pip, atEntry) : null);
    const shownFull = fullOf(shown);
    recordShown(keys, tf, bars, shown, shownFull?.verdict ?? null);
    return { shown: shownFull, picked: picked === shown ? shownFull : fullOf(picked) };
  };
  /** Suche zu einem früheren Schluss: nur der gezeigte Handel zählt (`recordShown`) */
  const shownAt = (env: Env, tf: ContextTimeframe, at: number) => search(env, tf, at, false);
  const tradeAt = tradeAtOf(ctx, keys, shownAt);
  ledger.tradeAt = tradeAt;

  return tfs.map((tf) => {
    const { shown, picked } = search(envFor(base, ctx, t, tf), tf, t, true);
    if (!shown) return { tf, candidate: unmeasurable(tf, ctx.rules.abcdDeepestC) };
    if (shown === picked || !picked) return { tf, candidate: shown };
    return { tf, candidate: shown, displaced: picked };
  });
}

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen, sind die Prüfungen nicht messbar */
export function checkAbcdCandidate(ctx: FormationContext, t: number, input: AbcdPointsInput): Candidate {
  const env = buildEnv(ctx, t, input.tf);
  const bars = env?.views.get(input.tf)?.bars;
  if (!env || !bars) return unmeasurable(input.tf, ctx.rules.abcdDeepestC);
  const idxOf = (a: Anchor) => bars.findIndex((b) => b.time === a.time);
  const [ia, ib, ic] = [idxOf(input.a), idxOf(input.b), idxOf(input.c)];
  const idxD = input.d ? idxOf(input.d) : undefined;
  if (ia < 0 || ib < 0 || ic < 0 || idxD === -1) return unmeasurable(input.tf, ctx.rules.abcdDeepestC);
  const points: AbcdPoints = {
    a: { idx: ia, price: input.a.price },
    b: { idx: ib, price: input.b.price },
    c: { idx: ic, price: input.c.price },
  };
  const pip = pipOf(ctx.symbol);
  const atEntry = entryEnvOf(ctx, input.tf);
  return evaluate(env, abcdStaged(env, points, ctx, pip, atEntry), input.d && idxD !== undefined ? { idx: idxD, price: input.d.price } : undefined, pip, atEntry);
}
