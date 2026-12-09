'use client';

import type { ReactNode } from 'react';
import type { MessageKey } from '@/i18n';
import { Badge } from '@/components/ui/badge';
import { Tooltip } from '@/components/ui/tooltip';
import type { BacktestStats, Confidence } from '@/lib/formation/backtestStats';
import { cn } from '@/lib/utils';
import { tone, useBtText } from './btText';

/** Kart çerçevesi: bütün görünümler aynı kartı kullanır */
export const CARD = 'rounded-lg border border-border bg-card p-3.5';

const CONF_TONE = { few: 'neutral', robust: 'success', promising: 'warning', weak: 'danger' } as const satisfies Record<Confidence, string>;

/** Grafik penceresini açan satır, hücre, kart ve noktaların ortak görünümü */
export const PICK = 'cursor-pointer text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Seçimde biten işlem yoksa her görünümün göstereceği tek metin */
export function EmptyCard({ id }: { id: string }) {
  const { t } = useBtText();
  return (
    <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground" data-testid={`bt-${id}-empty`}>
      {t('btf.empty')}
    </div>
  );
}

export function ConfBadge({ confidence }: { confidence: Confidence }) {
  const c = useBtText().conf(confidence);
  return <Badge tone={CONF_TONE[confidence]} hint={c.hint} className="justify-self-start">{c.label}</Badge>;
}

export interface BarRow {
  id: string;
  label: string;
  stats: Pick<BacktestStats, 'totalR' | 'positiveMonths' | 'months'>;
}

/** Üç sütunlu döküm kartlarının satırları (Formasyonlar, Zaman dilimleri, Ürünler): ad, toplam R çubuğu, toplam R; isteğe bağlı artı ay */
export function BarPanel({ title, rows, withMonths = false, testId }: { title: string; rows: BarRow[]; withMonths?: boolean; testId: string }) {
  const x = useBtText();
  const max = Math.max(...rows.map((r) => Math.abs(r.stats.totalR)), 0.0001);
  const cols = withMonths ? 'grid-cols-[5rem_minmax(0,1fr)_4.5rem_4.5rem]' : 'grid-cols-[5rem_minmax(0,1fr)_4.5rem]';
  return (
    <div className={CARD} data-testid={testId}>
      <Tooltip content={x.t('btf.panel.row.hint')} className="mb-2 block w-fit">
        <div className="font-semibold">{title}</div>
      </Tooltip>
      {rows.map((r) => (
        <div key={r.id} className={cn('grid items-center gap-2 py-1 text-sm', cols)} data-testid="bt-bar-row" data-id={r.id}>
          <span className="truncate">{r.label}</span>
          <div className="h-2 rounded bg-muted" aria-hidden="true">
            <div className={cn('h-2 rounded', r.stats.totalR < 0 ? 'bg-danger' : 'bg-success')} style={{ width: `${Math.max(3, (Math.abs(r.stats.totalR) / max) * 100)}%` }} />
          </div>
          <span className={cn('text-right font-mono text-xs', tone(r.stats.totalR))}>{x.total(r.stats.totalR)}</span>
          {withMonths && <span className="font-mono text-xs text-muted-foreground">{x.months(r.stats)}</span>}
        </div>
      ))}
    </div>
  );
}

/** Metrik adı, ipucuyla (başlık ve karşılaştırma satırı) */
export function MetricLabel({ id, className }: { id: 'total' | 'trades' | 'hit' | 'avg' | 'pf' | 'dd' | 'pos' | 'score' | 'conf'; className?: string }): ReactNode {
  const { t } = useBtText();
  return (
    <Tooltip content={t(`btf.metric.${id}.hint` as MessageKey)} className={cn('w-fit', className)}>
      <span>{t(`btf.metric.${id}` as MessageKey)}</span>
    </Tooltip>
  );
}
