'use client';

import { useEffect, useMemo, useState } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats, robustCombos, scatterOf } from '@/lib/formation/backtestStats';
import type { HistoryRow } from '@/lib/formation/historyView';
import { placeLabels, type LabelInput } from '@/lib/formation/scatterLabels';
import { cn } from '@/lib/utils';
import { tone, useBtText } from './btText';
import { CARD, EmptyCard, PICK } from './shared';
import type { OpenTrade } from './useTradeWindow';

/** Etiket kutusunun tahmini ölçüsü: 10 px yazıda karakter başına 6 px (gerçek yazıdan geniştir, çarpışma payı), yükseklik 12 px */
const LABEL_CHAR_PX = 6;
const LABEL_H = 12;

/** Çizim alanının ölçüsü (px); ölçülene kadar 0 (etiket çizilmez). Ref işlevdir: veri sonradan gelince beliren alan da ölçülür. */
function useSize() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return { ref: setEl, size };
}

/** Görünüm „Saçılım“ (BKT-36): yatay işlem sayısı, dikey ortalama R; nokta büyüklüğü |toplam R|. Çizim HTML'dir (SVG metni yok). */
export function ScatterView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const sc = useMemo(() => scatterOf(rows), [rows]);
  const byKey = useMemo(() => new Map(groupStats(rows, ['form', 'tf']).map((g) => [g.key, g.rows])), [rows]);
  const top = useMemo(() => robustCombos(rows).slice(0, 5), [rows]);
  const nameOf = (g: { form: string; tf: string }) => `${x.form(g.form)} · ${g.tf}`;
  const { ref, size } = useSize();
  const labels = useMemo(() => {
    const topKeys = top.map((g) => g.key);
    const inputs: LabelInput[] = sc.points.map((p) => {
      const rank = topKeys.indexOf(p.key);
      return {
        key: p.key,
        cx: p.fx * size.width,
        cy: (0.5 - p.fy * 0.5) * size.height,
        r: p.radius,
        w: nameOf(p).length * LABEL_CHAR_PX + 4,
        h: LABEL_H,
        rank: rank >= 0 ? rank : null,
        n: p.n,
      };
    });
    return size.width > 0 ? placeLabels(inputs, size) : new Map();
  }, [sc, top, size]); // eslint-disable-line react-hooks/exhaustive-deps

  if (sc.points.length === 0) {
    return rows.some((r) => r.result_r !== null) ? (
      <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground" data-testid="bt-scatter-none">{t('btf.scatter.empty')}</div>
    ) : (
      <EmptyCard id="scatter" />
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="bt-scatter">
      <div className={CARD}>
        <div className="relative h-[26rem]" role="img" aria-label={t('btf.scatter.aria')}>
          <div ref={ref} className="absolute bottom-7 left-14 right-3 top-3">
            <div className="absolute right-0 top-0 h-1/2 bg-success/[0.07]" style={{ left: `${sc.zoneFrom * 100}%` }} data-testid="bt-scatter-zone" />
            <span className="absolute right-2 top-1.5 text-xs text-success">{t('btf.scatter.zone')}</span>
            <div className="absolute inset-x-0 top-1/2 border-t border-border" />
            <div className="absolute inset-y-0 left-0 border-l border-border" />
            {sc.points.map((p) => (
              <Tooltip
                key={p.key}
                content={x.opens(t('btf.scatter.point.hint', { name: nameOf(p), n: p.n, avg: x.avg(p.avgR), total: x.total(p.totalR) }))}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${p.fx * 100}%`, top: `${50 - p.fy * 50}%` }}
              >
                <button type="button" onClick={() => onOpen(byKey.get(p.key) ?? [])} aria-label={nameOf(p)} className={cn('block cursor-pointer rounded-full opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', p.totalR >= 0 ? 'bg-success' : 'bg-danger')} style={{ width: p.radius * 2, height: p.radius * 2 }} data-testid="bt-scatter-point" data-key={p.key} />
              </Tooltip>
            ))}
            {sc.points.map((p) => {
              const box = labels.get(p.key);
              return box ? (
                <span key={p.key} className="pointer-events-none absolute whitespace-nowrap text-center text-[10px] leading-3 text-foreground/80" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} data-testid="bt-scatter-label" data-key={p.key} data-side={box.side}>
                  {nameOf(p)}
                </span>
              ) : null;
            })}
          </div>
          <span className="absolute bottom-0 right-3 text-[11px] text-muted-foreground">{t('btf.scatter.x')}</span>
          <span className="absolute left-14 top-0 text-[11px] text-muted-foreground">{t('btf.scatter.y')}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" data-testid="bt-scatter-top">
        <span className="text-muted-foreground">{t('btf.scatter.top')}</span>
        {top.length === 0 && <span className="text-muted-foreground">{t('btf.scatter.top.none')}</span>}
        {top.map((g) => (
          <Tooltip key={g.key} content={x.opens(t('btf.scatter.point.hint', { name: nameOf(g), n: g.stats.n, avg: x.avg(g.stats.avgR), total: x.total(g.stats.totalR) }))}>
            <button type="button" onClick={() => onOpen(g.rows)} className={cn('rounded-full border border-border bg-card px-3 py-1.5', PICK)} data-testid="bt-scatter-chip">
              <b>{nameOf(g)}</b> <span className={cn('font-mono', tone(g.stats.totalR))}>{x.total(g.stats.totalR)}</span>
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
