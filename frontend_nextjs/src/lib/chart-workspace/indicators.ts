import type { Bar, MissingRange } from '@/lib/analysis/candles';
import { randomId } from '@/lib/randomId';
import { DEFAULT_TREND_SETTINGS, RSI_PARAMS, WAVE_PARAMS } from '@/lib/formation/params';

/** The gray swatch of the line menu: stays a CSS variable in the document, so the line follows the theme (runtime resolves it) */
export const INDICATOR_GRAY = 'var(--muted-foreground)';

export const INDICATOR_KINDS = ['SMA', 'EMA', 'RSI', 'EWO', 'MACD', 'BB', 'ATR'] as const;
export type IndicatorKind = typeof INDICATOR_KINDS[number];
const OSCILLATOR_KINDS: readonly IndicatorKind[] = ['RSI', 'EWO', 'MACD', 'ATR'];
export const isOscillator = (indicator: Pick<Indicator, 'kind'>) => OSCILLATOR_KINDS.includes(indicator.kind);
export type Source = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4' | 'hlcc4';
export const SOURCES: readonly Source[] = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'];
export const SMOOTHINGS: readonly Smoothing[] = ['none', 'SMA', 'BB', 'EMA', 'RMA', 'WMA'];
export const PLOT_TYPES = ['line', 'stepline', 'area', 'histogram', 'circles'] as const;
export type PlotType = typeof PLOT_TYPES[number];
export type RowKey = 'rsi' | 'ma' | 'upper' | 'middle' | 'lower' | 'bg' | 'over' | 'under' | 'bbUpper' | 'bbLower' | 'bbFill' | 'divUp' | 'divDown';
/** One style row of the dialog. An empty colour is transparent. Only the fields the user changed are stored; the rest follows the theme. */
export interface RowStyle { on: boolean; color: string; color2: string; opacity: number; width: 1 | 2 | 3 | 4; lineStyle: 'solid' | 'dashed' | 'dotted' }
export type RowOverrides = Partial<Record<RowKey, Partial<RowStyle>>>;
/** Chart interval ranges where an indicator shows (TradingView: minutes 1..59, hours 1..24, days). */
export interface RangeRule { on: boolean; from: number; to: number }
export interface Visibility { minute: RangeRule; hour: RangeRule; day: boolean }
export const DEFAULT_VISIBILITY: Visibility = { minute: { on: true, from: 1, to: 59 }, hour: { on: true, from: 1, to: 24 }, day: true };
/** Whether the indicator shows on a chart with candles of `seconds` (M1..M30 are minutes, H1/H4 hours, D1 days). */
export function visibleAtInterval(v: Visibility, seconds: number): boolean {
  if (seconds < 3600) { const m = Math.max(1, Math.round(seconds / 60)); return v.minute.on && m >= v.minute.from && m <= v.minute.to; }
  if (seconds < 86400) { const h = Math.max(1, Math.round(seconds / 3600)); return v.hour.on && h >= v.hour.from && h <= v.hour.to; }
  return v.day;
}
export type Smoothing = 'none' | 'SMA' | 'EMA' | 'RMA' | 'WMA' | 'BB';
export interface Indicator {
  id: string;
  kind: IndicatorKind;
  /** Stable chart-local pane group. Overlay indicators always use the price pane. */
  paneId: string;
  paneCollapsed: boolean;
  /** auto follows the chart axis, so documents saved before this field keep their axis. */
  scaleSide: 'auto' | 'left' | 'right';
  visible: boolean;
  period: number;
  slow: number;
  signal: number;
  source: Source;
  color: string;
  negative: string;
  maColor: string;
  width: 1 | 2 | 3 | 4;
  /** Line pattern of the main line; documents saved before this field read as solid. */
  lineStyle: 'solid' | 'dashed' | 'dotted';
  upper: number;
  middle: number;
  lower: number;
  bands: boolean;
  background: boolean;
  gradients: boolean;
  smoothing: Smoothing;
  smoothingPeriod: number;
  deviation: number;
  percent: boolean;
  divergence: boolean;
  labels: boolean;
  values: boolean;
  /** 0 = chart; higher intervals are aggregated from available chart candles. */
  timeframe: number;
  waitClose: boolean;
  /** Plot of the main series (RSI); other kinds draw as before. */
  plotType: PlotType;
  /** Decimals of the output values; -1 = the kind's default. */
  precision: number;
  /** Show the inputs, like `RSI 7 Close`, in the status line. */
  statusInputs: boolean;
  visibility: Visibility;
  rowStyles: RowOverrides;
}
/** Fixed id of the one RSI the chart always owns (plan 1106-A2): the formation rules read it. The user cannot delete it, only switch its layer off. */
export const SYSTEM_RSI_ID = 'system-rsi';
export const isSystemRsi = (indicator: Pick<Indicator, 'id'>) => indicator.id === SYSTEM_RSI_ID;
export type Value = number | null;
export interface IndicatorResult { main: Value[]; extra: Value[][]; divergences: { from: number; to: number; bullish: boolean }[] }

