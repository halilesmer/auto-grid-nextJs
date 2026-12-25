import {
  AreaSeries, BaselineSeries, ColorType, CrosshairMode, createTextWatermark, HistogramSeries, LineSeries, LineStyle, LineType, PriceScaleMode,
  type AutoscaleInfoProvider, type IChartApi, type IPaneApi, type ISeriesApi, type LineWidth, type ISeriesPrimitive, type IPrimitivePaneView, type ITextWatermarkPluginApi, type SeriesAttachedParameter, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import type { Bar, MissingRange } from '@/lib/analysis/candles';
import { readChartColors, withAlpha } from '@/lib/chartTheme';
import { canvasColor } from '@/lib/formation/lineStyle';
import { rowStyle } from '@/lib/chart-workspace/indicatorStyle';
import { aggregateIndicatorBars, calculateIndicator, isOscillator, SYSTEM_RSI_ID, visibleAtInterval, type Indicator, type Value } from '@/lib/chart-workspace/indicators';
import { orderPanes, presentPanes, type SystemPaneId } from '@/lib/chart-workspace/paneOrder';
import { valueAtTime } from '@/lib/chart-workspace/hover';
import type { Appearance } from '@/lib/chart-workspace/settings';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';

/** Stored indicator color for the canvas: `var(--muted-foreground)` (gray swatch) becomes the theme's real color; '' stays '' (role color) */
export const ownColor = (color: string) => canvasColor(color, name => (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name)));

export interface ChartBinding { chart: IChartApi; candles: ISeriesApi<'Candlestick'>; host: HTMLDivElement; defaultMargins?: () => { top: number; bottom: number }; isDisposed: () => boolean; onDispose: (callback: () => void) => () => void; dispose: () => void }
/**
 * Fadenkreuz und Preisetikett bleiben immer sichtbar (TradingView): Liegt eine Formation oder Zeichnung als SVG/DOM über dem Chart,
 * meldet lightweight-charts „Zeiger verlassen“ und löscht das Fadenkreuz. Darum setzen wir es dort selbst aus der Zeigerposition.
 */
function keepCrosshairOverOverlays(chart: IChartApi, candles: ISeriesApi<'Candlestick'>, host: HTMLElement): () => void {
  let ours = false;
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || e.buttons) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target instanceof HTMLCanvasElement || !host.contains(target) || target.closest('button,input,select,textarea,a,[role="dialog"],[role="menu"]')) {
      if (ours) { ours = false; try { chart.clearCrosshairPosition(); } catch { /* Chart schon entfernt */ } }
      return;
    }
    try {
      const rect = host.getBoundingClientRect();
      const x = e.clientX - rect.left - chart.priceScale('left').width(), y = e.clientY - rect.top;
      const pane = chart.paneSize(0);
      if (x < 0 || y < 0 || x > pane.width || y > pane.height) return;
      const time = chart.timeScale().coordinateToTime(x), price = candles.coordinateToPrice(y);
      if (time === null || price === null) return;
      chart.setCrosshairPosition(price, time, candles);
      ours = true;
    } catch { /* Chart schon entfernt */ }
  };
  window.addEventListener('pointermove', move, true);
  return () => window.removeEventListener('pointermove', move, true);
}
export function createChartBinding(chart: IChartApi, candles: ISeriesApi<'Candlestick'>, host: HTMLDivElement, defaultMargins?: ChartBinding['defaultMargins']): ChartBinding {
  const callbacks = new Set<() => void>();
  let disposed = false;
  const stopCrosshair = keepCrosshairOverOverlays(chart, candles, host);
  callbacks.add(stopCrosshair);
  return { chart, candles, host, defaultMargins, isDisposed: () => disposed,
    onDispose(callback) { if (disposed) { callback(); return () => {}; } callbacks.add(callback); return () => { callbacks.delete(callback); }; },
    dispose() { if (disposed) return; disposed = true; for (const callback of callbacks) callback(); callbacks.clear(); },
  };
}
/** Kleinster Kerzenabstand in px (`minBarSpacing`); Standard von lightweight-charts wäre 0,5, 0,2 erlaubt mehr Auszoomen (1107-A9.3) */
export const MIN_BAR_SPACING_PX = 0.2;

/**
 * Öffnungsansicht wie bei TradingView (1118-A5.1 = B): die letzten Kerzen mit dem Standard-Kerzenabstand von lightweight-charts und
 * dem Standard-Abstand rechts, an die letzte Kerze geschoben. Gilt beim Öffnen (auch Symbol-, Zeitrahmenwechsel, Neuladen) und für
 * „Ansicht zurücksetzen“. Der Zoom wird nicht gespeichert (Journal 2026-11-18-chart-view-like-tradingview).
 */
export function openingView(chart: IChartApi) {
  setRightGap(chart, RIGHT_GAP_BARS);
  chart.timeScale().resetTimeScale();
}
/** Leerer Raum rechts der letzten Kerze in Kerzen (1119-A1.1 = B: 10 Kerzen, wie die Einstellung „Rechter Rand“ bei TradingView) */
export const RIGHT_GAP_BARS = 10;
/** Schreibt `rightOffset`; `resetTimeScale()` und `fitContent()` lesen ihn (fitContent rechnet ihn in den Bereich ein) */
export function setRightGap(chart: IChartApi, bars: number) {
  chart.timeScale().applyOptions({ rightOffset: bars });
}
/** Zeitraum in der Kopfleiste: alle Kerzen einmal einpassen, rechts bleibt der Rand von 10 Kerzen */
export function fitWithGap(chart: IChartApi) {
  setRightGap(chart, RIGHT_GAP_BARS);
  chart.timeScale().fitContent();
}

/**
 * Schreibt den sichtbaren Zeitbereich (von,bis in Kerzenzeit) als `data-visible-range` an die Elemente `hosts` (Tests und
 * Fehlersuche; der Chart zeichnet in <canvas>). Speichert nichts. Gibt die Abmeldung zurück.
 */
