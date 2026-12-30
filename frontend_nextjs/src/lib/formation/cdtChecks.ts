/**
 * Doppeltop / Doppelboden (CDT): Prüfung je Bedingungs-ID und Zeichnungen Z-CDT-01 bis Z-CDT-06.
 * `analyzeCdt` sucht je geladener Zeiteinheit H1 und N aus den Wendepunkten und misst H2; `checkCdtCandidate` prüft eigene Punkte.
 *
 * Lesart der Zustände: bei Ereignis-Bedingungen (CDT-05, CDT-13, CDT-15) heißt ☑ „liegt vor“, bei dem Ausschluss CDT-15
 * also „ausgeschlossen“. Ohne die nötigen Daten ist der Zustand „nicht messbar“. Die Art von CDT-13 hängt von CDT-12 ab.
 */
import type { FormationContext } from './context';
import { fillEnd, outward, probeFractal, wickEnd, zoneGeometry, type ZoneSide } from './frz';
import { gapToRect } from './abcd';
import {
  correctionLow,
  flag,
  impulseStart,
  tri,
  meanRangeBefore,
  nearEdge,
  shapeOn,
  type CdtBase,
  type CdtPoint,
  type CdtShape,
} from './cdt';
import { levelPrice } from './fib';
import { CDT_PARAMS, FIB_PARAMS, FRZ_PARAMS, RSI_PARAMS, type CandleTimeframe, type ContextTimeframe } from './params';
import { cdtFormStates, firstBaseOf, pairsSweep, pivotPairs, type CdtFirstShape } from './cdtBase';
import { cdtStopException } from './cdtStopException';
import { historyStart } from './shownTrade';
import { emergencyStopOf } from './trade';
import { openEntry } from './entryOpen';
import { withTrade, type TradeInput } from './tradeApply';
import { tradeStatusOf } from './tradeStatus';
import type { TrendModel } from './trd';
import { earlierIndexOf, tradeSearchOf } from './tradeSelect';
import { TIMEFRAME_SEC } from '../analysis/candles';
import { buildEnv, dirSide, envFor, higherTrendTf, lowerTfOf, neighborTf, type Env } from './reasons';
import { reversalAt, reversalCandlesAt, type ReversalCandle } from './reversal';
import { divergenceOf, rsiExtreme, tradeSideOf } from './sig';
import { exemptFor, settle } from './settle';
import { TRADE_RULES, type Anchor, type Candidate, type Check, type CheckState, type Drawing, type FormationBar, type RuleKind, type RuleStatus, type Side, type Verdict } from './types';

const N = FRZ_PARAMS.neighbors;

const RULES: Record<string, [RuleKind, RuleStatus]> = {
  'CDT-01': ['required', 'confirmed'],
  'CDT-02': ['required', 'confirmed'],
  'CDT-03': ['required', 'confirmed'],
  'CDT-04': ['required', 'confirmed'],
  'CDT-05': ['required', 'confirmed'],
  'CDT-06': ['required', 'confirmed'],
  'CDT-07': ['bonus', 'confirmed'],
  'CDT-08': ['bonus', 'assumption'],
  'CDT-09': ['bonus', 'confirmed'],
  'CDT-10': ['bonus', 'confirmed'],
  'CDT-11': ['bonus', 'confirmed'],
  'CDT-12': ['required', 'confirmed'],
  'CDT-13': ['required', 'confirmed'],
  'CDT-14': ['bonus', 'confirmed'],
  'CDT-15': ['exclusion', 'confirmed'],
  'CDT-16': ['bonus', 'secondary'],
};

/** Bedingungen, an denen die Auswahl der Punkte misst: Form, Berührung, Trend und der Ausschluss */
const FORM_IDS = ['CDT-01', 'CDT-02', 'CDT-03', 'CDT-04', 'CDT-05', 'CDT-06'];

/** Bedingungen mit Prüfung, in der Reihenfolge des Regelwerks */
export const CDT_CHECK_IDS: readonly string[] = Object.keys(RULES);

export interface CdtPointsInput {
  tf: ContextTimeframe;
  /** Dochtspitzen: Öffnungszeit der Kerze und Preis */
  h1: Anchor;
  n: Anchor;
  /** Ohne Angabe: der äußerste Docht seit N */
  h2?: Anchor;
}

export interface CdtAnalysis {
  tf: ContextTimeframe;
  candidate: Candidate;
}

const U: CheckState = 'unmeasurable';

const mk = (id: string, state: CheckState, value?: number, kind?: RuleKind): Check => {
  const [defaultKind, status] = RULES[id];
  return { id, kind: kind ?? defaultKind, status, state, ...(value === undefined ? {} : { value }), drawings: [] };
};

