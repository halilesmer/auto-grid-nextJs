'use client';

import { ArrowDown, ArrowUp, Check, Minus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { countersOf, resultKindOfMark, resultShownOf, rowDistanceOf, sectionsOf, type EnteredMark } from '@/lib/formation/enteredTrade';
import { cn } from '@/lib/utils';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';

const cell = 'px-2.5 py-2 align-top text-xs';

function Section({ title, action, testId }: { title: string; action?: React.ReactNode; testId: string }) {
  return (
    <div className="flex items-center justify-between bg-muted/50 px-2.5 py-1" data-testid={testId}>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</span>
      {action}
    </div>
  );
}

function SourceChip({ mark }: { mark: EnteredMark }) {
  const t = useT();
  return <span className="rounded-full border border-border bg-card px-1.5 text-[11px] leading-4 text-muted-foreground" data-testid="entered-source">{t(`entered.source.${mark.source}` as MessageKey)}</span>;
}

function Row({ mark, onPick, digits, price }: { mark: EnteredMark; onPick: (mark: EnteredMark) => void; digits: (symbol: string) => number | null; price: (symbol: string) => number | null }) {
  const t = useT();
  const format = useFormat();
  const rec = mark.trade;
  const d = digits(mark.symbol);
  const fraction = d === null ? undefined : { minimumFractionDigits: d, maximumFractionDigits: d };
  const buy = mark.side === 'buy';
  // Zeile unter dem Zustand (B1): Stop auf Einstand und Abstand zum nächsten Niveau, wenn der Preis des Produkts bekannt ist
  const dist = rowDistanceOf(mark, price(mark.symbol), d);
  const distText = dist ? t(`entered.list.to.${dist.target}` as MessageKey, { d: dist.unit === 'pips' ? t('entered.result.pips', { n: format.number(dist.value, { maximumFractionDigits: 1 }) }) : t('formation.trade.away.price', { n: format.number(dist.value, { maximumFractionDigits: 5 }) }) }) : null;
  const breakeven = mark.kind === 'trade' && !mark.ended && (mark.trade?.status === 'tp1' || mark.trade?.status === 'tp12');
  const detail = [breakeven ? t('entered.list.breakeven') : null, distText].filter((x) => x !== null).join(' · ');
  const entry = rec ? rec.entry : mark.order_price;
  const ended = mark.kind === 'trade' && mark.ended;
  let status: React.ReactNode;
  if (mark.kind === 'order') {
    status = <span className="rounded-full border border-dashed border-foreground bg-card px-2 text-[11px]" data-testid="entered-row-status">{t('entered.pill.order', { price: entry === null ? '' : format.number(entry, fraction) })}</span>;
  } else if (ended) {
    const kind = resultKindOfMark(mark);
    const Icon = { stop: X, breakeven: Minus, exit: Minus, tp12: Check, tp123: Check, target: Check }[kind];
    const shown = resultShownOf(mark);
    const tone = kind === 'stop' || (shown?.value ?? 0) < 0 ? 'text-danger' : 'text-success';
    status = (
      <span className={cn('inline-flex flex-wrap items-center gap-1', tone)} data-testid="entered-row-status" data-kind={kind}>
        <Icon size={10} strokeWidth={3} aria-hidden="true" />
        {kind === 'exit' ? t('entered.result.exit') : t(`formation.hist.result.${kind}` as MessageKey)}
        {shown && <span className="font-mono tabular-nums">{shown.unit === 'pips' ? t('entered.result.pips', { n: format.number(shown.value, { maximumFractionDigits: 1, signDisplay: 'exceptZero' }) }) : t('formation.trade.away.price', { n: format.number(shown.value, { maximumFractionDigits: 5, signDisplay: 'exceptZero' }) })}</span>}
      </span>
    );
  } else {
    const key = rec?.status === 'tp1' || rec?.status === 'tp12' ? rec.status : 'open';
    status = (
      <span className="inline-flex items-center gap-1" data-testid="entered-row-status">
        <span className="inline-block size-1.5 rounded-full bg-success" aria-hidden="true" />
        {t(`entered.list.status.${key}` as MessageKey)}
      </span>
    );
  }
  return (
    <Tooltip content={t('entered.list.row.hint')} role="presentation" className="block w-full">
      <button type="button" data-testid="entered-row" data-key={mark.key} data-kind={mark.kind} onClick={() => onPick(mark)} className={cn('grid w-full cursor-pointer grid-cols-[minmax(0,1.1fr)_4.5rem_minmax(0,1.3fr)] border-t border-border/60 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', ended && 'text-muted-foreground')}>
        <span className={cell}>
          <b className="block truncate">{mark.symbol}</b>
          <span className="block truncate text-muted-foreground">{t(`formation.form.${mark.form}` as MessageKey)} · {mark.tf}</span>
        </span>
        <span className={cell}>
          <span className={cn('flex items-center gap-0.5', buy ? 'text-success' : 'text-danger')}>
            {buy ? <ArrowUp size={11} aria-hidden="true" /> : <ArrowDown size={11} aria-hidden="true" />}
            {t(`formation.side.${mark.side}` as MessageKey)}
          </span>
          <span className="block font-mono tabular-nums text-foreground">{entry === null ? '' : format.number(entry, fraction)}</span>
        </span>
        <span className={cell}>
          {status}
          {detail && <span className="mt-0.5 block text-muted-foreground" data-testid="entered-row-detail">{detail}</span>}
          <span className="mt-1 flex flex-wrap items-center gap-1"><SourceChip mark={mark} /></span>
        </span>
      </button>
    </Tooltip>
  );
}

/**
 * Reiter „Girdiklerim“ der Karte (1216-A9.6, A9.3 = C, A9.11): alle gekennzeichneten Produkte des Nutzers, nicht nur das der Karte.
 * Abschnitte Bekleyen emirler, Açık und Biten (mit „Temizle“). Ein Klick auf eine Zeile stellt Karte und Chart auf das Produkt.
 */
export function EnteredTradesTab({ onPick, digits, price }: { onPick: (mark: EnteredMark) => void; digits: (symbol: string) => number | null; price: (symbol: string) => number | null }) {
  const t = useT();
  const marks = useEnteredTradesStore((s) => s.marks);
  const failed = useEnteredTradesStore((s) => s.failed);
  const clear = useEnteredTradesStore((s) => s.clear);
  if (marks === null) {
    return <p className="px-3 py-2 text-xs text-muted-foreground" data-testid={failed ? 'entered-failed' : 'entered-loading'}>{failed ? t('entered.list.failed') : t('entered.list.loading')}</p>;
  }
  const sections = sectionsOf(marks);
  const count = countersOf(marks);
  if (sections.orders.length + sections.open.length + sections.ended.length === 0) {
    return <p className="px-3 py-2 text-xs text-muted-foreground" data-testid="entered-empty">{t('entered.list.empty')}</p>;
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="entered-list">
      <p className="px-2.5 py-2 text-xs text-muted-foreground" data-testid="entered-header">{t('entered.list.all', { orders: count.orders, open: count.open, ended: count.ended })}</p>
      {sections.orders.length > 0 && (
        <section data-testid="entered-orders">
          <Section testId="entered-orders-head" title={t('entered.list.orders', { count: sections.orders.length })} />
          {sections.orders.map((m) => <Row key={m.key} mark={m} onPick={onPick} digits={digits} price={price} />)}
        </section>
      )}
      {sections.open.length > 0 && (
        <section data-testid="entered-open">
          <Section testId="entered-open-head" title={t('entered.list.open', { count: sections.open.length })} />
          {sections.open.map((m) => <Row key={m.key} mark={m} onPick={onPick} digits={digits} price={price} />)}
        </section>
      )}
      {sections.ended.length > 0 && (
        <section data-testid="entered-ended">
          <Section
            testId="entered-ended-head"
            title={t('entered.list.ended', { count: sections.ended.length })}
            action={<Button size="sm" variant="outline" className="h-5 px-2 text-[11px]" hint={t('entered.list.clear.hint')} data-testid="entered-clear" onClick={() => void clear()}>{t('entered.list.clear')}</Button>}
          />
          {sections.ended.map((m) => <Row key={m.key} mark={m} onPick={onPick} digits={digits} price={price} />)}
        </section>
      )}
    </div>
  );
}
