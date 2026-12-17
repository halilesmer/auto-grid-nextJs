'use client';

import { ArrowDown, ArrowUp, Check, Minus, Settings2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { useMemo } from 'react';
import { countersOf, resultKindOfMark, resultShownOf, rowDistanceOf, sectionsOf, type EnteredMark } from '@/lib/formation/enteredTrade';
import { candidatesOf, formlessItems, mt5ResultOf, type Mt5Account, type Mt5Item } from '@/lib/formation/mt5Match';
import { cn } from '@/lib/utils';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';

const cell = 'min-w-0 px-2.5 py-2 align-top text-xs';

function Section({ title, action, testId }: { title: string; action?: React.ReactNode; testId: string }) {
  return (
    <div className="flex items-center justify-between bg-muted/50 px-2.5 py-1" data-testid={testId}>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</span>
      {action}
    </div>
  );
}

type Mt5Info = NonNullable<ReturnType<typeof mt5ResultOf>>;

function SourceChip({ mark, mt5 }: { mark: EnteredMark; mt5: Mt5Info | null }) {
  const t = useT();
  const chip = 'rounded-full border border-border bg-card px-1.5 text-[11px] leading-4 text-muted-foreground';
  // FRM-79: eine MT5-Bindung zeigt Quelle und Kontoname (nie die Kontonummer)
  if (mt5) {
    return (
      <>
        <span className={chip} data-testid="entered-source" data-source={mt5.manual ? 'mt5Manual' : 'mt5'}>{t(mt5.manual ? 'entered.source.mt5Manual' : 'entered.source.mt5')}</span>
        <span className={cn(chip, 'max-w-full truncate')} data-testid="entered-account">{mt5.accountName}</span>
      </>
    );
  }
  return <span className={chip} data-testid="entered-source">{t(`entered.source.${mark.source}` as MessageKey)}</span>;
}

function Row({ mark, onPick, digits, price, mt5 }: { mark: EnteredMark; onPick: (mark: EnteredMark) => void; digits: (symbol: string) => number | null; price: (symbol: string) => number | null; mt5: Mt5Info | null }) {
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
  const mt5Text = mt5 && !mt5.closed ? [t('entered.mt5.row', { lot: format.number(mt5.volume) }), t('entered.mt5.profit', { profit: format.number(mt5.profit, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }), currency: mt5.currency })].join(' · ') : null;
  const detail = [breakeven ? t('entered.list.breakeven') : null, distText, mt5Text].filter((x) => x !== null).join(' · ');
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
        {mt5?.closed && <span className="font-mono tabular-nums" data-testid="entered-row-mt5-result">{t('entered.mt5.profit', { profit: format.number(mt5.profit, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }), currency: mt5.currency })}</span>}
        {shown && !mt5?.closed && <span className="font-mono tabular-nums">{shown.unit === 'pips' ? t('entered.result.pips', { n: format.number(shown.value, { maximumFractionDigits: 1, signDisplay: 'exceptZero' }) }) : t('formation.trade.away.price', { n: format.number(shown.value, { maximumFractionDigits: 5, signDisplay: 'exceptZero' }) })}</span>}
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
          <span className="mt-1 flex flex-wrap items-center gap-1"><SourceChip mark={mark} mt5={mt5} /></span>
        </span>
      </button>
    </Tooltip>
  );
}

