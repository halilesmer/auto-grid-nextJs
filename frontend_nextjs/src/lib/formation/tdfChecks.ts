/**
 * Trendfortsetzung (TDF): Prüfung je Bedingungs-ID und Zeichnungen Z-TDF-01 bis Z-TDF-10.
 * `analyzeTdf` sucht je geladener Zeiteinheit und je Unterform (Flagge, Dreieck, Schale, Konsolidierung) die Punkte und misst die
 * Aktivierung; `checkTdfCandidate` prüft eigene Punkte. Jeder Kandidat trägt alle IDs; IDs einer fremden Unterform sind „nicht messbar“ und
 * `inactive` (sie zählen nicht und halten das Urteil nicht zurück).
 *
 * Lesart der Zustände: bei Pflicht und Verstärkung heißt ☑ „die Bedingung gilt“, bei den Ausschlüssen „liegt vor“ (also ausgeschlossen).
 * Kauf (Aufwärtstrend, Hochs als Extrem) und Verkauf (Abwärtstrend) sind derselbe Code. TDF-19 und TDF-26 sind Einstiegsregeln, keine Eigenschaft
 * der Kerzen. TDF-19 (Kauf erst mit dem Schluss über der Oberkante der Zone von H1) hat beim Dreieck dieselbe Messung wie TDF-04. TDF-26 (kein
 * Einstieg in der Box) ist nach dem Schluss außerhalb ☐ (der Einstieg liegt außerhalb), vorher „nicht messbar“. TDF-27 ist entfallen.
 */
import type { FormationContext, TimeframeView } from './context';
import { trendDirUpTo } from './f2618';
import { nearEdge } from './cdt';
import { closesBeyond, fractalIndices, otherSide, outward, wickEnd, type Rect, type ZoneSide } from './frz';
import { closesInRowBeyond, type ObPoint } from './obo';
import { FRZ_PARAMS, TDF_PARAMS, type ContextTimeframe } from './params';
import { withTrade, type TradeInput } from './tradeApply';
import { enteredTrade, finishedBefore, hiddenOf, historyStart } from './shownTrade';
import { emergencyStopOf } from './trade';
import { openEntry } from './entryOpen';
import { tradeStatusOf, type TradeStatus } from './tradeStatus';
import { earlierIndexOf, tradeSearchOf } from './tradeSelect';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { buildEnv, buildEnvWithoutZones, envFor, type Env } from './reasons';
import { exemptFor, settle } from './settle';
import { formationCloses } from './trdFormation';
import {
  alternatingCount,
  closeBeyondAfter,
  depthOf,
  farEdge,
  impulseOf,
  lineAt,
  pauseExtreme,
  reaches,
  sideOf,
  signOf,
  type Impulse,
  type Touch,
} from './tdf';
import { basesFor, recentPeaks, zoneAt, type TdfBase, type TdfForm } from './tdfForms';
import { TRADE_RULES, type Anchor, type Candidate, type Check, type CheckState, type Drawing, type FormationBar, type RuleKind, type RuleStatus, type Side, type Verdict } from './types';
import { anchorAt, fractalDone, ids, unmeasurable } from './xabcd';

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'TDF-01': ['required', 'confirmed'],
  'TDF-02': ['required', 'confirmed'],
  'TDF-03': ['bonus', 'assumption'],
  'TDF-04': ['required', 'confirmed'],
  'TDF-05': ['required', 'confirmed'],
  'TDF-06': ['exclusion', 'assumption'],
  'TDF-07': ['exclusion', 'assumption'],
  'TDF-08': ['exclusion', 'confirmed'],
  'TDF-09': ['bonus', 'confirmed'],
  'TDF-10': ['required', 'confirmed'],
  'TDF-11': ['required', 'confirmed'],
  'TDF-12': ['bonus', 'assumption'],
  'TDF-13': ['required', 'confirmed'],
  'TDF-14': ['bonus', 'confirmed'],
  'TDF-15': ['exclusion', 'confirmed'],
  'TDF-16': ['required', 'confirmed'],
  'TDF-17': ['bonus', 'confirmed'],
  'TDF-18': ['bonus', 'assumption'],
  'TDF-19': ['required', 'confirmed'],
  'TDF-20': ['exclusion', 'confirmed'],
  'TDF-21': ['required', 'confirmed'],
  'TDF-22': ['required', 'confirmed'],
  'TDF-23': ['bonus', 'secondary'],
  'TDF-24': ['required', 'confirmed'],
  'TDF-25': ['exclusion', 'confirmed'],
  'TDF-26': ['exclusion', 'confirmed'],
  'TDF-28': ['bonus', 'secondary'],
  'TDF-29': ['bonus', 'secondary'],
};

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks (TDF-27 ist entfallen) */
export const TDF_CHECK_IDS: readonly string[] = Object.keys(RULES);

const n2 = (list: number[]) => ids('TDF', list);
const COMMON = n2([1, 2, 3, 4, 5, 6, 7, 8, 9]);
/** Bedingungen je Unterform, die ein Kandidat misst; alle anderen sind „nicht messbar“ */
const OWN: Record<TdfForm, string[]> = {
  flag: [...COMMON, ...n2([10, 11, 12, 13, 14, 15, 28])],
  triangle: [...COMMON, ...n2([16, 17, 18, 19, 20, 28])],
  bowl: [...COMMON, ...n2([21, 22, 23])],
  box: [...COMMON, ...n2([24, 25, 26, 29])],
};
/** Bedingungen, an denen die Auswahl der Punkte misst: Form (Vortrend, Punkte, Pause) und die Ausschlüsse */
const FORM_IDS: Record<TdfForm, string[]> = {
  flag: n2([1, 2, 10, 11, 13]),
  triangle: n2([1, 2, 16]),
  bowl: n2([1, 2, 21, 22]),
  box: n2([1, 2, 24]),
};
const EXCLUSION_IDS: Record<TdfForm, string[]> = {
  flag: n2([6, 7, 8, 15]),
  triangle: n2([6, 7, 8, 20]),
  bowl: n2([6, 7, 8]),
  box: n2([6, 7, 8, 25]),
};
const FORMS: readonly TdfForm[] = ['flag', 'triangle', 'bowl', 'box'];

export type TdfPointsInput =
  | { form: 'flag'; tf: ContextTimeframe; h1: Anchor; c1: Anchor; f1: Anchor; c2?: Anchor }
  | { form: 'triangle'; tf: ContextTimeframe; h1: Anchor; l1: Anchor; h2: Anchor; l2?: Anchor }
  | { form: 'bowl'; tf: ContextTimeframe; h1: Anchor; low: Anchor; handle?: Anchor }
  | { form: 'box'; tf: ContextTimeframe; h1: Anchor; tops?: Anchor[]; bottoms: Anchor[] };

export interface TdfAnalysis {
  tf: ContextTimeframe;
  /** Unterform des gewählten Kandidaten; null ohne Kandidat */
  form: TdfForm | null;
  candidate: Candidate;
  /** der beste Kandidat je Unterform, die einen hat */
  forms: { form: TdfForm; candidate: Candidate }[];
}

interface Res {
  state: CheckState;
  value?: number;
  kind?: RuleKind;
}

const U: CheckState = 'unmeasurable';
const flag = (cond: boolean): CheckState => (cond ? 'met' : 'unmet');
const tri = (v: boolean | null): CheckState => (v === null ? U : flag(v));

/** Keine Kerze `from`…`to` ist volumenstark (TDF-03); null, solange eine nicht messbar ist oder keine Kerze da ist */
function calm(wide: readonly (boolean | null)[], from: number, to: number): boolean | null {
  if (from > to) return null;
  let unknown = false;
  for (let k = from; k <= to; k++) {
    if (wide[k] === true) return false;
    if (wide[k] === null) unknown = true;
  }
  return unknown ? null : true;
}

/** Kein getestete Wechselzone zwischen Ausbruch und Ziel (TDF-09); Zone von H1 zählt nicht */
function flipZoneFree(env: Env, es: ZoneSide, zoneH: Rect, from: number, to: number): boolean {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const insideH = (z: Rect) => z.bottom <= zoneH.top && z.top >= zoneH.bottom;
  return ![...env.frz.zones, ...env.frz.reversed].some((z) => z.side === es && z.tests >= 1 && z.rect.top >= lo && z.rect.bottom <= hi && !insideH(z.rect));
}

/** ☑, wenn erfüllt; sonst ☐ sobald der Ausbruch da ist, vorher „nicht messbar“ (die Pause läuft noch) */
function pending(ok: boolean, brk: number | null): CheckState {
  if (ok) return 'met';
  return brk === null ? U : 'unmet';
}

/** Kerze, ab der der Schluss jenseits der Kante gesucht wird: nach dem letzten Punkt der Struktur über der Kante */
function searchFrom(base: TdfBase): number {
  if (base.form === 'flag') return base.f1.idx;
  if (base.form === 'triangle') return base.h2.idx;
  return base.h1.idx;
}

/** Struktur der Pause ist fertig: Flagge mit zweitem Tief, Box mit allen Berührungen; Dreieck und Schale mit ihren Punkten */
function isShapeDone(base: TdfBase, box: { top: number; bottom: number }): boolean {
  if (base.form === 'flag') return base.c2 !== null;
  if (base.form === 'box') return meets(box);
  return true;
}

/** Zone von H1 (Z-TDF-04) zeigt diese Bedingung je Unterform; die Fib auf den Mast zeigt zusätzlich diese */
const ZONE_RULE: Record<'triangle' | 'bowl' | 'box', number> = { triangle: 16, bowl: 4, box: 24 };
const FIB_RULE: Record<TdfForm, number[]> = { flag: [14], triangle: [], bowl: [21], box: [] };

const meets = (c: { top: number; bottom: number }) => c.top >= TDF_PARAMS.touches.top && c.bottom >= TDF_PARAMS.touches.bottom;

/** Zustand ohne Wert und ohne abweichende Art: je Zustand ein gemeinsames Objekt (die Zustände werden nur gelesen) */
const PLAIN: Record<CheckState, Res> = { met: { state: 'met' }, unmet: { state: 'unmet' }, unmeasurable: { state: 'unmeasurable' } };

