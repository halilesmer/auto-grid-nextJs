/**
 * Trendzug der Formationen (Halil 2026-11-05): Formationen rechnen nur auf dem Zug des Nutzers (`buildTrend` mit seinen
 * Einstellungen), derselben Linie, die der Chart zeichnet. Es gibt keinen eigenen feinen Zug mehr.
 */
import type { TimeframeView } from './context';
import type { ContextTimeframe, TrendOptions, TrendTimeframe } from './params';
import { buildTrend, TrendTape, type TrendDir, type TrendModel } from './trd';

/**
 * Etikett des Trendmodells: W1 rechnet als D1, M5 als M15. `tf` ist nur ein Etikett: die Zonengeometrie am Anker (Manipulationsdocht, FRZ-16) ist in jeder
 * Zeiteinheit gleich; W1 und M5 haben keine Zonen und werden nur auf Richtung, Wendepunkte und Divergenz gelesen
 */
const MODEL_TF: Partial<Record<TrendTimeframe, ContextTimeframe>> = { W1: 'D1', M5: 'M15' };
const modelTf = (tf: TrendTimeframe): ContextTimeframe => MODEL_TF[tf] ?? (tf as ContextTimeframe);

/** Trendzug der Formationen über die Kerzen bis einschließlich `upTo` */
export function formationTrend(view: TimeframeView, upTo: number = view.bars.length - 1): TrendModel {
  const bars = view.bars.slice(0, upTo + 1);
  const wave = view.wave.slice(0, upTo + 1);
  return buildTrend(modelTf(view.tf), bars, wave, view.trend);
}

/** Ansicht → ganze Reihe, deren vorderer Teil sie ist (`FormationContext.view`, `notePrefix`) */
const prefixOf = new WeakMap<TimeframeView, TimeframeView>();
/** Ein Lauf mit Bildern je ganzer Reihe (`TrendTape`) */
const tapes = new WeakMap<TimeframeView, TrendTape>();

/**
 * Meldet: die Kerzen von `view` sind die ersten Kerzen der ganzen Reihe `full`, mit derselben Wave und denselben Trend-Einstellungen (`FormationContext.view`;
 * die ganze Reihe meldet sich selbst). Dann rechnet `formationTrendDir` die Richtung aus einem Lauf je Reihe (`seriesTape`).
 */
export function notePrefix(view: TimeframeView, full: TimeframeView): void {
  prefixOf.set(view, full);
}

/** Ganze Reihe, deren vorderer Teil `view` ist (`notePrefix`); undefined ohne Meldung */
export function seriesOf(view: TimeframeView): TimeframeView | undefined {
  return prefixOf.get(view);
}

/**
 * Lauf mit Bildern über die ganze Reihe (1205-A2): `snapshot(n)` gleicht `formationTrend` über die ersten n Kerzen (Etikett, Kerzen, Wave und Einstellungen wie
 * dort), für jede Ansicht derselben Reihe. Die Reihe darf sich nicht ändern (die Reihe eines Kontexts).
 */
export function seriesTape(full: TimeframeView): TrendTape {
  let tape = tapes.get(full);
  // Etikett wie `formationTrend` (W1 als D1, M5 als M15)
  if (!tape) tapes.set(full, (tape = new TrendTape(modelTf(full.tf), full.bars, full.wave, full.trend)));
  return tape;
}

/** Bereich von `withTrendDirMemo`: die Trendrichtung je Kerzenansicht (nach Objekt) und letzter Kerze */
let dirMemo: WeakMap<TimeframeView, Map<number, TrendDir | null>> | null = null;

/**
 * Führt `fn` so aus, dass `formationTrendDir` je Kerzenansicht und letzter Kerze nur einmal rechnet (FRM-18).
 * Die Ansicht muss unverändert bleiben; der Bereich gilt nur für synchrones `fn`. Ein innerer Bereich nutzt den äußeren weiter.
 */
export function withTrendDirMemo<T>(fn: () => T): T {
  if (dirMemo) return fn();
  dirMemo = new WeakMap();
  try {
    return fn();
  } finally {
    dirMemo = null;
  }
}

/** Richtung von `formationTrend(view, upTo)`; im Bereich von `withTrendDirMemo` je Ansicht und Kerze nur einmal gerechnet */
export function formationTrendDir(view: TimeframeView, upTo: number): TrendDir | null {
  // Ansicht eines Kontexts: aus dem Lauf der ganzen Reihe (1205-A2). Vorher baute jeder Aufruf mit einer neuen Ansicht den Trendzug ab Kerze 0 neu: jede Umgebung
  // hat eigene Ansichts-Objekte, und die Regel B baut zu jedem früheren Einstiegsschluss eine Umgebung (TDF: 10 800 Trendzüge in einer Suche der M15-Seite)
  const full = prefixOf.get(view);
  if (full && upTo >= 0 && upTo < view.bars.length && view.bars[upTo] === full.bars[upTo] && view.trend === full.trend) return seriesTape(full).dirAt(upTo + 1);
  if (!dirMemo) return formationTrend(view, upTo).dir;
  let byIdx = dirMemo.get(view);
  if (!byIdx) dirMemo.set(view, (byIdx = new Map()));
  if (byIdx.has(upTo)) return byIdx.get(upTo) ?? null;
  const dir = formationTrend(view, upTo).dir;
  byIdx.set(upTo, dir);
  return dir;
}

/** Schlüsse jenseits der Bezugszone für den Trendwechsel (TRD-17) laut Einstellung des Nutzers */
export const formationCloses = (trend: TrendOptions): number => trend.changeCloses;
