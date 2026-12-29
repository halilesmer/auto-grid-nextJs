/**
 * "İşleme girdim" (1216-A9, FRM-77): reine Funktionen für die Kennzeichen eines Handels, den der Nutzer selbst eingegangen ist.
 * Kein React, kein Netzwerk; die Kennzeichen liegen beim Worker (`worker_python/src/api/entered_trades.py`), pro Nutzer.
 *
 * - Emir-Kennzeichen (`order`): Schlüssel `form|tf|symbol|side|<Punkte>` (vor dem Einstieg gibt es keinen Handelsschlüssel).
 * - Handels-Kennzeichen (`trade`): Schlüssel wie der Handel der Aufzeichnung (`form|tf|symbol|side|Einstiegszeit|Einstieg`, `toRecord`).
 * - Füllung: zeigt die Suche den eingegangenen Handel eines Emirs (gleiche Punkte, Einstieg = Emir-Preis), wandert das Kennzeichen auf den Handelsschlüssel.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { endedLabelOf, resultKindOf, type ResultKind } from './historyView';
import { barsBeforeGap, baseRecordOf, recheckLive, type HistoryForm, type HistoryRecord } from './history';
import { FINAL_POINT, type ScanHit } from './scan';
import { enteredTrade } from './shownTrade';
import { pipSizeOf } from './trade';
import type { TradeStatus } from './tradeStatus';
import type { Candidate, FormationBar, Side } from './types';

export type EnteredKind = 'order' | 'trade';
export type EnteredState = 'entered' | 'declined';
/** `mt5`: işaret MT5'teki bir pozisyondan ya da emirden kendiliğinden doğdu (FRM-79) */
export type EnteredSource = 'card' | 'chart' | 'mt5';

/** Kennzeichen, wie der Worker es liefert */
export interface EnteredMark {
  key: string;
  kind: EnteredKind;
  state: EnteredState;
  source: EnteredSource;
  /** Zeitpunkt des Kennzeichens (Unix-Sekunden) */
  marked_at: number;
  order_key: string | null;
  symbol: string;
  form: HistoryForm;
  tf: HistoryRecord['tf'];
  side: Side;
  order_price: number | null;
  /** „Eski yerde kalsın“: der neue Einstieg, auf den der Nutzer schon geantwortet hat (beim Worker, auf jedem Gerät gleich) */
  kept_price: number | null;
  trade: HistoryRecord | null;
  from_fill: boolean;
  filled_at: number | null;
  exit: { price: number; time: number } | null;
  result_pips: number | null;
  ended: boolean;
  cleared: boolean;
  updated_at: number;
}

const EPS = 1e-9;
const same = (a: number, b: number): boolean => Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));

/** Punkte der Identität vor dem Einstieg: alle gesetzten Punkte außer dem letzten (er kann nach dem Einstieg wandern oder fehlen) */
export function markPointsKey(c: Candidate, form: HistoryForm): string {
  const last = FINAL_POINT[form];
  return Object.keys(c.points)
    .filter((k) => k !== last)
    .sort()
    .map((k) => `${k}:${c.points[k].time}@${c.points[k].price}`)
    .join('|');
}

/** Schlüssel eines Emir-Kennzeichens für diesen Treffer */
export const orderKeyOf = (hit: ScanHit, symbol: string): string => `${hit.form}|${hit.tf}|${symbol}|${hit.candidate.side}|${markPointsKey(hit.candidate, hit.form)}`;

/** Der Handel ist eingegangen und der Stand kennt die Einstiegskerze (nur dann gibt es einen Handelsschlüssel) */
export const isEntered = (c: Candidate): boolean => enteredTrade(c) && c.trade?.status?.entryTime !== undefined;

/** Handelsschlüssel wie `toRecord`: `form|tf|symbol|side|Einstiegszeit|Einstieg`; sonst `null` */
export const tradeKeyOf = (hit: ScanHit, symbol: string): string | null => (isEntered(hit.candidate) ? `${hit.form}|${hit.tf}|${symbol}|${hit.candidate.side}|${hit.candidate.trade!.status!.entryTime}|${hit.candidate.trade!.entry}` : null);

