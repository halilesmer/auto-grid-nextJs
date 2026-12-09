'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, X } from 'lucide-react';
import { CandlestickSeries, ColorType, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import { TF_LABEL } from '@/components/formation/FormationFavoritesBar';
import { Modal } from '@/components/ui/modal';
import { Tooltip } from '@/components/ui/tooltip';
import { WindowGrip } from '@/components/ui/window-move';
import { useMarketRates } from '@/hooks/useMarketRates';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { readChartColors, withAlpha } from '@/lib/chartTheme';
import type { HistoryRecord } from '@/lib/formation/history';
import { resultKindOf, rowEnded } from '@/lib/formation/historyView';
import { toneOf, tradeChartHref, tradeChartModel, tradeRatesRange, type TradeChartModel, type TradeLevelKind, type TradeTone } from '@/lib/formation/tradeChart';
import { cn } from '@/lib/utils';
import { useThemeStore } from '@/store';
import { TradeChartPrimitive } from './tradeChartPrimitive';

const TONE_CLASS: Record<TradeTone, string> = { win: 'text-success', loss: 'text-danger', flat: 'text-muted-foreground', open: 'text-info' };
const nowSec = () => Date.now() / 1000;

interface Handle {
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
  layers: TradeChartPrimitive[];
  fitted: boolean;
}

function TradeCandles({ model, digits, tfSec }: { model: TradeChartModel; digits: number; tfSec: number }) {
  const t = useT();
  const theme = useThemeStore((s) => s.resolvedTheme);
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<Handle | null>(null);
  // Fiyat ekseni seviyeleri ve noktaları da kapsar; sağlayıcı güncel değerleri buradan okur
  const extra = useRef<number[]>([]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const colors = readChartColors();
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: colors.text, attributionLogo: false },
      grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      rightPriceScale: { borderColor: colors.border, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: colors.border, timeVisible: tfSec < TIMEFRAME_SEC.D1, secondsVisible: false, rightOffset: 4, minBarSpacing: 0.05 },
    });
    const series = chart.addSeries(CandlestickSeries, {
      borderVisible: false,
      priceLineVisible: false,
      lastValueVisible: false,
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const range = original()?.priceRange;
        const prices = [...extra.current, ...(range ? [range.minValue, range.maxValue] : [])];
        return prices.length === 0 ? null : { priceRange: { minValue: Math.min(...prices), maxValue: Math.max(...prices) } };
      },
    });
    const layers = [new TradeChartPrimitive('back'), new TradeChartPrimitive('front')];
    for (const layer of layers) series.attachPrimitive(layer);
    handle.current = { chart, series, layers, fitted: false };
    return () => {
      handle.current = null;
      chart.remove();
    };
  }, [theme, tfSec]);

  const labels = useMemo<Record<TradeLevelKind, string>>(
    () => ({ stop: t('backtest.trade.level.stop'), entry: t('backtest.trade.level.entry'), tp1: t('backtest.trade.level.tp1'), tp2: t('backtest.trade.level.tp2'), tpBig: t('backtest.trade.level.tpBig') }),
    [t],
  );

  useEffect(() => {
    const h = handle.current;
    if (!h) return;
    const colors = readChartColors();
    extra.current = [...model.levels.map((l) => l.price), ...model.points.map((p) => p.price), model.end.price];
    h.series.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } });
    // Bağlam mumları (bandın dışı) soluk
    h.series.setData(
      model.bars.map((b) => {
        const tone = b.close >= b.open ? colors.up : colors.down;
        const color = b.time < model.band.from || b.time > model.band.to ? withAlpha(tone, 0.45) : tone;
        return { time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close, color, wickColor: color };
      }),
    );
    for (const layer of h.layers) layer.set({ model, colors, labels });
    // Yalnız ilk veride sığdır: süren işlemde mum yenilenince kullanıcının yakınlaştırması kalır
    if (!h.fitted) h.chart.timeScale().fitContent();
    h.fitted = true;
  }, [model, digits, labels, theme, tfSec]);

  return (
    <div
      ref={box}
      role="img"
      aria-label={t('backtest.trade.chart')}
      className="absolute inset-0"
      data-testid="backtest-trade-candles"
      data-bars={model.bars.length}
      data-points={model.points.map((p) => p.name).join(' ')}
      data-levels={model.levels.map((l) => l.kind).join(' ')}
    />
  );
}

