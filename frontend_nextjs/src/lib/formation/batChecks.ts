/**
 * Bat (BAT): Prüfung je Bedingungs-ID und Zeichnungen Z-BAT-01 bis Z-BAT-06.
 * `analyzeBat` sucht je geladener Zeiteinheit die letzten Punkte X, A, B, C aus den Wendepunkten und misst D;
 * `checkBatCandidate` prüft eigene Punkte, auch wenn sie keine Formation ergeben (Zeichnung und ☐ gibt es trotzdem).
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (BAT-07, BAT-14, BAT-15, BAT-17) heißt ☑ „liegt vor“, bei Ausschlüssen
 * also „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“. Pflicht-Level (BAT-05 bis BAT-07)
 * gelten bis 1 Pip davor als berührt, das Verbots-Level (BAT-14) ohne Toleranz. Die Art von BAT-02 hängt von BAT-01 ab:
 * Ersatz (Pflicht), wenn X → A noch kein Impuls nach dem Trend ist, sonst Verstärkung.
 */
import type { FormationContext } from './context';
import { zoneGeometry, outward } from './frz';
import { nearEdge } from './cdt';
import { engulfAt, rsiExtreme } from './sig';
import { wideRange } from './indicators';
import { defineStopTightening } from './tradeStatus';
import { exemptFor, settle } from './settle';
import { ABCD_PARAMS, BAT_PARAMS, HARMONIC_PARAMS, type ContextTimeframe } from './params';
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
  ids,
  lenAB,
  levelXA,
  lowerReversal,
  sig38VetoAtTouch,
  SIG38_WAIT,
  oneMove,
  alternates,
  reaches,
  retraceXA,
  unmeasurable,
  wideShareOfMove,
  zigOf,
  zonesNear,
  type XabcdAnalysis,
  type XabcdInput,
  type XabcdShape,
  pivotIdxOf,
} from './xabcd';
import { TRADE_RULES, type Candidate, type Check, type CheckState, type Drawing, type FormationBar, type RuleKind, type RuleStatus, type Verdict } from './types';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'BAT-01': ['required', 'confirmed'],
  'BAT-02': ['required', 'assumption'],
  'BAT-03': ['required', 'confirmed'],
  'BAT-04': ['required', 'confirmed'],
  'BAT-05': ['required', 'confirmed'],
  'BAT-06': ['required', 'confirmed'],
  'BAT-07': ['required', 'confirmed'],
  'BAT-08': ['required', 'confirmed'],
  'BAT-09': ['required', 'assumption'],
  'BAT-10': ['bonus', 'assumption'],
  'BAT-11': ['bonus', 'confirmed'],
  'BAT-12': ['bonus', 'confirmed'],
  'BAT-13': ['bonus', 'secondary'],
  'BAT-14': ['exclusion', 'confirmed'],
  'BAT-15': ['exclusion', 'confirmed'],
  'BAT-17': ['exclusion', 'confirmed'],
  'BAT-18': ['bonus', 'secondary'],
  'BAT-19': ['bonus', 'secondary'],
  'BAT-20': ['exclusion', 'assumption'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const BAT_CHECK_IDS: readonly string[] = Object.keys(RULES);

/** Bedingungen, an denen die Auswahl der Punkte misst: Form, AB=CD im Inneren und die Ausschlüsse der Punkte */
const FORM_IDS = ['BAT-01', 'BAT-03', 'BAT-04', 'BAT-05', 'BAT-06', 'BAT-08'];
const POINT_EXCLUSIONS = ['BAT-14', 'BAT-15'];

const wideMemo = new WeakMap<readonly FormationBar[], ReturnType<typeof wideRange>>();

/**
 * Engulf-Schluss-Stop (BAT `## Handel` Stop E-2 (a), 1209-A13.3): ein volumenstarker Engulf in Trade-Richtung (`engulfAt`, 1 oder 2 Kerzen, SIG-34),
 * dessen Zone das D-Level berührt (`level`, ± `tol`), ab der Berührungskerze; Stop = ferne Kante der Zone (Docht der umschließenden Kerzen).
 */
defineStopTightening('engulf', (bars, { level, tol }, side) => {
  let wide = wideMemo.get(bars);
  if (!wide) wideMemo.set(bars, (wide = wideRange(bars)));
  return (k) => {
    const e = engulfAt(bars, wide, k, side);
    if (!e || e.engulfWide !== true || e.zone.bottom > level + tol || e.zone.top < level - tol) return null;
    return side === 'buy' ? e.zone.bottom : e.zone.top;
  };
});

export type BatPointsInput = XabcdInput;
export type BatAnalysis = XabcdAnalysis;

const B = BAT_PARAMS;
const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

const mk = (id: string, state: CheckState, value?: number, kind?: RuleKind): Check => {
  const [defaultKind, status] = RULES[id];
  return { id, kind: kind ?? defaultKind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

export function evaluate(env: Env, tf: ContextTimeframe, s: XabcdShape, pip: number): Candidate {
  const view = env.views.get(tf)!;
  const trend = env.trends.get(tf)!;
  const { bars } = view;
  const last = bars.length - 1;
  const { x, a, b, c, d, es, cs, side, len, abcd } = s;
  const abLen = lenAB(s);
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number, kind?: RuleKind) => checks.push(mk(id, state, value, kind));

  // Form
  const impulse = trend.pivots.some((p) => p.idx === pivotIdxOf(a) && p.side === cs && p.kind === 'impulse');
  const impulseState = flag(fractalDone(bars, x, es) && fractalDone(bars, a, cs) && impulse);
  add('BAT-01', impulseState);
  add('BAT-02', tri(wideShareOfMove(view.wide, s)), undefined, impulseState === 'met' ? 'bonus' : 'required');
  add('BAT-03', flag(oneMove(bars, s)));
  add('BAT-04', flag(alternates(s)));
  const rB = retraceXA(s, b.price);
  add('BAT-05', flag(reaches(rB, B.bLevel, len, pip)), rB ?? undefined);
  const rC = abcd.depth;
  add('BAT-06', flag(reaches(rC, B.cMin, abLen, pip)), rC ?? undefined);
  const dLevel = levelXA(s, B.dLevel);
  const rD = d ? retraceXA(s, d.price) : null;
  add('BAT-07', flag(d !== null && outward(es, d.price) > outward(es, b.price) && reaches(rD, B.dLevel, len, pip)), rD ?? undefined);
  const reached = checks.find((k) => k.id === 'BAT-07')!.state === 'met';

  // Ort und Kontext
  // 1209-A13.1: die Obergrenze von C gibt BAT-15 (Fraktalzone von A); die AB=CD-Grenze (0.728) gilt hier nicht
  const zoneA = zoneGeometry(bars, a.idx, cs);
  const cInZoneA = outward(cs, c.price) >= outward(cs, nearEdge(cs, zoneA));
  add('BAT-08', flag(reaches(rC, ABCD_PARAMS.minCorrection, abLen, pip) && !cInZoneA), rC ?? undefined);
  const atr = view.atr[d ? d.idx : last] ?? null;
  const dist = atrDistance(abcd.level1, dLevel, atr);
  add('BAT-09', dist === null ? U : flag(dist <= HARMONIC_PARAMS.nearAtr), dist ?? undefined);
  add('BAT-10', tri(enoughSpace(s, last, atr)));
  add('BAT-11', flag(zonesNear(env, tf, s, d && reached ? d.price : dLevel, 0, reached).length > 0));
  add('BAT-12', flag(HARMONIC_PARAMS.highTimeframes.includes(tf)));

  // Signal am Einstieg (die Divergenz am D ist egal und hat keine Zeile)
  const rsiD = d ? (view.rsi[d.idx] ?? null) : null;
  add('BAT-13', rsiD === null ? U : tri(rsiExtreme(rsiD, side)), rsiD ?? undefined);

  // Ausschluss
  add('BAT-14', rB === null ? U : flag(rB >= B.bExclude), rB ?? undefined);
  add('BAT-15', flag(cInZoneA));
  add('BAT-17', flag(closedBeyondX(env, tf, s)));
  // 1209-A13.2: Trend der nächsthöheren Zeiteinheit (in D1: W1) in Trade-Richtung; Umkehrkerze nach D in der nächsttieferen (in M15: M5)
  const higherTf = higherTrendTf(env, tf);
  const higherDir = higherTf ? env.trends.get(higherTf)?.dir : null;
  add('BAT-18', higherDir ? flag(dirSide(higherDir) === side) : U);
  add('BAT-19', lowerReversal(env, tf, s));

  // Einstieg am D-Level, Stop ab der ersten Berührung eingefroren
  const touch = reached ? harmonicFreeze(bars, s, dLevel, HARMONIC_PARAMS.touchPips * pip, true) : null;
  // 1209-A15.2 (SIG-38, E-4): eine volumenstarke Kerze gegen den Trade vor der Berührung verbietet den Einstieg, außer BAT-08 und BAT-11 gelten beide
  const stateAt = (id: string) => checks.find((k) => k.id === id)!.state;
  // 1216-A14.1.2: gesperrt, wartet die Formation auf die Umkehrkerze (wie Butterfly und Crab); die Sperre gilt mit allem, was an der Berührung bekannt war (`sig38VetoAtTouch`)
  const vetoed = sig38VetoAtTouch(env, tf, s, touch, stateAt('BAT-08'));
  // 1216-A14.2 = B: sperrt das Tor (Spread der Berührungskerze, kein Risiko) den Einstieg am D-Level, wartet die Formation ebenso auf die Umkehrkerze
  const gateWait = !vetoed && touch ? touchGateWait(bars, side, harmonicTrade(a, d ?? null, reached, HARMONIC_PARAMS.targets, 'BAT-07', touch), touch.idx) : null;
  const waitWhy = vetoed ? SIG38_WAIT : gateWait;
  const turn = waitWhy && touch ? entryByTurn(env, tf, s, HARMONIC_PARAMS.targets, touch.idx, waitWhy, null, false) : null;
  const plain = vetoed ? null : touch;
  const freeze = turn ? (turn.lines?.freeze ?? null) : plain;
  // C-Bruch vor dem Einstieg (1213-A3); ohne Einstieg (gesperrt oder D nicht berührt) zählt jeder Wechsel nach C
  add('BAT-20', flag(harmonicBreaksC(trend, s, freeze?.idx)));
  const drawings = drawingsOf(env, tf, s, dLevel, reached, freeze, turn);
  const withDrawings = checks.map((k) => ({
    ...k,
    drawings: [...new Set(drawings.filter((z) => z.rules.includes(k.id)).map((z) => z.id))],
  }));

  const stateOf = (id: string) => checks.find((k) => k.id === id)!.state;
  // BAT-01 ist durch BAT-02 ersetzbar; D (BAT-07) fehlt nur noch
  const excused = (k: Check) => k.id === 'BAT-07' || (k.id === 'BAT-01' && stateOf('BAT-02') === 'met');
  const causesInvalid = (k: Check) =>
    (['BAT-14', 'BAT-15', 'BAT-17', 'BAT-20'].includes(k.id) && k.state === 'met') || (k.kind === 'required' && k.state === 'unmet' && !excused(k));
  const invalidBy = checks.filter(causesInvalid).map((k) => k.id);
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (stateOf('BAT-07') === 'unmet' || turn?.waiting) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('BAT', withDrawings));

  const points: Candidate['points'] = {
    X: anchorAt(bars, x.idx, x.price),
    A: anchorAt(bars, a.idx, a.price),
    B: anchorAt(bars, b.idx, b.price),
    C: anchorAt(bars, c.idx, c.price),
  };
  if (d) points.D = anchorAt(bars, d.idx, d.price);
  const candidate: Candidate = { code: 'BAT', side, tf, points, checks: withDrawings, drawings, verdict, invalidBy };
  if (turn) return withHarmonicTrade(candidate, env, tf, turn);
  const input = harmonicTrade(a, d ?? null, reached, HARMONIC_PARAMS.targets, 'BAT-07', freeze);
  const tighten = { kind: 'engulf', params: { level: dLevel, tol: HARMONIC_PARAMS.touchPips * pip } };
  const traded = withTrade(candidate, env, tf, input, false, freeze ? { entryIdx: freeze.idx, from: a.price, targets: HARMONIC_PARAMS.targets, tighten } : undefined);
  return movedStopDrawings(traded, bars);
}

/** Nach dem Engulf läuft die Stop-Linie Z-BAT-07/08 ab der Kerze, die den Stop nachzog, auf dem geltenden Stop (wie Z-ABCD-07) */
function movedStopDrawings(c: Candidate, bars: readonly FormationBar[]): Candidate {
  const status = c.trade?.status;
  if (!status?.tightened || status.stopMovedIdx === undefined) return c;
  const from = bars[status.stopMovedIdx].time;
  const drawings = c.drawings.map((d): Drawing => {
    if (d.id === 'Z-BAT-07') return { ...d, anchors: [{ time: from, price: status.stopNow }] };
    if (d.id === 'Z-BAT-08') return { ...d, anchors: [{ ...d.anchors[0], price: status.stopNow }] };
    return d;
  });
  return { ...c, drawings };
}

function drawingsOf(env: Env, tf: ContextTimeframe, s: XabcdShape, dLevel: number, reached: boolean, freeze: HarmonicFreeze | null, turn: HarmonicEntry | null): Drawing[] {
  const bars = env.views.get(tf)!.bars;
  const lastTime = bars[bars.length - 1].time;
  const { x, a, b, c, d, side, abcd } = s;
  const out: Drawing[] = [
    { id: 'Z-BAT-01', tool: 'zigzag', anchors: zigOf(bars, s, reached), rules: ids('BAT', [1, 3, 4, 5, 6, 7]), side },
    {
      id: 'Z-BAT-02',
      tool: 'fib',
      anchors: [anchorAt(bars, x.idx, x.price), anchorAt(bars, a.idx, a.price)],
      levels: [B.bLevel, B.bExclude, B.dLevel],
      rules: ids('BAT', [5, 7, 14]),
      side,
    },
    {
      id: 'Z-BAT-03',
      tool: 'fib',
      anchors: [anchorAt(bars, a.idx, a.price), anchorAt(bars, b.idx, b.price)],
      levels: [B.cMin],
      rules: ids('BAT', [6]),
      side,
    },
    { id: 'Z-BAT-04', tool: 'hline', anchors: [anchorAt(bars, c.idx, abcd.level1)], levels: [1], rules: ids('BAT', [8, 9]), side },
    {
      id: 'Z-BAT-05',
      tool: 'zone',
      anchors: [anchorAt(bars, c.idx, Math.min(abcd.level1, dLevel)), { time: lastTime, price: Math.max(abcd.level1, dLevel) }],
      rules: ids('BAT', [8, 9]),
      side,
    },
  ];
  if (d && reached) {
    const t = HARMONIC_PARAMS.targets;
    out.push({
      id: 'Z-BAT-06',
      tool: 'fib',
      anchors: [anchorAt(bars, a.idx, a.price), anchorAt(bars, d.idx, turn?.lines ? turn.fibEnd! : harmonicTargetEnd(a, d, freeze, t.stop))],
      levels: [t.tp1, t.tp2],
      rules: TRADE_RULES,
      side,
    });
    // Der Stop ist eingefroren und steht als eigene Linie, nicht als Level der mitlaufenden Ziel-Fib
    if (freeze) out.push(...frozenStopDrawings(['Z-BAT-07', 'Z-BAT-08'], bars, freeze, turn?.lines ? turn.lines.stop : harmonicStop(a, freeze, t.stop), side));
    if (freeze) out.push(...frozenEntryDrawings(['Z-BAT-09', 'Z-BAT-10'], bars, freeze, side));
  }
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('BAT', tf, BAT_CHECK_IDS, RULES);

/** BAT-01 ☐ zählt nicht, wenn BAT-02 es ersetzt */
const misses = (cand: Candidate): number => {
  const replaced = cand.checks.find((k) => k.id === 'BAT-02')?.state === 'met';
  return cand.checks.filter(
    (k) => (FORM_IDS.includes(k.id) && k.state === 'unmet' && !(replaced && k.id === 'BAT-01')) || (POINT_EXCLUSIONS.includes(k.id) && k.state === 'met'),
  ).length;
};

/** Sucht je geladener Zeiteinheit (hoch → tief) die letzten Punkte X, A, B, C und misst D */
export const analyzeBat = (ctx: FormationContext, t: number): BatAnalysis[] => analyzeXabcd(ctx, t, evaluate, misses, empty);

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen, sind die Prüfungen nicht messbar */
export const checkBatCandidate = (ctx: FormationContext, t: number, input: BatPointsInput): Candidate => checkXabcd(ctx, t, input, evaluate, empty);
