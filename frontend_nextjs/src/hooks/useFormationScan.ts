'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { t } from '@/i18n';
import { runningBar, type Bar, type MissingRange } from '@/lib/analysis/candles';
import type { ContextInput } from '@/lib/formation/context';
import type { ContextTimeframe } from '@/lib/formation/params';
import { formationRequests } from '@/lib/formation/requests';
import { splitDaily } from '@/lib/formation/weekly';
import { scanTime, type ScanHit } from '@/lib/formation/scan';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import { runScan, type ScanAtr, type ScanRequest, type ScanResponse } from '@/lib/formation/scanRun';
import { recallScan, rememberScan, scanMemoryKey, scanTrendKey, subscribeScanMemory } from '@/lib/formation/scanMemory';
import { scanSignature } from '@/lib/formation/scanKey';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';
import { pastDayEnd, pastRequestEnd } from '@/lib/formation/asOf';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { useMarketRates } from '@/hooks/useMarketRates';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';

export interface FormationScan {
  loading: boolean;
  error: string | null;
  hits: ScanHit[];
  /** Letzte ATR je Zeiteinheit zum Suchzeitpunkt (aus dem Kontext der Suche; der Kontext selbst bleibt im Worker) */
  atr: ScanAtr;
  /** Zeitpunkt der Suche (MT5-Sekunden): Anfang der laufenden M15-Kerze */
  scanAt: number | null;
  lastBar: number | null;
  /** Rechenzeit der letzten Suche in Millisekunden */
  scanMs: number | null;
  /** Wie oft die Suche dieser Seite gerechnet hat (nur zur Beobachtung in Tests: ein Entwurf darf sie nicht erhöhen) */
  scanRuns: number;
  /** Die Kerzen aller fünf Zeiteinheiten (Kontext plus M5) sind da (auch die laufende Kerze); die Suche selbst kann noch rechnen (nur zur Beobachtung in Tests, 1206-A16 C) */
  ratesReady: boolean;
  digits: number | null;
  /** Laufende Kerze je Zeiteinheit mit dem gemeinsamen Preis, nur zur Anzeige (null: keine) */
  running: Record<ContextTimeframe, Bar | null>;
  /** Mindestens eine Zeiteinheit hat fehlende Kerzen im geladenen Bereich (Datenlücke, ANA-04); die Seite zeigt im Vergangenheits-Stand einen Hinweis */
  hasGaps: boolean;
  /** Treffer, ATR und Zeitpunkt kommen aus dem Gedächtnis des Tabs (1216-A2.3); die eigene Suche läuft noch oder hat noch nicht begonnen */
  fromMemory: boolean;
  /** 1218-A1: die höchste Anforderung (`trigger`), die für dieses Produkt fertig gesucht wurde (Ergebnis oder Fehler); 0 = keine */
  settledTrigger: number;
}

interface Settled {
  key: string;
  hits: ScanHit[];
  atr: ScanAtr;
  failed: boolean;
  scanAt: number;
  scanMs: number;
  runs: number;
}

/** Stable empty values: a new `[]` or `{}` on every render would change the memo inputs of the page while no search has run */
const NO_HITS: ScanHit[] = [];
const NO_ATR: ScanAtr = {};

const tfData = (data: { bars: Bar[]; liveFrom: number | null } | null) => ({ bars: data?.bars ?? [], liveFrom: data?.liveFrom ?? null });

/**
 * Lädt D1/H4/H1/M15 und M5 (nur tiefere Zeiteinheit von M15) des Symbols (jeweils mit dem 60-s-Nachladen von useMarketRates) und sucht alle Formationen
 * auf allen Zeiteinheiten. Die Suche läuft neu, sobald sich die geschlossenen Daten einer Zeiteinheit ändern
 * (scanSignature; jede Zeiteinheit lädt mit eigenem Takt, eine höhere kann nach M15 kommen), und bei Wechsel
 * von Konto oder Symbol; zwischen zwei Kerzen ändert sich nichts Geschlossenes.
 */
