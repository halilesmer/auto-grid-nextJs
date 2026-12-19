/**
 * Search of one product from its loaded candles. Pure: the part of `scanSymbol` after the candles are in (candles -> `ContextInput`,
 * gap hint, search time, `runScan`). The browser (`scanSymbol`) and the worker scan service (FRM-80) call this one function.
 */
import type { Bar, MissingRange } from '@/lib/analysis/candles';
import type { ContextInput } from './context';
import { CANDLE_TIMEFRAMES, type CandleTimeframe, type TrendSettings } from './params';
import type { FormationRules } from './rules';
import { gapInHistory } from './requests';
import { scanTime } from './scan';
import { runScan, type ScanResponse } from './scanRun';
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

export function scanFromCandles(
  symbol: string,
  reads: Record<CandleTimeframe, TfCandles>,
  to: number,
  trend: TrendSettings,
  rules: FormationRules | undefined,
  entryRule: boolean,
): CandleScan {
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
  const res = runScan({ id: 0, symbol, input, at, trend, entryRule, rules });
  return { kind: 'done', gap, at, digits: m15.digits, res };
}
