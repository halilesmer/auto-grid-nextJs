'use client';

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/i18n';
import { effectiveDelayMs, effectiveHoldMs } from '@/lib/userPrefs';
import { useTooltipPrefsStore } from '@/store/useTooltipPrefsStore';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';

/**
 * Hinweis-Bausteine (Regel: hooks/RULES.md §5): jede Einstellung, jedes Feld, jeder Button
 * braucht einen erklärenden Hinweis. Text kommt aus i18n (`<label-key>.hint`), nie als Literal.
 *
 * Der Tooltip ist ein Popover im Top-Layer (`popover="manual"`): weder `overflow-hidden`
 * (Zonenkarte) noch `transform`/`backdrop-filter` schneiden ihn ab, und er liegt über den
 * nativen `<dialog>.showModal()`-Dialogen. Deshalb wird er inline gerendert (kein Portal in
 * `document.body`, das läge hinter dem Dialog) und nur solange er offen ist – sonst steht kein
 * Hinweistext im DOM.
 */
export type HintContent = string | ReactElement;

const GAP = 8; // Abstand Anker ↔ Tooltip
const EDGE = 8; // Mindestabstand zum Viewport-Rand

interface TooltipProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'content'> {
  content: HintContent;
  /** `left`: links neben dem Anker, senkrecht mittig; ohne Platz links fällt es auf `bottom` zurück (schmale Ansicht). */
  side?: 'top' | 'bottom' | 'left';
  /** Für Anker, die nur erklären ((i)-Icon, Chip): Antippen schaltet um, ein Mausklick öffnet sofort. */
  clickOpens?: boolean;
  /** Feste Öffnungsverzögerung (ms) für Maus und Tastaturfokus statt der Nutzereinstellung (1218-A6.7); ein früher Abgang öffnet nie. */
  openDelayMs?: number;
}

