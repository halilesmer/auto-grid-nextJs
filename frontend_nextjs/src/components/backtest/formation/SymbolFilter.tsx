'use client';

import { ChevronDown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, useDropdownClose } from '@/components/ui/dropdown-menu';
import { FieldLabel } from '@/components/ui/tooltip';
import { FormationSymbolSelect } from '@/components/formation/FormationSelectors';
import { useT } from '@/i18n';
import type { SymbolSel } from '@/lib/formation/backtestFilter';
import { cn } from '@/lib/utils';

export interface SymbolOption {
  symbol: string;
  /** İşlem sayısı (öteki süzgeçlerin sonucunda) */
  count: number;
  /** Bu kümede ne satırı ne imleci var */
  scanned: boolean;
}

const item = 'flex-1 justify-start px-2 text-left';

function Panel({ accountId, selection, savedCount, recent, onPick, onAdd, onRemove }: {
  accountId: string;
  selection: SymbolSel;
  savedCount: number;
  recent: SymbolOption[];
  onPick: (sel: SymbolSel) => void;
  onAdd: (symbol: string) => void;
  onRemove: (symbol: string) => void;
}) {
  const t = useT();
  const close = useDropdownClose();
  const pick = (sel: SymbolSel) => {
    onPick(sel);
    close();
  };
  return (
    <div className="flex w-full flex-col gap-0.5 p-2" data-testid="bt-symbol-panel">
      <div className="mb-1 text-[11px] text-muted-foreground">{t('btf.symbol.system')}</div>
      <div className="mb-1 [&>div]:w-full" data-testid="bt-symbol-search">
        <FormationSymbolSelect
          accountId={accountId}
          value={null}
          onChange={(symbol) => {
            onAdd(symbol);
            close();
          }}
        />
      </div>
      <Button variant={selection.kind === 'fav' ? 'secondary' : 'ghost'} size="sm" className={item} wrapperClassName="w-full" hint={t('btf.symbol.fav.hint')} data-testid="bt-symbol-fav" aria-pressed={selection.kind === 'fav'} onClick={() => pick({ kind: 'fav' })}>
        {t('btf.symbol.fav')}
      </Button>
      <Button variant={selection.kind === 'all' ? 'secondary' : 'ghost'} size="sm" className={item} wrapperClassName="w-full" hint={t('btf.symbol.all.hint')} data-testid="bt-symbol-all" aria-pressed={selection.kind === 'all'} onClick={() => pick({ kind: 'all' })}>
        {t('btf.symbol.all', { count: savedCount })}
      </Button>
      <div className="px-2 pt-2 text-[11px] text-muted-foreground">{t('btf.symbol.recent', { count: recent.length })}</div>
      <div className="max-h-56 overflow-auto" data-testid="bt-symbol-recent">
        {recent.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">{t('btf.symbol.none')}</div>}
        {recent.map((o) => {
          const on = selection.kind === 'one' && selection.symbol.toUpperCase() === o.symbol.toUpperCase();
          return (
            <div key={o.symbol} className="flex items-center" data-testid="bt-symbol-item" data-symbol={o.symbol}>
              <Button variant={on ? 'secondary' : 'ghost'} size="sm" className={cn(item, 'font-mono text-xs')} wrapperClassName="min-w-0 flex-1" hint={t('btf.symbol.item.hint', { symbol: o.symbol })} aria-pressed={on} onClick={() => pick({ kind: 'one', symbol: o.symbol })}>
                {o.scanned ? t('btf.symbol.item', { symbol: o.symbol, count: o.count }) : t('btf.symbol.notScanned', { symbol: o.symbol })}
              </Button>
              <Button variant="ghost" size="icon-xs" hint={t('btf.symbol.remove.hint')} aria-label={t('btf.symbol.remove', { symbol: o.symbol })} data-testid="bt-symbol-remove" onClick={() => onRemove(o.symbol)}>
                <X size={12} aria-hidden="true" />
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Sembol süzgeci: Favoriler, Hepsi, daha önce seçilenler (× ile silinir) ve sistem araması (FormationSymbolSelect) */
export function SymbolFilter({ accountId, selection, label, savedCount, recent, onPick, onAdd, onRemove }: {
  accountId: string;
  selection: SymbolSel;
  /** Düğmedeki yazı */
  label: string;
  savedCount: number;
  recent: SymbolOption[];
  onPick: (sel: SymbolSel) => void;
  onAdd: (symbol: string) => void;
  onRemove: (symbol: string) => void;
}) {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-testid="bt-filter-symbol">
      <FieldLabel label={t('btf.symbol')} hint={t('btf.symbol.hint')} className="text-xs font-medium text-muted-foreground" />
      <DropdownMenu
        label={t('btf.symbol.search')}
        hint={t('btf.symbol.hint')}
        variant="outline"
        size="sm"
        align="left"
        className="min-w-0"
        panelClassName="w-80 overflow-visible"
        triggerProps={{ 'data-testid': 'bt-symbol-trigger', className: 'w-full justify-between' }}
        icon={
          <>
            <span className="min-w-0 truncate" data-testid="bt-symbol-label">{label}</span>
            <ChevronDown size={12} aria-hidden="true" className="ml-1 shrink-0 text-muted-foreground" />
          </>
        }
      >
        <Panel accountId={accountId} selection={selection} savedCount={savedCount} recent={recent} onPick={onPick} onAdd={onAdd} onRemove={onRemove} />
      </DropdownMenu>
    </div>
  );
}

