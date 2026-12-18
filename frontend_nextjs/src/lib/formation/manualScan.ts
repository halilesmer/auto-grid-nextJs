import { CONTEXT_TIMEFRAMES, type ContextTimeframe } from './params';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';

/**
 * Manual formation search (1218-A1): a search belongs to one product and one timeframe (M15, H1, H4, D1).
 * A pair is "none" (not searched), "scanning", "done" or "stale" (a new candle of the timeframe closed after the search).
 */
export type TfState = 'none' | 'scanning' | 'done' | 'stale';

/** The four timeframes with a formation search, in the order of the buttons */
export const MANUAL_TFS: readonly ContextTimeframe[] = CONTEXT_TIMEFRAMES;

/** Scope of a mark: `live` or the past moment (MT5 seconds) of the page */
export const manualScope = (pastAt: number | null): string => (pastAt === null ? 'live' : String(pastAt));

/** Key of a product in a scope: `${account}|${SYMBOL}|${scope}` */
export const manualSymbolKey = (accountId: string, symbol: string, scope = 'live'): string => `${accountId}|${symbol.toUpperCase()}|${scope}`;

/** A result is stale when a candle of `tf` closed after the search (`at` and `now` in MT5 seconds). A past moment never ages */
export function isStaleResult(tf: ContextTimeframe, at: number, nowSec: number): boolean {
  const dur = TIMEFRAME_SEC[tf];
  return Math.floor(nowSec / dur) > Math.floor(at / dur);
}

/** State of one pair from its mark. `hasData`: a result of the product is there to show (else a mark has no result behind it and counts as not searched) */
export function tfState(mark: { status: 'scanning' | 'done'; at: number } | undefined, tf: ContextTimeframe, nowSec: number | null, hasData: boolean): TfState {
  if (!mark) return 'none';
  if (mark.status === 'scanning') return 'scanning';
  if (!hasData) return 'none';
  return nowSec !== null && isStaleResult(tf, mark.at, nowSec) ? 'stale' : 'done';
}

/** Format of the time in the tooltips: DD.MM.YYYY HH:MM (the time of the browser) */
export function stampText(ms: number): string {
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
