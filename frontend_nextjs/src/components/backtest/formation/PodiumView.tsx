'use client';

import { useMemo } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats, robustCombos } from '@/lib/formation/backtestStats';
import type { HistoryRow } from '@/lib/formation/historyView';
import { tone, useBtText } from './btText';
import { cn } from '@/lib/utils';
import { BarPanel, EmptyCard, PICK } from './shared';
import type { OpenTrade } from './useTradeWindow';

/** Basamağın altındaki sütunun yüksekliği (px): 1., 2., 3. */
const HEIGHTS = [180, 140, 110];

/** Görünüm „Podyum“ (BKT-36): toplamı artıda olan en sağlam üç kombinasyon; altında formasyon, zaman dilimi ve ürün dökümü. Kazandıran kombinasyon yoksa podyum boştur. */
export function PodiumView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const places = useMemo(() => robustCombos(rows).slice(0, 3).map((g) => ({ g, best: groupStats(g.rows, ['symbol'])[0] ?? null })), [rows]);
  const forms = useMemo(() => groupStats(rows, ['form']), [rows]);
  const tfs = useMemo(() => groupStats(rows, ['tf']), [rows]);
  const symbols = useMemo(() => groupStats(rows, ['symbol']), [rows]);

  if (forms.length === 0) return <EmptyCard id="podium" />;
  return (
    <div className="flex flex-col gap-3" data-testid="bt-podium">
      {places.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground" data-testid="bt-podium-none">{t('btf.podium.none')}</div>
      ) : (
        <div className="flex flex-wrap items-end justify-center gap-4 pt-2">
          {places.map(({ g, best }, i) => {
            const s = g.stats;
            const name = `${x.form(g.form)} · ${g.tf}`;
            return (
              <Tooltip key={g.key} content={x.opens(t('btf.podium.card.hint', { name, place: i + 1 }))} className="block">
                <button type="button" onClick={() => onOpen(g.rows)} className={cn('flex w-72 flex-col gap-1.5 rounded-xl border border-border bg-card p-3.5', PICK)} data-testid="bt-podium-place" data-place={i + 1}>
                  <span className="text-3xl font-extrabold text-warning">{t('btf.podium.place', { place: i + 1 })}</span>
                  <b className="text-lg">{name}</b>
                  <span className={cn('font-mono text-2xl font-bold', tone(s.totalR))}>{x.total(s.totalR)}</span>
                  <span className="text-foreground/80">{t('btf.podium.line1', { n: s.n, hit: x.pct(s.hitRate), avg: x.avg(s.avgR) })}</span>
                  <span className="text-foreground/80">{t('btf.podium.line2', { pf: x.pf(s.profitFactor), dd: x.dd(s.maxDrawdown), pos: x.months(s) })}</span>
                  {best && (
                    <span className="text-muted-foreground">
                      {t('btf.podium.best')} <b className="text-foreground">{best.symbol}</b> ({x.total(best.stats.totalR)})
                    </span>
                  )}
                  <span className="block rounded-lg bg-gradient-to-b from-primary/25 to-card" style={{ height: HEIGHTS[i] }} aria-hidden="true" />
                </button>
              </Tooltip>
            );
          })}
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <BarPanel testId="bt-panel-form" title={t('btf.panel.form')} rows={forms.map((g) => ({ id: g.form, label: x.form(g.form), stats: g.stats }))} />
        <BarPanel testId="bt-panel-tf" title={t('btf.panel.tf')} rows={tfs.map((g) => ({ id: g.tf, label: g.tf, stats: g.stats }))} />
        <BarPanel testId="bt-panel-symbol" title={t('btf.panel.symbol')} rows={symbols.map((g) => ({ id: g.symbol, label: g.symbol, stats: g.stats }))} />
      </div>
    </div>
  );
}