function evaluate(env: Env, tf: ContextTimeframe, s: CdtFirstShape, withTradeBlock = true): Candidate {
  const view = env.views.get(tf)!;
  const trend = env.trends.get(tf)!;
  const fib = env.fibs.get(tf)!;
  const { bars } = view;
  const { es, cs, side, h1, n, h2, zone } = s;
  const checks: Check[] = [];
  const add = (id: string, state: CheckState, value?: number, kind?: RuleKind) => checks.push(mk(id, state, value, kind));
  const fractalDone = (idx: number, sideOf: ZoneSide) => {
    const probe = probeFractal(bars, idx, sideOf);
    return probe.leftBars === N && probe.rightBars === N && probe.beyond === 0;
  };

  // Form, Verhältnisse und Vortrend (CDT-01 bis CDT-06): dieselben Werte wie 2618 (`cdtFormStates`)
  const form = cdtFormStates(env, tf, s);
  const { core } = form;
  ['CDT-01', 'CDT-02', 'CDT-03', 'CDT-04', 'CDT-05', 'CDT-06'].forEach((id, j) => add(id, form.states[j], id === 'CDT-04' ? (form.depth ?? undefined) : undefined));

  // Ort und Kontext
  // CDT-07 liest über D1 das W1 (1209-A22.2, wie BUT-15 und 1208-A6.3.1); die Fib-Level für CDT-10 gibt es nur für die Kontext-Zeiteinheiten
  const trendTf = higherTrendTf(env, tf);
  const higherDir = trendTf ? (env.trends.get(trendTf)?.dir ?? null) : null;
  const higherTf = neighborTf(env, tf, -1);
  add('CDT-07', higherDir ? flag(dirSide(higherDir) === side) : U);
  const a = h2 ? meanRangeBefore(bars, h2.idx) : null;
  const b = meanRangeBefore(bars, h1.idx);
  add('CDT-08', a === null || b === null ? U : flag(a <= CDT_PARAMS.approach.ratio * b), a !== null && b ? a / b : undefined);
  const div = h2 ? divergenceOf(trend, es, h1.idx, h2.idx) : null;
  add('CDT-09', !div || div.a.wave === null || div.b.wave === null ? U : flag(div.tie));
  const atr = view.atr[h1.idx] ?? null;
  if (atr === null) add('CDT-10', U);
  else {
    const near = CDT_PARAMS.nearAtr * atr;
    const legs = [...fib.legs, ...(higherTf ? (env.fibs.get(higherTf)?.legs ?? []) : [])];
    const levels = legs.flatMap((leg) => [...FIB_PARAMS.levels, ...FIB_PARAMS.extensions.map((e) => -e)].map((l) => levelPrice(leg, l)));
    add('CDT-10', flag(levels.some((p) => gapToRect(zone, p) <= near)), near);
  }
  add('CDT-11', flag(CDT_PARAMS.timeframes.includes(tf)));

  // Signal
  add('CDT-12', core.c12, view.rsi[h1.idx] ?? undefined);
  const lowerTf = lowerTfOf(env, tf);
  // Ohne RSI-Extrem gilt die Bestätigungskerze als Einstieg (1205-B1.1): mit ihr ist CDT-13 ☑, auch wenn H2 danach weitergewandert ist
  const geo = tradeGeometry(bars, tf, s.first ?? n, h1, es);
  const confirm = h2 && geo && core.c12 === 'unmet' ? confirmGeometry(env, tf, s.first ?? n, h1, es, geo) : null;
  // CDT-13 und der Einstieg messen denselben Ort (nur das Preisband um H2): ☑ nur mit einem nutzbaren Einstieg oder einer Engulf-Kerze vor der Berührung; schließt die erste
  // Kerze am Ziel oder jenseits des Stops, ist CDT-13 ☐ (kein nutzbares Signal) und der Grund ohne Einstieg ist CDT-13. Mit RSI-Extrem gilt die volle Prüfung mit den Zonen.
  let reversal: CheckState = U;
  if (h2 && core.c12 === 'unmet') {
    const full = reversalAt(env, tf, side, h2, lowerTf ? [tf, lowerTf] : [tf]);
    if (confirm) reversal = confirm.usable ? 'met' : 'unmet';
    else if (closedConfirms(env, tf, side, h2, lowerTf ? [tf, lowerTf] : [tf]).length > 0) reversal = 'met';
    else reversal = full === 'unmeasurable' ? full : 'unmet';
  } else if (h2) reversal = reversalAt(env, tf, side, h2, lowerTf ? [tf, lowerTf] : [tf]);
  add('CDT-13', reversal, undefined, core.c12 === 'unmet' ? 'required' : 'bonus');
  const rsiH2 = h2 ? (view.rsi[h2.idx] ?? null) : null;
  add('CDT-14', rsiH2 === null ? U : tri(rsiExtreme(rsiH2, side)), rsiH2 ?? undefined);

  // Ausschluss
  add('CDT-15', core.c15);
  const own = trend.pivots.some((p) => p.idx === n.idx && p.kind === 'correction');
  add('CDT-16', h2 ? flag(fractalDone(h1.idx, es) && fractalDone(h2.idx, es) && own) : U);

  const drawings = drawingsOf(env, tf, s, view.rsi[h1.idx] ?? null);
  const withDrawings = checks.map((c) => ({
    ...c,
    drawings: [...new Set(drawings.filter((x) => x.rules.includes(c.id)).map((x) => x.id))],
  }));

  const stateOf = (id: string) => checks.find((c) => c.id === id)!.state;
  // Weder RSI-Extrem noch Umkehrkerze: der Einstieg wartet auf die Bestätigung, die Formation bleibt im Aufbau
  const signalMissing = stateOf('CDT-12') === 'unmet' && stateOf('CDT-13') !== 'met';
  // CDT-05 und das fehlende Signal (CDT-12/13) warten nur: im Aufbau
  const causesInvalid = (c: Check) =>
    (c.id === 'CDT-15' && c.state === 'met') || (['CDT-01', 'CDT-02', 'CDT-03', 'CDT-04', 'CDT-06'].includes(c.id) && c.state === 'unmet');
  const invalidBy = checks.filter(causesInvalid).map((c) => c.id);
  let verdict: Verdict = 'valid';
  if (invalidBy.length > 0) verdict = 'invalid';
  else if (stateOf('CDT-05') === 'unmet' || signalMissing) verdict = 'forming';
  verdict = settle(verdict, withDrawings, exemptFor('CDT', withDrawings));

  // N ist erst ein Punkt, wenn sein Fraktal fertig ist (CDT-03, FRM-18, wie C bei ABCD-02): vorher kein Punkt und keine Zeichnung an N. Das Urteil bleibt (gemessen mit den
  // Zeichnungen oben); die Auswahl zeigt auch Paare, die vor einem beendeten Handel zurückstanden, und die haben oft ein junges N (1203-P1 Schritt 5).
  const nDone = stateOf('CDT-03') === 'met';
  const shownDrawings = nDone ? drawings : drawings.filter((x) => x.id !== 'Z-CDT-03' && x.id !== 'Z-CDT-06');
  const shownChecks = nDone
    ? withDrawings
    : withDrawings.map((c) => ({ ...c, drawings: c.drawings.filter((id) => id !== 'Z-CDT-03' && id !== 'Z-CDT-06') }));
  const points: Candidate['points'] = { H1: { time: bars[h1.idx].time, price: h1.price } };
  if (nDone) points.N = { time: bars[n.idx].time, price: n.price };
  if (h2) points.H2 = { time: bars[h2.idx].time, price: h2.price };
  const candidate: Candidate = { code: 'CDT', side, tf, points, checks: shownChecks, drawings: shownDrawings, verdict, invalidBy };
  if (!withTradeBlock) return candidate;
  // Einstieg = Berührung der Zone von H1 durch H2 (nahe Kante), nur mit RSI-Extrem an H1 (CDT-12); ohne Berührung kein Einstieg (1203-P1 Schritt 5). Die Bestätigungskerze von
  // CDT-13 hat keinen Index, dann bleibt der Einstieg offen (1203-P1.8 a). Stop = Außenkante der Zone von H1, ein festes Ziel = nahe Kante der Fraktalzone an N (wie Z-CDT-05);
  // nach der Berührung liegen H2 und N fest (`tradeGeometry`), vorher gilt das heutige N
  const nZone = zoneGeometry(bars, n.idx, cs);
  const rsiEntry = stateOf('CDT-12') === 'met';
  let at: Geometry | null = geo;
  if (!rsiEntry) at = confirm?.usable ? confirm.geo : null;
  const entry = h2 && at ? at.entry : null;
  // vor dem Einstieg (auch mit Berührung, aber ohne RSI-Extrem) folgt das Ziel dem heutigen N; erst mit dem Einstieg liegt es fest
  const nearN = es === 'resistance' ? nZone.top : nZone.bottom;
  const tp1 = entry !== null && at ? at.tp1 : nearN;
  // ohne Einstieg: fehlt die Berührung (auch bei fehlendem Signal), wartet CDT-05; sonst fehlt das Signal (CDT-13 bei ☐ von CDT-12, sonst CDT-12)
  let noEntryReason = 'CDT-05';
  if (h2 && geo && !rsiEntry) noEntryReason = stateOf('CDT-12') === 'unmet' ? 'CDT-13' : 'CDT-12';
  const trade: TradeInput = {
    entry,
    stop: es === 'resistance' ? zone.top : zone.bottom,
    tp1,
    single: true,
    reason: entry === null ? { entry: noEntryReason } : {},
  };
  const impulse = impulseStart(env, tf, es, h1);
  // Stand nach dem Einstieg: Einstiegskerze = Berührung, Not-SL mit der ATR der Kerze davor (1203-P1.3), Stop mit der Ausnahme CDT-15 (1203-P1.7)
  return withTrade(
    candidate,
    env,
    tf,
    trade,
    true,
    entry !== null && at ? { entryIdx: at.touchIdx, fixed: true, entryBy: at.by ?? 'touch', stopException: stopExceptionOf(bars, h1, impulse), ...(rsiEntry ? {} : { second: false as const }) } : undefined,
  );
}

