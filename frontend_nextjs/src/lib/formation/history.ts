/**
 * Formationsverlauf (1202-A3, PR 3): eingegangene Handel, die zum Schluss ihrer Einstiegskerze gezeigt waren, aus der Suche gelesen. Reine Funktionen
 * (kein React, kein Netzwerk); die Aufzeichnung beim Worker (FRM-54) schreibt der Aufrufer.
 *
 * - Ein Handel zählt, wenn die Suche ihn zum Schluss seiner Einstiegskerze zeigte (`Shown` mit gleichem Handels-Schlüssel und gleichen Punkten) und das Urteil
 *   dort `valid` war (1202-A3.17: das Urteil, das der Nutzer in jenem Moment sah). Nur eingegangene Handel (1202-A3.18).
 * - Die Suche wird nicht je Schluss gerechnet: je `HISTORY_DAYS` der kürzesten Zeiteinheit ein Lauf von `scanFormations`. Der Lauf notiert jeden gemessenen
 *   eingegangenen Handel im Handelsbuch (`tradeLedgerOf`); daraus kommen die Einstiegsschlüsse, deren gezeigten Handel `tradeAt` nachrechnet.
 * - Erste Ausgabe: nur AB=CD und die fünf Harmoniken (1202-A3.16); die übrigen Formationen haben keinen Stand nach dem Einstieg.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { DAY_SEC } from '@/lib/serverTime';
import { abcdFullAt } from './abcdChecks';
import type { FormationContext } from './context';
import { wideRange } from './indicators';
import { HISTORY_DAYS, type ContextTimeframe } from './params';
import { reentryWindowOpen } from './reentry';
import { RULE_VERSION } from './ruleVersion';
import { scanFormations, type ScanFormation } from './scan';
import { isolateShown, tradeLedgerOf, type LedgerTrade } from './shownTrade';
import { engulfZones } from './sig';
import { realizedOutcomesOf, singleOutcomesOf } from './trade';
import { isSingleTarget, rerun, runOf, type TradeRun, type TradeStatus, type TradeStatusKind } from './tradeStatus';
import type { Anchor, Candidate, FormationBar, Side, Verdict } from './types';

/**
 * Formationen der Aufzeichnung (1202-A3.16): nur sie rechnen einen Stand nach dem Einstieg (`run`). OBO, LIB, CDT, 2618 und TDF sind dabei (1203-P1 Schritt 3 bis 7): ihre Suche nutzt
 * die gemeinsame Auswahl (`tradeSearchOf`, tradeSelect.ts) mit festen Zielen, ein oder zwei (TDF-Flagge).
 */
export const HISTORY_FORMS = ['ABCD', 'GAR', 'BAT', 'BUT', 'CRB', 'CYP', 'OBO', 'LIB', 'CDT', '2618', 'TDF'] as const satisfies readonly ScanFormation[];
export type HistoryForm = (typeof HISTORY_FORMS)[number];

/** Zum Schluss seiner Einstiegskerze gezeigter Handel */
export interface ShownTrade {
  form: HistoryForm;
  tf: ContextTimeframe;
  /** `tradeKey`: Seite, Einstiegskerze, Einstieg */
  key: string;
  /** `pointsKey` der beim Einstieg gezeigten Punkte */
  points: string;
  /** Urteil zum Schluss der Einstiegskerze */
  verdict: Verdict;
  /** Kandidat mit Handelsblock (Einstieg, Stop, Ziele); sein Stand ist nicht der zu `to`, den rechnet `recheck` */
  candidate: Candidate;
  /** Eingaben des Stands (`tradeStatusOf`) */
  run: TradeRun;
  /** Öffnungszeit der Einstiegskerze (MT5-Sekunden) */
  entryTime: number;
  /** Schluss der Einstiegskerze: der Moment „gültig“ (`valid_at`) */
  validAt: number;
}

/** Zeitpunkte der Suchläufe für (from, to]: `from`, dann je `HISTORY_DAYS` der kürzesten geladenen Zeiteinheit, zuletzt `to` */
export function sliceEnds(ctx: FormationContext, from: number, to: number): number[] {
  const tfs = ctx.timeframes();
  if (tfs.length === 0 || to <= from) return [];
  const step = Math.min(...tfs.map((tf) => HISTORY_DAYS[tf])) * DAY_SEC;
  const ends: number[] = [];
  for (let t = from; t < to; t += step) ends.push(t);
  ends.push(to);
  return ends;
}

