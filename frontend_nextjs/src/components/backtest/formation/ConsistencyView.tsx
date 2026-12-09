'use client';

import { useMemo } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats, monthGrid } from '@/lib/formation/backtestStats';
import type { HistoryRow } from '@/lib/formation/historyView';
import { monthColor, useBtText } from './btText';
import { BarPanel, CARD, EmptyCard } from './shared';

/** Görünüm „Tutarlılık“ (BKT-36): formasyon × ay toplam R; altında zaman dilimi ve ürün, artı ay sayısıyla */
export function ConsistencyView({ rows }: { rows: readonly HistoryRow[] }) {
  const x = useBtText();
  const { t } = x;
  const grid = useMemo(() => monthGrid(rows), [rows]);
  const tfs = useMemo(() => groupStats(rows, ['tf']), [rows]);
  const symbols = useMemo(() => groupStats(rows, ['symbol']), [rows]);

  if (grid.rows.length === 0) return <EmptyCard id="cons" />;
  const template = { gridTemplateColumns: `8rem repeat(${grid.months.length}, minmax(3.5rem, 1fr)) 6rem` };
  return (
    <div className="flex flex-col gap-3" data-testid="bt-cons">
      <div className={`${CARD} overflow-x-auto`}>
        <div className="grid gap-1.5" style={template}>
          <span />
          {grid.months.map((m) => <span key={m} className="text-center text-muted-foreground">{x.month(m)}</span>)}
          <span className="text-center text-muted-foreground">{t('btf.metric.pos')}</span>
        </div>
        {grid.rows.map((r) => (
          <div key={r.form} className="mt-1.5 grid gap-1.5" style={template} data-testid="bt-cons-row" data-form={r.form}>
            <b className="self-center truncate">{x.form(r.form)}</b>
            {r.cells.map((c, i) => {
              const month = x.month(grid.months[i]);
              return (
                <Tooltip key={grid.months[i]} content={c ? t('btf.cons.cell.hint', { name: x.form(r.form), month, total: x.total(c.totalR), count: c.n }) : t('btf.cons.cell.none', { name: x.form(r.form), month })} className="block">
                  <div className="rounded-md px-1 py-3 text-center font-mono font-bold" style={{ background: monthColor(c?.totalR ?? 0, c?.n ?? 0) }} data-testid="bt-cons-cell" data-n={c?.n ?? 0}>
                    {c ? x.whole(c.totalR) : '—'}
                  </div>
                </Tooltip>
              );
            })}
            <span className="self-center text-center font-mono">{t('btf.months.pos', { pos: r.positiveMonths, act: r.activeMonths })}</span>
          </div>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <BarPanel testId="bt-panel-tf" withMonths title={t('btf.panel.tf')} rows={tfs.map((g) => ({ id: g.tf, label: g.tf, stats: g.stats }))} />
        <BarPanel testId="bt-panel-symbol" withMonths title={t('btf.panel.symbol')} rows={symbols.map((g) => ({ id: g.symbol, label: g.symbol, stats: g.stats }))} />
      </div>
    </div>
  );
}
