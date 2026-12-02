/**
 * Formationsverlauf (1202-A3, PR 3): eingegangene Handel, die zum Schluss ihrer Einstiegskerze gezeigt waren, aus der Suche gelesen. Reine Funktionen
 * (kein React, kein Netzwerk); die Aufzeichnung beim Worker (FRM-54) schreibt der Aufrufer.
 *
 * - Ein Handel zählt, wenn die Suche ihn zum Schluss seiner Einstiegskerze zeigte (`Shown` mit gleichem Handels-Schlüssel und gleichen Punkten) und das Urteil
 *   dort `valid` war (1202-A3.17: das Urteil, das der Nutzer in jenem Moment sah). Nur eingegangene Handel (1202-A3.18).
 * - Die Suche wird nicht je Schluss gerechnet: je `HISTORY_DAYS` der kürzesten Zeiteinheit ein Lauf von `scanFormations`. Der Lauf notiert jeden gemessenen
 *   eingegangenen Handel im Defter (`tradeLedgerOf`); daraus kommen die Einstiegsschlüsse, deren gezeigten Handel `tradeAt` nachrechnet.
 * - Erste Ausgabe: nur AB=CD und die fünf Harmoniken (1202-A3.16); die übrigen Formationen haben keinen Stand nach dem Einstieg.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { DAY_SEC } from '@/lib/serverTime';
import { abcdFullAt } from './abcdChecks';
import type { FormationContext } from './context';
import { HISTORY_DAYS, type ContextTimeframe } from './params';
import { scanFormations, type ScanFormation } from './scan';
import { tradeLedgerOf, type LedgerTrade } from './shownTrade';
import { runOf, type TradeRun } from './tradeStatus';
import type { Candidate, Verdict } from './types';

/** Formationen der Aufzeichnung (1202-A3.16): nur sie rechnen einen Stand nach dem Einstieg (`run`) */
export const HISTORY_FORMS = ['ABCD', 'GAR', 'BAT', 'BUT', 'CRB', 'CYP'] as const satisfies readonly ScanFormation[];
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

/** Ein Handel aus dem Defter, wie die Suche ihn zum Schluss seiner Einstiegskerze zeigte; sonst `null` */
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
 * ein Lauf von `scanFormations` (er füllt den Defter). Ein Kontext darf vorher und nachher für andere Zeiten suchen: der Defter merkt sich die jüngste
 * Messung, `tradeAt` rechnet nur mit Kerzen bis zum Schluss.
 */
export function shownTrades(ctx: FormationContext, from: number, to: number): ShownTrade[] {
  for (const t of sliceEnds(ctx, from, to)) scanFormations(ctx, t);
  const out: ShownTrade[] = [];
  for (const form of HISTORY_FORMS) {
    const ledger = tradeLedgerOf(ctx, form);
    if (!ledger.tradeAt) continue;
    for (const trade of ledger.trades.values()) {
      const validAt = trade.entryTime + TIMEFRAME_SEC[trade.tf];
      if (validAt <= from || validAt > to) continue;
      const shown = shownAtEntry(ctx, form, trade, ledger.tradeAt);
      if (shown) out.push(shown);
    }
  }
  return out.sort((a, b) => a.validAt - b.validAt || a.form.localeCompare(b.form) || a.tf.localeCompare(b.tf) || a.key.localeCompare(b.key));
}
