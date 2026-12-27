'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/i18n';
import { Tooltip } from './tooltip';
import { WindowControlsProvider, WindowGrip, useMovableWindow } from './window-move';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
  dismissible?: boolean;
  /** false: başlık satırı çizilmez, içerik kendi başlığını (ve kapat düğmesini) taşır; Escape/arka plan yine kapatır. */
  chrome?: boolean;
  /** Erişilebilir ad, wenn kein Titel (chrome=false) da ist. */
  label?: string;
  /** Telefonda (sm altı) tam ekran: kenar boşluğu, yuvarlak köşe ve kenarlık yok. */
  mobileFull?: boolean;
  /** Konumu bu tarayıcıda hatırlanan pencerenin sabit kimliği (başlık metni değil). Yoksa konum yalnız bu açılışta geçerlidir. */
  windowId?: string;
  /** `question`: onay ve kaydet/üzerine yaz soruları; açan pencerenin ortasında açılır, konum hatırlamaz, tamamen ekranda kalır. */
  kind?: 'window' | 'question';
  /**
   * Engellemeyen pencere (1208-A7): arka plan örtüsü ve odak tuzağı yok, sayfa tıklanabilir kalır; soru ve ayar pencereleri üstte açılır.
   * Escape yalnız odak pencerenin içindeyken kapatır.
   */
  modeless?: boolean;
}

// Escape'i bir alt öğe işlediyse (alan düzenlemesi geri alındı) `claimEscape` ile işaretler; pencere o olayda kapanmaz.
// `defaultPrevented` yetmez: başka bileşenler (hesap formu) Escape'te kendi nedenleriyle preventDefault çağırır.
const claimedEscapes = new WeakSet<Event>();
export function claimEscape(e: { preventDefault: () => void; nativeEvent: Event }) {
  e.preventDefault();
  claimedEscapes.add(e.nativeEvent);
}

// Açık pencereler (en üstteki sonda): Escape ve Tab yalnız en üsttekine gider (iç içe pencerelerde ikisi birden kapanmasın)
const openStack: string[] = [];
// Açık pencerelerin öğeleri: soru penceresi açan pencerenin ortasını buradan bulur
const windowEls = new Map<string, HTMLElement>();

// Odak izi: pencere açılınca odağın nereden geldiği (otomatik odaklanan bir alt öğe odağı çalmış olsa da) bilinir
let focusNow: Element | null = null;
let focusBefore: Element | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    focusBefore = focusNow;
    focusNow = e.target as Element;
  });
}

const FOCUSABLE = ['a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])', 'textarea:not([disabled])', 'summary', '[tabindex]'].map((q) => `${q}:not([tabindex="-1"])`).join(',');
// Açık yerli <dialog> (hesap formu) bu pencerenin üstündedir; içine portallanan soru pencereleri hariç
const underNativeDialog = (el: HTMLElement | null) => {
  const top = document.querySelector('dialog[open][aria-modal="true"]');
  return Boolean(top && !top.contains(el));
};
const focusables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest('fieldset[disabled]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');

