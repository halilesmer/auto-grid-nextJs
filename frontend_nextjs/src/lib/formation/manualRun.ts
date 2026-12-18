import { isAbortError } from '@/lib/apiError';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import type { ContextTimeframe } from '@/lib/formation/params';
import { manualSymbolKey, MANUAL_TFS } from '@/lib/formation/manualScan';
import { scanSymbol } from '@/lib/formation/scanSymbol';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import { useFavoritesScanStore } from '@/store/useFavoritesScanStore';
import { useManualScanStore } from '@/store/useManualScanStore';

/**
 * Manual search of the favorites panel (1218-A1): one product, some timeframes, outside the chart. It loads the candles (the cache of the
 * alarm search is shared), searches, and keeps only the hits of the asked timeframes. The result goes to the store of the favorites
 * and to the scan memory of the tab (so the chart shows it at once). Returns false on an error (the marks of the run are gone then).
 */
export async function runManualSymbol(accountId: string, symbol: string, tfs: readonly ContextTimeframe[], offsetSec: number | null, signal?: AbortSignal): Promise<boolean> {
  const marks = useManualScanStore.getState();
  const key = manualSymbolKey(accountId, symbol);
  marks.request(key, tfs, false);
  const spent = { ms: 0 };
  const nowSec = offsetSec !== null ? brokerNow(offsetSec) : Date.now() / 1000;
  const slot = Math.floor(nowSec / TIMEFRAME_SEC.M15) * TIMEFRAME_SEC.M15;
  const to = dayStart(brokerToday(offsetSec ?? 0)) + DAY_SEC;
  try {
    const { formed, hits, gap } = await scanSymbol(accountId, symbol, to, nowSec, signal ?? new AbortController().signal, spent);
    useFavoritesScanStore.getState().putTf(accountId, symbol, tfs, formed, slot, gap);
    useManualScanStore.getState().finish(key, tfs, slot);
    // The calculation time of the favorites search (shown in tests and the status page) counts the manual searches, too
    useFavoritesScanStore.getState().addMs(accountId, Math.round(spent.ms));
    if (gap === null) {
      // FRM-77 / FRM-79: like the alarm search, a manual search fills the marks of the user and offers candidates for the MT5 comparison
      void useEnteredTradesStore.getState().fillFromHits(symbol, hits);
      useEnteredMt5Store.getState().offerHits(symbol, hits);
    }
    return true;
  } catch (err) {
    useManualScanStore.getState().clear(key, tfs);
    if (!isAbortError(err) && !signal?.aborted) {
      console.error(`Manual formation search failed for ${symbol}`, err);
      useFavoritesScanStore.getState().putTf(accountId, symbol, [], [], useFavoritesScanStore.getState().doneAt[symbol] ?? 0, 'error');
    }
    return false;
  }
}

let allController: AbortController | null = null;

/** "Search all favorites": every product one after the other, each with its four timeframes. A second call while one runs does nothing */
export async function runAllFavorites(accountId: string, symbols: readonly string[], offsetSec: number | null): Promise<void> {
  if (allController || symbols.length === 0) return;
  const controller = new AbortController();
  allController = controller;
  const store = useManualScanStore.getState();
  store.setAll({ done: 0, total: symbols.length });
  useFavoritesScanStore.getState().addMs(accountId, 0, true);
  let completed = true;
  try {
    for (const [i, symbol] of symbols.entries()) {
      if (controller.signal.aborted) {
        completed = false;
        break;
      }
      const ok = await runManualSymbol(accountId, symbol, MANUAL_TFS, offsetSec, controller.signal);
      if (controller.signal.aborted) {
        completed = false;
        break;
      }
      if (!ok) completed = false;
      useManualScanStore.getState().setAll({ done: i + 1, total: symbols.length });
    }
  } finally {
    allController = null;
    useManualScanStore.getState().setAll(null, completed);
  }
}

/** Stops "search all favorites": the product that is running ends without a result, the rest is not searched */
export function stopAllFavorites(): void {
  allController?.abort();
}
