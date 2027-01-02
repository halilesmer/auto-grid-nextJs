'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { cn } from '@/lib/utils';
import { Button, type ButtonProps } from './button';
import { WindowControlsProvider, useMovableWindow } from './window-move';
import { PHONE_SHEET, PHONE_SHEET_BODY, PhoneSheetHeader, PhoneSheetProvider, onWidthChange, sheetContainer, sheetRow, useInPhoneSheet, usePhoneSheet, useSheetFocus } from './phone-sheet';
import { Tooltip, type HintContent } from './tooltip';

const CloseContext = createContext<() => void>(() => {});

/** Ziel liegt in einem anderen Dialog als dem, der das Menü selbst enthält (Modal, per Portal an body, z. B. „Speichern unter“ aus einem Panel): das Menü darf dabei nicht schließen und damit sein Panel samt Dialog-Zustand entfernen (1201-T1). */
const DIALOG = '[role="dialog"][aria-modal="true"]';
const inOtherDialog = (target: EventTarget | null, own: Element | null) => {
  const dialog = target instanceof Element ? target.closest(DIALOG) : null;
  return dialog !== null && dialog !== (own?.closest(DIALOG) ?? null);
};

/** Das Panel selbst. Beim Schließen läuft die Ausblend-Animation (~320 ms); in dieser Zeit nimmt es keine Zeigerereignisse mehr an, sonst fängt ein schon geschlossenes Panel Klicks auf darunterliegende Bedienelemente ab (plan 1106-A4.16.2). */
function MenuPanel({ panelRef, popover, className, children, ...rest }: { panelRef: React.RefObject<HTMLDivElement | null>; popover: boolean; className: string; children: ReactNode } & Pick<HTMLAttributes<HTMLDivElement>, 'role' | 'aria-label' | 'onPointerDown' | 'onDoubleClick'> & { 'data-phone-sheet'?: string; 'data-phone-tools'?: string; tabIndex?: number }) {
  const present = useIsPresent();
  return (
    <motion.div {...rest} ref={panelRef} data-dropdown-panel popover={popover ? 'manual' : undefined} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className={cn(className, !present && 'pointer-events-none')}>
      {children}
    </motion.div>
  );
}

interface DropdownMenuProps {
  /** Name des Menüs (aria-label des Auslösers). */
  label: string;
  /** Name des Panels, wenn es anders heißt als der Auslöser (UI-45: „Alarm ayarları“ öffnet das Fenster „Formasyon alarmı“) */
  panelLabel?: string;
  hint: HintContent;
  icon: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  align?: 'left' | 'right';
  side?: 'bottom' | 'top' | 'right' | 'left';
  /** Klassen des Auslöser-Wrappers (z. B. Reihenfolge/Abstand in einer Leiste). */
  className?: string;
  /** Klassen des aufgeklappten Panels (z. B. Breite). */
  panelClassName?: string;
  /** Panel höher als der freie Platz bis zum Fensterrand: kürzen und innen scrollen (z. B. Zeitraum-Kalender im Querformat des Handys, UI-17 S5). */
  fitHeight?: boolean;
  /** Panel in der obersten Ebene (popover) unter dem Auslöser: für Auslöser in einem Scroll-Container, der ein absolutes Panel abschneiden würde (UI-25). */
  floating?: boolean;
  /** Panel verschiebbar (1215-A1): Kennung für die gemerkte Position (`window-move`); Panel wird ein `dialog`. Pos1 und Doppelklick bringen es unter den Auslöser zurück. */
  movableId?: string;
  /** Öffnen von außen (FRM-89, „Alarm tablosunu aç“): ein neuer Wert fragt `accept`; nur ein sichtbarer, nicht gesperrter Auslöser antwortet */
  openRequest?: { at: number | null; accept: () => boolean };
  /** Zusätzliche Attribute des Auslöser-Buttons (z. B. data-testid, Klassen). */
  triggerProps?: Omit<ButtonProps, 'hint' | 'variant' | 'size' | 'onClick' | 'aria-label' | 'aria-expanded' | 'children'> &
    Record<`data-${string}`, string>;
  children: ReactNode;
}

/**
 * Ein Button, der ein kleines Panel mit Aktionen aufklappt; schließt bei Klick außerhalb, Escape oder
 * Auswahl. Die Einträge sind normale Buttons (Tab-Reihenfolge), deshalb bewusst ohne role="menu".
 */