/** Die Stop-Ausnahme CDT-15 als Daten: H1, Länge Impulsbeginn → H1 und die Ausdehnung, ab der der Schluss ein Stop ist */
const stopExceptionOf = (bars: readonly FormationBar[], h1: CdtPoint, impulse: number | null) =>
  cdtStopException(bars[h1.idx].time, h1.price, impulse === null ? 0 : Math.abs(h1.price - impulse), CDT_PARAMS.violationExtension);

/** Fest ab der Berührung: Einstiegskerze, H2 bis dahin, das Korrekturtief N dazu, Einstieg und das Ziel */
interface Geometry {
  touchIdx: number;
  h2: CdtPoint;
  n: CdtPoint;
  entry: number;
  tp1: number;
  /** Einstieg im Schluss der Formationskerze (`close`: ATR der Einstiegskerze) oder mitten darin (`touch`: ATR der Kerze davor); ohne Angabe `touch` */
  by?: 'touch' | 'close';
}

/**
 * Einstieg mit der Bestätigungskerze (CDT-13, 1205-B1.1): der Schluss der ersten Engulf-Kerze nach der Berührung, in der Formations-Zeiteinheit oder der nächst tieferen, je
 * nachdem, welche zuerst schließt. Einstiegskerze = die Formationskerze, in der die Engulf-Kerze schließt; H2 (äußerster Docht bis dahin) und N liegen ab ihr fest.
 * `usable` ist falsch, wenn der Schluss das Ziel erreicht oder jenseits des Stops liegt: dann kein Einstieg. Ein CRV unter 1 sperrt das Einstiegs-Tor (1214-A2.2.1; vorher Einstieg
 * mit Hinweis HDL-02, 1205-B1.1); einen zweiten Einstieg mit einer weiteren Umkehrkerze gibt es hier nicht, dieser Einstieg ist schon eine Umkehrkerze.
 * In der offenen Formationskerze zählt die Bestätigung noch nicht (`closedConfirms`): Einstieg und Einstiegskerze ändern sich später nicht.
 */