/** Messung einer Basis: Geometrie (Zonen, Impuls, Bruch, Pause, Ziel) und die Zustände aller Bedingungen; daraus bauen `evaluate` (voll) und `lightOf` (Punkte und Handel) */
interface Measured {
  bars: readonly FormationBar[];
  last: number;
  cs: ZoneSide;
  imp: Impulse;
  zoneH: Rect;
  floor: Rect | null;
  /** Bruchkerze (Schluss jenseits der Kante), `null` ohne */
  brk: number | null;
  /** Einstiegskerze (1205-A1.1): der erste Schluss, an dem alle Punkte der Basis fertig sind und der noch jenseits der Kante liegt; ohne spätere Reife die Bruchkerze; `null` ohne Einstieg */
  enter: number | null;
  pl: ObPoint | null;
  /** Ziel der Form (Mastprojektion; Dreieck und Box: die Höhe, das nähere); bei der Flagge TP2 */
  target: number | null;
  res: Map<string, Res>;
}

/** Kerze, ab der alle Punkte der Basis fertige Fraktale sind: der letzte Punkt braucht die Nachbarkerzen rechts (ein Fraktal ist erst zum Schluss von Index + Nachbarn bekannt) */
function matureAt(base: TdfBase): number {
  const idx: number[] = [base.h1.idx];
  if (base.form === 'flag') idx.push(base.c1.idx, base.f1.idx, ...(base.c2 ? [base.c2.idx] : []));
  else if (base.form === 'triangle') idx.push(base.l1.idx, base.h2.idx, ...(base.l2 ? [base.l2.idx] : []));
  else if (base.form === 'bowl') idx.push(base.low.idx, ...(base.handle ? [base.handle.idx] : []));
  else idx.push(...base.tops.map((p) => p.idx), ...base.bottoms.map((p) => p.idx));
  return Math.max(...idx) + FRZ_PARAMS.neighbors;
}

/**
 * Einstiegskerze (1205-A1.1, Halil: „bir Mum kaydır“): der Einstieg ist der erste Schluss, an dem die Formation fertig ist. Reift ihr letzter Punkt erst nach dem Bruch (die
 * Nachbarkerzen des Fraktals kommen später), ist das die Kerze K + n (gemessen n = 1) und sie muss ebenfalls jenseits der Kante schließen (`closesBeyond`); sonst gibt es aus diesem
 * Bruch keinen Einstieg. Ein späterer Schluss jenseits der Kante ist kein neuer Bruch (der Bruch ist der erste). Fertig im Bruch (n = 0): der Bruch ist der Einstieg. Das Volumen
 * (TDF-05) bleibt an der Bruchkerze.
 */
function entryAfter(bars: readonly FormationBar[], es: ZoneSide, base: TdfBase, brk: number | null, edgeAt: (time: number) => number): number | null {
  if (brk === null) return null;
  const e = Math.max(brk, matureAt(base));
  if (e === brk) return brk;
  if (e >= bars.length) return null;
  return closesBeyond(bars[e], edgeAt(bars[e].time), es) ? e : null;
}

/** Gemerkter Bruch je Basis-Schlüssel (je Kontext und Zeiteinheit): der erste Schluss jenseits der Kante steht fest, sobald er da ist; ohne Bruch bis zu `n` Kerzen sucht die nächste Messung ab dort */
type BrkMemo = Map<string, { brk?: number; noBreakTo?: { first: FormationBar; n: number } }>;

/** Masthöhe ab dem Ende der Pause (AB=CD: A = Mastbeginn, B = H1, C = Ende der Pause; E-5, Z-TDF-03); null ohne Mast */
const mastTargetOf = (es: ZoneSide, imp: Impulse, pl: ObPoint | null): number | null => (pl && imp.s !== null && imp.mast > 0 ? pl.price + signOf(es) * imp.mast : null);

/** Dreieck (E-7): Höhe H = Oberkante der Zone von H1 − tiefstes Tief der Pause, ab der Oberkante abgetragen */
function triangleHeightTargetOf(es: ZoneSide, zoneH: Rect, pl: ObPoint): number {
  const edge = farEdge(es, zoneH);
  return edge + signOf(es) * (outward(es, edge) - outward(es, pl.price));
}

function measureBase(env: Env, tf: ContextTimeframe, es: ZoneSide, base: TdfBase, brkMemo?: BrkMemo, impulse?: Impulse): Measured {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const last = bars.length - 1;
  const cs = otherSide(es);
  const { h1 } = base;
  const imp = impulse ?? impulseOf(es, h1, env.trends.get(tf)!.pivots);
  const zoneH = zoneAt(bars, h1.idx, es);
  const flatEdge = farEdge(es, zoneH);
  const sign = signOf(es);
  const res = new Map<string, Res>();
  const put = (id: string, state: CheckState, value?: number, kind?: RuleKind) => res.set(id, value === undefined && kind === undefined ? PLAIN[state] : { state, value, kind });

  // Kante der Aktivierung (Flagge: obere Linie, sonst Oberkante der Zone von H1) und Beginn der Suche nach dem Schluss
  const edgeAt = base.form === 'flag' ? (time: number) => lineAt(bars, h1, base.f1, time) : () => flatEdge;
  const from = searchFrom(base);
  let brk: number | null;
  if (brkMemo) {
    const key = baseKey({ es, base });
    let memo = brkMemo.get(key);
    if (!memo) brkMemo.set(key, (memo = {}));
    // der Bruch einer längeren Kerzenliste gilt für eine kürzere nur, wenn er in ihr liegt
    if (memo.brk !== undefined) brk = memo.brk < bars.length ? memo.brk : null;
    else {
      const known = memo.noBreakTo && memo.noBreakTo.first === bars[0] ? memo.noBreakTo.n : 0;
      brk = bars.length <= known ? null : closeBeyondAfter(bars, es, edgeAt, Math.max(from, known - 1));
      if (brk !== null) memo.brk = brk;
      else if (bars.length > known) memo.noBreakTo = { first: bars[0], n: bars.length };
    }
  } else brk = closeBeyondAfter(bars, es, edgeAt, from);
  const pe = brk === null ? last : brk - 1;
  const pl = pauseExtreme(bars, cs, h1.idx + 1, pe);
  const depth = pl ? depthOf(es, h1, imp.mast, pl.price) : null;
  const hasS = imp.s !== null && imp.mast > 0;

  // Berührungen für die Box und die abwechselnde Zählung (TDF-24, TDF-28, TDF-29)
  const floor = base.form === 'box' ? zoneAt(bars, base.bottoms[0].idx, cs) : null;
  const tops = base.form === 'box' ? [h1, ...base.tops.filter((p) => p.idx <= pe && reaches(es, p.price, zoneH))] : [];
  const bottoms = base.form === 'box' && floor ? base.bottoms.filter((p) => p.idx <= pe && reaches(cs, p.price, floor)) : [];
  const touch = (list: readonly ObPoint[], top: boolean): Touch[] => list.map((p) => ({ idx: p.idx, top }));
  const boxCount = { top: tops.length, bottom: bottoms.length };

  const shapeDone = isShapeDone(base, boxCount);

  // Gemeinsam
  const trend = trendDirUpTo(env, tf, h1.idx);
  put('TDF-01', trend === null ? U : flag(trend === (es === 'resistance' ? 'up' : 'down')));
  put('TDF-02', h1.idx + FRZ_PARAMS.neighbors > last ? U : flag(fractalDone(bars, h1, es) && hasS));
  const calmPause = calm(view.wide, h1.idx + 1, pe);
  put('TDF-03', tri(calmPause), undefined, base.form === 'bowl' ? 'required' : undefined);
  const activation: CheckState = shapeDone ? flag(brk !== null) : U;
  put('TDF-04', activation);
  if (brk !== null) put('TDF-05', tri(view.wide[brk]));
  else put('TDF-05', shapeDone ? 'unmet' : U);
  const zoneS = imp.s ? zoneAt(bars, imp.s.idx, cs) : null;
  put('TDF-06', zoneS ? flag(closesInRowBeyond(bars, cs, farEdge(cs, zoneS), { from: h1.idx + 1, to: pe, closes: formationCloses(view.trend) })) : U);
  put('TDF-07', depth === null ? U : flag(depth > TDF_PARAMS.maxDepth), depth ?? undefined);
  put('TDF-08', flag(TDF_PARAMS.belowH1.includes(tf) && !(tf === 'M15' && env.rules.tdfM15)));

  // Ziel (Anzeige, E-5, E-6, E-7, E-12): Mastprojektion D ab dem Ende der Pause, bei Dreieck und Box die Höhe H ab der Oberkante
  let target: number | null = null;
  const mastTarget = mastTargetOf(es, imp, pl);
  if (base.form === 'flag' || base.form === 'bowl') target = mastTarget;
  if (base.form === 'triangle' && pl) {
    const heightTarget = triangleHeightTargetOf(es, zoneH, pl);
    target = mastTarget !== null && Math.abs(mastTarget - flatEdge) < Math.abs(heightTarget - flatEdge) ? mastTarget : heightTarget;
  }
  if (base.form === 'box' && floor) {
    const height = outward(es, nearEdge(es, zoneH)) - outward(es, nearEdge(cs, floor));
    target = height > 0 ? flatEdge + sign * height : null;
  }
  put('TDF-09', brk !== null && target !== null ? flag(flipZoneFree(env, es, zoneH, bars[brk].close, target)) : U);

  if (base.form === 'flag') {
    const { c1, f1, c2 } = base;
    const line = (time: number) => lineAt(bars, h1, f1, time);
    put('TDF-10', flag(hasS), imp.mast);
    const ordered = c1.idx > h1.idx && f1.idx > c1.idx;
    const upperOk = outward(es, f1.price) < outward(es, h1.price) && !reaches(es, f1.price, zoneH);
    const firstWave = ordered && upperOk && fractalDone(bars, c1, cs) && fractalDone(bars, f1, es);
    if (c2 === null) put('TDF-11', U);
    else put('TDF-11', flag(firstWave && c2.idx > f1.idx && fractalDone(bars, c2, cs) && (brk === null || c2.idx < brk)));
    const atr = c2 ? (view.atr[c2.idx] ?? null) : null;
    if (c2 && atr !== null && atr > 0) {
      const copy = c1.price + line(bars[c2.idx].time) - line(bars[c1.idx].time);
      put('TDF-12', flag(Math.abs(c2.price - copy) <= TDF_PARAMS.parallelAtr * atr), Math.abs(c2.price - copy) / atr);
    } else put('TDF-12', U);
    // Berührungen: H1 und F1 liegen auf der Linie; kein Körperschluss darüber, bevor die Flagge aktiv wird
    let closedAbove = false;
    for (let k = h1.idx + 1; k <= Math.min(f1.idx, last); k++) if (closesBeyond(bars[k], line(bars[k].time), es)) closedAbove = true;
    put('TDF-13', flag(!closedAbove && f1.idx > h1.idx));
    put('TDF-14', depth === null ? U : flag(depth >= TDF_PARAMS.flagDepth.min && depth <= TDF_PARAMS.flagDepth.max), depth ?? undefined);
    if (c2) {
      const counter = closeBeyondAfter(bars, cs, (time) => lineAt(bars, c1, c2, time), c2.idx);
      put('TDF-15', flag(counter !== null && (brk === null || counter < brk)));
      put('TDF-28', flag(meets(alternatingCount([...touch([h1, f1], true), ...touch([c1, c2], false)]))));
    } else {
      put('TDF-15', U);
      put('TDF-28', U);
    }
  }

  if (base.form === 'triangle') {
    const { l1, h2, l2 } = base;
    if (h2.idx + FRZ_PARAMS.neighbors > last) put('TDF-16', U);
    else {
      let closedAbove = false;
      for (let k = h1.idx + 1; k <= h2.idx; k++) if (closesBeyond(bars[k], flatEdge, es)) closedAbove = true;
      put('TDF-16', flag(h2.idx > l1.idx && l1.idx > h1.idx && fractalDone(bars, h2, es) && reaches(es, h2.price, zoneH) && !closedAbove));
    }
    put('TDF-17', l2 === null ? U : flag(outward(cs, l2.price) < outward(cs, l1.price)));
    const correction = outward(es, h1.price) - outward(es, l1.price);
    const previous = imp.prev && imp.s ? outward(es, imp.prev.price) - outward(es, imp.s.price) : 0;
    const ratio = previous > 0 ? correction / previous : null;
    put('TDF-18', ratio === null ? U : flag(ratio >= TDF_PARAMS.similar.min && ratio <= TDF_PARAMS.similar.max), ratio ?? undefined);
    // TDF-19 (Einstieg erst nach dem Schluss über der Oberkante der Zone von H1) misst beim Dreieck dasselbe wie TDF-04: der Zustand von TDF-04
    put('TDF-19', activation);
    let fell = false;
    for (let k = l1.idx + 1; k <= pe; k++) if (outward(cs, wickEnd(bars[k], cs)) > outward(cs, l1.price)) fell = true;
    put('TDF-20', flag(fell));
    if (l2) put('TDF-28', flag(meets(alternatingCount([...touch([h1, h2], true), ...touch([l1, l2], false)]))));
    else put('TDF-28', brk === null ? U : 'unmet');
  }

  if (base.form === 'bowl') {
    const { low, handle } = base;
    put('TDF-21', depth === null ? U : flag(depth >= TDF_PARAMS.bowl.reach && depth < TDF_PARAMS.bowl.spare && fractalDone(bars, low, cs) && (brk === null || low.idx < brk)), depth ?? undefined);
    put('TDF-22', tri(calmPause));
    const level = outward(es, h1.price) - TDF_PARAMS.handleLevel * (outward(es, h1.price) - outward(es, low.price));
    if (handle) put('TDF-23', flag(handle.idx > low.idx && outward(es, handle.price) > level));
    else put('TDF-23', brk === null ? U : 'unmet');
  }

  if (base.form === 'box' && floor) {
    put('TDF-24', pending(meets(boxCount), brk));
    const counter = closeBeyondAfter(bars, cs, () => farEdge(cs, floor), base.bottoms[0].idx);
    put('TDF-25', flag(counter !== null && (brk === null || counter < brk)));
    // TDF-26 (kein Einstieg innerhalb der Box) ist eine Einstiegsregel: die Suche steigt nie ein, B liegt außerhalb. Vor dem Schluss nicht messbar, danach ☐; als Ausschluss hält sie settle nicht auf
    put('TDF-26', brk === null ? U : 'unmet');
    const enough = meets(alternatingCount([...touch(tops, true), ...touch(bottoms, false)]));
    put('TDF-29', pending(enough, brk));
  }

  // Das Verschieben gilt nur für eine Basis mit gültigem Urteil: eine ungültige oder im Aufbau gehaltene Basis (z. B. das Hoch H2 weit über der Zone von H1) bliebe sonst als Handel mit fernem Stop und
  // Ziel monatelang offen und hielte mit dem Vorrang des laufenden Handels spätere gültige Formationen zurück (Messung 1205-A1.1); sie bleibt ohne Einstieg, wie bisher
  let enter = entryAfter(bars, es, base, brk, edgeAt);
  // (ungültig oder im Aufbau: der Einstieg bleibt der Bruch wie bisher; die Regel B zeigt ihn nicht, aber sein Ende lässt die Basis wie bei jedem Handel aus der Auswahl fallen)
  // gültig nur ohne verletzte Bedingung, mit TDF-04 ☑ und ohne TDF-05 ☐ (`invalidBy`, sonst „im Aufbau“); nur dann entscheidet `settle` mit den Zeichnungen
  const mayBeValid = () => missesIn(res, base.form) === 0 && res.get('TDF-04')?.state === 'met' && res.get('TDF-05')?.state !== 'unmet';
  if (brk !== null && enter !== brk && (!mayBeValid() || judge({ bars, last, cs, imp, zoneH, floor, brk, pl, target, res }, es, base).verdict !== 'valid')) enter = brk;
  return { bars, last, cs, imp, zoneH, floor, brk, enter, pl, target, res };
}

