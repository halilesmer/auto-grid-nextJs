'use client';

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { DockProvider } from '@/components/chart-workspace/dock/DockProvider';
import { PhoneFrameProvider } from '@/components/chart-page/phone/PhoneFrameContext';
import { PhoneAppMenu, PhoneRail, PhoneToggle } from '@/components/chart-page/phone/PhoneParts';
import { useFixedPageScale } from '@/hooks/useFixedPageScale';
import { usePhoneLayout } from '@/hooks/usePhoneLayout';
import { cn } from '@/lib/utils';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';

interface ChartPageProps {
  /** Überschrift nur für Screenreader */
  title: string;
  /** Kopfleiste (Konto, Symbol, Seitensteuerungen) */
  topBar: ReactNode;
  /** Chartfläche */
  surface: ReactNode;
  /** Hinweise und Meldungen unter der Kopfleiste (Laden, Fehler) */
  notices: ReactNode;
  /** Schwebende Karte über dem Chart */
  floating: ReactNode;
  /** Rechte Leiste mit Seitenpanel ab lg (`ChartSideRail`); null = keine Leiste (Handy: die Karte schwebt in `floating`) */
  panel: ReactNode;
  /** Anzahl offener Panels (288 px je) neben dem Chart: ab lg wird der Chart um ihre Breite schmaler; ohne Panel bleibt es wirkungslos */
  panelCount: 0 | 1 | 2;
  /** Telefon-Anordnung (UI-39): eigene Tasten über den Zeichenwerkzeugen der rechten Spalte; ohne sie (Chart ohne Konto) gibt es weder Spalten noch untere Leiste */
  phoneRight?: ReactNode;
  /** Telefon-Anordnung: orange Taste zum Ausblenden der Tasten; ohne sie (Chart ohne Konto) bleibt die Kopfleiste immer stehen */
  phoneToggle?: boolean;
  /** Attribute für Tests am Seitenelement */
  pageProps?: Record<`data-${string}`, string | number>;
  /** `data-testid` des Seitenelements; Standard `formation-page` (Modus Formation) */
  testId?: string;
}

/**
 * Seitengerüst einer Chartseite: Chart füllt die Seite, rechts das Seitenpanel. Ab lg liegen Kopfleiste, Hinweise und schwebende Karte
 * über dem Chart. Darunter (Handy, Tablet) steht die Kopfleiste über dem Chart im Fluss (Plan „Ein Chart im System“, Kopfleiste, UI-12):
 * Sie beginnt unter der schwebenden Navigation der App (64 px), der Chart füllt den Rest, und kein Kerzenbereich liegt unter ihr.
 * Telefon-Anordnung (UI-39, `usePhoneLayout`): Tasten oben, links, rechts und unten stehen um den Chart; die orange Taste blendet sie aus, dann füllt der
 * Chart die Seite. Der Arbeitsbereich stellt seine Tasten mit `PhoneSlot` in die Leisten. Die Ränder der Chartfläche stehen als `--stage-left/-right/-bottom` bereit.
 * Die Unterkante der Kopfleiste steht als `--chart-top` auf `formation-main`; Hinweise und Karten beginnen darunter.
 */
