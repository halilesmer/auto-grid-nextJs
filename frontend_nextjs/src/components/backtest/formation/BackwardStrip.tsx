'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useFormationBackwardScan } from '@/hooks/useFormationBackwardScan';
import { useFormat } from '@/i18n';
import { BACKWARD_MAX_DAYS } from '@/lib/formation/backwardScan';
import { applyPlan, BACKWARD_LOAD_MS, durationParts, estimateMs, FRESH_SEC, remainingMs, stripState, type BackwardPlan } from '@/lib/formation/backwardStrip';
import { gapKey, gapRetry } from '@/lib/formation/gapRetry';
import { HISTORY_FORMS, type HistoryRecord } from '@/lib/formation/history';
import type { HistorySettings } from '@/lib/formation/historyView';
import { openToCheck } from '@/lib/formation/openOutcomes';
import { DAY_SEC, dayOf, formatDayInput } from '@/lib/serverTime';
import type { ApiCursor } from '@/services/formationHistoryApi';
import { useBtText } from './btText';

/** Bitti şeridinin görünme süresi (ms) */
const DONE_MS = 4000;
const box = 'flex flex-col gap-2 rounded-lg border px-4 py-3 text-sm';

/** Bu oturumda az önce taranan hesap+küme+ürün (ms): kapalı piyasada imleç ilerlemese de aynı tarama tekrar etmez (1213-A1.4.3) */
const checkedAt = new Map<string, number>();

/** Bir "Uygula" basışı: aralık hazır olunca bir kez işlenir */
export interface ScanRequest {
  id: number;
  accountId: string;
  /** Yalnız formasyon / zaman dilimi değişti (bilgi notunun metni) */
  filterOnly: boolean;
}

interface Props {
  accountId: string;
  symbols: readonly string[];
  settings: HistorySettings;
  setKey: string;
  cursors: readonly ApiCursor[];
  /** Kümenin kayıtları: sonucu bilinmeyenler "Uygula" ile hesaplanır (1213-A1.4.4); okunmadan null */
  records: ReadonlyMap<string, HistoryRecord> | null;
  /** Kayıt okundu, favoriler ve kişisel ayarlar hazır, adres uygulanan aralığı taşıyor */
  ready: boolean;
  /** Uygulanan aralık [from, to) (MT5 saniyesi); from null = tarih süzgeci "Tümü": 12 ay sınırına kadar */
  rangeFrom: number | null;
  rangeTo: number;
  /** Şimdi (MT5 saniyesi) */
  now: number;
  offsetSec: number | null;
  /** Son "Uygula"; null = henüz basılmadı (sayfa açılınca tarama yok, 1213-A1.2.2) */
  request: ScanRequest | null;
  /** Süzgeçlerden sonra sayılan işlem sayısı ("bitti" satırı) */
  tradeCount: number;
  /** Bir parça yazıldı: görünümler yeni satırları okur */
  onWritten: () => void;
}

/**
 * Tarama şeridi (1208-B1 adım 4, BKT-37; 1213-A1.3, BKT-39): süzgeç kartının altında, görünüm çubuğunun üstünde. "Uygula" ile eksik kalan kısım taranır;
 * eksik yoksa bilgi notu görünür. Durumlar: taranıyor (dönen gösterge), durduruldu, bitti, zaten taranmış; 12 aydan eski aralık için ayrıca uyarı.
 */
