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

/** The product shows no trade when its last candle was older than this at the time of the search (3 candles of M15): the market was closed */
export const MARKET_CLOSED_AFTER_SEC = 3 * 900;

/**
 * A result is stale when a candle of `tf` closed after the search (`at` and `now` in MT5 seconds). A past moment never ages.
 * The clock alone is not enough (1219-A3.1): when the market is closed (weekend, holiday) no candle closes.
 * - `searchedAt`: time of the search in MT5 seconds. If the last candle was already old then (`searchedAt - at` over `MARKET_CLOSED_AFTER_SEC`),
 *   the market was closed at the search. Without it (no data) only the clock counts. Crypto trades at the weekend: its last candle is young, so the clock rule stays.
 * - `latestBar`: open time of the newest M15 candle the page knows now (the chart loads it again; the sidebar has none: `null`).
 *   A result of a closed market goes stale once a candle of a later period of `tf` exists in these data (the market opened and the period closed).
 *   Without `latestBar`, the fallback is the calendar of the broker clock: Monday to Friday counts as open, so the result goes stale after the period change.
 *   The fallback is wrong on a weekday holiday (the result shows "eski" there although no candle closed); it is wrong in no other case that the data rule gets right.
 */
export function isStaleResult(tf: ContextTimeframe, at: number, nowSec: number, searchedAt: number | null = null, latestBar: number | null = null): boolean {
  const dur = TIMEFRAME_SEC[tf];
  const period = Math.floor(at / dur);
  if (Math.floor(nowSec / dur) <= period) return false;
  const closedAtSearch = searchedAt !== null && searchedAt - at > MARKET_CLOSED_AFTER_SEC;
  if (!closedAtSearch) return true;
  if (latestBar !== null) return Math.floor(latestBar / dur) > period;
  const weekday = new Date(nowSec * 1000).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

/** State of one pair from its mark. `hasData`: a result of the product is there to show (else a mark has no result behind it and counts as not searched) */
export function tfState(mark: { status: 'scanning' | 'done'; at: number; savedAt?: number } | undefined, tf: ContextTimeframe, nowSec: number | null, hasData: boolean, latestBar: number | null = null): TfState {
  if (!mark) return 'none';
  if (mark.status === 'scanning') return 'scanning';
  if (!hasData) return 'none';
  if (nowSec === null) return 'done';
  // Time of the search in MT5 seconds: now minus the time that passed in the tab since the mark was saved (the tab clock and the MT5 clock run alike)
  const searchedAt = mark.savedAt ? nowSec - (Date.now() - mark.savedAt) / 1000 : null;
  return isStaleResult(tf, mark.at, nowSec, searchedAt, latestBar) ? 'stale' : 'done';
}

/** Format of the time in the tooltips: DD.MM.YYYY HH:MM (the time of the browser) */
export function stampText(ms: number): string {
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
