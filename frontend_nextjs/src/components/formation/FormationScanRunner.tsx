'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useAccounts } from '@/components/account/hooks/useAccounts';
import { useAlarmAccount } from '@/hooks/useAlarmAccount';
import { useBrokerClock } from '@/hooks/useBrokerClock';
import { useFavorites, useFavoritesLoader } from '@/hooks/useFavorites';
import { isAbortError } from '@/lib/apiError';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { save, serverSnapshot, snapshot, subscribe } from '@/lib/formation/alarmStore';
import { MANUAL_TFS } from '@/lib/formation/manualScan';
import { pruneTfCache } from '@/lib/formation/scanCadence';
import { scanSymbol, tfReads } from '@/lib/formation/scanSymbol';
import { trendFingerprint } from '@/lib/formation/trdPath';
import { rulesKeySuffix } from '@/lib/formation/rules';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import type { FormedHit, ScanHit } from '@/lib/formation/scan';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { useAccountStore } from '@/store/useAccountStore';
import { ANALYSIS_PREFS_KEY, useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useFavoritesScanStore, type ScanGap } from '@/store/useFavoritesScanStore';
import { useManualScanStore } from '@/store/useManualScanStore';
import { manualSymbolKey } from '@/lib/formation/manualScan';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';

const LOCK_NAME = 'grid-favorites-scan';
const CHANNEL_NAME = 'grid-favorites-scan';
/** Wie oft geprüft wird, ob eine neue M15-Kerze begonnen hat */
const CHECK_MS = 30_000;
const SLOT_SEC = TIMEFRAME_SEC.M15;
/** Neuer Versuch, wenn die Kontoliste nicht kam */
const ACCOUNTS_RETRY_MS = 10_000;
/** So lange wartet die Suche höchstens auf das erste Lesen der persönlichen Einstellungen (eine Abfrage hat 15 s Zeitlimit) */
const PREFS_WAIT_MS = 15_000;

type Message =
  | { type: 'put'; accountId: string; symbol: string; formed: FormedHit[]; at: number; gap: ScanGap | null }
  | { type: 'hello'; accountId: string }
  | { type: 'snapshot'; accountId: string; results: Record<string, FormedHit[]>; gaps: Record<string, ScanGap>; doneAt: Record<string, number>; lastRunAt: number | null };

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });

/**
 * Sucht die Alarm-Produkte, damit Favoriten und Chart das Ergebnis zeigen. Seit FRM-84 vergleicht und meldet der Worker (1219-A1.3):
 * dieser Lauf vergleicht nichts und merkt nichts.
 */
async function scanLoop(accountId: string, symbols: string[], offsetSec: number | null, signal: AbortSignal, post: (m: Message) => void) {
  const store = useFavoritesScanStore;
  while (!signal.aborted) {
    const nowSec = offsetSec !== null ? brokerNow(offsetSec) : Date.now() / 1000;
    const slot = Math.floor(nowSec / SLOT_SEC) * SLOT_SEC;
    pruneTfCache(tfReads, accountId, symbols);
    const to = dayStart(brokerToday(offsetSec ?? 0)) + DAY_SEC;
    const todo = symbols.filter((s) => store.getState().doneAt[s] !== slot);
    if (todo.length === 0) {
      // Ein abgebrochener Durchgang kann eine Anzeige hinterlassen haben
      store.getState().setProgress(accountId, null);
    } else {
      const spent = { ms: 0 };
      store.getState().setProgress(accountId, { done: 0, total: todo.length });
      for (const [i, symbol] of todo.entries()) {
        if (signal.aborted) return;
        let formed: FormedHit[] = store.getState().results[symbol] ?? [];
        let hits: ScanHit[] = [];
        let gap: ScanGap | null = null;
        try {
          ({ formed, hits, gap } = await scanSymbol(accountId, symbol, to, nowSec, signal, spent));
        } catch (err) {
          if (isAbortError(err) || signal.aborted) return;
          // Fehler eines Produkts (Worker, ungültige Kerzen) stoppt die anderen nicht; der alte Stand bleibt, die Zeile gilt als unvollständig
          console.error(`Favorites scan failed for ${symbol}`, err);
          gap = 'error';
        }
        // Bis hierher kann der Durchgang abgebrochen worden sein (Kontowechsel): dann nichts mehr schreiben
        if (signal.aborted) return;
        // Nach einem Fehler gilt der Takt nicht als erledigt: der nächste Prüfschritt (30 s) versucht es erneut
        const at = gap === 'error' ? (store.getState().doneAt[symbol] ?? 0) : slot;
        store.getState().put(accountId, symbol, formed, at, gap);
        post({ type: 'put', accountId, symbol, formed, at, gap });
        // 1218-A1: an alarm product is searched by this run; its four timeframes count as searched (the favorites panel and the chart show it)
        if (gap === null) useManualScanStore.getState().finish(manualSymbolKey(accountId, symbol), MANUAL_TFS, at);
        // FRM-77: ein Emir, den der Nutzer an diesem Produkt gekennzeichnet hat, füllt sich auch aus der Favoriten- und Alarm-Suche (nur mit gelesenen Kennzeichen)
        if (gap === null) {
          void useEnteredTradesStore.getState().fillFromHits(symbol, hits);
          useEnteredMt5Store.getState().offerHits(symbol, hits); // FRM-79: Kandidaten für den MT5-Abgleich
        }
        store.getState().setProgress(accountId, { done: i + 1, total: todo.length });
        // Oberfläche zwischen zwei Produkten freigeben
        await sleep(0, signal);
      }
      store.getState().addMs(accountId, Math.round(spent.ms), true);
      store.getState().setProgress(accountId, null);
    }
    await sleep(CHECK_MS, signal);
  }
}