export function publishVisibleRange(chart: IChartApi, hosts: HTMLElement[]): () => void {
  const scale = chart.timeScale();
  const publish = () => {
    const range = scale.getVisibleRange();
    if (range) hosts.forEach((host) => host.setAttribute('data-visible-range', `${range.from},${range.to}`));
    // Mantıksal aralık (kerze indeksi): sağ boşluk `to - son indeks` olarak okunur
    const logical = scale.getVisibleLogicalRange();
    if (logical) hosts.forEach((host) => host.setAttribute('data-visible-logical', `${logical.from},${logical.to}`));
  };
  // Steht die Ansicht beim Anmelden schon, meldet der Chart danach keine Änderung mehr
  publish();
  scale.subscribeVisibleLogicalRangeChange(publish);
  return () => scale.unsubscribeVisibleLogicalRangeChange(publish);
}

/** Fadenkreuz wie TradingView: gestrichelt = lange Striche (LargeDashed), nicht die kurzen von lightweight-charts. */
export function crosshairLineStyle(v: string) { return v === 'dashed' ? LineStyle.LargeDashed : lineStyle(v); }
export function lineStyle(v: string) { if (v === 'dashed') return LineStyle.Dashed; if (v === 'dotted') return LineStyle.Dotted; return LineStyle.Solid; }
function scaleMode(v: string) { if (v === 'log') return PriceScaleMode.Logarithmic; if (v === 'percent') return PriceScaleMode.Percentage; return PriceScaleMode.Normal; }
export function appearanceColors(a: Appearance) {
  const c = readChartColors(), css = getComputedStyle(document.documentElement);
  const classic = a.preset === 'classic';
  const bg = a.background || (classic ? css.getPropertyValue('--chart-classic-bg').trim() : css.getPropertyValue('--card').trim());
  const white = css.getPropertyValue('--chart-classic-fg').trim();
  return { ...c, background: bg, up: a.up || (classic ? bg : c.up), down: a.down || (classic ? white : c.down), borderUp: a.borderUp || (classic ? white : c.up), borderDown: a.borderDown || (classic ? white : c.down), wickUp: a.wickUp || (classic ? white : c.up), wickDown: a.wickDown || (classic ? white : c.down), text: a.textColor || (classic ? white : c.text) };
}
/** Son yazılan autoScale ve ölçek kipi; applyAppearance bunları yalnız değişince yeniden yazar */
const appliedScale = new WeakMap<ChartBinding, { autoScale?: boolean; mode?: PriceScaleMode }>();
/** Fiyat ölçeğini ayardaki otomatik ölçeğe döndürür (Sığdır düğmesi) */
export function resetPriceScale(binding: ChartBinding, autoScale: boolean) {
  if (binding.isDisposed()) return;
  const scale = binding.candles.priceScale();
  scale.setAutoScale(autoScale);
  // setAutoScale yalnız seçeneği yazar; kütüphane fiyat aralığını bir sonraki ölçek/veri değişikliğine kadar yeniden hesaplamaz
  // (sürüklemeden sonra Sığdır, eksenin eski kalmasına yol açardı). Aynı kipi yeniden yazmak aralığı geçersiz kılar (UI-30).
  if (autoScale) scale.applyOptions({ mode: scale.options().mode });
  appliedScale.set(binding, { ...appliedScale.get(binding), autoScale });
}
/** Otomatik ölçek açıkken bu kadar dikey sürükleme mumları kaydırmaya başlar; daha azı yatay kaydırmadır */
const VERTICAL_PAN_START_PX = 6;
/**
 * Mumları dikey sürükleme. lightweight-charts gövdeyi yalnız otomatik ölçek kapalıyken dikey kaydırır; açıkken dikey
 * sürüklenen ilk harekette ölçek kapatılır ve bu sürükleme burada sürer. Sonraki sürüklemeleri kütüphane kendi yapar.
 * Çizim sürüklenirken kütüphane handleScroll'u kapatır; o zaman dokunulmaz.
 */