/** Kann der Nutzer diesen Treffer kennzeichnen? Gültig, nicht beendet, mit Einstiegspreis und ohne Sperre */
export function markable(hit: ScanHit): boolean {
  const c = hit.candidate;
  if (c.verdict !== 'valid' || !c.trade || c.trade.entry == null || c.trade.blocked) return false;
  return endedLabelOf(c) === null;
}

/** Die Eingaben des Stands fehlen (alter Treffer ohne `run`): ein Handels-Kennzeichen lässt sich nicht schreiben */
export const hasRun = (hit: ScanHit): boolean => hit.candidate.trade?.status?.run !== undefined;

const rateOf = (status: TradeStatus, bigRun: boolean): Pick<HistoryRecord, 'status' | 'big_open' | 'end_time' | 'stop_by'> => ({
  status: status.kind,
  big_open: status.kind === 'tp12' && bigRun && status.endIdx === undefined,
  end_time: status.endTime ?? null,
  stop_by: status.stopBy ?? null,
});

/** Kerzen einer Zeiteinheit mit den Bereichen, in denen welche fehlen */
export interface Candles {
  bars: readonly FormationBar[];
  missing: readonly { from: number; to: number }[];
}

/**
 * Kopie des Handels für das Kennzeichen (Felder wie `HistoryTradeModel`). Mit `candles` (Kerzen der Zeiteinheit) rechnet `recheckLive` den Stand nach (auch das Wiedereinstiegs-Fenster);
 * ohne Kerzen kommt der Stand aus dem Treffer. Nennt die Suche fehlende Kerzen nach dem Einstieg (`gapAfterEntry`), beginnt die Kopie offen. `null`, wenn der Treffer keinen eingegangenen Handel mit Eingaben hat.
 */
export function recordOfHit(hit: ScanHit, symbol: string, candles?: Candles): HistoryRecord | null {
  const status = hit.candidate.trade?.status;
  const run = status?.run;
  if (!status || !run || !isEntered(hit.candidate) || status.entryTime === undefined) return null;
  const validAt = status.entryTime + TIMEFRAME_SEC[hit.tf];
  const key = `${hit.candidate.side}|${status.entryTime}|${hit.candidate.trade!.entry}`;
  const base = baseRecordOf({ form: hit.form, tf: hit.tf, key, points: '', verdict: hit.candidate.verdict, candidate: hit.candidate, run, entryTime: status.entryTime, validAt }, symbol);
  // Die Suche kennt fehlende Kerzen nach dem Einstieg: die Kopie beginnt offen, der Abgleich rechnet sie nach. Auch mit Kerzen: die des Charts nennen Bereiche ohne geprüfte
  // Kurse (`clean_missing`) nicht
  if (status.gapAfterEntry) return base;
  // Die letzte Kerze gilt hier als laufend (FRM-86): ein Schluss jenseits des Stops beendet das Kennzeichen nicht vorschnell; der Abgleich (`useEnteredTradesSync`) kennt die Uhr und holt es nach
  // Fehlen Kerzen nach dem Einstieg, zählt nur, was davor liegt (`barsBeforeGap`): der Worker nimmt Stände nur vorwärts an, ein falscher Stand bliebe
  const bars = candles ? barsBeforeGap(candles.bars, candles.missing, status.entryTime) : [];
  // Uhr = letzte Kerze der ganzen Reihe: liegt sie hinter der Lücke, ist die letzte Kerze davor sicher geschlossen
  const rechecked = bars.length > 0 ? recheckLive(base, bars, candles!.bars[candles!.bars.length - 1].time) : null;
  if (rechecked) return rechecked;
  const fromHit = { ...base, ...rateOf(status, run.big !== undefined), checked_to: validAt };
  // Ein Treffer ohne Kerzen kennt das Wiedereinstiegs-Fenster nicht: nach TP2 gilt der Handel dann als noch offen (bleibt vorsichtig, der nächste Abgleich korrigiert)
  return fromHit.status === 'tp12' && hit.form === 'ABCD' ? { ...fromHit, reentry_open: true, end_time: null } : fromHit;
}

