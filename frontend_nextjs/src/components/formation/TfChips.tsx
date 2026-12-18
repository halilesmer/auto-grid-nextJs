'use client';

import { Loader2 } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { MANUAL_TFS, type TfState } from '@/lib/formation/manualScan';
import type { ContextTimeframe } from '@/lib/formation/params';
import { cn } from '@/lib/utils';

/**
 * Chips of the four timeframes of a product (1218-A1): each searches its own timeframe. Mark: `–` not searched, a spinner, the count
 * (yellow when a new candle closed since the search). `selected`: the timeframe the chart shows.
 */
export function TfChips({ symbol, states, counts, selected = null, onPick }: {
  symbol: string;
  states: Readonly<Record<ContextTimeframe, TfState>>;
  counts: Readonly<Partial<Record<ContextTimeframe, number>>>;
  selected?: ContextTimeframe | null;
  onPick: (tf: ContextTimeframe) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap gap-1" data-testid="tf-chips" data-symbol={symbol}>
      {MANUAL_TFS.map((tf) => {
        const state = states[tf];
        const count = counts[tf] ?? 0;
        return (
          <Tooltip key={tf} content={t('formation.manual.chip.hint', { symbol, tf })} role="presentation">
            <button
              type="button"
              disabled={state === 'scanning'}
              onClick={() => onPick(tf)}
              data-testid={`tf-chip-${tf}`}
              data-state={state}
              className={cn(
                'inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-1.5 font-mono text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed',
                selected === tf ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-accent',
              )}
            >
              {tf}
              {state === 'none' && <span className="text-[10px] text-muted-foreground/70">–</span>}
              {state === 'scanning' && <Loader2 size={10} className="text-primary motion-safe:animate-spin" aria-hidden="true" />}
              {(state === 'done' || state === 'stale') && (
                <span className={cn('rounded-full px-1 text-[10px]', state === 'stale' && 'bg-warning/15 text-warning', state === 'done' && (count > 0 ? 'bg-success/15 text-success' : 'text-muted-foreground'))}>{count}</span>
              )}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
