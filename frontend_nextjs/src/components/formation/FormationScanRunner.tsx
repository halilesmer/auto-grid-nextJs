'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import { useAccounts } from '@/components/account/hooks/useAccounts';
import { useAlarmAccount } from '@/hooks/useAlarmAccount';
import { loadAll } from '@/hooks/useMarketRates';
import { useBrokerClock } from '@/hooks/useBrokerClock';
import { useFavorites, useFavoritesLoader } from '@/hooks/useFavorites';
import { isAbortError } from '@/lib/apiError';
import { ratesWindow, TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import { evaluateAlarm, type AlarmMemory, type AlarmNotice, type AlarmRule } from '@/lib/formation/alarm';
import { effectiveRule } from '@/lib/formation/alarmScope';
import { appendHistory, historyEntries } from '@/lib/formation/alarmHistory';
import { announce, batchOf } from '@/lib/formation/alarmNotify';
import { save, serverSnapshot, snapshot, subscribe } from '@/lib/formation/alarmStore';
import type { ContextInput } from '@/lib/formation/context';
import { CANDLE_TIMEFRAMES, LOWER_ONLY_TF } from '@/lib/formation/params';
import { formationRequests, gapInHistory } from '@/lib/formation/requests';
import { pruneTfCache, readTf, type TfCache } from '@/lib/formation/scanCadence';
import { trendFingerprint } from '@/lib/formation/trdPath';
import { rulesKeySuffix } from '@/lib/formation/rules';
import { splitDaily } from '@/lib/formation/weekly';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import { formedHits, scanTime, type FormedHit, type ScanHit } from '@/lib/formation/scan';
import { rememberScan, scanMemoryKey, scanTrendKey } from '@/lib/formation/scanMemory';
import { runScan } from '@/lib/formation/scanRun';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { useAccountStore } from '@/store/useAccountStore';
import { ANALYSIS_PREFS_KEY, useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useFavoritesScanStore, type ScanGap } from '@/store/useFavoritesScanStore';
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
  | { type: 'notices'; accountId: string; notices: AlarmNotice[]; sinceOpening: boolean }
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

/** Konten, deren erster Durchlauf nach dem Öffnen der App schon gemeldet hat: danach gibt es keine Sammelmeldung „seit dem letzten Öffnen“ mehr */
const reportedSinceOpening = new Set<string>();

/** Alarm-Produkte, die dieser Tab schon verglichen hat. Ein Tab, der den Lock mitten im Durchlauf übernimmt, vergleicht sie einmal neu, auch wenn `doneAt` sie schon als gesucht führt. */
const comparedHere = new Set<string>();

/** Alarm-Auswertung für ein Produkt: Stand vergleichen und merken. Ohne gemerkten Stand (Produkt neu im Alarm) merkt sie still. */
function compareAlarm(accountId: string, symbol: string, hits: readonly ScanHit[], pending: Record<string, AlarmMemory>, rule: AlarmRule | null): AlarmNotice[] {
  // Keine Zeile gilt für das Produkt (z. B. Zeile gerade entfernt): nichts vergleichen, der Stand bleibt
  if (!rule) return [];
  const scope = `${accountId}|${symbol}`;
  const current = snapshot();
  const known = pending[scope] ?? current.memory[scope];
  const result = evaluateAlarm(symbol, hits, known ?? {}, { events: rule.events, tfs: rule.tfs, forms: current.prefs.forms, channels: { system: rule.system, sound: rule.sound } }, known === undefined);
  // Der Stand wird erst mit der Meldung gespeichert (flushAlarm): schließt der Tab mitten im Durchlauf, wird nichts als gesehen gemerkt, das nie gemeldet wurde
  pending[scope] = result.memory;
  comparedHere.add(scope);
  return result.notices;
}

type TfRead = Awaited<ReturnType<typeof loadAll>>;

/** Gemerkte Antworten je (Konto, Produkt, Zeiteinheit): eine Zeiteinheit wird erst nach einer neuen Kerze neu gelesen (`scanCadence`). Je Tab; der Tab mit dem Lock liest, ein Tab, der den Lock übernimmt, liest einmal alles neu. */
const tfReads: TfCache<TfRead> = new Map();

/** Ein Produkt: fünf Zeiteinheiten laden (Kontext plus M5), suchen, gezählte Treffer behalten (gültig oder im Aufbau, `formedHits`). Rechenzeit geht in `spent`. */
async function scanSymbol(accountId: string, symbol: string, to: number, nowSec: number, signal: AbortSignal, spent: { ms: number }): Promise<{ formed: FormedHit[]; hits: ScanHit[]; gap: ScanGap | null }> {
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

interface AlarmRun {
  /** Produkte dieses Durchlaufs, für die der Alarm gilt (Favoriten bei „Alle Favoriten“ plus Glocken-Produkte) */
  symbols: ReadonlySet<string>;
  /** Die Produkte, für die der Alarm jetzt gilt (kann sich mitten im Durchlauf ändern, z. B. Glocke aus) */
  currentSymbols: () => ReadonlySet<string>;
  /** Die Zeile der Matrix, die für ein Produkt jetzt gilt (Favoriten- oder eigene Zeile, `effectiveRule`) */
  ruleOf: (symbol: string) => AlarmRule | null;
  navigate: (url: string) => void;
  /** Trendpfad, auf dem dieser Durchlauf vergleicht (`trendFingerprint`) */
  trendKey: string;
  /** Der Trendpfad jetzt: ein anderer als `trendKey` heißt, der Durchlauf ist überholt (Einstellung wurde mitten im Durchlauf angewendet) */
  currentTrendKey: () => string;
}

/**
 * Meldet die gesammelten Treffer eines Durchlaufs; der erste vollständige Durchlauf nach dem Öffnen fasst Verpasstes zusammen.
 * Ein abgebrochener Durchlauf (Kontowechsel, neue Uhr) zählt nicht als erster: sonst kämen die Treffer des nächsten einzeln.
 */
function flushAlarm(accountId: string, run: { notices: AlarmNotice[]; memory: Record<string, AlarmMemory>; completed: boolean }, alarm: AlarmRun, post: (m: Message) => void) {
  // Ein Durchlauf auf einem überholten Trendpfad meldet nichts und merkt nichts: sein Stand gehört zu Schlüsseln, die der neue Durchlauf gerade verworfen hat (R1-02)
  if (alarm.currentTrendKey() !== alarm.trendKey) return;
  const { completed } = run;
  // Ein Produkt, dessen Glocke seit dem Vergleich ausgeschaltet wurde, meldet nichts und behält keinen Stand
  const live = alarm.currentSymbols();
  const inAlarm = (symbol: string) => live.has(symbol);
  const notices = run.notices.filter((notice) => inAlarm(notice.symbol));
  const memory = Object.fromEntries(Object.entries(run.memory).filter(([scope]) => inAlarm(scope.slice(accountId.length + 1))));
  const sinceOpening = !reportedSinceOpening.has(accountId);
  if (completed) reportedSinceOpening.add(accountId);
  // Der Verlauf hält fest, was der Alarm meldet, unabhängig von Systemmeldung und Ton; ein Eintrag je Treffer, auch bei einer Sammelmeldung
  const entries = historyEntries(notices, Date.now(), batchOf(notices.length, sinceOpening));
  const remembers = Object.keys(memory).length > 0;
  if (remembers || entries.length > 0) {
    const current = snapshot();
    save({
      ...current,
      memory: remembers ? { ...current.memory, ...memory } : current.memory,
      history: entries.length > 0 ? { ...current.history, [accountId]: appendHistory(current.history[accountId] ?? [], entries) } : current.history,
    });
  }
  announce(accountId, notices, { sinceOpening, navigate: alarm.navigate });
  // Die anderen Tabs zeigen die Karte; Systemmeldung und Ton löst nur dieser Tab aus
  if (notices.length > 0) post({ type: 'notices', accountId, notices, sinceOpening });
}

async function scanLoop(accountId: string, symbols: string[], offsetSec: number | null, signal: AbortSignal, post: (m: Message) => void, alarm: AlarmRun) {
  const store = useFavoritesScanStore;
  while (!signal.aborted) {
    const nowSec = offsetSec !== null ? brokerNow(offsetSec) : Date.now() / 1000;
    const slot = Math.floor(nowSec / SLOT_SEC) * SLOT_SEC;
    pruneTfCache(tfReads, accountId, symbols);
    const to = dayStart(brokerToday(offsetSec ?? 0)) + DAY_SEC;
    // Ein Alarm-Produkt ohne gemerkten Stand (gerade eingeschaltet) oder von diesem Tab noch nie verglichen (Lock übernommen) wird gleich verglichen, nicht erst mit der nächsten Kerze
    const needsCompare = (s: string) => {
      const scope = `${accountId}|${s}`;
      return alarm.symbols.has(s) && !store.getState().gaps[s] && (snapshot().memory[scope] === undefined || !comparedHere.has(scope));
    };
    const todo = symbols.filter((s) => store.getState().doneAt[s] !== slot || needsCompare(s));
    if (todo.length === 0) {
      // Ein abgebrochener Durchgang kann eine Anzeige hinterlassen haben
      store.getState().setProgress(accountId, null);
      // Alles ist schon gesucht (z. B. nach Übernahme des Locks): der Durchlauf nach dem Öffnen war damit der erste
      reportedSinceOpening.add(accountId);
    } else {
      const spent = { ms: 0 };
      const run = { notices: [] as AlarmNotice[], memory: {} as Record<string, AlarmMemory>, completed: false };
      store.getState().setProgress(accountId, { done: 0, total: todo.length });
      try {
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
          // FRM-77: ein Emir, den der Nutzer an diesem Produkt gekennzeichnet hat, füllt sich auch aus der Favoriten- und Alarm-Suche (nur mit gelesenen Kennzeichen)
          if (gap === null) {
            void useEnteredTradesStore.getState().fillFromHits(symbol, hits);
            useEnteredMt5Store.getState().offerHits(symbol, hits); // FRM-79: Kandidaten für den MT5-Abgleich
          }
          // Mit Lücke oder Fehler wird nicht verglichen: der gemerkte Stand bleibt, damit nichts verloren geht
          if (gap === null && alarm.symbols.has(symbol)) run.notices.push(...compareAlarm(accountId, symbol, hits, run.memory, alarm.ruleOf(symbol)));
          store.getState().setProgress(accountId, { done: i + 1, total: todo.length });
          // Oberfläche zwischen zwei Produkten freigeben
          await sleep(0, signal);
        }
        run.completed = true;
      } finally {
        // Auch ein abgebrochener Durchgang meldet, was er schon verglichen und gemerkt hat
        flushAlarm(accountId, run, alarm, post);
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
 * Suche über die Favoriten (FRM-29) und Alarm (FRM-30), ohne Oberfläche. Im Layout, damit beides unabhängig von der Seite läuft.
 * Gesucht werden die Favoriten und die Produkte mit eingeschalteter Glocke; der Alarm gilt für die Glocken-Produkte und, bei
 * „Alle Favoriten“, für die Favoriten. Es sucht und meldet nur ein Tab (Web Lock); die anderen Tabs bekommen die Ergebnisse
 * über einen BroadcastChannel. Ohne gewähltes Konto oder ohne Produkt ruht die Suche.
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
  const { symbols, alarmSymbols } = useMemo(() => {
    const favorite = favoritesKey ? favoritesKey.split('|') : [];
    const bells = bellKey ? bellKey.split('|') : [];
    // Ohne eingeschalteten Alarm sucht nur die Favoriten-Suche: ein Glocken-Produkt ohne Favorit wird dann nicht geladen (R1-06)
    return { symbols: [...new Set([...favorite, ...(alarmActive ? bells : [])])], alarmSymbols: alarmActive ? [...new Set([...(favoritesAlarm ? favorite : []), ...bells])] : [] };
  }, [favoritesKey, bellKey, favoritesAlarm, alarmActive]);
  const alarmKey = alarmSymbols.join('|');
  // Der Durchlauf liest die aktuellen Alarm-Produkte über diese Referenz, nicht die beim Start
  const alarmKeyRef = useRef(alarmKey);
  useEffect(() => {
    alarmKeyRef.current = alarmKey;
  }, [alarmKey]);
  // Die Favoriten, die der Vergleich für die Zeilen der Matrix braucht (liest der Durchlauf über die Referenz)
  const favoriteSymbolsRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    favoriteSymbolsRef.current = new Set(favorites.symbols);
  }, [favorites.symbols]);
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
    if (accountId && favorites.ready) useFavoritesScanStore.getState().prune(symbols);
  }, [accountId, favorites.ready, symbols]);

  // Der gemerkte Stand eines Produkts, das nicht mehr im Alarm ist, fällt weg: beim Wiedereinschalten wird er still neu gemerkt
  useEffect(() => {
    // Ohne die persönlichen Felder ist der Alarm-Schlüssel noch leer: der gemerkte Stand bliebe sonst nicht erhalten (USR-15)
    if (!accountId || !favorites.ready || !stored.personalLoaded) return;
    const current = snapshot();
    const keep = new Set(alarmKey ? alarmKey.split('|') : []);
    const stale = Object.keys(current.memory).filter((scope) => scope.startsWith(`${accountId}|`) && !keep.has(scope.slice(accountId.length + 1)));
    if (stale.length === 0) return;
    save({ ...current, memory: Object.fromEntries(Object.entries(current.memory).filter(([scope]) => !stale.includes(scope))) });
  }, [accountId, favorites.ready, alarmKey, stored.personalLoaded]);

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
    // Anderer Trendpfad als beim letzten Lauf: alles neu suchen. Der gemerkte Stand des alten Pfads fällt weg (die Treffer-Schlüssel tragen die Ankerzeiten des Pfads), der erste Vergleich merkt still.
    if (searchedTrend.current !== null && searchedTrend.current !== trendKey) {
      useFavoritesScanStore.getState().invalidate(accountId);
      for (const scope of [...comparedHere]) if (scope.startsWith(`${accountId}|`)) comparedHere.delete(scope);
      const current = snapshot();
      save({ ...current, memory: Object.fromEntries(Object.entries(current.memory).filter(([scope]) => !scope.startsWith(`${accountId}|`))) });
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
        if (m.type === 'notices' && !holding) announce(accountId, m.notices, { sinceOpening: m.sinceOpening, quiet: true, navigate: (url) => router.push(url) });
        if (m.type === 'snapshot' && !holding) store.applySnapshot(accountId, { results: m.results, gaps: m.gaps, doneAt: m.doneAt, lastRunAt: m.lastRunAt });
      };
      post({ type: 'hello', accountId });
    }
    const asSet = (key: string) => new Set(key ? key.split('|') : []);
    const alarm: AlarmRun = {
      symbols: asSet(alarmKey),
      currentSymbols: () => asSet(alarmKeyRef.current),
      ruleOf: (symbol) => {
        const now = snapshot();
        return effectiveRule(symbol, { accountId, own: now.enabled, rules: now.rules, favoritesEnabled: now.favoritesEnabled.includes(accountId), favoriteSymbols: favoriteSymbolsRef.current, prefs: now.prefs });
      },
      navigate: (url) => router.push(url),
      trendKey,
      currentTrendKey: () => { const s = useAnalysisPrefsStore.getState(); return `${trendFingerprint(s.trend)}${rulesKeySuffix(s.formationRules)}`; },
    };
    // Der Kanal bleibt offen, bis auch ein abgebrochener Durchlauf seine Meldungen verschickt hat (flushAlarm)
    let finished: Promise<void> = Promise.resolve();
    const run = () => {
      finished = (async () => {
        holding = true;
        try {
          await scanLoop(accountId, symbols, offsetSec, controller.signal, post, alarm);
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
  }, [active, accountId, symbols, alarmKey, offsetSec, trendKey, router]);

  return null;
}
