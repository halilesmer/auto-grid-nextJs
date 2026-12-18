/** One product: load the candles and search all formations. Shared by the alarm search (FormationScanRunner) and the manual search (1218-A1). */
import { loadAll } from '@/hooks/useMarketRates';
import { ratesWindow, TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import type { ContextInput } from '@/lib/formation/context';
import { CANDLE_TIMEFRAMES, LOWER_ONLY_TF } from '@/lib/formation/params';
import { formationRequests, gapInHistory } from '@/lib/formation/requests';
import { readTf, type TfCache } from '@/lib/formation/scanCadence';
import { splitDaily } from '@/lib/formation/weekly';
import { formedHits, scanTime, type FormedHit, type ScanHit } from '@/lib/formation/scan';
import { rememberScan, scanMemoryKey, scanTrendKey } from '@/lib/formation/scanMemory';
import { runScan } from '@/lib/formation/scanRun';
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
  const input: ContextInput = {};
  let gap: ScanGap | null = null;
  for (const [tf, res] of loaded) {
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
  const m15 = loaded.find(([tf]) => tf === 'M15')?.[1];
  const last: Bar | undefined = m15?.bars[m15.bars.length - 1];
  if (!m15 || !last) return { formed: [], hits: [], gap: 'missing' };
  const at = scanTime(last.time, m15.liveFrom === last.time);
  const { trend, formationRules: rules } = useAnalysisPrefsStore.getState();
  const res = runScan({ id: 0, symbol, input, at, trend, entryRule: entryRuleOn(), rules });
  // Ungültige Kerzen: wie vorher ein Fehler des Produkts (der alte Stand bleibt, die Zeile gilt als unvollständig)
  if (!res.ok) throw new Error(`formation scan failed for ${symbol}`);
  spent.ms += performance.now() - started;
  // 1216-A2.3: das volle Ergebnis für den Chart dieses Tabs; öffnet er das Produkt, steht es sofort (gleicher Schlüssel wie useFormationScan, live)
  rememberScan(scanMemoryKey(accountId, symbol, null, scanTrendKey(trend, rules)), { hits: res.hits, atr: res.atr, scanAt: at, scanMs: res.ms, digits: m15.digits, savedAt: Date.now() / 1000 });
  return { formed: formedHits(res.hits), hits: res.hits, gap };
}