export function Modal({ open, onClose, title, icon, children, className, dismissible = true, chrome = true, label, mobileFull = false, windowId, kind = 'window', modeless = false }: ModalProps) {
  const t = useT();
  // Anker bleibt an der Einbaustelle, um den Portal-Container zu bestimmen (erst im Browser vorhanden)
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  const downOnBackdrop = useRef(false);
  const move = useMovableWindow({
    elRef: dialogRef,
    windowId,
    kind,
    active: open && anchor !== null,
    getParent: () => {
      const at = openStack.indexOf(id);
      const parentId = at >= 0 ? openStack[at - 1] : openStack[openStack.length - 1];
      return parentId ? (windowEls.get(parentId) ?? null) : null;
    },
  });
  useEffect(() => {
    const el = dialogRef.current;
    if (!open || !el) return;
    windowEls.set(id, el);
    return () => { if (windowEls.get(id) === el) windowEls.delete(id); };
  });

  // Escape: yalnız en üstteki pencere kapanır; açık bir alt öğe (alan, liste) Escape'i kendisi işlediyse (`claimEscape`) pencere kapanmaz
  useEffect(() => {
    if (!open || !dismissible || modeless) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || claimedEscapes.has(e) || openStack[openStack.length - 1] !== id) return;
      if (underNativeDialog(dialogRef.current)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, dismissible, modeless, onClose, id]);

  // Açık pencere yığını ve odak dönüşü: kapanınca odak açan öğeye geri gider
  // Engellemeyen Fenster: nicht im Stapel; schließt es mit dem Fokus darin, geht der Fokus zum Öffner zurück
  useEffect(() => {
    if (!open || !modeless) return;
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || Boolean(dialogRef.current?.contains(active));
      if (lost && opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, modeless]);

  useEffect(() => {
    if (!open || modeless) return;
    openStack.push(id);
    const active = document.activeElement;
    const inside = dialogRef.current?.contains(active) ?? false;
    const opener = (inside ? focusBefore : active) as HTMLElement | null;
    return () => {
      const at = openStack.indexOf(id);
      if (at >= 0) openStack.splice(at, 1);
      if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, modeless, id]);

  // Pencere gösterilince odak pencerenin içine alınır (içeride zaten odak varsa dokunulmaz)
  const portalReady = anchor !== null;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && portalReady && dialog && !dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });
  }, [open, portalReady]);

  // Odak gövdeye düştüyse (odaklı düğme kalktı ya da kilitlendi) Tab onu pencereye geri alır; yoksa pencerenin dışına kaçardı
  useEffect(() => {
    if (!open) return;
    const onTab = (e: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (e.key !== 'Tab' || !dialog || openStack[openStack.length - 1] !== id || underNativeDialog(dialog)) return;
      const active = document.activeElement;
      if (active && active !== document.body && dialog.contains(active)) return;
      if (active && active !== document.body && !dialog.contains(active) && active.closest('[role="dialog"][aria-modal="true"]')) return; // üstte başka pencere
      e.preventDefault();
      (focusables(dialog)[e.shiftKey ? focusables(dialog).length - 1 : 0] ?? dialog).focus();
    };
    document.addEventListener('keydown', onTab, true);
    return () => document.removeEventListener('keydown', onTab, true);
  }, [open, id]);

  // Tab: odak pencerenin içinde döner (iç içe pencerede yalnız odağı taşıyan pencere işler)
  const onDialogKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (modeless) {
      if (e.key !== 'Escape' || !dismissible || claimedEscapes.has(e.nativeEvent)) return;
      e.stopPropagation(); // Escape gehört dem Fenster: Zeichenwerkzeuge und Menüs der Seite reagieren nicht mit
      onClose();
      return;
    }
    const dialog = e.currentTarget;
    if (e.key !== 'Tab' || !dialog.contains(e.target as Node) || openStack[openStack.length - 1] !== id) return;
    const items = focusables(dialog);
    if (!items.length) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialog)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Portal: sonst wird `fixed` relativ zu transformierten Vorfahren (Zonenkarten) positioniert.
  // Steckt das Modal in einem nativen <dialog> (showModal, Top Layer), muss es dort hinein – sonst liegt es dahinter.
  const fullscreen = typeof document !== 'undefined' ? document.fullscreenElement : null;
  const container = anchor ? (anchor.closest('dialog') ?? (fullscreen?.contains(anchor) ? fullscreen : document.body)) : null;

  // Im Vollbild einer Chartseite liegt `formation-main` mit z-70 im selben Stapelkontext: der Dialog muss darüber
  const inFullscreen = container !== null && container === fullscreen;
  // Engellemeyen Fenster liegt unter echten Dialogen
  let layer = inFullscreen ? 'z-[100]' : 'z-[60]';
  if (modeless) layer = inFullscreen ? 'z-[90]' : 'z-[55]';

  return (
    <>
      <span ref={setAnchor} hidden />
      {container &&
        createPortal(
        <AnimatePresence>
          {open && (
            <div onPointerDownCapture={() => { downOnBackdrop.current = false; }} className={cn('fixed inset-0 flex items-center justify-center', mobileFull ? 'sm:p-4' : 'p-4', modeless && 'pointer-events-none', layer)}>
              {!modeless && <motion.div
                className="absolute inset-0 bg-overlay"
                data-testid="modal-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onPointerDown={() => { downOnBackdrop.current = true; }}
                onClick={dismissible ? () => { if (downOnBackdrop.current) onClose(); downOnBackdrop.current = false; } : undefined}
              />}
              <motion.div
                ref={dialogRef}
                role="dialog"
                aria-modal={!modeless}
                aria-label={label}
                tabIndex={-1}
                onKeyDown={onDialogKeyDown}
                {...move.handlers}
                style={move.style}
                initial={{ opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                transition={{ type: 'spring', bounce: 0.1, duration: 0.3 }}
                className={cn(
                  'relative w-full max-w-md cursor-grab rounded-xl outline-none border border-border bg-popover p-6 text-popover-foreground shadow-2xl shadow-black/15 dark:shadow-black/60',
                  modeless && 'pointer-events-auto',
                  mobileFull && 'max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0',
                  className,
                )}
              >
                <WindowControlsProvider value={move.controls}>
                {chrome && (title || dismissible) && (
                  <div data-window-header className="mb-4 flex items-center gap-3">
                    <WindowGrip className="-ml-2" />
                    {icon}
                    {title && <h3 className="flex-1 text-base font-semibold tracking-tight">{title}</h3>}
                    {dismissible && (
                      <Tooltip content={t('ui.close.hint')} className="ml-auto">
                        <button
                          type="button"
                          onClick={onClose}
                          className="rounded-md p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
                          aria-label={t('ui.close')}
                        >
                          <X className="size-4" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                )}
                {children}
                </WindowControlsProvider>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
          container,
        )}
    </>
  );
}
