'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Info, Maximize2, PanelsTopLeft, TriangleAlert } from 'lucide-react';
import { AppMenuPanel } from '@/components/layout/AppNav';
import { Button } from '@/components/ui/button';
import { PHONE_SHEET, PHONE_SHEET_BODY, PhoneSheetHeader, PhoneSheetProvider, useCloseOnOutsidePress, useSheetFocus } from '@/components/ui/phone-sheet';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { useConnectionDialogStore } from '@/store/useConnectionDialogStore';
import { useNewsStore } from '@/store/useNewsStore';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';

/** Orange Taste oben rechts: blendet alle Tasten rund um den Chart aus und wieder ein. Nur sie; ein Tipp auf den Chart ändert nichts (Halil, 1224) */
export function PhoneToggle() {
  const t = useT();
  const { buttons, toggleButtons, warnings } = usePhoneFrameStore();
  const state = buttons ? 'hide' : 'show';
  return (
    <div className="absolute right-2 top-2 z-[56]" data-phone-tools="">
      <Button
        size="xs"
        variant="outline"
        className="h-[34px] w-11 flex-col gap-0.5 rounded-lg border-primary bg-card px-0 text-[10px] leading-[10px] tracking-[-0.4px] text-primary hover:bg-accent [&_svg]:size-4"
        hint={t(`phone.buttons.${state}.hint`)}
        aria-label={t(`phone.buttons.${state}.aria`)}
        aria-expanded={buttons}
        data-testid="phone-toggle"
        onClick={toggleButtons}
      >
        {buttons ? <Maximize2 aria-hidden="true" /> : <PanelsTopLeft aria-hidden="true" />}
        <span>{t(`phone.buttons.${state}`)}</span>
        {!buttons && warnings > 0 && (
          <span aria-hidden="true" data-testid="phone-toggle-count" className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-warning px-1 text-center text-[10px] font-semibold leading-4 text-warning-foreground">{warnings}</span>
        )}
      </Button>
    </div>
  );
}

/** Seitenspalte: 60 px breit, die Tasten stehen senkrecht mittig; passen sie nicht, rollt die Spalte in sich (Verlauf am Rand zeigt, dass es weitergeht) */
export function PhoneRail({ side, hidden, children }: { side: 'left' | 'right'; hidden: boolean; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ up: false, down: false });
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !content.current) return;
    const measure = () => {
      const up = el.scrollTop > 1, down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setMore((m) => (m.up === up && m.down === down ? m : { up, down }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(content.current);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { observer.disconnect(); el.removeEventListener('scroll', measure); };
  }, []);
  const fade = 'pointer-events-none absolute inset-x-0 z-10 h-5 from-card to-transparent transition-opacity';
  return (
    <div className={cn('relative z-[52] w-[60px] shrink-0 border-border bg-card', side === 'left' ? 'border-r' : 'border-l', hidden && 'hidden')} data-testid={`phone-${side}`} data-phone-tools="">
      <div ref={scroller} className="absolute inset-0 flex flex-col overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div ref={content} className="my-auto flex flex-col gap-0.5 py-0.5">{children}</div>
      </div>
      <span aria-hidden="true" className={cn(fade, 'top-0 bg-linear-to-b', !more.up && 'opacity-0')} />
      <span aria-hidden="true" className={cn(fade, 'bottom-0 bg-linear-to-t', !more.down && 'opacity-0')} />
    </div>
  );
}

/**
 * Hinweise des Charts auf dem Telefon: gesammelt hinter einer Taste oben rechts am Chart („2 Warnungen“, ohne Warnung nur das Info-Zeichen).
 * `forceOpen`: ohne Kerzen steht die Liste offen, sonst bliebe die Fläche ohne Erklärung leer (lädt, Fehler, kein Produkt).
 */
