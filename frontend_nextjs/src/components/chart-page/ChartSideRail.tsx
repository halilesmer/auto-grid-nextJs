'use client';

import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { Bookmark, LayoutList, X } from 'lucide-react';

import { CardTitle } from '@/components/chart-page/CardTitle';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { CARD_TABS, type CardTab } from '@/hooks/useFormationSidebar';
import { cn } from '@/lib/utils';

/** Reiter der Karte hinter dem Knopf „Karte“; Favoriten haben einen eigenen Knopf */
export const RAIL_CARD_TABS = CARD_TABS.filter((x): x is Exclude<CardTab, 'favorites'> => x !== 'favorites');

/** Header row of the card panel and of the favorites panel: the same height, so the two X are on one line (1215-A1.2) */
const PANEL_HEAD = 'flex shrink-0 items-center gap-1 border-b border-border pl-3 pr-1';

/**
 * Rechte Leiste und Seitenpanel der Chartseite ab lg (Halils Entwurf vom 2026-11-09, ersetzt die schwebende Karte, 1107-A21.22):
 * eine 40 px breite Leiste ganz rechts mit zwei Knöpfen (oben „Favoriten“, darunter „Karte“), daneben das Panel (288 px), wenn es offen ist.
 * Karte und Favoriten sind getrennte Panels (1201-A1): von links nach rechts Chart | Karte | Favoriten | Leiste; schließen die Favoriten, rückt die Karte an die Leiste.
 * Die Panels schieben den Chart zur Seite (`panelCount` in `ChartPage`: `right-10`, ein Panel `lg:right-82`, zwei `lg:right-154`), sie liegen nie über dem Chart
 * und nie über der Preisachse. Die Breiten w-10 und w-72 stehen in `ChartPage` als right-10, lg:right-82 und lg:right-154.
 */
export function ChartSideRail({ title, form, cardOpen, favoritesOpen, tab, onToggle, onTab, conditions, favorites, favoritesAction, overview, trades, entered, enteredCount }: {
  title: string;
  /** Name of the formation shown on the chart, beside the title (1112-A1) */
  form?: string;
  /** Karte und Favoriten sind getrennt auf/zu (1201-A1.5); die Karte steht links neben den Favoriten, ohne sie neben der Leiste */
  cardOpen: boolean;
  favoritesOpen: boolean;
  tab: Exclude<CardTab, 'favorites'>;
  /** Klick auf einen Knopf der Leiste: öffnet oder schließt nur dieses Panel */
  onToggle: (group: 'card' | 'favorites') => void;
  onTab: (tab: Exclude<CardTab, 'favorites'>) => void;
  conditions: ReactNode;
  favorites: ReactNode;
  /** Knopf „Hinzufügen“ rechts in der Kopfzeile des Favoriten-Panels */
  favoritesAction: ReactNode;
  overview: ReactNode;
  trades: ReactNode;
  /** Reiter Girdiklerim (FRM-77) und die Zahl der offenen Handel */
  entered: ReactNode;
  enteredCount: number;
}) {
  const t = useT();
  const base = useId();
  const railButton = (group: 'card' | 'favorites', on: boolean, label: string, hint: string, icon: ReactNode) => (
    <Tooltip content={hint} role="presentation">
      <button
        type="button"
        aria-pressed={on}
        aria-label={label}
        aria-expanded={on}
        data-testid={`chart-rail-${group}`}
        onClick={() => onToggle(group)}
        className={cn('inline-flex size-8 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'bg-accent text-primary' : 'text-muted-foreground hover:text-foreground')}
      >
        {icon}
      </button>
    </Tooltip>
  );
  const moveTab = (event: KeyboardEvent, index: number) => {
    const step = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = RAIL_CARD_TABS[(index + step + RAIL_CARD_TABS.length) % RAIL_CARD_TABS.length];
    onTab(next);
    document.getElementById(`${base}-tab-${next}`)?.focus();
  };
  const content: Record<typeof tab, ReactNode> = { conditions, overview, trades, entered };
  return (
    <>
      <div className="absolute inset-y-0 right-0 z-[60] flex w-10 flex-col items-center gap-1 border-l border-border bg-background pt-2" data-testid="chart-rail" role="toolbar" aria-orientation="vertical" aria-label={t('chart.rail.label')}>
        {railButton('favorites', favoritesOpen, t('chart.rail.favorites'), t('chart.rail.favorites.hint'), <Bookmark size={16} aria-hidden="true" className={cn(favoritesOpen && 'fill-primary')} />)}
        {railButton('card', cardOpen, t('chart.rail.card'), t('chart.rail.card.hint'), <LayoutList size={16} aria-hidden="true" />)}
      </div>
      {favoritesOpen && (
        <div className="absolute inset-y-0 right-10 z-[60] flex w-72 flex-col border-l border-border bg-background" data-testid="chart-panel" data-panel="favorites">
          {/* The X on the far right closes only the favorites, like the button „Favoriten“ in the rail (1215-A1.1); the header is as high as the title row of the card, so both X are on one line (1215-A1.2) */}
          <div className={PANEL_HEAD}>
            <strong className="flex-1 py-1.5 text-xs">{t('chart.card.favorites')}</strong>
            {favoritesAction}
            <Button size="icon-xs" variant="ghost" className="rounded-md" hint={t('chart.favorites.close.hint')} aria-label={t('chart.favorites.close')} data-testid="favorites-panel-close" onClick={() => onToggle('favorites')}>
              <X size={14} aria-hidden="true" />
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col" data-testid="favorites-panel">{favorites}</div>
        </div>
      )}
      {cardOpen && (
        <div className={cn('absolute inset-y-0 z-[60] flex w-72 flex-col border-l border-border bg-background', favoritesOpen ? 'right-82' : 'right-10')} data-testid="chart-panel" data-panel="card">
          {/* The title of the setup stays visible, as in the header of the old floating card; the X on its right closes the card like the button „Karte“ in the rail (1215-A1) */}
          <div className={PANEL_HEAD}>
            <CardTitle title={title} form={form} className="flex-1 py-1.5 text-xs" testId="chart-panel-title" />
            <Button size="icon-xs" variant="ghost" className="rounded-md" hint={t('chart.card.close.hint')} aria-label={t('chart.card.close')} data-testid="chart-panel-close" onClick={() => onToggle('card')}>
              <X size={14} aria-hidden="true" />
            </Button>
          </div>
          <div className="flex h-[38px] shrink-0 items-center border-b border-border px-1.5">
            <div role="tablist" aria-label={title} className="flex h-full items-center gap-0.5">
              {RAIL_CARD_TABS.map((id, index) => (
                <Tooltip key={id} content={t(`chart.card.${id}.hint`)} role="presentation">
                  <button
                    type="button"
                    role="tab"
                    id={`${base}-tab-${id}`}
                    aria-controls={`${base}-panel`}
                    aria-selected={id === tab}
                    data-testid={`chart-card-tab-${id}`}
                    tabIndex={id === tab ? 0 : -1}
                    onKeyDown={(event) => moveTab(event, index)}
                    onClick={() => onTab(id)}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center rounded-md px-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      id === tab ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    {t(`chart.card.${id}`)}
                    {id === 'entered' && enteredCount > 0 && <span className="ml-1 rounded-full bg-foreground px-1.5 text-[10px] leading-4 text-background" data-testid="entered-count">{enteredCount}</span>}
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
          <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-tab-${tab}`} className={cn('flex min-h-0 flex-1 flex-col', tab !== 'conditions' && tab !== 'entered' && 'overflow-auto p-3')}>
            {content[tab]}
          </div>
        </div>
      )}
    </>
  );
}
