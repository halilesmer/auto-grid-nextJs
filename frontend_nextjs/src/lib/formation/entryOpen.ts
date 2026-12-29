/**
 * Eröffnung eines Handels (1214-A2): Einstiegs-Tor (`entryGate`) und, wenn der direkte Einstieg am Verhältnis scheitert, der zweite Einstieg mit der Umkehrkerze der tieferen
 * Zeiteinheit (1214-A2.3.1 = A, Halil 2026-12-15; Regelbuch SIG-29). Eine Stelle für `withTrade` (tradeApply.ts) und die leichten Kandidaten der Formationen, damit Suche und
 * Handelsbuch denselben Handel sehen.
 *
 * Zweiter Einstieg (nur nach `crv`, nicht nach `noRisk`, `spread` oder einem anderen Grund ohne Handel):
 * - Fenster: ab der Kerze des direkten Einstiegs (Einstieg am Schluss: ab der Kerze danach, denn erst mit dem Schluss steht das Verhältnis fest). Es schließt, sobald ein Docht
 *   der tieferen Zeiteinheit (bei fehlenden tieferen Kerzen: der Formations-Zeiteinheit) das Ziel erreicht, eine Kerze der Formations-Zeiteinheit jenseits des Stops
 *   schließt oder ein Docht den Not-SL (Stop ± ATR wie beim direkten Handel) erreicht, also wo der direkte Handel enden würde; dann gibt es keinen Handel.
 *   In der Einstiegskerze einer Berührung zählt das Ziel erst nach der Berührung (1227-A3.47): maßgeblich ist die erste Kerze der tieferen Zeiteinheit, die den Einstieg
 *   erreicht. Liegt das Ziel in derselben tieferen Kerze, zählt es nur, wenn die Reihenfolge sicher ist (Eröffnung schon am Einstieg oder Schluss am Ziel). Fehlt die tiefere
 *   Kerze mit der Berührung, schließt die Einstiegskerze das Fenster nicht mit dem Ziel. Das Regelbuch schweigt dazu (Annahme).
 * - Umkehrkerze: ein volumenstarker Engulf der tieferen Zeiteinheit in Handelsrichtung (SIG-23 bis SIG-25, `strongEngulfs`), von dem ein Docht im Bereich zwischen Einstieg und
 *   Stop liegt (SIG-26). Das Regelbuch nennt für den Einstieg mit Engulf den Schluss der Engulf-Kerze und den Stop hinter der Engulf-Zone (SIG-23, SIG-27); darum der Engulf
 *   und nicht die Bestätigungskerze von CDT-13 (`reversalCandlesAt`, Band um einen Formationspunkt).
 * - Werte: Einstieg = Schluss der Engulf-Kerze, Stop = Außenkante der Engulf-Zone (SIG-27: Kauf von der Eröffnung der umschlossenen Kerze bis zum tiefsten Tief der
 *   Engulf-Kerzen), Ziel unverändert. Das Tor misst neu (Spread der Engulf-Kerze); scheitert es, schließt das Fenster ohne Handel.
 * - Einstiegskerze ist die Formationskerze, in der die Engulf-Kerze schließt. Gesucht wird nur in Formationskerzen bis zur letzten: ein Engulf in einer noch offenen
 *   Formationskerze zählt erst mit ihrem Schluss. Kausal: jedes Ereignis hängt nur an Kerzen bis zu ihm, das erste Ereignis beendet die Suche.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import type { TimeframeView } from './context';
import { fillEnd, wickEnd } from './frz';
import type { CandleTimeframe, ContextTimeframe } from './params';
import { lowerTfOf, type Env } from './reasons';
import { strongEngulfs } from './reversal';
import { emergencyStopOf, entryGate, type EntryGateReason } from './trade';
import { seriesOf } from './trdFormation';
import type { FormationBar, Side, TradeBlock } from './types';

/** Formationen mit zweitem Einstieg (1214-A2.3.1): die mit festen Zielen und einer Einstiegskerze; die Harmoniken steigen an der Struktur ein, T618, ENC und KEI haben keinen Stand */
export const SECOND_ENTRY_FORMS: readonly string[] = ['OBO', 'TDF', 'CDT', 'LIB', '2618'];

/** Direkter Einstieg einer Formation: Kerze, Art (Berührung in der Kerze oder Schluss), Preise */
export interface DirectEntry {
  idx: number;
  by: 'touch' | 'close';
  entry: number;
  stop: number;
  /** Ziel, an dem das Verhältnis gemessen wird (TP1, AB=CD: TP1 am Einstieg); null ohne Ziel */
  tp1: number | null;
  /** false: kein zweiter Einstieg (Harmoniken, CDT mit Bestätigungskerze: der Einstieg ist schon eine Umkehrkerze) */
  second: boolean;
  /** Regel, die den direkten Einstieg an der Berührung sperrt, obwohl die Pflichten halten (1216-A14.1.2, z. B. 2618-10): die Formation wartet auf die Umkehrkerze (zweiter Einstieg) */
  veto?: string;
}

