/**
 * Einstieg von Butterfly und Crab (1209-A16.1, A20.2; SIG-05): RSI(7) am D im Extrem → Einstieg an der Berührung des D-Levels (`harmonicFreeze`);
 * sonst Einstieg am Schluss der ersten Kerze, zu deren Schluss eine Umkehrkerze am D steht, gesucht wie beim Umkehrweg von AB=CD (Formations-Zeiteinheit
 * und nächsttiefere, unter M15 ist das M5), Stop 1:1; ohne beides kein Einstieg (die Formation wartet). BUT-16 und CRB-16 bleiben eigene Zeilen
 * (nur die tiefere Zeiteinheit).
 * SIG-38 sperrt nur den Einstieg an der Berührung (wie ABCD-27); beide Formationen kennen keine Ausnahme. Gesperrt wartet die Formation auf die Umkehrkerze
 * (1216-A14.1.2, Halil 2026-12-16): sie bleibt im Aufbau, bis eine kommt, statt ohne Einstieg gültig zu stehen; der Handelsblock nennt den Grund (`SIG38_WAIT`).
 * Das gilt auch für die Einstellung „an der Berührung“ (1216-A14.1.2.1); „nur RSI“ kennt keine Umkehrkerze und bleibt ohne Einstieg.
 * Alles hängt nur an Kerzen bis zur Einstiegskerze: spätere Kerzen ändern einen Einstieg nicht.
 */
import { TIMEFRAME_SEC } from '../analysis/candles';
import type { FormationContext } from './context';
import { outward, wickEnd } from './frz';
import { ABCD_PARAMS, type CandleTimeframe, type ContextTimeframe, type HARMONIC_PARAMS } from './params';
import { buildEnv, lowerTfOf, touches, type Env } from './reasons';
import { reversalAt, strongEngulfs } from './reversal';
import { rsiExtreme } from './sig';
import { emergencyStopOf, entryGate, fibPrice, targetEnd } from './trade';
import { tradeStatusOf } from './tradeStatus';
import { harmonicFreeze, harmonicStop, harmonicTrade, type FibRun, type HarmonicFreeze, type TradeInput, withTrade } from './tradeApply';
import { TRADE_RULES, type Candidate, type CheckState, type FormationBar, type Side } from './types';
import { NORISK_WAIT, SIG38_NO_TRADE, SIG38_WAIT, SPREAD_WAIT, sig38Blocks, type XabcdShape } from './xabcd';

export interface HarmonicEntry {
  /** Handelsblock; null: die Umkehrkerze steht, aber das Ziel liegt schon hinter ihrem Schluss (wie AB=CD, Entscheidung 4): kein Handelsblock */
  input: TradeInput | null;
  /** Stand nach dem Einstieg an der Berührung (`withTrade`) */
  run?: FibRun;
  /** Einstiegskerze des Umkehrwegs (der Stand steht dann schon in `input`) */
  turnIdx?: number;
  /** Eingefrorene Linien ab der Einstiegskerze (`frozenEntryDrawings`, `frozenStopDrawings`) */
  lines: { freeze: HarmonicFreeze; stop: number } | null;
  /** Ende der Ziel-Fib A → D */
  fibEnd: number | null;
  /** RSI am Einstieg bzw. an der Berührung; ersetzt den Wert der RSI-Zeile am weitergelaufenen D */
  rsi: { state: CheckState; value?: number } | null;
  /** Das D-Level ist berührt, der RSI nicht im Extrem und noch keine Umkehrkerze da: die Formation ist im Aufbau */
  waiting: boolean;
}

interface Turn {
  /** Kerze der Formations-Zeiteinheit, zu deren Schluss die Umkehrkerze bekannt ist */
  idx: number;
  /** D bis zu dieser Kerze */
  d: { idx: number; price: number };
}

/** Umgebung der letzten Kerze mit Zonen (frühere Schlüsse der Suche rechnen ohne) */
const zonesOfLast = (env: Env): Env | null => (env.withZones ? env.withZones() : env);

