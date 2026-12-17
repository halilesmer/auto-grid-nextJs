'use client';

import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFormat, useT } from '@/i18n';
import { mt5ResultOf } from '@/lib/formation/mt5Match';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import type { PillInfo } from '@/lib/formation/enteredTrade';
import type { ScanHit } from '@/lib/formation/scan';

/** Zeilen des Kennzeichens über dem Handelsblock (FRM-77): wann und wie markiert, Stand des Emirs, Warnung bei ungültigem Kandidaten */
export function EnteredMarkLines({ hit, info, digits, price }: { hit: ScanHit; info: PillInfo; digits: number | null; price: number | null }) {
  const t = useT();
  const format = useFormat();
  const mark = info.mark;
  const accounts = useEnteredMt5Store((s) => s.accounts);
  const links = useEnteredMt5Store((s) => s.links);
  const marks = useEnteredTradesStore((s) => s.marks);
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
  // FRM-79: MT5-Zeile (Lot, Gewinn, Konto) der gebundenen Position und „Yanlış eşleşme“
  const mt5 = accounts && marks ? mt5ResultOf(mark.key, accounts, links, marks) : null;
  const link = mt5 ? links.find((l) => l.key !== null && (l.key === mark.key || l.key === mark.order_key)) : undefined;
  return (
    <div className="flex flex-col gap-0.5 border-b border-border px-3 py-2 text-xs text-muted-foreground" data-testid="entered-mark-lines">
      {lines.map((line) => <span key={line}>{line}</span>)}
      {mt5 && link && (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="entered-mt5-row">
          <span>{[t('entered.mt5.row', { lot: format.number(mt5.volume) }), mt5.accountName, mt5.closed ? t('entered.mt5.closed') : null].filter((x) => x !== null).join(' · ')}</span>
          {info.state === 'in' && <span className={`font-mono tabular-nums ${mt5.profit < 0 ? 'text-danger' : 'text-success'}`} data-testid="entered-mt5-profit">{t('entered.mt5.profit', { profit: format.number(mt5.profit, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }), currency: mt5.currency })}</span>}
          {!mt5.closed && <Button size="sm" variant="outline" className="h-5 px-2 text-[11px]" hint={t('entered.mt5.wrong.hint')} data-testid="entered-mt5-wrong" onClick={() => void useEnteredMt5Store.getState().unlink(link.account_id, link.ticket)}>{t('entered.mt5.wrong')}</Button>}
        </span>
      )}
      {hit.candidate.verdict !== 'valid' && (
        <span className="flex items-center gap-1 text-warning" role="status" data-testid="entered-mark-invalid">
          <AlertTriangle size={11} aria-hidden="true" />
          {t('entered.mark.invalid')}
        </span>
      )}
    </div>
  );
}