interface Confirmation {
  geo: Geometry;
  usable: boolean;
}

/**
 * Umkehrkerzen (`reversalCandlesAt`), deren Formationskerze geschlossen ist, mit ihrem Index (1229-A5.8.1, wie `firstTurn` der Harmoniken): die Suche läuft auch in der offenen
 * Formationskerze und kennt schon tiefere Kerzen daraus. Die zählen erst mit ihrem Schluss, sonst stünde der Einstieg bis dahin an der Kerze davor. Fehlt die Formationskerze
 * (Datenlücke), zählen sie nicht.
 */
function closedConfirms(env: Env, tf: ContextTimeframe, side: Side, h2: CdtPoint, scans: readonly CandleTimeframe[]) {
  const { bars } = env.views.get(tf)!;
  const out: { hit: ReversalCandle; idx: number }[] = [];
  for (const hit of reversalCandlesAt(env, tf, side, h2, scans)) {
    let idx = bars.length - 1;
    while (idx > 0 && bars[idx].time > hit.time!) idx--;
    if (hit.time! < bars[idx].time + TIMEFRAME_SEC[tf]) out.push({ hit, idx });
  }
  return out;
}

function confirmGeometry(env: Env, tf: ContextTimeframe, first: CdtPoint, h1: CdtPoint, es: ZoneSide, touch: Geometry): Confirmation | null {
  const bars = env.views.get(tf)!.bars;
  const side = tradeSideOf(es);
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  const lowerTf = lowerTfOf(env, tf);
  const scans = lowerTf ? [tf, lowerTf] : [tf];
  const sec = TIMEFRAME_SEC[tf];
  const zone = zoneGeometry(bars, h1.idx, es);
  const stop = es === 'resistance' ? zone.top : zone.bottom;
  // H2 ist der äußerste Docht bis zur Kerze; jede Strecke mit gleichem H2 wird einmal geprüft
  let h2: CdtPoint | null = null;
  let k = touch.touchIdx;
  while (k < bars.length) {
    for (let j = first.idx + 1; j <= k; j++) {
      const price = wickEnd(bars[j], es);
      if (h2 === null || outward(es, price) > outward(es, h2.price)) h2 = { idx: j, price };
    }
    let end = k + 1;
    while (end < bars.length && outward(es, wickEnd(bars[end], es)) <= outward(es, h2!.price)) end++;
    let best: { close: number; closeAt: number; idx: number; by: 'touch' | 'close' } | null = null;
    for (const { hit, idx } of closedConfirms(env, tf, side, h2!, scans)) {
      const x = hit.tf as CandleTimeframe;
      if (idx < k || idx >= end) continue;
      const closeAt = hit.time! + TIMEFRAME_SEC[x];
      if (best === null || closeAt < best.closeAt) best = { close: hit.close!, closeAt, idx, by: x === tf || closeAt === bars[idx].time + sec ? 'close' : 'touch' };
    }
    if (best) {
      const n = correctionLow(bars, first, h2!, cs);
      const nZone = zoneGeometry(bars, n.idx, cs);
      const tp1 = es === 'resistance' ? nZone.top : nZone.bottom;
      const sell = es === 'resistance';
      const usable = (sell ? best.close > tp1 && best.close < stop : best.close < tp1 && best.close > stop);
      return { geo: { touchIdx: best.idx, h2: h2!, n, entry: best.close, tp1, by: best.by }, usable };
    }
    k = end;
  }
  return null;
}

