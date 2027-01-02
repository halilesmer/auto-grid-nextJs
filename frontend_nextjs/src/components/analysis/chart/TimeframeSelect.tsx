'use client';

import { Tooltip } from '@/components/ui/tooltip';
import { useT, type MessageKey } from '@/i18n';
import { useEffect, useRef, type ReactNode } from 'react';
import { isCalendarTimeframe } from '@/lib/analysis/calendarBars';
import { type ChartTimeframe } from '@/lib/analysis/candles';
import { cn } from '@/lib/utils';
import { CountBadge } from '@/components/formation/FormationForms';
import { ChevronDown, Ellipsis, Loader2, Star } from 'lucide-react';
import { useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { PHONE_BUTTON, PhoneFace } from '@/components/chart-page/phone/PhoneButton';
import { DropdownMenu, useDropdownClose } from '@/components/ui/dropdown-menu';
import { useDock } from '@/components/chart-workspace/dock/DockProvider';
import type { TfState } from '@/lib/formation/manualScan';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';

/** Telefon-Anordnung (UI-39): eigene Tasten, in dieser Reihenfolge; die übrigen stehen im Menü „Diğer“ */
const PHONE_MAIN: readonly ChartTimeframe[] = ['M15', 'H1', 'H4', 'D1'];

/** Gruppen im Menü hinter dem Pfeil (Desktop) */
const MENU_GROUPS: readonly { label: MessageKey; tfs: readonly ChartTimeframe[] }[] = [
  { label: 'analysis.tf.group.minutes', tfs: ['M1', 'M5', 'M15', 'M30'] },
  { label: 'analysis.tf.group.hours', tfs: ['H1', 'H4'] },
  { label: 'analysis.tf.group.days', tfs: ['D1', 'W1', 'MN'] },
];

/**
 * Zeitrahmen der Kerzen; steht in der Adresse (?tf=). `options`: die neun Zeiteinheiten M1 … MN (Punkt am Knopf: Kalenderzeitrahmen W1 und MN).
 * Desktop (UI-44): in der Leiste stehen nur die Favoriten, dahinter ein Pfeil, der alle Zeiteinheiten mit Stern zeigt; Telefon: feste Tasten.
 * Darstellung (Entwurf 4 vom 14.11.): eine Gruppe mit einem Rahmen und aneinanderliegenden Feldern; das gewählte Feld hat Akzentfüllung,
 * volle Textfarbe und eine 2-px-Linie in `primary` am unteren Rand, damit die Auswahl auch im dunklen Thema sofort auffällt.
 */
export function TimeframeSelect<T extends ChartTimeframe>({ value, onChange, options, counts, states, trailing }: {
  value: T;
  onChange: (tf: T) => void;
  options: readonly T[];
  /** Formation hits per timeframe (1107-A21): a badge on the button; a timeframe that is not in the object has no formation search */
  counts?: Partial<Record<T, number>>;
  /** 1218-A1: state of the manual search per timeframe with a formation search: `–` not searched, a spinner, the count, the count in yellow when a new candle closed since the search */
  states?: Partial<Record<T, TfState>>;
  /** 1216-A12: Knopf am rechten Ende der Gruppe (nach MN), z. B. „Formasyonlar“; liefert einen `<span>` mit Tooltip, damit er wie die Felder grenzt */
  trailing?: ReactNode;
}) {
  const t = useT(), phone = useInPhoneFrame();
  const active = useRef<HTMLButtonElement | null>(null);
  // On a narrow screen the row scrolls; keep the chosen button in view
  useEffect(() => { active.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [value]);
  const favorites = useAnalysisPrefsStore((s) => s.tfFavorites);
  const toggleFavorite = useAnalysisPrefsStore((s) => s.toggleTfFavorite);
  const dock = useDock();
  const hintOf = (tf: T) => {
    const count = counts?.[tf];
    const state = states?.[tf];
    if (state === 'none') return t('formation.manual.tf.none.hint', { tf });
    if (state === 'scanning') return t('formation.manual.tf.scanning.hint', { tf });
    if (state === 'stale') return t('formation.manual.tf.stale.hint', { tf, count: count ?? 0 });
    if (count !== undefined) return t('formation.tf.option.hint', { tf, count });
    const hint = t('analysis.chart.timeframe.option.hint', { tf });
    return isCalendarTimeframe(tf) ? `${hint} ${t('analysis.chart.timeframe.calendar.hint')}` : hint;
  };
  /** Stand der Formationssuche neben dem Namen; `testIds` nur in der Leiste, das Menü wiederholt sie nicht */
  const marks = (tf: T, testIds: boolean, active = false) => {
    const count = counts?.[tf];
    const state = states?.[tf];
    const id = testIds ? `tfstate-${tf}` : undefined;
    return (
      <>
        {state === 'none' && <span className="ml-1 text-[10px] text-muted-foreground/70" data-testid={id} data-state="none">–</span>}
        {state === 'scanning' && <Loader2 size={10} className="ml-1 shrink-0 motion-safe:animate-spin text-primary" data-testid={id} data-state="scanning" aria-hidden="true" />}
        {(state === 'done' || state === 'stale') && count === 0 && <span className={cn('ml-1 text-[10px]', state === 'stale' ? 'text-warning' : 'text-muted-foreground/70')} data-testid={id} data-state={state}>0</span>}
        {(state === undefined || state === 'done' || state === 'stale') && count !== undefined && <CountBadge count={count} active={active} tone={state === 'stale' ? 'warning' : 'success'} />}
      </>
    );
  };
  const field = (tf: T) => {
    const selected = tf === value;
    const calendar = isCalendarTimeframe(tf);
    return (
      <Tooltip key={tf} content={hintOf(tf)} role="presentation" className={phone ? 'min-w-0 flex-1 basis-0' : undefined}>
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          ref={selected ? active : undefined}
          data-testid={`timeframe-${tf}`}
          onClick={() => onChange(tf)}
          className={cn(
            'relative flex w-full min-w-8 cursor-pointer items-center justify-center px-1 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-w-9 sm:px-1.5',
            !phone && (selected
              ? 'bg-accent text-accent-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary'
              : 'text-muted-foreground hover:text-foreground'),
            phone && cn('h-[34px] min-w-0 rounded-lg border', selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-muted text-foreground hover:bg-accent'),
          )}
        >
          {tf}
          {marks(tf, true, phone && selected)}
          {calendar && <span aria-hidden className="absolute right-0.5 top-0.5 size-1 rounded-full bg-info" />}
        </button>
      </Tooltip>
    );
  };
  if (phone) {
    const main = options.filter((tf) => PHONE_MAIN.includes(tf)).toSorted((a, b) => PHONE_MAIN.indexOf(a) - PHONE_MAIN.indexOf(b));
    const rest = options.filter((tf) => !PHONE_MAIN.includes(tf));
    const hidden = rest.includes(value);
    return (
      <div role="radiogroup" aria-label={t('analysis.chart.timeframe')} data-testid="timeframe-select" className="flex min-w-0 flex-1 items-stretch gap-1.5">
        {main.map(field)}
        <DropdownMenu
          label={hidden ? `${t('phone.more.aria')}: ${value}` : t('phone.more.aria')}
          hint={t('phone.more.hint')}
          icon={<PhoneFace id="more" icon={<Ellipsis aria-hidden="true" />} text={hidden ? value : undefined} />}
          size="xs"
          variant="ghost"
          floating
          panelClassName="w-64 p-1.5"
          triggerProps={{ 'data-testid': 'phone-tf-more', className: cn(PHONE_BUTTON.top, hidden && 'border-primary bg-primary text-primary-foreground hover:bg-primary/90') }}
        >
          <CloseOnClick>{rest.map(field)}</CloseOnClick>
        </DropdownMenu>
      </div>
    );
  }
  const shown = options.filter((tf) => favorites.includes(tf));
  const selectedHidden = !favorites.includes(value);
  // Dot on the arrow: a timeframe outside the bar has a valid formation; yellow if every such result is old
  const hiddenHits = options.filter((tf) => !favorites.includes(tf) && (counts?.[tf] ?? 0) > 0);
  const dot = hiddenHits.some((tf) => states?.[tf] !== 'stale') ? 'bg-success' : 'bg-warning';
  return (
    <div
      role="radiogroup"
      aria-label={t('analysis.chart.timeframe')}
      data-testid="timeframe-select"
      className="flex h-7 max-w-full items-stretch overflow-x-auto rounded-lg border border-border bg-card short:h-6 [&>span+span]:border-l [&>span+span]:border-border [&>span]:grow"
    >
      {shown.map(field)}
      <span className="flex grow-0!">
        <DropdownMenu
          label={selectedHidden ? t('analysis.tf.more.selected', { tf: value }) : t('analysis.tf.more')}
          hint={selectedHidden ? t('analysis.tf.more.selected.hint', { tf: value }) : t('analysis.tf.more.hint')}
          icon={<><ChevronDown size={14} aria-hidden="true" />{hiddenHits.length > 0 && <span aria-hidden="true" data-testid="timeframe-more-dot" className={cn('absolute right-1 top-1 size-1.5 rounded-full', dot)} />}</>}
          size="xs"
          variant="ghost"
          floating
          fitHeight
          // In the bottom bar or low on the chart the menu opens upwards, as the other menus of the packages do
          side={dock?.menuUp('timeframes') ? 'top' : 'bottom'}
          className="flex"
          panelClassName="w-56 p-1.5"
          triggerProps={{
            'data-testid': 'timeframe-more',
            ...(selectedHidden ? { 'data-value': value } : {}),
            wrapperClassName: 'h-full',
            className: cn('relative h-full w-8 rounded-none px-0 focus-visible:ring-inset focus-visible:ring-offset-0 active:scale-100', selectedHidden && 'bg-accent text-accent-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary'),
          }}
        >
          <TimeframeMenu options={options} value={value} onChange={onChange} favorites={favorites} onStar={toggleFavorite} hintOf={hintOf} marks={(tf) => marks(tf, false)} />
        </DropdownMenu>
      </span>
      {trailing}
    </div>
  );
}

/** Alle Zeiteinheiten hinter dem Pfeil: ein Klick auf die Zeile wählt, der Stern nimmt sie in die Leiste oder heraus (das Menü bleibt offen) */
function TimeframeMenu<T extends ChartTimeframe>({ options, value, onChange, favorites, onStar, hintOf, marks }: {
  options: readonly T[];
  value: T;
  onChange: (tf: T) => void;
  favorites: readonly ChartTimeframe[];
  onStar: (tf: ChartTimeframe) => void;
  hintOf: (tf: T) => string;
  marks: (tf: T) => ReactNode;
}) {
  const t = useT(), close = useDropdownClose();
  return MENU_GROUPS.map((group) => {
    const rows = options.filter((tf) => group.tfs.includes(tf));
    if (rows.length === 0) return null;
    return (
      <div key={group.label}>
        <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{t(group.label)}</div>
        {rows.map((tf) => {
          const favorite = favorites.includes(tf);
          const starKey = favorite ? 'analysis.tf.star.remove' : 'analysis.tf.star.add';
          return (
            <div key={tf} className={cn('flex h-8 items-center gap-1 rounded-md pr-0.5', tf === value ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60')}>
              <Tooltip content={hintOf(tf)} role="presentation" className="flex min-w-0 flex-1 self-stretch">
                <button
                  type="button"
                  aria-current={tf === value ? 'true' : undefined}
                  data-testid={`tf-menu-${tf}`}
                  onClick={(e) => {
                    // The row goes away with the menu: the focus goes back to the arrow, not to the page
                    e.currentTarget.closest('[data-testid="timeframe-select"]')?.querySelector<HTMLElement>('[data-testid="timeframe-more"]')?.focus();
                    close();
                    onChange(tf);
                  }}
                  className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="w-7 shrink-0 font-mono text-[11px] font-semibold">{tf}</span>
                  <span className="truncate text-xs text-muted-foreground">{t(`analysis.tf.name.${tf}` as MessageKey)}</span>
                  {marks(tf)}
                  {isCalendarTimeframe(tf) && <span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-info" />}
                </button>
              </Tooltip>
              <Tooltip content={t(`${starKey}.hint` as MessageKey)} role="presentation">
                <button
                  type="button"
                  aria-pressed={favorite}
                  aria-label={t('analysis.tf.star', { tf })}
                  data-testid={`tf-star-${tf}`}
                  onClick={() => onStar(tf)}
                  className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <Star size={14} aria-hidden="true" className={favorite ? 'fill-primary text-primary' : 'text-muted-foreground'} />
                </button>
              </Tooltip>
            </div>
          );
        })}
      </div>
    );
  });
}

/** Fünf Felder im Menü „Diğer“; eine Wahl schließt es */
function CloseOnClick({ children }: { children: ReactNode }) {
  const close = useDropdownClose();
  return <div className="flex gap-1.5" onClick={(e) => { if ((e.target as Element).closest('button')) close(); }}>{children}</div>;
}
