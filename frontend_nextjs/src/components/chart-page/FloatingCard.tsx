'use client';

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

import { CardTitle } from '@/components/chart-page/CardTitle';
import { Button } from '@/components/ui/button';
import { Tooltip, type HintContent } from '@/components/ui/tooltip';
import { useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { PHONE_SHEET, PhoneSheetHeader, PhoneSheetProvider, useCloseOnOutsidePress, useSheetFocus } from '@/components/ui/phone-sheet';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';

export interface FloatingCardTab {
  id: string;
  label: string;
  hint: HintContent;
  content: ReactNode;
}

/**
 * Karte des Charts auf dem Handy und Tablet (unter lg) mit Titel, Reitern und Einklappen. Ab lg gibt es sie nicht mehr: dort stehen die Leiste und das Seitenpanel (`ChartSideRail`, 1107-A21.22).
 * Zugeklappt steht sie in einem eigenen Streifen über den Werkzeugen: ihre Höhe steht als `--floating-card` auf `formation-main`, die Chartfläche endet darüber (ChartCore),
 * damit sie den untersten Bereich (EWO) nicht verdeckt. Aufgeklappt liegt sie über dem Chart.
 */
export function FloatingCard({ title, form, tabs, defaultOpen = true, open: openProp, onOpenChange, tab: tabProp, onTabChange }: { title: string; /** Formation name beside the title (1112-A1) */ form?: string; tabs: FloatingCardTab[]; /** Gesteuert (ChartCard): Auf/Zu und Reiter kommen von außen und bleiben im Browser */ open?: boolean; onOpenChange?: (open: boolean) => void; tab?: string; onTabChange?: (id: string) => void; /** Ab lg zunächst aufgeklappt; mit false zunächst zu */ defaultOpen?: boolean }) {
  const t = useT();
  // Telefon-Anordnung (UI-39): zu heißt weg (die Taste „Kart“ rechts öffnet sie); offen ist sie ein Blatt von unten (UI-39), ein Tipp daneben schließt
  const phone = useInPhoneFrame();
  // The user's click wins; until then the card follows the default (open from lg). No search state closes it: the card does not depend on the formation search (1206-A8)
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = openProp ?? userOpen ?? (defaultOpen && (typeof window === 'undefined' || window.innerWidth >= 1024));
  const setOpen = onOpenChange ?? setUserOpen;
  const [ownTabId, setOwnTabId] = useState(tabs[0].id);
  const tabId = tabProp ?? ownTabId;
  const setTabId = onTabChange ?? setOwnTabId;
  const tab = tabs.find((x) => x.id === tabId) ?? tabs[0];
  const base = useId();
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = card.current, page = el?.closest<HTMLElement>('[data-testid="formation-main"]');
    if (!el || !page) return;
    const measure = () => page.style.setProperty('--floating-card', !open ? `${el.offsetHeight + 4}px` : '0px');
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); page.style.removeProperty('--floating-card'); };
  }, [open, phone]);
  // „Favoriler“, „Kart“ und „Koşullar“ schalten selbst um
  useCloseOnOutsidePress(phone && open, card, () => setOpen(false), '[data-testid="phone-favorites"], [data-testid="chart-card-open"], [data-testid="formation-status-chip"]');
  // Safari fokussiert eine angetippte Taste nicht: das Ziel des Fokus steht fest
  useSheetFocus(phone && open, card, () => document.querySelector<HTMLElement>(`[data-testid="${tab.id === 'favorites' ? 'phone-favorites' : 'chart-card-open'}"]`));
  if (phone && !open) return null;
  const action: 'collapse' | 'expand' = open ? 'collapse' : 'expand';
  const ToggleIcon = { collapse: ChevronUp, expand: ChevronDown }[action];
  const moveTab = (event: KeyboardEvent, index: number) => {
    const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length];
    setTabId(next.id);
    document.getElementById(`${base}-tab-${next.id}`)?.focus();
  };
  return (
    <aside
      ref={card}
      tabIndex={phone ? -1 : undefined}
      aria-label={form ? `${title} · ${form}` : title}
      data-testid="chart-floating-card"
      data-phone-sheet={phone ? '' : undefined}
      className={phone ? cn('pointer-events-auto z-[58]', PHONE_SHEET) : cn(
        'pointer-events-auto absolute left-[64px] right-3 z-[52] flex max-h-[calc(100dvh-var(--chart-top,0px)-9.5rem)] flex-col overflow-hidden rounded-xl border border-border bg-background/97 shadow-lg',
        open ? 'bottom-[8.5rem]' : 'bottom-[calc(var(--workspace-card,6.5rem)+0.25rem)]',
      )}
    >
      {phone ? (
        <PhoneSheetHeader title={<CardTitle title={title} form={form} className="min-w-0 text-[15px]" />} closeLabel={t('chart.card.close')} closeHint={t('chart.card.close.hint')} onClose={() => setOpen(false)} />
      ) : (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5">
          <CardTitle title={title} form={form} className="min-w-0 text-xs" />
          <Button
            size="icon-xs"
            variant="ghost"
            hint={t(`chart.card.${action}.hint`)}
            aria-label={t(`chart.card.${action}`)}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <ToggleIcon size={15} />
          </Button>
        </div>
      )}
      {open && (
        <PhoneSheetProvider value={phone}>
          {tabs.length > 1 && (
            <div role="tablist" aria-label={title} className={cn('flex gap-0.5 border-t border-border px-2 pt-1.5', phone && 'shrink-0 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden')}>
              {tabs.map((x, index) => (
                <Tooltip key={x.id} content={x.hint} role="presentation">
                  <button
                    type="button"
                    role="tab"
                    id={`${base}-tab-${x.id}`}
                    aria-controls={`${base}-panel`}
                    aria-selected={x.id === tab.id}
                    data-testid={`chart-card-tab-${x.id}`}
                    tabIndex={x.id === tab.id ? 0 : -1}
                    onKeyDown={(event) => moveTab(event, index)}
                    onClick={() => setTabId(x.id)}
                    className={cn(
                      'inline-flex h-7 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      phone && 'h-9',
                      x.id === tab.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    {x.label}
                  </button>
                </Tooltip>
              ))}
            </div>
          )}
          <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-tab-${tab.id}`} className={cn('min-h-0 overflow-auto border-t border-border p-3', phone && 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]')}>
            {tab.content}
          </div>
        </PhoneSheetProvider>
      )}
    </aside>
  );
}