/**
 * Einstiegskerze = die erste Kerze nach dem Anfang von N (`first`), deren Docht die nahe Kante der Zone von H1 erreicht (CDT-05); `null` ohne Berührung. H2 ist der äußerste Docht bis
 * dahin, N das Korrekturtief bis dieses H2 (`correctionLow`); beide ändern sich nach der Berührung nicht mehr, auch wenn der spätere äußerste Docht weiterwandert. So bleiben
 * Einstieg, Stop und Ziel der Handels über alle späteren Schlüsse gleich (Identität H1, 1203-P1.5 b).
 */
function tradeGeometry(bars: readonly FormationBar[], tf: ContextTimeframe, first: CdtPoint, h1: CdtPoint, es: ZoneSide): Geometry | null {
  const zone = zoneGeometry(bars, h1.idx, es);
  const entry = nearEdge(es, zone);
  const cs: ZoneSide = es === 'resistance' ? 'support' : 'resistance';
  let h2: CdtPoint | null = null;
  for (let k = first.idx + 1; k < bars.length; k++) {
    const price = wickEnd(bars[k], es);
    if (h2 === null || outward(es, price) > outward(es, h2.price)) h2 = { idx: k, price };
    // Berührung des Limit-Einstiegs: Bid (Verkauf) bzw. Ask (Kauf), 1214-A2.1.6; H2 bleibt der saubere Docht
    if (outward(es, price) < outward(es, entry) || outward(es, fillEnd(bars[k], es)) < outward(es, entry)) continue;
    const n = correctionLow(bars, first, h2, cs);
    const nZone = zoneGeometry(bars, n.idx, cs);
    return { touchIdx: k, h2, n, entry, tp1: es === 'resistance' ? nZone.top : nZone.bottom };
  }
  return null;
}

/** Prüfung einer fertigen Form für andere Formationen (2618 baut auf dem Doppeltop); dieselbe Messung wie `analyzeCdt` */
export const evaluateCdt = (env: Env, tf: ContextTimeframe, shape: CdtShape): Candidate => evaluate(env, tf, shape, false);