/** Prüfungen, Zeichnungen, Gründe und Urteil einer gemessenen Basis (ohne Handel) */
function judge(m: Omit<Measured, 'enter'> & { enter?: number | null }, es: ZoneSide, base: TdfBase) {
  const { bars, last, imp, zoneH, floor, brk, pl, target, res } = m;
  // Ziel des Etiketts Z-TDF-09 und des Zielpfeils (1214-A2.1): das Ziel des Handels; ohne Einstieg (und in der Messung vor dem Einstieg) das Ziel der Form
  let goal = target;
  if (m.enter !== undefined && m.enter !== null) {
    const parts = tradePartsOf({ ...m, enter: m.enter }, es, base);
    if (parts.behind) goal = null;
    else if (parts.firstBehind || parts.secondBehind) goal = parts.tp1;
  }
  const checks: Check[] = TDF_CHECK_IDS.map((id) => {
    const [defaultKind, status] = RULES[id];
    const own = OWN[base.form].includes(id);
    const r = own ? res.get(id) : undefined;
    return { id, kind: r?.kind ?? defaultKind, status, state: r?.state ?? U, ...(r?.value === undefined ? {} : { value: r.value }), ...(own ? {} : { inactive: true as const }), drawings: [] };
  });
  const drawings = drawingsOf({ bars, es, base, imp, zoneH, floor, brk, pl, target, goal, last });
  const withDrawings = checks.map((c) => ({ ...c, drawings: [...new Set(drawings.filter((x) => x.rules.includes(c.id)).map((x) => x.id))] }));

  const stateOf = (id: string) => checks.find((c) => c.id === id)!.state;
  // Ohne Schluss jenseits der Kante ist die Formation im Aufbau; TDF-05 verletzt erst mit dem Schluss
  const invalidBy = [
    ...EXCLUSION_IDS[base.form].filter((id) => stateOf(id) === 'met'),
    ...FORM_IDS[base.form].filter((id) => stateOf(id) === 'unmet'),
    ...(stateOf('TDF-04') === 'met' && stateOf('TDF-05') === 'unmet' ? ['TDF-05'] : []),
  ];
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (stateOf('TDF-04') !== 'met') verdict = 'forming';
  const unsettled = verdict;
  verdict = settle(verdict, withDrawings, exemptFor('TDF', withDrawings));
  // Der Bruch liegt vor, nur eine nicht messbare Pflicht hält das Urteil auf „im Aufbau“: die Checkliste sagt dann nicht „B nicht erreicht“
  const pointHeld = unsettled === 'valid' && verdict === 'forming';
  return { withDrawings, drawings, invalidBy, verdict, pointHeld };
}

function evaluate(env: Env, tf: ContextTimeframe, es: ZoneSide, base: TdfBase, m: Measured = measureBase(env, tf, es, base)): Candidate {
  const { bars, imp, brk, target } = m;
  const { withDrawings, drawings, invalidBy, verdict, pointHeld } = judge(m, es, base);

  const points = pointsOf(bars, base, imp);
  // B ist der Zielpunkt des Alarms: erst setzen, wenn das Urteil nicht mehr „im Aufbau“ ist
  if (brk !== null && verdict !== 'forming') points.B = anchorAt(bars, brk, bars[brk].close);
  const candidate: Candidate = { code: 'TDF', side: sideOf(es), tf, points, checks: withDrawings, drawings, verdict, invalidBy, ...(pointHeld && brk !== null ? { pointHeld, heldPoint: anchorAt(bars, brk, bars[brk].close) } : {}) };
  const parts = tradePartsOf(m, es, base);
  // Flagge: zwei Ziele (TP1 = Zone von H1, TP2 = Masthöhe, 1203-P1.11); die übrigen Formen ein Ziel (1203-P1.11.1 a, P1.11.2, P1.11.3)
  let targets: Pick<TradeInput, 'tp2' | 'single'> = { single: true };
  // 1214-A2.1: lag ein Ziel der Flagge hinter dem Einstieg, hat sie nur das andere (ein Ziel)
  if (!parts.single) targets = parts.tp2 === null ? {} : { tp2: parts.tp2 };
  let tp1Reason: { tp1?: string } = {};
  if (parts.behind) tp1Reason = { tp1: 'behindEntry' };
  else if (target === null) tp1Reason = { tp1: 'TDF-09' };
  const trade: TradeInput = {
    entry: parts.entry,
    stop: parts.stop,
    tp1: parts.tp1,
    ...targets,
    ...(parts.firstBehind ? { firstBehind: true as const } : {}),
    reason: { ...(m.enter === null ? { entry: 'TDF-04' } : {}), ...(parts.stop === null ? { stop: 'TDF-24' } : {}), ...tp1Reason },
  };
  // Stand nach dem Einstieg: Einstiegskerze = Bruchkerze, Not-SL mit der ATR dieser Kerze (Einstieg am Schluss, 1203-P1.3)
  return withTrade(candidate, env, tf, trade, true, parts.entryIdx === null ? undefined : { entryIdx: parts.entryIdx, fixed: true, entryBy: 'close' });
}