export type Opened =
  | {
      open: true;
      entry: number;
      stop: number;
      /** Einstiegskerze (Formations-Zeiteinheit) */
      idx: number;
      by: 'touch' | 'close';
      /** zweiter Einstieg: die Umkehrkerze der tieferen Zeiteinheit */
      reversal?: { tf: CandleTimeframe; time: number };
    }
  | { open: false; block: TradeBlock };

/** Ergebnis der Suche nach der Umkehrkerze */
export type SecondEntry =
  | { kind: 'entered'; entry: number; stop: number; idx: number; tf: CandleTimeframe; time: number }
  | { kind: 'closed'; idx: number; by: 'target' | 'stop' | EntryGateReason }
  | { kind: 'waiting' };

/** Zähler für Tests: geprüfte Kerzen der tieferen Zeiteinheit */
export const secondEntryWork = { lower: 0 };

/**
 * Stand einer Suche: nächste Kerze der tieferen und der Formations-Zeiteinheit; bis `freeUntil` (Zeit) gab es kein Ereignis; das Ergebnis, sobald eines feststeht.
 * Eine kürzere Ansicht (früherer Schluss, Regel B) bis `freeUntil` wartet ohne neue Suche; eine längere setzt am Stand fort.
 */
interface Cursor {
  lowerFull: TimeframeView | undefined;
  lower: number;
  bar: number;
  freeUntil: number;
  /** Berührung in der Einstiegskerze: die tieferen Kerzen haben den Einstieg schon erreicht */
  touched: boolean;
  final?: Exclude<SecondEntry, { kind: 'waiting' }>;
}
const cursors = new WeakMap<TimeframeView, Map<string, Cursor>>();

const touchesZone = (b: FormationBar, top: number, bottom: number): boolean => b.high >= bottom && b.low <= top;

/**
 * Sucht die Umkehrkerze nach einem direkten Einstieg mit CRV unter 1 (siehe Kopf). `d.tp1` liegt auf der Gewinnseite des Einstiegs.
 */
