/**
 * Crab (CRB) mit Variante Deep Crab: Prüfung je Bedingungs-ID und Zeichnungen Z-CRB-01 bis Z-CRB-05.
 * `analyzeCrb` sucht je geladener Zeiteinheit die letzten Punkte X, A, B, C aus den Wendepunkten und misst D;
 * `checkCrbCandidate` prüft eigene Punkte, auch wenn sie keine Formation ergeben (Zeichnung und ☐ gibt es trotzdem).
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (CRB-03, CRB-05, CRB-07, CRB-09) heißt ☑ „liegt vor“, bei Ausschlüssen
 * also „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“ (CRB-16 ohne tiefere Zeiteinheit im Kontext).
 * Pflicht-Level (CRB-02, CRB-04, CRB-06, CRB-08) gelten bis 1 Pip davor als berührt
 * (1209-A20.3), Ausschluss-Level werden ohne Toleranz geprüft.
 * Die Bedingungen beider Varianten (CRB-06 bis CRB-09, CRB-10, CRB-11) werden immer gemessen; die Crab gilt bei CRB-06 ☑ und
 * CRB-07 ☐, die Deep Crab bei CRB-08 ☑ und CRB-09 ☐, und für eine gültige Formation genügt eine der beiden Varianten.
 * Steht die Variante fest, tragen die Bedingungen der anderen `inactive`: sie gelten nicht und zählen in der Anzeige nicht mit.
 */