/** MT5-Zeile ohne Formation (1216-A9.5): offene Position oder wartende Order, die zu keinem Kandidaten passt, mit „Formasyona bağla“ */
function FormlessRow({ item, account, onBind }: { item: Mt5Item; account: Mt5Account | undefined; onBind: (item: Mt5Item) => void }) {
  const t = useT();
  const format = useFormat();
  const buy = item.side === 'buy';
  const open = account?.positions.find((p) => p.ticket === item.ticket);
  const lots = (open ?? account?.orders.find((o) => o.ticket === item.ticket))?.volume ?? 0;
  const price = format.number(item.price, { maximumFractionDigits: 5 });
  return (
    <div className="grid w-full grid-cols-[minmax(0,1.1fr)_4.5rem_minmax(0,1.3fr)] border-t border-border/60" data-testid="entered-row-formless" data-ticket={item.ticket} data-kind={item.kind}>
      <span className={cell}>
        <b className="block truncate">{item.symbol}</b>
        <span className="block truncate text-muted-foreground">{t('entered.list.noForm')}</span>
      </span>
      <span className={cell}>
        <span className={cn('flex items-center gap-0.5', buy ? 'text-success' : 'text-danger')}>
          {buy ? <ArrowUp size={11} aria-hidden="true" /> : <ArrowDown size={11} aria-hidden="true" />}
          {t(`formation.side.${item.side}` as MessageKey)}
        </span>
        <span className="block font-mono tabular-nums text-foreground">{price}</span>
      </span>
      <span className={cell}>
        <span className="block">{item.kind === 'order' ? t('entered.list.mt5.order', { price }) : t('entered.list.mt5.position')}</span>
        <span className="mt-0.5 block text-muted-foreground" data-testid="entered-row-detail">
          {[t('entered.mt5.row', { lot: format.number(lots) }), open && account ? t('entered.mt5.profit', { profit: format.number(open.profit, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }), currency: account.currency }) : null].filter((x) => x !== null).join(' · ')}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1">
          <span className="rounded-full border border-border bg-card px-1.5 text-[11px] leading-4 text-muted-foreground" data-testid="entered-source">{t('entered.source.mt5')}</span>
          {account && <span className="max-w-full truncate rounded-full border border-border bg-card px-1.5 text-[11px] leading-4 text-muted-foreground" data-testid="entered-account">{account.name}</span>}
        </span>
        <span className="mt-1 block">
          <Button size="sm" wrapperClassName="w-full min-w-0" variant="outline" className="h-auto max-w-full whitespace-normal px-2 py-0.5 text-left text-[11px] leading-tight" hint={t('entered.list.bind.hint')} data-testid="entered-bind-open" onClick={() => onBind(item)}>{t('entered.list.bind')}</Button>
        </span>
      </span>
    </div>
  );
}

/**
 * Reiter „Girdiklerim“ der Karte (1216-A9.6, A9.3 = C, A9.11): alle gekennzeichneten Produkte des Nutzers, nicht nur das der Karte.
 * Abschnitte Bekleyen emirler, Açık und Biten (mit „Temizle“). Ein Klick auf eine Zeile stellt Karte und Chart auf das Produkt.
 */
