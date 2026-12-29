'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError } from '@/lib/apiError';
import { ratesWindow, TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { runBackwardScan, type BackwardDeps, type BackwardProgress, type BackwardResult } from '@/lib/formation/backwardScan';
import { gapKey, gapRetry } from '@/lib/formation/gapRetry';
import { HISTORY_FORMS } from '@/lib/formation/history';
import { setKeyOf, type HistorySettings } from '@/lib/formation/historyView';
import { openToCheck, runOutcomeCheck } from '@/lib/formation/openOutcomes';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { formationHistoryApi } from '@/services/formationHistoryApi';
import { loadAll } from '@/hooks/useMarketRates';
import { asRecord, scanInWorker, scanSymbol } from '@/hooks/formationScanSymbol';
import { CHANNEL_NAME, LOCK_NAME, readHistorySet } from '@/hooks/useFormationHistorySync';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';

export interface BackwardScanStart {
  accountId: string;
  symbols: readonly string[];
  settings: HistorySettings;
  /** Aralık başı (MT5 saniyesi) */
  rangeStart: number;
  /** Aralık sonu (MT5 saniyesi): daha yeni işaretli boşluk yeniden taranmaz */
  rangeEnd: number;
  offsetSec: number | null;
  /** Sonucu hesaplanacak kayıtların anahtarları (1213-A1.4.4): ürün taramasından sonra, hâlâ açık olanlar */
  open?: readonly string[];
  /** Her biten parçadan ve ürün sonundan sonra (kayıtlar yazıldı): görünümler yeni satırları okuyabilir */
  onWritten?: () => void;
}

export interface BackwardScanState {
  running: boolean;
  progress: BackwardProgress | null;
  result: BackwardResult | null;
  /** Çalışmayı bitiremeyen hata (worker'a ulaşılamadı vb.) */
  error: boolean;
  /** Bu çalışmada biten parça sayısı ve toplam süreleri (ms): kalan süre tahmini gerçek değerlerle güncellenir */
  chunksDone: number;
  chunkMsTotal: number;
}

const IDLE: BackwardScanState = { running: false, progress: null, result: null, error: false, chunksDone: 0, chunkMsTotal: 0 };

/**
 * Geriye tarama (1208-B1 adım 4, BKT-37): seçilen ürünlerin formasyon geçmişini `rangeStart`'a kadar uzatır (`runBackwardScan`: ürün başına bugünkü ileri tarama,
 * sonra 30 günlük parçalar, parça başına bir yazım). Yalnız `start` ile çalışır; Geçmiş penceresi bu kancayı kullanmaz ve davranışı değişmez.
 * Hesap başına aynı Web Lock'u (`grid-formation-history`) alır: ileri tarama ve geriye tarama aynı anda koşmaz. İlerleme yalnız bu kancanın durumundadır
 * (`useFormationHistoryStore.progress` Geçmiş penceresine aittir ve değişmez). `cancel` parça sınırında durdurur; yazılan parçalar kalır, sonraki başlatma
 * kayıtlı `scanned_from`'dan sürer.
 */
export function useFormationBackwardScan(): BackwardScanState & { start: (p: BackwardScanStart) => void; cancel: () => void; stopping: () => boolean } {
  const [state, setState] = useState<BackwardScanState>(IDLE);
  const controller = useRef<AbortController | null>(null);

  const cancel = useCallback(() => controller.current?.abort(), []);
  /** Durdurulmuş ama parçasını henüz bitirmemiş çalışma */
  const stopping = useCallback(() => controller.current?.signal.aborted ?? false, []);
  // Sayfadan çıkınca durdur: parça sınırında biter
  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback((p: BackwardScanStart) => {
    if (controller.current && !controller.current.signal.aborted && state.running) return;
    // 1208-A8 P2: ohne gelesene Einstellungen (formation_rules) kein Lauf: die Regeln im Auftrag wären nur die Voreinstellung
    if (!useUserPrefsStore.getState().settled) return;
    const ctl = new AbortController();
    controller.current = ctl;
    const { signal } = ctl;
    // 1213-A1.2.3: durdurulan eski çalışma sonradan biterken yeni çalışmanın durumunu ezmesin
    const update = (next: (s: BackwardScanState) => BackwardScanState) => {
      if (controller.current === ctl) setState(next);
    };
    setState({ ...IDLE, running: true });
    const setKey = setKeyOf(p.settings);
    const { accountId } = p;

    const run = async () => {
      let worker: Worker | null = null;
      try {
        try {
          worker = new Worker(new URL('../lib/formation/historyScan.worker.ts', import.meta.url));
        } catch {
          worker = null;
        }
        let id = 0;
        const got = await readHistorySet(accountId, setKey, signal);
        const now = p.offsetSec !== null ? brokerNow(p.offsetSec) : Date.now() / 1000;
        const end = dayStart(brokerToday(p.offsetSec ?? 0)) + DAY_SEC;
        const deps: BackwardDeps = {
          loadCandles: async (symbol, tf, from, to, sig) => {
            const win = ratesWindow(from, to, TIMEFRAME_SEC[tf]);
            return loadAll(accountId, { symbol, timeframe: tf, from: win.from, to: win.to, clean: true }, sig);
          },
          scan: (request) => scanInWorker(worker, request),
          sync: (body, sig) => formationHistoryApi.sync(accountId, body, sig),
          forward: (symbol, cursors, sig) =>
            scanSymbol({
              accountId, symbol, settings: p.settings, setKey, cursors, open: got.trades.filter((t) => t.symbol === symbol && !t.ended).map(asRecord),
              offsetSec: p.offsetSec, signal: sig, worker, id: -(++id),
            }),
        };
        const scanned = await runBackwardScan({
          symbols: p.symbols, settings: p.settings, setKey, cursors: got.cursors, rangeStart: p.rangeStart, rangeEnd: p.rangeEnd, now, end, forms: HISTORY_FORMS, signal, deps,
          gaps: {
            waits: (symbol, from) => gapRetry.waits(gapKey(accountId, setKey, symbol), from, now),
            note: (symbol, from) => gapRetry.note(gapKey(accountId, setKey, symbol), from, now),
          },
          onProgress: (progress) => {
            update((s) => ({
              ...s,
              progress,
              chunksDone: s.chunksDone + (progress.phase === 'chunk' ? 1 : 0),
              chunkMsTotal: s.chunkMsTotal + (progress.phase === 'chunk' ? (progress.chunkMs ?? 0) : 0),
            }));
            if (progress.phase === 'chunk' || progress.phase === 'symbol-done') p.onWritten?.();
          },
        });
        let result = scanned;
        const keys = new Set(p.open);
        // "Durdur" son parçada basılmışsa motor iptal demez: sonuç hesabı başlamaz, "Durduruldu" görünür
        if (keys.size > 0 && signal.aborted) result = { ...scanned, cancelled: true };
        else if (keys.size > 0 && !scanned.cancelled) {
          // Ürün taraması bir kısmını hesaplamış olabilir: güncel kayıttan yalnız hâlâ eskimiş olanlar
          const fresh = await readHistorySet(accountId, setKey, signal);
          const records = openToCheck(fresh.trades.filter((t) => keys.has(t.key)), fresh.trades.map((t) => t.symbol), -Infinity, Infinity, now);
          const outcome = await runOutcomeCheck({
            records, settings: p.settings, setKey, cursors: fresh.cursors, now, end, signal, deps,
            onSymbol: (symbol, symbolIndex, symbolCount, done) => {
              update((s) => ({ ...s, progress: { symbol, symbolIndex, symbolCount, phase: done ? 'symbol-done' : 'outcome', chunkIndex: 0, chunkCount: 0, chunkMs: null } }));
              if (done) p.onWritten?.();
            },
          });
          const failed = new Map(scanned.failed.map((f) => [f.symbol, f]));
          for (const symbol of outcome.failed) if (!failed.has(symbol)) failed.set(symbol, { symbol, reason: 'error' });
          result = { ...scanned, cancelled: outcome.cancelled, cursors: outcome.cursors, checked: outcome.checked, failed: [...failed.values()] };
        }
        // Tarayıcı kopyasını ve öteki sekmeleri yenile (iptalde de: yazılan parçalar görünsün)
        await readHistorySet(accountId, setKey, new AbortController().signal).catch(() => undefined);
        if (typeof BroadcastChannel !== 'undefined') {
          const channel = new BroadcastChannel(CHANNEL_NAME);
          channel.postMessage({ type: 'synced', accountId, setKey });
          channel.close();
        }
        update((s) => ({ ...s, running: false, progress: null, result, error: false }));
      } catch (err) {
        const stopped = isAbortError(err) || signal.aborted;
        if (!stopped) console.error('Formation backward scan unreachable', err);
        // Kayıt okunurken "Durdur": sessizce kaybolmasın
        update((s) => ({ ...s, running: false, progress: null, result: stopped ? { cancelled: true, failed: [], chunksDone: s.chunksDone, cursors: [] } : null, error: !stopped }));
      } finally {
        worker?.terminate();
      }
    };

    if (typeof navigator !== 'undefined' && navigator.locks) {
      navigator.locks.request(`${LOCK_NAME}:${accountId}`, { signal }, run).catch((err) => {
        if (!isAbortError(err)) console.error('Formation history lock failed', err);
        update((s) => (s.running ? { ...s, running: false } : s));
      });
    } else {
      void run();
    }
  }, [state.running]);

  return { ...state, start, cancel, stopping };
}
