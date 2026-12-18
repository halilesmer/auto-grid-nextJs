'use client';

import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { useEffect, useRef, type ReactNode } from 'react';
import { isCalendarTimeframe } from '@/lib/analysis/calendarBars';
import { type ChartTimeframe } from '@/lib/analysis/candles';
import { cn } from '@/lib/utils';
import { CountBadge } from '@/components/formation/FormationForms';
import { Loader2 } from 'lucide-react';
import type { TfState } from '@/lib/formation/manualScan';

/**
 * Zeitrahmen der Kerzen; steht in der Adresse (?tf=). `options`: die neun Zeiteinheiten M1 … MN (Punkt am Knopf: Kalenderzeitrahmen W1 und MN).
 * Darstellung (Entwurf 4 vom 14.11.): eine Gruppe mit einem Rahmen und aneinanderliegenden Feldern; das gewählte Feld hat Akzentfüllung,
 * volle Textfarbe und eine 2-px-Linie in `primary` am unteren Rand, damit die Auswahl auch im dunklen Thema sofort auffällt.
 */
export function TimeframeSelect<T extends ChartTimeframe>({ value, onChange, options, counts, states, trailing }: {
  value: T;
  onChange: (tf: T) => void;
  options: readonly T[];
  /** Formation hits per timeframe (1107-A21): a badge on the button; a timeframe that is not in the object has no formation search */
  counts?: Partial<Record<T, number>>;
  /** 1218-A1: state of the manual search per timeframe with a formation search: `–` not searched, a spinner, the count, the count in yellow when a new candle closed since the search */
  states?: Partial<Record<T, TfState>>;
  /** 1216-A12: Knopf am rechten Ende der Gruppe (nach MN), z. B. „Formasyonlar“; liefert einen `<span>` mit Tooltip, damit er wie die Felder grenzt */
  trailing?: ReactNode;
}) {
  const t = useT();
  const active = useRef<HTMLButtonElement | null>(null);
  // On a narrow screen the row scrolls; keep the chosen button in view
  useEffect(() => { active.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [value]);
  return (
    <div
      role="radiogroup"
      aria-label={t('analysis.chart.timeframe')}
      data-testid="timeframe-select"
      className="flex h-7 max-w-full items-stretch overflow-x-auto rounded-lg border border-border bg-card short:h-6 [&>span+span]:border-l [&>span+span]:border-border [&>span]:grow"

    >
      {options.map((tf) => {
        const selected = tf === value;
        const calendar = isCalendarTimeframe(tf);
        const count = counts?.[tf];
        const state = states?.[tf];
        let hint = t('analysis.chart.timeframe.option.hint', { tf });
        if (state === 'none') hint = t('formation.manual.tf.none.hint', { tf });
        else if (state === 'scanning') hint = t('formation.manual.tf.scanning.hint', { tf });
        else if (state === 'stale') hint = t('formation.manual.tf.stale.hint', { tf, count: count ?? 0 });
        else if (count !== undefined) hint = t('formation.tf.option.hint', { tf, count });
        else if (calendar) hint = `${hint} ${t('analysis.chart.timeframe.calendar.hint')}`;
        return (
          <Tooltip key={tf} content={hint} role="presentation">
            <button
              type="button"
              role="radio"
              aria-checked={selected}
              ref={selected ? active : undefined}
              data-testid={`timeframe-${tf}`}
              onClick={() => onChange(tf)}
              className={cn(
                'relative flex w-full min-w-8 cursor-pointer items-center justify-center px-1 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-w-9 sm:px-1.5',
                selected
                  ? 'bg-accent text-accent-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tf}
              {state === 'none' && <span className="ml-1 text-[10px] text-muted-foreground/70" data-testid={`tfstate-${tf}`} data-state="none">–</span>}
              {state === 'scanning' && <Loader2 size={10} className="ml-1 shrink-0 motion-safe:animate-spin text-primary" data-testid={`tfstate-${tf}`} data-state="scanning" aria-hidden="true" />}
              {(state === 'done' || state === 'stale') && count === 0 && <span className={cn('ml-1 text-[10px]', state === 'stale' ? 'text-warning' : 'text-muted-foreground/70')} data-testid={`tfstate-${tf}`} data-state={state}>0</span>}
              {(state === undefined || state === 'done' || state === 'stale') && count !== undefined && <CountBadge count={count} active={false} tone={state === 'stale' ? 'warning' : 'success'} />}
              {calendar && <span aria-hidden className="absolute right-0.5 top-0.5 size-1 rounded-full bg-info" />}
            </button>
          </Tooltip>
        );
      })}
      {trailing}
    </div>
  );
}