export function BackwardStrip({ accountId, symbols, settings, setKey, cursors, records, ready, rangeFrom, rangeTo, now, offsetSec, request, tradeCount, onWritten }: Props) {
  const { t } = useBtText();
  const fmt = useFormat();
  const scan = useFormationBackwardScan();
  // "Tümü": sınır zamanla ilerler, bu yüzden çalışmanın kimliği (`key`) bundan değil `rangeFrom`'dan kurulur
  const start = rangeFrom ?? now - BACKWARD_MAX_DAYS * DAY_SEC;
  // Çalışmanın kimliği: seçim değişince (hesap, kural, ürünler, aralık) eski çalışmanın sonucu yeni seçime ait sayılmaz ve çalışan tarama durur
  const key = `${accountId}|${setKey}|${symbols.join(',')}|${rangeFrom}|${rangeTo}`;
  /** İşaretli boşluk bu M15 mumunda denendi, mumlar hâlâ eksikti (1229-A1.1) */
  const gapWaits = useCallback((s: string, from: number) => gapRetry.waits(gapKey(accountId, setKey, s), from, now), [accountId, setKey, now]);
  const plan = useMemo(() => applyPlan(cursors, symbols, HISTORY_FORMS, start, rangeTo, now, undefined, gapWaits), [cursors, symbols, start, rangeTo, now, gapWaits]);
  /** Başlatılan çalışma: seçimin kimliği, parça sayısı, taranan ürünler ve sonucu hesaplanan kayıtlar */
  const [run, setRun] = useState<{ key: string; total: number; symbols: string[]; open: string[] } | null>(null);
  /** Sonucu "bitti" şeridi artık gösterilmeyen çalışma */
  const [hidden, setHidden] = useState<object | null>(null);
  /** "Uygula" taranacak bir şey bulmadı: hangi seçim için */
  const [cached, setCached] = useState<{ key: string; filterOnly: boolean } | null>(null);
  const handled = useRef(0);
  /** Bu kayıtların ürünleri (ürün taraması gerekmeyenler de süre ve "tamam" sayısına girer) */
  const symbolsOf = (keys: readonly string[]) => new Set(keys.map((k) => records?.get(k)?.symbol.toUpperCase()).filter((s): s is string => s !== undefined));
  const pending = (todo: BackwardPlan, open: readonly string[]) => new Set([...todo.needed.map((s) => s.toUpperCase()), ...symbolsOf(open)]);
  /** Sonucu hesaplanacak kayıtlar; bu oturumda az önce hesaplananlar hariç */
  const openKeys = () => {
    const fresh = Date.now() - FRESH_SEC * 1000;
    return openToCheck(records?.values() ?? [], symbols, rangeFrom ?? -Infinity, rangeTo, now, (k) => (checkedAt.get(`${accountId}|${setKey}|#${k}`) ?? 0) > fresh).map((r) => r.key);
  };

  useEffect(() => {
    if (scan.running && run !== null && run.key !== key) scan.cancel();
  }, [key, run, scan]);

  const begin = (todo: BackwardPlan, open: string[] = openKeys()) => {
    setRun({ key, total: todo.chunks, symbols: todo.needed, open });
    setCached(null);
    scan.start({ accountId, symbols: todo.needed, settings, rangeStart: start, rangeEnd: rangeTo, offsetSec, open, onWritten });
  };

  // "Uygula": veri hazır olunca bir kez. Aynı seçim taranıyorsa (yalnız formasyon / zaman dilimi değişti) tarama sürer.
  useEffect(() => {
    if (!request || request.accountId !== accountId || handled.current === request.id || !ready) return;
    handled.current = request.id;
    if (scan.running && run?.key === key && !scan.stopping()) return;
    scan.cancel();
    const { filterOnly } = request;
    // Effektin içinde doğrudan setState yok: karar bir sonraki mikro görevde
    queueMicrotask(() => {
      const fresh = Date.now() - FRESH_SEC * 1000;
      const todo = applyPlan(cursors, symbols, HISTORY_FORMS, start, rangeTo, now, (s) => (checkedAt.get(`${accountId}|${setKey}|${s}`) ?? 0) > fresh, gapWaits);
      const open = openKeys();
      if (todo.needed.length === 0 && open.length === 0) {
        setRun(null);
        setCached({ key, filterOnly });
      } else begin(todo, open);
    });
  });

  // Çalışma bitti: iptal ise "Devam et"; hatasız bittiyse "bitti" birkaç saniye görünür
  const finished = scan.running || run?.key !== key ? null : scan.result;
  const completed = finished !== null && !finished.cancelled && finished.failed.length === 0;
  // Sonucu hesaplanan kayıtlar, öteki ürünlerin hatasından bağımsız olarak işaretlenir
  useEffect(() => {
    for (const k of finished?.checked ?? []) checkedAt.set(`${accountId}|${setKey}|#${k}`, Date.now());
  }, [finished, accountId, setKey]);
  useEffect(() => {
    if (!finished || !completed || !run) return;
    for (const s of run.symbols) checkedAt.set(`${accountId}|${setKey}|${s}`, Date.now());
    const id = setTimeout(() => setHidden(finished), DONE_MS);
    return () => clearTimeout(id);
  }, [finished, completed, run, accountId, setKey]);

  const state = stripState({ running: scan.running, cancelled: finished?.cancelled === true, justDone: completed && hidden !== finished, cached: cached?.key === key });
  const left = state === 'stopped' ? pending(plan, openKeys()).size : 0;
  const limitDate = plan.limit === null ? null : formatDayInput(dayOf(plan.limit));
  const time = (ms: number) => {
    const p = durationParts(ms);
    return t(p.unit === 'second' ? 'btf.back.seconds' : 'btf.back.minutes', { count: p.n });
  };
  const products = (count: number) => t('btf.back.products', { count });
  const prog = scan.progress;
  const total = run?.total ?? 0;
  // Parçasız (yalnız ileri) tarama: ilerleme ürün sayısıyla
  const bySymbol = prog ? (prog.symbolIndex - 1) / prog.symbolCount : 0;
  const fraction = total > 0 ? Math.min(1, scan.chunksDone / total) : bySymbol;
  const waiting = run ? pending({ ...plan, needed: run.symbols }, run.open).size : 0;
  const remaining = total > 0 ? remainingMs(total, scan.chunksDone, scan.chunkMsTotal) : waiting * BACKWARD_LOAD_MS;
  const failed = finished ? finished.failed.map((f) => f.symbol) : [];
  let runningText = t('btf.back.starting');
  if (prog?.phase === 'outcome') {
    runningText = t('btf.back.outcome', { i: prog.symbolIndex, n: prog.symbolCount, symbol: prog.symbol });
  } else if (prog) {
    runningText = prog.chunkIndex > 0
      ? t('btf.back.running', { i: prog.symbolIndex, n: prog.symbolCount, symbol: prog.symbol, j: prog.chunkIndex, m: prog.chunkCount })
      : t('btf.back.preparing', { i: prog.symbolIndex, n: prog.symbolCount, symbol: prog.symbol });
  }

  return (
    <div className="flex flex-col gap-2" data-testid="bt-back">
      {state === 'running' && (
        <div className={`${box} border-border bg-card`} data-testid="bt-back-running" role="status">
          <div className="flex flex-wrap items-center gap-3">
            <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-hidden data-testid="bt-back-spinner" />
            <span className="min-w-0 flex-1" data-testid="bt-back-text">
              {runningText}
            </span>
            <span className="text-muted-foreground" data-testid="bt-back-remaining">{t('btf.back.remaining', { time: time(remaining) })}</span>
            <Button variant="outline" hint={t('btf.back.stop.hint')} onClick={() => scan.cancel()} data-testid="bt-back-stop">{t('btf.back.stop')}</Button>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={t('btf.back.progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
            <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(fraction * 100)}%` }} />
          </div>
        </div>
      )}
      {state === 'stopped' && (
        <div className={`${box} flex-row items-center gap-3 border-border bg-card`} data-testid="bt-back-stopped" role="status">
          <span className="min-w-0 flex-1">{t('btf.back.stopped', {
            done: Math.max(0, symbols.length - left), products: products(symbols.length),
            time: time(estimateMs(plan) + (left - plan.needed.length > 0 ? (left - plan.needed.length) * BACKWARD_LOAD_MS : 0)),
          })}</span>
          <Button variant="primary" hint={t('btf.back.resume.hint')} onClick={() => begin(plan)} data-testid="bt-back-resume">{t('btf.back.resume')}</Button>
        </div>
      )}
      {state === 'done' && (
        <div className={`${box} flex-row items-center gap-3 border-success/30 bg-success/[0.07]`} data-testid="bt-back-done" role="status">
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
          <span className="min-w-0 flex-1">{t('btf.back.done', { products: products(symbols.length), trades: t('btf.back.trades', { count: tradeCount, n: fmt.number(tradeCount) }) })}</span>
        </div>
      )}
      {state === 'cached' && (
        <div className={`${box} flex-row items-center gap-3 border-info/30 bg-info/[0.07]`} data-testid="bt-back-cached" role="status">
          <Info className="size-4 shrink-0 text-info" aria-hidden />
          <span className="min-w-0 flex-1">{t(cached?.filterOnly ? 'btf.back.filtered' : 'btf.back.cached')}</span>
        </div>
      )}
      {limitDate && ready && (
        <div className={`${box} flex-row items-center gap-3 border-warning/30 bg-warning/[0.07]`} data-testid="bt-back-limit" role="status">
          <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">{t('btf.back.limit', { date: limitDate })}</span>
        </div>
      )}
      {failed.length > 0 && <Alert tone="warning" title={t('btf.back.failed', { symbols: failed.join(', ') })} />}
      {scan.error && <Alert tone="warning" title={t('btf.back.error')} />}
    </div>
  );
}
