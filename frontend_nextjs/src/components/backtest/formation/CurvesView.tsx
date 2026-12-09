'use client';

import { useMemo } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { equityCurve, groupStats } from '@/lib/formation/backtestStats';
import type { HistoryRow } from '@/lib/formation/historyView';
import { tone, TF_ORDER, useBtText } from './btText';
import { CARD, EmptyCard } from './shared';

/** Zaman diliminin çizgi rengi; anlam rengi (yeşil/kırmızı) değildir */
const TF_COLOR: Record<(typeof TF_ORDER)[number], string> = { D1: '#7aa2ff', H4: '#4cc38a', H1: '#f2b84b', M15: '#c792ea' };
const W = 300;
const H = 120;
const MID = H / 2;

/** Görünüm „Eğriler“ (BKT-36): her formasyon için zaman dilimi başına birikimli R eğrisi; dikey ölçek bütün kartlarda ortaktır */
export function CurvesView({ rows }: { rows: readonly HistoryRow[] }) {
  const x = useBtText();
  const { t } = x;
  const cards = useMemo(
    () =>
      groupStats(rows, ['form']).map((g) => ({
        form: g.form,
        stats: g.stats,
        curves: TF_ORDER.map((tf) => ({ tf, values: equityCurve(g.rows.filter((r) => r.tf === tf)) })).filter((c) => c.values.length > 1),
      })),
    [rows],
  );

  if (cards.length === 0) return <EmptyCard id="curves" />;
  const yAbs = Math.max(1, ...cards.flatMap((c) => c.curves.flatMap((l) => l.values.map(Math.abs))));
  const points = (values: number[]) => values.map((v, i) => `${Math.round((i / (values.length - 1)) * W)},${(MID - (v / yAbs) * (MID - 6)).toFixed(1)}`).join(' ');
  return (
    <div className="flex flex-col gap-3" data-testid="bt-curves">
      <Tooltip content={t('btf.curves.legend.hint')} className="w-fit">
        <div className="flex gap-3.5 text-xs">
          {TF_ORDER.map((tf) => <span key={tf} style={{ color: TF_COLOR[tf] }}>— {tf}</span>)}
        </div>
      </Tooltip>
      <div className="grid gap-3 md:grid-cols-3">
        {cards.map((c) => (
          <div key={c.form} className={CARD} data-testid="bt-curve-card" data-form={c.form}>
            <Tooltip content={t('btf.curve.hint', { name: x.form(c.form) })} className="block w-full">
              <div className="flex justify-between">
                <b>{x.form(c.form)}</b>
                <span className={`font-mono ${tone(c.stats.totalR)}`}>{x.total(c.stats.totalR)}</span>
              </div>
            </Tooltip>
            <svg viewBox={`0 0 ${W} ${H}`} className="h-[130px] w-full" role="img" aria-label={t('btf.curve.aria', { name: x.form(c.form) })}>
              <line x1="0" x2={W} y1={MID} y2={MID} stroke="currentColor" strokeOpacity="0.25" strokeDasharray="3 3" />
              {c.curves.map((l) => <polyline key={l.tf} data-tf={l.tf} points={points(l.values)} fill="none" stroke={TF_COLOR[l.tf]} strokeWidth="2" vectorEffect="non-scaling-stroke" />)}
            </svg>
            <div className="text-[11px] text-muted-foreground">{t('btf.curve.footer', { count: c.stats.n, hit: x.pct(c.stats.hitRate), pos: x.months(c.stats) })}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
