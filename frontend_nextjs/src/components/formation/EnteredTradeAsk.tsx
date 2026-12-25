'use client';

import { useState } from 'react';
import { ContextMenu, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator } from '@/components/ui/context-menu';
import { usePhoneSheet } from '@/components/ui/phone-sheet';
import type { Balloon, useEnteredCard } from '@/hooks/useEnteredCard';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { resultKindOfMark } from '@/lib/formation/enteredTrade';
import { mt5ResultOf } from '@/lib/formation/mt5Match';
import type { ScanHit } from '@/lib/formation/scan';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import { ExitResult } from './EnteredMarkLines';

type Card = ReturnType<typeof useEnteredCard>;

/** Zeile „Ürün · Formasyon · Zeiteinheit · Seite · Einstieg“ unter dem Titel des Ballons */
function Subtitle({ hit, symbol, digits }: { hit: ScanHit; symbol: string; digits: number | null }) {
  const t = useT();
  const format = useFormat();
  const entry = hit.candidate.trade?.entry;
  const fraction = digits === null ? undefined : { minimumFractionDigits: digits, maximumFractionDigits: digits };
  return (
    <ContextMenuLabel>
      {symbol} · {t(`formation.form.${hit.form}` as MessageKey)} · {hit.tf} · {t(`formation.side.${hit.candidate.side}` as MessageKey)}
      {entry != null && ` · ${format.number(entry, fraction)}`}
    </ContextMenuLabel>
  );
}

/**
 * Ballon an der Pille (1216-A9.11, A9.12 = A): Frage vor dem Einstieg (Emir), Frage nach dem Einstieg (Handel), Ausstiege eines Kennzeichens,
 * verschobener Einstieg. „Yanlış işaretledim“ und „Emri iptal ettim“ verlangen einen zweiten Schritt (Bestätigung).
 */
