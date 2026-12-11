'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useFormationBackwardScan } from '@/hooks/useFormationBackwardScan';
import { useFormat } from '@/i18n';
import { BACKWARD_MAX_DAYS } from '@/lib/formation/backwardScan';
import { backwardPlan, durationParts, estimateMs, remainingMs, stripState } from '@/lib/formation/backwardStrip';
import { HISTORY_FORMS } from '@/lib/formation/history';
import type { HistorySettings } from '@/lib/formation/historyView';
import { DAY_SEC, dayOf, formatDayInput } from '@/lib/serverTime';
import type { ApiCursor } from '@/services/formationHistoryApi';
import { useBtText } from './btText';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';

/** Bitti şeridinin görünme süresi (ms) */
const DONE_MS = 4000;
const box = 'flex flex-col gap-2 rounded-lg border px-4 py-3 text-sm';

interface Props {
  accountId: string;
  symbols: readonly string[];
  settings: HistorySettings;
  setKey: string;
  cursors: readonly ApiCursor[];
  /** İleri tarama bitti ve kayıt okundu */
  ready: boolean;
  /** Aralık başı (MT5 saniyesi); null = tarih süzgeci "Tümü": 12 ay sınırına kadar, yalnız düğmeyle (karar 1209-B16.1) */
  rangeFrom: number | null;
  /** Şimdi (MT5 saniyesi) */
  now: number;
  offsetSec: number | null;
  /** Tek ürün seçili: eksik aralık kendiliğinden taranır (karar 1209-B9.1 = A) */
  auto: boolean;
  /** Süzgeçlerden sonra sayılan işlem sayısı ("bitti" satırı) */
  tradeCount: number;
  /** Bir parça yazıldı: görünümler yeni satırları okur */
  onWritten: () => void;
}

/**
 * Geriye tarama şeridi (1208-B1 adım 4, 2b, BKT-37): süzgeç kartının altında, görünüm çubuğunun üstünde. Durumlar: eksik aralık, taranıyor, durduruldu, bitti;
 * 12 aydan eski aralık için ayrıca uyarı. Tarihli aralıkta tek ürün seçiliyse tarama kendiliğinden başlar; Favoriler, Hepsi ve tarih süzgeci "Tümü" iken yalnız "Geriye tara" düğmesiyle.
 */
