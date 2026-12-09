'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats } from '@/lib/formation/backtestStats';
import { HISTORY_FORMS } from '@/lib/formation/history';
import type { HistoryRow } from '@/lib/formation/historyView';
import { CARD, EmptyCard } from './shared';
import { scoreColor, TF_ORDER, useBtText } from './btText';
import type { OpenTrade } from './useTradeWindow';

/** Görünüm „Isı haritası“ (BKT-36): formasyon × zaman dilimi, hücrede puan; ürün seçimi yalnız bu görünümün durumudur */
export function HeatView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const [picked, setPicked] = useState<string | null>(null);
  const all = useMemo(() => groupStats(rows, ['form', 'tf']), [rows]);
  const symbols = useMemo(() => groupStats(rows, ['symbol']).map((g) => g.symbol).sort((a, b) => a.localeCompare(b)), [rows]);
  const active = picked && symbols.includes(picked) ? picked : null;
  const cells = useMemo(() => groupStats(active ? rows.filter((r) => r.symbol === active) : rows, ['form', 'tf']), [rows, active]);
  const forms = HISTORY_FORMS.filter((f) => all.some((g) => g.form === f));

  if (all.length === 0) return <EmptyCard id="heat" />;
  return (
    <div className="flex flex-col gap-3" data-testid="bt-heat">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('btf.heat.symbols')}>
        <Button size="sm" variant={active ? 'secondary' : 'primary'} hint={t('btf.heat.allSymbols.hint')} aria-pressed={!active} data-testid="bt-heat-symbol-all" onClick={() => setPicked(null)}>
          {t('btf.heat.allSymbols')}
        </Button>
        {symbols.map((s) => (
          <Button key={s} size="sm" variant={active === s ? 'primary' : 'secondary'} hint={t('btf.heat.chip.hint', { symbol: s })} aria-pressed={active === s} data-testid={`bt-heat-symbol-${s}`} onClick={() => setPicked(s)}>
            {s}
          </Button>
        ))}
      </div>
      <div className={CARD}>
        <div className="grid grid-cols-[9rem_repeat(4,minmax(0,1fr))] gap-2">
          <span className="text-[11px] text-muted-foreground">{t('btf.heat.corner')}</span>
          {TF_ORDER.map((tf) => <span key={tf} className="text-center font-mono text-muted-foreground">{tf}</span>)}
        </div>
        {forms.map((f) => (
          <div key={f} className="mt-2 grid grid-cols-[9rem_repeat(4,minmax(0,1fr))] gap-2" data-testid="bt-heat-row" data-form={f}>
            <b className="self-center truncate">{x.form(f)}</b>
            {TF_ORDER.map((tf) => {
              const g = cells.find((c) => c.form === f && c.tf === tf);
              const name = `${x.form(f)} · ${tf}`;
              const cell = { 'data-testid': 'bt-heat-cell', 'data-n': g?.stats.n ?? 0, 'data-form': f, 'data-tf': tf };
              const background = scoreColor(g?.stats.score ?? 0, g?.stats.n ?? 0);
              return (
                <Tooltip key={tf} content={g ? x.opens(t('btf.heat.cell.hint', { name, score: x.score(g.stats.score), total: x.total(g.stats.totalR), count: g.stats.n })) : t('btf.heat.cell.none', { name })} className="block">
                  {g ? (
                    <button type="button" onClick={() => onOpen(g.rows)} className="block w-full cursor-pointer rounded-lg px-2 py-3 text-center hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" style={{ background }} {...cell}>
                      <span className="block font-mono text-lg font-bold" data-testid="bt-heat-score">{x.score(g.stats.score)}</span>
                      <span className="block font-mono text-[11px]">{t('btf.heat.cell', { total: x.total(g.stats.totalR), count: g.stats.n })}</span>
                      <span className="block text-[10px] opacity-85">{t('btf.heat.hit', { hit: x.pct(g.stats.hitRate) })}</span>
                    </button>
                  ) : (
                    <div className="rounded-lg px-2 py-3 text-center" style={{ background }} {...cell}>
                      <div className="font-mono text-lg text-muted-foreground">—</div>
                    </div>
                  )}
                </Tooltip>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