/** Ergebnis der Zonen-Prüfung je Kontext: hängt nur an Kerzen bis zu ihrem Schluss */
const zoneStore = new WeakMap<FormationContext, Map<string, boolean>>();

/** Umkehrkerze an einer Zone zum Schluss der Kerze `k` (`reversalAt` in der Umgebung dieses Schlusses) */
function atZone(env: Env, tf: ContextTimeframe, side: Side, k: number, d: { idx: number; price: number }, scans: readonly CandleTimeframe[]): boolean {
  const { bars } = env.views.get(tf)!;
  const live = k === bars.length - 1;
  let store = env.ctx && zoneStore.get(env.ctx);
  if (env.ctx && !store) zoneStore.set(env.ctx, (store = new Map()));
  const key = `${tf}|${bars[k].time}|${side}|${bars[d.idx].time}|${d.price}|${scans.join()}`;
  let hit = store?.get(key);
  if (hit === undefined) {
    const zones = live ? zonesOfLast(env) : buildEnv(env.ctx!, bars[k].time + TIMEFRAME_SEC[tf], tf);
    hit = !!zones && reversalAt(zones, tf, side, d, scans) === 'met';
    store?.set(key, hit);
  }
  return hit;
}

/**
 * Erste Kerze ab der Berührung, zu deren Schluss eine Umkehrkerze am D steht, gesucht wie beim Umkehrweg von AB=CD: in der Formations-Zeiteinheit und
 * der nächsttieferen, im Band um D (`ABCD_PARAMS.nearAtr` × ATR) oder an einer Zone. D läuft mit dem äußersten Docht. Geprüft werden nur die Kerzen,
 * in denen eine volumenstarke Engulf-Kerze fertig wird; die Zonen nur, wenn diese das Band verfehlt. Das Ergebnis hängt nur an Kerzen bis zum Einstieg.
 * Die tiefere Reihe zählt nur, wenn sie bis zur Berührung zurückreicht: sonst wäre ihre erste Umkehrkerze unbekannt.
 */
function firstTurn(env: Env, tf: ContextTimeframe, s: XabcdShape, touchIdx: number): Turn | null {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const sec = TIMEFRAME_SEC[tf];
  const lower = lowerTfOf(env, tf);
  const lowerBars = lower ? env.views.get(lower)?.bars : undefined;
  const scans: CandleTimeframe[] = lower && lowerBars && lowerBars.length > 0 && lowerBars[0].time <= bars[touchIdx].time ? [tf, lower] : [tf];
  const price = (k: number) => wickEnd(bars[k], s.es);
  let next = touchIdx;
  for (let d = touchIdx; d < bars.length; d = next) {
    // nächste Kerze mit weiterem Docht: ab ihr gilt ein neues D
    for (next = d + 1; next < bars.length && outward(s.es, price(next)) <= outward(s.es, price(d)); next++);
    const atr = view.atr[d] ?? null;
    if (atr === null) continue;
    const near = ABCD_PARAMS.nearAtr * atr;
    const band = { top: price(d) + near, bottom: price(d) - near };
    // je Formationskerze: liegt eine ihrer neuen Engulf-Kerzen im Band?
    const found = new Map<number, boolean>();
    for (const x of scans) {
      for (const e of strongEngulfs(env, x, s.side, bars[d].time)) {
        const k = barAt(bars, e.time);
        if (k >= next || e.time >= bars[k].time + sec) continue;
        found.set(k, (found.get(k) ?? false) || e.bars.some((b) => touches(band, b)));
      }
    }
    const at = { idx: d, price: price(d) };
    for (const k of [...found.keys()].sort((a, b) => a - b)) {
      if (found.get(k) || atZone(env, tf, s.side, k, at, scans)) return { idx: k, d: at };
    }
  }
  return null;
}