export function useFormationScan(
  accountId: string | null,
  symbol: string | null,
  offsetSec: number | null,
  clockReady: boolean,
  /** Suche zu einem Zeitpunkt in der Vergangenheit (MT5-Sekunden, auf 15 min gerundet, aus resolveAsOf); null = live */
  pastAt: number | null = null,
  /** 1114-A1.4: ohne Freigabe (Antwort „Evet“ oder Favorit) und ohne die eigenen Kerzen des Charts gehen keine Suchanfragen los */
  enabled = true,
  /** 1216-A2.3: die Suche ist für das Produkt freigegeben (auch wenn die Kerzen des Charts noch fehlen): ein gemerktes Ergebnis darf schon stehen */
  allowed = enabled,
  /** 1218-A1: Zähler der Anforderungen „suche dieses Produkt“ (von Hand). Die Suche läuft nur nach einer neuen Anforderung, nicht mehr von selbst bei jeder neuen Kerze; 0 = keine */
  trigger = 0,
): FormationScan {
  const prefsSettled = useUserPrefsStore((st) => st.settled);
  const nowSec = useCallback(() => (offsetSec !== null ? brokerNow(offsetSec) : Date.now() / 1000), [offsetSec]);
  const dayEnd = pastAt !== null ? pastDayEnd(pastAt) : dayStart(brokerToday(offsetSec ?? 0)) + DAY_SEC;
  const to = pastAt !== null ? pastRequestEnd(pastAt) : dayEnd;
  const requests = useMemo(() => {
    // Vor dem ersten Lesen der persönlichen Einstellungen (formation_rules) keine Suche: sonst liefe sie mit der Voreinstellung und gäbe einen Treffer, der gleich verfällt (1208-A8 P2)
    if (!enabled || !accountId || !symbol || !clockReady || !prefsSettled) return null;
    return formationRequests(accountId, symbol, to);
  }, [enabled, accountId, symbol, clockReady, to, prefsSettled]);
  const d1 = useMarketRates(requests?.D1 ?? null, nowSec);
  const h4 = useMarketRates(requests?.H4 ?? null, nowSec);
  const h1 = useMarketRates(requests?.H1 ?? null, nowSec);
  const m15 = useMarketRates(requests?.M15 ?? null, nowSec);
  // M5 nur als tiefere Zeiteinheit von M15 (1208-A6.3.3): keine Suche auf M5
  const m5 = useMarketRates(requests?.M5 ?? null, nowSec);
  const ready = requests !== null;
  // Grundlage der Formationen (Trend-Einstellungen im Chart); ein Wechsel löst eine neue Suche aus
  const trend = useAnalysisPrefsStore((st) => st.trend);
  const rules = useAnalysisPrefsStore((st) => st.formationRules);
  const trendKey = scanTrendKey(trend, rules);
  useEffect(() => { useAnalysisPrefsStore.persist.rehydrate(); }, []);

  const loadError = d1.error ?? h4.error ?? h1.error ?? m15.error ?? m5.error;
  const allLoaded = Boolean(d1.data && h4.data && h1.data && m15.data && m5.data && m15.data.bars.length > 0);

  const lastM15 = m15.data?.bars[m15.data.bars.length - 1];
  const liveAt = lastM15 && m15.data ? scanTime(lastM15.time, m15.data.liveFrom === lastM15.time) : null;
  // Nie hinter die laufende Kerze: ohne verlässliche Brokeruhr könnte pastAt in der Zukunft liegen (vorläufige Werte)
  const at = pastAt !== null && liveAt !== null ? Math.min(pastAt, liveAt) : (pastAt ?? liveAt);
  const signature = allLoaded && at !== null
    ? scanSignature({ D1: tfData(d1.data), H4: tfData(h4.data), H1: tfData(h1.data), M15: tfData(m15.data), M5: tfData(m5.data) }, at)
    : null;
  // Ein neuer fehlender Bereich trennt Fraktal-Nachbarn: auch ohne neue Kerze neu suchen
  const gaps = [d1, h4, h1, m15, m5].map((r) => r.data?.missing.map((m) => `${m.from}-${m.to}`).join(';') ?? '').join(',');
  const key = signature !== null ? `${accountId}|${symbol}|${at}|${trendKey}|${signature}|${gaps}` : null;
  // 1216-A2.3: das letzte Ergebnis dieses Produkts im Tab (eigene Suche oder Favoritensuche); es steht, bis die eigene Suche fertig ist
  const memoryKey = accountId && symbol ? scanMemoryKey(accountId, symbol, pastAt, trendKey) : null;
  // Live gilt nur ein Ergebnis, das im laufenden oder vorigen 15-Minuten-Fenster gemerkt wurde (recallFreshScan; die Favoritensuche merkt jedes Fenster
  // neu): ein Stand von vor Stunden zeigte einige Sekunden lang ein altes Bild. Ein Stand in der Vergangenheit altert nicht
  // 1218-A1: ein Ergebnis bleibt stehen, auch wenn seitdem eine Kerze schloss; die Seite zeichnet es dann als „eski“ (Marke je Zeiteinheit)
  const remembered = useSyncExternalStore(subscribeScanMemory, () => (memoryKey ? recallScan(memoryKey) : null), () => null);
  const memo = allowed && clockReady && prefsSettled ? remembered : null;

  // Neuester Stand der Kerzen für die Suche, ohne sie bei jedem Nachladen neu zu starten
  const latest = useRef<ContextInput>({});
  // Nachkommastellen zum Merken des Ergebnisses (1216-A2.3)
  const digitsRef = useRef<number | null>(null);
  useEffect(() => {
    digitsRef.current = m15.data?.digits ?? null;
    const input = (d: { bars: Bar[]; missing: MissingRange[] } | null) => ({ bars: d?.bars ?? [], missing: d?.missing ?? [] });
    const daily = splitDaily(d1.data?.bars ?? [], d1.data?.missing ?? []);
    latest.current = { D1: daily.d1, W1: daily.w1, H4: input(h4.data), H1: input(h1.data), M15: input(m15.data), M5: input(m5.data) };
  });

  const [settled, setSettled] = useState<Settled | null>(null);
  // Je Gedächtnisschlüssel die letzte Anforderung, die gesucht wurde
  const [executed, setExecuted] = useState<Record<string, number>>({});
  const worker = useRef<Worker | null>(null);
  const requestId = useRef(0);
  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);
  useEffect(() => {
    if (!key || at === null || !memoryKey || trigger === 0 || (executed[memoryKey] ?? 0) >= trigger) return;
    const request: ScanRequest = { id: ++requestId.current, symbol: symbol as string, input: latest.current, at, trend, entryRule: entryRuleOn(), rules };
    let cancelled = false;
    const settle = (res: ScanResponse) => {
      if (cancelled) return;
      setExecuted((prev) => ({ ...prev, [memoryKey]: trigger }));
      setSettled((prev) => ({ key, hits: res.ok ? res.hits : [], atr: res.ok ? res.atr : {}, failed: !res.ok, scanAt: at, scanMs: res.ms, runs: (prev?.runs ?? 0) + 1 }));
      if (res.ok && memoryKey) rememberScan(memoryKey, { hits: res.hits, atr: res.atr, scanAt: at, scanMs: res.ms, digits: digitsRef.current, savedAt: Date.now() / 1000 });
    };
    // Die Rechnung läuft im Web Worker (1114-A1.5); ohne Worker (alte Umgebung) nach dem nächsten Anstrich im Hauptthread
    let instance: Worker | null = null;
    try {
      instance = worker.current ??= new Worker(new URL('../lib/formation/scan.worker.ts', import.meta.url));
    } catch {
      instance = null;
    }
    if (!instance) {
      const timer = setTimeout(() => settle(runScan(request)), 0);
      return () => { cancelled = true; clearTimeout(timer); };
    }
    const onMessage = (event: MessageEvent<ScanResponse>) => {
      if (event.data.id === request.id) settle(event.data);
    };
    const onError = () => settle({ id: request.id, ok: false, ms: 0 });
    instance.addEventListener('message', onMessage);
    instance.addEventListener('error', onError);
    instance.postMessage(request);
    return () => {
      cancelled = true;
      instance.removeEventListener('message', onMessage);
      instance.removeEventListener('error', onError);
    };
  }, [key, at, symbol, trend, rules, memoryKey, trigger, executed]);

  // Gemeinsamer Preis: Schluss der laufenden M15-Kerze, so zeigen alle Zeiteinheiten denselben aktuellen Preis
  const price = pastAt === null && lastM15 && lastM15.time === m15.data?.liveFrom ? lastM15.close : null;
  const running = useMemo<Record<ContextTimeframe, Bar | null>>(() => ({
    D1: runningBar(d1.data, price),
    H4: runningBar(h4.data, price),
    H1: runningBar(h1.data, price),
    M15: runningBar(m15.data, price),
  }), [d1.data, h4.data, h1.data, m15.data, price]);

  const current = settled && settled.key === key ? settled : null;
  // Angefordert und noch nicht fertig
  const pending = memoryKey !== null && trigger > 0 && (executed[memoryKey] ?? 0) < trigger;
  // Ohne eigenes Ergebnis für diese Kerzen: das gemerkte (gleiches Produkt, gleicher Zeitpunkt, gleicher Trend-/Regelstand)
  const shown = current ?? memo;
  // Ein Stand vor der ersten M15-Kerze des Verlaufs: nichts zu suchen, die Seite zeigt den Lückenhinweis statt ewig zu laden (A13.6.5)
  const beforeHistory = pastAt !== null && m15.data !== null && m15.data.bars.length === 0;
  // Bei jedem Render übersetzt, damit ein Sprachwechsel die stehende Meldung mitnimmt
  const scanError = current?.failed ? t('formation.scan.badData') : null;
  return {
    loading: pending && ready && !loadError && !shown && !beforeHistory,
    error: loadError ?? scanError,
    hits: shown?.hits ?? NO_HITS,
    atr: shown?.atr ?? NO_ATR,
    scanAt: shown?.scanAt ?? null,
    /** Open time of the newest M15 candle that is loaded now (1219-A3.1: tells the manual search whether a candle closed after the result) */
    lastBar: lastM15?.time ?? null,
    scanMs: shown?.scanMs ?? null,
    scanRuns: settled?.runs ?? 0,
    ratesReady: allLoaded,
    digits: m15.data?.digits ?? memo?.digits ?? null,
    running,
    hasGaps: beforeHistory || gaps.replace(/[,]/g, '') !== '',
    fromMemory: current === null && memo !== null,
    settledTrigger: memoryKey ? (executed[memoryKey] ?? 0) : 0,
  };
}