export function enableVerticalPan(binding: ChartBinding): () => void {
  const { chart, candles, host } = binding;
  let start: { y: number; id: number } | null = null, pan: { from: number; to: number; log: boolean } | null = null;
  const scrollAllowed = () => { const h = chart.options().handleScroll; return typeof h === 'object' ? h.pressedMouseMove : !!h; };
  const down = (e: PointerEvent) => {
    start = null; pan = null;
    if (binding.isDisposed() || e.button !== 0 || e.pointerType !== 'mouse' || !(e.target instanceof HTMLCanvasElement)) return;
    const scale = candles.priceScale(), mode = scale.options().mode;
    if (!scale.options().autoScale || (mode !== PriceScaleMode.Normal && mode !== PriceScaleMode.Logarithmic)) return;
    const box = host.getBoundingClientRect(), left = chart.priceScale('left').width(), pane = chart.paneSize(0);
    const x = e.clientX - box.left, y = e.clientY - box.top;
    if (x < left || x > left + pane.width || y < 0 || y > pane.height) return;
    start = { y: e.clientY, id: e.pointerId };
  };
  const move = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id || binding.isDisposed()) return;
    if ((e.buttons & 1) === 0) { start = null; pan = null; return; }
    const dy = e.clientY - start.y, scale = candles.priceScale();
    if (!pan) {
      if (Math.abs(dy) < VERTICAL_PAN_START_PX) return;
      const range = scale.getVisibleRange();
      if (!scrollAllowed() || !range) { start = null; return; }
      const log = scale.options().mode === PriceScaleMode.Logarithmic;
      if (log && (range.from <= 0 || range.to <= 0)) { start = null; return; }
      pan = log ? { from: Math.log(range.from), to: Math.log(range.to), log } : { from: range.from, to: range.to, log };
      scale.setAutoScale(false);
    }
    const height = chart.paneSize(0).height;
    if (height <= 1) return;
    const shift = (scale.options().invertScale ? -dy : dy) * (pan.to - pan.from) / (height - 1);
    const from = pan.from + shift, to = pan.to + shift;
    scale.setVisibleRange(pan.log ? { from: Math.exp(from), to: Math.exp(to) } : { from, to });
  };
  const up = (e: PointerEvent) => { if (start && e.pointerId === start.id) { start = null; pan = null; } };
  host.addEventListener('pointerdown', down, true);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  return () => {
    host.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
  };
}
export function applyAppearance(binding: ChartBinding, a: Appearance, digits: number | null) {
  if (binding.isDisposed()) return;
  const { chart, candles } = binding, c = appearanceColors(a);
  chart.applyOptions({
    layout: { background: { type: ColorType.Solid, color: c.background }, textColor: c.text, fontSize: a.fontSize, panes: { separatorColor: a.separator || (a.preset === 'classic' ? c.text : c.separator), separatorHoverColor: withAlpha(c.primary, 0.5), enableResize: true } },
    grid: { vertLines: { visible: a.gridV, color: a.gridColor || c.grid }, horzLines: { visible: a.gridH, color: a.gridColor || c.grid } },
    crosshair: { mode: a.crosshair ? CrosshairMode.Normal : CrosshairMode.Hidden, vertLine: { width: 1, color: a.crosshairColor || c.crosshair, style: crosshairLineStyle(a.crosshairStyle), labelBackgroundColor: c.crosshairLabel }, horzLine: { width: 1, color: a.crosshairColor || c.crosshair, style: crosshairLineStyle(a.crosshairStyle), labelBackgroundColor: c.crosshairLabel } },
    leftPriceScale: { visible: a.side === 'left', borderColor: a.axisColor || c.border }, rightPriceScale: { visible: a.side !== 'left', borderColor: a.axisColor || c.border }, timeScale: { borderColor: a.axisColor || c.border },
  });
  candles.applyOptions({
    priceScaleId: a.side, upColor: a.body ? c.up : 'transparent', downColor: a.body ? c.down : 'transparent', borderVisible: a.border, borderUpColor: c.borderUp, borderDownColor: c.borderDown,
    wickVisible: a.wick, wickUpColor: c.wickUp, wickDownColor: c.wickDown,
    priceLineVisible: a.priceLine, lastValueVisible: a.priceLabel, priceLineColor: a.priceColor || c.text, priceLineStyle: lineStyle(a.priceStyle),
    priceFormat: { type: 'price', precision: a.precision === 'auto' ? digits ?? 5 : Number(a.precision), minMove: 10 ** -(a.precision === 'auto' ? digits ?? 5 : Number(a.precision)) },
  });
  // autoScale ve mode yalnız ayar değişince yazılır: fiyat eksenini ya da mumları dikey sürükleyen kullanıcı ölçeği kapatır.
  // Bu fonksiyon her mum güncellemesinde çalışır; autoScale'i geri açmak ya da mode'u yeniden yazmak (kütüphane fiyat aralığını
  // yeniden hesaplar) görünümü ilk tick'te eski hâline döndürür
  const previous = appliedScale.get(binding), mode = scaleMode(a.scale);
  const changed = { ...(previous?.autoScale === a.autoScale ? {} : { autoScale: a.autoScale }), ...(previous?.mode === mode ? {} : { mode }) };
  appliedScale.set(binding, { autoScale: a.autoScale, mode });
  candles.priceScale().applyOptions({ ...changed, invertScale: a.invert, alignLabels: a.align, scaleMargins: !a.marginsSet && binding.defaultMargins ? binding.defaultMargins() : { top: a.marginTop / 100, bottom: a.marginBottom / 100 } });
}

/** RSI band tint follows public series coordinates, so resizing and inverted axes remain correct. */
const COLLAPSED_PANE_PX = 32;
/** Height of every oscillator pane as a part of the price pane: 0.4, one fifth lower than the 2 : 1 of TradingView (system panes too). */
const OSCILLATOR_PANE_PART = 0.4;
/** On a small screen the oscillator panes give way, so the price pane keeps this height (UI-12). */
const MIN_PRICE_PANE_PX = 150;
/** Phone layout (UI-39): an open oscillator pane stays higher than a collapsed one; in landscape the price pane gives way. */
const PHONE_MIN_OSC_PX = 36;
/** Phone layout: the oscillator minimum only applies while the price pane keeps this height */
const PHONE_MIN_PRICE_PANE_PX = 100;
/** Height of the time axis below the last pane */
const TIME_AXIS_PX = 28;
/** Ratio against 1 for the other panes; the chart keeps its own minimum pane height. */
const MAXIMIZED_PANE_STRETCH = 1_000_000;

class BandTint implements ISeriesPrimitive<Time> {
  private series: SeriesAttachedParameter<Time>['series'] | null = null;
  constructor(private lower: number, private upper: number, private color: string) {}
  attached(p: SeriesAttachedParameter<Time>) { this.series = p.series; }
  detached() { this.series = null; }
  paneViews(): readonly IPrimitivePaneView[] {
    return [{ zOrder: () => 'bottom', renderer: () => ({ draw: target => {
      const a = this.series?.priceToCoordinate(this.upper), b = this.series?.priceToCoordinate(this.lower);
      if (a == null || b == null) return;
      target.useMediaCoordinateSpace(({ context, mediaSize }) => { context.fillStyle = this.color; context.fillRect(0, Math.min(a, b), mediaSize.width, Math.abs(a - b)); });
    } }) }];
  }
}

/** Fills the area between two series values (Bollinger upper and lower of the RSI MA). The data come from callbacks, so the fill follows every refresh. */
class BandFill implements ISeriesPrimitive<Time> {
  private attachedTo: SeriesAttachedParameter<Time> | null = null;
  constructor(private extra: () => readonly (readonly Value[])[], private times: () => readonly number[], private color: string) {}
  attached(p: SeriesAttachedParameter<Time>) { this.attachedTo = p; }
  detached() { this.attachedTo = null; }
  paneViews(): readonly IPrimitivePaneView[] {
    return [{ zOrder: () => 'bottom', renderer: () => ({ draw: target => {
      const p = this.attachedTo, upper = this.extra()[1], lower = this.extra()[2], times = this.times(); if (!p || !upper || !lower) return;
      target.useMediaCoordinateSpace(({ context }) => {
        context.fillStyle = this.color;
        let run: { x: number; u: number; l: number }[] = [];
        const flush = () => {
          if (run.length > 1) { context.beginPath(); run.forEach((q, i) => (i ? context.lineTo(q.x, q.u) : context.moveTo(q.x, q.u))); for (let i = run.length - 1; i >= 0; i--) context.lineTo(run[i].x, run[i].l); context.closePath(); context.fill(); }
          run = [];
        };
        for (let i = 0; i < times.length; i++) {
          const x = p.chart.timeScale().timeToCoordinate(times[i] as UTCTimestamp), u = upper[i], l = lower[i];
          const yu = u == null ? null : p.series.priceToCoordinate(u), yl = l == null ? null : p.series.priceToCoordinate(l);
          if (x === null || yu === null || yl === null) { flush(); continue; }
          run.push({ x, u: yu, l: yl });
        }
        flush();
      });
    } }) }];
  }
}