function drawingsOf(env: Env, tf: ContextTimeframe, s: CdtShape, rsiH1: number | null): Drawing[] {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const at = (idx: number, price: number): Anchor => ({ time: bars[idx].time, price });
  const lastTime = bars[bars.length - 1].time;
  const { es, cs, side, h1, n, h2, zone } = s;
  const ids = (list: number[]) => list.map((x) => `CDT-${String(x).padStart(2, '0')}`);
  const nZone = zoneGeometry(bars, n.idx, cs);
  const stopEdge = es === 'resistance' ? zone.top : zone.bottom;
  const targetEdge = nearEdge(es, nZone) === nZone.bottom ? nZone.top : nZone.bottom;
  const top = es === 'resistance';
  let from = h1.idx;
  let to = h1.idx;
  while (from > 0 && rsiExtreme(view.rsi[from - 1], side) === true) from--;
  while (to < bars.length - 1 && rsiExtreme(view.rsi[to + 1], side) === true) to++;
  const out: Drawing[] = [
    { id: 'Z-CDT-01', tool: 'zone', anchors: [at(h1.idx, zone.bottom), { time: lastTime, price: zone.top }], rules: ids([1, 5, 15]), side },
    {
      id: 'Z-CDT-03',
      tool: 'zone',
      anchors: [at(n.idx, nZone.bottom), { time: lastTime, price: nZone.top }],
      rules: ids([3]),
      side,
    },
    {
      id: 'Z-CDT-04',
      tool: 'zone',
      anchors: [at(from, top ? RSI_PARAMS.overbought : 0), at(to, top ? 100 : RSI_PARAMS.oversold)],
      rules: ids([12]),
      side,
    },
    {
      id: 'Z-CDT-05',
      tool: 'label',
      anchors: [{ time: lastTime, price: stopEdge }, { time: lastTime, price: targetEdge }],
      rules: TRADE_RULES,
      side,
    },
    { id: 'Z-CDT-06', tool: 'hline', anchors: [at(n.idx, n.price)], rules: ids([3]), side },
  ];
  if (h2) {
    const prices = [h1.price, h2.price];
    out.splice(1, 0, {
      id: 'Z-CDT-02',
      tool: 'zone',
      anchors: [at(h1.idx, Math.min(...prices)), at(h2.idx, Math.max(...prices))],
      rules: ids([5]),
      side,
    });
  }
  return rsiH1 === null ? out.filter((d) => d.id !== 'Z-CDT-04') : out;
}

function unmeasurable(tf: ContextTimeframe): Candidate {
  const checks = CDT_CHECK_IDS.map((id) => mk(id, U));
  return { code: 'CDT', side: 'buy', tf, points: {}, checks, drawings: [], verdict: 'forming' };
}

/** Punkte der Identität des Handels (`pointsKey`): nur H1. H2 wandert nach dem Einstieg (der äußerste Docht); N und die Einstiegskerze liegen ab der Berührung fest (Einstiegskerze und Einstieg stecken im Schlüssel) */
export const CDT_IDENTITY = ['H1'] as const;

/** Eine Basis: H1 und der erste Wendepunkt danach (Anfang von N); sie ändert sich nur, wo sich die Wendepunkte ändern */
interface Sided {
  es: ZoneSide;
  h1: CdtPoint;
  first: CdtPoint;
}

const baseKey = ({ es, h1, first }: Sided): string => `${es}|${h1.idx}|${first.idx}`;


/** Index der früheren Basen je Kontext und Zeiteinheit; `trend` ist der Trend der jüngsten Messung (seine `spans` nennen die Kerzen, an denen ein Wendepunkt kam oder ging) */
const indexOf = new WeakMap<FormationContext, Map<ContextTimeframe, { index: ReturnType<typeof earlierIndexOf<Sided>>; holder: { trend: TrendModel | undefined } }>>();

/** Zu einem leichten Kandidaten: Umgebung, Basis und der volle Kandidat (erst bei Bedarf gerechnet) */
const lazy = new WeakMap<Candidate, { env: Env; tf: ContextTimeframe; base: Sided; full?: Candidate; misses?: number }>();

/** Basis eines voll gemessenen Kandidaten der letzten Kerze (1210-A16.1); die leichten tragen sie in `lazy` */
const basisOf = new WeakMap<Candidate, Sided>();

const misses = (cand: Candidate): number =>
  cand.checks.filter((c) => (FORM_IDS.includes(c.id) && c.state === 'unmet') || (c.id === 'CDT-15' && c.state === 'met')).length;

/** Form der Basis mit dem heutigen Korrekturtief und H2 (wie `selectBases`) */
const shapeOfBase = (bars: readonly FormationBar[], tf: ContextTimeframe, b: Sided): CdtFirstShape => {
  const { h1, n, first } = firstBaseOf(bars, b);
  return { ...shapeOn(bars, tf, { h1, n }, b.es), first };
};

