/**
 * Kopf-Schulter (OBO, TOBO): Prüfung je Bedingungs-ID und Zeichnungen Z-OBO-01 bis Z-OBO-08.
 * `analyzeObo` sucht je geladener Zeiteinheit und je Seite die Punkte LS, N1, K, N2, RS und misst den Nackenbruch;
 * `checkOboCandidate` prüft eigene Punkte.
 *
 * Lesart der Zustände: bei Pflicht und Verstärkung heißt ☑ „die Bedingung gilt“, bei den Ausschlüssen OBO-13 und OBO-14
 * „liegt vor“ (also ausgeschlossen). OBO-05 ist ☑, wenn zwischen N1 und N2 der Trend nicht gedreht hat (keine zwei Schlüsse in Folge jenseits der Zone von N1). OBO-06 gilt auch,
 * wenn OBO-07 ☑ ist (Ausnahme). OBO-13 wird allein mit Schlüssen der Formations-Zeiteinheit gemessen: ein Schluss in einer tieferen
 * Zeiteinheit zählt nicht. Ist die rechte Schulter noch nicht fertig, sind alle Bedingungen, die sie brauchen, nicht messbar.
 * Verkauf (OBO) nach Hochs LS, K, RS; Kauf (TOBO) nach Tiefs.
 *
 * Handel (1203-P1 Schritt 3): Einstieg am Schluss der Bruchkerze (`entryIdx = brk`), Stop = Spitze der rechten Schulter, ein festes Ziel (Hals − h).
 * Nach dem Einstieg rechnet `tradeStatusOf` den Stand (offen, Stop, Ziel). Die Auswahl läuft über die gemeinsame Suche (`tradeSearchOf`, tradeSelect.ts):
 * ein beendeter Handel ist keine Basis mehr, ein laufender behält den Platz auch auf einer früheren Basis (Punkte und Einstieg sind ab dem Nackenbruch fest).
 */