class DivergenceLines implements ISeriesPrimitive<Time> {
  private attachedTo: SeriesAttachedParameter<Time> | null = null;
  segments: { from: number; to: number; fromValue: number; toValue: number; bullish: boolean }[] = [];
  constructor(private positive: string, private negative: string, private width = 2) {}
  attached(p: SeriesAttachedParameter<Time>) { this.attachedTo = p; }
  detached() { this.attachedTo = null; }
  paneViews(): readonly IPrimitivePaneView[] {
    return [{ zOrder: () => 'top', renderer: () => ({ draw: target => {
      const p = this.attachedTo; if (!p) return;
      target.useMediaCoordinateSpace(({ context }) => {
        context.lineWidth = this.width;
        for (const segment of this.segments) {
          const x1 = p.chart.timeScale().timeToCoordinate(segment.from as UTCTimestamp), x2 = p.chart.timeScale().timeToCoordinate(segment.to as UTCTimestamp);
          const y1 = p.series.priceToCoordinate(segment.fromValue), y2 = p.series.priceToCoordinate(segment.toValue);
          if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
          context.strokeStyle = segment.bullish ? this.positive : this.negative;
          context.beginPath(); context.moveTo(x1, y1); context.lineTo(x2, y2); context.stroke();
        }
      });
    } }) }];
  }
}

/** Number of gaps between the marks on a selected line, so it has 5 marks across the pane. */
const SELECTION_MARK_GAPS = 6;
const SELECTION_MARK_RADIUS_PX = 4;

/** Marks on a selected indicator line, like TradingView's selection. Positions follow the visible time range, so they stay on the line while the chart pans. */
class SelectionMarks implements ISeriesPrimitive<Time> {
  private attachedTo: SeriesAttachedParameter<Time> | null = null;
  constructor(private valueAt: (time: number) => Value, private color: string, private fill: string) {}
  attached(p: SeriesAttachedParameter<Time>) { this.attachedTo = p; }
  detached() { this.attachedTo = null; }
  paneViews(): readonly IPrimitivePaneView[] {
    return [{ zOrder: () => 'top', renderer: () => ({ draw: target => {
      const p = this.attachedTo; if (!p) return;
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        context.lineWidth = 2; context.strokeStyle = this.color; context.fillStyle = this.fill;
        for (let i = 1; i < SELECTION_MARK_GAPS; i++) {
          const time = p.chart.timeScale().coordinateToTime(mediaSize.width * i / SELECTION_MARK_GAPS);
          if (time === null) continue;
          const x = p.chart.timeScale().timeToCoordinate(time), value = this.valueAt(Number(time)), y = value === null ? null : p.series.priceToCoordinate(value);
          if (x === null || y === null) continue;
          context.beginPath(); context.arc(x, y, SELECTION_MARK_RADIUS_PX, 0, Math.PI * 2); context.fill(); context.stroke();
        }
      });
    } }) }];
  }
}

type Plot = ISeriesApi<'Line' | 'Histogram' | 'Baseline' | 'Area'>;

/** System oscillator (RSI(7)): ready-made points, drawn in its own pane like a user oscillator. The calculation stays with the caller, so drawings and rules see the same numbers. */
export interface SystemPaneInput {
  id: SystemPaneId;
  label: string;
  kind: 'line' | 'histogram';
  points: readonly { time: number; value: number }[];
  /** Dashed lines, for example overbought and oversold */
  levels?: readonly number[];
  /** Decimal places of the price scale */
  precision: number;
}
export interface SystemPaneModel extends SystemPaneInput { hidden: boolean; collapsed: boolean }
/** The series of a system pane while it is drawn, for the drawing layer above the chart (formation page); null when the pane is off or hidden. */
export interface SystemSeriesRef { current: ISeriesApi<'Line' | 'Histogram'> | null }
/** `rsi` is the series of the system RSI indicator (an ordinary indicator with a fixed id); the other ids are system panes. */
export type SystemSeriesRefs = Record<SystemPaneId | 'rsi', SystemSeriesRef>;
/**
 * Strip in px above the chart of every oscillator pane for the legend row (1119-B1.5, was 32 px for the RSI and 8 % of the pane
 * for the others): the 20 px row starts OSC_LEGEND_TOP_PX below the pane edge and ends 1 px above the RSI upper band.
 */
export const OSC_LEGEND_PX = 22;
export const OSC_LEGEND_TOP_PX = 1;
/** Height in px reserved above the upper band of an RSI pane for the legend row (design 1106-A2, 1119-B1.5). */
export const RSI_LEGEND_PX = OSC_LEGEND_PX;
/** Sent on the chart host after the renderer built or changed panes, so layers above the chart measure again. */
export const PANES_CHANGED_EVENT = 'chart-panes-changed';
interface IndicatorGroup { config: Indicator; plots: Plot[]; result: ReturnType<typeof calculateIndicator> | null; times: number[]; divergence: DivergenceLines | null; color: string; marks: SelectionMarks | null; /** Number of gradient fill series at the end of `plots` */ gradients: number }