/** Punkte eines Kandidaten ohne B (H1, Impulsbeginn und die Punkte der Unterform) */
function pointsOf(bars: readonly FormationBar[], base: TdfBase, imp: Impulse): Candidate['points'] {
  const points: Candidate['points'] = { H1: anchorAt(bars, base.h1.idx, base.h1.price) };
  if (imp.s) points.S = anchorAt(bars, imp.s.idx, imp.s.price);
  const add = (name: string, p: ObPoint | null | undefined) => {
    if (p) points[name] = anchorAt(bars, p.idx, p.price);
  };
  if (base.form === 'flag') {
    add('C1', base.c1);
    add('F1', base.f1);
    add('C2', base.c2);
  }
  if (base.form === 'triangle') {
    add('L1', base.l1);
    add('H2', base.h2);
    add('L2', base.l2);
  }
  if (base.form === 'bowl') {
    add('LOW', base.low);
    add('HANDLE', base.handle);
  }
  if (base.form === 'box') add('FLOOR', base.bottoms[0]);
  return points;
}

/** Werte des Handels einer Basis: Einstieg, Stop, Ziele; `entryIdx` nur, wenn der Stand nach dem Einstieg rechenbar ist (Einstieg, Stop und alle Ziele der Form da) */
interface Parts {
  entry: number | null;
  stop: number | null;
  tp1: number | null;
  /** nur die Flagge (Masthöhe, E-5) */
  tp2: number | null;
  entryIdx: number | null;
  /** Einstiegskerze (`Measured.enter`), auch ohne vollständigen Handel */
  enter: number | null;
  /** Bruchkerze (B) */
  brk: number | null;
  /** 1214-A2.1: das erste Ziel lag hinter dem Einstieg, `tp1` ist das zweite Ziel der Form (ein Ziel) */
  firstBehind: boolean;
  /** 1214-A2.1: auch das zweite Ziel liegt hinter dem Einstieg (oder es fehlt): kein Handel */
  behind: boolean;
  /** 1214-A2.1: TP2 der Flagge liegt hinter dem Einstieg (Pause tiefer als der Mast, ungültige Basis): TP1 ist das eine Ziel */
  secondBehind: boolean;
  /** 1214-A14.3.1: die Form hat kein messbares Ziel (`Measured.target` fehlt, Grund TDF-09): kein Handel, die Basis ist mit ihrer Einstiegskerze verbraucht wie bei `behind` */
  noGoal: boolean;
  /** ein Ziel (alle Formen außer der Flagge mit zwei Zielen auf der Gewinnseite) */
  single: boolean;
}

/**
 * Erstes und zweites Ziel der Form (1214-A2.1). Flagge: TP1 = Widerstandszone der Flagge (nahe Kante der Zone von H1), TP2 = Masthöhe (E-5). Dreieck: das nähere
 * von Höhe H und Masthöhe, dann das fernere (Handel Dreieck). Box: die kleinste Höhe H, dann AB=CD = Masthöhe ab dem Tief der Pause (Handel Konsolidierung TP2).
 * Schale: nur die Masthöhe (ABCD).
 */
function formGoalsOf(m: Pick<Measured, 'zoneH' | 'pl' | 'imp' | 'target'>, es: ZoneSide, base: TdfBase): { first: number | null; second: number | null } {
  if (base.form === 'flag') return { first: nearEdge(es, m.zoneH), second: m.target };
  if (base.form === 'bowl' || m.target === null) return { first: m.target, second: null };
  const mast = mastTargetOf(es, m.imp, m.pl);
  if (base.form === 'triangle') {
    const height = m.pl ? triangleHeightTargetOf(es, m.zoneH, m.pl) : null;
    return { first: m.target, second: m.target === mast ? height : mast };
  }
  return { first: m.target, second: mast };
}

function tradePartsOf(m: Omit<Measured, 'enter'> & { enter: number | null }, es: ZoneSide, base: TdfBase): Parts {
  const { bars, cs, floor, enter } = m;
  // Einstieg = Schluss der Ausbruchskerze (TDF-04), Stop = jenseits der letzten Fraktalzone der Gegenseite je Form, TP1 = Ziel der Form (Z-TDF-09)
  let lastLow: ObPoint | null = null;
  if (base.form === 'flag') lastLow = base.c2 ?? base.c1;
  else if (base.form === 'triangle') lastLow = base.l2 ?? base.l1;
  // Schale: Stop an der Zone des Schalentiefs (HDL-41, Regelbuch nennt nur diese Vorgabe)
  else if (base.form === 'bowl') lastLow = base.low;
  const stopZone = lastLow ? zoneAt(bars, lastLow.idx, cs) : floor;
  const entry = enter !== null ? bars[enter].close : null;
  const stop = stopZone ? farEdge(cs, stopZone) : null;
  // Flagge: TP1 ist die Widerstandszone der Flagge (nahe Kante der Zone von H1), die Masthöhe ist TP2 (E-5); die übrigen Formen ein Ziel
  const { first, second } = formGoalsOf(m, es, base);
  let tp1 = first;
  let tp2 = base.form === 'flag' ? second : null;
  // 1214-A2.1: ein Ziel zählt nur auf der Gewinnseite des Einstiegs (tradeStatus, 1120-A35.1), TP2 erst nach TP1. Schließt die Bruchkerze schon jenseits des ersten
  // Ziels, bliebe der Handel bis zum Stop offen. Regelbuch (Handel): deckt Ziel 1 den Stop nicht, muss Ziel 2 angestrebt werden; das zweite Ziel ist das eine Ziel.
  // Liegt auch es dahinter, gibt es keinen Handel.
  const ahead = (p: number | null): p is number => p !== null && entry !== null && outward(es, p) > outward(es, entry);
  let firstBehind = false;
  let behind = false;
  let secondBehind = false;
  // Flagge ohne Masthöhe (kein Mast, TDF-02): ohne TP2 gibt es keinen Handel, wie vorher (Grund TDF-09); das ist keine Frage der Seite des Ziels
  const noSecondFlag = base.form === 'flag' && second === null;
  if (entry !== null && first !== null && !ahead(first) && !noSecondFlag) {
    tp2 = null;
    if (ahead(second)) {
      tp1 = second;
      firstBehind = true;
    } else {
      tp1 = null;
      behind = true;
    }
  } else if (entry !== null && tp2 !== null && !ahead(tp2)) {
    // TP2 der Flagge hinter dem Einstieg: nach TP1 bliebe der Rest offen, bis ein Schluss jenseits des Einstiegs ihn beendet; TP1 schließt die ganze Position
    tp2 = null;
    secondBehind = true;
  }
  const single = base.form !== 'flag' || firstBehind || secondBehind;
  const ready = enter !== null && entry !== null && stop !== null && tp1 !== null && (single || tp2 !== null);
  return { entry, stop, tp1, tp2, entryIdx: ready ? enter : null, enter, brk: m.brk, firstBehind, behind, secondBehind, single, noGoal: m.target === null };
}

interface DrawInput {
  bars: readonly FormationBar[];
  es: ZoneSide;
  base: TdfBase;
  imp: Impulse;
  zoneH: Rect;
  floor: Rect | null;
  brk: number | null;
  pl: ObPoint | null;
  target: number | null;
  /** Ziel des Handels (Z-TDF-09, 1214-A2.1): das Ziel der Form oder, lag es hinter dem Einstieg, das zweite; null ohne Ziel auf der Gewinnseite */
  goal: number | null;
  last: number;
}

function drawingsOf(d: DrawInput): Drawing[] {
  const { bars, es, base, imp, zoneH, floor, brk, pl, target, goal, last } = d;
  const at = (p: ObPoint): Anchor => ({ time: bars[p.idx].time, price: p.price });
  const lastTime = bars[last].time;
  // Flaggenlinien enden mit dem Ausbruch (1214-A2.2.2); ohne Ausbruch laufen sie bis zur letzten Kerze
  const lineEnd = brk === null ? lastTime : bars[brk].time;
  const side = sideOf(es);
  const out: Drawing[] = [];
  const h1 = base.h1;
  const edge = farEdge(es, zoneH);

  if (base.form === 'flag') {
    const line = (time: number) => lineAt(bars, h1, base.f1, time);
    // 1214-A14.5.1: die Trendlinie zeichnet nur zwei Anker: H1 und das Linienende (F1 liegt auf derselben Geraden); mit F1 als zweitem Anker endete die Linie auf dem Bildschirm bei F1
    out.push({ id: 'Z-TDF-01a', tool: 'trendline', anchors: [at(h1), { time: lineEnd, price: line(lineEnd) }], rules: n2([11, 13]), side });
    const copyLast = base.c1.price + line(lineEnd) - line(bars[base.c1.idx].time);
    out.push({ id: 'Z-TDF-01b', tool: 'trendline', anchors: [at(base.c1), { time: lineEnd, price: copyLast }], rules: n2([12, 15]), side });
  }
  if (base.form === 'flag' && imp.s) out.push({ id: 'Z-TDF-02', tool: 'zone', anchors: [at(imp.s), at(h1)], rules: n2([10]), side, label: 'mast' });
  if (base.form !== 'flag') {
    const rules = n2([ZONE_RULE[base.form]]);
    out.push({ id: 'Z-TDF-04', tool: 'zone', anchors: [{ time: bars[h1.idx].time, price: zoneH.bottom }, { time: lastTime, price: zoneH.top }], rules, side });
  }
  if (base.form === 'triangle' && base.l2) {
    const slope = (base.l2.price - base.l1.price) / (bars[base.l2.idx].time - bars[base.l1.idx].time);
    out.push({ id: 'Z-TDF-05', tool: 'trendline', anchors: [at(base.l1), { time: lineEnd, price: base.l2.price + slope * (lineEnd - bars[base.l2.idx].time) }], rules: n2([17, 20]), side });
  }
  if (imp.s) {
    const levels = base.form === 'bowl' ? [TDF_PARAMS.bowl.reach, TDF_PARAMS.bowl.spare] : [TDF_PARAMS.flagDepth.min, TDF_PARAMS.flagDepth.max, TDF_PARAMS.maxDepth];
    out.push({ id: 'Z-TDF-06', tool: 'fib', anchors: [at(imp.s), at(h1)], levels, rules: n2([7, ...FIB_RULE[base.form]]), side });
  }
  // Umgekehrte Fib: 1 bei H1, 0 am Schalentief → Preis = Tief + Level × (H1 − Tief); 1,618 und 2 liegen über H1 (Verkauf: darunter)
  if (base.form === 'bowl' && pl) out.push({ id: 'Z-TDF-07', tool: 'fib', anchors: [at(h1), at(pl)], levels: [...TDF_PARAMS.inversion], rules: TRADE_RULES, side });
  if (base.form === 'box' && floor) {
    const near = nearEdge(es, zoneH);
    const lower = nearEdge(otherSide(es), floor);
    out.push({ id: 'Z-TDF-08', tool: 'zone', anchors: [{ time: bars[h1.idx].time, price: Math.min(near, lower) }, { time: lastTime, price: Math.max(near, lower) }], rules: n2([24, 29]), side });
  }
  if (imp.s && pl && imp.mast > 0) {
    out.push({ id: 'Z-TDF-03', tool: 'zigzag', anchors: [at(imp.s), at(h1), at(pl), { time: bars[pl.idx].time, price: pl.price + signOf(es) * imp.mast }], rules: TRADE_RULES, side });
  }
  if (brk !== null && target !== null && (base.form === 'triangle' || base.form === 'box')) {
    out.push({ id: 'Z-TDF-10', tool: 'zone', anchors: [{ time: bars[brk].time, price: Math.min(edge, target) }, { time: bars[brk].time, price: Math.max(edge, target) }], rules: TRADE_RULES, side });
  }
  if (brk !== null && goal !== null) out.push({ id: 'Z-TDF-09', tool: 'label', anchors: [{ time: lastTime, price: goal }], rules: TRADE_RULES, side, label: 'target' });
  return out;
}