/** Ein Handel aus dem Handelsbuch, wie die Suche ihn zum Schluss seiner Einstiegskerze zeigte; sonst `null` */
function shownAtEntry(ctx: FormationContext, form: HistoryForm, trade: LedgerTrade, tradeAt: NonNullable<ReturnType<typeof tradeLedgerOf>['tradeAt']>): ShownTrade | null {
  const validAt = trade.entryTime + TIMEFRAME_SEC[trade.tf];
  const shown = tradeAt(trade.tf, validAt);
  if (shown.key !== trade.key || shown.points !== trade.points) return null;
  // AB=CD rechnet zu einem früheren Schluss nur den Handel; Urteil und Handelsblock kommen aus der vollen Messung zu diesem Schluss (mit Zonen, wie die Suche)
  const candidate = form === 'ABCD' ? abcdFullAt(ctx, trade, validAt) : trade.candidate;
  const verdict = form === 'ABCD' ? (candidate?.verdict ?? null) : shown.verdict;
  const status = candidate?.trade?.status;
  const run = status ? runOf(status) : undefined;
  if (!candidate || !verdict || !run) return null;
  return { form, tf: trade.tf, key: trade.key, points: trade.points, verdict, candidate, run, entryTime: trade.entryTime, validAt };
}

/**
 * Alle Handel, deren Einstiegskerze in (from, to] schloss und die die Suche zu diesem Schluss zeigte, mit dem Urteil von dort. Vorher sucht je Abschnitt
 * ein Lauf von `scanFormations` (er füllt den Handelsbuch). Ein Kontext darf vorher und nachher für andere Zeiten suchen: der Handelsbuch merkt sich die jüngste
 * Messung, `tradeAt` rechnet nur mit Kerzen bis zum Schluss.
 */
export function shownTrades(ctx: FormationContext, from: number, to: number): ShownTrade[] {
  return collectShown(ctx, from, to, from);
}

/** Wie `shownTrades`, aber mit Einstiegsschluss ab `validFrom` (ausschließlich): der Lauf von `from` her misst auch früher eingegangene Handel */
function collectShown(ctx: FormationContext, from: number, to: number, validFrom: number, forms: readonly HistoryForm[] = HISTORY_FORMS): ShownTrade[] {
  // das Handelsbuch braucht die Messungen aller früheren Schlüsse: keine aus dem Merkzettel einer anderen Suche übernommen (1204-A3.2)
  isolateShown(ctx);
  for (const t of sliceEnds(ctx, from, to)) scanFormations(ctx, t, forms);
  const out: ShownTrade[] = [];
  for (const form of forms) {
    const ledger = tradeLedgerOf(ctx, form);
    if (!ledger.tradeAt) continue;
    for (const trade of ledger.trades.values()) {
      const validAt = trade.entryTime + TIMEFRAME_SEC[trade.tf];
      if (validAt <= validFrom || validAt > to) continue;
      const shown = shownAtEntry(ctx, form, trade, ledger.tradeAt);
      if (shown) out.push(shown);
    }
  }
  return out.sort((a, b) => a.validAt - b.validAt || a.form.localeCompare(b.form) || a.tf.localeCompare(b.tf) || a.key.localeCompare(b.key));
}

/** Aufgezeichneter Handel, Felder wie `HistoryTradeModel` des Workers (`worker_python/src/api/models.py`, FRM-54) */
export interface HistoryRecord {
  /** `form|tf|symbol|side|Einstiegszeit|Einstieg` */
  key: string;
  symbol: string;
  form: HistoryForm;
  tf: ContextTimeframe;
  side: Side;
  rule_version: number;
  points: Record<string, Anchor>;
  entry: number;
  stop: number;
  tp1: number | null;
  tp2: number | null;
  tp_big: number | null;
  /** Eingaben für `recheck` */
  run: TradeRun;
  entry_time: number;
  valid_at: number;
  status: TradeStatusKind;
  big_open: boolean;
  reentry_open: boolean;
  end_time: number | null;
  stop_by: 'close' | 'wick' | null;
  result_r: number | null;
  partial: boolean;
  checked_to: number;
}

/**
 * Beendet (1202-A3.1, dieselbe Tafel wie der Worker): Stop, Rest am Einstieg, alle drei Ziele und das eine Ziel (`target`, 1203-P1.1) enden immer; TP2 endet nur
 * ohne offenes großes Ziel und ohne offenes Fenster des Wiedereinstiegs (1114-A4.4). Offen und TP1 sind nie beendet.
 */
export const isEnded = (status: TradeStatusKind, bigOpen: boolean, reentryOpen: boolean): boolean =>
  status === 'stopped' || status === 'tp123' || status === 'breakeven' || status === 'target' || (status === 'tp12' && !bigOpen && !reentryOpen);

/**
 * Ergebnis in R eines beendeten Handels (`realizedOutcomesOf`: Zählpreise der Ziele, Stop −1); `null` ohne Zielwerte.
 * Ein Ziel (1203-P1.1, `run` mit festem TP1 ohne TP2): Stop −1, Ziel R = (Ziel − Einstieg) / Risiko.
 */
