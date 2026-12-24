'use client';

import { useEffect, useMemo, type RefObject } from 'react';
import type { DrawingManager } from 'lightweight-charts-drawing';
import { usePhoneTouch, type PhoneCrosshair } from '@/components/chart-workspace/usePhoneTouch';
import type { ChartBinding } from '@/components/chart-workspace/runtime';
import { useFormat, useT } from '@/i18n';
import type { Bar } from '@/lib/analysis/candles';
import { cn } from '@/lib/utils';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';

/** Höhe der Zeile in px: zwei Reihen mit Tasten (schmaler Chart), eine ohne */
const ROW_PX = { buttons: 40, bare: 26 };
/** So tief muss die Mitte des Preisschilds auf der Achse liegen: ohne Tasten unter der orangen Taste (8–42 px), sonst ganz im Chart */
const LABEL_MIN_PX = { buttons: 10, bare: 53 };
const FIELDS = ['open', 'high', 'low', 'close'] as const;

interface Props { binding: ChartBinding; manager: RefObject<DrawingManager | null>; bars: readonly Bar[]; digits: number | null; /** Ein Zeichenwerkzeug ist gewählt */ toolActive: boolean }

/** Berührung, Fadenkreuz und Preiszeile des Telefon-Charts (UI-39, 1224-A18.3) */
export function PhoneTouchLayer({ binding, manager, bars, digits, toolActive }: Props) {
  const crosshair = usePhoneTouch(binding, manager, toolActive);
  const buttons = usePhoneFrameStore((s) => s.buttons);
  const setCrosshairRow = usePhoneFrameStore((s) => s.setCrosshairRow);
  const height = buttons ? ROW_PX.buttons : ROW_PX.bare;
  const open = crosshair !== null;
  // Hinweise und Indikatornamen rücken unter die Zeile
  useEffect(() => {
    if (!open) return;
    setCrosshairRow(height);
    return () => setCrosshairRow(0);
  }, [open, height, setCrosshairRow]);
  if (!crosshair) return null;
  return (
    <>
      <PriceRow crosshair={crosshair} bars={bars} digits={digits} height={height} twoLines={buttons} />
      <AxisLabel binding={binding} crosshair={crosshair} min={buttons ? LABEL_MIN_PX.buttons : LABEL_MIN_PX.bare} />
    </>
  );
}

/** Aç / Yük / Düş / Kap der Kerze unter dem Kreuz; ihr Datum steht auf der Zeitachse. Rechts der letzten Kerze und in Lücken gibt es keine Werte */
function PriceRow({ crosshair, bars, digits, height, twoLines }: { crosshair: PhoneCrosshair; bars: readonly Bar[]; digits: number | null; height: number; twoLines: boolean }) {
  const t = useT(), fmt = useFormat();
  const byTime = useMemo(() => new Map(bars.map((b) => [b.time, b])), [bars]);
  const bar = crosshair.time === null ? undefined : byTime.get(crosshair.time);
  return (
    <div
      data-testid="phone-crosshair-row"
      data-phone-tools=""
      data-x={crosshair.x}
      data-y={crosshair.y}
      data-pane={crosshair.pane}
      data-time={bar?.time}
      data-empty={!bar}
      style={{ height }}
      className={cn('pointer-events-none absolute left-0 right-[52px] top-0 z-[52] grid content-center justify-start overflow-hidden bg-card/92 px-2 text-[10.5px] leading-[15px] tabular-nums text-muted-foreground', twoLines ? 'grid-cols-[repeat(2,max-content)] gap-x-3.5' : 'grid-cols-[repeat(4,max-content)] gap-x-[7px]')}
    >
      {bar
        ? FIELDS.map((k) => <span key={k} data-testid={`phone-ohlc-${k}`} className="whitespace-nowrap">{t(`phone.ohlc.${k}`)} <span className="text-foreground">{fmt.price(bar[k], digits ?? undefined)}</span></span>)
        : <span className="text-warning">{t('analysis.chart.noData')}</span>}
    </div>
  );
}

/**
 * Preisschild auf der Achse, wenn das der Bibliothek zu hoch läge (unter der orangen Taste oder am Rand abgeschnitten): dasselbe Schild, an
 * der höchsten freien Stelle. Sonst zeichnet die Bibliothek ihres.
 */
function AxisLabel({ binding, crosshair, min }: { binding: ChartBinding; crosshair: PhoneCrosshair; min: number }) {
  const { chart } = binding;
  const width = binding.isDisposed() ? 0 : chart.priceScale('right').width();
  const own = crosshair.y < min && width > 0;
  useEffect(() => {
    if (!own || binding.isDisposed()) return;
    binding.chart.applyOptions({ crosshair: { horzLine: { labelVisible: false } } });
    return () => { if (!binding.isDisposed()) binding.chart.applyOptions({ crosshair: { horzLine: { labelVisible: true } } }); };
  }, [own, binding]);
  if (!own) return null;
  const pane = chart.panes()[crosshair.pane], series = pane?.getSeries()[0];
  const top = (pane?.getHTMLElement()?.getBoundingClientRect().top ?? 0) - binding.host.getBoundingClientRect().top;
  const price = series?.coordinateToPrice(crosshair.y - top);
  if (!series || price == null) return null;
  const { crosshair: { horzLine }, layout } = chart.options();
  return (
    <div
      aria-hidden="true"
      data-testid="phone-crosshair-label"
      style={{ top: min, width, fontSize: layout.fontSize, fontFamily: layout.fontFamily, background: horzLine.labelBackgroundColor }}
      className="pointer-events-none absolute right-0 z-[52] -translate-y-1/2 rounded-l-xs py-0.5 pl-1.5 leading-tight text-white"
    >
      {series.priceFormatter().format(price)}
    </div>
  );
}
