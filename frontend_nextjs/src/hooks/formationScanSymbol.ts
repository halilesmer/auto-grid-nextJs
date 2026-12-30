/**
 * Vorwärtssuche eines Produkts für die Formations-Aufzeichnung (1202-A3, PR 4): Kerzen laden, suchen, schreiben. Ohne React und ohne eigenen Web Worker (den reicht der
 * Aufrufer herein: `useFormationHistorySync`, `useFormationBackwardScan`), damit der Test die echte Suche aufruft.
 */
import { ratesWindow, TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import type { ContextInput } from '@/lib/formation/context';
import { gapKey, gapRetry } from '@/lib/formation/gapRetry';
import { HISTORY_FORMS, type HistoryForm, type HistoryRecord } from '@/lib/formation/history';
import { runHistoryScan, type HistoryScanRequest, type HistoryScanResponse } from '@/lib/formation/historyScanRun';
import { scanForms, scanPlan, storedSettings, type HistorySettings } from '@/lib/formation/historyView';
import { CANDLE_TIMEFRAMES } from '@/lib/formation/params';
import { LOAD_DAYS } from '@/lib/formation/requests';
import { RULE_VERSION } from '@/lib/formation/ruleVersion';
import { scanTime } from '@/lib/formation/scan';
import { splitDaily } from '@/lib/formation/weekly';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { formationHistoryApi, type ApiCursor, type ApiTrade } from '@/services/formationHistoryApi';
import { loadAll } from '@/hooks/useMarketRates';

/** Worker'ın bir istekte kabul ettiği en çok kayıt */
const CHUNK = 500;

/** Sürümler yalnız taranan formasyonlar için: worker yalnız onların imlecini yürütür (1206-A2.1) */
const versions = (forms: readonly HistoryForm[]) => Object.fromEntries(forms.map((f) => [f, RULE_VERSION[f]]));

/** Kayıtlı satırdan tarama girdisi: worker'a özgü alanlar atılır */
export const asRecord = (t: ApiTrade): HistoryRecord => {
  const rec: Partial<ApiTrade> = { ...t };
  delete rec.ended;
  delete rec.updated_at;
  return rec as HistoryRecord;
};

/**
 * Mit `signal`: Abbruch wirft sofort `AbortError`. Der Aufrufer beendet dann den Web Worker, und ein beendeter Worker antwortet nie: ohne den Abbruch
 * bliebe das Warten für immer offen und mit ihm die Sperre des Verlaufs (FRM-55: „Geçmiş“ stand danach auf „yükleniyor“, auch in anderen Tabs).
 */
export function scanInWorker(worker: Worker | null, request: HistoryScanRequest, signal?: AbortSignal): Promise<HistoryScanResponse> {
  if (signal?.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'));
  if (!worker) return new Promise((resolve) => setTimeout(() => resolve(runHistoryScan(request)), 0));
  return new Promise((resolve, reject) => {
    const release = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const done = (res: HistoryScanResponse) => {
      release();
      resolve(res);
    };
    const onAbort = () => {
      release();
      reject(new DOMException('aborted', 'AbortError'));
    };
    const onMessage = (e: MessageEvent<HistoryScanResponse>) => {
      if (e.data.id === request.id) done(e.data);
    };
    const onError = () => done({ id: request.id, ok: false, ms: 0 });
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.postMessage(request);
  });
}

/** Ein Produkt: fünf Zeiteinheiten laden (Kontext plus M5, ab `from` mit Vorlauf), suchen, schreiben. Gibt die neuen Kursoren zurück. */
export async function scanSymbol(p: {
  accountId: string; symbol: string; settings: HistorySettings; setKey: string; cursors: ApiCursor[]; open: HistoryRecord[];
  offsetSec: number | null; signal: AbortSignal; worker: Worker | null; id: number;
}): Promise<ApiCursor[]> {
  const { accountId, symbol, settings, setKey, signal } = p;
  const now = p.offsetSec !== null ? brokerNow(p.offsetSec) : Date.now() / 1000;
  const plan = scanPlan(p.cursors, symbol, HISTORY_FORMS, now);
  const { from } = plan;
  // 1229-A1.1: die letzte Suche ab `from` kam nicht über die Lücke; bis zur nächsten M15-Kerze gibt es nichts Neues
  const gap = gapKey(accountId, setKey, symbol);
  if (plan.stale.length === 0 && gapRetry.waits(gap, from, now)) return p.cursors;
  const end = dayStart(brokerToday(p.offsetSec ?? 0)) + DAY_SEC;
  const loaded = await Promise.all(
    CANDLE_TIMEFRAMES.map(async (tf) => {
      const win = ratesWindow(from - LOAD_DAYS[tf] * DAY_SEC, end, TIMEFRAME_SEC[tf]);
      return [tf, await loadAll(accountId, { symbol, timeframe: tf, from: win.from, to: win.to, clean: true }, signal)] as const;
    }),
  );
  const m15 = loaded.find(([tf]) => tf === 'M15')?.[1];
  const last: Bar | undefined = m15?.bars[m15.bars.length - 1];
  if (!m15 || !last) throw new Error('no candles');
  const to = scanTime(last.time, m15.liveFrom === last.time);
  if (to <= from) return p.cursors;
  // Kural sürümü artan formasyonlar: diğerlerinin yeni mumu yoksa yalnız onlar taranır (1206-A2.1)
  const forms = scanForms(plan, HISTORY_FORMS, to);
  const input: ContextInput = {};
  const holes: number[] = [];
  for (const [tf, res] of loaded) {
    for (const m of res.missing) if (m.to > from && m.from < to) holes.push(Math.max(m.from, from));
    if (tf === 'D1') {
      const { d1, w1 } = splitDaily(res.bars, res.missing);
      input.D1 = d1;
      input.W1 = w1;
      continue;
    }
    input[tf] = { bars: res.bars, missing: res.missing };
  }
  // Der Kursor rückt nur bis zum Beginn der ersten Lücke (3.7)
  const completeTo = Math.min(to, ...holes);
  const open = p.open.filter((r) => forms.includes(r.form));
  const res = await scanInWorker(p.worker, { id: p.id, symbol, input, from, to, trend: settings.trend, entryRule: settings.entryRule, rules: settings.rules, open, forms }, signal);
  if (!res.ok) throw new Error('scan failed');
  if (signal.aborted) throw new DOMException('aborted', 'AbortError');
  const body = { set_key: setKey, settings: storedSettings(settings), symbol, versions: versions(forms) };
  // Weitere Pakete zuerst mit leerem Bereich (Kursor bewegt sich nicht), das letzte trägt den Bereich
  const chunks: HistoryRecord[][] = [];
  for (let i = 0; i < res.trades.length; i += CHUNK) chunks.push(res.trades.slice(i, i + CHUNK));
  const final = chunks.pop() ?? [];
  for (const trades of chunks) await formationHistoryApi.sync(accountId, { ...body, scanned_from: from, scanned_to: from, complete_to: from, trades }, signal);
  const cursors = await formationHistoryApi.sync(accountId, { ...body, scanned_from: from, scanned_to: to, complete_to: completeTo, trades: final }, signal);
  if (completeTo <= from) gapRetry.note(gap, from, now);
  return cursors;
}
