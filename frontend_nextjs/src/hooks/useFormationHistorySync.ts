'use client';

import { useEffect } from 'react';
import { isAbortError } from '@/lib/apiError';
import { ratesWindow, TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import type { ContextInput } from '@/lib/formation/context';
import { HISTORY_FORMS, type HistoryForm, type HistoryRecord } from '@/lib/formation/history';
import { runHistoryScan, type HistoryScanRequest, type HistoryScanResponse } from '@/lib/formation/historyScanRun';
import { endedRows, openRows, scanForms, scanPlan, setKeyOf, storedSettings, type HistorySettings } from '@/lib/formation/historyView';
import { CANDLE_TIMEFRAMES } from '@/lib/formation/params';
import { LOAD_DAYS } from '@/lib/formation/requests';
import { RULE_VERSION } from '@/lib/formation/ruleVersion';
import { scanTime } from '@/lib/formation/scan';
import { splitDaily } from '@/lib/formation/weekly';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { formationHistoryApi, type ApiCursor, type ApiTrade } from '@/services/formationHistoryApi';
import { useFormationHistoryStore } from '@/store/useFormationHistoryStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';
import { loadAll } from '@/hooks/useMarketRates';

export const LOCK_NAME = 'grid-formation-history';
export const CHANNEL_NAME = 'grid-formation-history';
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

export function scanInWorker(worker: Worker | null, request: HistoryScanRequest): Promise<HistoryScanResponse> {
  if (!worker) return new Promise((resolve) => setTimeout(() => resolve(runHistoryScan(request)), 0));
  return new Promise((resolve) => {
    const done = (res: HistoryScanResponse) => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      resolve(res);
    };
    const onMessage = (e: MessageEvent<HistoryScanResponse>) => {
      if (e.data.id === request.id) done(e.data);
    };
    const onError = () => done({ id: request.id, ok: false, ms: 0 });
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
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
  const res = await scanInWorker(p.worker, { id: p.id, symbol, input, from, to, trend: settings.trend, entryRule: settings.entryRule, rules: settings.rules, open, forms });
  if (!res.ok) throw new Error('scan failed');
  if (signal.aborted) throw new DOMException('aborted', 'AbortError');
  const body = { set_key: setKey, settings: storedSettings(settings), symbol, versions: versions(forms) };
  // Weitere Pakete zuerst mit leerem Bereich (Kursor bewegt sich nicht), das letzte trägt den Bereich
  const chunks: HistoryRecord[][] = [];
  for (let i = 0; i < res.trades.length; i += CHUNK) chunks.push(res.trades.slice(i, i + CHUNK));
  const final = chunks.pop() ?? [];
  for (const trades of chunks) await formationHistoryApi.sync(accountId, { ...body, scanned_from: from, scanned_to: from, complete_to: from, trades }, signal);
  return formationHistoryApi.sync(accountId, { ...body, scanned_from: from, scanned_to: to, complete_to: completeTo, trades: final }, signal);
}

/** Liest die Aufzeichnung einer Einstellungs-Menge vom Worker und schreibt die Kopie in den Speicher (Sätze, Zeilen, Kursoren) */
export async function readHistorySet(accountId: string, setKey: string, signal: AbortSignal): Promise<{ trades: ApiTrade[]; cursors: ApiCursor[] }> {
  const [sets, got] = await Promise.all([formationHistoryApi.sets(accountId, signal), formationHistoryApi.trades(accountId, setKey, signal)]);
  if (signal.aborted) throw new DOMException('aborted', 'AbortError');
  useFormationHistoryStore.getState().setSets(accountId, sets);
  useFormationHistoryStore.getState().setCopy(accountId, setKey, { rows: [...openRows(got.trades), ...endedRows(got.trades)], cursors: got.cursors, fetchedAt: Date.now() });
  return got;
}

/**
 * Formations-Verlauf (1202-A3, PR 4): liest die Aufzeichnung der gewählten Einstellungs-Menge vom Worker und rechnet nur den noch nicht gesuchten Bereich nach
 * (je Produkt ab dem Kursor, ohne Kursor 10 Tage). Läuft nur, solange das Fenster „Geçmiş“ offen ist (1202-A3.20); die Favoritensuche schreibt nichts.
 * Ein Tab sucht (Web Lock `grid-formation-history`), die anderen lesen das Ergebnis nach dem Hinweis im BroadcastChannel.
 */
export function useFormationHistorySync({ active: wanted, accountId, symbols, settings, offsetSec, tick = 0 }: {
  active: boolean;
  /** 1207-A2.1: değişince yeniden taranır (Favoriler: her yeni M15 taraması, açık işlemlerin durumu güncel kalsın) */
  tick?: number;
  accountId: string | null;
  symbols: readonly string[];
  settings: HistorySettings;
  offsetSec: number | null;
}) {
  const setKey = setKeyOf(settings);
  // 1208-A8 P2: vor dem ersten Lesen der Einstellungen (formation_rules) kein Satz: sonst schriebe die Suche Treffer in den Satz der Voreinstellung
  const prefsSettled = useUserPrefsStore((st) => st.settled);
  const active = wanted && prefsSettled;
  const symbolsKey = symbols.join('|');
  // Fingerabdruck statt Objekt: eine neue Instanz mit gleichem Inhalt startet nichts neu
  const settingsJson = JSON.stringify(settings);

  // 1207-A3.3: açılış anı; `tick` ile yeniden taramada değişmez, yalnız açılıp kapanınca
  useEffect(() => {
    if (!active || !accountId) return;
    const key = `${accountId}|${setKey}`;
    useFormationHistoryStore.getState().setActive(key, true);
    return () => useFormationHistoryStore.getState().setActive(key, false);
  }, [active, accountId, setKey]);

  useEffect(() => {
    if (!active || !accountId) return;
    const store = useFormationHistoryStore.getState();
    const cfg: HistorySettings = JSON.parse(settingsJson);
    const list = symbolsKey ? symbolsKey.split('|') : [];
    const controller = new AbortController();
    const { signal } = controller;
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
    let holding = false;
    let worker: Worker | null = null;
    let reqId = 0;

    const read = () => readHistorySet(accountId, setKey, signal);

    const run = async () => {
      holding = true;
      try {
        let got = await read();
        store.setStatus('scanning');
        store.setFailed([]);
        const failed: string[] = [];
        try {
          worker = new Worker(new URL('../lib/formation/historyScan.worker.ts', import.meta.url));
        } catch {
          worker = null;
        }
        let cursors = got.cursors;
        store.setProgress({ done: 0, total: list.length });
        for (const [i, symbol] of list.entries()) {
          if (signal.aborted) return;
          const open = got.trades.filter((t) => t.symbol === symbol && !t.ended).map(asRecord);
          try {
            cursors = await scanSymbol({ accountId, symbol, settings: cfg, setKey, cursors, open, offsetSec, signal, worker, id: ++reqId });
          } catch (err) {
            if (isAbortError(err) || signal.aborted) return;
            // Fehler eines Produkts stoppt die anderen nicht; sein Kursor rückt nicht vor
            console.error(`Formation history failed for ${symbol}`, err);
            failed.push(symbol);
          }
          useFormationHistoryStore.getState().setProgress({ done: i + 1, total: list.length });
        }
        if (signal.aborted) return;
        got = await read();
        useFormationHistoryStore.getState().setFailed(failed);
        useFormationHistoryStore.getState().setProgress(null);
        useFormationHistoryStore.getState().setStatus('ready');
        channel?.postMessage({ type: 'synced', accountId, setKey });
      } catch (err) {
        if (isAbortError(err) || signal.aborted) return;
        console.error('Formation history unreachable', err);
        useFormationHistoryStore.getState().setProgress(null);
        useFormationHistoryStore.getState().setStatus('unreachable');
      } finally {
        holding = false;
        worker?.terminate();
        worker = null;
      }
    };

    if (channel) {
      channel.onmessage = (e: MessageEvent<{ type: string; accountId: string; setKey: string }>) => {
        if (e.data.type === 'synced' && e.data.accountId === accountId && e.data.setKey === setKey && !holding) void read().catch(() => undefined);
      };
    }
    store.setStatus('loading');
    if (typeof navigator !== 'undefined' && navigator.locks) {
      navigator.locks.request(`${LOCK_NAME}:${accountId}`, { signal }, run).catch((err) => {
        if (!isAbortError(err)) console.error('Formation history lock failed', err);
      });
    } else {
      void run();
    }
    return () => {
      controller.abort();
      channel?.close();
      worker?.terminate();
      useFormationHistoryStore.getState().setProgress(null);
    };
  }, [active, accountId, setKey, symbolsKey, settingsJson, offsetSec, tick]);
}