export function Tooltip({ content, side = 'top', clickOpens = false, openDelayMs, className, children, ...rest }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerTypeRef = useRef('mouse');
  const pointerInsideRef = useRef(false);
  // Kişisel tercihler (USR-09): açılma gecikmesi ve görünme süresi
  const prefDelayMs = useTooltipPrefsStore((st) => effectiveDelayMs(st.delay));
  const delayMs = openDelayMs ?? prefDelayMs;
  const holdMs = useTooltipPrefsStore((st) => effectiveHoldMs(st.hold));

  const clearTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
  }, [clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  // Görünme süresi dolunca kendiliğinden kapanır (fare üstünde kalsa da); null = fare ayrılana kadar
  useEffect(() => {
    if (!open || holdMs === null) return;
    const timer = setTimeout(() => setOpen(false), holdMs);
    return () => clearTimeout(timer);
  }, [open, holdMs]);

  // Position: nach dem Einblenden messen, vor dem Paint setzen (kein Flackern)
  useLayoutEffect(() => {
    const tip = tipRef.current;
    const anchor = anchorRef.current;
    if (!open || !tip || !anchor) return;
    try {
      if (typeof tip.showPopover === 'function' && !tip.matches(':popover-open')) tip.showPopover();
    } catch {
      /* ohne Popover-API bleibt es ein normales fixed-Element */
    }
    const a = anchor.getBoundingClientRect();
    const r = tip.getBoundingClientRect();
    if (side === 'left' && a.left - r.width - GAP >= EDGE) {
      const topC = Math.max(EDGE, Math.min(a.top + a.height / 2 - r.height / 2, window.innerHeight - r.height - EDGE));
      tip.style.top = `${topC}px`;
      tip.style.left = `${a.left - r.width - GAP}px`;
      return;
    }
    let top = side === 'top' ? a.top - r.height - GAP : a.bottom + GAP;
    if (side === 'top' && top < EDGE) top = a.bottom + GAP;
    else if (side !== 'top' && top + r.height > window.innerHeight - EDGE) top = a.top - r.height - GAP;
    const left = Math.max(EDGE, Math.min(a.left + a.width / 2 - r.width / 2, window.innerWidth - r.width - EDGE));
    tip.style.top = `${Math.max(EDGE, top)}px`;
    tip.style.left = `${left}px`;
  }, [open, side, content]);

  // Solange offen: Escape schließt nur den Tooltip (nicht gleich den Dialog dahinter),
  // Verschieben des Ankers (Scrollen/Größenänderung) schließt ihn, ein Tipp daneben ebenfalls (Touch).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      hide();
    };
    const onOutside = (e: PointerEvent) => {
      if (!anchorRef.current?.contains(e.target as Node)) hide();
    };
    // Nur Scrollen, das den Anker verschiebt (Seite oder ein Elternteil); ein automatisch
    // scrollendes Log daneben soll den Tooltip nicht schließen
    const onScroll = (e: Event) => {
      const target = e.target;
      if (target === document || (target instanceof Node && target.contains(anchorRef.current))) hide();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', hide);
    };
  }, [open, hide]);

  // onPointerOver statt onPointerEnter: React leitet Enter nur aus pointerout weiter und ignoriert ein
  // pointerover, dessen relatedTarget im React-Baum liegt. Sendet Chromium nach dem Schließen einer Liste
  // pointerover ohne pointerout, bliebe der Hinweis sonst ohne Timer.
  const onPointerOver = (e: ReactPointerEvent<HTMLSpanElement>) => {
    rest.onPointerOver?.(e);
    if (e.pointerType === 'touch') return;
    // UI-39: after a tap the browser keeps a "mouse" at that spot; what appears below it (bottom sheet, drawing bar) would show its hint.
    // Phone layout on a screen without hover only: tablet and desktop stay as they are.
    if (usePhoneFrameStore.getState().mounted && window.matchMedia('(hover: none)').matches) return;
    // pointerover bubbelt von Kindern und kommt bei Layoutwechseln erneut: nur das erste nach dem Betreten zählt,
    // sonst öffnet ein Hinweis nach Klick oder Escape wieder, obwohl der Zeiger die Fläche nie verlassen hat
    if (pointerInsideRef.current) return;
    pointerInsideRef.current = true;
    clearTimer();
    if (delayMs <= 0) setOpen(true);
    else timerRef.current = setTimeout(() => setOpen(true), delayMs);
  };

  const child = isValidElement<{ 'aria-describedby'?: string }>(children) ? children : null;
  const described = child
    ? cloneElement(child, {
        'aria-describedby': open ? [child.props['aria-describedby'], id].filter(Boolean).join(' ') : child.props['aria-describedby'],
      })
    : children;

  return (
    <span
      {...rest}
      ref={anchorRef}
      data-tooltip-trigger
      className={cn('inline-flex shrink-0', className)}
      onPointerOver={onPointerOver}
      onPointerLeave={(e) => {
        rest.onPointerLeave?.(e);
        pointerInsideRef.current = false;
        if (pointerTypeRef.current !== 'touch') hide();
      }}
      onPointerDown={(e) => {
        rest.onPointerDown?.(e);
        pointerTypeRef.current = e.pointerType;
        // Klick auf den Button selbst: Tooltip weg (bei Touch auf einem clickOpens-Anker regelt der Klick das)
        if (!(clickOpens && e.pointerType === 'touch')) hide();
      }}
      onClick={(e) => {
        rest.onClick?.(e);
        if (!clickOpens) return;
        if (pointerTypeRef.current === 'touch') setOpen((o) => !o);
        else {
          clearTimer();
          setOpen(true);
        }
      }}
      onFocus={(e) => {
        rest.onFocus?.(e);
        // Nur Tastaturfokus (kein Tooltip nach einem Mausklick)
        let visible = true;
        try {
          visible = (e.target as HTMLElement).matches(':focus-visible');
        } catch {
          /* :focus-visible nicht unterstützt → immer zeigen */
        }
        if (visible) {
          clearTimer();
          if (openDelayMs !== undefined && delayMs > 0) timerRef.current = setTimeout(() => setOpen(true), delayMs);
          else setOpen(true);
        }
      }}
      onBlur={(e) => {
        rest.onBlur?.(e);
        hide();
      }}
    >
      {described}
      {open && (
        <span
          ref={tipRef}
          id={id}
          role="tooltip"
          popover="manual"
          className={cn(
            'pointer-events-none fixed inset-auto z-[100] m-0 w-max max-w-[min(20rem,calc(100vw-1rem))] overflow-visible',
            'whitespace-pre-line rounded-md border border-border bg-popover px-2.5 py-1.5 text-left',
            'text-xs font-normal normal-case leading-snug tracking-normal text-popover-foreground',
            'shadow-xl shadow-black/10 dark:shadow-black/50',
          )}
        >
          {content}
        </span>
      )}
    </span>
  );
}

/** Kleines (i)-Icon mit Tooltip; steht hinter dem Label eines Feldes oder Schalters. */
export function InfoHint({ hint, className }: { hint: HintContent; className?: string }) {
  const t = useT();
  return (
    <Tooltip content={hint} clickOpens>
      <span
        role="img"
        tabIndex={0}
        aria-label={t('ui.hint')}
        data-testid="field-hint"
        // Steht oft in einem <label>: ohne das leitet der Klick auf (i) ans Feld/den Schalter weiter
        onClick={(e) => e.preventDefault()}
        className={cn(
          'inline-flex size-4 cursor-help items-center justify-center rounded-full text-muted-foreground/70 transition-colors',
          'hover:text-foreground focus-visible:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        <Info size={12} aria-hidden="true" />
      </span>
    </Tooltip>
  );
}

/** Beschriftung + (i)-Hinweis. Der Label-Text bleibt in eigenem <span> (Selektoren der Tests). */
export function FieldLabel({ label, hint, className }: { label: ReactNode; hint: HintContent; className?: string }) {
  return (
    <span className={cn('flex items-center gap-1', className)}>
      <span>{label}</span>
      <InfoHint hint={hint} />
    </span>
  );
}