import type { FormationContext } from './context';
import { levelBC } from './cyp';
import { dTargetOfCrab, zonesNearOutsideX } from './crb';
import { CRB_PARAMS, FIB_PARAMS, HARMONIC_PARAMS, type ContextTimeframe } from './params';
import { frozenEntryDrawings, frozenStopDrawings } from './tradeApply';
import { harmonicEntry, withHarmonicTrade, type HarmonicEntry } from './harmonicEntry';
import type { Env } from './reasons';
import { divergenceOf, rsiExtreme } from './sig';
import { exemptFor, settle } from './settle';
import {
  alternates,
  analyzeXabcd,
  anchorAt,
  atrDistance,
  checkXabcd,
  closedBeyondB,
  fractalDone,
  harmonicBreaksC,
  ids,
  lowerReversal,
  retraceXA,
  reaches,
  lenAB,
  unmeasurable,
  zigOf,
  type XabcdAnalysis,
  type XabcdInput,
  type XabcdShape,
  pivotIdxOf,
} from './xabcd';
import { TRADE_RULES, type Candidate, type Check, type CheckState, type Drawing, type RuleKind, type RuleStatus, type Verdict } from './types';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'CRB-01': ['required', 'secondary'],
  'CRB-02': ['required', 'secondary'],
  'CRB-03': ['exclusion', 'secondary'],
  'CRB-04': ['required', 'secondary'],
  'CRB-05': ['required', 'secondary'],
  'CRB-06': ['required', 'secondary'],
  'CRB-07': ['exclusion', 'secondary'],
  'CRB-08': ['required', 'secondary'],
  'CRB-09': ['exclusion', 'secondary'],
  'CRB-10': ['bonus', 'secondary'],
  'CRB-11': ['bonus', 'secondary'],
  'CRB-12': ['bonus', 'secondary'],
  'CRB-13': ['bonus', 'secondary'],
  'CRB-14': ['bonus', 'secondary'],
  'CRB-15': ['bonus', 'secondary'],
  'CRB-16': ['bonus', 'secondary'],
  'CRB-17': ['exclusion', 'assumption'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const CRB_CHECK_IDS: readonly string[] = Object.keys(RULES);

/** Bedingungen, an denen die Auswahl der Punkte misst: Form (X → A, C), eine der beiden Varianten und der Ausschluss von C */
const FORM_IDS = ['CRB-01', 'CRB-02'];
const POINT_EXCLUSIONS = ['CRB-03'];

export type CrbPointsInput = XabcdInput;
export type CrbAnalysis = XabcdAnalysis;

const P = CRB_PARAMS;
const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

const mk = (id: string, state: CheckState, value?: number): Check => {
  const [kind, status] = RULES[id];
  return { id, kind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

type StateOf = (id: string) => CheckState;

const isCrab = (stateOf: StateOf): boolean => stateOf('CRB-06') === 'met' && stateOf('CRB-07') === 'unmet';
const isDeepCrab = (stateOf: StateOf): boolean => stateOf('CRB-08') === 'met' && stateOf('CRB-09') === 'unmet';
const variantOk = (stateOf: StateOf): boolean => isCrab(stateOf) || isDeepCrab(stateOf);

/** Bedingungen, die nur für die jeweils andere Variante gelten; ohne Variante gilt jede */
const otherVariantIds = (stateOf: StateOf): string[] => {
  if (isCrab(stateOf)) return ['CRB-08', 'CRB-09', 'CRB-11'];
  if (isDeepCrab(stateOf)) return ['CRB-06', 'CRB-07', 'CRB-10'];
  return [];
};

/** Kleinster Abstand (in ATR) zwischen dem Ziel-D und den Rückprojektionen der Strecke B → C; null ohne ATR */
const nearestInversion = (s: XabcdShape, ratios: readonly number[], dTarget: number, atr: number | null): number | null => {
  const dists = ratios.map((r) => atrDistance(levelBC(s, r), dTarget, atr));
  return dists.includes(null) ? null : Math.min(...(dists as number[]));
};

function evaluate(env: Env, tf: ContextTimeframe, s: XabcdShape, pip: number): Candidate {
  const view = env.views.get(tf)!;
  const trend = env.trends.get(tf)!;
  const { bars } = view;
  const last = bars.length - 1;
  const { x, a, b, c, d, es, cs, side, abcd } = s;
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number) => checks.push(mk(id, state, value));

  // Gemeinsamer Kern: Impuls X → A, C an 0.382 bis unter 0.886, D an 1.618, Bruch von B
  const impulse = trend.pivots.some((p) => p.idx === pivotIdxOf(a) && p.side === cs && p.kind === 'impulse');
  add('CRB-01', flag(fractalDone(bars, x, es) && fractalDone(bars, a, cs) && impulse && alternates(s)));
  const rC = abcd.depth;
  add('CRB-02', flag(reaches(rC, P.cMin, lenAB(s), pip)), rC ?? undefined);
  add('CRB-03', rC === null ? U : flag(rC >= P.cExclude), rC ?? undefined);
  const rD = d ? retraceXA(s, d.price) : null;
  const xaLen = Math.abs(a.price - x.price);
  add('CRB-04', flag(d !== null && reaches(rD, 1 + P.dExtension, xaLen, pip)), rD ?? undefined);
  const reached = checks.find((k) => k.id === 'CRB-04')!.state === 'met';
  add('CRB-05', flag(closedBeyondB(bars, s)));

  // Varianten: B der Crab 0.382 bis unter 0.786, B der Deep Crab 0.886 bis unter 1.0
  const rB = retraceXA(s, b.price);
  add('CRB-06', flag(reaches(rB, P.crabBMin, xaLen, pip)), rB ?? undefined);
  add('CRB-07', rB === null ? U : flag(rB >= P.crabBExclude), rB ?? undefined);
  add('CRB-08', flag(reaches(rB, P.deepBMin, xaLen, pip)), rB ?? undefined);
  add('CRB-09', rB === null ? U : flag(rB >= P.deepBExclude), rB ?? undefined);

  // Filter: PRZ-Level am D, Zone, Signal am D, Zeiteinheit
  const dTarget = dTargetOfCrab(s);
  const atr = view.atr[d ? d.idx : last] ?? null;
  const crabPrz = nearestInversion(s, P.crabInversions, dTarget, atr);
  add('CRB-10', crabPrz === null ? U : flag(crabPrz <= P.nearAtr), crabPrz ?? undefined);
  const deepPrz = nearestInversion(s, P.deepInversions, dTarget, atr);
  add('CRB-11', deepPrz === null ? U : flag(deepPrz <= P.nearAtr), deepPrz ?? undefined);
  add('CRB-12', flag(zonesNearOutsideX(env, tf, s, d && reached ? d.price : dTarget, 0, reached).length > 0));
  const rsiD = d ? (view.rsi[d.idx] ?? null) : null;
  add('CRB-13', rsiD === null ? U : tri(rsiExtreme(rsiD, side)), rsiD ?? undefined);
  const div = d ? divergenceOf(trend, es, b.idx, d.idx) : null;
  add('CRB-14', !div || div.a.wave === null || div.b.wave === null ? U : flag(div.tie));
  add('CRB-15', flag(HARMONIC_PARAMS.highTimeframes.includes(tf)));
  add('CRB-16', lowerReversal(env, tf, s));

  const stateOf = (id: string) => checks.find((k) => k.id === id)!.state;
  // Einstieg (1209-A20.2): RSI am D im Extrem an der Berührung, sonst Umkehrkerze (harmonicEntry); Stop dann eingefroren
  const entry = harmonicEntry(env, tf, s, { dTarget, tol: HARMONIC_PARAMS.touchPips * pip, reached, targets: P.targets, reachedRule: 'CRB-04', reversalRule: 'CRB-16', rsiRule: 'CRB-13' });
  // die RSI-Zeile zeigt den Wert an der Berührung
  if (entry.rsi) checks[checks.findIndex((k) => k.id === 'CRB-13')] = mk('CRB-13', entry.rsi.state, entry.rsi.value);
  // C-Bruch vor dem Einstieg (1213-A3)
  add('CRB-17', flag(harmonicBreaksC(trend, s, entry.run?.entryIdx ?? entry.turnIdx)));
  const drawings = drawingsOf(env, tf, s, reached, entry);
  const inactiveIds = otherVariantIds(stateOf);
  const withDrawings: Check[] = checks.map((k) => ({
    ...k,
    drawings: [...new Set(drawings.filter((z) => z.rules.includes(k.id)).map((z) => z.id))],
    ...(inactiveIds.includes(k.id) ? { inactive: true } : {}),
  }));

  // Bruch von B (CRB-05) und D (CRB-04) fehlen nur noch: im Aufbau
  const pending = (id: string) => id === 'CRB-04' || id === 'CRB-05';
  const variantIds = ['CRB-06', 'CRB-07', 'CRB-08', 'CRB-09'];
  // Passt keine Variante, nennt der Hinweis die verfehlten Variantenregeln (☐ bei den Pflichten, ☑ bei den Ausschlüssen)
  const variantMissed = (k: Check) => variantIds.includes(k.id) && (k.kind === 'exclusion' ? k.state === 'met' : k.state === 'unmet');
  const causesInvalid = (k: Check) =>
    ((k.id === 'CRB-03' || k.id === 'CRB-17') && k.state === 'met') ||
    (!variantOk(stateOf) && variantMissed(k)) ||
    (k.kind === 'required' && k.state === 'unmet' && !pending(k.id) && !variantIds.includes(k.id));
  const invalidBy = checks.filter(causesInvalid).map((k) => k.id);
  let verdict: Verdict = 'valid';
  if (!variantOk(stateOf) || invalidBy.length > 0) verdict = 'invalid';
  else if (entry.waiting || checks.some((k) => pending(k.id) && k.state === 'unmet')) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('CRB', withDrawings));

  const points: Candidate['points'] = {
    X: anchorAt(bars, x.idx, x.price),
    A: anchorAt(bars, a.idx, a.price),
    B: anchorAt(bars, b.idx, b.price),
    C: anchorAt(bars, c.idx, c.price),
  };
  if (d) points.D = anchorAt(bars, d.idx, d.price);
  const candidate: Candidate = { code: 'CRB', side, tf, points, checks: withDrawings, drawings, verdict, invalidBy };
  return withHarmonicTrade(candidate, env, tf, entry);
}

function drawingsOf(env: Env, tf: ContextTimeframe, s: XabcdShape, reached: boolean, entry: HarmonicEntry): Drawing[] {
  const bars = env.views.get(tf)!.bars;
  const { x, a, b, c, d, side } = s;
  const [low, strong, far, deep] = [FIB_PARAMS.retrace[0], FIB_PARAMS.retrace[2], FIB_PARAMS.levels[4], FIB_PARAMS.lastLevel];
  const out: Drawing[] = [
    {
      id: 'Z-CRB-01',
      tool: 'fib',
      anchors: [anchorAt(bars, x.idx, x.price), anchorAt(bars, a.idx, a.price)],
      levels: [low, strong, far, deep, P.deepBExclude, 1 + P.dExtension],
      rules: ids('CRB', [4, 6, 7, 8, 9]),
      side,
    },
    { id: 'Z-CRB-02', tool: 'fib', anchors: [anchorAt(bars, a.idx, a.price), anchorAt(bars, b.idx, b.price)], levels: [low, far, deep], rules: ids('CRB', [2, 3]), side },
    {
      id: 'Z-CRB-03',
      tool: 'fib',
      anchors: [anchorAt(bars, b.idx, b.price), anchorAt(bars, c.idx, c.price)],
      levels: [...new Set([...P.deepInversions, ...P.crabInversions])],
      rules: ids('CRB', [10, 11]),
      side,
    },
    { id: 'Z-CRB-05', tool: 'zigzag', anchors: zigOf(bars, s, reached), rules: ids('CRB', [1, 2, 3, 4, 5, 6, 7, 8, 9]), side },
  ];
  if (d && reached) {
    const t = P.targets;
    out.push({ id: 'Z-CRB-04', tool: 'fib', anchors: [anchorAt(bars, a.idx, a.price), anchorAt(bars, d.idx, entry.fibEnd!)], levels: [t.tp1, t.tp2], rules: TRADE_RULES, side });
    if (entry.lines) out.push(...frozenStopDrawings(['Z-CRB-06', 'Z-CRB-07'], bars, entry.lines.freeze, entry.lines.stop, side));
    if (entry.lines) out.push(...frozenEntryDrawings(['Z-CRB-08', 'Z-CRB-09'], bars, entry.lines.freeze, side));
  }
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('CRB', tf, CRB_CHECK_IDS, RULES);

const misses = (cand: Candidate): number => {
  const state = (id: string) => cand.checks.find((k) => k.id === id)!.state;
  const unmetForm = FORM_IDS.filter((id) => state(id) === 'unmet').length;
  const excluded = POINT_EXCLUSIONS.filter((id) => state(id) === 'met').length;
  return unmetForm + excluded + (variantOk(state) ? 0 : 1);
};

/** Sucht je geladener Zeiteinheit (hoch → tief) die letzten Punkte X, A, B, C und misst D */
export const analyzeCrb = (ctx: FormationContext, t: number): CrbAnalysis[] => analyzeXabcd(ctx, t, evaluate, misses, empty, undefined, true);

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen, sind die Prüfungen nicht messbar */
export const checkCrbCandidate = (ctx: FormationContext, t: number, input: CrbPointsInput): Candidate => checkXabcd(ctx, t, input, evaluate, empty);