function TradeWindowBody({ record, accountId, onClose }: { record: HistoryRecord; accountId: string | null; onClose: () => void }) {
  const t = useT();
  const format = useFormat();
  // İstek penceresi pencere açılırken bir kez hesaplanır (anahtar sabit kalsın)
  const [openedAt] = useState(nowSec);
  const range = tradeRatesRange(record, openedAt);
  const rates = useMarketRates(accountId ? { accountId, symbol: record.symbol, timeframe: record.tf, ...range } : null, nowSec);
  const bars = rates.data?.bars;
  const model = useMemo(() => (bars ? tradeChartModel(record, bars) : null), [record, bars]);

  const tone = toneOf(record);
  const result = rowEnded(record) ? t(`formation.hist.result.${resultKindOf(record.status)}` as MessageKey) : t('backtest.trade.open');
  const date = new Date(record.entry_time * 1000).toLocaleDateString(format.locale, { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });

  return (
    <div className="flex flex-col gap-2.5" data-testid="backtest-trade-window">
      <div data-window-header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <WindowGrip className="-mx-2" />
        <h3 className="text-[17px] font-bold">
          {record.symbol} · {t(`formation.form.${record.form}` as MessageKey)} · {TF_LABEL[record.tf]}
        </h3>
        <span className="text-[13px] text-muted-foreground">{t('backtest.trade.sideEntry', { side: t(`formation.side.${record.side}` as MessageKey), date })}</span>
        <span className={cn('ml-auto flex items-baseline gap-1.5 text-[13px] font-bold', TONE_CLASS[tone])} data-testid="backtest-trade-result" data-tone={tone}>
          <span className="inline-block first-letter:uppercase">{result}</span>
          {record.result_r !== null && rowEnded(record) && <span className="font-mono tabular-nums">{format.number(record.result_r, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })} R</span>}
        </span>
        <Tooltip content={t('ui.close.hint')}>
          <button type="button" onClick={onClose} aria-label={t('ui.close')} data-testid="backtest-trade-close" className="flex size-8 items-center justify-center rounded-md bg-muted text-foreground transition hover:bg-accent">
            <X className="size-4" />
          </button>
        </Tooltip>
      </div>
      <div className="relative h-[380px] max-h-[60vh] overflow-hidden rounded-lg bg-background">
        {model ? (
          <TradeCandles model={model} digits={rates.data?.digits ?? 5} tfSec={TIMEFRAME_SEC[record.tf]} />
        ) : (
          <p className="absolute inset-0 flex items-center justify-center gap-1.5 px-4 text-center text-xs text-muted-foreground" role="status" data-testid="backtest-trade-empty">
            {rates.loading && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
            {rates.loading ? t('backtest.trade.loading') : (rates.error ?? t('backtest.trade.noBars'))}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t('backtest.trade.note')}</span>
        <Tooltip content={t('backtest.trade.openChart.hint')} className="ml-auto">
          <Link href={tradeChartHref(record, accountId)} target="_blank" rel="noopener" data-testid="backtest-trade-link" className="text-[13px] text-info hover:underline">
            {t('backtest.trade.openChart')}
          </Link>
        </Tooltip>
      </div>
    </div>
  );
}

/**
 * Formasyon backtest'inde bir işlemin grafik penceresi (BKT-34, 1208-B1 adım 6). `record` null iken kapalıdır.
 * Escape, boş alana tıklama ve × kapatır. Geçmiş penceresinden bağımsızdır.
 */
export function TradeChartWindow({ record, accountId, onClose }: { record: HistoryRecord | null; accountId: string | null; onClose: () => void }) {
  const t = useT();
  return (
    <Modal open={record !== null} onClose={onClose} windowId="backtest-trade" label={t('backtest.trade.label')} chrome={false} className="max-w-[1040px] p-4">
      {record && <TradeWindowBody key={record.key} record={record} accountId={accountId} onClose={onClose} />}
    </Modal>
  );
}