export class IndicatorRenderer {
  private series: Plot[] = [];
  private signature = '';
  private groups: IndicatorGroup[] = [];
  private hoveredId: string | null = null;
  private selectedId: string | null = null;
  private markFill = '';
  /** First series of each pane (user pane id or system pane id). The pane number is read from it when needed, never stored. */
  private paneSeries = new Map<string, Plot>();
  private systemDrawn: { system: SystemPaneModel; plot: Plot }[] = [];
  private maximizedPaneId: string | null = null;
  /** Stretch factor of each pane before a pane was maximized; keyed by the pane, not by its number. */
  private stretchBeforeMaximize: { pane: IPaneApi<Time>; stretch: number }[] | null = null;
  private watermark: ITextWatermarkPluginApi<Time> | null = null;
  /** Saved height of each oscillator pane as a part of the price pane, keyed by pane id (per product, from the chart document). */
  private savedParts: Readonly<Record<string, number>> = {};
  /** Collapsed pane ids of the last layout; their height is not the user's choice and is never measured. */
  private collapsedIds: ReadonlySet<string> = new Set();
  /** Saved pane heights for the next layout. It does not move panes that are drawn already: the user's drag set them. */
  setPaneParts(parts: Readonly<Record<string, number>> | undefined) { this.savedParts = parts ?? {}; }
  /** Pane parts as the last layout (or the last accepted drag) left them; a drag is a difference from these. */
  private laidParts: Record<string, number> = {};
  /**
   * Height of each open oscillator pane as a part of the price pane, read from the chart now (after the user dragged a separator).
   * Returns null while a pane is maximized, when no oscillator pane is open, or when nothing changed since the last layout.
   */
  measurePaneParts(): Record<string, number> | null {
    const parts = this.readPaneParts();
    if (!parts) return null;
    const changed = Object.entries(parts).some(([id, part]) => Math.abs((this.laidParts[id] ?? 0) - part) >= 0.002);
    this.laidParts = parts;
    return changed ? parts : null;
  }
  private readPaneParts(): Record<string, number> | null {
    if (this.maximizedPaneId !== null || this.binding.isDisposed()) return null;
    const panes = this.binding.chart.panes(), base = panes[0]?.getStretchFactor();
    if (!base) return null;
    const parts: Record<string, number> = {};
    for (const id of this.paneSeries.keys()) {
      if (this.collapsedIds.has(id)) continue;
      const index = this.paneIndexOf(id);
      if (index === null || index === 0) continue;
      const part = panes[index].getStretchFactor() / base;
      if (Number.isFinite(part) && part > 0) parts[id] = Math.round(part * 1000) / 1000;
    }
    return Object.keys(parts).length ? parts : null;
  }
  constructor(private binding: ChartBinding, private systemSeries?: SystemSeriesRefs) {}
  /**
   * `systems` are the system oscillators of switched-on layers; `order` is the pane order from top to bottom (pane ids of
   * user oscillators and system ids). Hidden and switched-off panes get no series, so the chart removes their panes.
   */
  update(configs: Indicator[], bars: readonly Bar[], missing: readonly MissingRange[], tf: number, a: Appearance, symbol: string, until: number, maximizedPaneId: string | null = null, systems: readonly SystemPaneModel[] = [], order: readonly string[] = []) {
    const { chart } = this.binding, colors = appearanceColors(a), theme = readChartColors();
    // Hidden (eye) oscillators stay in `active`: their pane keeps its place and height, only the series is invisible
    const active = configs.filter(config => (config.visible || isOscillator(config)) && visibleAtInterval(config.visibility, tf));
    const scaleOf = (config: Indicator) => !isOscillator(config) || config.scaleSide === 'auto' ? a.side : config.scaleSide;
    chart.applyOptions({ leftPriceScale: { visible: active.some(config => config.visible && scaleOf(config) === 'left') || a.side === 'left' }, rightPriceScale: { visible: active.some(config => config.visible && scaleOf(config) === 'right') || a.side !== 'left' } });
    const paneOrder = orderPanes(order, presentPanes(active, systems.map(system => system.id)));
    const signature = JSON.stringify([configs, a.indicatorLabels, a.preset, colors.primary, colors.text, tf, a.side, paneOrder, systems.map(({ points, ...rest }) => { void points; return rest; }), theme.primary]);
    const rebuilt = signature !== this.signature;
    if (rebuilt) {
      this.restoreStretch(); this.clearSeries(); this.signature = signature;
      const basePanes = chart.panes().length;
      const build = (config: Indicator) => {
        let pane = 0;
        if (isOscillator(config)) pane = this.paneSeries.get(config.paneId)?.getPane().paneIndex() ?? chart.panes().length;
        const color = ownColor(config.color) || colors.info, negative = config.negative || colors.down;
        const plots: typeof this.series = [];
        let gradientPlots = 0;
        const tones = { info: colors.info, warning: colors.warning, up: colors.up, down: negative, muted: colors.muted };
        const row = (key: Parameters<typeof rowStyle>[1]) => rowStyle({ ...config, color: color }, key, tones);
        const fade = (c: string, opacity: number) => { if (!c) return 'transparent'; return opacity >= 100 ? c : withAlpha(c, opacity / 100); };
        // 1119-B1.2: RSI and EWO carry no name/value label on the scale; the legend row on the left shows both
        const scaleLabelOf = (c: Indicator) => a.indicatorLabels && c.labels && c.kind !== 'RSI' && c.kind !== 'EWO';
        const percentLike = config.kind === 'RSI' || (config.kind === 'EWO' && config.percent);
        const decimals = config.precision >= 0 ? config.precision : (percentLike && 2) || 5;
        const line = (tone: string, histogram = false, main = false, style = { width: config.width, lineStyle: config.lineStyle }) => {
          const plot = main && config.kind === 'RSI' ? config.plotType : 'line';
          const options = { visible: config.visible, priceScaleId: scaleOf(config), lineWidth: style.width, lastValueVisible: scaleLabelOf(config), priceLineVisible: false, title: scaleLabelOf(config) ? config.kind : '', priceFormat: { type: 'price' as const, precision: decimals, minMove: 10 ** -decimals } };
          let s;
          if (histogram || plot === 'histogram') s = chart.addSeries(HistogramSeries, { ...options, color: tone }, pane);
          else if (plot === 'area') s = chart.addSeries(AreaSeries, { ...options, lineColor: tone, topColor: withAlpha(tone, .3), bottomColor: 'transparent', lineStyle: lineStyle(style.lineStyle) }, pane);
          else s = chart.addSeries(LineSeries, { ...options, color: tone, lineStyle: lineStyle(style.lineStyle), lineType: plot === 'stepline' ? LineType.WithSteps : LineType.Simple, lineVisible: plot !== 'circles', pointMarkersVisible: plot === 'circles' }, pane);
          // Ein Indikator-Bereich übernähme sonst die großen oberen Ränder der Kerzen-Achse (Platz für die Bedienung auf dem Chart)
          // The top room of the other oscillators is the fixed legend strip (autoscale margin below), not a part of the pane height
          if (pane > 0) s.priceScale().applyOptions({ scaleMargins: config.kind === 'RSI' ? { top: 0, bottom: 0 } : { top: 0, bottom: 0.08 } });
          plots.push(s as ISeriesApi<'Line'>); this.series.push(s as ISeriesApi<'Line'>); return s;
        };
        const mainRow = row('rsi');
        // The main line row switched off: the series stays (scale, legend value, bands hang on it) and only turns transparent
        let mainTone = config.kind === 'RSI' ? fade(mainRow.color, mainRow.opacity) : color;
        if (!mainRow.on) mainTone = 'transparent';
        const first = line(mainTone, config.kind === 'EWO', true, config.kind === 'RSI' ? mainRow : undefined);
        if (config.id === SYSTEM_RSI_ID) this.binding.host.setAttribute('data-rsi-line', mainRow.on ? 'on' : 'off');
        if (isOscillator(config) && !this.paneSeries.has(config.paneId)) this.paneSeries.set(config.paneId, first);
        const divergence = config.kind === 'RSI' && config.divergence && row('divUp').on ? new DivergenceLines(fade(row('divUp').color, row('divUp').opacity), fade(row('divDown').color, row('divDown').opacity), row('divUp').width) : null;
        if (divergence) first.attachPrimitive(divergence);
        if (config.kind === 'RSI') {
          const axisLabels: number[] = [];
          for (const [key, price] of [['upper', config.upper], ['middle', config.middle], ['lower', config.lower]] as const) {
            const r = row(key);
            if (r.on && key !== 'middle') axisLabels.push(price);
            // 1119-B1.3: the upper and lower band values stay on the scale at every pane height
            if (r.on) first.createPriceLine({ price, color: fade(r.color, r.opacity), lineWidth: r.width, lineStyle: lineStyle(r.lineStyle), axisLabelVisible: key !== 'middle', axisLabelColor: r.color, title: '' });
          }
          // Proof for the tests (1119-B1.2/B1.3): band values on the scale, and whether the value label is on
          if (config.id === SYSTEM_RSI_ID) { this.binding.host.setAttribute('data-rsi-axis-labels', axisLabels.join(':')); this.binding.host.setAttribute('data-rsi-value-label', String(scaleLabelOf(config) || !!first.options().title)); }
          const bg = row('bg');
          if (bg.on) first.attachPrimitive(new BandTint(config.lower, config.upper, fade(bg.color, bg.opacity)));
          if (config.smoothing !== 'none') {
            const ma = row('ma');
            line(ma.on ? fade(ma.color, ma.opacity) : 'transparent', false, false, ma);
            if (config.smoothing === 'BB') {
              const upper = row('bbUpper'), lower = row('bbLower'), fill = row('bbFill');
              line(upper.on ? fade(upper.color, upper.opacity) : 'transparent', false, false, upper); line(lower.on ? fade(lower.color, lower.opacity) : 'transparent', false, false, lower);
              if (fill.on) first.attachPrimitive(new BandFill(() => this.groups.find(g => g.config.id === config.id)?.result?.extra ?? [], () => this.groups.find(g => g.config.id === config.id)?.times ?? [], fade(fill.color, fill.opacity)));
            }
          }
          for (const key of ['over', 'under'] as const) {
            const r = row(key), top = key === 'over';
            if (!r.on) continue;
            const s = chart.addSeries(BaselineSeries, { priceScaleId: scaleOf(config), baseValue: { type: 'price', price: top ? config.upper : config.lower }, visible: config.visible, topLineColor: 'transparent', bottomLineColor: 'transparent', topFillColor1: top ? fade(r.color, r.opacity) : 'transparent', topFillColor2: top ? fade(r.color2, r.opacity) : 'transparent', bottomFillColor1: !top ? fade(r.color, r.opacity) : 'transparent', bottomFillColor2: !top ? fade(r.color2, r.opacity) : 'transparent', priceLineVisible: false, lastValueVisible: false }, pane);
            plots.push(s as unknown as ISeriesApi<'Line'>); this.series.push(s as unknown as ISeriesApi<'Line'>); gradientPlots++;
            if (config.id === SYSTEM_RSI_ID) this.binding.host.setAttribute(`data-rsi-${key}-scale`, scaleOf(config));
          }
        }
        if (config.kind === 'RSI') {
          // Scale = lower..upper band, with room for the legend row above and a small gap below; ends outside the bands are cut at the edge.
          // Every series of the group gets it, or the gradient series would widen the scale again.
          const provider = () => {
            // Proof for the tests (UI-18): the scale the chart really asked for
            if (config.id === SYSTEM_RSI_ID) this.binding.host.setAttribute('data-rsi-scale', `${config.lower}:${config.upper}:${RSI_LEGEND_PX}:10`);
            return { priceRange: { minValue: config.lower, maxValue: config.upper }, margins: { above: RSI_LEGEND_PX, below: 10 } };
          };
          for (const plot of plots) plot.applyOptions({ autoscaleInfoProvider: provider });
          // Proof for the tests (UI-19): the plot type the system RSI is drawn with
          if (config.id === SYSTEM_RSI_ID) this.binding.host.setAttribute('data-rsi-plot', config.plotType);
          if (config.id === SYSTEM_RSI_ID && config.visible && this.systemSeries) this.systemSeries.rsi.current = first as ISeriesApi<'Line'>;
        }
        if (config.kind === 'MACD') { line(config.maColor || colors.warning); line(negative, true); }
        if (isOscillator(config) && config.kind !== 'RSI' && pane > 0) {
          // 1119-B1.5: the highest value starts right below the legend strip; every plot of the group gets it, or one would widen the scale again
          const provider: AutoscaleInfoProvider = original => { const info = original(); return info && { ...info, margins: { above: OSC_LEGEND_PX, below: 0 } }; };
          for (const plot of plots) plot.applyOptions({ autoscaleInfoProvider: provider });
        }
        if (config.kind === 'BB') { line(color); line(color); }
        if (config.kind === 'EWO' || config.kind === 'MACD') first.createPriceLine({ price: 0, color: colors.muted, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
        this.groups.push({ config, plots, result: null, times: [], divergence, color: mainRow.on ? color : 'transparent', marks: null, gradients: gradientPlots });
      };
      // Overlays on the price pane first, then one pane after the other in the saved order; a pane is built only when it has something to draw
      for (const config of active) if (!isOscillator(config)) build(config);
      for (const paneId of paneOrder) {
        const system = systems.find(item => item.id === paneId);
        if (system) { this.buildSystem(system, theme); continue; }
        for (const config of active) if (isOscillator(config) && config.paneId === paneId) build(config);
      }
      this.binding.host.setAttribute('data-system-panes', String(basePanes + this.systemDrawn.length + this.groups.filter(group => group.config.id === SYSTEM_RSI_ID).length));
    }
    const values: { config: Indicator; value: Value }[] = [];
    for (const group of this.groups) {
      const { config, plots } = group;
      if (!config.visible) { group.result = null; group.times = []; continue; } // hidden by the eye: no calculation, no value
      const visibleBars = bars.filter(b => b.time <= until);
      const source = config.timeframe > tf ? aggregateIndicatorBars(visibleBars, config.timeframe, tf, config.waitClose, until, missing) : visibleBars;
      const result = calculateIndicator(source, config, missing); group.result = result; group.times = source.map(b => b.time);
      const points = (data: Value[], histogram = false) => {
        const out: { time: UTCTimestamp; value?: number; color?: string; topFillColor1?: string; topFillColor2?: string; bottomFillColor1?: string; bottomFillColor2?: string }[] = [];
        let previous = -1;
        source.forEach((b, i) => {
          if (data[i] === null) {
            if (!histogram && previous >= 0) Object.assign(out[previous], { color: 'transparent', topFillColor1: 'transparent', topFillColor2: 'transparent', bottomFillColor1: 'transparent', bottomFillColor2: 'transparent' });
            out.push({ time: b.time as UTCTimestamp }); previous = -1;
          } else {
            const point = { time: b.time as UTCTimestamp, value: data[i] as number, color: undefined as string | undefined };
            if (histogram) point.color = (data[i] as number) >= 0 ? group.color : config.negative || colors.down;
            previous = out.length; out.push(point);
          }
        });
        return out;
      };
      plots[0].setData(points(result.main, config.kind === 'EWO'));
      if (group.divergence) group.divergence.segments = result.divergences.map(d => ({ from: source[d.from].time, to: source[d.to].time, fromValue: result.main[d.from] as number, toValue: result.main[d.to] as number, bullish: d.bullish }));
      result.extra.forEach((v, i) => plots[i + 1]?.setData(points(v, config.kind === 'MACD' && i === 1)));
      if (config.kind === 'RSI' && group.gradients > 0) for (const s of plots.slice(-group.gradients)) s.setData(points(result.main));
      values.push({ config, value: result.main.at(-1) ?? null });
    }
    for (const { system, plot } of this.systemDrawn) {
      plot.setData(system.points.map(p => system.kind === 'histogram' ? { time: p.time as UTCTimestamp, value: p.value, color: p.value >= 0 ? theme.up : theme.down } : { time: p.time as UTCTimestamp, value: p.value }));
    }
    this.markFill = colors.background;
    this.applyEmphasis();
    if (rebuilt || maximizedPaneId !== this.maximizedPaneId) {
      this.layoutPanes(new Set([...active.filter(config => isOscillator(config) && config.paneCollapsed).map(config => config.paneId), ...this.systemDrawn.filter(item => item.system.collapsed).map(item => item.system.id)]), maximizedPaneId);
      // Layers above the chart (formation drawings) measure the panes again
      if (rebuilt) this.binding.host.dispatchEvent(new CustomEvent(PANES_CHANGED_EVENT));
    }
    if (!this.watermark) this.watermark = createTextWatermark(chart.panes()[0], { visible: false });
    this.watermark.applyOptions({ visible: a.watermark, lines: [{ text: symbol, color: withAlpha(a.watermarkColor || colors.muted, .15), fontSize: 60 }] });
    return values;
  }
  /** Value of every drawn indicator at `time` (the candle under the crosshair); without a time, its latest value. */
  valuesAt(time: number | null): Map<string, Value> {
    return new Map(this.groups.map(group => [group.config.id, valueAtTime(group.times, group.result?.main ?? [], time)]));
  }
  /** Indicator that owns a chart series, or null for the candles, drawings and other series. */
  ownerOf(series: unknown): string | null {
    return this.groups.find(group => (group.plots as unknown[]).includes(series))?.config.id ?? null;
  }
  /** Chart pane of a pane id (user pane group or system pane), read from its series now; null while nothing of it is drawn. */
  paneIndexOf(paneId: string): number | null {
    const plot = this.paneSeries.get(paneId);
    if (!plot || this.binding.isDisposed()) return null;
    try { return plot.getPane().paneIndex(); } catch { return null; }
  }
  /**
   * An open oscillator pane with a saved height (per product) gets it again. Every other open pane gets half the height of the
   * price pane; a room too small for that keeps the price pane at its minimum.
   */
  private applyPaneParts(collapsed: ReadonlySet<number>) {
    const panes = this.binding.chart.panes(), base = panes[0]?.getStretchFactor() || 1;
    const saved = new Map<number, number>();
    for (const [id, part] of Object.entries(this.savedParts)) { const index = this.paneIndexOf(id); if (index !== null && index > 0 && part > 0) saved.set(index, part); }
    const open = panes.map((_, index) => index).filter(index => index > 0 && !collapsed.has(index) && !saved.has(index));
    const room = this.binding.host.clientHeight - TIME_AXIS_PX - panes.length /* 1 px separator each */ - collapsed.size * COLLAPSED_PANE_PX;
    const savedSum = [...saved].reduce((sum, [index, part]) => collapsed.has(index) ? sum : sum + part, 0);
    let part = OSCILLATOR_PANE_PART;
    if (room > MIN_PRICE_PANE_PX && open.length && room / (1 + savedSum + part * open.length) < MIN_PRICE_PANE_PX) part = Math.max(0.05, (room / MIN_PRICE_PANE_PX - 1 - savedSum) / open.length);
    // Read from the store: the phone frame is on the screen only on /chart at phone size; tablet and desktop do not change
    if (usePhoneFrameStore.getState().mounted && (room - open.length * PHONE_MIN_OSC_PX) / (1 + savedSum) >= PHONE_MIN_PRICE_PANE_PX) part = Math.max(part, PHONE_MIN_OSC_PX / ((room - open.length * PHONE_MIN_OSC_PX) / (1 + savedSum)));
    for (const index of open) panes[index].setStretchFactor(base * part);
    for (const [index, value] of saved) if (!collapsed.has(index)) panes[index].setStretchFactor(base * value);
  }
  /** One pane with one series for a system oscillator; its series goes to `systemSeries` for the drawing layer. */
  private buildSystem(system: SystemPaneModel, theme: ReturnType<typeof readChartColors>) {
    const { chart } = this.binding, pane = chart.panes().length;
    const priceFormat = { type: 'price' as const, precision: system.precision, minMove: 10 ** -system.precision };
    const plot = system.kind === 'histogram'
      ? chart.addSeries(HistogramSeries, { visible: !system.hidden, priceLineVisible: false, lastValueVisible: false, base: 0, priceFormat }, pane)
      : chart.addSeries(LineSeries, { visible: !system.hidden, color: theme.primary, lineWidth: 1, priceLineVisible: false, lastValueVisible: true, priceFormat }, pane);
    // The pane would take the large top margin of the candle axis (room for the controls)
    plot.priceScale().applyOptions({ scaleMargins: system.kind === 'histogram' ? { top: 0.1, bottom: 0.1 } : { top: 0.08, bottom: 0.08 } });
    for (const price of system.levels ?? []) plot.createPriceLine({ price, color: 'rgba(128,128,128,0.7)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
    this.series.push(plot); this.paneSeries.set(system.id, plot); this.systemDrawn.push({ system, plot });
    if (this.systemSeries && !system.hidden) this.systemSeries[system.id].current = plot as ISeriesApi<'Line' | 'Histogram'>;
  }
  /** Draws the hovered and the selected indicator thicker; the selected one also gets marks. */
  emphasize(hoveredId: string | null, selectedId: string | null) {
    this.hoveredId = hoveredId; this.selectedId = selectedId;
    this.applyEmphasis();
  }
  private applyEmphasis() {
    for (const group of this.groups) {
      const { config } = group, selected = config.id === this.selectedId, raised = selected || config.id === this.hoveredId;
      const width = (raised ? Math.min(4, config.width + 1) : config.width) as LineWidth;
      for (const plot of group.plots) if (plot.seriesType() === 'Line') (plot as ISeriesApi<'Line'>).applyOptions({ lineWidth: width }); // Histogram- und Baseline-Reihen haben keine Linienbreite
      if (selected && !group.marks) {
        group.marks = new SelectionMarks(time => valueAtTime(group.times, group.result?.main ?? [], time), group.color, this.markFill);
        group.plots[0].attachPrimitive(group.marks);
      } else if (!selected && group.marks) {
        group.plots[0].detachPrimitive(group.marks); group.marks = null;
      }
    }
    // Proof for the tests (ANA-24): the style the chart really draws, read from the series options
    if (!this.binding.isDisposed()) this.binding.host.setAttribute('data-indicator-lines', JSON.stringify(this.groups.flatMap(({ config, plots }) => {
      const first = plots[0]; if (!first || first.seriesType() !== 'Line') return [];
      const options = (first as ISeriesApi<'Line'>).options();
      return [{ id: config.id, kind: config.kind, lineStyle: options.lineStyle, lineWidth: config.width, color: options.color }];
    })));
  }
  private layoutPanes(collapsedIds: ReadonlySet<string>, maximizedPaneId: string | null) {
    const panes = this.binding.chart.panes();
    this.restoreStretch();
    // pane.setHeight() reads the last layout, which new panes do not have yet. Stretch factors need no layout.
    const collapsed = new Set([...collapsedIds].map(id => this.paneIndexOf(id)).filter((index): index is number => index !== null));
    this.collapsedIds = collapsedIds;
    this.applyPaneParts(collapsed);
    const openStretch = panes.reduce((sum, pane, index) => collapsed.has(index) ? sum : sum + pane.getStretchFactor(), 0);
    const roomForOpenPanes = Math.max(1, this.binding.host.clientHeight - collapsed.size * COLLAPSED_PANE_PX);
    for (const index of collapsed) panes[index]?.setStretchFactor(COLLAPSED_PANE_PX * openStretch / roomForOpenPanes);
    const maximized = maximizedPaneId === null ? null : this.paneIndexOf(maximizedPaneId);
    if (maximized !== null) {
      this.stretchBeforeMaximize = panes.map(pane => ({ pane, stretch: pane.getStretchFactor() }));
      panes.forEach((pane, index) => pane.setStretchFactor(index === maximized ? MAXIMIZED_PANE_STRETCH : 1));
      // The chart keeps a 2 px strip and a separator for each pane at any ratio. Like TradingView, the other panes go completely.
      const rows = new Set<HTMLElement>();
      panes.forEach((pane, index) => { const row = pane.getHTMLElement()?.closest('tr'); if (row && index !== maximized) rows.add(row); });
      for (const row of [...rows]) { const next = row.nextElementSibling; if (next instanceof HTMLElement && next.children.length === 1) rows.add(next); }
      const before = maximized > 0 ? panes[maximized].getHTMLElement()?.closest('tr')?.previousElementSibling : null;
      if (before instanceof HTMLElement && before.children.length === 1) rows.add(before);
      for (const row of rows) row.style.setProperty('display', 'none');
      this.hiddenRows = [...rows];
    }
    this.maximizedPaneId = maximizedPaneId;
    this.laidParts = this.readPaneParts() ?? {};
  }
  /** Pane rows hidden while a pane is maximized */
  private hiddenRows: HTMLElement[] = [];
  private restoreStretch() {
    for (const row of this.hiddenRows) row.style.removeProperty('display');
    this.hiddenRows = [];
    // A pane the chart removed since then cannot take a factor any more; its saved value is of no use
    for (const { pane, stretch } of this.stretchBeforeMaximize ?? []) { try { pane.setStretchFactor(stretch); } catch { /* pane is gone */ } }
    this.stretchBeforeMaximize = null;
  }
  private clearSeries() {
    for (const s of [...this.series].reverse()) this.binding.chart.removeSeries(s);
    this.series = []; this.groups = []; this.paneSeries.clear(); this.systemDrawn = [];
    if (this.systemSeries) for (const ref of Object.values(this.systemSeries)) ref.current = null;
  }
  destroy() { this.restoreStretch(); this.clearSeries(); this.watermark?.detach(); this.watermark = null; }
}