export function secondEntryOf(env: Env, tf: ContextTimeframe, side: Side, d: DirectEntry & { tp1: number }): SecondEntry {
  const view = env.views.get(tf);
  if (!view || d.idx >= view.bars.length) return { kind: 'waiting' };
  const { bars } = view;
  const last = bars.length - 1;
  const sec = TIMEFRAME_SEC[tf];
  const lowerTf = lowerTfOf(env, tf);
  const lowerView = lowerTf ? env.views.get(lowerTf) : undefined;
  const lowerBars = lowerView?.bars ?? [];
  const buy = side === 'buy';
  const top = Math.max(d.entry, d.stop);
  const bottom = Math.min(d.entry, d.stop);
  const from = bars[d.idx].time + (d.by === 'close' ? sec : 0);
  const end = bars[last].time + sec;
  // Gemerkter Stand derselben Reihe: das Ergebnis und der Fortschritt hängen nur an Kerzen bis zu ihnen (dieselben Reihen, kürzere Ansichten sind vordere Teile)
  const full = seriesOf(view);
  const lowerFull = lowerView ? seriesOf(lowerView) : undefined;
  const key = `${side}|${d.idx}|${d.by}|${d.entry}|${d.stop}|${d.tp1}|${lowerTf ?? ''}`;
  let byKey = full ? cursors.get(full) : undefined;
  if (full && !byKey) cursors.set(full, (byKey = new Map()));
  let cur = byKey?.get(key);
  if (cur && cur.lowerFull !== lowerFull) cur = undefined;
  if (cur?.final) return cur.final.idx <= last ? cur.final : { kind: 'waiting' };
  // bis `freeUntil` ohne Ereignis: eine Ansicht, die dort endet, wartet
  if (cur && end <= cur.freeUntil) return { kind: 'waiting' };
  // ohne gemerkten Stand von vorn (gemerkt, wenn es eine Reihe gibt); ein Stand jenseits dieser Ansicht bleibt, die Suche hier rechnet mit einem eigenen
  let state: Cursor;
  if (cur && cur.bar <= last + 1 && cur.lower <= lowerBars.length) state = cur;
  else {
    let lo = 0;
    let hi = lowerBars.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lowerBars[mid].time < from) lo = mid + 1;
      else hi = mid;
    }
    state = { lowerFull, lower: lo, bar: d.idx + 1, freeUntil: from, touched: d.by === 'close' };
    if (byKey && !cur) byKey.set(key, state);
  }
  const memoized = byKey !== undefined && byKey.get(key) === state;
  const finish = (r: Exclude<SecondEntry, { kind: 'waiting' }>): SecondEntry => {
    if (memoized) state.final = r;
    return r;
  };
  const waiting = (): SecondEntry => {
    state.freeUntil = Math.max(state.freeUntil, end);
    return { kind: 'waiting' };
  };
  const beyondStop = (close: number) => (buy ? close < d.stop : close > d.stop);
  // Not-SL wie beim direkten Handel (HDL-41): Stop ± ATR, die beim direkten Einstieg bekannt war; ein Docht dort schließt das Fenster wie der Stand des Handels
  const emergency = emergencyStopOf(d.stop, side, view.atr[d.idx - (d.by === 'close' ? 0 : 1)] ?? null);
  const fillAgainst = (b: FormationBar) => (buy ? (b.bidLow ?? b.low) : (b.askHigh ?? b.bidHigh ?? b.high));
  const hitsEmergency = (b: FormationBar) => emergency !== null && (buy ? fillAgainst(b) <= emergency : fillAgainst(b) >= emergency);
  const reachesTarget = (b: FormationBar) => (buy ? (b.bidHigh ?? b.high) >= d.tp1 : (b.askLow ?? b.bidLow ?? b.low) <= d.tp1);
  // Der Einstieg ist erreicht wie bei der Berührung der Formation (`measureTouch`): Docht der sauberen Kerze und Füllpreis (Kauf am Ask, Verkauf am Bid)
  const level = (price: number) => (buy ? price <= d.entry : price >= d.entry);
  const entrySide = buy ? 'support' : 'resistance';
  const reachesEntry = (b: FormationBar) => level(wickEnd(b, entrySide)) && level(fillEnd(b, entrySide));
  const entryEnd = bars[d.idx].time + sec;
  /** Ziel nach der Berührung? In der Einstiegskerze steht das erst mit der tieferen Kerze fest, die den Einstieg erreicht */
  const targetCounts = (b: FormationBar): boolean => {
    if (state.touched || b.time >= entryEnd) return true;
    if (!reachesEntry(b)) return false;
    state.touched = true;
    // Eröffnung und Schluss sind Bid: der Ask (Einstieg Kauf, Ziel Verkauf) liegt um den Spread darüber
    const spread = b.askLow === undefined ? 0 : Math.max(0, b.askLow - (b.bidLow ?? b.low));
    return buy ? b.open + spread <= d.entry || b.close >= d.tp1 : b.open >= d.entry || b.close + spread <= d.tp1;
  };
  // Formationskerzen, die bis `t` geschlossen haben: ein Docht am Ziel oder ein Schluss jenseits des Stops schließt das Fenster. Das Ziel zählt hier auch, wenn der tieferen
  // Zeiteinheit Kerzen fehlen (Datenlücke, keine Reihe); sonst hat schon ein Docht der tieferen Kerzen dieser Formationskerze das Fenster geschlossen
  const closedBefore = (t: number): Exclude<SecondEntry, { kind: 'waiting' | 'entered' }> | null => {
    while (state.bar <= last && bars[state.bar].time + sec <= t) {
      const b = bars[state.bar];
      if (reachesTarget(b)) return { kind: 'closed', idx: state.bar, by: 'target' };
      if (beyondStop(b.close) || hitsEmergency(b)) return { kind: 'closed', idx: state.bar, by: 'stop' };
      state.bar++;
    }
    return null;
  };
  // ohne tiefere Zeiteinheit: nur Ziel und Stop der Formationskerzen, keine Umkehrkerze
  if (!lowerTf || !lowerView) {
    const closed = closedBefore(end);
    return closed ? finish(closed) : waiting();
  }
  const lowerSec = TIMEFRAME_SEC[lowerTf];
  const engulfs = new Map<number, FormationBar[]>();
  if (state.lower < lowerBars.length) for (const e of strongEngulfs(env, lowerTf, side, lowerBars[state.lower].time)) engulfs.set(e.time, e.bars);
  // Formationskerze, in der eine Kerze der tieferen Zeiteinheit liegt (die Reihen sind aufsteigend)
  let j = d.idx;
  if (state.lower < lowerBars.length) {
    // erste Formationskerze der fortgesetzten Suche: die letzte, die vor der nächsten tieferen Kerze öffnet
    const t0 = lowerBars[state.lower].time;
    let hi = last;
    while (j < hi) {
      const mid = (j + hi + 1) >> 1;
      if (bars[mid].time <= t0) j = mid;
      else hi = mid - 1;
    }
  }
  const barOf = (t: number): number => {
    while (j < last && bars[j + 1].time <= t) j++;
    return j;
  };
  for (; state.lower < lowerBars.length; state.lower++) {
    const b = lowerBars[state.lower];
    // nur Kerzen, deren Formationskerze geschlossen ist
    if (b.time + lowerSec > end) break;
    secondEntryWork.lower++;
    const closed = closedBefore(b.time);
    if (closed) return finish(closed);
    const idx = barOf(b.time);
    if (targetCounts(b) && reachesTarget(b)) return finish({ kind: 'closed', idx, by: 'target' });
    if (hitsEmergency(b)) return finish({ kind: 'closed', idx, by: 'stop' });
    const group = engulfs.get(b.time);
    if (!group || !group.some((x) => touchesZone(x, top, bottom))) continue;
    // Engulf-Zone (SIG-27): Eröffnung der umschlossenen Kerze bis zur Spitze der Engulf-Kerzen
    const tip = buy ? Math.min(...group.slice(1).map((x) => x.low)) : Math.max(...group.slice(1).map((x) => x.high));
    const stop = buy ? Math.min(group[0].open, tip) : Math.max(group[0].open, tip);
    const entry = b.close;
    const gate = entryGate({ entry, stop, tp1: d.tp1, spread: b.spread }, side);
    if (gate) return finish({ kind: 'closed', idx, by: gate });
    return finish({ kind: 'entered', entry, stop, idx, tf: lowerTf, time: b.time });
  }
  // Formationskerzen nach der letzten Kerze der tieferen Zeiteinheit (Datenlücke): Ziel und Stop zählen trotzdem
  const closed = closedBefore(end);
  return closed ? finish(closed) : waiting();
}