export function resultR(rec: Pick<HistoryRecord, 'entry' | 'stop' | 'tp1' | 'tp2' | 'tp_big' | 'side'> & { run?: Pick<TradeRun, 'fixed'> }, status: TradeStatus): number | null {
  if (rec.tp1 === null) return null;
  if (rec.run && isSingleTarget(rec.run)) {
    const single = singleOutcomesOf({ entry: rec.entry, stop: rec.stop, tp1: rec.tp1 }, rec.side);
    const r = single ? ({ stopped: single.stop, target: single.target } as Partial<Record<TradeStatusKind, number>>)[status.kind] ?? null : null;
    return r !== null && Number.isFinite(r) ? r : null;
  }
  const outcomes = realizedOutcomesOf(
    { entry: rec.entry, stop: rec.stop, tp1: rec.tp1, tp2: rec.tp2 ?? undefined, tp2AtEntry: rec.tp2 ?? undefined, ...(rec.tp_big === null ? {} : { tpBig: rec.tp_big, tpBigAtEntry: rec.tp_big }) },
    rec.side,
    status,
  );
  if (!outcomes) return null;
  const r = { stopped: outcomes.stop, open: null, tp1: null, breakeven: outcomes.tp1, tp12: outcomes.tp12, tp123: outcomes.tp123 ?? null, target: null }[status.kind];
  return r !== null && Number.isFinite(r) ? r : null;
}

/** Stand, Flaggen, Endzeit, Stop-Art und Ergebnis zu den Kerzen `bars` (1202-A3.6.2: kein Neufinden der Formation, nur `tradeStatusOf` mit den Eingaben des Handels) */
export function recheck(rec: HistoryRecord, bars: readonly FormationBar[]): HistoryRecord | null {
  const { run } = rec;
  // alle Eingaben aus `run` (Fib- oder feste Ziele, großes Ziel, Extrem, Stop-Ausnahme): derselbe Stand wie die volle Analyse
  const status = rerun(run, bars);
  if (!status) return null;
  const bigOpen = status.kind === 'tp12' && run.big !== undefined && status.endIdx === undefined;
  // Wiedereinstieg: nur AB=CD, nur nach TP2 (ohne großes Ziel endet TP2 den Handel), solange eine Engulf-Zone am D nicht verbraucht ist
  const d = rec.points.D;
  const dIdx = d ? bars.findIndex((b) => b.time === d.time) : -1;
  const reentryOpen =
    rec.form === 'ABCD' && status.kind === 'tp12' && status.endIdx !== undefined && dIdx >= 0 && reentryWindowOpen({ bars, side: rec.side, dIdx, status, engulfZones: engulfZones(bars, wideRange(bars)) });
  const ended = isEnded(status.kind, bigOpen, reentryOpen);
  return {
    ...rec,
    status: status.kind,
    big_open: bigOpen,
    reentry_open: reentryOpen,
    end_time: status.endIdx === undefined ? null : bars[status.endIdx].time,
    stop_by: status.stopBy ?? null,
    result_r: ended ? resultR(rec, status) : null,
    checked_to: bars[bars.length - 1].time + TIMEFRAME_SEC[rec.tf],
  };
}

/**
 * Kerzen, mit denen der Stand eines Handels gerechnet werden darf (1227-A3.40): bis zum Beginn des ersten fehlenden Bereichs nach dem Einstieg, die Einstiegskerze immer.
 * Jenseits der Lücke ist der Ausgang unbekannt: ein Stop kann in den fehlenden Kerzen liegen, ein Ziel danach wäre dauerhaft falsch. Der Handel bleibt offen (`checked_to` =
 * Beginn der Lücke) und wird neu gerechnet, sobald die Kerzen da sind. Eine Regel für alle Wege: Vorwärtssuche (`runHistoryScan`), Rückwärtssuche (`recheckOpen`),
 * Ergebnisrechnung (`runOutcomeCheck`) und die eigenen Handel (FRM-77, FRM-86: `useEnteredTradesSync`, `recordOfHit`, `checkEntered`).
 */
export function barsBeforeGap(bars: readonly FormationBar[], missing: readonly { from: number; to: number }[], entryTime: number): readonly FormationBar[] {
  const hole = Math.min(...missing.filter((m) => m.to > entryTime).map((m) => m.from));
  return Number.isFinite(hole) ? bars.filter((b) => b.time < hole || b.time <= entryTime) : bars;
}

/** So lange darf eine Antwort des Workers alt sein (`TAIL_CACHE_SEC` in market_sync.py): vorher ist die letzte Kerze nicht sicher fertig */
export const TAIL_SETTLE_SEC = 30;