/** Der volle Kandidat zu einem leichten (nur die gewählte Basis braucht ihn) */
function fullOf(c: Candidate): Candidate {
  const l = lazy.get(c);
  if (!l) return c;
  l.full ??= evaluate(l.env, l.tf, shapeOfBase(l.env.views.get(l.tf)!.bars, l.tf, l.base));
  return l.full;
}

/** Wie `misses`, auch für einen leichten Kandidaten */
function missesOf(c: Candidate): number {
  const l = lazy.get(c);
  if (!l) return misses(c);
  l.misses ??= misses(fullOf(c));
  return l.misses;
}

const anchorAt = (bars: readonly FormationBar[], idx: number, price: number): Anchor => ({ time: bars[idx].time, price });

/**
 * Leichter Kandidat einer früheren Basis: Punkte H1, N und H2 (fest ab der Berührung) und der Handel mit seinem Stand, so wie `evaluate` sie rechnet; ohne Prüfungen und
 * Zeichnungen. `null` ohne Handel (kein RSI-Extrem an H1, keine Berührung) und, wenn die Berührung nicht im Verlaufsfenster oder nicht vor der letzten Kerze liegt.
 */
function lightOf(env: Env, tf: ContextTimeframe, base: Sided, windowStart: number): Candidate | null {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const { es, h1, first } = base;
  const side = tradeSideOf(es);
  const rsi = rsiExtreme(view.rsi[h1.idx] ?? null, side);
  if (rsi === null) return null;
  const touch = tradeGeometry(bars, tf, first, h1, es);
  // ohne RSI-Extrem: die Bestätigungskerze (CDT-13, 1205-B1.1)
  const confirm = rsi === true || !touch ? null : confirmGeometry(env, tf, first, h1, es, touch);
  let geo = touch;
  if (rsi !== true) geo = confirm?.usable ? confirm.geo : null;
  if (!geo || geo.touchIdx >= bars.length - 1 || bars[geo.touchIdx].time < windowStart) return null;
  const zone = zoneGeometry(bars, h1.idx, es);
  const stop = es === 'resistance' ? zone.top : zone.bottom;
  // Einstieg wie in `withTrade` (1214-A2.8, A2.2.1, A2.3.1): Tor mit Spread; bei CRV unter 1 die Umkehrkerze der tieferen Zeiteinheit, nur nach dem Einstieg mit RSI-Extrem
  // (der Einstieg mit der Bestätigungskerze ist schon eine Umkehrkerze). Ohne Handel zählt die frühere Basis nicht
  const o = openEntry(env, tf, side, { idx: geo.touchIdx, by: geo.by ?? 'touch', entry: geo.entry, stop, tp1: geo.tp1, second: rsi === true });
  if (!o.open || o.idx >= bars.length - 1) return null;
  const emergencyStop = emergencyStopOf(o.stop, side, view.atr[o.idx - (o.by === 'close' ? 0 : 1)] ?? null);
  // die Stop-Ausnahme CDT-15 gilt für den Stop an der Zone von H1, nicht für den Stop der Umkehrkerze
  const stopException = o.reversal ? undefined : stopExceptionOf(bars, h1, impulseStart(env, tf, es, h1));
  const status = tradeStatusOf({ bars, entryIdx: o.idx, side, entry: o.entry, stop: o.stop, emergencyStop, fixed: { tp1: geo.tp1 }, ...(stopException ? { stopException } : {}) });
  const c: Candidate = {
    code: 'CDT',
    side,
    tf,
    points: { H1: anchorAt(bars, h1.idx, h1.price), N: anchorAt(bars, geo.n.idx, geo.n.price), H2: anchorAt(bars, geo.h2.idx, geo.h2.price) },
    checks: [],
    drawings: [],
    verdict: 'invalid',
    trade: { entry: o.entry, stop: o.stop, emergencyStop, tp1: geo.tp1, reason: {}, status, entryIdx: o.idx, single: true, ...(o.reversal ? { reversal: o.reversal } : {}) },
  };
  lazy.set(c, { env, tf, base });
  return c;
}

/**
 * Misst die Basen einer Zeiteinheit: die heutigen (voll, die Auswahl zählt ihre verletzten Bedingungen) und die früheren im Verlaufsfenster (1203-P1.5 b, leicht). Eine
 * frühere Basis zählt nur mit einem Handel, dessen Berührung im Fenster und vor der letzten Kerze liegt; Einstiegskerze, H2 und N liegen ab der Berührung fest.
 */