export function PhoneNotices({ forceOpen, children }: { forceOpen: boolean; children: ReactNode }) {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState({ all: 0, warn: 0 });
  const buttons = usePhoneFrameStore((s) => s.buttons);
  const setWarnings = usePhoneFrameStore((s) => s.setWarnings);
  // Bei offenem Fadenkreuz steht oben die Preiszeile: Taste und Liste rücken darunter
  const row = usePhoneFrameStore((s) => s.crosshairRow);
  // Die Hinweise entscheiden selbst, ob sie etwas zeigen (auch nach dem Schließen mit X): gezählt wird, was im DOM Inhalt hat
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => {
      const shown = [...el.querySelectorAll<HTMLElement>('[data-notice]')].filter((x) => x.textContent?.trim());
      const next = { all: shown.length, warn: shown.filter((x) => x.dataset.notice === 'warn').length };
      setCount((c) => (c.all === next.all && c.warn === next.warn ? c : next));
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setWarnings(count.warn); return () => setWarnings(0); }, [count.warn, setWarnings]);
  // Letzter Hinweis weg: auch zu, sonst klappt der nächste von selbst auf
  if (open && count.all === 0) setOpen(false);
  const shown = forceOpen || (open && buttons && count.all > 0);
  // Aufgeklappt ein Blatt von unten (Entwurf mWarn); ohne Kerzen steht die Liste offen in der Fläche (keine Rückfrage, nichts zu schließen)
  const sheet = shown && !forceOpen;
  const root = useRef<HTMLDivElement>(null);
  useCloseOnOutsidePress(sheet, root, () => setOpen(false), '[data-testid="phone-notices"]');
  useSheetFocus(sheet, root, () => document.querySelector<HTMLElement>('[data-testid="phone-notices"]'));
  return (
    <>
      {!forceOpen && buttons && count.all > 0 && (
        <div className="pointer-events-auto absolute right-[calc(var(--stage-right,0px)+4.25rem)] top-[calc(var(--chart-top,0px)+0.375rem)] z-[31]" style={{ marginTop: row }}>
          <Button
            size="xs"
            variant="outline"
            className={cn('h-7 gap-1 bg-card/95 px-2 shadow-md', count.warn > 0 && 'border-warning/50 text-warning')}
            hint={t('phone.notices.hint')}
            aria-label={count.warn > 0 ? undefined : t('phone.notices.info')}
            aria-expanded={open}
            data-testid="phone-notices"
            data-count={count.warn}
            onClick={() => setOpen(!open)}
          >
            {count.warn > 0 ? <TriangleAlert size={13} aria-hidden="true" /> : <Info size={13} aria-hidden="true" />}
            {count.warn > 0 && t('phone.notices.count', { count: count.warn })}
          </Button>
        </div>
      )}
      <div ref={root} tabIndex={sheet ? -1 : undefined} className={sheet ? cn(PHONE_SHEET, 'pointer-events-auto z-[58]') : 'contents'} role={sheet ? 'dialog' : undefined} aria-label={sheet ? t('phone.notices.title') : undefined} data-phone-sheet={sheet ? '' : undefined}>
        {sheet && <PhoneSheetHeader title={t('phone.notices.title')} onClose={() => setOpen(false)} />}
        <PhoneSheetProvider value={sheet}>
          <div
            ref={list}
            data-testid="phone-notices-list"
            style={forceOpen ? { marginTop: row } : undefined}
            className={cn(
              sheet && cn(PHONE_SHEET_BODY, 'flex flex-col gap-2 px-3'),
              forceOpen && cn('pointer-events-none absolute left-[calc(var(--stage-left,0px)+0.5rem)] top-[calc(var(--chart-top,0px)+0.5rem)] z-[31] flex max-h-[calc(100dvh-var(--chart-top,0px)-var(--stage-bottom,0px)-3rem)] min-w-0 flex-col items-start gap-2 overflow-y-auto', buttons ? 'right-[calc(var(--stage-right,0px)+0.5rem)]' : 'right-[3.75rem]'),
              !shown && 'hidden',
            )}
          >
            {children}
          </div>
        </PhoneSheetProvider>
      </div>
    </>
  );
}

/** App-Menü des Telefons (Taste „Menü“): liegt über dem Chart, bleibt eingehängt (Nachrichten laufen weiter, Rückfragen bleiben offen) */
export function PhoneAppMenu() {
  const { menuOpen, setMenuOpen } = usePhoneFrameStore();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => () => setMenuOpen(false), [setMenuOpen]);
  useSheetFocus(menuOpen, root, () => document.querySelector<HTMLElement>('[data-testid="phone-menu"]'));
  // Tipp auf eine Nachrichten-Meldung: die Karte hängt an der Taste im Menü, also öffnet es sich
  useEffect(() => useNewsStore.subscribe((state, prev) => { if (state.focusRequest && state.focusRequest !== prev.focusRequest) setMenuOpen(true); }), [setMenuOpen]);
  // Einstellungen und Verbindungsfenster hängen am Seitenrumpf: im Vollbild lägen sie unsichtbar hinter dem Chart
  useEffect(() => {
    const leave = (state: { open: boolean }, prev: { open: boolean }) => { if (state.open && !prev.open && document.fullscreenElement) void document.exitFullscreen(); };
    const off = [useSettingsDialogStore.subscribe(leave), useConnectionDialogStore.subscribe(leave)];
    return () => off.forEach((f) => f());
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    // Fokus ins Menü (Tastatur, Vorleser); es liegt im DOM nach dem Chart
    root.current?.querySelector('nav')?.focus({ preventScroll: true });
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element;
      if (root.current?.contains(target) || target.closest('[data-testid="phone-menu"], [role="dialog"], [data-phone-sheet]')) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      // Ein offenes Menü oder Fenster darin schließt zuerst allein
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"], [data-dropdown-panel], [role="tooltip"]')) return;
      setMenuOpen(false);
      document.querySelector<HTMLElement>('[data-testid="phone-menu"]')?.focus();
    };
    // `pointerdown`: nach einem Fingertipp auf den Chart kommt kein `mousedown`
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey); };
  }, [menuOpen, setMenuOpen]);
  return (
    <div ref={root} tabIndex={-1} className={cn(PHONE_SHEET, 'z-[58]', !menuOpen && 'hidden')} data-phone-sheet={menuOpen ? '' : undefined}>
      <PhoneSheetProvider value><AppMenuPanel onNavigate={() => setMenuOpen(false)} onClose={() => setMenuOpen(false)} /></PhoneSheetProvider>
    </div>
  );
}
