/** One product: load the candles and search all formations. Shared by the alarm search (FormationScanRunner) and the manual search (1218-A1). */
import { loadAll } from '@/hooks/useMarketRates';
import { ratesWindow, TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { scanFromCandles } from '@/lib/formation/scanCandles';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import { CANDLE_TIMEFRAMES, LOWER_ONLY_TF, type CandleTimeframe } from '@/lib/formation/params';
import { formationRequests } from '@/lib/formation/requests';
import { readTf, type TfCache } from '@/lib/formation/scanCadence';
import { formedHits, type FormedHit, type ScanHit } from '@/lib/formation/scan';
import { rememberScan, scanMemoryKey, scanTrendKey } from '@/lib/formation/scanMemory';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import type { ScanGap } from '@/store/useFavoritesScanStore';

type TfRead = Awaited<ReturnType<typeof loadAll>>;

/** Gemerkte Antworten je (Konto, Produkt, Zeiteinheit): eine Zeiteinheit wird erst nach einer neuen Kerze neu gelesen (`scanCadence`). Je Tab; der Tab mit dem Lock liest, ein Tab, der den Lock übernimmt, liest einmal alles neu. */
export const tfReads: TfCache<TfRead> = new Map();

/** Ein Produkt: fünf Zeiteinheiten laden (Kontext plus M5), suchen, gezählte Treffer behalten (gültig oder im Aufbau, `formedHits`). Rechenzeit geht in `spent`. */
export async function scanSymbol(accountId: string, symbol: string, to: number, nowSec: number, signal: AbortSignal, spent: { ms: number }): Promise<{ formed: FormedHit[]; hits: ScanHit[]; gap: ScanGap | null }> {
  const requests = formationRequests(accountId, symbol, to);
  const loaded = await Promise.all(
    CANDLE_TIMEFRAMES.map(async (tf) => {
      const r = requests[tf];
      const win = ratesWindow(r.from, r.to, TIMEFRAME_SEC[tf]);
      // M5 im Takt von M15: die Suche läuft zum Schluss der M15-Kerze und liest nur M5-Kerzen bis dahin (1208-A6.3.3)
      const cadence = tf === LOWER_ONLY_TF ? 'M15' : tf;
      return [tf, await readTf(tfReads, `${accountId}|${symbol}|${tf}`, cadence, nowSec, () => loadAll(accountId, { symbol, timeframe: tf, from: win.from, to: win.to, clean: true }, signal))] as const;
    }),
  );
  const started = performance.now();
  const reads = Object.fromEntries(loaded) as Record<CandleTimeframe, TfRead>;
  const { trend, formationRules: rules } = useAnalysisPrefsStore.getState();
  const scan = scanFromCandles(symbol, reads, to, trend, rules, entryRuleOn());
  if (scan.kind === 'empty') return { formed: [], hits: [], gap: scan.gap };
  const { res, at, gap } = scan;
  // Ungültige Kerzen: wie vorher ein Fehler des Produkts (der alte Stand bleibt, die Zeile gilt als unvollständig)
  if (!res.ok) throw new Error(`formation scan failed for ${symbol}`);
  spent.ms += performance.now() - started;
  // 1216-A2.3: das volle Ergebnis für den Chart dieses Tabs; öffnet er das Produkt, steht es sofort (gleicher Schlüssel wie useFormationScan, live)
  rememberScan(scanMemoryKey(accountId, symbol, null, scanTrendKey(trend, rules)), { hits: res.hits, atr: res.atr, scanAt: at, scanMs: res.ms, digits: scan.digits, savedAt: Date.now() / 1000 });
  return { formed: formedHits(res.hits), hits: res.hits, gap };
}

