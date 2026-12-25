'use client';

import type { CSSProperties, ReactNode, RefObject } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PHONE_SHEET, PHONE_SHEET_BODY, PhoneSheetHeader, onWidthChange, sheetContainer, useCloseOnOutsidePress, usePhoneSheet, useSheetFocus } from '@/components/ui/phone-sheet';
import { Tooltip } from '@/components/ui/tooltip';
import { useT, type MessageKey } from '@/i18n';
import type { ContextTimeframe } from '@/lib/formation/params';
import type { ScanFormation } from '@/lib/formation/scan';
import { STRIP_TIMEFRAMES, type StripRow, type StripState } from '@/lib/formation/stripRows';
import { cn } from '@/lib/utils';

/** Beschriftung der Zellen: Chart-Karte und Favoriten-Leiste nennen die Zeiteinheiten gleich, wie die Knöpfe des Charts (1216-A12.3) */
const STRIP_LABELS: Record<ContextTimeframe, string> = { M15: 'M15', H1: 'H1', H4: 'H4', D1: 'D1' };

/** Zustandsfarben aus den Themenvariablen (hell: dunklere Töne, dunkel: die helleren), Takip gestrichelt */
const LINE: Record<StripState, string> = {
  valid: 'border-success',
  forming: 'border-warning',
  watch: 'border-dashed border-info',
};

/**
 * 1216-A12: vier Zellen (M15 H1 H4 D1) in einem runden Rahmen. Zelle mit Formation: helle Schrift und eine kurze Linie in der Zustandsfarbe darunter;
 * Zelle ohne: blass, nicht klickbar. Die Zeile liegt in einem Subgrid, damit Namensspalte und Zellen über alle Zeilen fluchten.
 */