export function BackwardStrip({ accountId, symbols, settings, setKey, cursors, ready, rangeFrom, now, offsetSec, auto, tradeCount, onWritten }: Props) {
  const { t } = useBtText();
  const fmt = useFormat();
  const scan = useFormationBackwardScan();
  // 1208-A8 P2: ohne gelesene persönliche Einstellungen (formation_rules) laufen die Aufträge mit der Voreinstellung; der Knopf wartet, die Selbststart auch
  const prefsSettled = useUserPrefsStore((s) => s.settled);
  // "Tümü": sınır zamanla ilerler, bu yüzden çalışmanın kimliği (`key`) bundan değil `rangeFrom`'dan kurulur
  const start = rangeFrom ?? now - BACKWARD_MAX_DAYS * DAY_SEC;
  const plan = useMemo(() => backwardPlan(cursors, symbols, HISTORY_FORMS, start, now), [cursors, symbols, start, now]);
  // Çalışmanın kimliği: seçim değişince (hesap, kural, ürünler, aralık) eski çalışmanın sonucu yeni seçime ait sayılmaz ve çalışan tarama durur
  const key = `${accountId}|${setKey}|${symbols.join(',')}|${rangeFrom}`;
  const autoKey = useRef<string | null>(null);
  /** Başlatılan çalışma: seçimin kimliği ve başlangıçtaki parça sayısı */
  const [run, setRun] = useState<{ key: string; total: number } | null>(null);
  /** Sonucu "bitti" şeridi artık gösterilmeyen çalışma */
  const [hidden, setHidden] = useState<object | null>(null);

  useEffect(() => {
    if (scan.running && run !== null && run.key !== key) scan.cancel();
  }, [key, run, scan]);

  const begin = () => {
    setRun({ key, total: plan.chunks });
    scan.start({ accountId, symbols: plan.needed, settings, rangeStart: start, offsetSec, onWritten });
  };

  // Tek ürün: ileri tarama bitince, bu seçim için bir kez kendiliğinden başlar (durdurulan ya da hata veren seçim yeniden başlamaz)
  useEffect(() => {
    if (!prefsSettled || !auto || rangeFrom === null || !ready || scan.running || plan.missing === null || autoKey.current === key) return;
    autoKey.current = key;
    begin();
  });

  // Çalışma bitti: iptal ise "Devam et"; hatasız bittiyse "bitti" birkaç saniye görünür
  const finished = scan.running || run?.key !== key ? null : scan.result;
  const completed = finished !== null && !finished.cancelled && finished.failed.length === 0;
  useEffect(() => {
    if (!finished || !completed) return;
    const id = setTimeout(() => setHidden(finished), DONE_MS);
    return () => clearTimeout(id);
  }, [finished, completed]);

  const state = stripState({ ready, running: scan.running, cancelled: finished?.cancelled === true, justDone: completed && hidden !== finished, plan });
  const limitDate = plan.limit === null ? null : formatDayInput(dayOf(plan.limit));
  const time = (ms: number) => {
    const p = durationParts(ms);
    return t(p.unit === 'second' ? 'btf.back.seconds' : 'btf.back.minutes', { count: p.n });
  };
  const products = (count: number) => t('btf.back.products', { count });
  const days = plan.missing ? { from: formatDayInput(dayOf(plan.missing.from)), to: formatDayInput(dayOf(plan.missing.to)) } : null;
  const prog = scan.progress;
  const total = run?.total ?? 0;
  const fraction = total > 0 ? Math.min(1, scan.chunksDone / total) : 0;
  const remaining = remainingMs(total, scan.chunksDone, scan.chunkMsTotal);
  const failed = finished ? finished.failed.map((f) => f.symbol) : [];
  let runningText = t('btf.back.starting');
  if (prog) {
    runningText = prog.chunkIndex > 0
      ? t('btf.back.running', { i: prog.symbolIndex, n: prog.symbolCount, symbol: prog.symbol, j: prog.chunkIndex, m: prog.chunkCount })
      : t('btf.back.preparing', { i: prog.symbolIndex, n: prog.symbolCount, symbol: prog.symbol });
  }

  return (
    <div className="flex flex-col gap-2" data-testid="bt-back">
      {state === 'missing' && days && (
        <div className={`${box} flex-row items-center gap-3 border-border bg-card`} data-testid="bt-back-missing" role="status">
          <Info className="size-4 shrink-0 text-info" aria-hidden />
          <span className="min-w-0 flex-1">{t('btf.back.missing', { from: days.from, to: days.to, products: products(plan.needed.length), time: time(estimateMs(plan)) })}</span>
          <Button variant="primary" hint={prefsSettled ? t('btf.back.start.hint') : t('btf.back.start.wait.hint')} disabled={!prefsSettled} onClick={begin} data-testid="bt-back-start">{t('btf.back.start')}</Button>
        </div>
      )}
      {state === 'running' && (
        <div className={`${box} border-border bg-card`} data-testid="bt-back-running" role="status">
          <div className="flex flex-wrap items-center gap-3">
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
          <span className="min-w-0 flex-1">{t('btf.back.stopped', { done: plan.done, products: products(plan.done + plan.needed.length), time: time(estimateMs(plan)) })}</span>
          <Button variant="primary" hint={t('btf.back.resume.hint')} onClick={begin} data-testid="bt-back-resume">{t('btf.back.resume')}</Button>
        </div>
      )}
      {state === 'done' && (
        <div className={`${box} flex-row items-center gap-3 border-success/30 bg-success/[0.07]`} data-testid="bt-back-done" role="status">
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
          <span className="min-w-0 flex-1">{t('btf.back.done', { products: products(symbols.length), trades: t('btf.back.trades', { count: tradeCount, n: fmt.number(tradeCount) }) })}</span>
        </div>
      )}
      {limitDate && (ready || scan.running) && (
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
