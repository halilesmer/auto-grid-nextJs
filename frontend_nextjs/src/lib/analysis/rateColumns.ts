/**
 * Rates pages -> candles. Pure (no browser API, no store), so the browser (`loadAll` in useMarketRates) and the worker scan service
 * (frontend_nextjs/scan-service, FRM-80) run the same code.
 */
import { barsOf, type Bar, type MissingRange, type RateColumns } from '@/lib/analysis/candles';

/** The fields of one `/market/{id}/rates` page that the merge reads (`RatesResponse` has them all) */
export interface RatesPage extends RateColumns {
  missing: MissingRange[];
  clean_missing?: { from: number; to: number; reason: string }[];
  live_from: number | null;
  digits: number | null;
  point: number | null;
  db_full: boolean;
  server_now?: number | null;
}

/** One page -> bars and missing ranges */
export function columns(page: RatesPage, tfSec: number, useClean = true) {
  const { bars, invalid } = barsOf(page, tfSec, useClean);
  // 1214-A2.1: Kerzen, deren M5 noch nicht geladen ist (syncing/busy), fehlen (die Suche wiederholt sich); "unavailable" bleibt roh und zählt nicht
  const cleanMissing = (useClean ? (page.clean_missing ?? []) : [])
    .filter((m) => m.reason !== 'unavailable')
    .map((m) => ({ ...m, checked_at: null }));
  return { bars, missing: [...page.missing, ...invalid, ...cleanMissing] };
}

/** All pages of one request (in order) -> one read */
export function mergePages(pages: readonly RatesPage[], tfSec: number) {
  const parts = pages.map((p) => columns(p, tfSec));
  const last = pages[pages.length - 1];
  return {
    bars: parts.flatMap((p) => p.bars) as Bar[],
    missing: parts.flatMap((p) => p.missing),
    digits: last?.digits ?? null,
    point: last?.point ?? null,
    liveFrom: last?.live_from ?? null,
    dbFull: pages.some((p) => p.db_full),
    serverNow: last?.server_now ?? null,
  };
}
