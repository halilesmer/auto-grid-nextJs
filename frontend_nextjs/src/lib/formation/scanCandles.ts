/**
 * Search of one product from its loaded candles. Pure: the part of `scanSymbol` after the candles are in (candles -> `ContextInput`,
 * gap hint, search time, `runScan`). The worker scan service (FRM-80) calls `scanFromCandles`; the browser (`scanSymbol`) uses the
 * same `requestFromCandles` and runs `runScan` in a Web Worker (1225-A3.4).
 */
import type { Bar, MissingRange } from '@/lib/analysis/candles';
import type { ContextInput } from './context';
import { CANDLE_TIMEFRAMES, type CandleTimeframe, type TrendSettings } from './params';
import type { FormationRules } from './rules';
import { gapInHistory } from './requests';
import { scanTime } from './scan';
import { runScan, type ScanRequest, type ScanResponse } from './scanRun';
import { splitDaily } from './weekly';

/** What one timeframe read gives (a subset of the result of `mergePages`) */
export interface TfCandles {
  bars: Bar[];
  missing: MissingRange[];
  liveFrom: number | null;
  digits: number | null;
}

export type ScanGapKind = 'missing' | 'error';

export type CandleScan =
  /** No M15 candle: nothing to search, the row counts as incomplete */
  | { kind: 'empty'; gap: 'missing' }
  | { kind: 'done'; gap: ScanGapKind | null; at: number; digits: number | null; res: ScanResponse };

export type CandleRequest =
  | { kind: 'empty'; gap: 'missing' }
  | { kind: 'ready'; gap: ScanGapKind | null; at: number; digits: number | null; request: ScanRequest };

/** Candles -> search request. Cheap: the browser does this part in the main thread and sends the request to the Web Worker (`scanOffThread`) */
export function requestFromCandles(
  symbol: string,
  reads: Record<CandleTimeframe, TfCandles>,
  to: number,
  trend: TrendSettings,
  rules: FormationRules | undefined,
  entryRule: boolean,
): CandleRequest {
  const input: ContextInput = {};
  let gap: ScanGapKind | null = null;
  for (const tf of CANDLE_TIMEFRAMES) {
    const res = reads[tf];
    // Lücken vor dem Verlaufsfenster (Vorlauf des Trendzugs, D1-Verlauf für W1) setzen den Lückenhinweis nicht
    if (gapInHistory(tf, res.missing, to)) gap = 'missing';
    if (tf === 'D1') {
      const { d1, w1 } = splitDaily(res.bars, res.missing);
      input.D1 = d1;
      input.W1 = w1;
      continue;
    }
    input[tf] = { bars: res.bars, missing: res.missing };
  }
  const m15 = reads.M15;
  const last: Bar | undefined = m15.bars[m15.bars.length - 1];
  if (!last) return { kind: 'empty', gap: 'missing' };
  const at = scanTime(last.time, m15.liveFrom === last.time);
  return { kind: 'ready', gap, at, digits: m15.digits, request: { id: 0, symbol, input, at, trend, entryRule, rules } };
}

export function scanFromCandles(...args: Parameters<typeof requestFromCandles>): CandleScan {
  const prepared = requestFromCandles(...args);
  if (prepared.kind === 'empty') return prepared;
  const { request, gap, at, digits } = prepared;
  return { kind: 'done', gap, at, digits, res: runScan(request) };
}