const empty = (tf: ContextTimeframe): Candidate => unmeasurable('TDF', tf, TDF_CHECK_IDS, RULES);

const RANK: Record<Verdict, number> = { valid: 0, forming: 1, invalid: 2 };

/**
 * Punkte der Identität des Handels (`pointsKey`): H1 und die Punkte, die die Unterform festlegen und nach dem Einstieg nicht wandern (Flagge C1, F1; Dreieck L1;
 * Box FLOOR). Es fehlen S (der Trend kann den Impulsbeginn verschieben), C2, H2, L2, LOW, HANDLE (der äußerste Punkt einer Folge wandert, 1203-P1 Messung) und B.
 * Die Schale hat nur H1: Box, Dreieck und Flagge tragen weitere Punkte, also trennt die Identität die Unterformen.
 */
export const TDF_IDENTITY = ['H1', 'C1', 'F1', 'L1', 'FLOOR'] as const;

/** Arbeitszähler für Tests (Arbeit statt Zeit): volle Messungen (`evaluate`), Messungen der Zustände und leichte Kandidaten */
export const tdfWork = { evaluated: 0, measured: 0, light: 0 };

/** Nur für Tests: eine frühere Basis, die nie zählt (`LightMemo.never`), aus dem Index nehmen (`retire`); aus, um das Ergebnis ohne es zu vergleichen */
export const tdfRetire = { on: true };

const SIDES = ['resistance', 'support'] as const;

interface Sided {
  es: ZoneSide;
  base: TdfBase;
  /** Gemerktes der früheren Basis (`lightOf`); die Basen im Index sind dieselben Objekte über alle Messungen eines Kontexts */
  memo?: LightMemo;
  /** `baseKey` (von `basesUpTo` gesetzt) */
  key?: string;
}

/** Schlüssel einer Basis: Seite, Unterform und die Kerzen aller ihrer Punkte (ein Punkt, der wandert oder dazukommt, macht eine neue Basis) */
function baseKey({ es, base: b }: Sided): string {
  const at = (p: ObPoint | null) => (p ? p.idx : '');
  if (b.form === 'flag') return `${es}|flag|${b.h1.idx}|${b.c1.idx}|${b.f1.idx}|${at(b.c2)}`;
  if (b.form === 'triangle') return `${es}|triangle|${b.h1.idx}|${b.l1.idx}|${b.h2.idx}|${at(b.l2)}`;
  if (b.form === 'bowl') return `${es}|bowl|${b.h1.idx}|${b.low.idx}|${at(b.handle)}`;
  return `${es}|box|${b.h1.idx}|${b.tops.map((p) => p.idx).join(',')}|${b.bottoms.map((p) => p.idx).join(',')}`;
}

/** Basen beider Seiten zu den Kerzen `bars`, in der Reihenfolge der Messung: Seite, Impulsende (jüngstes zuerst), dann Flaggen, Dreiecke, Schale, Box */
const sidedBases = (bars: readonly FormationBar[], tf: ContextTimeframe): Sided[] =>
  SIDES.flatMap((es) => recentPeaks(bars, es).flatMap((h1) => basesFor(bars, es, tf, h1).map((base) => ({ es, base }))));

/** Kerzen, an denen sich die Basen ändern: ein Fraktal wird fertig (Kerze des Fraktals + Nachbarn), auf beiden Seiten; der Bruch ändert die Basis nicht (Grenzen der Suche, nicht ihr Inhalt) */
const changeTimesOf = (bars: readonly FormationBar[]): number[] => SIDES.flatMap((side) => fractalIndices(bars, side).map((i) => i + FRZ_PARAMS.neighbors));

/** Basen zum Schluss einer Kerze mit ihren Schlüsseln (in der Reihenfolge von `sidedBases`) */
interface BasesAt {
  list: Sided[];
  keys: string[];
  set: ReadonlySet<string>;
}

/** Index der früheren Basen je Kontext und Zeiteinheit, dazu die Basen je Änderungskerze (die Kerzen eines Kontexts ändern sich nicht, ein Präfix gilt für jede längere Liste) */
const indexOf = new WeakMap<
  FormationContext,
  Map<ContextTimeframe, { index: ReturnType<typeof earlierIndexOf<Sided>>; changes: number[]; at: Map<number, BasesAt>; brk: BrkMemo; may: Map<string, boolean>; trades: TradeMemo; cores: Cores }>
>();

/** Letzte Kerze aus `sorted` (aufsteigend) bis höchstens `k`; −1 ohne eine */
function lastAtOrBefore(sorted: readonly number[], k: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= k) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? sorted[lo - 1] : -1;
}

/** Leichter Kandidat → Umgebung, Basis und die Messung (heutige Basis: gleich gerechnet; frühere: erst bei Bedarf) */
interface Lazy {
  env: Env;
  tf: ContextTimeframe;
  es: ZoneSide;
  base: TdfBase;
  brkMemo?: BrkMemo;
  m?: Measured;
  full?: Candidate;
  misses?: number;
  verdict?: Verdict;
  /** heutige Basis: gemerkte Messungen und ihr Schlüssel (`measureShared`) */
  shared?: { cores: Cores; key: string };
}
const lazy = new WeakMap<Candidate, Lazy>();
/** Unterform eines leichten oder vollen Kandidaten und das Impulsende H1 (für die Reihenfolge) */
const formOf = new WeakMap<Candidate, { form: TdfForm; recent: number }>();

/**
 * Messung einer Basis, die in einer längeren Kerzenliste gleich bleibt (dieselbe Basis gilt bis zur nächsten Änderungskerze, `basesUpTo`, also misst jede Suche der Regel B sie neu).
 * Steht der Bruch in der Liste und sind alle Punkte fertig (`settleAt`: Bruch, Reife der Punkte, TDF-02 und TDF-16 messbar), liest `measureBase` nur noch Kerzen bis zum Bruch, die Nachbarkerzen
 * der Punkte, Indikatoren je Kerze (kausal), die Trendrichtung bis H1 (aus dem Lauf der Reihe) und den Impuls aus den Wendepunkten des Trends dieser Liste (er kann sich ändern: Teil des
 * Schlüssels) und die Zonen (TDF-09): gemerkt wird darum nur ohne Zonen (Suche der Regel B, `buildEnvWithoutZones`). Gleich bleiben dann alle Zustände, Bruch, Einstieg und Ziele;
 * Kerzenliste und letzte Kerze kommen aus der aktuellen Messung (Zeichnungen).
 */
type Core = Omit<Measured, 'bars' | 'last'>;
/** gemerkte Messungen je Basis-Schlüssel (`baseKey`; je Kontext und Zeiteinheit): dieselbe Basis ist in jedem Abschnitt zwischen zwei Änderungskerzen ein eigenes Objekt */
type Cores = Map<string, { settleAt: number; imp: string; core: Core }[]>;
const impKey = (imp: Impulse) => `${imp.s?.idx}|${imp.s?.price}|${imp.prev?.idx}|${imp.prev?.price}|${imp.mast}`;

function measureShared(env: Env, tf: ContextTimeframe, es: ZoneSide, base: TdfBase, brkMemo?: BrkMemo, shared?: { cores: Cores; key: string }): Measured {
  const { bars } = env.views.get(tf)!;
  const last = bars.length - 1;
  const zoneless = shared !== undefined && env.frz.zones.length === 0 && env.frz.reversed.length === 0;
  let key: string | null = null;
  let imp: Impulse | undefined;
  if (zoneless) {
    imp = impulseOf(es, base.h1, env.trends.get(tf)!.pivots);
    key = impKey(imp);
    const hit = shared!.cores.get(shared!.key)?.find((c) => c.imp === key && last >= c.settleAt);
    if (hit) return { ...hit.core, bars, last };
  }
  const m = measureBase(env, tf, es, base, brkMemo, imp);
  if (key !== null && m.brk !== null) {
    const settleAt = Math.max(m.brk, matureAt(base), base.h1.idx + FRZ_PARAMS.neighbors, base.form === 'triangle' ? base.h2.idx + FRZ_PARAMS.neighbors : 0);
    if (last >= settleAt) {
      const core: Core = { cs: m.cs, imp: m.imp, zoneH: m.zoneH, floor: m.floor, brk: m.brk, enter: m.enter, pl: m.pl, target: m.target, res: m.res };
      let list = shared!.cores.get(shared!.key);
      if (!list) shared!.cores.set(shared!.key, (list = []));
      list.push({ settleAt, imp: key, core });
    }
  }
  return m;
}

const measuredOf = (l: Lazy): Measured => {
  if (!l.m) {
    tdfWork.measured++;
    l.m = measureShared(l.env, l.tf, l.es, l.base, l.brkMemo, l.shared);
  }
  return l.m;
};

/** Der volle Kandidat zu einem leichten (nur der gewählte braucht ihn) */
function fullOf(c: Candidate): Candidate {
  const l = lazy.get(c);
  if (!l) return c;
  if (!l.full) {
    tdfWork.evaluated++;
    l.full = evaluate(l.env, l.tf, l.es, l.base, measuredOf(l));
    formOf.set(l.full, formOf.get(c)!);
  }
  return l.full;
}

/** 1210-A16.1: dieselbe Basis in der Umgebung `env` der Einstiegskerze (ohne Gemerktes: Bruch, Impuls und Zustände wie zu diesem Schluss) */
function atEntryOf(c: Candidate, env: Env): Candidate | null {
  const l = lazy.get(c);
  if (!l) return null;
  const bars = env.views.get(l.tf)?.bars;
  if (!bars || matureAt(l.base) - FRZ_PARAMS.neighbors >= bars.length) return null;
  tdfWork.evaluated++;
  return evaluate(env, l.tf, l.es, l.base);
}

