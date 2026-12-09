'use client';

import { useMemo } from 'react';
import { Badge } from '@/components/ui/badge';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats, findingsOf, MIN_SAMPLE, type Confidence } from '@/lib/formation/backtestStats';
import { winExtras } from '@/lib/formation/backtestFilter';
import type { HistoryRow } from '@/lib/formation/historyView';
import { cn } from '@/lib/utils';
import { tone, useBtText } from './btText';
import { PICK } from './shared';
import type { OpenTrade } from './useTradeWindow';

const CONF_TONE = { few: 'neutral', robust: 'success', promising: 'warning', weak: 'danger' } as const satisfies Record<Confidence, string>;

/** Görünüm „Bulgular“ (BKT-35): cümleler `findingsOf` ve `winExtras`'tan; toplamı ekside olan en iyi kombinasyon övülmez */
export function FindingsView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const f = useMemo(() => findingsOf(rows), [rows]);
  const extras = useMemo(() => winExtras(rows), [rows]);
  const top = useMemo(() => {
    const all = groupStats(rows, ['form', 'tf']);
    const sampled = all.filter((g) => g.stats.n >= MIN_SAMPLE);
    return (sampled.length > 0 ? sampled : all).slice(0, 6);
  }, [rows]);

  if (f.empty || !f.best) {
    return (
      <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground" data-testid="bt-findings-empty">
        {t('btf.empty')}
      </div>
    );
  }

  const name = (g: { form: string; tf: string }) => `${x.form(g.form)} · ${g.tf}`;
  const b = f.best.stats;
  const sym = f.bestSymbolOfBest;
  const bestLine = [
    t(f.enough ? 'btf.find.best.enough' : 'btf.find.best.few', { name: name(f.best), n: b.n, total: x.total(b.totalR), hit: x.pct(b.hitRate), positive: b.positiveMonths, active: b.months.length }),
    sym && t(sym.stats.totalR > 0 ? 'btf.find.best.symbol.win' : 'btf.find.best.symbol.loss', { symbol: sym.symbol }),
  ].filter(Boolean).join(' ');

  const lines: { id: string; text: string }[] = [{ id: 'best', text: bestLine }];
  if (f.bestTf) {
    const base = { best: f.bestTf.tf, bestTotal: x.total(f.bestTf.stats.totalR), bestAvg: x.avg(f.bestTf.stats.avgR) };
    lines.push({ id: 'tf', text: f.worstTf ? t('btf.find.tf.both', { ...base, worst: f.worstTf.tf, worstTotal: x.total(f.worstTf.stats.totalR) }) : t('btf.find.tf.one', base) });
  }
  if (extras.topForm) {
    const g = extras.topForm;
    lines.push({ id: 'form', text: t(g.stats.totalR > 0 ? 'btf.find.form.win' : 'btf.find.form.none', { name: x.form(g.form), total: x.total(g.stats.totalR) }) });
  }
  if (f.bestSymbol) {
    const base = { best: f.bestSymbol.symbol, bestTotal: x.total(f.bestSymbol.stats.totalR) };
    lines.push({ id: 'symbol', text: f.worstSymbol ? t('btf.find.symbol.both', { ...base, worst: f.worstSymbol.symbol, worstTotal: x.total(f.worstSymbol.stats.totalR) }) : t('btf.find.symbol.one', base) });
  }
  lines.push({ id: 'lastWin', text: extras.lastWinSymbol ? t('btf.find.lastWin', { symbol: extras.lastWinSymbol }) : t('btf.find.lastWin.none') });
  lines.push({
    id: 'avoid',
    text: f.avoid ? t('btf.find.avoid', { name: name(f.avoid), n: f.avoid.stats.n, total: x.total(f.avoid.stats.totalR) }) : t('btf.find.avoid.none', { min: MIN_SAMPLE }),
  });

  return (
    <div className="flex flex-wrap gap-3" data-testid="bt-findings">
      <div className="min-w-[20rem] flex-[1_1_32rem] rounded-lg border border-border bg-card p-4">
        <h2 className="mb-2 text-base font-semibold">{t('btf.findings.title')}</h2>
        <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm leading-relaxed">
          {lines.map((l) => (
            <li key={l.id} data-testid={`bt-finding-${l.id}`}>{l.text}</li>
          ))}
        </ol>
      </div>
      <div className="min-w-[20rem] flex-[1_1_26rem] overflow-hidden rounded-lg border border-border bg-card">
        <h2 className="border-b border-border px-3.5 py-2.5 text-sm font-semibold">{t(f.enough ? 'btf.top.title.enough' : 'btf.top.title.few', { min: MIN_SAMPLE })}</h2>
        <ul data-testid="bt-top-list">
          {top.map((g) => {
            const c = x.conf(g.stats.confidence);
            return (
              <li key={g.key} className="border-b border-border/60 last:border-b-0">
                <Tooltip content={x.opens(t('btf.top.row.hint'))} className="block w-full">
                  <button type="button" onClick={() => onOpen(g.rows)} className={cn('grid w-full grid-cols-[minmax(0,1fr)_5rem_4.5rem_3rem_6.5rem] items-center gap-2 px-3.5 py-2 text-sm', PICK)} data-testid="bt-top-row">
                    <b className="truncate font-semibold">{name(g)}</b>
                    <span className="font-mono text-xs text-muted-foreground">{t('btf.top.row', { count: g.stats.n })}</span>
                    <span className={cn('font-mono text-xs', tone(g.stats.totalR))}>{x.total(g.stats.totalR)}</span>
                    <span className="font-mono text-xs">{x.pct(g.stats.hitRate)}</span>
                    <Badge tone={CONF_TONE[g.stats.confidence]} hint={c.hint} className="justify-self-start">{c.label}</Badge>
                  </button>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
