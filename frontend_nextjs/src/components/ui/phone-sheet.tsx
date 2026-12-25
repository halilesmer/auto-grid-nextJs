'use client';

/**
 * Blatt von unten für Menüs und Panels der Telefon-Anordnung von /chart (UI-39, 1224-A18.2): Titel, X, Inhalt rollt, Platz für
 * die untere Systemleiste. Nur solange die Telefon-Anordnung auf dem Bildschirm ist (`usePhoneSheet`); andere Seiten und Breiten bleiben.
 */
import { createContext, useContext, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';
import { Tooltip, type HintContent } from './tooltip';

export const usePhoneSheet = () => usePhoneFrameStore((s) => s.mounted);

/** true innerhalb eines Blatts: Zeilen sind hoch genug für den Finger, ein weiteres Menü liegt als Blatt darüber (ohne Portal, damit „außerhalb“ stimmt) */
const InSheetContext = createContext(false);
export const PhoneSheetProvider = InSheetContext.Provider;
export const useInPhoneSheet = () => useContext(InSheetContext);

/** Überschrift eines Inhalts: im Blatt steht der Titel schon im Kopf (nur einmal) */
export const NotInSheet = ({ children }: { children: ReactNode }) => (useContext(InSheetContext) ? null : <>{children}</>);

/** Lage und Aussehen; die Ebene (z-…) gibt der Aufrufer */
export const PHONE_SHEET = 'fixed inset-x-0 bottom-0 top-auto m-0 flex h-auto w-auto max-w-none flex-col overflow-hidden rounded-t-2xl border-t border-border bg-popover text-sm text-popover-foreground shadow-2xl outline-none max-h-[min(35rem,calc(100dvh-52px))]';
export const PHONE_SHEET_BODY = 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]';

/** Im Vollbild ist nur sichtbar, was im Vollbild-Element liegt */
export const sheetContainer = () => document.fullscreenElement ?? document.body;

export function PhoneSheetHeader({ title, onClose, closeLabel, closeHint, closeTestId = 'phone-sheet-close' }: { title: ReactNode; onClose: () => void; closeLabel?: string; closeHint?: HintContent; closeTestId?: string }) {
  const t = useT();
  return (
    <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 pl-4 pr-1.5 pt-1">
      <div className="min-w-0 flex-1 text-[15px] font-semibold">{title}</div>
      <Tooltip content={closeHint ?? t('ui.close.hint')}>
        <button type="button" data-testid={closeTestId} aria-label={closeLabel ?? t('ui.close')} onClick={onClose} className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-4" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * Ein Tipp neben das Blatt schließt es. Nicht daneben sind: das Blatt selbst, andere Blätter und Fenster (aus ihm geöffnet),
 * Menüs, Hinweise, der Abdunkler eines Fensters, Meldungen und die eigenen Auslöser (`keep`), die selbst auf- und zuklappen.
 */
export function useCloseOnOutsidePress(active: boolean, ref: RefObject<HTMLElement | null>, onClose: () => void, keep = '') {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!active) return;
    const skip = ['[data-phone-sheet]', '[role="dialog"]', '[role="menu"]', '[role="tooltip"]', '[data-testid="modal-backdrop"]', '[data-toaster]', keep].filter(Boolean).join(',');
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (ref.current?.contains(target) || target.closest(skip)) return;
      close.current();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [active, ref, keep]);
}

/** Breite geändert (Telefon gedreht): nur dann schließt ein Blatt; die Höhe ändert sich schon, wenn die Adressleiste einklappt */
export function onWidthChange(run: () => void) {
  const width = window.innerWidth;
  const handler = () => { if (window.innerWidth !== width) run(); };
  window.addEventListener('resize', handler);
  return () => window.removeEventListener('resize', handler);
}

/**
 * Ein offenes Blatt nimmt den Tastaturfokus; beim Schließen geht er auf den Auslöser zurück (sonst auf das Element davor), sofern er
 * nicht schon woanders liegt. Das Blatt braucht `tabIndex={-1}`. `trigger`: Safari gibt einem angetippten Knopf selbst keinen Fokus.
 */
export function useSheetFocus(active: boolean, ref: RefObject<HTMLElement | null>, trigger?: () => HTMLElement | null | undefined) {
  const find = useRef(trigger);
  useEffect(() => { find.current = trigger; });
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const before = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const back = find.current?.() ?? before;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (back?.isConnected && (!now || now === document.body || el.contains(now))) back.focus({ preventScroll: true });
    };
  }, [active, ref]);
}

export const sheetRow = (inSheet: boolean) => cn(inSheet && 'min-h-11');