function measure(ctx: FormationContext, env: Env, tf: ContextTimeframe, now: number): { recent: Candidate[]; earlier: Candidate[] } {
  const bars = env.views.get(tf)!.bars;
  const pairs: Sided[] = pivotPairs(env, tf);
  const recent = pairs.map((b) => {
    const c = evaluate(env, tf, shapeOfBase(bars, tf, b));
    basisOf.set(c, b);
    return c;
  });
  if (bars.length === 0) return { recent, earlier: [] };
  const windowStart = historyStart(tf, now);
  let byTf = indexOf.get(ctx);
  if (!byTf) indexOf.set(ctx, (byTf = new Map()));
  let entry = byTf.get(tf);
  if (!entry) {
    const holder: { trend: TrendModel | undefined } = { trend: undefined };
    // Die Paare ändern sich nur dort, wo ein Wendepunkt kommt oder geht: die Kerzen `from` und `to` der Spannen des Trendzugs (der Stand nach Kerze k gleicht dem Trend über die ersten k + 1 Kerzen)
    const changeTimes = () => (holder.trend?.spans ?? []).flatMap((sp) => [sp.from, sp.to]).filter((k) => Number.isFinite(k));
    const sweep = pairsSweep();
    const index = earlierIndexOf<Sided>(ctx, {
      form: 'CDT',
      keyOf: baseKey,
      basesAt: (_all, k) => sweep(holder.trend, k),
      changeTimes,
    });
    byTf.set(tf, (entry = { index, holder }));
  }
  entry.holder.trend = env.trends.get(tf);
  const index = entry.index;
  const earlier: Candidate[] = [];
  const got = index({ tf, bars, windowStart, current: new Set(pairs.map(baseKey)) });
  for (const b of got) {
    const c = lightOf(env, tf, b, windowStart);
    if (c) earlier.push(c);
  }
  return { recent, earlier };
}

/**
 * Sucht je geladener Zeiteinheit (hoch → tief) H1 und N und misst H2; es gilt die gemeinsame Auswahl (`tradeSearchOf`): ein laufender Handel vor den Basen der letzten
 * Kerze, sonst das Paar mit den wenigsten verletzten Form-Bedingungen, bei Gleichstand das jüngste
 */
export function analyzeCdt(ctx: FormationContext, t: number): CdtAnalysis[] {
  const tfs = ctx.timeframes();
  const base = tfs.length > 0 ? buildEnv(ctx, t, tfs[0]) : null;
  if (!base) return [];
  const search = tradeSearchOf(ctx, {
    form: 'CDT',
    points: CDT_IDENTITY,
    compare: (a, b) => missesOf(a) - missesOf(b),
    misses: missesOf,
    measure: (env, tf, now) => measure(ctx, env, tf, now),
    finalize: fullOf,
    // N und H2 der Basis wie zum Einstiegsschluss (die Kerzen bis dahin)
    atEntry: (c, env) => {
      const base = lazy.get(c)?.base ?? basisOf.get(c);
      const bars = env.views.get(c.tf as ContextTimeframe)?.bars;
      return base && bars && base.first.idx < bars.length ? evaluate(env, c.tf as ContextTimeframe, shapeOfBase(bars, c.tf as ContextTimeframe, base)) : null;
    },
  });
  return tfs.map((tf) => ({ tf, candidate: search.shownAt(envFor(base, ctx, t, tf), tf, t) ?? unmeasurable(tf) }));
}

/** Prüft eigene Punkte; ist eine Kerze nicht geschlossen oder nicht geladen, sind die Prüfungen nicht messbar */
export function checkCdtCandidate(ctx: FormationContext, t: number, input: CdtPointsInput): Candidate {
  const env = buildEnv(ctx, t, input.tf);
  const bars = env?.views.get(input.tf)?.bars;
  if (!env || !bars) return unmeasurable(input.tf);
  const idxOf = (a: Anchor) => bars.findIndex((b) => b.time === a.time);
  const [i1, i2] = [idxOf(input.h1), idxOf(input.n)];
  const idxH2 = input.h2 ? idxOf(input.h2) : undefined;
  // Reihenfolge H1 < N < H2 (wie ABCD-01 bei AB=CD): sonst ist H2 nicht der Anlauf nach N
  if (i1 < 0 || i2 <= i1 || idxH2 === -1 || (idxH2 !== undefined && idxH2 <= i2)) return unmeasurable(input.tf);
  const es: ZoneSide = input.h1.price > input.n.price ? 'resistance' : 'support';
  const base: CdtBase = { h1: { idx: i1, price: input.h1.price }, n: { idx: i2, price: input.n.price } };
  const h2: CdtPoint | undefined = input.h2 && idxH2 !== undefined ? { idx: idxH2, price: input.h2.price } : undefined;
  return evaluate(env, input.tf, shapeOn(bars, input.tf, base, es, h2));
}
