'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats, sortGroups, type SortBy } from '@/lib/formation/backtestStats';
import type { HistoryRow } from '@/lib/formation/historyView';
import type { MessageKey } from '@/i18n';
import { cn } from '@/lib/utils';
import { tone, useBtText } from './btText';
import { CARD, ConfBadge, EmptyCard, MetricLabel, PICK } from './shared';
import type { OpenTrade } from './useTradeWindow';

const SORTS = ['score', 'totalR', 'avgR', 'n'] as const satisfies readonly SortBy[];
/** Sıralamada en çok bu kadar satır gösterilir */
export const RANK_LIMIT = 14;
const COLS = 'grid-cols-[2.5rem_minmax(0,1.6fr)_3.5rem_4.5rem_4rem_4rem_5rem_4.5rem_5rem_6.5rem]';

/** Görünüm „Sıralama“ (BKT-36): formasyon × zaman dilimi × ürün kombinasyonları, seçilen ölçüte göre */
export function RankView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const [by, setBy] = useState<SortBy>('score');
  const all = useMemo(() => groupStats(rows, ['form', 'tf', 'symbol']), [rows]);
  const sorted = useMemo(() => sortGroups(all, by), [all, by]);

  if (all.length === 0) return <EmptyCard id="rank" />;
  const shown = sorted.slice(0, RANK_LIMIT);
  return (
    <div className="flex flex-col gap-3" data-testid="bt-rank">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{t('btf.rank.sortBy')}</span>
        <div className="flex gap-1" role="group" aria-label={t('btf.rank.sortBy')}>
          {SORTS.map((s) => (
            <Button key={s} size="sm" variant={by === s ? 'primary' : 'secondary'} hint={t(`btf.rank.sort.${s}.hint` as MessageKey)} aria-pressed={by === s} data-testid={`bt-rank-sort-${s}`} onClick={() => setBy(s)}>
              {t(`btf.rank.sort.${s}` as MessageKey)}
            </Button>
          ))}
        </div>
      </div>
      <div className={cn(CARD, 'overflow-x-auto p-0')}>
        <div className={cn('grid items-center gap-2 border-b border-border px-3.5 py-2 text-[11px] text-muted-foreground', COLS)}>
          <span>#</span>
          <span>{t('btf.rank.col.name')}</span>
          <MetricLabel id="trades" />
          <MetricLabel id="total" />
          <MetricLabel id="hit" />
          <MetricLabel id="avg" />
          <MetricLabel id="pf" />
          <MetricLabel id="dd" />
          <MetricLabel id="pos" />
          <MetricLabel id="conf" />
        </div>
        {shown.map((g, i) => {
          const s = g.stats;
          const name = `${x.form(g.form)} · ${g.tf} · ${g.symbol}`;
          return (
            <Tooltip key={g.key} content={x.opens(t('btf.rank.row.hint', { name, total: x.total(s.totalR), count: s.n }))} className="block w-full">
              <button type="button" onClick={() => onOpen(g.rows)} className={cn('grid w-full items-center gap-2 border-b border-border/60 px-3.5 py-2 text-sm', COLS, PICK, i === shown.length - 1 && 'border-b-0')} data-testid="bt-rank-row" data-key={g.key}>
                <span className="font-mono text-muted-foreground">{i + 1}</span>
                <b className="truncate font-semibold">{name}</b>
                <span className="font-mono text-xs">{s.n}</span>
                <span className={cn('font-mono text-xs', tone(s.totalR))}>{x.total(s.totalR)}</span>
                <span className="font-mono text-xs">{x.pct(s.hitRate)}</span>
                <span className="font-mono text-xs">{x.avg(s.avgR)}</span>
                <span className="font-mono text-xs">{x.pf(s.profitFactor)}</span>
                <span className="font-mono text-xs text-danger">{x.dd(s.maxDrawdown)}</span>
                <span className="font-mono text-xs">{x.months(s)}</span>
                <ConfBadge confidence={s.confidence} />
              </button>
            </Tooltip>
          );
        })}
      </div>
      {sorted.length > RANK_LIMIT && <p className="text-xs text-muted-foreground" data-testid="bt-rank-more">{t('btf.rank.more', { shown: RANK_LIMIT, count: sorted.length })}</p>}
    </div>
  );
}