/**
 * the rulebook settings (1119-B1.4): RSI = SIG-01 (length 7, close, bands 80/20, no smoothing); EWO = SIG-10 (SMA 5 − SMA 35 of the
 * median price (high + low) / 2, a price difference, not a percent). The formation rules use the same periods; their wave runs on the close (Halil 1208-A6.2.3.1).
 * New RSI and EWO indicators start with them; the dialog's defaults menu applies them to an existing one.
 * Exception: a new EWO uses the source of the trend line (close since 2026-11-25, Halil 1125-A1.5), so the pane and the line show the same colour.
 */
export const RULEBOOK_SETTINGS: Partial<Record<IndicatorKind, Partial<Indicator>>> = {
  RSI: { period: RSI_PARAMS.period, source: 'close', smoothing: 'none', upper: RSI_PARAMS.overbought, middle: 50, lower: RSI_PARAMS.oversold },
  EWO: { period: WAVE_PARAMS.fast, slow: WAVE_PARAMS.slow, source: 'hl2', percent: false },
};
export const hasRulebookSettings = (indicator: Pick<Indicator, 'kind'>) => !!RULEBOOK_SETTINGS[indicator.kind];
/** The indicator with the rulebook calculation values; look, visibility and place stay. */
export function withRulebookSettings(item: Indicator): Indicator {
  return { ...item, ...RULEBOOK_SETTINGS[item.kind] };
}

export function newIndicator(kind: IndicatorKind, color = ''): Indicator {
  let period = 20;
  if (kind === 'EWO') period = 5; else if (kind === 'MACD') period = 12; else if (kind === 'RSI' || kind === 'ATR') period = 14;
  const id = randomId();
  const indicator: Indicator = {
    id, kind, paneId: id, paneCollapsed: false, scaleSide: 'auto', visible: true,
    period,
    slow: kind === 'MACD' ? 26 : 35, signal: 9, source: 'close', color, negative: '', maColor: '', width: 1, lineStyle: 'solid',
    upper: 70, middle: 50, lower: 30, bands: true, background: true, gradients: true,
    smoothing: kind === 'RSI' ? 'SMA' : 'none', smoothingPeriod: 14, deviation: 2,
    percent: true, divergence: false, labels: true, values: true, timeframe: 0, waitClose: true,
    plotType: 'line', precision: -1, statusInputs: false, visibility: structuredClone(DEFAULT_VISIBILITY), rowStyles: {},
  };
  const ruled = withRulebookSettings(indicator);
  return kind === 'EWO' ? { ...ruled, source: DEFAULT_TREND_SETTINGS.ewoSource } : ruled;
}

/** Readable text of the built-in calculation. It is shown only and never evaluated. */
/** The system RSI with TradingView-like settings: length 7, close, no smoothing, bands 80/50/20, no background fill. */
export function systemRsiIndicator(): Indicator {
  return { ...newIndicator('RSI'), id: SYSTEM_RSI_ID, paneId: SYSTEM_RSI_ID, period: 7, smoothing: 'none', upper: 80, middle: 50, lower: 20, bands: true, background: false, gradients: true };
}