/** Marke der Füllung: der Emir-Marke dieses Treffers, wenn der Handel eingegangen ist und der Einstieg dem Emir-Preis gleicht */
export function fillOf(hit: ScanHit, symbol: string, marks: readonly EnteredMark[]): EnteredMark | null {
  if (!isEntered(hit.candidate)) return null;
  const order = marks.find((m) => m.kind === 'order' && m.state === 'entered' && m.key === orderKeyOf(hit, symbol));
  if (!order || order.order_price === null) return null;
  return same(order.order_price, hit.candidate.trade!.entry!) ? order : null;
}

/** Eingang der Fülle: Schluss der Einstiegskerze (Unix-/MT5-Sekunden, wie die übrigen Zeiten des Kennzeichens) */
export const filledAtOf = (hit: ScanHit): number => hit.candidate.trade!.status!.entryTime! + TIMEFRAME_SEC[hit.tf];

/** Verschobener Einstieg: Emir-Kennzeichen mit anderem Einstieg als dem Emir-Preis, vor dem Einstieg. `null`, wenn nichts zu fragen ist */
export function movedOf(hit: ScanHit, mark: EnteredMark | undefined): { from: number; to: number } | null {
  if (!mark || mark.kind !== 'order' || mark.order_price === null || isEntered(hit.candidate)) return null;
  const to = hit.candidate.trade?.entry;
  // Auf diesen neuen Einstieg hat der Nutzer schon geantwortet („Eski yerde kalsın“): bei einer weiteren Verschiebung fragt die Karte wieder
  if (to == null || same(mark.order_price, to) || (mark.kept_price !== null && same(mark.kept_price, to))) return null;
  return { from: mark.order_price, to };
}

/**
 * `out`: der Nutzer ist aus dem Handel heraus (selbst ausgestiegen oder die MT5-Position ist zu, `exit` gesetzt), die Formation läuft noch.
 * `done`: das Nachrechnen fand Stop oder Ziel in der laufenden Kerze (`ended` ohne `exit`), die Suche kennt das Ende erst mit deren Schluss (1224-A17.1).
 */
export type PillState = 'ask' | 'order' | 'in' | 'out' | 'done' | 'moved';

export interface PillInfo {
  state: PillState;
  /** `ask`: vor dem Einstieg „Emir?“, danach „Handel?“ */
  phase: 'before' | 'after';
  mark: EnteredMark | null;
  moved: { from: number; to: number } | null;
}

/**
 * Welcher Zustand und welcher Ballon gilt für diesen Treffer? `null`: kein Kennzeichen und nichts zu fragen (ungültig, im Aufbau, beendet).
 * `marks` enthält auch geleerte Zeilen: „Temizle“ räumt nur die Liste auf, der Handel bleibt gekennzeichnet (1224-A17.1).
 * Ein gekennzeichneter Treffer behält sein Kennzeichen auch, wenn er nicht mehr gültig ist (Warnung in der Karte); beendete Handel zeigen weiter die Beendet-Marke.
 */
export function pillOf(hit: ScanHit, symbol: string, marks: readonly EnteredMark[]): PillInfo | null {
  const c = hit.candidate;
  if (c.trade && endedLabelOf(c) !== null && c.verdict === 'valid') return null;
  const entered = isEntered(c);
  const tk = tradeKeyOf(hit, symbol);
  const tradeMark = tk ? marks.find((m) => m.kind === 'trade' && m.key === tk) : undefined;
  if (tradeMark && tradeMark.state === 'entered') {
    const running = tradeMark.ended ? 'done' : 'in';
    return { state: tradeMark.exit ? 'out' : running, phase: 'after', mark: tradeMark, moved: null };
  }
  const order = marks.find((m) => m.kind === 'order' && m.state === 'entered' && m.key === orderKeyOf(hit, symbol));
  if (order) {
    // Der Emir ist gefüllt, sobald die Füllung geschrieben ist; bis dahin zeigt die Karte schon „işlemdesiniz“
    if (entered && order.order_price !== null && same(order.order_price, c.trade!.entry!)) return { state: 'in', phase: 'after', mark: order, moved: null };
    const moved = movedOf(hit, order);
    return { state: moved ? 'moved' : 'order', phase: 'before', mark: order, moved };
  }
  if (!markable(hit)) return null;
  return { state: 'ask', phase: entered ? 'after' : 'before', mark: tradeMark ?? null, moved: null };
}


