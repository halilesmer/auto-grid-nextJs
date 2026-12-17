'use client';

import { AlertTriangle } from 'lucide-react';
import { useFormat, useT } from '@/i18n';
import type { PillInfo } from '@/lib/formation/enteredTrade';
import type { ScanHit } from '@/lib/formation/scan';

/** Zeilen des Kennzeichens über dem Handelsblock (FRM-77): wann und wie markiert, Stand des Emirs, Warnung bei ungültigem Kandidaten */
export function EnteredMarkLines({ hit, info, digits, price }: { hit: ScanHit; info: PillInfo; digits: number | null; price: number | null }) {
  const t = useT();
  const format = useFormat();
  const mark = info.mark;
  if (!mark || info.state === 'ask') return null;
  const fraction = digits === null ? undefined : { minimumFractionDigits: digits, maximumFractionDigits: digits };
  const p = (v: number) => format.number(v, fraction);
  const lines: string[] = [];
  if (mark.from_fill && mark.filled_at !== null) {
    lines.push(t('entered.mark.order', { time: format.mt5DateTime(mark.marked_at) }), t('entered.mark.filled', { time: format.mt5DateTime(mark.filled_at) }));
  } else if (mark.kind === 'order') {
    lines.push(t('entered.mark.order', { time: format.mt5DateTime(mark.marked_at) }));
    if (mark.order_price !== null) lines.push(t('entered.mark.waiting', { price: p(mark.order_price) }));
    if (mark.order_price !== null && price !== null) lines.push(t('entered.mark.distance.price', { price: p(Math.abs(price - mark.order_price)) }));
  } else {
    lines.push(t('entered.mark.manual', { time: format.mt5DateTime(mark.marked_at) }));
  }
  return (
    <div className="flex flex-col gap-0.5 border-b border-border px-3 py-2 text-xs text-muted-foreground" data-testid="entered-mark-lines">
      {lines.map((line) => <span key={line}>{line}</span>)}
      {hit.candidate.verdict !== 'valid' && (
        <span className="flex items-center gap-1 text-warning" role="status" data-testid="entered-mark-invalid">
          <AlertTriangle size={11} aria-hidden="true" />
          {t('entered.mark.invalid')}
        </span>
      )}
    </div>
  );
}