export function indicatorFormula(c: Indicator): string {
  if (c.kind === 'EWO') { const difference = `SMA(${c.source}, ${c.period}) - SMA(${c.source}, ${c.slow})`; return c.percent ? `EWO = (${difference}) / close * 100` : `EWO = ${difference}`; }
  if (c.kind === 'MACD') return `MACD = EMA(${c.source}, ${c.period}) - EMA(${c.source}, ${c.slow})\nSignal = EMA(MACD, ${c.signal})\nHistogram = MACD - Signal`;
  if (c.kind === 'ATR') return `TR = max(high - low, abs(high - close[1]), abs(low - close[1]))\nATR = RMA(TR, ${c.period})`;
  const rsi = `change = ${c.source} - ${c.source}[1]\ngain = max(change, 0)\nloss = max(-change, 0)\nRSI = 100 - 100 / (1 + RMA(gain, ${c.period}) / RMA(loss, ${c.period}))`;
  return c.smoothing === 'none' ? rsi : `${rsi}\nMA = ${c.smoothing === 'BB' ? 'SMA' : c.smoothing}(RSI, ${c.smoothingPeriod})`;
}

export function sourceValue(b: Bar, source: Source): number {
  if (source === 'hl2') return (b.high + b.low) / 2;
  if (source === 'hlc3') return (b.high + b.low + b.close) / 3;
  if (source === 'ohlc4') return (b.open + b.high + b.low + b.close) / 4;
  if (source === 'hlcc4') return (b.high + b.low + 2 * b.close) / 4;
  return b[source];
}

/** O(n) averages. Null resets warm-up; confirmed session breaks do not insert null. */
export function average(values: readonly Value[], period: number, type: Exclude<Smoothing, 'none' | 'BB'> = 'SMA'): Value[] {
  const out: Value[] = new Array(values.length).fill(null);
  let sum = 0, count = 0, previous: Value = null, weighted = 0;
  const queue: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null) { sum = count = weighted = 0; previous = null; queue.length = 0; continue; }
    if (type === 'EMA' || type === 'RMA') {
      if (previous === null) {
        sum += v; count++;
        if (count === period) previous = sum / period;
      } else { const a = type === 'EMA' ? 2 / (period + 1) : 1 / period; previous += a * (v - previous); }
      out[i] = previous;
    } else {
      queue.push(v);
      // Maintain the weighted sum without visiting the whole window on every bar.
      if (count >= period) { weighted -= sum; sum -= queue[count - period]; }
      sum += v; weighted += v * Math.min(count + 1, period); count++;
      if (count >= period) out[i] = type === 'WMA' ? weighted / (period * (period + 1) / 2) : sum / period;
    }
  }
  return out;
}

function stddev(values: readonly Value[], period: number): Value[] {
  const result: Value[] = new Array(values.length).fill(null);
  let sum = 0, squares = 0, start = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null) { start = i + 1; sum = squares = 0; continue; }
    sum += v; squares += v * v;
    if (i - start >= period) { const old = values[i - period] as number; sum -= old; squares -= old * old; }
    if (i - start + 1 >= period) result[i] = Math.sqrt(Math.max(0, squares / period - (sum / period) ** 2));
  }
  return result;
}