/** Verletzte Form-Bedingungen und Ausschlüsse einer Unterform aus den Zuständen (dieselben, die `evaluate` in `invalidBy` zählt) */
const missesIn = (res: ReadonlyMap<string, Res>, form: TdfForm): number =>
  FORM_IDS[form].filter((id) => res.get(id)?.state === 'unmet').length + EXCLUSION_IDS[form].filter((id) => res.get(id)?.state === 'met').length;

/** Verletzte Bedingungen (leicht: aus den Zuständen, ohne den vollen Kandidaten) */
function missesOf(c: Candidate): number {
  const l = lazy.get(c);
  if (!l) return missesIn(new Map(c.checks.map((k) => [k.id, { state: k.state }])), formOf.get(c)!.form);
  return (l.misses ??= missesIn(measuredOf(l).res, l.base.form));
}

/**
 * Urteil eines leichten Kandidaten, wie der volle es trägt: mit verletzten Bedingungen immer ungültig (`invalidBy`), sonst das Urteil von `judge` (Prüfliste und `settle`) aus derselben Messung;
 * `evaluate` übernimmt genau dieses Urteil, `withTrade` ändert es nicht. So braucht die Reihenfolge den vollen Kandidaten (Handel, SIG-Zeilen) nicht
 */
function verdictOf(c: Candidate): Verdict {
  const l = lazy.get(c);
  if (!l) return c.verdict;
  if (l.full) return l.full.verdict;
  return (l.verdict ??= missesOf(c) > 0 ? 'invalid' : judge(measuredOf(l), l.es, l.base).verdict);
}

/** Rang des Urteils (`verdictOf`) */
function rankOf(c: Candidate): number {
  return RANK[verdictOf(c)];
}

/** Umgebungen, mit denen `analyzeTdf` die Suche selbst ruft (ihr gezeigter Kandidat ist das Ergebnis) */
const mainEnvs = new WeakSet<Env>();

/**
 * Der gezeigte Kandidat einer Suche (`finalize`). Die Suche selbst (`analyzeTdf`, `mainEnvs`) bekommt den vollen Kandidaten. Jede andere ist die Suche eines früheren Schlusses (`tradeAt`,
 * Regel B, ohne Zonen): von ihr bleiben nur Handel, Punkte und Urteil (`recordShown`), der Kandidat selbst wird verworfen. Handel und Punkte des leichten Kandidaten sind die des vollen
 * (dieselben `parts`, dieselben Punkte; B gehört nicht zur Identität), das Urteil kommt aus `verdictOf`.
 */
function shownOf(c: Candidate): Candidate {
  const l = lazy.get(c);
  if (l && !mainEnvs.has(l.env) && !l.full) return { ...c, verdict: verdictOf(c) };
  return fullOf(c);
}

/**
 * Reihenfolge der Auswahl wie bisher `better`: wenigste verletzte Bedingungen, dann gültig vor im Aufbau vor ungültig, dann das jüngste Impulsende. Die Liste der heutigen
 * Basen steht nach Unterformen geordnet (Flagge, Dreieck, Schale, Box; darin in der Reihenfolge der Messung), die Sortierung ist stabil: bei völligem Gleichstand gilt die erste.
 * So gleicht die eine Reihenfolge der alten in zwei Schichten (beste Basis je Unterform, dann beste Unterform).
 */
/**
 * 1214-A2.1: Basen ohne Ziel auf der Gewinnseite (kein Handel), als leichte Kandidaten in `lightOf` vermerkt. Bei gleicher Zahl verletzter Bedingungen stehen sie hinter den übrigen
 * Basen: sonst könnte zum Schluss ihrer Einstiegskerze eine solche Basis gezeigt werden statt eines Handels einer anderen Unterform, der in derselben Kerze eingeht, und die Regel B
 * verbärge diesen Handel für immer (die Basis selbst fällt eine Kerze später weg).
 */
const noTrade = new WeakSet<Candidate>();
const noTradeOf = (c: Candidate): number => (noTrade.has(c) || c.trade?.reason.tp1 === 'behindEntry' ? 1 : 0);

const compare = (a: Candidate, b: Candidate): number =>
  missesOf(a) - missesOf(b) || noTradeOf(a) - noTradeOf(b) || rankOf(a) - rankOf(b) || formOf.get(b)!.recent - formOf.get(a)!.recent;

/** Gemerktes je früherer Basis (`Sided.memo`; die Basen in `earlierIndexOf` sind dieselben Objekte): der Bruch steht fest, sobald er da ist, und mit ihm Einstieg, Stop und Ziele; ein beendeter Kandidat ändert sich nicht mehr */
interface LightMemo {
  brk?: number;
  /** Einstiegskerze (steht fest, sobald sie bekannt ist) */
  enter?: number | null;
  /** bis zu dieser Kerzenzahl (dieselbe Reihe) gab es keinen Bruch */
  noBreakTo?: { first: FormationBar; n: number };
  parts?: Parts;
  imp?: Impulse;
  done?: Candidate;
  /**
   * Frühere Basis, die in keiner Messung zählt: ohne vollständigen Handel (Einstieg, Stop und Ziele stehen mit dem Bruch fest, `parts`) oder zum Schluss ihrer Einstiegskerze
   * nicht unter den Basen (`aliveAt`; die Basen der ersten k + 1 Kerzen ändern sich nicht). Die Auswahl liest frühere Kandidaten nur mit eingegangenem Handel
   * (Vorrang, Hayalet, Handelsbuch), also ist `null` dasselbe wie der Kandidat ohne Handel.
   */
  never?: true;
  /** frühere Basis: zum Schluss ihrer Einstiegskerze unter den Basen (einmal geprüft) */
  alive?: true;
}

/**
 * Stand eines Handels je Kontext und Zeiteinheit, nach seinen Eingaben (Seite, Einstiegskerze, Einstieg, Stop, Not-SL, feste Ziele). Mit festen Zielen ändert sich der Stand nur an zwei
 * Kerzen: TP1 (nur mit zwei Zielen: der Stop rückt auf den Einstieg, `stopMovedIdx`) und dem Ende (`endIdx`). `tradeStatusOf` läuft die Kerzen nach dem Einstieg ab und liest keine spätere,
 * also einmal über die ganze Reihe gerechnet: endet der Handel vor der letzten Kerze der Messung, ist das genau der Stand dieser Messung; sonst läuft er noch, und sein Stand hängt nur
 * davon ab, ob TP1 schon war (je Abschnitt einmal gerechnet). Vorher lief jede Messung (jede Suche der Regel B) die Kerzen vom Einstieg an erneut ab.
 */
interface StatusMemo {
  full: TradeStatus;
  open: Partial<Record<'beforeTp1' | 'afterTp1', TradeStatus>>;
}
interface TradeMemo {
  /** die ganze Reihe der Zeiteinheit (jede Messung des Kontexts sieht einen vorderen Teil davon) */
  full: readonly FormationBar[];
  byInput: Map<string, StatusMemo>;
}

interface FixedRun {
  side: Side;
  entryIdx: number;
  entry: number;
  stop: number;
  emergencyStop: number | null;
  fixed: { tp1: number; tp2?: number };
}

function statusOf(memo: TradeMemo, input: FixedRun, bars: readonly FormationBar[]): TradeStatus {
  const { side, entryIdx, entry, stop, emergencyStop, fixed } = input;
  const key = `${side}|${entryIdx}|${entry}|${stop}|${emergencyStop}|${fixed.tp1}|${fixed.tp2}`;
  let m = memo.byInput.get(key);
  if (!m) memo.byInput.set(key, (m = { full: tradeStatusOf({ ...input, bars: memo.full }), open: {} }));
  const last = bars.length - 1;
  const end = m.full.endIdx;
  if (end !== undefined && end <= last) return m.full;
  const moved = m.full.stopMovedIdx;
  const part = moved !== undefined && moved <= last ? 'afterTp1' : 'beforeTp1';
  return (m.open[part] ??= tradeStatusOf({ ...input, bars }));
}

/** Kante der Aktivierung: Flagge die obere Linie, sonst die Oberkante der Zone von H1 */
function edgeOf(bars: readonly FormationBar[], es: ZoneSide, tf: ContextTimeframe, base: TdfBase): (time: number) => number {
  const { h1 } = base;
  if (base.form === 'flag') return (time: number) => lineAt(bars, h1, base.f1, time);
  const edge = farEdge(es, zoneAt(bars, h1.idx, es));
  return () => edge;
}

/** Bruchkerze einer Basis (der erste Schluss jenseits der Kante), mit dem Gemerkten der Basis */
function breakOf(env: Env, tf: ContextTimeframe, es: ZoneSide, base: TdfBase, memo: LightMemo): number | null {
  if (memo.brk !== undefined) return memo.brk;
  const { bars } = env.views.get(tf)!;
  const known = memo.noBreakTo && memo.noBreakTo.first === bars[0] ? memo.noBreakTo.n : 0;
  if (bars.length <= known) return null;
  // ohne Bruch in den ersten `known` Kerzen beginnt die Suche dort (dieselben Kerzen, dieselbe Kante)
  const brk = closeBeyondAfter(bars, es, edgeOf(bars, es, tf, base), Math.max(searchFrom(base), known - 1));
  if (brk === null) memo.noBreakTo = { first: bars[0], n: bars.length };
  else memo.brk = brk;
  return brk;
}

/**
 * Leichter Kandidat einer Basis: Punkte, Einstieg (Schluss der Bruchkerze), Stop, Ziele und der Stand, so wie `evaluate` sie rechnet; ohne Prüfungen, Zeichnungen und SIG-Zeilen.
 * Mit `windowStart` (frühere Basis, 1203-P1.5 b): `null`, wenn der Einstieg nicht im Verlaufsfenster oder nicht vor der letzten Kerze liegt (dann kann die Basis weder Vorrang
 * haben noch im Verlauf stehen). Ohne `windowStart` (heutige Basis): auch ohne Einstieg und mit Einstieg in der letzten Kerze; `null` nur, wenn kein Ziel auf der Gewinnseite
 * lag und die Einstiegskerze vor der letzten Kerze liegt (1214-A2.1).
 */
