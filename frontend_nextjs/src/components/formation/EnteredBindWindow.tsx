'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { bindCandidates, candidatesOf, type Mt5Item } from '@/lib/formation/mt5Match';
import { cn } from '@/lib/utils';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';

/**
 * Fenster „Formasyona bağla“ (1216-A9.10.2): Kandidaten mit gleichem Produkt und gleicher Richtung, nächster Einstieg oben. Jeder Kandidat nennt seinen Grund
 * (außerhalb der Schwelle, nach der Position gültig geworden, „Hayır“ gesagt); ein Grund sperrt die Wahl nicht. Die Schwelle ist für eine Handbindung keine Grenze.
 */
export function EnteredBindWindow({ item, onClose, digitsOf }: { item: Mt5Item | null; onClose: () => void; digitsOf: (symbol: string) => number | null }) {
  const t = useT();
  const format = useFormat();
  const ratio = useEnteredPrefsStore((s) => s.ratio);
  const marksRaw = useEnteredTradesStore((s) => s.marks);
  const hits = useEnteredMt5Store((s) => s.hits);
  const accounts = useEnteredMt5Store((s) => s.accounts);
  const [picked, setPicked] = useState<string | null>(null);
  const symbolHits = item ? hits[item.symbol.toUpperCase()] : undefined;
  const rows = useMemo(() => (item && symbolHits ? bindCandidates(item, candidatesOf(item.symbol, symbolHits), ratio, marksRaw ?? []) : []), [item, symbolHits, ratio, marksRaw]);
  if (!item) return null;
  const volume = accounts?.flatMap((a) => (a.account_id === item.accountId ? [...a.positions, ...a.orders] : [])).find((x) => x.ticket === item.ticket)?.volume ?? 0;
  let emptyKey: 'entered.bind.notScanned' | 'entered.bind.empty' | null = null;
  if (symbolHits === undefined) emptyKey = 'entered.bind.notScanned';
  else if (rows.length === 0) emptyKey = 'entered.bind.empty';
  const digits = digitsOf(item.symbol);
  const priceText = (v: number) => format.number(v, digits === null ? { maximumFractionDigits: 5 } : { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const selected = rows.find((r) => r.candidate.key === picked) ?? null;
  const close = () => {
    setPicked(null);
    onClose();
  };
  const link = async () => {
    if (!selected) return;
    // Ein „Hayır“ dieses Kandidaten fällt mit der Wahl: die Bindung geht vor
    if (await useEnteredMt5Store.getState().linkTo(item, selected.candidate, true)) close();
  };
  return (
    <Modal open onClose={close} windowId="entered-bind" title={t('entered.bind.title')} className="max-w-[520px]">
      <div className="flex flex-col gap-3" data-testid="entered-bind">
        <p className="text-sm" data-testid="entered-bind-item">{t('entered.bind.item', { symbol: item.symbol, side: t(`formation.side.${item.side}` as MessageKey), lot: format.number(volume), time: format.mt5DateTime(item.time), price: priceText(item.price) })}</p>
        {emptyKey && (
          <p className="rounded-lg border border-border bg-muted/50 p-3 text-sm text-muted-foreground" data-testid={emptyKey === 'entered.bind.empty' ? 'entered-bind-none' : 'entered-bind-empty'}>{t(emptyKey, { symbol: item.symbol })}</p>
        )}
        {!emptyKey && (
          <>
            <p className="text-xs text-muted-foreground">{t('entered.bind.order')}</p>
            <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto" role="radiogroup" aria-label={t('entered.bind.title')}>
              {rows.map(({ candidate, reason }) => (
                <li key={candidate.key}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={picked === candidate.key}
                    data-testid="entered-bind-candidate"
                    data-key={candidate.key}
                    data-reason={reason ?? ''}
                    onClick={() => setPicked(candidate.key)}
                    className={cn('flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', picked === candidate.key ? 'border-primary bg-primary/15' : 'border-border hover:bg-accent')}
                  >
                    <span className="font-medium">{t(`formation.form.${candidate.hit.form}` as MessageKey)} · {candidate.hit.tf}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="font-mono tabular-nums" data-testid="entered-bind-entry">{priceText(candidate.entry)}</span>
                      <span data-testid="entered-bind-dist">{t('entered.bind.ratio', { ratio: format.number(Math.abs(item.price - candidate.entry) / Math.abs(candidate.entry - candidate.stop), { maximumFractionDigits: 2 }) })}</span>
                    </span>
                    {reason && (
                      <span className="text-xs text-warning" data-testid="entered-bind-reason">
                        {reason === 'outside' && t('entered.bind.reason.outside', { ratio: format.number(ratio) })}
                        {reason === 'afterOpen' && t('entered.bind.reason.afterOpen', { time: format.mt5DateTime(candidate.validFrom) })}
                        {reason === 'declined' && t('entered.bind.reason.declined')}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <p className="flex items-center gap-1 text-xs text-muted-foreground" data-testid="entered-bind-footer">
            {t('entered.bind.footer', { ratio: format.number(ratio) })} ·
            <button type="button" className="cursor-pointer text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="entered-bind-change" onClick={() => { close(); useSettingsDialogStore.getState().showEntered(); }}>{t('entered.bind.change')}</button>
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" hint={t('entered.bind.keep.hint')} data-testid="entered-bind-keep" onClick={close}>{t('entered.bind.keep')}</Button>
            <Button size="sm" variant="primary" hint={t('entered.bind.link.hint')} disabled={!selected} data-testid="entered-bind-link" onClick={() => void link()}>{t('entered.bind.link')}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
