'use client';

import type { ReactNode } from 'react';
import { useInPhoneFrame } from './phone/PhoneFrameContext';
import { PhoneNotices } from './phone/PhoneParts';

/**
 * Hinweise und schwebende Karte einer Chartseite. `ChartPage` misst die Unterkante der Kopfleiste und legt sie als `--chart-top`
 * auf `formation-main`; Hinweise und Karte (ab lg) beginnen darunter.
 * Unter lg liegt die Karte unten über den Werkzeugen des Charts; zugeklappt in einem eigenen Streifen (FloatingCard).
 * In der Telefon-Anordnung (UI-39) stehen die Hinweise hinter einer Taste (PhoneNotices); `empty` (keine Kerzen) hält die Liste offen.
 */
export function ChartOverlays({ notices, empty = false, children }: { notices: ReactNode; empty?: boolean; children?: ReactNode }) {
  const phone = useInPhoneFrame();
  return (
    <div className="pointer-events-none absolute inset-0">
      {children}
      {/* Nach der Karte: die Datenqualitäts-Warnung bleibt sichtbar, auch wenn die Karte neben dem Chart steht */}
      {phone ? <PhoneNotices forceOpen={empty}>{notices}</PhoneNotices> : <div className="pointer-events-none absolute z-30 left-[64px] right-3 top-[calc(var(--chart-top,0px)+0.5rem)] flex min-w-0 flex-col items-start gap-2 sm:right-20">{notices}</div>}
    </div>
  );
}

/** Ein Hinweis auf dem Chart: fängt Klicks, obwohl die Ebene darunter sie durchreicht. `info`: keine Warnung, zählt auf dem Telefon nicht mit */
export function ChartNotice({ info = false, children }: { info?: boolean; children: ReactNode }) {
  return <div data-notice={info ? 'info' : 'warn'} className="pointer-events-auto w-full max-w-md empty:hidden">{children}</div>;
}