export function EnteredTradeAsk({ balloon, symbol, digits, card }: { balloon: Balloon; symbol: string; digits: number | null; card: Card }) {
  const t = useT();
  const phone = usePhoneSheet();
  const format = useFormat();
  const { hit, info } = balloon;
  const { actions, resultNow } = card;
  const mark = info.mark;
  const accounts = useEnteredMt5Store((s) => s.accounts);
  const links = useEnteredMt5Store((s) => s.links);
  const marks = useEnteredTradesStore((s) => s.all);
  const mt5 = mark && accounts && marks ? mt5ResultOf(mark.key, accounts, links, marks) : null;
  // FRM-78: im Chart ist es ein Menü mit den Wahlmöglichkeiten des Ballons (ein Schlüssel, dieselben Aktionen); „Hayır“ gibt es nur in der Karte
  const chart = balloon.source === 'chart';
  const conditions = <ContextMenuItem hint={t('entered.menu.conditions.hint')} onSelect={() => actions.showConditions()}>{t('entered.menu.conditions')}</ContextMenuItem>;
  const [confirm, setConfirm] = useState<'delete' | 'unfill' | null>(null);
  const fraction = digits === null ? undefined : { minimumFractionDigits: digits, maximumFractionDigits: digits };
  const price = (v: number) => format.number(v, fraction);

  let title: string;
  let body: React.ReactNode;
  if (confirm && mark) {
    title = t('entered.confirm.title');
    body = (
      <>
        <ContextMenuItem tone="danger" hint={t('entered.confirm.yes.hint')} onSelect={() => void (confirm === 'unfill' ? actions.unfill(mark) : actions.remove(mark))}>{t('entered.confirm.yes')}</ContextMenuItem>
        <ContextMenuItem hint={t('entered.confirm.no.hint')} onSelect={() => setConfirm(null)} keepOpen>{t('entered.confirm.no')}</ContextMenuItem>
      </>
    );
  } else if (info.state === 'ask' && info.phase === 'before') {
    title = t('entered.askOrder.title');
    body = chart ? (
      <>
        <ContextMenuItem hint={t('entered.menu.order.hint')} onSelect={() => void actions.orderYes(hit)}>{t('entered.menu.order')}</ContextMenuItem>
        {conditions}
      </>
    ) : <ContextMenuItem hint={t('entered.askOrder.yes.hint')} onSelect={() => void actions.orderYes(hit)}>{t('entered.askOrder.yes')}</ContextMenuItem>;
  } else if (info.state === 'ask') {
    title = t('entered.ask.title');
    body = chart ? (
      <>
        <ContextMenuItem hint={t('entered.menu.enter.hint')} onSelect={() => void actions.tradeAnswer(hit, true)}>{t('entered.menu.enter')}</ContextMenuItem>
        {conditions}
      </>
    ) : (
      <>
        <ContextMenuItem hint={t('entered.ask.yes.hint')} onSelect={() => void actions.tradeAnswer(hit, true)}>{t('entered.ask.yes')}</ContextMenuItem>
        <ContextMenuItem hint={t('entered.ask.no.hint')} onSelect={() => void actions.tradeAnswer(hit, false)}>{t('entered.ask.no')}</ContextMenuItem>
      </>
    );
  } else if (info.state === 'moved' && info.moved && mark) {
    title = t('entered.moved.title', { from: price(info.moved.from), to: price(info.moved.to) });
    body = (
      <>
        <ContextMenuItem hint={t('entered.moved.moved.hint')} onSelect={() => void actions.movedYes(mark, info.moved!.to)}>{t('entered.moved.moved')}</ContextMenuItem>
        <ContextMenuItem hint={t('entered.moved.keep.hint')} onSelect={() => void actions.movedKeep(mark, info.moved!.to)}>{t('entered.moved.keep')}</ContextMenuItem>
        <ContextMenuItem tone="danger" hint={t('entered.moved.cancel.hint')} onSelect={() => void actions.remove(mark)}>{t('entered.moved.cancel')}</ContextMenuItem>
      </>
    );
  } else if (info.state === 'order' && mark) {
    title = t('entered.mark.waiting', { price: price(mark.order_price ?? 0) });
    body = <ContextMenuItem tone="danger" hint={t('entered.orderCancel.hint')} onSelect={() => setConfirm('delete')} keepOpen>{t('entered.orderCancel')}</ContextMenuItem>;
  } else if (mark) {
    const out = info.state === 'out' || info.state === 'done';
    title = t(info.state === 'out' ? 'entered.exited.title' : 'entered.pill.in');
    if (info.state === 'done') title = t('entered.done', { result: t(`formation.hist.result.${resultKindOfMark(mark)}` as MessageKey) });
    body = (
      <>
        {out ? chart && conditions : <ContextMenuItem hint={t('entered.exit.hint')} onSelect={() => void actions.exit(mark)} disabled={mark.kind !== 'trade' || resultNow === null}>{t('entered.exit')}</ContextMenuItem>}
        {mark.from_fill ? (
          <ContextMenuItem tone="danger" hint={t('entered.notFilled.hint')} onSelect={() => void actions.unfill(mark)}>{t('entered.notFilled')}</ContextMenuItem>
        ) : (
          <ContextMenuItem tone="danger" hint={t('entered.wrong.hint')} onSelect={() => setConfirm('delete')} keepOpen>{t('entered.wrong')}</ContextMenuItem>
        )}
      </>
    );
  } else {
    return null;
  }

  // Aktueller Stand: Abstand zum Einstieg (Emir) oder Ergebnis (Handel)
  let now: string | null = null;
  if (resultNow && !confirm && info.state !== 'out' && info.state !== 'done') {
    if (info.state === 'order' || info.state === 'moved' || (info.state === 'ask' && info.phase === 'before')) {
      now = resultNow.pips === null ? t('entered.mark.distance.price', { price: price(resultNow.distance) }) : t('entered.mark.distance', { pips: format.number(Math.abs(resultNow.pips), { maximumFractionDigits: 1 }) });
    } else {
      now = resultNow.pips === null ? t('entered.mark.now.price', { price: price(resultNow.price) }) : t('entered.mark.now', { price: price(resultNow.price), pips: format.number(resultNow.pips, { maximumFractionDigits: 1, signDisplay: 'exceptZero' }) });
    }
  }

  return (
    <ContextMenu x={balloon.x} y={balloon.y} label={t('entered.balloon.label')} heading={phone ? <span data-testid="entered-balloon-title">{title}</span> : undefined} onClose={card.close} className="w-72" data-testid={chart ? 'entered-menu' : 'entered-balloon'}>
      {!phone && <p className="px-2 pt-1 text-sm font-semibold" data-testid="entered-balloon-title">{title}</p>}
      <Subtitle hit={hit} symbol={symbol} digits={digits} />
      {now && <p className="px-2 pb-1.5 text-xs text-muted-foreground" data-testid="entered-balloon-now">{now}</p>}
      {info.state === 'out' && mark?.exit && !confirm && (
        <p className="px-2 pb-1.5 text-xs text-muted-foreground" data-testid="entered-balloon-exit">
          {t('entered.mark.exitPrice', { price: price(mark.exit.price) })}
          {mt5?.closed ? <>{' · '}<span className={mt5.profit < 0 ? 'text-danger' : 'text-success'}>{t('entered.mt5.profit', { profit: format.number(mt5.profit, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }), currency: mt5.currency })}</span></> : <ExitResult mark={mark} />}
          {' · '}{format.mt5DateTime(mark.exit.time)}
        </p>
      )}
      <ContextMenuSeparator />
      {body}
    </ContextMenu>
  );
}