/**
 * Eröffnet den Handel einer Formation oder sagt, warum nicht (`Trade.blocked`): das Tor mit dem Spread der Einstiegskerze, bei `crv` der zweite Einstieg (`d.second`).
 * `block.endIdx` ist die Kerze, mit der die Basis ohne Handel verbraucht ist (Einstiegskerze; bei `crv` mit zweitem Einstieg die Kerze, die das Fenster schloss).
 */
export function openEntry(env: Env, tf: ContextTimeframe, side: Side, d: DirectEntry): Opened {
  const bars = env.views.get(tf)?.bars;
  const bar = bars?.[d.idx];
  const gate = entryGate({ entry: d.entry, stop: d.stop, tp1: d.tp1, spread: bar?.spread }, side);
  if (!gate && d.veto === undefined) return { open: true, entry: d.entry, stop: d.stop, idx: d.idx, by: d.by };
  const signedReward = d.tp1 === null ? 0 : d.tp1 - d.entry;
  const reward = side === 'buy' ? signedReward : -signedReward;
  const canWait = d.second && d.tp1 !== null && reward > 0;
  // Sperre durch eine Regel (`veto`) oder durch das Tor (CRV, Spread, kein Risiko; 1216-A14.2 = B): die Formation wartet, der zweite Einstieg sucht die Umkehrkerze und das Tor misst neu
  const waits = canWait && (d.veto !== undefined || gate !== null);
  const by = d.veto !== undefined ? ('veto' as const) : (gate ?? ('crv' as const));
  const rule = d.veto !== undefined ? { rule: d.veto } : {};
  if (!waits || d.tp1 === null) return { open: false, block: { by: gate ?? by, ...(gate ? {} : rule), endIdx: d.idx, idx: d.idx } };
  const lowerTf = lowerTfOf(env, tf);
  const tfOf = lowerTf ? { tf: lowerTf } : {};
  const s = secondEntryOf(env, tf, side, { ...d, tp1: d.tp1 });
  if (s.kind === 'entered') return { open: true, entry: s.entry, stop: s.stop, idx: s.idx, by: 'touch', reversal: { tf: s.tf, time: s.time } };
  if (s.kind === 'waiting') return { open: false, block: { by, ...rule, wait: true, idx: d.idx, ...tfOf, ...(bars && d.idx === bars.length - 1 ? { now: true as const } : {}) } };
  return { open: false, block: { by: s.by === 'target' || s.by === 'stop' ? by : s.by, ...rule, endIdx: s.idx, idx: d.idx, ...tfOf } };
}

/** Basis ohne Handel, die vor der Kerze `last` verbraucht ist (`TradeBlock.endIdx`): wie ein beendeter Handel kein Kandidat mehr (1214-A2.2) */
export const usedUpBefore = (c: { trade?: { blocked?: TradeBlock; status?: unknown } }, last: number): boolean => {
  const b = c.trade?.blocked;
  return b !== undefined && b.by !== 'invalid' && c.trade!.status === undefined && b.endIdx !== undefined && b.endIdx < last;
};
