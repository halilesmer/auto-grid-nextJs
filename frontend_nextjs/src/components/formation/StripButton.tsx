'use client';

import type { Ref } from 'react';
import { Table2 } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';

/** 1216-A12: „Formasyonlar“ am Ende der Zeiteinheit-Leiste (nach MN): Tabellenzeichen + Summe der Badges; offen = orange Unterlinie */
export function StripButton({ open, total, onToggle, buttonRef }: { open: boolean; total: number; onToggle: () => void; buttonRef?: Ref<HTMLButtonElement> }) {
  const t = useT();
  return (
    <Tooltip content={t('formation.strip.button.hint')} role="presentation">
      <button
        ref={buttonRef}
        type="button"
        aria-label={t('formation.strip.button')}
        aria-expanded={open}
        data-testid="formation-strip-button"
        onClick={onToggle}
        className={cn(
          'relative flex h-full cursor-pointer items-center gap-1 px-2 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          open ? 'bg-primary/15 text-primary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <Table2 size={13} aria-hidden="true" />
        <span data-testid="formation-strip-total" className="tabular-nums">{total}</span>
      </button>
    </Tooltip>
  );
}
