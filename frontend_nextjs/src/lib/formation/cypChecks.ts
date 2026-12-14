/**
 * Cypher (CYP): Prüfung je Bedingungs-ID und Zeichnungen Z-CYP-01 bis Z-CYP-07.
 * `analyzeCyp` sucht je geladener Zeiteinheit die letzten Punkte X, A, B, C aus den Wendepunkten und misst D;
 * `checkCypCandidate` prüft eigene Punkte, auch wenn sie keine Formation ergeben (Zeichnung und ☐ gibt es trotzdem).
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (CYP-07, CYP-11, CYP-15, CYP-17) heißt ☑ „liegt vor“, bei Ausschlüssen also
 * „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“ (CYP-02 ohne höhere Zeiteinheit im Kontext).
 * Nur CYP-07 nutzt 1 Pip Toleranz; CYP-03, CYP-04 und die Ausschluss-Level werden ohne Pip-Toleranz geprüft.
 * Die Divergenz (CYP-05) und der RSI (CYP-06) am C sind Pflicht, der RSI am D (CYP-08) nur Verstärkung.
 */
import type { FormationContext } from './context';
import { outward } from './frz';
import { closedBeyondBLimit, closedBeyondCLimit, extensionOfC, levelBC, levelXC, lenXC, retraceXC } from './cyp';
import { analyzeLib } from './libChecks';
import { CYP_PARAMS, HARMONIC_PARAMS, type ContextTimeframe } from './params';
import { fibPrice, targetEnd } from './trade';
import { harmonicFreeze, withTrade, type TradeInput } from './tradeApply';
import { dirSide, higherTrendTf, type Env } from './reasons';
import { divergenceOf, rsiExtreme } from './sig';
import { exemptFor, settle } from './settle';
import {
  alternates,
  analyzeXabcd,
  anchorAt,
  atrDistance,
  checkXabcd,
  fractalDone,
  harmonicBreaksC,
  ids,
  reaches,
  retraceXA,
  levelXA,
  lowerReversal,
  unmeasurable,
  zigOf,
  zonesNear,
  type XabcdAnalysis,
  type XabcdInput,
  type XabcdShape,
  pivotIdxOf,
} from './xabcd';
import { TRADE_RULES, type Candidate, type Check, type CheckState, type Drawing, type RuleKind, type RuleStatus, type Side, type Verdict } from './types';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'CYP-01': ['required', 'confirmed'],
  'CYP-02': ['required', 'confirmed'],
  'CYP-03': ['required', 'confirmed'],
  'CYP-04': ['required', 'confirmed'],
  'CYP-05': ['required', 'confirmed'],
  'CYP-06': ['required', 'confirmed'],
  'CYP-07': ['required', 'confirmed'],
  'CYP-08': ['bonus', 'secondary'],
  'CYP-09': ['bonus', 'confirmed'],
  'CYP-10': ['bonus', 'confirmed'],
  'CYP-11': ['exclusion', 'assumption'],
  'CYP-12': ['bonus', 'secondary'],
  'CYP-13': ['bonus', 'confirmed'],
  'CYP-15': ['exclusion', 'assumption'],
  'CYP-16': ['bonus', 'secondary'],
  'CYP-17': ['exclusion', 'assumption'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const CYP_CHECK_IDS: readonly string[] = Object.keys(RULES);

/** Bedingungen, an denen die Auswahl der Punkte misst: Form, Vorlauf (Divergenz, RSI) und der Ausschluss der Punkte */
const FORM_IDS = ['CYP-01', 'CYP-03', 'CYP-04', 'CYP-05', 'CYP-06'];
const POINT_EXCLUSIONS = ['CYP-11', 'CYP-15'];

export type CypPointsInput = XabcdInput;
export type CypAnalysis = XabcdAnalysis;

/** Libra-Ergebnisse für CYP-10; werden nur bei Bedarf gerechnet */
type Libras = () => readonly Candidate[];

const P = CYP_PARAMS;
const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

const mk = (id: string, state: CheckState, value?: number): Check => {
  const [kind, status] = RULES[id];
  return { id, kind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

/** CYP-10: ein Libra-Einstieg (LIB-12) derselben Richtung liegt höchstens `near` vom Cypher-Einstieg; E gilt erst mit der Berührung K (LIB-12) */
const libraAtEntry = (libras: readonly Candidate[], tf: ContextTimeframe, side: Side, entry: number, near: number): boolean =>
  libras.some((l) => l.tf === tf && l.side === side && l.verdict !== 'invalid' && l.points.E !== undefined && l.points.K !== undefined && Math.abs(l.points.E.price - entry) <= near);

function evaluate(env: Env, tf: ContextTimeframe, s: XabcdShape, pip: number, libras: Libras): Candidate {
  const view = env.views.get(tf)!;
  const trend = env.trends.get(tf)!;
  const { bars } = view;
  const last = bars.length - 1;
  const { x, a, b, c, d, es, cs, side } = s;
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number) => checks.push(mk(id, state, value));

  // Struktur: Impuls X → A, neuer Impuls B → C jenseits von A, vier fertige Fraktale
  const impulse = trend.pivots.some((p) => p.idx === pivotIdxOf(a) && p.side === cs && p.kind === 'impulse');
  const extC = extensionOfC(s);
  const structure =
    fractalDone(bars, x, es) &&
    fractalDone(bars, a, cs) &&
    fractalDone(bars, b, es) &&
    fractalDone(bars, c, cs) &&
    impulse &&
    alternates(s) &&
    extC !== null &&
    extC > 0;
  add('CYP-01', flag(structure));

  const higher = higherTrendTf(env, tf);
  const higherDir = higher ? env.trends.get(higher)?.dir : null;
  add('CYP-02', higherDir ? flag(dirSide(higherDir) === side) : U);

  // Vorlauf: Korrektur, zweiter Impuls, Divergenz und RSI am C
  const rB = retraceXA(s, b.price);
  add('CYP-03', flag(outward(es, b.price) >= outward(es, levelXA(s, P.bLevel))), rB ?? undefined);
  add('CYP-04', flag(outward(cs, c.price) >= outward(cs, levelXA(s, -P.cExtension))), extC ?? undefined);
  const div = divergenceOf(trend, cs, a.idx, c.idx);
  add('CYP-05', div === null || div.a.wave === null || div.b.wave === null ? U : flag(div.strict));
  const rsiC = view.rsi[c.idx] ?? null;
  add('CYP-06', rsiC === null ? U : tri(rsiExtreme(rsiC, side === 'buy' ? 'sell' : 'buy')), rsiC ?? undefined);

  // Vollendung an 0.786 der Fib X → C
  const rD = d ? retraceXC(s, d.price) : null;
  add('CYP-07', flag(d !== null && reaches(rD, P.dLevel, lenXC(s), pip)), rD ?? undefined);
  const reached = checks.find((k) => k.id === 'CYP-07')!.state === 'met';

  // Signal und Ort am D
  const entry = levelXC(s, P.dLevel);
  const atr = view.atr[d ? d.idx : last] ?? null;
  const rsiD = d ? (view.rsi[d.idx] ?? null) : null;
  add('CYP-08', rsiD === null ? U : tri(rsiExtreme(rsiD, side)), rsiD ?? undefined);
  add('CYP-09', flag(zonesNear(env, tf, s, d && reached ? d.price : entry, 0, reached).length > 0));
  add('CYP-10', atr === null ? U : flag(libraAtEntry(libras(), tf, side, entry, P.nearAtr * atr)));

  // Ausschluss und PRZ
  add('CYP-11', flag(closedBeyondCLimit(bars, s)));
  const prz = atrDistance(levelBC(s, P.bcInversion), entry, atr);
  add('CYP-12', prz === null ? U : flag(prz <= P.nearAtr), prz ?? undefined);
  add('CYP-13', flag(HARMONIC_PARAMS.highTimeframes.includes(tf)));
  add('CYP-15', flag(closedBeyondBLimit(bars, s)));
  // 1209-A21.2: Umkehrkerze nach D in der nächsttieferen Zeiteinheit (in M15: M5)
  add('CYP-16', lowerReversal(env, tf, s));
  // Vorab: das Level muss auf der D-Seite von C liegen, sonst kein Handel (1125-A1, `harmonicFreeze`)
  const freeze = reached ? harmonicFreeze(bars, s, entry, HARMONIC_PARAMS.touchPips * pip, true) : null;
  // CYP-17 (1214-A1, Annahme): der Trend bricht C vor dem Einstieg wie GAR-24 (`harmonicBreaksC`); ohne Einstieg jederzeit nach C
  add('CYP-17', flag(harmonicBreaksC(trend, s, freeze?.idx)));

  const drawings = drawingsOf(env, tf, s, reached);
  const withDrawings = checks.map((k) => ({
    ...k,
    drawings: [...new Set(drawings.filter((z) => z.rules.includes(k.id)).map((z) => z.id))],
  }));

  // CYP-07 (Endpunkt) wartet nur: im Aufbau
  const causesInvalid = (k: Check) =>
    (['CYP-11', 'CYP-15', 'CYP-17'].includes(k.id) && k.state === 'met') || (k.kind === 'required' && k.state === 'unmet' && k.id !== 'CYP-07');
  const invalidBy = checks.filter(causesInvalid).map((k) => k.id);
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (!reached) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('CYP', withDrawings));

  const points: Candidate['points'] = {
    X: anchorAt(bars, x.idx, x.price),
    A: anchorAt(bars, a.idx, a.price),
    B: anchorAt(bars, b.idx, b.price),
    C: anchorAt(bars, c.idx, c.price),
  };
  if (d) points.D = anchorAt(bars, d.idx, d.price);
  const candidate: Candidate = { code: 'CYP', side, tf, points, checks: withDrawings, drawings, verdict, invalidBy };
  // Einstieg am Level 0.786 der Fib X → C, Stop fest am Einstieg (E-8 a: Fib C → Einstiegslevel), TP1 aus der Fib C → D
  // TP2 (Fib C → D, 0.618) läuft wie TP1; der Stand nach dem Einstieg läuft ab der ersten Berührung des Einstiegslevels
  // Ende der Ziel-Fib höchstens am Stop: ein Docht jenseits des Stops ohne Schluss zieht die Ziele nicht weiter (1121-A14.1)
  const stop = fibPrice(c.price, entry, -P.targets.stop);
  const end = d ? targetEnd(c.price, d.price, stop) : null;
  const trade: TradeInput = reached && d && end !== null && freeze
    ? {
        entry,
        stop,
        tp1: fibPrice(c.price, end, P.targets.tp1),
        tp2: fibPrice(c.price, end, P.targets.tp2),
        reason: {},
      }
    : { entry: null, stop: null, tp1: null, reason: { entry: 'CYP-07', stop: 'CYP-07', tp1: 'CYP-07' } };
  return withTrade(candidate, env, tf, trade, false, freeze ? { entryIdx: freeze.idx, from: c.price, targets: P.targets } : undefined);
}

function drawingsOf(env: Env, tf: ContextTimeframe, s: XabcdShape, reached: boolean): Drawing[] {
  const bars = env.views.get(tf)!.bars;
  const lastTime = bars[bars.length - 1].time;
  const { x, a, b, c, d, side } = s;
  const out: Drawing[] = [
    { id: 'Z-CYP-01', tool: 'fib', anchors: [anchorAt(bars, x.idx, x.price), anchorAt(bars, a.idx, a.price)], levels: [P.bLevel, -P.cExtension, -P.cExclude], rules: ids('CYP', [3, 4, 11, 15]), side },
    { id: 'Z-CYP-02', tool: 'fib', anchors: [anchorAt(bars, x.idx, x.price), anchorAt(bars, c.idx, c.price)], levels: [P.dLevel], rules: ids('CYP', [7]), side },
    { id: 'Z-CYP-04', tool: 'fib', anchors: [anchorAt(bars, b.idx, b.price), anchorAt(bars, c.idx, c.price)], levels: [P.bcInversion], rules: ids('CYP', [12]), side },
    { id: 'Z-CYP-05', tool: 'zigzag', anchors: zigOf(bars, s, reached), rules: ids('CYP', [1, 3, 4, 7]), side },
  ];
  if (d && reached) {
    const t = P.targets;
    // Ende der Ziel-Fib höchstens am Stop wie TP1/TP2 im Handel (1121-A14.1); der Punkt D bleibt am Docht
    const end = targetEnd(c.price, d.price, fibPrice(c.price, levelXC(s, P.dLevel), -t.stop));
    out.push({ id: 'Z-CYP-03', tool: 'fib', anchors: [anchorAt(bars, c.idx, c.price), anchorAt(bars, d.idx, end)], levels: [t.tp1, t.tp2], rules: TRADE_RULES, side });
    out.push({ id: 'Z-CYP-06', tool: 'marker', anchors: [anchorAt(bars, c.idx, c.price), anchorAt(bars, d.idx, d.price), { time: lastTime, price: levelXC(s, P.dLevel) }], rules: TRADE_RULES, side });
    // Stop fest am Einstieg (CYP `## Handel` E-8 (a)): Fib C → Einstiegslevel, nicht C → äußerster Docht; die Ziele in Z-CYP-03 folgen dem neuen Extrem
    out.push({ id: 'Z-CYP-07', tool: 'fib', anchors: [anchorAt(bars, c.idx, c.price), anchorAt(bars, d.idx, levelXC(s, P.dLevel))], levels: [-t.stop], rules: TRADE_RULES, side });
  }
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('CYP', tf, CYP_CHECK_IDS, RULES);

const misses = (cand: Candidate): number =>
  cand.checks.filter((k) => (FORM_IDS.includes(k.id) && k.state === 'unmet') || (POINT_EXCLUSIONS.includes(k.id) && k.state === 'met')).length;

/** Libra aller geladenen Zeiteinheiten ohne LIB-09 (sonst riefen sich beide Erkennungen gegenseitig auf); eine Rechnung je Aufruf */
const librasOf = (ctx: FormationContext, t: number, harmonics?: readonly Candidate[]): Libras => {
  let cache: readonly Candidate[] | null = null;
  return () => (cache ??= analyzeLib(ctx, t, { withCypher: false, harmonics }).map((a) => a.candidate));
};

/** Libra zum Schluss einer Einstiegskerze, je Kontext und Zeitpunkt einmal gerechnet (1209-A36) */
const entryLibras = new WeakMap<FormationContext, Map<number, Libras>>();
// CYP-10 liest Urteil, E und K der Libra; die hängen nicht an Gartley und Bat (LIB-10 ist nur Verstärkung): ohne deren Suche (`harmonics: []`)
const entryLibrasOf = (ctx: FormationContext, t: number): Libras => {
  let byTime = entryLibras.get(ctx);
  if (!byTime) entryLibras.set(ctx, (byTime = new Map()));
  let libras = byTime.get(t);
  if (!libras) byTime.set(t, (libras = librasOf(ctx, t, [])));
  return libras;
};

/** Sucht je geladener Zeiteinheit (hoch → tief) die letzten Punkte X, A, B, C und misst D; `harmonics` sind schon gerechnete Ergebnisse von Gartley und Bat für LIB-10 der Libra */
export function analyzeCyp(ctx: FormationContext, t: number, harmonics?: readonly Candidate[]): CypAnalysis[] {
  const libras = librasOf(ctx, t, harmonics);
  // 1209-A36: die Messung am Einstieg (Umgebung mit Zonen zu einem früheren Schluss) liest die Libra dieses Schlusses (CYP-10)
  const librasAt = (env: Env): Libras => (env.t === t || env.withZones ? libras : entryLibrasOf(ctx, env.t));
  return analyzeXabcd(ctx, t, (env, tf, s, pip) => evaluate(env, tf, s, pip, librasAt(env)), misses, empty);
}

/** Prüft eigene Punkte; `libras` ersetzt die gemessenen Ergebnisse der Libra (CYP-10) */
export function checkCypCandidate(ctx: FormationContext, t: number, input: CypPointsInput, libras?: readonly Candidate[]): Candidate {
  const provider: Libras = libras ? () => libras : librasOf(ctx, t);
  return checkXabcd(ctx, t, input, (env, tf, s, pip) => evaluate(env, tf, s, pip, provider), empty);
}
