/**
 * Gartley (GAR): Prüfung je Bedingungs-ID und Zeichnungen Z-GAR-01 bis Z-GAR-08.
 * `analyzeGar` sucht je geladener Zeiteinheit die letzten Punkte X, A, B, C aus den Wendepunkten und misst D;
 * `checkGarCandidate` prüft eigene Punkte, auch wenn sie keine Formation ergeben (Zeichnung und ☐ gibt es trotzdem).
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (GAR-05, GAR-15 bis GAR-19) heißt ☑ „liegt vor“, bei Ausschlüssen
 * also „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“. Pflicht-Level (GAR-03 bis GAR-05)
 * gelten bis 1 Pip davor als berührt, die Verbots-Level (GAR-15, GAR-16) ohne Toleranz.
 */
import type { FormationContext } from './context';
import { zoneGeometry, outward } from './frz';
import { nearEdge } from './cdt';
import { divergenceOf, rsiExtreme } from './sig';
import { exemptFor, settle } from './settle';
import { ABCD_PARAMS, FIB_PARAMS, GAR_PARAMS, HARMONIC_PARAMS, type ContextTimeframe } from './params';
import { entryByTurn, touchGateWait, withHarmonicTrade, type HarmonicEntry } from './harmonicEntry';
import { frozenEntryDrawings, frozenStopDrawings, harmonicFreeze, harmonicStop, harmonicTargetEnd, harmonicTrade, withTrade, type HarmonicFreeze } from './tradeApply';
import { dirSide, higherTrendTf, type Env } from './reasons';
import {
  analyzeXabcd,
  anchorAt,
  atrDistance,
  checkXabcd,
  closedBeyondX,
  harmonicBreaksC,
  enoughSpace,
  fractalDone,
  higherAgainst,
  lowerReversal,
  ids,
  lenAB,
  sig38VetoAtTouch,
  SIG38_WAIT,
  levelAB,
  alternates,
  reaches,
  retraceXA,
  unmeasurable,
  zigOf,
  zonesNear,
  type XabcdAnalysis,
  type XabcdInput,
  type XabcdShape,
  pivotIdxOf,
} from './xabcd';

