'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { useT } from '@/i18n';
import { PHONE_SHEET, PHONE_SHEET_BODY, PhoneSheetHeader, PhoneSheetProvider, onWidthChange, sheetContainer, sheetRow, useInPhoneSheet, usePhoneSheet } from './phone-sheet';
import { Tooltip, type HintContent } from './tooltip';
import { WindowControlsProvider, WindowGrip } from './window-move';

const CloseContext = createContext<() => void>(() => {});
const InMenuContext = createContext(false);
/** Text im Kopf des Telefon-Blatts: dieselbe Kopfzeile im Inhalt entfällt dort */
const SheetTitleContext = createContext<string | null>(null);
/** true innerhalb eines `ContextMenu`: Bedienelemente müssen dann Menü-Rollen tragen (R2-03) */
export const useInContextMenu = () => useContext(InMenuContext);
const EDGE = 8; // Mindestabstand zum Bildschirmrand

/** Setzt das Menü an die gewünschte Stelle, ganz im Bildschirm; gibt die Stelle zurück, an der es steht */
function placeMenu(el: HTMLElement, x: number, y: number): { x: number; y: number } {
  const { width, height } = el.getBoundingClientRect();
  const at = { x: Math.max(EDGE, Math.min(x, window.innerWidth - width - EDGE)), y: Math.max(EDGE, Math.min(y, window.innerHeight - height - EDGE)) };
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y}px`;
  return at;
}

interface ContextMenuProps {
  /** Position des Zeigers (Viewport-Koordinaten, clientX/clientY) */
  x: number;
  y: number;
  /** Name des Menüs (aria-label) */
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
  /** Titel im Kopf des Telefon-Blatts, wenn er nicht `label` ist (UI-39) */
  heading?: ReactNode;
  /** Titelzeile, die beim Scrollen oben bleibt und an der man das Menü zieht (1230-A1.3); jedes Öffnen beginnt wieder am Zeiger */
  handle?: string;
}

/**
 * Menü an der Zeigerposition (Rechtsklick, Doppelklick, Langdruck). Schließt bei Escape, Klick außerhalb, Scrollen
 * und Größenänderung; am Bildschirmrand rutscht es hinein. In der Telefon-Anordnung (UI-39) kommt es als Blatt von unten. Pfeiltasten wechseln zwischen den Knöpfen. Es liegt in
 * `document.body`, damit weder `transform` noch `overflow` eines Vorfahren die feste Position stören.
 */
export function ContextMenu({ x, y, label, onClose, children, className, heading, handle, 'data-testid': testId }: ContextMenuProps) {
  const t = useT();
  const phone = usePhoneSheet();
  const ref = useRef<HTMLDivElement>(null);
  // Der Schließer darf wechseln, ohne die Listener (und den Fokus-Rückgabewert) neu aufzubauen
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; });

  // Gezogene Stelle (null: am Zeiger); sie gilt, bis das Menü an einer anderen Stelle aufgeht
  const moved = useRef<{ x: number; y: number } | null>(null);
  const controls = useMemo(() => ({
    nudge: (dx: number, dy: number) => { const r = ref.current?.getBoundingClientRect(); if (r) moved.current = placeMenu(ref.current!, r.left + dx, r.top + dy); },
    center: () => { moved.current = null; if (ref.current) placeMenu(ref.current, x, y); },
  }), [x, y]);
  useLayoutEffect(() => { moved.current = null; }, [x, y]);

  // Nach dem Rendern messen und vor dem Paint in den sichtbaren Bereich schieben
  useLayoutEffect(() => {
    if (ref.current && !phone) placeMenu(ref.current, moved.current?.x ?? x, moved.current?.y ?? y);
  }, [x, y, children, phone]);

  const onDragStart = (e: ReactPointerEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    const head = e.currentTarget, box = el.getBoundingClientRect();
    const dx = e.clientX - box.left, dy = e.clientY - box.top;
    const move = (ev: PointerEvent) => { moved.current = placeMenu(el, ev.clientX - dx, ev.clientY - dy); };
    const up = () => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      head.removeEventListener('pointercancel', up);
    };
    head.setPointerCapture(e.pointerId);
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  };

  useEffect(() => {
    const onClose = () => closeRef.current();
    const menuEl = ref.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menuEl?.focus({ preventScroll: true });
    const inside = (target: EventTarget | null) => target instanceof Node && !!ref.current?.contains(target);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
      // Am Griff verschieben die Tasten das Menü (WindowGrip)
      if (e.target instanceof Element && e.target.closest('[data-window-grip]')) return;
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      // Nur Tasten, die im Menü selbst eintreffen (Muster wie dropdown-menu.tsx), sonst gehört der Pfeil der Seite
      if (!ref.current?.contains(document.activeElement)) return;
      const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([data-window-grip]):not([data-testid="phone-sheet-close"])') ?? []);
      if (!buttons.length) return;
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      let next = (current + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
      if (e.key === 'Home') next = 0;
      if (e.key === 'End') next = buttons.length - 1;
      e.preventDefault();
      buttons[next]?.focus();
    };
    const onDown = (e: Event) => { if (!inside(e.target)) onClose(); };
    const onScroll = (e: Event) => { if (!inside(e.target)) onClose(); };
    // Tab (oder Klick) auf ein Element außerhalb schließt; Fensterverlust (relatedTarget null) schließt nicht
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && !menuEl?.contains(e.relatedTarget)) onClose();
    };
    menuEl?.addEventListener('focusout', onFocusOut);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    let offResize: () => void;
    if (phone) offResize = onWidthChange(onClose);
    else { window.addEventListener('resize', onClose); offResize = () => window.removeEventListener('resize', onClose); }
    return () => {
      menuEl?.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      offResize();
      // Fokus zurück an das Element von vor dem Öffnen (sofern es noch da ist und der Fokus nicht schon woanders liegt)
      const active = document.activeElement;
      if (previous?.isConnected && (!active || active === document.body || menuEl?.contains(active))) previous.focus({ preventScroll: true });
    };
  }, [phone]);

  if (phone) {
    const title = heading ?? label;
    return createPortal(
      <div ref={ref} role="menu" aria-label={label} tabIndex={-1} data-testid={testId} data-phone-sheet="" data-phone-tools="" className={cn(PHONE_SHEET, 'z-[60]')} onContextMenu={e => e.preventDefault()}>
        <PhoneSheetHeader title={<span className="block break-words leading-snug">{title}</span>} onClose={onClose} />
        <div className={PHONE_SHEET_BODY}>
          <PhoneSheetProvider value><SheetTitleContext.Provider value={typeof title === 'string' ? title : null}>
            <InMenuContext.Provider value><CloseContext.Provider value={onClose}>{children}</CloseContext.Provider></InMenuContext.Provider>
          </SheetTitleContext.Provider></PhoneSheetProvider>
        </div>
      </div>,
      sheetContainer(),
    );
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      data-testid={testId}
      className={cn('fixed z-[60] max-h-[calc(100dvh-1rem)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-sm shadow-2xl outline-none', className)}
      style={{ left: x, top: y }}
      onContextMenu={e => e.preventDefault()}
    >
      {handle && (
        <WindowControlsProvider value={controls}>
          <div data-testid="menu-handle" onPointerDown={onDragStart} onDoubleClick={controls.center} className="sticky -top-1.5 z-10 -mx-1.5 -mt-1.5 mb-1 flex cursor-grab touch-none select-none items-center gap-1.5 rounded-t-xl border-b border-border bg-popover px-2 py-2 active:cursor-grabbing">
            <WindowGrip hint={t('ui.menu.move.hint')} />
            <span className="min-w-0 break-words text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{handle}</span>
          </div>
        </WindowControlsProvider>
      )}
      <InMenuContext.Provider value><CloseContext.Provider value={onClose}>{children}</CloseContext.Provider></InMenuContext.Provider>
    </div>,
    document.body,
  );
}

/** Kopfzeile eines Menüs (kein Knopf) */
export function ContextMenuLabel({ children }: { children: ReactNode }) {
  if (useContext(SheetTitleContext) === children) return null;
  return <div className="px-2 pb-1.5 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{children}</div>;
}

export function ContextMenuSeparator() {
  return <div role="separator" className="my-1.5 h-px bg-border" />;
}

interface ContextMenuItemProps {
  children: ReactNode;
  /** Pflicht (hooks/RULES.md §5) */
  hint: HintContent;
  onSelect: () => void;
  /** Menü nach der Wahl offen lassen (z. B. „Varsayılana dön“, deren Wirkung man sehen will) */
  keepOpen?: boolean;
  tone?: 'default' | 'danger';
  /** Wahlpunkt: `checked` setzt die Rolle `menuitemcheckbox` (Schalter) oder `menuitemradio` (`radio`) und ein Häkchen */
  checked?: boolean;
  radio?: boolean;
  /** Nicht wählbar; der Hinweis nennt dann den Grund (hooks/RULES.md §5) */
  disabled?: boolean;
}

/** Eintrag im Aussehen von `DropdownMenuItem`, als `menuitem` */
export function ContextMenuItem({ children, hint, onSelect, keepOpen = false, tone = 'default', checked, radio = false, disabled = false }: ContextMenuItemProps) {
  const close = useContext(CloseContext);
  const inSheet = useInPhoneSheet();
  const checkRole = radio ? 'menuitemradio' : 'menuitemcheckbox';
  const itemRole = checked === undefined ? 'menuitem' : checkRole;
  return (
    <Tooltip content={hint} className="w-full">
      <button
        type="button"
        role={itemRole}
        aria-checked={checked}
        disabled={disabled}
        onClick={() => { if (!keepOpen) close(); onSelect(); }}
        className={cn(sheetRow(inSheet), 'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition disabled:pointer-events-none disabled:cursor-default disabled:opacity-50', tone === 'danger' ? 'text-danger hover:bg-danger/10' : 'text-foreground hover:bg-accent')}
      >
        {checked !== undefined && <span aria-hidden="true" className="w-3 shrink-0 text-xs">{checked ? '✓' : ''}</span>}
        <span className="min-w-0 truncate">{children}</span>
      </button>
    </Tooltip>
  );
}
