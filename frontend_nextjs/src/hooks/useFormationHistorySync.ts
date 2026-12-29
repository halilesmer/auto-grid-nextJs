'use client';

import { useEffect } from 'react';
import { isAbortError } from '@/lib/apiError';
import { endedRows, openRows, setKeyOf, type HistorySettings } from '@/lib/formation/historyView';
import { formationHistoryApi, type ApiCursor, type ApiTrade } from '@/services/formationHistoryApi';
import { useFormationHistoryStore } from '@/store/useFormationHistoryStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';
import { asRecord, scanSymbol } from '@/hooks/formationScanSymbol';

export const LOCK_NAME = 'grid-formation-history';
export const CHANNEL_NAME = 'grid-formation-history';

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