export function EnteredTradesTab({ onPick, onBind, digits, price }: { onPick: (mark: EnteredMark) => void; onBind: (item: Mt5Item) => void; digits: (symbol: string) => number | null; price: (symbol: string) => number | null }) {
  const t = useT();
  const marks = useEnteredTradesStore((s) => s.marks);
  const failed = useEnteredTradesStore((s) => s.failed);
  const clear = useEnteredTradesStore((s) => s.clear);
  const accounts = useEnteredMt5Store((s) => s.accounts);
  const links = useEnteredMt5Store((s) => s.links);
  const hits = useEnteredMt5Store((s) => s.hits);
  const ratio = useEnteredPrefsStore((s) => s.ratio);
  const formless = useMemo(
    () => (accounts && marks ? formlessItems(accounts, links, Object.entries(hits).flatMap(([symbol, list]) => candidatesOf(symbol, list)), ratio, marks) : []),
    [accounts, links, hits, ratio, marks],
  );
  // Kurz zuvor geschlossene MT5-Positionen ohne Formation (1216-A9.7.1): zählen in „Biten“, auch wenn bei der Schließung keine Seite offen war
  const closedFormless = useMemo(() => {
    const bound = new Set(links.filter((l) => l.key !== null).map((l) => `${l.account_id}#${l.ticket}`));
    return (accounts ?? []).flatMap((a) => a.closed.filter((c) => !bound.has(`${a.account_id}#${c.ticket}`)).map((c) => ({ account: a, closed: c }))).sort((x, y) => y.closed.time_close - x.closed.time_close).slice(0, 5);
  }, [accounts, links]);
  const format = useFormat();
  if (marks === null) {
    return <p className="px-3 py-2 text-xs text-muted-foreground" data-testid={failed ? 'entered-failed' : 'entered-loading'}>{failed ? t('entered.list.failed') : t('entered.list.loading')}</p>;
  }
  const sections = sectionsOf(marks);
  const count = countersOf(marks);
  if (sections.orders.length + sections.open.length + sections.ended.length + formless.length + closedFormless.length === 0) {
    return <p className="px-3 py-2 text-xs text-muted-foreground" data-testid="entered-empty">{t('entered.list.empty')}</p>;
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" data-testid="entered-list">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1">
        <p className="text-xs text-muted-foreground" data-testid="entered-header">{t('entered.list.all', { orders: count.orders, open: count.open, ended: count.ended })}</p>
        <Button size="icon-sm" variant="ghost" className="size-6" hint={t('entered.list.gear.hint')} aria-label={t('entered.list.gear')} data-testid="entered-gear" onClick={() => useSettingsDialogStore.getState().showEntered()}><Settings2 size={13} aria-hidden="true" /></Button>
      </div>
      {sections.orders.length > 0 && (
        <section data-testid="entered-orders">
          <Section testId="entered-orders-head" title={t('entered.list.orders', { count: sections.orders.length })} />
          {sections.orders.map((m) => <Row key={m.key} mark={m} onPick={onPick} digits={digits} price={price} mt5={accounts ? mt5ResultOf(m.key, accounts, links, marks) : null} />)}
        </section>
      )}
      {sections.open.length > 0 && (
        <section data-testid="entered-open">
          <Section testId="entered-open-head" title={t('entered.list.open', { count: sections.open.length })} />
          {sections.open.map((m) => <Row key={m.key} mark={m} onPick={onPick} digits={digits} price={price} mt5={accounts ? mt5ResultOf(m.key, accounts, links, marks) : null} />)}
        </section>
      )}
      {formless.length > 0 && (
        <section data-testid="entered-formless">
          <Section testId="entered-formless-head" title={t('entered.list.noForm')} />
          {formless.map((item) => <FormlessRow key={`${item.accountId}#${item.ticket}`} item={item} account={accounts?.find((a) => a.account_id === item.accountId)} onBind={onBind} />)}
        </section>
      )}
      {closedFormless.length > 0 && (
        <section data-testid="entered-closed-formless">
          <Section testId="entered-closed-formless-head" title={t('entered.mt5.closed')} />
          {closedFormless.map(({ account, closed }) => (
            <div key={`${account.account_id}#${closed.ticket}`} className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)] border-t border-border/60 text-muted-foreground" data-testid="entered-row-closed-formless">
              <span className={cell}><b className="block truncate">{closed.symbol}</b><span className="block truncate">{t('entered.list.noForm')} · {account.name}</span></span>
              <span className={cn(cell, 'font-mono tabular-nums', closed.profit < 0 ? 'text-danger' : 'text-success')}>{t('entered.mt5.profit', { profit: format.number(closed.profit, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }), currency: account.currency })}</span>
            </div>
          ))}
        </section>
      )}
      {sections.ended.length > 0 && (
        <section data-testid="entered-ended">
          <Section
            testId="entered-ended-head"
            title={t('entered.list.ended', { count: sections.ended.length })}
            action={<Button size="sm" variant="outline" className="h-5 px-2 text-[11px]" hint={t('entered.list.clear.hint')} data-testid="entered-clear" onClick={() => void clear()}>{t('entered.list.clear')}</Button>}
          />
          {sections.ended.map((m) => <Row key={m.key} mark={m} onPick={onPick} digits={digits} price={price} mt5={accounts ? mt5ResultOf(m.key, accounts, links, marks) : null} />)}
        </section>
      )}
    </div>
  );
}