export { sig38Blocks } from './xabcd';
import { TRADE_RULES, type Candidate, type Check, type CheckState, type Drawing, type RuleKind, type RuleStatus, type Verdict } from './types';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'GAR-01': ['required', 'confirmed'],
  'GAR-02': ['required', 'confirmed'],
  'GAR-03': ['required', 'confirmed'],
  'GAR-04': ['required', 'confirmed'],
  'GAR-05': ['required', 'confirmed'],
  'GAR-06': ['bonus', 'confirmed'],
  'GAR-07': ['bonus', 'secondary'],
  'GAR-08': ['required', 'confirmed'],
  'GAR-09': ['required', 'assumption'],
  'GAR-10': ['bonus', 'confirmed'],
  'GAR-11': ['bonus', 'assumption'],
  'GAR-12': ['bonus', 'confirmed'],
  'GAR-13': ['bonus', 'confirmed'],
  'GAR-14': ['bonus', 'confirmed'],
  'GAR-15': ['exclusion', 'confirmed'],
  'GAR-16': ['exclusion', 'confirmed'],
  'GAR-17': ['exclusion', 'confirmed'],
  'GAR-18': ['exclusion', 'confirmed'],
  'GAR-19': ['exclusion', 'assumption'],
  'GAR-21': ['bonus', 'secondary'],
  'GAR-22': ['bonus', 'secondary'],
  'GAR-23': ['bonus', 'secondary'],
  'GAR-24': ['exclusion', 'assumption'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const GAR_CHECK_IDS: readonly string[] = Object.keys(RULES);

/** Bedingungen, an denen die Auswahl der Punkte misst: Form, AB=CD im Inneren und die Ausschlüsse der Punkte */
const FORM_IDS = ['GAR-01', 'GAR-02', 'GAR-03', 'GAR-04', 'GAR-08'];
const POINT_EXCLUSIONS = ['GAR-15', 'GAR-16', 'GAR-17'];

export type GarPointsInput = XabcdInput;
export type GarAnalysis = XabcdAnalysis;

const G = GAR_PARAMS;
const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

const mk = (id: string, state: CheckState, value?: number): Check => {
  const [kind, status] = RULES[id];
  return { id, kind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

const stateOfId = (list: readonly Check[], id: string): CheckState => list.find((k) => k.id === id)!.state;

export function evaluate(env: Env, tf: ContextTimeframe, s: XabcdShape, pip: number): Candidate {
  const view = env.views.get(tf)!;
  const trend = env.trends.get(tf)!;
  const { bars } = view;
  const last = bars.length - 1;
  const { x, a, b, c, d, es, cs, side, len, abcd } = s;
  const abLen = lenAB(s);
  const tol = HARMONIC_PARAMS.touchPips * pip;
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number) => checks.push(mk(id, state, value));

  // Form
  const fractals = fractalDone(bars, x, es) && fractalDone(bars, a, cs);
  const impulse = trend.pivots.some((p) => p.idx === pivotIdxOf(a) && p.side === cs && p.kind === 'impulse');
  add('GAR-01', flag(fractals && impulse));
  add('GAR-02', flag(alternates(s)));
  const rB = retraceXA(s, b.price);
  add('GAR-03', flag(reaches(rB, G.bLevel, len, pip)), rB ?? undefined);
  const rC = abcd.depth;
  add('GAR-04', flag(reaches(rC, G.cLevel, abLen, pip)), rC ?? undefined);
  const dTarget = levelAB(s, -G.dExtension);
  const extension = d && abLen > 0 ? (outward(es, d.price) - outward(es, b.price)) / abLen : undefined;
  add('GAR-05', flag(d !== null && outward(es, d.price) >= outward(es, dTarget) - tol), extension);
  const reached = checks.find((k) => k.id === 'GAR-05')!.state === 'met';
  add('GAR-06', rC === null ? U : flag(rC < G.cClean), rC ?? undefined);
  const rD = d ? retraceXA(s, d.price) : null;
  add('GAR-07', rD === null ? U : flag(Math.abs(rD - G.dAtX.level) <= G.dAtX.tolerance), rD ?? undefined);

  // Ort und Kontext
  // 1208-A9.2: die Obergrenze von C gibt GAR-16 (0.886); die AB=CD-Grenze (0.728) gilt nur noch, wenn der Nutzer „folgt AB=CD“ wählt (1208-A8; nie über 0.886)
  const cMax = env.rules.gartleyC === 'abcd' ? env.rules.abcdDeepestC : Infinity;
  add('GAR-08', flag(rC !== null && rC >= ABCD_PARAMS.minCorrection && rC < G.cExclude && rC <= cMax), rC ?? undefined);
  const atr = view.atr[d ? d.idx : last] ?? null;
  const dist = atrDistance(abcd.level1, dTarget, atr);
  add('GAR-09', dist === null ? U : flag(dist <= HARMONIC_PARAMS.nearAtr), dist ?? undefined);
  add('GAR-10', flag(zonesNear(env, tf, s, d && reached ? d.price : dTarget, 0, reached).length > 0));
  add('GAR-11', tri(enoughSpace(s, last, atr)));
  add('GAR-12', flag(HARMONIC_PARAMS.highTimeframes.includes(tf)));

  // Signal am D
  const rsiD = d ? (view.rsi[d.idx] ?? null) : null;
  add('GAR-13', rsiD === null ? U : tri(rsiExtreme(rsiD, side)), rsiD ?? undefined);
  const div = d ? divergenceOf(trend, es, b.idx, d.idx) : null;
  add('GAR-14', !div || div.a.wave === null || div.b.wave === null ? U : flag(div.tie));

  // Ausschluss
  add('GAR-15', rB === null ? U : flag(rB >= G.bExclude), rB ?? undefined);
  add('GAR-16', rC === null ? U : flag(rC >= G.cExclude), rC ?? undefined);
  const zoneA = zoneGeometry(bars, a.idx, cs);
  add('GAR-17', flag(outward(cs, c.price) >= outward(cs, nearEdge(cs, zoneA))));
  add('GAR-18', flag(closedBeyondX(env, tf, s)));
  add('GAR-19', higherAgainst(env, tf, side));
  const xPos = trend.pivots.findIndex((p) => p.idx === pivotIdxOf(x) && p.side === es);
  const oneStep = xPos >= 0 && trend.pivots[xPos + 1]?.idx === pivotIdxOf(a);
  add('GAR-21', flag(fractals && impulse && oneStep));
  // 1208-A9.5: Trend der nächsthöheren Zeiteinheit (in D1: W1) in Trade-Richtung; Umkehrkerze nach D in der nächsttieferen (in M15: M5)
  const higherTf = higherTrendTf(env, tf);
  const higherDir = higherTf ? env.trends.get(higherTf)?.dir : null;
  add('GAR-22', higherDir ? flag(dirSide(higherDir) === side) : U);
  add('GAR-23', lowerReversal(env, tf, s));

  // Einstieg am D-Level, Stop ab der ersten Berührung eingefroren
  const touch = reached ? harmonicFreeze(bars, s, dTarget, tol, true) : null;
  // 1209-E-6 (SIG-38): eine volumenstarke Kerze gegen den Trade vor der Berührung verbietet den Einstieg, außer GAR-08 und GAR-10 gelten beide (Cross-Zone).
  // Kein Einstieg: kein Handel und keine Einfrierung, der Handelsblock nennt SIG-38 als Grund. Das Urteil der Formation bleibt.
  // Entscheidung nur zum Schluss der Berührungskerze (wie ABCD-27): ein eingegangener Handel verschwindet später nicht; ein am Einstieg verhinderter bleibt nach Regel B (1122-A3.2) verborgen.
  // 1216-A14.1.2: gesperrt, wartet die Formation auf die Umkehrkerze (wie Butterfly und Crab); die Sperre gilt mit allem, was an der Berührung bekannt war (`sig38VetoAtTouch`)
  const vetoed = sig38VetoAtTouch(env, tf, s, touch, stateOfId(checks, 'GAR-08'));
  // 1216-A14.2 = B: sperrt das Tor (Spread der Berührungskerze, kein Risiko) den Einstieg am D-Level, wartet die Formation ebenso auf die Umkehrkerze
  const gateWait = !vetoed && touch ? touchGateWait(bars, side, harmonicTrade(a, d ?? null, reached, HARMONIC_PARAMS.targets, 'GAR-05', touch), touch.idx) : null;
  const waitWhy = vetoed ? SIG38_WAIT : gateWait;
  const turn = waitWhy && touch ? entryByTurn(env, tf, s, HARMONIC_PARAMS.targets, touch.idx, waitWhy, null, false) : null;
  const plain = vetoed ? null : touch;
  const freeze = turn ? (turn.lines?.freeze ?? null) : plain;
  // C-Bruch vor dem Einstieg (1213-A3); ohne Einstieg (gesperrt oder D nicht berührt) zählt jeder Wechsel nach C
  add('GAR-24', flag(harmonicBreaksC(trend, s, freeze?.idx)));
  const drawings = drawingsOf(env, tf, s, dTarget, reached, freeze, turn);
  const withDrawings = checks.map((k) => ({
    ...k,
    drawings: [...new Set(drawings.filter((z) => z.rules.includes(k.id)).map((z) => z.id))],
  }));

  const stateOf = (id: string) => checks.find((k) => k.id === id)!.state;
  // GAR-05 (Endpunkt) wartet nur: im Aufbau
  const causesInvalid = (k: Check) =>
    (['GAR-15', 'GAR-16', 'GAR-17', 'GAR-18', 'GAR-19', 'GAR-24'].includes(k.id) && k.state === 'met') ||
    (k.kind === 'required' && k.state === 'unmet' && k.id !== 'GAR-05');
  const invalidBy = checks.filter(causesInvalid).map((k) => k.id);
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (stateOf('GAR-05') === 'unmet' || turn?.waiting) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('GAR', withDrawings));

  const points: Candidate['points'] = {
    X: anchorAt(bars, x.idx, x.price),
    A: anchorAt(bars, a.idx, a.price),
    B: anchorAt(bars, b.idx, b.price),
    C: anchorAt(bars, c.idx, c.price),
  };
  if (d) points.D = anchorAt(bars, d.idx, d.price);
  const candidate: Candidate = { code: 'GAR', side, tf, points, checks: withDrawings, drawings, verdict, invalidBy };
  if (turn) return withHarmonicTrade(candidate, env, tf, turn);
  const input = harmonicTrade(a, d ?? null, reached, HARMONIC_PARAMS.targets, 'GAR-05', freeze);
  return withTrade(candidate, env, tf, input, false, freeze ? { entryIdx: freeze.idx, from: a.price, targets: HARMONIC_PARAMS.targets } : undefined);
}

function drawingsOf(env: Env, tf: ContextTimeframe, s: XabcdShape, dTarget: number, reached: boolean, freeze: HarmonicFreeze | null, turn: HarmonicEntry | null): Drawing[] {
  const bars = env.views.get(tf)!.bars;
  const lastTime = bars[bars.length - 1].time;
  const { x, a, b, c, d, side, abcd } = s;
  const [half, golden, far, last] = [FIB_PARAMS.retrace[1], FIB_PARAMS.retrace[2], FIB_PARAMS.farLevel, FIB_PARAMS.lastLevel];
  const out: Drawing[] = [
    { id: 'Z-GAR-01', tool: 'zigzag', anchors: zigOf(bars, s, reached), rules: ids('GAR', [1, 2, 3, 4, 5]), side },
    {
      id: 'Z-GAR-02',
      tool: 'fib',
      anchors: [anchorAt(bars, x.idx, x.price), anchorAt(bars, a.idx, a.price)],
      levels: [half, golden, far, last],
      rules: ids('GAR', [3, 7, 15]),
      side,
    },
    {
      id: 'Z-GAR-03',
      tool: 'fib',
      anchors: [anchorAt(bars, a.idx, a.price), anchorAt(bars, b.idx, b.price)],
      levels: [G.cLevel, G.cClean, G.cExclude, -G.dExtension],
      rules: ids('GAR', [4, 5, 6, 16]),
      side,
    },
    { id: 'Z-GAR-04', tool: 'hline', anchors: [anchorAt(bars, c.idx, abcd.level1)], levels: [1], rules: ids('GAR', [8, 9]), side },
    {
      id: 'Z-GAR-05',
      tool: 'zone',
      anchors: [
        anchorAt(bars, c.idx, Math.min(abcd.level1, dTarget)),
        { time: lastTime, price: Math.max(abcd.level1, dTarget) },
      ],
      rules: ids('GAR', [8, 9]),
      side,
    },
  ];
  if (d && reached) {
    const t = HARMONIC_PARAMS.targets;
    out.push({
      id: 'Z-GAR-06',
      tool: 'fib',
      anchors: [anchorAt(bars, a.idx, a.price), anchorAt(bars, d.idx, turn?.lines ? turn.fibEnd! : harmonicTargetEnd(a, d, freeze, t.stop))],
      levels: [t.tp1, t.tp2],
      rules: TRADE_RULES,
      side,
    });
    // Der Stop ist eingefroren und steht als eigene Linie, nicht als Level der mitlaufenden Ziel-Fib
    if (freeze) out.push(...frozenStopDrawings(['Z-GAR-07', 'Z-GAR-08'], bars, freeze, turn?.lines ? turn.lines.stop : harmonicStop(a, freeze, t.stop), side));
    if (freeze) out.push(...frozenEntryDrawings(['Z-GAR-09', 'Z-GAR-10'], bars, freeze, side));
  }
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('GAR', tf, GAR_CHECK_IDS, RULES);

const misses = (cand: Candidate): number =>
  cand.checks.filter((k) => (FORM_IDS.includes(k.id) && k.state === 'unmet') || (POINT_EXCLUSIONS.includes(k.id) && k.state === 'met')).length;

/** Sucht je geladener Zeiteinheit (hoch → tief) die letzten Punkte X, A, B, C und misst D */
export const analyzeGar = (ctx: FormationContext, t: number): GarAnalysis[] => analyzeXabcd(ctx, t, evaluate, misses, empty);

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen, sind die Prüfungen nicht messbar */
export const checkGarCandidate = (ctx: FormationContext, t: number, input: GarPointsInput): Candidate => checkXabcd(ctx, t, input, evaluate, empty);
