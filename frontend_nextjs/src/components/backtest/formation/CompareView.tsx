'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/InputField';
import { groupStats } from '@/lib/formation/backtestStats';
import type { HistoryRow } from '@/lib/formation/historyView';
import { useBtText } from './btText';
import { CARD, ConfBadge, EmptyCard, MetricLabel } from './shared';
import type { OpenTrade } from './useTradeWindow';

/** Listede en çok bu kadar kombinasyon (puana göre ilk 12) */
export const COMPARE_MAX = 12;
const select = 'w-full min-w-0 rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground';
const GRID = 'grid grid-cols-[11rem_repeat(2,minmax(0,1fr))] items-center gap-2.5';

/** Görünüm „Karşılaştır“ (BKT-36): iki kombinasyon yan yana. Seçim yalnız bu görünümün durumudur. */
export function CompareView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const options = useMemo(() => groupStats(rows, ['form', 'tf']).slice(0, COMPARE_MAX), [rows]);
  const [ka, setA] = useState<string | null>(null);
  const [kb, setB] = useState<string | null>(null);

  if (options.length === 0) return <EmptyCard id="cmp" />;
  // Seçim listede yoksa (süzgeç değişti) ilk ikisine dönülür; tek kombinasyon varsa iki taraf aynıdır
  const a = options.find((o) => o.key === ka) ?? options[0];
  const b = options.find((o) => o.key === kb) ?? options[1] ?? options[0];
  const label = (g: (typeof options)[number]) => t('btf.cmp.option', { name: `${x.form(g.form)} · ${g.tf}`, count: g.stats.n });
  const metrics = [
    { id: 'total', value: (s: typeof a.stats) => x.total(s.totalR) },
    { id: 'trades', value: (s: typeof a.stats) => String(s.n) },
    { id: 'hit', value: (s: typeof a.stats) => x.pct(s.hitRate) },
    { id: 'avg', value: (s: typeof a.stats) => x.avg(s.avgR) },
    { id: 'pf', value: (s: typeof a.stats) => x.pf(s.profitFactor) },
    { id: 'dd', value: (s: typeof a.stats) => x.dd(s.maxDrawdown) },
    { id: 'pos', value: (s: typeof a.stats) => x.months(s) },
    { id: 'score', value: (s: typeof a.stats) => x.score(s.score) },
  ] as const;
  return (
    <div className={CARD} data-testid="bt-cmp">
      <div className={GRID}>
        <span className="text-muted-foreground">{t('btf.cmp.combo')}</span>
        <InputField label={t('btf.cmp.a')} hint={t('btf.cmp.a.hint')}>
          <select aria-label={t('btf.cmp.a')} data-testid="bt-cmp-a" className={select} value={a.key} onChange={(e) => setA(e.target.value)}>
            {options.map((o) => <option key={o.key} value={o.key}>{label(o)}</option>)}
          </select>
        </InputField>
        <InputField label={t('btf.cmp.b')} hint={t('btf.cmp.b.hint')}>
          <select aria-label={t('btf.cmp.b')} data-testid="bt-cmp-b" className={select} value={b.key} onChange={(e) => setB(e.target.value)}>
            {options.map((o) => <option key={o.key} value={o.key}>{label(o)}</option>)}
          </select>
        </InputField>
      </div>
      {metrics.map((m) => (
        <div key={m.id} className={`${GRID} mt-2.5 border-t border-border pt-2.5`} data-testid={`bt-cmp-${m.id}`}>
          <MetricLabel id={m.id} className="text-muted-foreground" />
          <span className="font-mono text-base" data-side="a">{m.value(a.stats)}</span>
          <span className="font-mono text-base" data-side="b">{m.value(b.stats)}</span>
        </div>
      ))}
      <div className={`${GRID} mt-2.5 border-t border-border pt-2.5`} data-testid="bt-cmp-conf">
        <MetricLabel id="conf" className="text-muted-foreground" />
        <span><ConfBadge confidence={a.stats.confidence} /></span>
        <span><ConfBadge confidence={b.stats.confidence} /></span>
      </div>
      <div className={`${GRID} mt-2.5`}>
        <span />
        {([['a', a], ['b', b]] as const).map(([side, g]) => (
          <span key={side}>
            <Button size="sm" variant="secondary" hint={x.opens(t('btf.cmp.open.hint', { name: `${x.form(g.form)} · ${g.tf}` }))} data-testid={`bt-cmp-open-${side}`} onClick={() => onOpen(g.rows)}>
              {t('btf.cmp.open')}
            </Button>
          </span>
        ))}
      </div>
    </div>
  );
}
