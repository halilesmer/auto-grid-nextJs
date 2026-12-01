import { useEffect, useRef, type RefObject } from 'react';
import { OVERLAY_SPECS, type DrawingKind, type DrawingManager, type MagnetMode } from 'lightweight-charts-drawing';
import type { MouseEventParams, Time } from 'lightweight-charts';
import { effectiveMagnet, magnetAppliesTo, magnetPrice, type MagnetKeys, type Ohlc } from '@/lib/chart-workspace/magnetCrosshair';
import type { ChartBinding } from './runtime';

const isOhlc = (bar: unknown): bar is Ohlc => {
  const b = bar as Partial<Ohlc> | undefined;
  return typeof b?.open === 'number' && typeof b.high === 'number' && typeof b.low === 'number' && typeof b.close === 'number';
};

/** The last real pointer position over the candle pane, with the bar and the keys held at that moment */
interface Pointer { y: number; time: Time; bar: Ohlc; keys: MagnetKeys }

/**
 * Mıknatıs açıkken ve bir çizim aracı seçiliyken imleç (crosshair) tıklamadan önce de en yakın mum ucuna yapışır (ANA-17).
 * `magnetPrice` çizim kütüphanesinin yakalamasıyla aynı kuralı kullanır: gösterge ile tıklamada konan nokta aynı yere düşer.
 * Fiyat ekseni etiketi yakalanan fiyatı gösterir (etiketin rengi zaten ana renk, ayrıca boyanmaz). `data-magnet-snap` (host
 * üzerinde) yakalanan fiyatı taşır; testler onu okur.
 *
 * Fare olayı olmayan `crosshairMoved` olayları (yeni tik, yakınlaştırma, yeniden boyutlandırma) imlecin değil, yakalanmış
 * pikselin konumunu taşır; bu yüzden y ve tuşlar yalnız fare olaylarından alınır. Ctrl/⌘, Shift ve Esc tuşları fare
 * kıpırdamadan da değerlendirilir (kütüphane tuşları `window` üzerinde dinler).
 */
export function useMagnetCrosshair(binding: ChartBinding | null, manager: RefObject<DrawingManager | null>, magnet: MagnetMode) {
  const live = useRef(magnet);
  useEffect(() => { live.current = magnet; });
  useEffect(() => {
    if (!binding || binding.isDisposed()) return;
    const { chart, candles, host } = binding;
    let pointer: Pointer | null = null;
    let engaged = false;
    const snapTool = () => {
      const kind = manager.current?.tool() as DrawingKind | null | undefined;
      return kind != null && magnetAppliesTo(kind, OVERLAY_SPECS[kind]?.freehand);
    };
    const apply = () => {
      if (!pointer) return;
      const price = snapTool() ? magnetPrice(pointer.bar, pointer.y, value => candles.priceToCoordinate(value), effectiveMagnet(live.current, pointer.keys)) : null;
      if (price !== null) {
        // A position set from outside sends no crosshair event again, so there is no loop
        chart.setCrosshairPosition(price, pointer.time, candles);
        host.dataset.magnetSnap = String(price);
        engaged = true;
        return;
      }
      delete host.dataset.magnetSnap;
      if (!engaged) return;
      // The magnet ended without a mouse move (key, tool change): put the crosshair back under the pointer
      engaged = false;
      const raw = candles.coordinateToPrice(pointer.y);
      if (raw !== null) chart.setCrosshairPosition(raw, pointer.time, candles);
    };
    const onMove = (param: MouseEventParams<Time>) => {
      const bar = param.seriesData.get(candles);
      if (!param.point || param.time === undefined || !isOhlc(bar) || param.paneIndex !== candles.getPane().paneIndex()) {
        pointer = null; engaged = false; delete host.dataset.magnetSnap;
        return;
      }
      const source = param.sourceEvent;
      if (source) pointer = { y: param.point.y, time: param.time, bar, keys: { ctrl: Boolean(source.ctrlKey || source.metaKey), shift: Boolean(source.shiftKey) } };
      else if (pointer) pointer = { ...pointer, time: param.time, bar };
      else return;
      apply();
    };
    const onKey = (event: KeyboardEvent) => {
      if (!pointer) return;
      const modifier = event.key === 'Control' || event.key === 'Meta' || event.key === 'Shift';
      // Esc ends the tool in the library's own key handler; after it has run (keyup) the tool is gone
      if (!modifier && !(event.type === 'keyup' && event.key === 'Escape')) return;
      pointer = { ...pointer, keys: { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey } };
      apply();
    };
    chart.subscribeCrosshairMove(onMove);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      if (!binding.isDisposed()) chart.unsubscribeCrosshairMove(onMove);
      delete host.dataset.magnetSnap;
    };
  }, [binding, manager]);
}