import type { FormationContext, TimeframeView } from './context';
import { formationCloses, formationTrendDir } from './trdFormation';
import { innerLevels, swingsAfter } from './lib';
import { fractalIndices, outward, zoneGeometry, type ZoneSide } from './frz';
import {
  basesOf,
  closedBeyondRs,
  necklineAt,
  neckBreak,
  closesInRowBeyond,
  type ObPoint,
  type OboBase,
} from './obo';
import { FRZ_PARAMS, OBO_PARAMS, type ContextTimeframe } from './params';
import { historyStart } from './shownTrade';
import { earlierIndexOf, tradeSearchOf, type Measured } from './tradeSelect';
import { withTrade, type TradeInput } from './tradeApply';
import { buildEnv, envFor, type Env } from './reasons';
import { emergencyStopOf, entryGate } from './trade';
import { openEntry } from './entryOpen';
import { tradeStatusOf } from './tradeStatus';
import { exemptFor, settle } from './settle';
import { divergenceOf, tradeSideOf } from './sig';
import { TRADE_RULES, type Anchor, type Candidate, type Check, type CheckState, type Drawing, type FormationBar, type RuleKind, type RuleStatus, type Verdict } from './types';
import { anchorAt, fractalDone, ids, unmeasurable } from './xabcd';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'OBO-01': ['required', 'confirmed'],
  'OBO-02': ['required', 'confirmed'],
  'OBO-03': ['required', 'confirmed'],
  'OBO-04': ['required', 'confirmed'],
  'OBO-05': ['required', 'confirmed'],
  'OBO-06': ['bonus', 'assumption'],
  'OBO-07': ['bonus', 'assumption'],
  'OBO-08': ['bonus', 'confirmed'],
  'OBO-09': ['bonus', 'confirmed'],
  'OBO-10': ['bonus', 'confirmed'],
  'OBO-11': ['required', 'confirmed'],
  'OBO-12': ['required', 'confirmed'],
  'OBO-13': ['exclusion', 'confirmed'],
  'OBO-14': ['exclusion', 'confirmed'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const OBO_CHECK_IDS: readonly string[] = Object.keys(RULES);

/** Bedingungen, an denen die Auswahl der Punkte misst: Form (Punkte, Verhältnisse, Vortrend) und die Ausschlüsse */
const FORM_IDS = ['OBO-01', 'OBO-02', 'OBO-03', 'OBO-04', 'OBO-05'];
const EXCLUSION_IDS = ['OBO-13', 'OBO-14'];

export interface OboPointsInput {
  tf: ContextTimeframe;
  /** Dochtspitzen: Öffnungszeit der Kerze und Preis */
  ls: Anchor;
  n1: Anchor;
  k: Anchor;
  n2: Anchor;
  /** Ohne Angabe: die rechte Schulter ist noch nicht fertig */
  rs?: Anchor;
}

export interface OboAnalysis {
  tf: ContextTimeframe;
  candidate: Candidate;
}

const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

const mk = (id: string, state: CheckState, value?: number, kind?: RuleKind): Check => {
  const [defaultKind, status] = RULES[id];
  return { id, kind: kind ?? defaultKind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

/** Ziel (E-5 a): Kopfhöhe h senkrecht unter dem Kopf bis zur Nackenlinie, ab der Nackenlinie an der Bruchkerze in Bruchrichtung abgetragen */
function targetOf(es: ZoneSide, h: number, neckAtBreak: number): number {
  return es === 'resistance' ? neckAtBreak - h : neckAtBreak + h;
}

/** Punkte einer Basis mit N1, N2 und rechter Schulter */
type Full = { ls: ObPoint; n1: ObPoint; k: ObPoint; n2: ObPoint; rs: ObPoint };

interface BreakTrade {
  /** Schluss der Bruchkerze */
  entry: number;
  /** Hals − h an der Bruchkerze (Z-OBO-05) */
  target: number;
  /** Kopfhöhe h */
  height: number;
  /** kein Handel: das Ziel liegt nicht auf der Gewinnseite des Einstiegs (1214-A2.3.1) oder die Kopfhöhe ist kürzer als der Stop-Abstand (1214-A14.2.1) */
  behind: boolean;
  /** Grund des fehlenden Handels (`behind`): sein eigener Schlüssel, damit der zweite Einstieg (1214-A2.3.1) die Kopfhöhen-Sperre nicht für ein CRV < 1 hält */
  noTrade: 'targetBehind' | 'headShort' | null;
}

/**
 * Einstieg und Ziel eines Nackenbruchs (1214-A2.3.1); `evaluate` (gezeigter Kandidat) und `lightOf` (Auswahl) lesen beide diese Werte. Schließt die Bruchkerze
 * schon jenseits des Ziels (große Bruchkerze oder steile Nackenlinie), liegt das Ziel hinter dem Einstieg. `tradeStatusOf` zählt ein Ziel nur auf der Gewinnseite,
 * der Handel bliebe bis zum Stop offen. Regelbuch: liegt der Schluss weit jenseits der Linie und passt das CRV nicht, kein Trade.
 */
function breakTradeOf(bars: readonly FormationBar[], es: ZoneSide, p: Full, brk: number): BreakTrade {
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const times = { t1: bars[p.n1.idx].time, t2: bars[p.n2.idx].time };
  const neck = (time: number) => necklineAt(times, p.n1, p.n2, time);
  const height = Math.abs(p.k.price - neck(bars[p.k.idx].time));
  const target = targetOf(es, height, neck(bars[brk].time));
  const entry = bars[brk].close;
  const targetBehind = !(outward(cs, target) > outward(cs, entry));
  // 1214-A14.2.1 (Regelbuch, ohne Kennung): ist die Kopfhöhe kürzer als der Stop-Abstand |Einstieg − rechte Schulter|, kein Trade; bei Gleichheit bleibt der Trade
  const headShort = !targetBehind && height < Math.abs(entry - p.rs.price);
  let noTrade: 'targetBehind' | 'headShort' | null = null;
  if (targetBehind) noTrade = 'targetBehind';
  else if (headShort) noTrade = 'headShort';
  return { entry, target, height, behind: noTrade !== null, noTrade };
}

/**
 * Zustände der Bedingungen, an denen die Auswahl misst (`FORM_IDS`, `EXCLUSION_IDS`): Form, Verhältnisse, Vortrend und die Ausschlüsse. `evaluate` und die
 * leichte Messung (`lightOf`) lesen dieselben Werte, also zählt `misses` in beiden gleich.
 */
function formStates(view: TimeframeView, tf: ContextTimeframe, es: ZoneSide, base: OboBase, rules: Env['rules']): Record<'OBO-01' | 'OBO-02' | 'OBO-03' | 'OBO-04' | 'OBO-05' | 'OBO-13' | 'OBO-14', CheckState> {
  const { bars } = view;
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const { ls, k, n1, n2, rs } = base;
  const rsPending = rs === null || rs.idx + FRZ_PARAMS.neighbors > bars.length - 1;
  const wanted = es === 'resistance' ? 'up' : 'down';
  // Vortrend aus dem Lauf je Reihe (`TrendTape`; 1203-P1.16: vorher eine eigene Kopie desselben Laufs)
  const trend = formationTrendDir(view, k.idx);
  const shapeOk = n1 !== null && n2 !== null && rs !== null && [ls, k, rs].every((p) => fractalDone(bars, p, es)) && [n1, n2].every((p) => fractalDone(bars, p, cs));
  let o05: CheckState = U;
  if (n1 && n2) {
    const zone = zoneGeometry(bars, n1.idx, cs);
    const edge = cs === 'support' ? zone.bottom : zone.top;
    o05 = flag(!closesInRowBeyond(bars, cs, edge, { from: n1.idx + 1, to: n2.idx, closes: formationCloses(view.trend) }));
  }
  return {
    'OBO-01': trend === null ? U : flag(trend === wanted),
    'OBO-02': rsPending ? U : flag(shapeOk),
    'OBO-03': flag(outward(es, k.price) > outward(es, ls.price)),
    'OBO-04': rs ? flag(outward(es, rs.price) < outward(es, k.price)) : U,
    'OBO-05': o05,
    'OBO-13': rs ? flag(closedBeyondRs(bars, rs, es)) : U,
    'OBO-14': flag(OBO_PARAMS.belowH1.includes(tf) && !(tf === 'M15' && rules.oboM15)),
  };
}

function evaluate(env: Env, tf: ContextTimeframe, es: ZoneSide, base: OboBase): Candidate {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const { ls, k, n1, n2, rs } = base;
  const last = bars.length - 1;
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number, kind?: RuleKind) => checks.push(mk(id, state, value, kind));

  const rsPending = rs === null || rs.idx + FRZ_PARAMS.neighbors > last;
  const brk = rs && n1 && n2 ? neckBreak(bars, cs, n1, n2, rs.idx) : null;
  const fs = formStates(view, tf, es, base, env.rules);

  // Form
  for (const id of ['OBO-01', 'OBO-02', 'OBO-03', 'OBO-04', 'OBO-05'] as const) add(id, fs[id]);
  const small = n1 && n2 && rs ? (outward(es, rs.price) - outward(es, n2.price)) / (outward(es, ls.price) - outward(es, n1.price)) : null;
  const ratioOk = small !== null && Number.isFinite(small) ? small >= OBO_PARAMS.shoulderRatio.min && small <= OBO_PARAMS.shoulderRatio.max : null;
  const long = n2 && brk !== null ? brk - n2.idx >= OBO_PARAMS.consolidation * (n2.idx - k.idx) : null;
  // OBO-06 und OBO-07 sind Annahmen (E-6): die Ausnahme „konsolidierte Schulter“ gilt auch ohne Verhältnis
  // Ist das Verhältnis ☐, entscheidet erst der Bruch über die Ausnahme (OBO-07)
  const undecided: CheckState = ratioOk === null || long === null ? U : 'unmet';
  const shoulders: CheckState = ratioOk === true || long === true ? 'met' : undecided;
  add('OBO-06', shoulders, small !== null && Number.isFinite(small) ? small : undefined);
  add('OBO-07', tri(long));

  // Ort und Kontext
  const div = divergenceOf(env.trends.get(tf)!, es, ls.idx, k.idx);
  add('OBO-08', !div || div.a.wave === null || div.b.wave === null ? U : flag(div.strict));
  add('OBO-09', flag(OBO_PARAMS.timeframes.includes(tf)));
  const parts = n1 && n2 && rs && brk !== null ? breakTradeOf(bars, es, { ls, n1, k, n2, rs }, brk) : null;
  const target = parts?.target ?? null;
  const height = parts?.height ?? null;
  const atr = brk === null ? null : (view.atr[brk] ?? null);
  let meets: boolean | null = null;
  if (target !== null && atr !== null && rs) {
    // AB=CD in der Bewegung nach der rechten Schulter: A = RS, B und C sind die folgenden Schwungpunkte (cs, es); D = C + (B − A)
    const swings = swingsAfter(bars, rs, es, last);
    meets = innerLevels(swings, rs, cs, es).some((d) => Math.abs(d - target!) <= OBO_PARAMS.nearAtr * atr);
  }
  add('OBO-10', tri(meets));

  // Signal
  add('OBO-11', n1 && n2 && rs ? flag(brk !== null) : U);
  const complete = n1 !== null && n2 !== null && rs !== null;
  const noBreak: CheckState = complete ? 'unmet' : U;
  add('OBO-12', brk !== null ? tri(view.wide[brk]) : noBreak);

  // Ausschluss
  add('OBO-13', fs['OBO-13']);
  add('OBO-14', fs['OBO-14']);

  const drawings = n1 && n2 && rs ? drawingsOf(bars, es, { ls, n1, k, n2, rs }, brk, target, height, parts?.behind === true) : [];
  const withDrawings = checks.map((c) => ({
    ...c,
    drawings: [...new Set(drawings.filter((x) => x.rules.includes(c.id)).map((x) => x.id))],
  }));

  const stateOf = (id: string) => checks.find((c) => c.id === id)!.state;
  const unmet = (id: string) => stateOf(id) === 'unmet';
  // Ohne fertige rechte Schulter oder ohne Nackenbruch ist die Formation im Aufbau
  const invalidBy = [
    ...EXCLUSION_IDS.filter((id) => stateOf(id) === 'met'),
    ...FORM_IDS.filter(unmet),
    ...(!rsPending && n1 !== null && n2 !== null && !unmet('OBO-11') && unmet('OBO-12') ? ['OBO-12'] : []),
  ];
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (rsPending || n1 === null || n2 === null || unmet('OBO-11')) verdict = 'forming';
  const unsettled = verdict;
  verdict = settle(verdict, withDrawings, exemptFor('OBO', withDrawings));
  // Der Bruch liegt vor, nur eine nicht messbare Pflicht hält das Urteil auf „im Aufbau“: die Checkliste sagt dann nicht „B nicht erreicht“
  const pointHeld = unsettled === 'valid' && verdict === 'forming';

  const points: Candidate['points'] = { LS: anchorAt(bars, ls.idx, ls.price), K: anchorAt(bars, k.idx, k.price) };
  if (n1) points.N1 = anchorAt(bars, n1.idx, n1.price);
  if (n2) points.N2 = anchorAt(bars, n2.idx, n2.price);
  if (rs) points.RS = anchorAt(bars, rs.idx, rs.price);
  // B ist der Zielpunkt des Alarms: erst setzen, wenn das Urteil nicht mehr „im Aufbau“ ist
  if (brk !== null && n1 && n2 && verdict !== 'forming') points.B = anchorAt(bars, brk, bars[brk].close);
  const candidate: Candidate = { code: 'OBO', side: tradeSideOf(es), tf, points, checks: withDrawings, drawings, verdict, invalidBy, ...(pointHeld && brk !== null ? { pointHeld, heldPoint: anchorAt(bars, brk, bars[brk].close) } : {}) };
  // Einstieg = Schluss der Ausbruchskerze (B), Stop = Spitze der rechten Schulter (OBO-13), ein festes Ziel = Hals − h (Z-OBO-05; kein TP2, 1203-P1.1).
  // 1214-A2.3.1: liegt das Ziel hinter dem Einstieg, gibt es kein Ziel und damit keinen Stand (kein Handel)
  let tp1Reason: { tp1?: string } = {};
  if (target === null) tp1Reason = { tp1: 'OBO-11' };
  else if (parts?.noTrade) tp1Reason = { tp1: parts.noTrade };
  const trade: TradeInput = {
    single: true,
    entry: brk !== null ? bars[brk].close : null,
    stop: rs ? rs.price : null,
    tp1: parts?.behind ? null : target,
    reason: { ...(brk === null ? { entry: 'OBO-11' } : {}), ...(rs ? {} : { stop: 'OBO-02' }), ...tp1Reason },
  };
  // Stand nach dem Einstieg: Einstiegskerze = Bruchkerze, Not-SL mit der ATR dieser Kerze (Einstieg am Schluss, 1203-P1.3)
  return withTrade(candidate, env, tf, trade, true, brk === null ? undefined : { entryIdx: brk, fixed: true, entryBy: 'close' });
}

/** `behind` (1214-A2.3.1, 1214-A14.2.1): kein Handel; das Ziel liegt hinter dem Einstieg; die Messung der Kopfhöhe (Z-OBO-04) bleibt, Zielmarke und Weg zum Ziel (Z-OBO-05, Z-OBO-08) fehlen */
function drawingsOf(bars: readonly FormationBar[], es: ZoneSide, p: Full, brk: number | null, target: number | null, height: number | null, behind: boolean): Drawing[] {
  const at = (idx: number, price: number): Anchor => ({ time: bars[idx].time, price });
  const lastTime = bars[bars.length - 1].time;
  const side = tradeSideOf(es);
  const times = { t1: bars[p.n1.idx].time, t2: bars[p.n2.idx].time };
  const neckAt = (time: number) => necklineAt(times, p.n1, p.n2, time);
  // 1214-A14.5.2.1: die Nackenlinie endet mit der Bruchkerze; ohne Bruch läuft sie bis zur letzten Kerze (wie die Flaggenlinien, 1214-A2.2.2)
  const lineEnd = brk === null ? lastTime : bars[brk].time;
  const out: Drawing[] = [
    { id: 'Z-OBO-01', tool: 'zigzag', anchors: [at(p.ls.idx, p.ls.price), at(p.k.idx, p.k.price), at(p.rs.idx, p.rs.price)], rules: ids('OBO', [2, 3, 4]), side },
    {
      id: 'Z-OBO-02',
      tool: 'trendline',
      anchors: [at(p.n1.idx, p.n1.price), { time: lineEnd, price: neckAt(lineEnd) }],
      rules: ids('OBO', [5, 11]),
      side,
    },
    {
      id: 'Z-OBO-03',
      tool: 'zone',
      anchors: [at(p.n1.idx, Math.min(p.n1.price, p.n2.price)), { time: lastTime, price: Math.max(p.n1.price, p.n2.price) }],
      rules: ids('OBO', [11]),
      side,
    },
    { id: 'Z-OBO-06', tool: 'label', anchors: [{ time: lastTime, price: p.rs.price }], rules: ids('OBO', [13]), side, label: 'stop' },
  ];
  if (brk !== null && target !== null && height !== null) {
    const neckK = neckAt(bars[p.k.idx].time);
    const neckB = neckAt(bars[brk].time);
    out.push(
      { id: 'Z-OBO-04', tool: 'zigzag', anchors: [at(p.k.idx, p.k.price), at(p.k.idx, neckK), at(brk, neckB), at(brk, target)], rules: TRADE_RULES, side },
      ...(behind ? [] : [{ id: 'Z-OBO-05', tool: 'label' as const, anchors: [{ time: lastTime, price: target }], rules: TRADE_RULES, side, label: 'target' as const }]),
      { id: 'Z-OBO-07', tool: 'zone', anchors: [at(brk, Math.min(neckB, bars[brk].close)), at(brk, Math.max(neckB, bars[brk].close))], rules: ids('OBO', [11]), side },
      ...(behind ? [] : [{ id: 'Z-OBO-08', tool: 'trendline' as const, anchors: [at(p.rs.idx, p.rs.price), at(brk, neckB)], rules: TRADE_RULES, side }]),
    );
  }
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('OBO', tf, OBO_CHECK_IDS, RULES);

/** Anzahl verletzter Form-Bedingungen und Ausschlüsse */
const misses = (cand: Candidate): number =>
  cand.checks.filter((c) => (FORM_IDS.includes(c.id) && c.state === 'unmet') || (EXCLUSION_IDS.includes(c.id) && c.state === 'met')).length;

/** Punkte der Identität des Handels (`pointsKey`): alle liegen ab dem Nackenbruch fest; B nicht, es fehlt beim gehaltenen Bruch */
export const OBO_IDENTITY = ['LS', 'N1', 'K', 'N2', 'RS'] as const;

/** Arbeitszähler für Tests (Arbeit statt Zeit): volle Messungen (`evaluate`) und leichte (`lightOf`) */
export const oboWork = { evaluated: 0, light: 0 };

interface SidedBase {
  es: ZoneSide;
  base: OboBase;
}

const baseKey = ({ es, base: b }: SidedBase): string => `${es}|${b.ls.idx}|${b.n1?.idx ?? ''}|${b.k.idx}|${b.n2?.idx ?? ''}|${b.rs?.idx ?? ''}`;

const SIDES = ['resistance', 'support'] as const;

/** Basen beider Seiten zu den Kerzen `bars` */
const sidedBases = (bars: readonly FormationBar[]): SidedBase[] => SIDES.flatMap((es) => basesOf(bars, es).map((base) => ({ es, base })));

/** Kerzen, an denen sich die Basen ändern: ein Fraktal wird fertig (Kerze des Fraktals + Nachbarn), auf beiden Seiten */
const changeTimesOf = (bars: readonly FormationBar[]): number[] => SIDES.flatMap((side) => fractalIndices(bars, side).map((i) => i + FRZ_PARAMS.neighbors));

/** Index der früheren Basen je Kontext */
const indexOf = new WeakMap<FormationContext, ReturnType<typeof earlierIndexOf<SidedBase>>>();

/**
 * Leichter Kandidat (nur Punkte und Handel, ohne Prüfungen, Zeichnungen und SIG-Zeilen) → die Basis, aus der `finalize` den vollen rechnet. Die Auswahl rechnet mit
 * den leichten (der Handel ist derselbe, `misses` zählt dieselben Zustände, `formStates`), weil die meisten Basen nie gezeigt werden: die Regel B ruft die Suche zu
 * jedem früheren Einstiegsschluss auf, und jede Suche misst alle Basen (Messung 1203-P1 Schritt 3: sonst 14× so viele volle Messungen wie vorher).
 */
const lazy = new WeakMap<Candidate, { env: Env; tf: ContextTimeframe; es: ZoneSide; base: OboBase; full?: Candidate; misses?: number }>();

const fullOf = (c: Candidate): Candidate | undefined => {
  const l = lazy.get(c);
  if (!l) return undefined;
  if (!l.full) {
    oboWork.evaluated++;
    l.full = evaluate(l.env, l.tf, l.es, l.base);
  }
  return l.full;
};

/** 1210-A16.1: dieselbe Basis (LS, N1, K, N2, RS) in der Umgebung `env` der Einstiegskerze */
function atEntryOf(c: Candidate, env: Env): Candidate | null {
  const l = lazy.get(c);
  if (!l) return null;
  const bars = env.views.get(l.tf)?.bars;
  const { k, n2, rs } = l.base;
  if (!bars || [k, n2, rs].some((p) => p && p.idx >= bars.length)) return null;
  oboWork.evaluated++;
  return evaluate(env, l.tf, l.es, l.base);
}

/** Wie `misses`, auch für einen leichten Kandidaten (aus `formStates`, ohne ihn voll zu rechnen) */
function missesOf(c: Candidate): number {
  const l = lazy.get(c);
  if (!l) return misses(c);
  if (l.misses === undefined) {
    const fs = formStates(l.env.views.get(l.tf)!, l.tf, l.es, l.base, l.env.rules);
    l.misses = FORM_IDS.filter((id) => fs[id as keyof typeof fs] === 'unmet').length + EXCLUSION_IDS.filter((id) => fs[id as keyof typeof fs] === 'met').length;
  }
  return l.misses;
}

/**
 * Leichter Kandidat einer Basis: Punkte, Einstieg (Schluss der Bruchkerze), Stop (rechte Schulter), das eine Ziel und der Stand, so wie `evaluate` sie rechnet.
 * Mit `windowStart` (frühere Basis, 1203-P1.5 b): `null`, wenn der Einstieg nicht im Verlaufsfenster oder nicht vor der letzten Kerze liegt (dann kann die Basis weder
 * Vorrang haben noch im Verlauf stehen). Ohne `windowStart` (heutige Basis): auch ohne Einstieg und mit Einstieg in der letzten Kerze.
 */
/**
 * Gemerktes je Basis-Objekt (frühere Basen sind in `earlierIndexOf` dieselben Objekte): der Nackenbruch steht fest, sobald er da ist; ein beendeter Stand ändert sich nicht
 * mehr. `noBreakTo`: bis zu dieser Kerzenzahl (dieselbe Reihe) gab es keinen Bruch; eine kürzere Liste hat auch keinen, eine längere sucht erst ab dort (1204-A2.5).
 */
const lightMemo = new WeakMap<OboBase, { brk?: number; noBreakTo?: { first: FormationBar; n: number }; ended?: ReturnType<typeof tradeStatusOf>; done?: Candidate; behind?: boolean }>();

/** Erster Bruch wie `neckBreak`, mit dem Gemerkten der Basis: eine Kerzenliste derselben Reihe, die nicht über `noBreakTo` reicht, hat keinen */
function breakOf(bars: readonly FormationBar[], cs: ZoneSide, base: OboBase, memo: NonNullable<ReturnType<typeof lightMemo.get>>): number | null {
  if (memo.brk !== undefined) return memo.brk;
  const { n1, n2, rs } = base;
  if (!n1 || !n2 || !rs) return null;
  const known = memo.noBreakTo && memo.noBreakTo.first === bars[0] ? memo.noBreakTo.n : 0;
  if (bars.length <= known) return null;
  // ohne Bruch in den ersten `known` Kerzen beginnt die Suche dort (dieselben Kerzen, dieselbe Nackenlinie)
  const brk = neckBreak(bars, cs, n1, n2, Math.max(rs.idx, known - 1));
  if (brk === null) memo.noBreakTo = { first: bars[0], n: bars.length };
  return brk;
}

function lightOf(env: Env, tf: ContextTimeframe, es: ZoneSide, base: OboBase, windowStart?: number): Candidate | null {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const { ls, k, n1, n2, rs } = base;
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  let memo = lightMemo.get(base);
  if (!memo) lightMemo.set(base, (memo = {}));
  // der erste Schluss jenseits der Nackenlinie nach der rechten Schulter hängt nicht von späteren Kerzen ab
  const brk = breakOf(bars, cs, base, memo);
  if (brk !== null && memo.brk === undefined) memo.brk = brk;
  if (windowStart !== undefined && (brk === null || brk >= bars.length - 1 || bars[brk].time < windowStart)) return null;
  // 1214-A2.3.1: ohne Ziel auf der Gewinnseite ist die Basis mit der Bruchkerze verbraucht (wie TDF, 1214-A2.1): sie zeigt sich einmal, zum Schluss dieser Kerze; danach ist
  // sie kein Kandidat mehr (sonst bliebe ein alter Bruch ohne Handel die aktuelle Formation). Die Seite des Ziels hängt nur an Kerzen bis zum Bruch
  if (memo.behind && brk !== null && brk < bars.length - 1) return null;
  // beendet vor der letzten Kerze: kein Kandidat mehr (`finishedBefore`), er wird nie gezeigt; dasselbe Objekt gilt für jede Messung bis zu ihr hin
  const done = memo.done;
  if (done && done.trade!.status!.endIdx! < bars.length - 1) return done;
  oboWork.light++;
  const side = tradeSideOf(es);
  const points: Candidate['points'] = { LS: anchorAt(bars, ls.idx, ls.price), K: anchorAt(bars, k.idx, k.price) };
  if (n1) points.N1 = anchorAt(bars, n1.idx, n1.price);
  if (n2) points.N2 = anchorAt(bars, n2.idx, n2.price);
  if (rs) points.RS = anchorAt(bars, rs.idx, rs.price);
  const c: Candidate = { code: 'OBO', side, tf, points, checks: [], drawings: [], verdict: 'invalid' };
  if (brk !== null && n1 && n2 && rs) {
    const { entry, target, behind, noTrade } = breakTradeOf(bars, es, { ls, n1, k, n2, rs }, brk);
    const emergencyStop = emergencyStopOf(rs.price, side, view.atr[brk] ?? null);
    if (behind) {
      // Einstiegs-Tor wie in `withTrade` (1214-A2.8): ohne Risiko kein Handel
      if (entryGate({ entry, stop: rs.price, tp1: null }, side)) {
        if (windowStart !== undefined || brk < bars.length - 1) return null;
        lazy.set(c, { env, tf, es, base });
        return c;
      }
      memo.behind = true;
      if (brk < bars.length - 1) return null;
      // zum Schluss der Bruchkerze: Einstieg ohne Ziel und ohne Stand (kein Handel), wie `evaluate`; `compare` reiht die Basis hinter die mit Handel
      points.B = anchorAt(bars, brk, entry);
      c.trade = { entry, stop: rs.price, emergencyStop, tp1: null, reason: { tp1: noTrade ?? 'targetBehind' }, single: true };
      lazy.set(c, { env, tf, es, base });
      return c;
    }
    // Einstieg wie in `withTrade` (1214-A2.2.1, A2.3.1, A2.8): Tor mit Spread, bei CRV unter 1 die Umkehrkerze der tieferen Zeiteinheit
    const o = openEntry(env, tf, side, { idx: brk, by: 'close', entry, stop: rs.price, tp1: target, second: true });
    if (!o.open) {
      // ohne Handel: eine frühere Basis zählt nicht; eine heutige zeigt sich bis zu der Kerze, mit der sie verbraucht ist (Bruchkerze, bei CRV unter 1 das Ende des Fensters)
      if (windowStart !== undefined || (o.block.endIdx !== undefined && o.block.endIdx < bars.length - 1)) return null;
      points.B = anchorAt(bars, brk, entry);
      c.trade = { entry: o.block.by === 'noRisk' ? null : entry, stop: rs.price, emergencyStop, tp1: target, reason: o.block.by === 'noRisk' ? { entry: 'noRisk' } : {}, single: true, blocked: o.block };
      lazy.set(c, { env, tf, es, base });
      return c;
    }
    // zweiter Einstieg in der letzten Kerze: eine frühere Basis zählt erst mit einem Einstieg davor
    if (windowStart !== undefined && o.idx >= bars.length - 1) return null;
    const openStop = o.reversal ? emergencyStopOf(o.stop, side, view.atr[o.idx - 1] ?? null) : emergencyStop;
    // ein beendeter Stand gilt für jede Kerzenliste, die bis zu seiner Endkerze reicht (dieselben Kerzen, fester Einstieg, Stop und Ziel)
    const kept = memo.ended;
    const status =
      kept && kept.endIdx !== undefined && kept.endIdx <= bars.length - 1
        ? kept
        : tradeStatusOf({ bars, entryIdx: o.idx, side, entry: o.entry, stop: o.stop, emergencyStop: openStop, fixed: { tp1: target } });
    if (status.endIdx !== undefined) memo.ended = status;
    points.B = anchorAt(bars, brk, entry);
    c.trade = { entry: o.entry, stop: o.stop, emergencyStop: openStop, tp1: target, reason: {}, status, entryIdx: o.idx, single: true, ...(o.reversal ? { reversal: o.reversal } : {}) };
    if (status.endIdx !== undefined && status.endIdx < bars.length - 1) memo.done = c;
  }
  lazy.set(c, { env, tf, es, base });
  return c;
}

/**
 * 1214-A2.3.1 (wie TDF, 1214-A2.1): eine Basis ohne Ziel auf der Gewinnseite (kein Handel) steht bei gleicher Zahl verletzter Bedingungen hinter den übrigen. Sonst könnte zum
 * Schluss ihrer Bruchkerze diese Basis gezeigt werden statt eines Handels, der in derselben Kerze eingeht, und die Regel B verbärge diesen Handel für immer.
 */
const noTradeOf = (c: Candidate): number => (c.trade?.reason.tp1 === 'targetBehind' || c.trade?.reason.tp1 === 'headShort' || (c.trade?.blocked && !c.trade.blocked.wait) ? 1 : 0);

/**
 * Reihenfolge unter den heutigen Basen: die wenigsten verletzten Form-Bedingungen, bei Gleichstand die mit Handel (`noTradeOf`), dann die mit fertiger rechter Schulter, dann die jüngste
 * (Kerze der rechten Schulter, sonst des Kopfes); bei völligem Gleichstand die zuerst gemessene (Widerstand vor Unterstützung, jüngster Kopf zuerst).
 */
const compare = (a: Candidate, b: Candidate): number => {
  const timeOf = (c: Candidate) => (c.points.RS ?? c.points.K).time;
  return missesOf(a) - missesOf(b) || noTradeOf(a) - noTradeOf(b) || Number(!!b.points.RS) - Number(!!a.points.RS) || timeOf(b) - timeOf(a);
};

/**
 * Misst die Basen einer Zeiteinheit (leicht, `lightOf`): die heutigen und die früheren im Verlaufsfenster (1203-P1.5 b). Eine frühere Basis zählt nur mit einem
 * Handel, der im Fenster und vor der letzten Kerze einging (Nackenbruch vorhanden); alle ihre Punkte und der Einstieg liegen ab dem Bruch fest, sie wird mit den
 * Kerzen bis `at` gemessen. Die Basen früherer Kerzen ändern sich nur dort, wo ein Fraktal fertig wird (Kerze des Fraktals + Nachbarn, `changeTimesOf`).
 */
function measure(ctx: FormationContext, env: Env, tf: ContextTimeframe, at: number): Measured {
  const bars = env.views.get(tf)!.bars;
  const recent: Candidate[] = [];
  const current = new Set<string>();
  for (const es of SIDES) {
    for (const base of basesOf(bars, es)) {
      current.add(baseKey({ es, base }));
      // ohne `windowStart` `null` nur für eine Basis, deren Ziel hinter dem Einstieg lag, nach der Bruchkerze (1214-A2.3.1)
      const c = lightOf(env, tf, es, base);
      if (c) recent.push(c);
    }
  }
  if (bars.length === 0) return { recent, earlier: [] };
  const windowStart = historyStart(tf, at);
  let index = indexOf.get(ctx);
  // nur Basen mit N1, N2 und rechter Schulter: ohne sie gibt es keinen Nackenbruch, also nie einen Handel, und `lightOf` liefert für eine frühere Basis `null` (1204-A2.5)
  const tradable = ({ base: b }: SidedBase) => b.n1 !== null && b.n2 !== null && b.rs !== null;
  // ein beendeter Handel bleibt beendet (`lightMemo.done`): der Index gibt die Basis Messungen nach dem Ende nur in der vollen Liste (`frozenEnd`, 1205-A2.5)
  const spec = { form: 'OBO', keyOf: baseKey, basesAt: (all: readonly FormationBar[], k: number) => sidedBases(all.slice(0, k + 1)).filter(tradable), changeTimes: changeTimesOf, frozenEnd: true };
  if (!index) indexOf.set(ctx, (index = earlierIndexOf<SidedBase>(ctx, spec)));
  const m = index.measure({ tf, bars, windowStart, current }, ({ es, base }) => lightOf(env, tf, es, base, windowStart));
  return { recent, earlier: m.active, all: m.all, ended: m.ended };
}

/** Sucht je geladener Zeiteinheit (hoch → tief) und Seite die Punkte; es gilt die gemeinsame Auswahl (`tradeSearchOf`): ein laufender Handel vor den Basen der letzten Kerze, sonst der Kandidat mit den wenigsten verletzten Form-Bedingungen, bei Gleichstand der mit fertiger rechter Schulter, dann der jüngste */
export function analyzeObo(ctx: FormationContext, t: number): OboAnalysis[] {
  const tfs = ctx.timeframes();
  const base = tfs.length > 0 ? buildEnv(ctx, t, tfs[0]) : null;
  if (!base) return [];
  const search = tradeSearchOf(ctx, { form: 'OBO', points: OBO_IDENTITY, compare, misses: missesOf, measure: (env, tf, at) => measure(ctx, env, tf, at), finalize: (c) => fullOf(c) ?? c, atEntry: atEntryOf });
  return tfs.map((tf) => ({ tf, candidate: search.shownAt(envFor(base, ctx, t, tf), tf, t) ?? empty(tf) }));
}

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen oder stimmt die Reihenfolge nicht, sind die Prüfungen nicht messbar */
export function checkOboCandidate(ctx: FormationContext, t: number, input: OboPointsInput): Candidate {
  const env = buildEnv(ctx, t, input.tf);
  const bars = env?.views.get(input.tf)?.bars;
  if (!env || !bars) return empty(input.tf);
  const idxOf = (a: Anchor) => bars.findIndex((b) => b.time === a.time);
  const [i1, in1, ik, in2] = [idxOf(input.ls), idxOf(input.n1), idxOf(input.k), idxOf(input.n2)];
  const irs = input.rs ? idxOf(input.rs) : undefined;
  if (!(i1 >= 0 && in1 > i1 && ik > in1 && in2 > ik && irs !== -1 && (irs === undefined || irs > in2))) return empty(input.tf);
  const es: ZoneSide = input.k.price > input.n1.price ? 'resistance' : 'support';
  const pt = (idx: number, a: Anchor): ObPoint => ({ idx, price: a.price });
  const base: OboBase = {
    ls: pt(i1, input.ls),
    n1: pt(in1, input.n1),
    k: pt(ik, input.k),
    n2: pt(in2, input.n2),
    rs: input.rs && irs !== undefined ? pt(irs, input.rs) : null,
  };
  return evaluate(env, input.tf, es, base);
}