function lightOf(
  env: Env,
  view: TimeframeView,
  tf: ContextTimeframe,
  es: ZoneSide,
  base: TdfBase,
  brkMemo: BrkMemo,
  trades: TradeMemo,
  memo: LightMemo,
  windowStart?: number,
  aliveAt?: (brk: number) => ReadonlySet<string>,
  shared?: { cores: Cores; key: string },
  entryEnv?: (closeTime: number) => Env | null,
): Candidate | null {
  const { bars } = view;
  const early = windowStart !== undefined;
  const brk = early ? breakOf(env, tf, es, base, memo) : null;
  let l: Lazy | undefined;
  const lazyOf = (): Lazy => (l ??= { env, tf, es, base, brkMemo, shared });
  let enter: number | null = null;
  if (early) {
    if (memo.never) return null;
    // der Einstieg liegt höchstens `neighbors − 1` Kerzen nach dem Bruch (ein Punkt vor dem Bruch reift nach den Nachbarkerzen)
    if (brk === null || brk >= bars.length - 1 || bars[Math.min(brk + FRZ_PARAMS.neighbors, bars.length - 1)].time < windowStart) return null;
    if (memo.parts === undefined) {
      // Geometrie und Einstiegskerze (gleich wie bei der heutigen Basis, `measureBase`) stehen mit dem Bruch fest: einmal rechnen
      const m = measuredOf(lazyOf());
      memo.parts = tradePartsOf(m, es, base);
      memo.imp = m.imp;
      memo.enter = m.enter;
      // 1214-A2.8.2: der Impuls (Wendepunkte des Trends) kann sich nach dem Einstieg ändern und mit ihm Masthöhe und Ziel. Der Handel ist der, den die Suche zum Schluss der
      // Einstiegskerze zeigte (Regel B): Ziele und Impuls aus der Umgebung dieses Schlusses messen, nicht aus der heutigen
      if (entryEnv && memo.parts.entryIdx !== null && m.enter !== null && m.enter < bars.length - 1) {
        const at = entryEnv(bars[m.enter].time + TIMEFRAME_SEC[tf]);
        const short = at?.views.get(tf)?.bars;
        if (at && short && short.length === m.enter + 1) {
          const m2 = measureBase(at, tf, es, base, undefined, undefined);
          if (m2.enter === m.enter) {
            memo.parts = tradePartsOf(m2, es, base);
            memo.imp = m2.imp;
          }
        }
      }
      if (memo.parts.entryIdx === null) memo.never = true;
    }
    if (memo.never) return null;
    enter = memo.enter!;
    if (enter >= bars.length - 1 || bars[enter].time < windowStart) return null;
    // Eine frühere Basis zählt nur, wenn es sie zum Schluss der Einstiegskerze noch gab: eine Basis, deren letzter Punkt (C2, L2, Schalentief, Berührung der Box) erst nach dem Bruch fertig
    // wurde oder wieder wegfiel, hat die Suche zu diesem Schluss nicht als Basis gesehen (derselbe Handel mit anderem Stop wäre ein Gespenst); einmal je Basis geprüft
    if (aliveAt && !memo.alive) {
      if (!aliveAt(enter).has(baseKey({ es, base }))) {
        memo.never = true;
        return null;
      }
      memo.alive = true;
    }
  }
  // beendet vor der letzten Kerze: kein Kandidat mehr (`finishedBefore`), er wird nie gezeigt; dasselbe Objekt gilt für jede Messung bis zu ihr hin
  const done = memo.done;
  if (done && done.trade!.status!.endIdx! < bars.length - 1) return done;
  tdfWork.light++;
  // heutige Basis: die Zustände braucht die Auswahl für jede (`misses`); frühere Basis: Geometrie nur einmal, sie steht mit dem Bruch fest
  let parts = memo.parts;
  let imp = memo.imp;
  if (!parts || !imp) {
    const m = measuredOf(lazyOf());
    imp = m.imp;
    parts = tradePartsOf(m, es, base);
  }
  // 1214-A2.1: ohne Ziel auf der Gewinnseite gibt es keinen Handel, die Basis ist mit ihrer Einstiegskerze verbraucht. Wie ein beendeter Handel (`finishedBefore`) zeigt sie sich
  // einmal, zum Schluss dieser Kerze; danach ist sie kein Kandidat mehr (sonst bliebe ein alter Ausbruch ohne Handel die aktuelle Formation)
  // 1214-A14.3.1: dasselbe für eine Basis ohne messbares Ziel (TDF-09): sie zeigt sich zum Schluss der Bruchkerze, danach nicht mehr. Frühere Basen ohne Handel zählen ohnehin nicht (`memo.never`)
  if (!early && (parts.behind || parts.noGoal) && parts.enter !== null && parts.enter < bars.length - 1) return null;
  const points = pointsOf(bars, base, imp);
  const side = sideOf(es);
  const c: Candidate = { code: 'TDF', side, tf, points, checks: [], drawings: [], verdict: 'invalid' };
  // Einstieg wie in `withTrade` (1214-A2.8, A2.2.1, A2.3.1): Tor mit Spread, bei CRV unter 1 die Umkehrkerze der tieferen Zeiteinheit
  const o =
    parts.entryIdx !== null && parts.entry !== null && parts.stop !== null && parts.tp1 !== null
      ? openEntry(env, tf, side, { idx: parts.entryIdx, by: 'close', entry: parts.entry, stop: parts.stop, tp1: parts.tp1, second: true })
      : null;
  if (o && !o.open) {
    // ohne Handel zählt eine frühere Basis nicht (endgültig, sobald das Fenster zu ist); die heutige ist mit der Bruchkerze (bei CRV unter 1 mit dem Ende des Fensters)
    // verbraucht, wie ohne Ziel (1214-A2.1)
    if (early) {
      if (o.block.endIdx !== undefined) memo.never = true;
      return null;
    }
    if (o.block.endIdx !== undefined && o.block.endIdx < bars.length - 1) return null;
    // hinter die Basen mit Handel nur ohne Aussicht auf einen (eine wartende Basis zählt wie eine im Aufbau; zum Einstiegsschluss: `TradeBlock.now` in tradeSelect.ts)
    if (!o.block.wait) noTrade.add(c);
    {
      points.B = anchorAt(bars, parts.brk!, bars[parts.brk!].close);
      c.trade = {
        entry: o.block.by === 'noRisk' ? null : parts.entry,
        stop: parts.stop,
        emergencyStop: emergencyStopOf(parts.stop, side, view.atr[parts.entryIdx!] ?? null),
        tp1: parts.tp1,
        ...(parts.tp2 === null ? {} : { tp2: parts.tp2 }),
        reason: o.block.by === 'noRisk' ? { entry: 'noRisk' } : {},
        ...(parts.single ? { single: true as const } : {}),
        blocked: o.block,
      };
    }
  }
  if (o && o.open && parts.tp1 !== null && !(early && o.idx >= bars.length - 1)) {
    const entryIdx = o.idx;
    const emergencyStop = emergencyStopOf(o.stop, side, view.atr[o.reversal ? entryIdx - 1 : entryIdx] ?? null);
    const fixed = parts.tp2 === null ? { tp1: parts.tp1 } : { tp1: parts.tp1, tp2: parts.tp2 };
    const status = statusOf(trades, { entryIdx, side, entry: o.entry, stop: o.stop, emergencyStop, fixed }, bars);
    points.B = anchorAt(bars, parts.brk!, bars[parts.brk!].close);
    c.trade = {
      entry: o.entry,
      stop: o.stop,
      emergencyStop,
      tp1: parts.tp1,
      ...(parts.tp2 === null ? {} : { tp2: parts.tp2 }),
      reason: {},
      status,
      entryIdx,
      ...(parts.single ? { single: true as const } : {}),
      ...(parts.firstBehind ? { firstBehind: true as const } : {}),
      ...(o.reversal ? { reversal: o.reversal } : {}),
    };
    if (early && status.endIdx !== undefined && status.endIdx < bars.length - 1) memo.done = c;
  }
  if (parts.behind || parts.noGoal) noTrade.add(c);
  lazy.set(c, lazyOf());
  formOf.set(c, { form: base.form, recent: base.h1.idx });
  return c;
}

/**
 * Misst die Basen einer Zeiteinheit (leicht, `lightOf`): die heutigen und die früheren im Verlaufsfenster (1203-P1.5 b). Eine frühere Basis zählt nur mit einem Handel, der im
 * Fenster und vor der letzten Kerze einging (Bruch vorhanden); Punkte und Einstieg liegen ab dem Bruch fest. Die Basen früherer Kerzen ändern sich nur dort, wo ein Fraktal
 * fertig wird (`changeTimesOf`). Die heutigen Basen stehen nach Unterformen geordnet (`compare`).
 */