/** Abstand von `from` nach `to` in Richtung des Handels (Gewinn positiv) in Pip; `null` ohne Pip-Größe (nicht 3 oder 5 Nachkommastellen, wie im Handelsblock): dann zeigt die Anzeige den Preisabstand */
export function pipsBetween(from: number, to: number, side: Side, digits: number | null): number | null {
  const unit = pipSizeOf(digits);
  if (unit === null) return null;
  const delta = side === 'buy' ? to - from : from - to;
  return Math.round((delta / unit) * 10) / 10;
}

/**
 * Zeile der Liste „Girdiklerim“ (B1): Abstand des Preises zum nächsten Niveau. Emir: Einstieg. Offener Handel: nächster von Stop und TP1. Nach TP1 steht der Stop auf dem Einstieg
 * (`breakeven`): nächster von Einstieg (als Stop) und TP2. Nach TP2 gibt es kein Niveau. Pip bei 3 oder 5 Nachkommastellen, sonst Preisabstand; ohne Preis `null`.
 */
export interface RowDistance { target: 'stop' | 'tp1' | 'tp2' | 'entry'; unit: 'pips' | 'price'; value: number }
export function rowDistanceOf(m: EnteredMark, price: number | null, digits: number | null): RowDistance | null {
  if (price === null || m.ended) return null;
  const levels: { target: RowDistance['target']; level: number }[] = [];
  const rec = m.trade;
  if (m.kind === 'order') {
    if (m.order_price !== null) levels.push({ target: 'entry', level: m.order_price });
  } else if (rec) {
    if (rec.status === 'tp1') {
      levels.push({ target: 'stop', level: rec.entry });
      if (rec.tp2 !== null) levels.push({ target: 'tp2', level: rec.tp2 });
    } else if (rec.status === 'open') {
      levels.push({ target: 'stop', level: rec.stop });
      if (rec.tp1 !== null) levels.push({ target: 'tp1', level: rec.tp1 });
    }
  }
  if (levels.length === 0) return null;
  const best = levels.reduce((a, b) => (Math.abs(b.level - price) < Math.abs(a.level - price) ? b : a));
  const pips = pipsBetween(price, best.level, 'buy', digits);
  if (pips !== null) return { target: best.target, unit: 'pips', value: Math.abs(pips) };
  return { target: best.target, unit: 'price', value: Math.abs(best.level - price) };
}

/** Ergebnis eines beendeten Handels in Pip: aus R und Risiko (Stop −1, Ziele wie `resultR`); `null` ohne R oder ohne Pip-Größe */
export function resultPipsOf(rec: Pick<HistoryRecord, 'entry' | 'stop' | 'result_r'>, digits: number | null): number | null {
  const unit = pipSizeOf(digits);
  if (unit === null || rec.result_r === null) return null;
  return Math.round(((rec.result_r * Math.abs(rec.entry - rec.stop)) / unit) * 10) / 10;
}

/**
 * Ergebnis eines beendeten Kennzeichens für die Anzeige: Pip (Symbol mit 3 oder 5 Nachkommastellen, beim Schreiben gespeichert) oder Preisabstand
 * (alle anderen Symbole, wie `formation.trade.away.price` im Handelsblock; gerechnet aus Einstieg, Stop und R bzw. dem Ausstiegspreis, ohne Nachkommastellen). `null` ohne Wert.
 */
export function resultShownOf(m: EnteredMark): { unit: 'pips' | 'price'; value: number } | null {
  if (m.result_pips !== null) return { unit: 'pips', value: m.result_pips };
  const rec = m.trade;
  if (!rec) return null;
  if (m.exit) return { unit: 'price', value: m.side === 'buy' ? m.exit.price - rec.entry : rec.entry - m.exit.price };
  return rec.result_r === null ? null : { unit: 'price', value: rec.result_r * Math.abs(rec.entry - rec.stop) };
}