export function ChartPage({ title, topBar, surface, notices, floating, panel, panelCount, phoneRight, phoneToggle = true, pageProps, testId = 'formation-page' }: ChartPageProps) {
  const bar = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const phone = usePhoneLayout();
  useFixedPageScale(phone);
  const buttons = usePhoneFrameStore((s) => s.buttons) || !phoneToggle;
  const setMounted = usePhoneFrameStore((s) => s.setMounted);
  const [left, setLeft] = useState<HTMLElement | null>(null);
  const [right, setRight] = useState<HTMLElement | null>(null);
  const [bottom, setBottom] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => (phone ? { left, right, bottom } : null), [phone, left, right, bottom]);
  useLayoutEffect(() => {
    if (!phone) return;
    setMounted(true);
    return () => setMounted(false);
  }, [phone, setMounted]);
  useLayoutEffect(() => {
    const el = stage.current, root = el?.closest<HTMLElement>('[data-testid="formation-main"]');
    if (!phone || !el || !root) return;
    const measure = () => {
      const s = el.getBoundingClientRect(), r = root.getBoundingClientRect();
      root.style.setProperty('--stage-left', `${s.left - r.left}px`);
      root.style.setProperty('--stage-right', `${r.right - s.right}px`);
      root.style.setProperty('--stage-bottom', `${r.bottom - s.bottom}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { observer.disconnect(); for (const side of ['left', 'right', 'bottom']) root.style.removeProperty(`--stage-${side}`); };
  }, [phone]);
  useLayoutEffect(() => {
    const wrap = bar.current, root = wrap?.closest<HTMLElement>('[data-testid="formation-main"]');
    if (!wrap || !root) return;
    const measure = () => root.style.setProperty('--chart-top', `${wrap.getBoundingClientRect().bottom - root.getBoundingClientRect().top}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);
  const rails = phone && phoneRight !== undefined;
  return (
    <PhoneFrameProvider value={slots}>
    <DockProvider>
    <div className="fixed inset-0 z-20 overflow-hidden bg-card phone:bottom-auto phone:h-dvh lg:top-(--nav-height) [&:fullscreen]:top-0" data-chart-page="" {...pageProps} data-testid={testId}>
      <h1 className="sr-only">{title}</h1>
      {/* Ab lg schiebt die offene Seitenleiste den Chart nach links (w-10 Leiste + w-72 Panel = right-82, bei 16 px Schrift 328 px; zwei Panels = right-154, 616 px), statt ihn zu überdecken; darunter liegt sie über dem Chart. Der Abstand steht in rem wie die beiden Breiten, sonst überdeckt der Chart die Leiste bei größerer Browser-Schrift. Die Leiste ganz rechts bleibt frei, solange es ein Panel gibt; ohne Panel (Setup, Frei) füllt der Chart die ganze Breite. Ab lg liegt `formation-main` über der Seitenleiste (z-70): seine Menüs (z. B. Bild) ragen sonst unter sie, und die Fläche selbst überlappt sie nicht */}
      <div className={cn('@container/formation-main absolute inset-y-0 left-0 lg:z-[70]', panel ? 'right-10' : 'right-0', panel && panelCount === 1 && 'lg:right-82', panel && panelCount === 2 && 'lg:right-154')} data-testid="formation-main">
      <div className="absolute inset-0 flex flex-col lg:block">
      <div ref={bar} className={phone ? cn('relative z-[55] shrink-0', !buttons && 'hidden') : 'pointer-events-none relative z-[53] min-w-0 shrink-0 bg-background max-lg:pt-16 [[data-chart-page]:fullscreen_&]:max-lg:pt-0 lg:absolute lg:left-[52px] lg:right-0 lg:top-0 lg:bg-transparent'}>
        {topBar}
      </div>
      {/* Dieselbe Hülle in beiden Anordnungen, damit der Chart beim Wechsel der Fenstergröße stehen bleibt; ohne Telefon-Anordnung ist sie unsichtbar */}
      <div className={phone ? 'flex min-h-0 flex-1' : 'contents'}>
        {rails && <PhoneRail side="left" hidden={!buttons}><div ref={setLeft} className="contents" /></PhoneRail>}
        <div ref={stage} className="relative min-h-0 min-w-0 flex-1 lg:absolute lg:inset-0" data-testid="formation-surface">
          {surface}
        </div>
        {rails && <PhoneRail side="right" hidden={!buttons}>{phoneRight}<div ref={setRight} className="contents" /></PhoneRail>}
      </div>
      {/* `group/tb` + `data-menu`: die Menüs dieser Tasten öffnen nach oben, wie die der unteren Werkzeugleiste (DockPackage) */}
      {rails && <div ref={setBottom} data-phone-tools="" data-menu="up" className={cn('group/tb relative z-[53] flex shrink-0 flex-col gap-1 border-t border-border bg-card px-1.5 pb-3 pt-1.5 short:pb-1.5 short:min-[640px]:flex-row short:min-[640px]:[&>div>div]:min-w-0 short:min-[640px]:[&>div>div]:flex-1', !buttons && 'hidden')} data-testid="phone-bottom" />}
      </div>
      <div className="pointer-events-none absolute left-[64px] right-3 top-[calc(var(--chart-top,0px)+0.5rem)] z-30 flex min-w-0 flex-col items-start gap-2 sm:right-20 lg:top-[136px]">
        {notices}
      </div>
      {floating}
      {phone && phoneToggle && <PhoneToggle />}
      {phone && <PhoneAppMenu />}
      </div>
      {panel}
    </div>
    </DockProvider>
    </PhoneFrameProvider>
  );
}