export function StripCells({ form, cells, onPick, searched }: {
  form: ScanFormation;
  cells: StripRow['cells'];
  onPick: (form: ScanFormation, tf: ContextTimeframe) => void;
  /** 1218-A1: a timeframe that was not searched (false) has a dashed cell: "no formation" is not known there */
  searched?: Readonly<Partial<Record<ContextTimeframe, boolean>>>;
}) {
  const t = useT();
  const name = t(`formation.form.${form}` as MessageKey);
  return (
    <div role="group" aria-label={t('formation.strip.group', { form: name })} className="col-span-4 grid h-7 grid-cols-4 overflow-hidden rounded-full border border-border" data-testid={`strip-cells-${form}`}>
      {STRIP_TIMEFRAMES.map((tf) => {
        const state = cells[tf];
        const border = 'border-r border-border/70 last:border-r-0';
        if (!state) {
          return (
            <span key={tf} aria-label={t('formation.strip.cell.none', { form: name, tf: STRIP_LABELS[tf] })} data-testid={`strip-cell-${form}-${tf}`} data-state="none" className={cn('inline-flex items-center justify-center font-mono text-[11px] text-muted-foreground/40', border, searched?.[tf] === false && 'border-dashed')} data-searched={searched ? String(searched[tf] !== false) : undefined}>
              {STRIP_LABELS[tf]}
            </span>
          );
        }
        const stateName = t(`formation.strip.state.${state}` as MessageKey);
        return (
          <Tooltip key={tf} content={stateName} role="presentation" className={cn('flex h-full min-w-0', border)}>
            <button
              type="button"
              aria-label={t('formation.strip.cell.hint', { form: name, tf: STRIP_LABELS[tf], state: stateName })}
              data-testid={`strip-cell-${form}-${tf}`}
              data-state={state}
              onClick={() => onPick(form, tf)}
              className="relative inline-flex h-full w-full cursor-pointer items-center justify-center font-mono text-[11px] text-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {STRIP_LABELS[tf]}
              <span aria-hidden="true" className={cn('absolute inset-x-[30%] bottom-1 h-0 rounded-sm border-t-2', LINE[state])} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Zeilen Name + Zellen auf einem gemeinsamen Gitter: Namensspalte `max-content`, vier Zellen je 54 px, der Rest bleibt leer */
export function StripRows({ rows, onPick, className, searched, children }: {
  rows: readonly StripRow[];
  onPick: (form: ScanFormation, tf: ContextTimeframe) => void;
  className?: string;
  searched?: Readonly<Partial<Record<ContextTimeframe, boolean>>>;
  /** Weitere Zeilen auf demselben Gitter (Summe): nur so stehen sie unter den Zellen */
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <div className={cn('grid grid-cols-[max-content_repeat(4,54px)_minmax(0,1fr)] items-center gap-y-1.5', className)} data-testid="strip-rows">
      {rows.map((row) => (
        <div key={row.form} className="col-span-full grid grid-cols-subgrid items-center" data-testid={`strip-row-${row.form}`}>
          <span className="pr-4 text-[13px] text-foreground">{t(`formation.form.${row.form}` as MessageKey)}</span>
          <StripCells form={row.form} cells={row.cells} onPick={onPick} searched={searched} />
        </div>
      ))}
      {children}
    </div>
  );
}

/** Farbzeichen: geschlossene Linie = gültig und im Aufbau, gestrichelt = Takip */
export function StripLegend() {
  const t = useT();
  const item = (cls: string, text: string) => (
    <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={cn('size-3 rounded-[4px] border', cls)} />{text}</span>
  );
  return (
    <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground" data-testid="strip-legend">
      {item('border-success', t('formation.strip.state.valid'))}
      {item('border-warning', t('formation.strip.state.forming'))}
      {item('border-dashed border-info', t('formation.strip.legend.watch'))}
    </div>
  );
}

/** Karte im Chart: Kopf (Produkt + X), Zeilen, Summe (wie die Badges, Takip zählt nicht), Legende */
export function FormationStripCard({ symbol, rows, totals, onPick, onClose, anchorRef }: {
  symbol: string;
  rows: readonly StripRow[];
  totals: Record<ContextTimeframe, number>;
  onPick: (form: ScanFormation, tf: ContextTimeframe) => void;
  onClose: () => void;
  /** Button that opens the card: the card sits centered below it; a click outside closes it */
  anchorRef: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const phone = usePhoneSheet();
  const cardRef = useRef<HTMLElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (phone) return;
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      const w = cardRef.current?.offsetWidth ?? 0;
      if (!a) return;
      const left = Math.min(Math.max(a.left + a.width / 2 - w / 2, 8), Math.max(8, window.innerWidth - w - 8));
      setPos({ left, top: a.bottom + 6 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchorRef, rows.length, phone]);
  // Telefon-Anordnung (UI-39): Blatt von unten; X, Tipp daneben, Escape und Drehen schließen
  useSheetFocus(phone, cardRef, () => anchorRef.current?.querySelector('button'));
  useEffect(() => {
    if (!phone) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', key);
    const offWidth = onWidthChange(onClose);
    return () => { window.removeEventListener('keydown', key); offWidth(); };
  }, [phone, onClose]);
  useEffect(() => {
    if (phone) return;
    const down = (e: PointerEvent) => {
      const n = e.target as Node;
      if (cardRef.current?.contains(n) || anchorRef.current?.contains(n)) return;
      onClose();
    };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, [anchorRef, onClose, phone]);
  useCloseOnOutsidePress(phone, cardRef, onClose, '[data-testid="formation-strip-button"]');
  const title = <><b>{symbol}</b> <span className="text-muted-foreground">· {t('formation.strip.button')}</span></>;
  let style: CSSProperties | undefined = pos ? { left: pos.left, top: pos.top, maxHeight: `calc(100vh - ${pos.top}px - 12px)` } : { visibility: 'hidden' };
  if (phone) style = undefined;
  const card = (
    <section ref={cardRef} tabIndex={phone ? -1 : undefined} style={style} role={phone ? 'dialog' : undefined} aria-label={t('formation.strip.title', { symbol })} data-testid="formation-strip-card" data-phone-sheet={phone ? '' : undefined} data-phone-tools={phone ? '' : undefined} className={phone ? cn(PHONE_SHEET, 'pointer-events-auto z-[58]') : 'fixed z-50 w-max max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-border bg-card text-card-foreground shadow-xl'}>
      {phone ? <PhoneSheetHeader title={title} closeLabel={t('formation.strip.close')} closeTestId="formation-strip-close" closeHint={t('formation.strip.close.hint')} onClose={onClose} /> : <header className="flex items-center justify-between gap-6 border-b border-border px-4 py-2">
        <span className="text-sm">{title}</span>
        <Tooltip content={t('formation.strip.close.hint')} role="presentation">
          <button type="button" aria-label={t('formation.strip.close')} data-testid="formation-strip-close" onClick={onClose} className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </Tooltip>
      </header>}
      <div className={phone ? cn(PHONE_SHEET_BODY, 'px-0 [&_[role=group]]:h-10') : 'contents'}>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground" data-testid="formation-strip-empty">{t('formation.strip.empty')}</p>
      ) : (
        <>
          <StripRows rows={rows} onPick={onPick} className="px-4 pt-3">
            <div className="col-span-full -mx-4 mt-1.5 grid grid-cols-subgrid items-center border-t border-border bg-muted/40 px-4 py-2 text-xs" data-testid="strip-totals">
              <span className="pr-4 text-muted-foreground">{t('formation.strip.total')}</span>
              {STRIP_TIMEFRAMES.map((tf) => (
                <span key={tf} data-testid={`strip-total-${tf}`} className={cn('text-center font-bold tabular-nums', totals[tf] > 0 ? 'text-success' : 'text-muted-foreground/60')}>{totals[tf]}</span>
              ))}
            </div>
          </StripRows>
          <div className="border-t border-border px-4 py-2"><StripLegend /></div>
        </>
      )}
      </div>
    </section>
  );
  return phone ? createPortal(card, sheetContainer()) : card;
}