/** Ergebnisart eines beendeten Kennzeichens (Liste „Biten“) */
export type EnteredResult = ResultKind | 'exit';

export const resultKindOfMark = (m: EnteredMark): EnteredResult => (m.exit ? 'exit' : resultKindOf(m.trade?.status ?? 'open'));

export interface EnteredSections {
  /** Emir-Kennzeichen (Bekleyen emirler) */
  orders: EnteredMark[];
  /** Offene Handel */
  open: EnteredMark[];
  /** Beendete, nicht geleerte Handel (Biten) */
  ended: EnteredMark[];
}

/** Abschnitte der Liste „Girdiklerim“ (1216-A9.6, A9.3 = C); „Hayır“-Antworten stehen nicht in der Liste, neueste zuerst */
export function sectionsOf(marks: readonly EnteredMark[]): EnteredSections {
  const live = marks.filter((m) => m.state === 'entered' && !m.cleared);
  const byNewest = (a: EnteredMark, b: EnteredMark) => b.marked_at - a.marked_at || a.key.localeCompare(b.key);
  const byEnd = (a: EnteredMark, b: EnteredMark) => (b.trade?.end_time ?? b.marked_at) - (a.trade?.end_time ?? a.marked_at) || a.key.localeCompare(b.key);
  return {
    orders: live.filter((m) => m.kind === 'order').sort(byNewest),
    open: live.filter((m) => m.kind === 'trade' && !m.ended).sort(byNewest),
    ended: live.filter((m) => m.kind === 'trade' && m.ended).sort(byEnd),
  };
}

/** Zähler in der Kopfzeile der Liste und am Reiter: der Reiter zählt die offenen Handel (1216-A9.6) */
export const countersOf = (marks: readonly EnteredMark[]): { orders: number; open: number; ended: number } => {
  const s = sectionsOf(marks);
  return { orders: s.orders.length, open: s.open.length, ended: s.ended.length };
};

/** Offene Handel, deren Stand der Browser nachrechnen muss (Handels-Kennzeichen, bejaht, nicht beendet, nicht ausgestiegen) */
export const openTradeMarks = (marks: readonly EnteredMark[]): EnteredMark[] => marks.filter((m) => m.kind === 'trade' && m.state === 'entered' && !m.ended && m.trade !== null);

/** Zeile der Geçmiş-Tabelle für ein beendetes Kennzeichen (Filter „Girdiklerim“, `scope=all`) */
export interface EnteredRow {
  mark: EnteredMark;
  /** `exit`: der Nutzer stieg selbst aus */
  exit: boolean;
}

export function enteredHistoryRows(marks: readonly EnteredMark[]): EnteredRow[] {
  return marks
    .filter((m) => m.kind === 'trade' && m.state === 'entered' && m.ended && m.trade !== null)
    .sort((a, b) => (b.trade?.end_time ?? 0) - (a.trade?.end_time ?? 0) || a.key.localeCompare(b.key))
    .map((mark) => ({ mark, exit: mark.exit !== null }));
}

/**
 * Stand-Schreiben (Rückgabe des Nachrechnens): nur eine Änderung geht an den Worker. Der Worker nimmt Stände nur vorwärts an;
 * hier wird nur gespart, was sich nicht änderte.
 */
export function statusUpdateOf(mark: EnteredMark, next: HistoryRecord, digits: number | null): {
  key: string; status: HistoryRecord['status']; big_open: boolean; reentry_open: boolean; end_time: number | null; stop_by: 'close' | 'wick' | null;
  result_r: number | null; result_pips: number | null; checked_to: number;
} | null {
  const cur = mark.trade;
  if (!cur) return null;
  const unchanged = cur.status === next.status && cur.big_open === next.big_open && cur.reentry_open === next.reentry_open && cur.end_time === next.end_time && cur.checked_to >= next.checked_to;
  if (unchanged) return null;
  return {
    key: mark.key, status: next.status, big_open: next.big_open, reentry_open: next.reentry_open, end_time: next.end_time,
    stop_by: next.stop_by, result_r: next.result_r, result_pips: next.result_r === null ? null : resultPipsOf(next, digits), checked_to: next.checked_to,
  };
}