export function calculateIndicator(bars: readonly Bar[], config: Indicator, missing: readonly Pick<MissingRange, 'from' | 'to'>[] = []): IndicatorResult {
  const v: Value[] = bars.map(b => sourceValue(b, config.source));
  // Insert a reset between real candles across unavailable data. Do not discard the first valid candle.
  const expanded: Value[] = [], indices: number[] = [];
  const sorted = [...missing].sort((a, b) => a.from - b.from);
  let gap = 0;
  for (let i = 0; i < bars.length; i++) {
    while (gap < sorted.length && sorted[gap].to <= (bars[i - 1]?.time ?? -Infinity)) gap++;
    if (i && gap < sorted.length && sorted[gap].from < bars[i].time && sorted[gap].to > bars[i - 1].time) expanded.push(null);
    indices.push(expanded.length); expanded.push(v[i]);
  }
  const pack = (a: readonly Value[]) => indices.map(i => a[i]);
  const a = average(expanded, config.period, config.kind === 'EMA' || config.kind === 'MACD' ? 'EMA' : 'SMA');
  let main = a, extra: Value[][] = [];
  if (config.kind === 'RSI') {
    const gains = expanded.map((x, i) => x === null || i === 0 || expanded[i - 1] === null ? null : Math.max(0, x - (expanded[i - 1] as number)));
    const losses = expanded.map((x, i) => x === null || i === 0 || expanded[i - 1] === null ? null : Math.max(0, (expanded[i - 1] as number) - x));
    const g = average(gains, config.period, 'RMA'), l = average(losses, config.period, 'RMA');
    main = g.map((x, i) => { if (x === null || l[i] === null) return null; if (l[i] === 0) return 100; if (x === 0) return 0; return 100 - 100 / (1 + x / (l[i] as number)); });
    if (config.smoothing !== 'none') {
      const ma = average(main, config.smoothingPeriod, config.smoothing === 'BB' ? 'SMA' : config.smoothing);
      extra = [ma];
      if (config.smoothing === 'BB') {
        const sd = stddev(main, config.smoothingPeriod);
        extra.push(ma.map((x, i) => x === null || sd[i] === null ? null : x + config.deviation * (sd[i] as number)), ma.map((x, i) => x === null || sd[i] === null ? null : x - config.deviation * (sd[i] as number)));
      }
    }
  } else if (config.kind === 'EWO' || config.kind === 'MACD') {
    const slow = average(expanded, config.slow, config.kind === 'MACD' ? 'EMA' : 'SMA');
    main = a.map((x, i) => x === null || slow[i] === null ? null : x - (slow[i] as number));
    if (config.kind === 'EWO' && config.percent) {
      const close: Value[] = new Array(expanded.length).fill(null);
      indices.forEach((index, i) => { close[index] = bars[i].close; });
      main = main.map((x, i) => x === null || !close[i] ? null : x / (close[i] as number) * 100);
    }
    if (config.kind === 'MACD') {
      const signal = average(main, config.signal, 'EMA');
      extra = [signal, main.map((x, i) => x === null || signal[i] === null ? null : x - (signal[i] as number))];
    }
  } else if (config.kind === 'BB') {
    const sd = stddev(expanded, config.period);
    extra = [a.map((x, i) => x === null || sd[i] === null ? null : x + config.deviation * (sd[i] as number)), a.map((x, i) => x === null || sd[i] === null ? null : x - config.deviation * (sd[i] as number))];
  } else if (config.kind === 'ATR') {
    const tr: Value[] = new Array(expanded.length).fill(null);
    indices.forEach((index, i) => {
      const b = bars[i], prev = index && expanded[index - 1] !== null ? bars[i - 1] : null;
      tr[index] = prev ? Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close)) : b.high - b.low;
    });
    main = average(tr, config.period, 'RMA');
  }
  const packed = pack(main);
  const divergences: IndicatorResult['divergences'] = [];
  if (config.kind === 'RSI' && config.divergence) {
    // Match the built-in RSI's regular divergences: pivots 5/5, distance 5..60.
    // The right pivot is published only after all five confirmation candles exist.
    let low = -1, high = -1;
    for (let i = 5; i + 5 < bars.length; i++) {
      const x = packed[i]; if (x === null) continue;
      const window = packed.slice(i - 5, i + 6);
      if (window.some(x => x === null)) continue;
      const bullish = window.every((n, j) => j === 5 || (n as number) > x);
      const bearish = window.every((n, j) => j === 5 || (n as number) < x);
      let previous = -1; if (bullish) previous = low; else if (bearish) previous = high;
      if (previous >= 0 && i - previous >= 5 && i - previous <= 60 && !sorted.some(g => g.from < bars[i + 5].time && g.to > bars[previous].time)) {
        if (bullish && x > (packed[previous] as number) && bars[i].low < bars[previous].low) divergences.push({ from: previous, to: i, bullish: true });
        if (bearish && x < (packed[previous] as number) && bars[i].high > bars[previous].high) divergences.push({ from: previous, to: i, bullish: false });
      }
      if (bullish) low = i; if (bearish) high = i;
    }
  }
  return { main: packed, extra: extra.map(pack), divergences };
}