function measure(ctx: FormationContext, env: Env, tf: ContextTimeframe, at: number): { recent: Candidate[]; earlier: Candidate[]; all?: () => Candidate[]; ended?: (entryIdx: number) => Candidate[] } {
  const view = env.views.get(tf)!;
  const { bars } = view;
  let byTf = indexOf.get(ctx);
  if (!byTf) indexOf.set(ctx, (byTf = new Map()));
  let entry = byTf.get(tf);
  /**
   * Die Basen zum Schluss der Kerze `k` (die Basen der ersten k + 1 Kerzen). Sie ändern sich nur an einer Änderungskerze (`changeTimesOf`: ein Fraktal wird fertig; der Bruch begrenzt die
   * Suche nach C2, L2, Schalentief, Henkel und Box nur bei Fraktalen, die vor ihm fertig sind), also gelten die Basen der letzten Änderungskerze bis `k`: einmal je Änderungskerze gerechnet,
   * für den Index, `aliveAt` und die heutigen Basen. `src` ist die ganze Reihe oder ein vorderer Teil davon mit mehr als k Kerzen (dieselben ersten Kerzen).
   * Die heutige Basis bekommt in `lightOf` kein Gemerktes, die frühere ihr eigenes (`Sided.memo`): dasselbe Objekt in beiden Rollen ändert also nichts.
   */
  const basesUpTo = (src: readonly FormationBar[], k: number): BasesAt => {
    const c = lastAtOrBefore(entry!.changes, k);
    const known = c < 0 ? undefined : entry!.at.get(c);
    if (known) return known;
    const list = sidedBases(src.slice(0, Math.max(c, -1) + 1), tf);
    const keys = list.map(baseKey);
    list.forEach((s, i) => (s.key = keys[i]));
    const out: BasesAt = { list, keys, set: new Set(keys) };
    if (c >= 0) entry!.at.set(c, out);
    return out;
  };
  if (!entry) {
    const full = ctx.series(tf)?.bars ?? [];
    /**
     * Kann die Basis in irgendeiner Messung dieses Kontexts als frühere Basis zählen? Bruch (erster Schluss jenseits der Kante) und Reife der Punkte hängen nur von den Kerzen bis dahin ab,
     * also gelten sie aus der ganzen Reihe für jeden vorderen Teil. Der Einstieg ist der Bruch oder `max(Bruch, Reife)` (`entryAfter`, 1205-A1.1); eine Basis, die zu keinem dieser Schlüsse
     * unter den Basen war (`lightOf`: `aliveAt`), oder eine ohne Bruch ergibt in `lightOf` nie einen Kandidaten. Sie kommt nicht in den Index (eine Obermenge bleibt: der Rest prüft `lightOf`).
     */
    const may = new Map<string, boolean>();
    // erster Schluss jenseits der Kante je Kante und Beginn (Flagge: Linie H1 → F1 ab F1; sonst die Zone von H1 ab H2 bzw. H1): viele Basen teilen ihn
    const breaks = new Map<string, number | null>();
    const breakIn = (s: Sided): number | null => {
      const from = searchFrom(s.base);
      const id = s.base.form === 'flag' ? `${s.es}|line|${s.base.h1.idx}|${s.base.f1.idx}` : `${s.es}|zone|${s.base.h1.idx}|${from}`;
      let brk = breaks.get(id);
      if (brk === undefined) breaks.set(id, (brk = closeBeyondAfter(full, s.es, edgeOf(full, s.es, tf, s.base), from)));
      return brk;
    };
    const mayTrade = (s: Sided, key: string): boolean => {
      let ok = may.get(key);
      if (ok === undefined) {
        const brk = breakIn(s);
        // zum Schluss einer Kerze vor der Reife ihrer Punkte gibt es die Basis nicht (ihre Punkte sind fertige Fraktale): dann zählt nur `max(Bruch, Reife)`
        const e = brk === null ? -1 : Math.max(brk, matureAt(s.base));
        ok = brk !== null && e < full.length && basesUpTo(full, e).set.has(key);
        may.set(key, ok);
      }
      return ok;
    };
    // in den Index kommen nur die Basen, die zählen können
    const basesAt = (all: readonly FormationBar[], k: number): Sided[] => {
      const { list, keys } = basesUpTo(all, k);
      return list.filter((s, i) => mayTrade(s, keys[i]));
    };
    const index = earlierIndexOf<Sided>(ctx, { form: 'TDF', keyOf: baseKey, basesAt, changeTimes: changeTimesOf, frozenEnd: true });
    const changes = [...new Set(changeTimesOf(full))].sort((a, b) => a - b);
    byTf.set(tf, (entry = { index, changes, at: new Map(), brk: new Map(), may, trades: { full, byInput: new Map() }, cores: new Map() }));
  }
  const { index, brk: brkMemo, trades, cores } = entry;
  const recent: Candidate[] = [];
  const now = basesUpTo(bars, bars.length - 1);
  const current = now.set;
  const byForm = new Map<TdfForm, Candidate[]>();
  for (const [i, s] of now.list.entries()) {
    // heutige Basis: nichts Gemerktes außer der Messung, die gleich bleibt (`measureShared`)
    const c = lightOf(env, view, tf, s.es, s.base, brkMemo, trades, {}, undefined, undefined, { cores, key: now.keys[i] });
    if (!c) continue;
    const list = byForm.get(s.base.form);
    if (list) list.push(c);
    else byForm.set(s.base.form, [c]);
  }
  for (const f of FORMS) recent.push(...(byForm.get(f) ?? []));
  if (bars.length === 0) return { recent, earlier: [] };
  const windowStart = historyStart(tf, at);
  const aliveAt = (k: number): ReadonlySet<string> => basesUpTo(bars, k).set;
  // ein beendeter Handel bleibt beendet (`LightMemo.done`): der Index gibt die Basis Messungen nach dem Ende nur in der vollen Liste (`frozenEnd`, 1205-A2.5)
  const m = index.measure({ tf, bars, windowStart, current }, (s) => {
    const memo = (s.memo ??= {});
    const c = memo.never ? null : lightOf(env, view, tf, s.es, s.base, brkMemo, trades, memo, windowStart, aliveAt, undefined, (t) => buildEnvWithoutZones(ctx, t, tf));
    // nie mehr: zum Schluss der Einstiegskerze nicht unter den Basen, oder ohne vollständigen Handel (beides steht fest, gleich zu welchem Schluss gefragt wird); der Index
    // liefert die Basis nicht mehr (`retire`), vorher übersprang sie jede Abfrage hier
    if (memo.never && tdfRetire.on) index.retire({ tf, bars, key: s.key! });
    return c;
  });
  return { recent, earlier: m.active, all: m.all, ended: m.ended };
}

/** Unterform eines Kandidaten nach den Punkten, die nur sie setzt (`pointsOf`) */
const formByPoints = (c: Candidate): TdfForm | undefined => {
  if (c.points.C1) return 'flag';
  if (c.points.L1) return 'triangle';
  if (c.points.LOW) return 'bowl';
  return c.points.FLOOR ? 'box' : undefined;
};

/**
 * Sucht je geladener Zeiteinheit (hoch → tief) und je Unterform (Flagge, Dreieck, Schale, Konsolidierung) die Punkte und misst die Aktivierung; es gilt die gemeinsame Auswahl
 * (`tradeSearchOf`): ein laufender Handel vor den Basen der letzten Kerze, sonst der beste Kandidat aller Unterformen (`compare`). Ein beendeter Handel ist keine Basis mehr, auch nicht
 * in `forms` (der beste Kandidat je Unterform); der verborgene Handel (Regel B) ebenso.
 */
export function analyzeTdf(ctx: FormationContext, t: number): TdfAnalysis[] {
  const tfs = ctx.timeframes();
  const root = tfs.length > 0 ? buildEnv(ctx, t, tfs[0]) : null;
  if (!root) return [];
  // die heutigen Basen der ersten Messung je Zeiteinheit (die der Suche selbst; die Regel B misst danach frühere Schlüsse)
  const firstRecent = new Map<ContextTimeframe, Candidate[]>();
  const search = tradeSearchOf(ctx, {
    form: 'TDF',
    points: TDF_IDENTITY,
    compare,
    misses: missesOf,
    measure: (env, tf, at) => {
      const m = measure(ctx, env, tf, at);
      if (!firstRecent.has(tf)) firstRecent.set(tf, m.recent);
      return m;
    },
    finalize: shownOf,
    atEntry: atEntryOf,
  });
  return tfs.map((tf) => {
    const env = envFor(root, ctx, t, tf);
    mainEnvs.add(env);
    const shown = search.shownAt(env, tf, t);
    const bars = env.views.get(tf)!.bars;
    const last = bars.length - 1;
    // beste Basis je Unterform unter den heutigen Basen ohne beendete und verborgene Handel
    const hidden = hiddenOf(tf, bars, search.tradeAt);
    const bestOf = new Map<TdfForm, Candidate>();
    for (const c of [...(firstRecent.get(tf) ?? [])].sort(compare)) {
      const form = formOf.get(c)!.form;
      if (bestOf.has(form) || (last >= 0 && (finishedBefore(c, last) || (enteredTrade(c) && c.trade!.entryIdx! < last && hidden(c))))) continue;
      bestOf.set(form, c);
    }
    // der eingefrorene Kandidat (1210-A16.1) ist ein neues Objekt ohne Eintrag in `formOf`: dann sagen seine Punkte die Unterform
    const shownForm = shown ? (formOf.get(shown)?.form ?? formByPoints(shown)) : undefined;
    // `forms` zeigt je Unterform die laufende Messung ihrer heutigen Basis; eingefroren ist nur der gezeigte Kandidat
    const forms = FORMS.filter((f) => bestOf.has(f)).map((f) => ({ form: f, candidate: fullOf(bestOf.get(f)!) }));
    return { tf, form: shownForm ?? null, candidate: shown ?? empty(tf), forms };
  });
}

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen oder stimmt die Reihenfolge nicht, sind die Prüfungen nicht messbar */
export function checkTdfCandidate(ctx: FormationContext, t: number, input: TdfPointsInput): Candidate {
  const env = buildEnv(ctx, t, input.tf);
  const bars = env?.views.get(input.tf)?.bars;
  if (!env || !bars) return empty(input.tf);
  const resolve = (a: Anchor): ObPoint | null => {
    const idx = bars.findIndex((b) => b.time === a.time);
    return idx < 0 ? null : { idx, price: a.price };
  };
  const rising = (list: (ObPoint | null)[]): list is ObPoint[] => list.every((p) => p !== null) && list.every((p, i) => i === 0 || p!.idx > list[i - 1]!.idx);
  const optional = (a: Anchor | undefined): ObPoint | null | undefined => (a ? resolve(a) : undefined);
  const h1 = resolve(input.h1);
  let es: ZoneSide;
  let base: TdfBase;
  if (input.form === 'flag') {
    const [c1, f1, c2] = [resolve(input.c1), resolve(input.f1), optional(input.c2)];
    if (!h1 || !rising([h1, c1, f1, ...(c2 === undefined ? [] : [c2])]) || !c1 || !f1 || c2 === null) return empty(input.tf);
    es = input.c1.price < input.h1.price ? 'resistance' : 'support';
    base = { form: 'flag', h1, c1, f1, c2: c2 ?? null };
  } else if (input.form === 'triangle') {
    const [l1, h2, l2] = [resolve(input.l1), resolve(input.h2), optional(input.l2)];
    if (!h1 || !rising([h1, l1, h2, ...(l2 === undefined ? [] : [l2])]) || !l1 || !h2 || l2 === null) return empty(input.tf);
    es = input.l1.price < input.h1.price ? 'resistance' : 'support';
    base = { form: 'triangle', h1, l1, h2, l2: l2 ?? null };
  } else if (input.form === 'bowl') {
    const [low, handle] = [resolve(input.low), optional(input.handle)];
    if (!h1 || !rising([h1, low, ...(handle === undefined ? [] : [handle])]) || !low || handle === null) return empty(input.tf);
    es = input.low.price < input.h1.price ? 'resistance' : 'support';
    base = { form: 'bowl', h1, low, handle: handle ?? null };
  } else {
    const tops = (input.tops ?? []).map(resolve);
    const bottoms = input.bottoms.map(resolve);
    if (!h1 || bottoms.length === 0 || !rising([h1, ...tops]) || !rising([h1, ...bottoms])) return empty(input.tf);
    es = input.bottoms[0].price < input.h1.price ? 'resistance' : 'support';
    base = { form: 'box', h1, tops: tops as ObPoint[], bottoms: bottoms as ObPoint[] };
  }
  return evaluate(env, input.tf, es, base);
}