/** Konto-Teil eines Alarm-Schlüssels `${konto}|${symbol}` → Symbole dieses Kontos */
const symbolsOf = (accountId: string, scopes: readonly string[]) => scopes.filter((x) => x.startsWith(`${accountId}|`)).map((x) => x.slice(accountId.length + 1));

/**
 * Suche für den Alarm (FRM-30), ohne Oberfläche. Im Layout, damit sie unabhängig von der Seite läuft.
 * Seit 1218-A1 sucht sie nur die Alarm-Produkte (Glocke, oder „Alle Favoriten“ in der Alarm-Tabelle); die übrigen Favoriten sucht der Nutzer von Hand.
 * Der Alarm gilt für die Glocken-Produkte und, bei
 * „Alle Favoriten“, für die Favoriten. Es sucht nur ein Tab (Web Lock); die anderen Tabs bekommen die Ergebnisse
 * über einen BroadcastChannel. Seit FRM-84 vergleicht und meldet nur der Worker; die Meldungen kommen über `FormationAlarmFeed`. Ohne gewähltes Konto oder ohne Produkt ruht die Suche.
 */
export default function FormationScanRunner() {
  const router = useRouter();
  const selected = useAccountStore((s) => s.selectedAccount);
  // Ohne gewähltes Konto gilt das zuletzt gewählte (nur für den Alarm; die Kontowahl der Seiten bleibt leer)
  const resolved = useAlarmAccount();
  const accountId = resolved.state === 'ok' ? resolved.accountId : null;
  const { fetchAccounts } = useAccounts();
  useEffect(() => {
    const current = snapshot();
    if (selected && current.account !== selected) save({ ...current, account: selected });
  }, [selected]);
  // Ein gemerktes Konto wird erst gesucht, wenn es in der Kontoliste steht (gelöscht oder fremd: der Worker liefert dann 404)
  const needsList = resolved.state === 'checking';
  useEffect(() => {
    if (!needsList) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      await fetchAccounts();
      if (!stopped) timer = setTimeout(load, ACCOUNTS_RETRY_MS);
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [needsList, fetchAccounts]);
  // Ein anderer Tab kann das Konto gerade angelegt und gemerkt haben: fehlt es in der Liste, wird sie einmal je Konto neu geladen
  const missingId = resolved.state === 'gone' ? resolved.accountId : null;
  useEffect(() => {
    if (missingId) void fetchAccounts();
  }, [missingId, fetchAccounts]);
  useFavoritesLoader(accountId);
  // Die Grundlage der Formationen (Trend-Einstellungen) liegt im Browser-Speicher; die Seite /chart liest sie sonst allein
  useEffect(() => { useAnalysisPrefsStore.persist.rehydrate(); }, []);
  // Ein anderer Tab hat den Trendpfad geändert: dieser Tab liest die Einstellung neu, sonst sucht der Tab mit dem Lock weiter auf dem alten Pfad
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === ANALYSIS_PREFS_KEY) void useAnalysisPrefsStore.persist.rehydrate();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const favorites = useFavorites(accountId);
  const clock = useBrokerClock(accountId);
  const stored = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const offsetSec = clock.clock?.reliable ? clock.clock.offset_sec : null;
  const favoritesKey = favorites.symbols.join('|');
  const bellKey = accountId ? symbolsOf(accountId, stored.enabled).sort().join('|') : '';
  // Bevor die Felder des Benutzers (auch die Zeilen) aus dem Worker da sind, sucht und meldet der Alarm nicht (USR-15)
  const alarmActive = stored.active && stored.personalLoaded;
  const favoritesAlarm = accountId !== null && stored.favoritesEnabled.includes(accountId);
  // Aus Schlüsseln abgeleitet, damit eine neue Liste mit gleichem Inhalt die Suche nicht neu startet
  const { symbols, keepSymbols } = useMemo(() => {
    const favorite = favoritesKey ? favoritesKey.split('|') : [];
    const bells = bellKey ? bellKey.split('|') : [];
    const alarm = alarmActive ? [...new Set([...(favoritesAlarm ? favorite : []), ...bells])] : [];
    // 1218-A1: the run searches only the alarm products (the bell, or "Alle Favoriten" in the alarm table). The other favorites are searched by hand (favorites panel, chart);
    // their results stay in the store (`keepSymbols`)
    return { symbols: alarm, keepSymbols: [...new Set([...favorite, ...(alarmActive ? bells : [])])] };
  }, [favoritesKey, bellKey, favoritesAlarm, alarmActive]);
  // Die Trend-Einstellungen ändern Linie und Treffer: ein Wechsel startet die Suche neu (Dependency des Laufs unten)
  const trendKey = useAnalysisPrefsStore((s) => `${trendFingerprint(s.trend)}${rulesKeySuffix(s.formationRules)}`);
  const searchedTrend = useRef<string | null>(null);
  // Vor dem ersten Lesen der persönlichen Einstellungen (/me/prefs) ist der Alarm-Schlüssel leer: eine früher gestartete Suche bricht ab,
  // sobald sie kommen, und lädt die vier Zeiteinheiten neu (1116-A35, FRM-30). Darum wartet die Suche, bis das Lesen einmal fertig ist
  // (auch gescheitert, ohne Verbindung oder 404 beim alten Worker). Startet das Lesen nie (z. B. /auth/me scheitert), sucht sie nach PREFS_WAIT_MS trotzdem
  const prefsSettled = useUserPrefsStore((s) => s.settled);
  const [prefsWaitOver, setPrefsWaitOver] = useState(false);
  useEffect(() => {
    if (prefsSettled) return;
    const timer = setTimeout(() => setPrefsWaitOver(true), PREFS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [prefsSettled]);
  const active = accountId !== null && favorites.ready && !clock.loading && (prefsSettled || prefsWaitOver);

  useEffect(() => {
    const store = useFavoritesScanStore.getState();
    if (store.accountId !== accountId) store.reset(accountId);
  }, [accountId]);

  useEffect(() => {
    if (accountId && favorites.ready) useFavoritesScanStore.getState().prune(keepSymbols);
  }, [accountId, favorites.ready, keepSymbols]);

  // Klick auf eine Systemmeldung: der Service Worker fokussiert das Fenster und schickt die Adresse
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const onMessage = (event: MessageEvent<{ type?: string; url?: string }>) => {
      if (event.data?.type === 'formation-alarm-open' && typeof event.data.url === 'string') router.push(event.data.url);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [router]);

  useEffect(() => {
    if (!active || !accountId || symbols.length === 0) return;
    // Anderer Trendpfad als beim letzten Lauf: alles neu suchen (den gemerkten Stand des alten Pfads verwirft der Worker selbst)
    if (searchedTrend.current !== null && searchedTrend.current !== trendKey) {
      useFavoritesScanStore.getState().invalidate(accountId);
    }
    searchedTrend.current = trendKey;
    const controller = new AbortController();
    let holding = false;
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
    const post = (m: Message) => channel?.postMessage(m);
    if (channel) {
      channel.onmessage = (e: MessageEvent<Message>) => {
        const m = e.data;
        const store = useFavoritesScanStore.getState();
        if (m.accountId !== accountId) return;
        if (m.type === 'put' && !holding) store.put(accountId, m.symbol, m.formed, m.at, m.gap);
        if (m.type === 'hello' && holding) {
          const { results, gaps, doneAt, lastRunAt } = store;
          post({ type: 'snapshot', accountId, results, gaps, doneAt, lastRunAt });
        }
        if (m.type === 'snapshot' && !holding) store.applySnapshot(accountId, { results: m.results, gaps: m.gaps, doneAt: m.doneAt, lastRunAt: m.lastRunAt });
      };
      post({ type: 'hello', accountId });
    }
    // Der Kanal bleibt offen, bis auch ein abgebrochener Durchlauf beendet ist
    let finished: Promise<void> = Promise.resolve();
    const run = () => {
      finished = (async () => {
        holding = true;
        try {
          await scanLoop(accountId, symbols, offsetSec, controller.signal, post);
        } finally {
          holding = false;
        }
      })();
      return finished;
    };
    if (typeof navigator !== 'undefined' && navigator.locks) {
      // Wartet, bis der Tab mit dem Lock schließt; Abbrechen während des Wartens wirft AbortError
      navigator.locks.request(`${LOCK_NAME}:${accountId}`, { signal: controller.signal }, run).catch((err) => {
        if (!isAbortError(err)) console.error('Favorites scan lock failed', err);
      });
    } else {
      void run();
    }
    return () => {
      controller.abort();
      void finished.finally(() => channel?.close());
    };
  }, [active, accountId, symbols, offsetSec, trendKey]);

  return null;
}