/**
 * Wie `recheck`, aber mit einer womöglich laufenden letzten Kerze (FRM-86). `now` = Brokerzeit (MT5-Sekunden).
 * Stop und Rest am Einstieg gelten erst mit dem Schluss: die laufende Kerze kann zurückkommen, ein beendeter Handel nicht. Ziele und der Not-SL
 * lösen mit dem Docht aus, die laufende Kerze zählt dafür schon. `null`, wenn die Einstiegskerze fehlt oder noch läuft.
 */
export function recheckLive(rec: HistoryRecord, bars: readonly FormationBar[], now: number): HistoryRecord | null {
  const last = bars[bars.length - 1];
  if (!last || last.time + TIMEFRAME_SEC[rec.tf] + TAIL_SETTLE_SEC <= now) return recheck(rec, bars);
  const closed = recheck(rec, bars.slice(0, -1));
  if (!closed || isEnded(closed.status, closed.big_open, closed.reentry_open)) return closed;
  // Schluss auf dem Einstieg: weder Schluss-Stop noch Rest am Einstieg noch Aktivierung des großen Ziels
  const next = recheck(rec, [...bars.slice(0, -1), { ...last, close: rec.entry }]);
  if (!next || next.status === closed.status || next.status === 'breakeven' || next.stop_by === 'close') return closed;
  // TP2 in der laufenden Kerze: ob der Wiedereinstieg (nur AB=CD) offen bleibt, sagt erst ihr Schluss
  if (next.status === 'tp12' && rec.form === 'ABCD' && !next.big_open) return { ...next, reentry_open: true, end_time: null, result_r: null };
  return next;
}

/** Datensatz eines gezeigten Handels zum Stand beim Einstieg (noch nicht nachgerechnet; `toRecord` rechnet ihn auf Kerzen nach) */
export function baseRecordOf(shown: ShownTrade, symbol: string, partial = false): HistoryRecord {
  const trade = shown.candidate.trade!;
  const { run } = shown;
  const base: HistoryRecord = {
    key: `${shown.form}|${shown.tf}|${symbol}|${shown.key}`,
    symbol,
    form: shown.form,
    tf: shown.tf,
    side: shown.candidate.side,
    rule_version: RULE_VERSION[shown.form],
    points: shown.candidate.points,
    entry: run.entry,
    stop: run.stop,
    // feste Ziele (1203-P1.2): die Preise aus `run`; ein Ziel: kein TP2
    tp1: run.fixed ? run.fixed.tp1 : (trade.tp1AtEntry ?? trade.tp1 ?? null),
    tp2: run.fixed ? (run.fixed.tp2 ?? null) : (trade.tp2AtEntry ?? trade.tp2 ?? null),
    tp_big: trade.tpBigAtEntry ?? null,
    run,
    entry_time: shown.entryTime,
    valid_at: shown.validAt,
    status: 'open',
    big_open: false,
    reentry_open: false,
    end_time: null,
    stop_by: null,
    result_r: null,
    partial,
    checked_to: shown.validAt,
  };
  return base;
}

/** Datensatz eines gezeigten Handels zum Stand der Kerzen `bars` (Kerzen der Zeiteinheit bis zum Prüfzeitpunkt); `null`, wenn die Einstiegskerze fehlt */
export function toRecord(shown: ShownTrade, symbol: string, bars: readonly FormationBar[], partial = false): HistoryRecord | null {
  return recheck(baseRecordOf(shown, symbol, partial), bars);
}

/**
 * Aufzeichnung für (from, to] eines Produkts: gültig gezeigte Handel (Urteil `valid` zum Schluss der Einstiegskerze, 1202-A3.17) mit Einstiegsschluss im
 * Fenster oder mit Ende im Fenster (1202-A3.6.1), im Stand zu `to`. Ein früher eingegangener Handel, der im Fenster endete, gehört dazu; einer, der
 * vor `from` endete oder bei `to` noch vor dem Fenster eingegangen und offen ist, nicht (ihn führt die frühere Aufzeichnung per `recheck` weiter).
 * `forms`: nur diese Formationen (1206-A2.1); dasselbe Ergebnis wie die volle Suche, auf sie gefiltert.
 */
export function historyTrades(ctx: FormationContext, from: number, to: number, forms: readonly HistoryForm[] = HISTORY_FORMS): HistoryRecord[] {
  const out: HistoryRecord[] = [];
  for (const shown of collectShown(ctx, from, to, -Infinity, forms)) {
    if (shown.verdict !== 'valid') continue;
    const view = ctx.view(shown.tf, to);
    const rec = view ? toRecord(shown, ctx.symbol, barsBeforeGap(view.bars, view.missing, shown.entryTime)) : null;
    if (!rec) continue;
    const endedIn = isEnded(rec.status, rec.big_open, rec.reentry_open) && rec.end_time !== null && rec.end_time > from;
    if (shown.validAt > from || endedIn) out.push(rec);
  }
  return out;
}
