'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { candidatesOf, linkId, pendingChoices } from '@/lib/formation/mt5Match';
import { cn } from '@/lib/utils';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';

/**
 * „Bu pozisyon hangi formasyonun?“ (1216-A9.5): eine MT5-Position, die zu mehr als einem Kandidaten passt und keinen Handkennzeichen-Kandidaten hat, fragt in der Karte.
 * Je Position ein Block mit den Kandidaten; „Bağla“ bindet (von Hand), „Hiçbiri“ lässt sie ohne Formation. Gezeigt wird nur, was zum Produkt der Karte gehört.
 */
export function EnteredChoose({ symbol, digits }: { symbol: string | null; digits: number | null }) {
  const t = useT();
  const format = useFormat();
  const accounts = useEnteredMt5Store((s) => s.accounts);
  const links = useEnteredMt5Store((s) => s.links);
  const hits = useEnteredMt5Store((s) => s.hits);
  const marks = useEnteredTradesStore((s) => s.marks);
  const ratio = useEnteredPrefsStore((s) => s.ratio);
  const priceText = (v: number) => format.number(v, digits === null ? { maximumFractionDigits: 5 } : { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const [picked, setPicked] = useState<Record<string, string>>({});
  const choices = useMemo(() => {
    if (!accounts || !marks || !symbol) return [];
    const candidates = Object.entries(hits).flatMap(([s, list]) => candidatesOf(s, list));
    return pendingChoices(accounts, links, candidates, ratio, marks).filter((c) => c.item.symbol.toUpperCase() === symbol.toUpperCase());
  }, [accounts, links, hits, marks, ratio, symbol]);
  if (choices.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3 py-2" data-testid="entered-choose">
      {choices.map(({ item, candidates }) => {
        const id = linkId(item.accountId, item.ticket);
        const chosen = picked[id] ?? candidates[0].key;
        const lots = accounts?.find((a) => a.account_id === item.accountId)?.positions.find((p) => p.ticket === item.ticket)?.volume ?? 0;
        return (
          <div key={id} className="flex flex-col gap-1.5" role="group" aria-label={t('entered.choose.title')} data-testid="entered-choose-item" data-ticket={item.ticket}>
            <p className="text-sm font-semibold">{t('entered.choose.title')}</p>
            <p className="text-xs text-muted-foreground">{t('entered.choose.position', { symbol: item.symbol, side: t(`formation.side.${item.side}` as MessageKey), lot: format.number(lots), price: priceText(item.price) })}</p>
            <div className="flex flex-col gap-1" role="radiogroup" aria-label={t('entered.choose.title')}>
              {candidates.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="radio"
                  aria-checked={chosen === c.key}
                  data-testid="entered-choose-candidate"
                  onClick={() => setPicked((p) => ({ ...p, [id]: c.key }))}
                  className={cn('cursor-pointer rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', chosen === c.key ? 'border-primary bg-primary/15' : 'border-border hover:bg-accent')}
                >
                  {t(`formation.form.${c.hit.form}` as MessageKey)} · {c.hit.tf} · <span className="font-mono tabular-nums">{priceText(c.entry)}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <Button size="sm" hint={t('entered.choose.link.hint')} data-testid="entered-choose-link" onClick={() => { const c = candidates.find((x) => x.key === chosen); if (c) void useEnteredMt5Store.getState().linkTo(item, c, true); }}>{t('entered.choose.link')}</Button>
              <Button size="sm" variant="outline" hint={t('entered.choose.none.hint')} data-testid="entered-choose-none" onClick={() => void useEnteredMt5Store.getState().keepFormless(item)}>{t('entered.choose.none')}</Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