export function DropdownMenu({
  label,
  panelLabel = label,
  hint,
  icon,
  variant = 'outline',
  size = 'icon',
  align = 'right',
  side = 'bottom',
  className,
  panelClassName,
  fitHeight = false,
  floating = false,
  movableId,
  openRequest,
  triggerProps,
  children,
}: DropdownMenuProps) {
  const beside = side === 'right' || side === 'left';
  const popover = beside || floating;
  const [open, setOpen] = useState(false);
  const [placementRevision, setPlacementRevision] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  // Telefon-Anordnung (UI-39): Blatt von unten. Nicht in einem Fenster: dort bleibt die Auswahlliste am Auslöser
  const phone = usePhoneSheet();
  const nested = useInPhoneSheet();
  const [inModal, setInModal] = useState(false);
  const sheet = phone && !inModal;
  const panelRef = useRef<HTMLDivElement>(null);
  const requestedAt = openRequest?.at ?? null;
  const acceptRef = useRef(openRequest?.accept);
  useEffect(() => { acceptRef.current = openRequest?.accept; });
  const triggerDisabled = triggerProps?.disabled === true;
  useEffect(() => {
    const trigger = ref.current?.querySelector('button');
    // verborgen (z. B. `max-sm:hidden`) heißt: eine andere Glocke ist zuständig
    if (requestedAt === null || triggerDisabled || !trigger || trigger.getClientRects().length === 0) return;
    if (acceptRef.current?.()) setOpen(true);
  }, [requestedAt, triggerDisabled]);
  // Verschieben nur auf breiten Bildschirmen (13–26 Zoll); schmal bleibt die Randkorrektur unten wie bisher
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    if (!movableId) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [movableId]);
  const movable = movableId !== undefined && wide;
  const move = useMovableWindow({ elRef: panelRef, windowId: movableId, kind: 'window', active: open && movable, anchored: true });
  const movedTo = move.style.translate;
  useSheetFocus(open && sheet, panelRef, () => ref.current?.querySelector('button'));
  // Position des verschiebbaren Panels: `translate` imperativ, wie die Randkorrektur unten (die Einblend-Animation setzt `transform`)
  useLayoutEffect(() => {
    if (movable && panelRef.current) panelRef.current.style.translate = movedTo === 'none' ? '' : movedTo;
  }, [movable, movedTo, open]);

  // Panel seitlich in den Bildschirm schieben (schmale Ansicht, Auslöser nah am Rand). `translate`
  // statt `transform`: die Einblend-Animation setzt transform.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    if (movable) return; // verschiebbar: die Position gehört `useMovableWindow`
    panel.style.translate = '';
    if (sheet) return;
    if (beside) {
      const trigger = ref.current?.getBoundingClientRect();
      if (!trigger) return;
      if (!panel.matches(':popover-open')) panel.showPopover();
      panel.style.position = 'fixed'; panel.style.margin = '0'; panel.style.right = 'auto'; panel.style.bottom = 'auto';
      panel.style.maxHeight = `${window.innerHeight - 16}px`; panel.style.overflowY = 'auto';
      const width = Math.min(288, side === 'right' ? window.innerWidth - trigger.right - 12 : trigger.left - 12);
      panel.style.width = `${width}px`;
      panel.style.left = `${side === 'right' ? trigger.right + 4 : trigger.left - width - 4}px`;
      panel.style.top = `${Math.max(8, Math.min(trigger.top, window.innerHeight - panel.offsetHeight - 8))}px`;
    } else if (floating) {
      const trigger = ref.current?.getBoundingClientRect();
      if (!trigger) return;
      if (!panel.matches(':popover-open')) panel.showPopover();
      panel.style.position = 'fixed'; panel.style.margin = '0'; panel.style.right = 'auto'; panel.style.bottom = 'auto';
      panel.style.left = `${align === 'right' ? trigger.right - panel.offsetWidth : trigger.left}px`;
      panel.style.top = side === 'top' ? `${trigger.top - panel.offsetHeight - 8}px` : `${trigger.bottom + 8}px`;
    }
    // Panel höher als der Platz zwischen Auslöser und Fensterrand (Handy im Querformat): auf den freien Platz kürzen, innen scrollen (UI-17 S5)
    if (fitHeight && !beside) {
      panel.style.maxHeight = ''; panel.style.overflowY = '';
      const trigger = ref.current?.getBoundingClientRect();
      if (trigger) {
        const free = side === 'top' ? trigger.top - 16 : window.innerHeight - trigger.bottom - 16;
        if (panel.offsetHeight > free && free > 0) { panel.style.maxHeight = `${Math.floor(free)}px`; panel.style.overflowY = 'auto'; }
      }
    }
    const { left, right } = panel.getBoundingClientRect();
    const margin = 8;
    let dx = 0;
    if (right > window.innerWidth - margin) dx = window.innerWidth - margin - right;
    if (left + dx < margin) dx = margin - left;
    if (dx) panel.style.translate = `${Math.round(dx)}px 0`;
  }, [open, side, beside, align, floating, fitHeight, placementRevision, movable, sheet]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (inOtherDialog(e.target, ref.current)) return;
      if (ref.current && !ref.current.contains(e.target as Node) && !panelRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (inOtherDialog(e.target, ref.current)) return;
      // Im Textfeld und in der Auswahlliste des Panels bleiben Pos1/Ende und Pfeile beim Cursor
      // Der Tutamak des verschiebbaren Panels hat eigene Pfeil- und Pos1-Tasten
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) && !(e.target instanceof Element && e.target.closest('[data-window-grip]')) && (ref.current?.contains(document.activeElement) || panelRef.current?.contains(document.activeElement))) {
        const buttons = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([data-testid="phone-sheet-close"])') ?? []);
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        let next = (current + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
        if (e.key === 'Home') next = 0;
        if (e.key === 'End') next = buttons.length - 1;
        e.preventDefault(); buttons[next]?.focus(); return;
      }
      if (e.key !== 'Escape') return;
      // Ein offenes Menü im eigenen Panel (z. B. „Şablon“ im Trend-Panel) schließt zuerst allein
      if (panelRef.current?.querySelector('[data-dropdown-panel]')) return;
      e.preventDefault(); e.stopPropagation();
      setOpen(false);
      // Fokus zurück auf den Auslöser, sonst verliert die Tastatur ihre Position
      ref.current?.querySelector('button')?.focus();
    };
    const onScroll = (event: Event) => { if (popover && !panelRef.current?.contains(event.target as Node)) setPlacementRevision(n => n + 1); };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    const offWidth = sheet ? onWidthChange(() => setOpen(false)) : undefined;
    // Blatt: `pointerdown`, denn nach einem Fingertipp auf den Chart kommt kein `mousedown`
    const press = sheet ? 'pointerdown' : 'mousedown';
    document.addEventListener(press, onDown, sheet);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      offWidth?.();
      document.removeEventListener(press, onDown, sheet);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, popover, sheet]);

  const panel = <AnimatePresence>
        {open && sheet && (
          <MenuPanel key="sheet" panelRef={panelRef} popover={false} className={cn(PHONE_SHEET, 'z-[58]')} tabIndex={-1} role="dialog" aria-label={panelLabel} data-phone-sheet="" data-phone-tools="">
            <PhoneSheetHeader title={<span className="block truncate">{label.replace(/\s*▸$/, '')}</span>} onClose={() => setOpen(false)} />
            <div className={PHONE_SHEET_BODY}>
              <PhoneSheetProvider value><CloseContext.Provider value={() => setOpen(false)}>{children}</CloseContext.Provider></PhoneSheetProvider>
            </div>
          </MenuPanel>
        )}
        {open && !sheet && (
          <MenuPanel
            panelRef={panelRef}
            popover={popover}
            className={cn('absolute z-50 w-56 overflow-hidden rounded-xl border border-border bg-popover shadow-2xl', side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2', align === 'right' ? 'right-0' : 'left-0', panelClassName)}
            {...(movable ? { role: 'dialog', 'aria-label': panelLabel, onPointerDown: move.handlers.onPointerDown, onDoubleClick: move.handlers.onDoubleClick } : {})}
          >
            {movable ? (
              <WindowControlsProvider value={move.controls}>
                <CloseContext.Provider value={() => setOpen(false)}>{children}</CloseContext.Provider>
              </WindowControlsProvider>
            ) : (
              <CloseContext.Provider value={() => setOpen(false)}>{children}</CloseContext.Provider>
            )}
          </MenuPanel>
        )}
      </AnimatePresence>;
  return (
    <div className={cn('relative shrink-0', className)} ref={ref}>
      <Button
        {...triggerProps}
        variant={variant}
        size={size}
        onClick={() => {
          if (!open) setInModal(ref.current?.closest('[aria-modal="true"]') != null);
          setOpen(!open);
        }}
        hint={hint}
        aria-label={label}
        aria-expanded={open}
      >
        {icon}
      </Button>
      {/* Außerhalb der Leisten (eigene Ebene): sonst liegt das Blatt unter Chart und Spalten */}
      {sheet && !nested && typeof document !== 'undefined' ? createPortal(panel, sheetContainer()) : panel}
    </div>
  );
}

/** Schließt das umgebende DropdownMenu (z. B. nach „Übernehmen“ in einem Panel mit Formular). */
export function useDropdownClose() {
  return useContext(CloseContext);
}

/** Gruppe von Einträgen; mehrere Gruppen werden durch eine Linie getrennt. */
export function DropdownMenuGroup({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('border-t border-border p-1.5 first:border-t-0', className)}>{children}</div>;
}

interface DropdownMenuItemProps {
  icon: ReactNode;
  children: ReactNode;
  /** Pflicht (hooks/RULES.md §5); bei deaktiviertem Eintrag auch warum. */
  hint: HintContent;
  onSelect: () => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  'aria-label'?: string;
  'data-testid'?: string;
}

export function DropdownMenuItem({
  icon,
  children,
  hint,
  onSelect,
  disabled = false,
  tone = 'default',
  'aria-label': ariaLabel,
  'data-testid': testId,
}: DropdownMenuItemProps) {
  const close = useContext(CloseContext);
  const inSheet = useInPhoneSheet();
  return (
    <Tooltip content={hint} className="w-full">
      <button
        type="button"
        onClick={() => {
          close();
          onSelect();
        }}
        disabled={disabled}
        aria-label={ariaLabel}
        data-testid={testId}
        data-menu-item=""
        className={cn(
          sheetRow(inSheet),
          'flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-40',
          tone === 'danger'
            ? 'text-danger hover:bg-danger/10'
            : 'text-foreground hover:bg-accent [&>svg]:text-muted-foreground',
        )}
      >
        {icon}
        <span className="min-w-0 truncate">{children}</span>
      </button>
    </Tooltip>
  );
}