/** Only complete initial buckets and gap-free buckets can contribute to a higher timeframe.
 * Confirmed values are timestamped at the last constituent candle, never at the bucket start.
 */
export function aggregateIndicatorBars(bars: readonly Bar[], seconds: number, chartSeconds: number, closeOnly: boolean, until: number, missing: readonly Pick<MissingRange, 'from' | 'to'>[] = []): Bar[] {
  const buckets = new Map<number, Bar>();
  for (const bar of bars) {
    const bucket = Math.floor(bar.time / seconds) * seconds;
    if (bucket < (bars[0]?.time ?? Infinity)) continue;
    if (missing.some(g => g.from < bucket + seconds && g.to > bucket)) continue;
    if (closeOnly && bucket + seconds > until) continue;
    const last = buckets.get(bucket);
    if (last) { last.high = Math.max(last.high, bar.high); last.low = Math.min(last.low, bar.low); last.close = bar.close; }
    else buckets.set(bucket, { ...bar, time: bucket + seconds - chartSeconds });
  }
  // An unfinished current bucket is only known at the latest visible constituent candle.
  return [...buckets.values()].map(b => ({ ...b, time: Math.min(b.time, bars.at(-1)?.time ?? b.time) }));
}

/** Digits of the value in the status line: the chosen precision, else two for RSI and five for the rest. */
export function valueDigits(indicator: Pick<Indicator, 'kind' | 'precision'>): number {
  if (indicator.precision >= 0) return indicator.precision;
  return indicator.kind === 'RSI' ? 2 : 5;
}
/** Number format of the status-line value: always the full digits, so 53,70 does not turn into 53,7. */
export const legendValueOptions = (indicator: Pick<Indicator, 'kind' | 'precision'>) => ({ minimumFractionDigits: valueDigits(indicator), maximumFractionDigits: valueDigits(indicator) });
/** Alarms left after removing indicators: the system RSI only switches its layer off, so its alarms stay. */
export function alarmsAfterRemove<T extends { indicatorId: string }>(alarms: readonly T[], ids: ReadonlySet<string>): T[] {
  return alarms.filter(alarm => !ids.has(alarm.indicatorId) || alarm.indicatorId === SYSTEM_RSI_ID);
}
/** The RSI reads the chart candles when it has no own timeframe or its timeframe is not above the chart's (`runtime.ts` does the same). */
export const usesChartCandles = (timeframe: number, chartSeconds: number) => timeframe === 0 || timeframe <= chartSeconds;
/** Whether the system RSI shows the numbers the formation rules read: length 7, close, the candles of the chart. */
export function matchesFormationRsi(config: Pick<Indicator, 'period' | 'source' | 'timeframe'>, chartSeconds: number, period: number): boolean {
  return config.period === period && config.source === 'close' && usesChartCandles(config.timeframe, chartSeconds);
}
/**
 * "Reset" of an indicator. The system RSI always goes back to its formation inputs (length, source, timeframe, smoothing, bands);
 * only its look may come from a saved default. Other kinds start from the saved default over the factory look.
 */
export function resetIndicator(item: Indicator, saved: Partial<Indicator> | undefined): Indicator {
  const factory = isSystemRsi(item) ? systemRsiIndicator() : newIndicator(item.kind);
  const base: Indicator = { ...factory, ...saved };
  if (isSystemRsi(item)) {
    const own = systemRsiIndicator();
    Object.assign(base, { period: own.period, source: own.source, timeframe: own.timeframe, smoothing: own.smoothing, upper: own.upper, middle: own.middle, lower: own.lower });
  }
  return { ...base, id: item.id, paneId: item.paneId, paneCollapsed: item.paneCollapsed, scaleSide: item.scaleSide, visible: item.visible, kind: item.kind };
}
