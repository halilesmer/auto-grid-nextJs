/**
 * BKT-34 (1208-B1 adım 6): "işlemin grafiği" penceresinin saf çizim verisi. `HistoryRecord` ve mumlardan görünür aralık,
 * noktalar, yatay çizgiler, sarı bant ve sonuç işareti çıkar; grafik sayfasının adresini kurar. React ve ağ yok.
 */
import { TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import { buildChartUrl } from '@/lib/chart/chartUrl';
import { DAY_SEC } from '@/lib/serverTime';
import { formatAt } from './asOf';
import type { HistoryRecord } from './history';
import { closeOf, rowEnded } from './historyView';

/** Formasyonun solunda ve işlemin bittiği mumun sağında gösterilen mum sayısı */
export const CONTEXT_BARS = 12;
/** İstek penceresine eklenen pay: hafta sonu ve tatil boşlukları mum sayısını azaltmasın */
const PAD_SEC = 5 * DAY_SEC;

export type TradeLevelKind = 'stop' | 'entry' | 'tp1' | 'tp2' | 'tpBig';
export type TradeTone = 'win' | 'loss' | 'flat' | 'open';

export interface TradeChartModel {
  /** Görünür mumlar, zaman sırasıyla */
  bars: Bar[];
  /** Formasyon noktaları zaman sırasıyla (X A B C D; öbür formasyonlarda kendi adları) */
  points: { name: string; time: number; price: number; /** Etiket noktanın üstünde mi (tepe) */ above: boolean }[];
  levels: { kind: TradeLevelKind; price: number }[];
  /** Yatay çizgilerin başladığı mum: girişe kadarki son nokta */
  levelsFrom: number;
  /** Sarı bant ve soluk olmayan mumlar: ilk noktadan işlemin bittiği muma (açık işlemde son muma) */
  band: { from: number; to: number };
  end: { time: number; price: number; tone: TradeTone };
}

export type TradeInput = Pick<HistoryRecord, 'tf' | 'points' | 'entry' | 'stop' | 'tp1' | 'tp2' | 'tp_big' | 'status' | 'big_open' | 'reentry_open' | 'result_r' | 'entry_time' | 'valid_at' | 'end_time'>;

const sortedPoints = (points: HistoryRecord['points']) =>
  Object.entries(points)
    .map(([name, a]) => ({ name, time: a.time, price: a.price }))
    .sort((a, b) => a.time - b.time);

/** Bitiş mumu; işlem sürüyorsa null (TP2 sonrası büyük hedefi ya da yeniden girişi açık olan işlem de sürer) */
const endOf = (rec: TradeInput): number | null => (rowEnded(rec) ? rec.end_time : null);

export const toneOf = (rec: Pick<TradeInput, 'status' | 'big_open' | 'reentry_open' | 'result_r'>): TradeTone => {
  if (!rowEnded(rec)) return 'open';
  if (rec.status === 'stopped') return 'loss';
  if (rec.result_r === null) return rec.status === 'breakeven' ? 'flat' : 'win';
  if (rec.result_r > 0) return 'win';
  return rec.result_r < 0 ? 'loss' : 'flat';
};

/** İşaretin fiyatı: sonuca götüren seviye (stop, giriş ya da alınan son hedef) */
function exitPrice(rec: TradeInput): number {
  switch (rec.status) {
    case 'stopped':
      // nachgezogener Stop (Bat, 1209-A13.3): der Verlust ist kleiner als 1 R
      return rec.result_r !== null && rec.result_r > -1 ? rec.entry + rec.result_r * (rec.entry - rec.stop) : rec.stop;
    case 'breakeven':
      return rec.entry;
    case 'tp123':
      return rec.tp_big ?? rec.tp2 ?? rec.tp1 ?? rec.entry;
    case 'tp12':
      return rec.tp2 ?? rec.tp1 ?? rec.entry;
    default:
      return rec.tp1 ?? rec.entry;
  }
}

/** Mum isteği penceresi [from, to), MT5 saniyesi. `nowSec` ile sınırlı; açık işlemde şimdiye kadar. */
export function tradeRatesRange(rec: TradeInput, nowSec: number): { from: number; to: number } {
  const tfSec = TIMEFRAME_SEC[rec.tf];
  const first = sortedPoints(rec.points)[0]?.time ?? rec.entry_time;
  const pad = CONTEXT_BARS * tfSec * 2 + PAD_SEC;
  // Broker saati UTC'nin önünde olabilir: bir günlük pay
  const latest = nowSec + DAY_SEC;
  const end = endOf(rec);
  return { from: Math.max(0, first - pad), to: end === null ? latest : Math.min(latest, end + tfSec + pad) };
}

/** `time` anını içeren mumun sırası; ilk mumdan önceyse -1 */
function indexAt(bars: readonly Bar[], time: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Çizim verisi; mumlar formasyonun ilk noktasını ya da bitiş mumunu kapsamıyorsa null */
export function tradeChartModel(rec: TradeInput, bars: readonly Bar[]): TradeChartModel | null {
  const anchors = sortedPoints(rec.points);
  const first = anchors[0];
  const last = bars[bars.length - 1];
  const ended = endOf(rec);
  if (!first || !last || bars[0].time > first.time || last.time < (ended ?? rec.entry_time)) return null;
  const firstIdx = indexAt(bars, first.time);
  const endIdx = ended === null ? bars.length - 1 : indexAt(bars, ended);
  const from = Math.max(0, firstIdx - CONTEXT_BARS);
  const shown = bars.slice(from, ended === null ? bars.length : endIdx + CONTEXT_BARS + 1);
  const snap = (time: number) => bars[Math.max(0, indexAt(bars, time))].time;

  const points = anchors.map((p, i) => {
    const near = anchors[i - 1] ?? anchors[i + 1];
    return { name: p.name, time: snap(p.time), price: p.price, above: near ? p.price >= near.price : false };
  });
  const levels: TradeChartModel['levels'] = (
    [
      ['stop', rec.stop],
      ['entry', rec.entry],
      ['tp1', rec.tp1],
      ['tp2', rec.tp2],
      ['tpBig', rec.tp_big],
    ] as const
  ).flatMap(([kind, price]) => (price === null ? [] : [{ kind, price }]));
  const beforeEntry = anchors.filter((p) => p.time <= rec.entry_time);
  const endBar = bars[endIdx];
  return {
    bars: shown,
    points,
    levels,
    levelsFrom: snap(beforeEntry[beforeEntry.length - 1]?.time ?? rec.entry_time),
    band: { from: points[0].time, to: endBar.time },
    end: { time: endBar.time, price: ended === null ? endBar.close : exitPrice(rec), tone: toneOf(rec) },
  };
}

/**
 * "Grafik sayfasında aç": Geçmiş penceresindeki satır tıklamasıyla aynı görünüm (sembol, formasyon, zaman dilimi, bitiş mumunun
 * kapanışı; 1202-A3.22). Süren işlemde bitiş mumu yoktur: grafik canlı açılır.
 */
export function tradeChartHref(rec: TradeInput & Pick<HistoryRecord, 'symbol' | 'form'>, accountId: string | null): string {
  const query = buildChartUrl(new URLSearchParams(), {
    account: accountId,
    symbol: rec.symbol,
    form: rec.form,
    tf: rec.tf,
    at: endOf(rec) === null ? null : formatAt(closeOf(rec)),
  });
  return `/chart?${query.toString()}`;
}
