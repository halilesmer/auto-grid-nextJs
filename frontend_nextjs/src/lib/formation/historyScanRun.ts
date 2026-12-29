import { FormationContext, type ContextInput } from './context';
import { barsBeforeGap, historyTrades, recheck, type HistoryForm, type HistoryRecord } from './history';
import type { TrendSettings } from './params';
import type { FormationRules } from './rules';

/** Auftrag des Verlaufs-Scans (1202-A3, PR 4): ein Produkt, Fenster (from, to], offene Aufzeichnungen zum Nachrechnen */
export interface HistoryScanRequest {
  id: number;
  symbol: string;
  input: ContextInput;
  from: number;
  to: number;
  trend: TrendSettings;
  entryRule: boolean;
  /** Einstellbare Formationsregeln (1208-A8); ohne Angabe die des Regelbuchs */
  rules?: FormationRules;
  /** Noch nicht beendete Aufzeichnungen dieses Produkts: `recheck` bis `to` */
  open: HistoryRecord[];
  /** Nur diese Formationen suchen (1206-A2.1, `scanForms`); ohne: alle Formationen des Verlaufs */
  forms?: HistoryForm[];
}

export type HistoryScanResponse = { id: number; ok: true; trades: HistoryRecord[]; ms: number } | { id: number; ok: false; ms: number };

export function runHistoryScan(request: HistoryScanRequest): HistoryScanResponse {
  const started = performance.now();
  try {
    const ctx = new FormationContext(request.symbol, request.input, { trend: request.trend, entryRule: request.entryRule, rules: request.rules });
    const byKey = new Map<string, HistoryRecord>();
    for (const rec of request.open) {
      const view = ctx.view(rec.tf, request.to);
      const next = view ? recheck(rec, barsBeforeGap(view.bars, view.missing, rec.entry_time)) : null;
      if (next) byKey.set(next.key, next);
    }
    // Neu gefundene gelten zu `to` und ersetzen den Nachgerechneten gleichen Schlüssels
    for (const rec of historyTrades(ctx, request.from, request.to, request.forms)) byKey.set(rec.key, rec);
    return { id: request.id, ok: true, trades: [...byKey.values()], ms: Math.round(performance.now() - started) };
  } catch (err) {
    console.error('Formation history scan failed', err);
    return { id: request.id, ok: false, ms: Math.round(performance.now() - started) };
  }
}