/** Letzte Kerze mit Öffnungszeit bis `time` */
function barAt(bars: readonly FormationBar[], time: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * Sperrt das Einstiegs-Tor (Spread der Berührungskerze, kein Risiko) den Einstieg an der Berührung, ist das der Grund der Wartezeile (1216-A14.2 = B); sonst null.
 * Das CRV bleibt außen vor: bei Harmoniken ist es eine eigene Entscheidung (kein zweiter Einstieg).
 */
export function touchGateWait(bars: FormationBar[], side: Side, input: TradeInput, idx: number): string | null {
  if (input.entry === null || input.stop === null) return null;
  const gate = entryGate({ entry: input.entry, stop: input.stop, tp1: null, spread: bars[idx]?.spread }, side);
  if (gate === 'spread') return SPREAD_WAIT;
  return gate === 'noRisk' ? NORISK_WAIT : null;
}

/**
 * @param dTarget D-Level, `tol` Pip-Toleranz der Berührung, `reached` D-Level erreicht, `rule` ID der Bedingung, auf die ein nicht erreichtes D wartet
 */
export function harmonicEntry(
  env: Env,
  tf: ContextTimeframe,
  s: XabcdShape,
  o: { dTarget: number; tol: number; reached: boolean; targets: typeof HARMONIC_PARAMS.targets; reachedRule: string; reversalRule: string; rsiRule: string },
): HarmonicEntry {
  const { a, d, es, side } = s;
  const view = env.views.get(tf)!;
  const { bars } = view;
  const freeze = o.reached ? harmonicFreeze(bars, s, o.dTarget, o.tol, false) : null;
  const none: HarmonicEntry = { input: null, lines: null, fibEnd: d?.price ?? null, rsi: null, waiting: false };
  if (!d || !freeze) return { ...none, input: harmonicTrade(a, d ?? null, o.reached, o.targets, o.reachedRule, freeze) };

  const rsiValue = view.rsi[freeze.idx] ?? null;
  const extreme = rsiExtreme(rsiValue, side);
  const rsi = rsiValue === null ? { state: 'unmeasurable' as const } : { state: extreme ? ('met' as const) : ('unmet' as const), value: rsiValue };

  // Einstiegsweg nach Einstellung (1208-A8): an der Berührung bei RSI im Extrem (Regelbuch und „nur RSI“) oder ohne Bedingung; „nur RSI“ kennt keine Umkehrkerze
  const mode = env.rules.harmonicEntry;
  const atTouch = mode === 'touch' || (mode !== 'reversal' && extreme);
  // SIG-38 sperrt den Einstieg an der Berührung: mit Umkehrweg wartet die Formation auf die Umkehrkerze (1216-A14.1.2), „nur RSI“ bleibt ohne Einstieg
  const vetoed = atTouch && sig38Blocks(view, es, freeze.idx);
  if (vetoed && mode === 'rsi') return { ...none, input: SIG38_NO_TRADE, rsi };
  if (atTouch && !vetoed) {
    const stop = harmonicStop(a, freeze, o.targets.stop);
    const touchInput = harmonicTrade(a, d, true, o.targets, o.reachedRule, freeze);
    // 1216-A14.2 = B: sperrt das Tor (Spread, kein Risiko) den Einstieg an der Berührung, wartet die Formation auf die Umkehrkerze; „nur RSI“ kennt keine
    const gateWait = mode === 'rsi' ? null : touchGateWait(bars, side, touchInput, freeze.idx);
    if (gateWait) return entryByTurn(env, tf, s, o.targets, freeze.idx, gateWait, rsi, true);
    return {
      ...none,
      input: touchInput,
      run: { entryIdx: freeze.idx, from: a.price, targets: o.targets },
      lines: { freeze, stop },
      fibEnd: targetEnd(a.price, d.price, stop),
      rsi,
    };
  }

  if (mode === 'rsi') {
    // kein Einstieg mehr an dieser Berührung (wie die SIG-38-Sperre): kein Handel, das Urteil geben die Bedingungen
    const why = o.rsiRule;
    return { ...none, input: { entry: null, stop: null, tp1: null, reason: { entry: why, stop: why, tp1: why } }, rsi };
  }

  return entryByTurn(env, tf, s, o.targets, freeze.idx, vetoed ? SIG38_WAIT : o.reversalRule, rsi, vetoed === true);
}

/**
 * Einstieg mit der Umkehrkerze nach der Berührung `idx` (SIG-05, Umkehrweg von AB=CD): Einstieg am Schluss der ersten Kerze, zu deren Schluss eine Umkehrkerze am D steht,
 * Stop 1:1; ohne sie wartet die Formation (`waiting`, Grund `why`). Gemeinsam für Butterfly und Crab und für die Sperre durch SIG-38 bei Gartley und Bat (1216-A14.1.2).
 * `rsi`: der RSI-Wert an der Berührung; in der Wartezeile bleibt er nur nach der SIG-38-Sperre (`showRsiWhileWaiting`).
 */
export function entryByTurn(
  env: Env,
  tf: ContextTimeframe,
  s: XabcdShape,
  T: typeof HARMONIC_PARAMS.targets,
  idx: number,
  why: string,
  rsi: HarmonicEntry['rsi'],
  showRsiWhileWaiting: boolean,
): HarmonicEntry {
  const { a, side } = s;
  const d = s.d!;
  const view = env.views.get(tf)!;
  const { bars } = view;
  const none: HarmonicEntry = { input: null, lines: null, fibEnd: d.price, rsi: null, waiting: false };
  const turn = firstTurn(env, tf, s, idx);
  if (!turn) {
    const wait = { entry: why, stop: why, tp1: why };
    // nach der SIG-38-Sperre zeigt die RSI-Zeile weiter den Wert an der Berührung
    return { ...none, input: { entry: null, stop: null, tp1: null, reason: wait }, waiting: true, ...(showRsiWhileWaiting ? { rsi } : {}) };
  }
  const entry = bars[turn.idx].close;
  const tp1At = fibPrice(a.price, turn.d.price, T.tp1);
  // liegt das Ziel schon hinter dem Schluss der Umkehrkerze (nicht auf der Gewinnseite), gibt es keinen Handel
  if (side === 'buy' ? tp1At <= entry : tp1At >= entry) return { ...none, rsi };
  const stop = 2 * entry - tp1At;
  const end = targetEnd(a.price, d.price, stop);
  const status = tradeStatusOf({
    bars,
    entryIdx: turn.idx,
    side,
    entry,
    stop,
    emergencyStop: emergencyStopOf(stop, side, view.atr[turn.idx] ?? null),
    from: a.price,
    targets: T,
    extreme: turn.d.price,
  });
  return {
    ...none,
    input: {
      entry,
      stop,
      tp1: fibPrice(a.price, end, T.tp1),
      tp1AtEntry: tp1At,
      tp2: fibPrice(a.price, end, T.tp2),
      tp2AtEntry: fibPrice(a.price, turn.d.price, T.tp2),
      reason: {},
      status,
      entryAtrIdx: turn.idx,
    },
    turnIdx: turn.idx,
    lines: { freeze: { idx: turn.idx, touchEnd: entry }, stop },
    fibEnd: end,
    rsi,
  };
}

/** Handelsblock an den fertigen Kandidaten; ohne Handel bleiben die Handels-Zeichnungen weg */
export function withHarmonicTrade(candidate: Candidate, env: Env, tf: ContextTimeframe, entry: HarmonicEntry): Candidate {
  if (!entry.input) return { ...candidate, drawings: candidate.drawings.filter((x) => x.rules !== TRADE_RULES) };
  const traded = withTrade(candidate, env, tf, entry.input, false, entry.run);
  if (entry.turnIdx !== undefined && traded.trade) traded.trade = { ...traded.trade, entryIdx: entry.turnIdx };
  return traded;
}
