'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from '@/components/ui/animated-toast';
import { orderKeyOf, pillOf, pipsBetween, recordOfHit, resultPipsOf, tradeKeyOf, type EnteredMark, type EnteredSource, type PillInfo } from '@/lib/formation/enteredTrade';
import type { ScanHit } from '@/lib/formation/scan';
import type { FormationBar } from '@/lib/formation/types';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';

export interface Balloon {
  hit: ScanHit;
  info: PillInfo;
  /** `card`: Ballon an der Pille der Karte; `chart`: Menü an der Etikett-Karte im Chart (FRM-78). Beide schreiben dieselbe Zeile (ein Schlüssel) */
  source: EnteredSource;
  /** Viewport-Koordinaten: unter der Pille, beim Chart der Klickpunkt */
  x: number;
  y: number;
}

/**
 * Karte „İşleme girdim“ (FRM-77): Zustand jedes Treffers, Ballon, Schreiben der Kennzeichen und die Füllung (Emir → Handel).
 * `bars`: Kerzen der Zeiteinheit des Charts (zum Nachrechnen des Stands beim Schreiben); `price`: Schluss der laufenden M15-Kerze.
 */
/** Breite des Ballons in px (Klasse `w-72` in `EnteredTradeAsk`) */
const BALLOON_WIDTH = 288;
/** Höhe des höchsten Menüs im Chart in px (Titel, Zeile, Stand, drei Einträge), für die untere Grenze */
const CHART_MENU_HEIGHT = 190;

export function useEnteredCard({ symbol, hits, bars, barsTf, price, digits, nowSec, onShowConditions }: {
  symbol: string | null;
  hits: readonly ScanHit[];
  bars: readonly FormationBar[] | undefined;
  barsTf: string | null;
  price: number | null;
  digits: number | null;
  nowSec: () => number;
  /** „Koşulları göster“ im Menü des Charts: die Karte zeigt den Reiter der Bedingungen */
  onShowConditions?: () => void;
}) {
  // samt geleerter Zeilen: nach „Temizle“ fragt die Karte einen beendeten Handel nicht noch einmal
  const marks = useEnteredTradesStore((s) => s.all);
  const store = useEnteredTradesStore;
  const [balloon, setBalloon] = useState<Balloon | null>(null);
  const list = useMemo(() => marks ?? [], [marks]);

  const infoOf = useCallback((hit: ScanHit): PillInfo | null => (symbol && marks ? pillOf(hit, symbol, list) : null), [symbol, marks, list]);

  // Füllung: die Suche zeigt den eingegangenen Handel eines Emirs → das Kennzeichen wandert auf den Handelsschlüssel (die Zeit kommt von der Einstiegskerze).
  // Die Favoriten- und Alarm-Suche (FormationScanRunner) ruft dieselbe Aktion für ihre Produkte.
  useEffect(() => {
    if (symbol && marks && hits.length > 0) void store.getState().fillFromHits(symbol, hits, barsTf, bars);
  }, [symbol, marks, hits, bars, barsTf, store]);

  const close = useCallback(() => setBalloon(null), []);
  const open = useCallback((hit: ScanHit, rect: DOMRect) => {
    const info = infoOf(hit);
    if (!info) return;
    // Der Ballon (w-72 = Breite des Panels) bleibt im Panel der Karte: sein rechter Rand geht nicht über den des Panels, sonst läge er auf der Leiste rechts
    const panel = document.querySelector<HTMLElement>('[data-testid="entered-pill"]')?.closest<HTMLElement>('[data-testid="chart-panel"]')?.getBoundingClientRect();
    const x = panel ? Math.max(panel.left, Math.min(rect.left, panel.right - BALLOON_WIDTH)) : rect.left;
    setBalloon({ hit, info, source: 'card', x, y: rect.bottom + 6 });
  }, [infoOf]);

  /** FRM-78: Menü an der Karte des Eintrittsetiketts im Chart; dieselbe Regel und dieselben Aktionen wie der Ballon der Karte */
  const openAt = useCallback((hit: ScanHit, x: number, y: number) => {
    const info = infoOf(hit);
    if (!info) return;
    // Das Menü bleibt im Zeichenbereich des Charts: sein rechter Rand geht nicht über den des Overlays (vor der Preisachse), sonst läge es auf der Achse und der Karte rechts;
    // unten rutscht es nach oben (Höhe des größten Menüs: Ausstiege mit Stand)
    const area = document.querySelector<HTMLElement>('[data-testid="formation-overlay"]')?.getBoundingClientRect();
    const cx = area ? Math.max(area.left, Math.min(x, area.right - BALLOON_WIDTH)) : x;
    const cy = area ? Math.max(area.top, Math.min(y, area.bottom - CHART_MENU_HEIGHT)) : y;
    setBalloon({ hit, info, source: 'chart', x: cx, y: cy });
  }, [infoOf]);

  /** Ergebnis des Handels beim aktuellen Preis in Pip (bei 3 oder 5 Nachkommastellen, sonst Preisabstand) */
  const resultNow = useMemo(() => {
    if (!balloon || price === null) return null;
    const entry = balloon.hit.candidate.trade?.entry;
    if (entry == null) return null;
    return { price, pips: pipsBetween(entry, price, balloon.hit.candidate.side, digits), distance: Math.abs(price - entry) };
  }, [balloon, price, digits]);

  const actions = useMemo(() => {
    const done = (ok: boolean) => ok && setBalloon(null);
    const source: EnteredSource = balloon?.source ?? 'card';
    return {
      orderYes: async (hit: ScanHit) => {
        if (!symbol || hit.candidate.trade?.entry == null) return;
        done(await store.getState().put({ kind: 'order', state: 'entered', source, marked_at: Math.floor(nowSec()), order_key: orderKeyOf(hit, symbol), symbol, form: hit.form, tf: hit.tf, side: hit.candidate.side, order_price: hit.candidate.trade.entry }));
      },
      tradeAnswer: async (hit: ScanHit, entered: boolean) => {
        if (!symbol) return;
        const rec = recordOfHit(hit, symbol, hit.tf === barsTf ? bars : undefined);
        if (!rec) return toast.error(`${symbol}`);
        done(await store.getState().put({ kind: 'trade', state: entered ? 'entered' : 'declined', source, marked_at: Math.floor(nowSec()), trade: rec }));
      },
      movedYes: async (mark: EnteredMark, to: number) => done(await store.getState().orderPrice(mark.key, to)),
      movedKeep: async (mark: EnteredMark, to: number) => done(await store.getState().keepPrice(mark.key, to)),
      showConditions: () => { setBalloon(null); onShowConditions?.(); },
      remove: async (mark: EnteredMark) => done(await store.getState().remove(mark.key)),
      unfill: async (mark: EnteredMark) => done(await store.getState().unfill(mark.key)),
      exit: async (mark: EnteredMark) => {
        const rec = mark.trade;
        if (!rec || price === null) return;
        done(await store.getState().exit({ key: mark.key, price, time: Math.floor(nowSec()), result_pips: pipsBetween(rec.entry, price, rec.side, digits) }));
      },
    };
  }, [symbol, bars, barsTf, price, digits, nowSec, store, balloon?.source, onShowConditions]);

  return { infoOf, balloon, open, openAt, close, resultNow, actions, tradeKeyOf, resultPipsOf };
}
