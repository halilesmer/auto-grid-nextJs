'use client';

import type { ReactNode } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { useT, type MessageKey } from '@/i18n';
import { cn } from '@/lib/utils';

const BASE = 'gap-0.5 rounded-lg border border-border bg-muted px-0.5 text-[10px] leading-[10px] font-normal text-foreground hover:bg-accent [&_svg]:size-4';

/**
 * Größen der Telefontasten nach dem Entwurf (1224-A18): `top` 44 × 34 px (Symbol über Text), `text` 34 px hoch (Symbol neben Text),
 * `side` 44 px hoch in den Spalten, `bar` 48 px hoch unten. Menü-Auslöser (DropdownMenu `triggerProps`) nehmen dieselben Klassen, mit `size="xs"`.
 */
export const PHONE_BUTTON = {
  top: cn(BASE, 'h-[34px] w-11 flex-col'),
  text: cn(BASE, 'h-[34px] gap-1 px-2 [&_svg]:size-3'),
  side: cn(BASE, 'relative h-11 w-full flex-col border-0 bg-transparent px-0'),
  bar: cn(BASE, 'h-12 w-full flex-col gap-[3px] border-0 bg-transparent px-0'),
} as const;
export type PhoneButtonKind = keyof typeof PHONE_BUTTON;
export const PHONE_ACTIVE = 'bg-accent text-primary';

export type PhoneLabelId =
  | 'menu' | 'favorite' | 'alarm' | 'more' | 'search' | 'table' | 'conditions' | 'range' | 'live' | 'image' | 'license'
  | 'favorites' | 'card' | 'magnet' | 'keep' | 'lock' | 'visibility' | 'link' | 'remove'
  | 'select' | 'lines' | 'fib' | 'patterns' | 'projections' | 'shapes' | 'text' | 'symbols' | 'measure' | 'zoom' | 'toolFavorites'
  | 'indicators' | 'trend' | 'trendSettings' | 'layers' | 'formationDrawings' | 'undo' | 'redo' | 'resetView' | 'settings' | 'fullscreen';

/** Symbol und kurzer Text einer Telefontaste; `text` ersetzt den festen Text (Zeitraum, Zeitpunkt) */
export function PhoneFace({ icon, id, text }: { icon: ReactNode; id: PhoneLabelId; text?: ReactNode }) {
  const t = useT();
  return (
    <>
      {icon}
      {/* Die Zeile ist so hoch wie die Schrift (10 px): der Rand unten lässt Platz für g, j, y und ç, ohne die Taste zu verschieben */}
      <span data-phone-label={id} className="-mb-[3px] min-w-0 max-w-full overflow-hidden pb-[3px] text-ellipsis whitespace-pre text-center">{text ?? t(`phone.${id}` as MessageKey)}</span>
    </>
  );
}

/** Telefontaste: `Button` mit den Maßen des Entwurfs; `active` = eingeschaltet (Akzentfläche, Hauptfarbe) */
export function PhoneButton({ kind, icon, id, text, active = false, className, children, ...props }: Omit<ButtonProps, 'variant' | 'size'> & { kind: PhoneButtonKind; icon: ReactNode; id: PhoneLabelId; text?: ReactNode; active?: boolean }) {
  return (
    <Button size="xs" variant="ghost" className={cn(PHONE_BUTTON[kind], active && PHONE_ACTIVE, className)} {...props}>
      <PhoneFace icon={icon} id={id} text={text} />
      {children}
    </Button>
  );
}
