import { FormationContext, type ContextInput } from './context';
import type { ContextTimeframe, TrendSettings } from './params';
import type { FormationRules } from './rules';
import { scanFormations, type ScanHit } from './scan';
import { runOf, stopStepsOf } from './tradeStatus';

/** Auftrag der Suche (1114-A1.5): alles, was `FormationContext` und `scanFormations` brauchen, als reine Daten (Web Worker oder direkt) */
export interface ScanRequest {
  id: number;
  symbol: string;
  input: ContextInput;
  at: number;
  trend: TrendSettings;
  /** Einstiegsregel der AB=CD-Suche; ohne Angabe an */
  entryRule?: boolean;
  /** Einstellbare Formationsregeln (1208-A8); ohne Angabe die des Regelbuchs */
  rules?: FormationRules;
}

/** Letzte ATR (> 0) je Zeiteinheit zum Suchzeitpunkt: die Seite braucht vom Kontext nur sie (Band bei 1,5 ATR) */
export type ScanAtr = Partial<Record<ContextTimeframe, number | null>>;

export type ScanResponse =
  | { id: number; ok: true; hits: ScanHit[]; atr: ScanAtr; ms: number }
  | { id: number; ok: false; ms: number };

export function runScan(request: ScanRequest): ScanResponse {
  const started = performance.now();
  try {
    const context = new FormationContext(request.symbol, request.input, { trend: request.trend, entryRule: request.entryRule, rules: request.rules });
    const hits = scanFormations(context, request.at);
    // FRM-77: die Zuordnung Stand → Eingaben überlebt das Kopieren aus dem Web Worker nicht; sie reist als Feld des Stands mit.
    // 1227-A3.40: ebenso, ob nach dem Einstieg Kerzen fehlen (der Stand rechnet darüber hinweg)
    for (const hit of hits) {
      const status = hit.candidate.trade?.status;
      const run = status && runOf(status);
      if (status && run) status.run = run;
      // 0102-A4: ebenso die Stufen des nachgezogenen Stops für die Zeichnung
      const stopSteps = status && stopStepsOf(status);
      if (status && stopSteps) status.stopSteps = stopSteps;
      const entry = status?.entryTime;
      if (status && entry !== undefined && context.series(hit.tf)?.missing.some((m) => m.to > entry && m.from < request.at)) status.gapAfterEntry = true;
    }
    const atr: ScanAtr = {};
    for (const tf of context.timeframes()) {
      const view = context.view(tf, request.at);
      atr[tf] = [...(view?.atr ?? [])].reverse().find((v): v is number => v !== null && v > 0) ?? null;
    }
    return { id: request.id, ok: true, hits, atr, ms: Math.round(performance.now() - started) };
  } catch (err) {
    // Ungültige Kerzen vom Worker (Reihenfolge, NaN): die technische Meldung der Bibliothek ist nur für Entwickler, daher nur in der Konsole
    console.error('Formation scan failed', err);
    return { id: request.id, ok: false, ms: Math.round(performance.now() - started) };
  }
}
