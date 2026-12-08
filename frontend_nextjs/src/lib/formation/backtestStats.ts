/**
 * Formasyon backtest'inin saf hesapları (1208-B1 adım 2, BKT-32). React ve ağ yok; metin yok (metni arayüz i18n ile yazar).
 *
 * - Girdi: bitmiş satırlar (`endedRows`, historyView.ts). Burada yeniden süzülmez.
 * - `result_r` null olan satır hiçbir R hesabına girmez; yalnız `noR` sayacında görünür.
 * - „Kombinasyon“ = formasyon × zaman dilimi; ürün ayrı sorulur.
 */
import type { HistoryForm } from './history';
import { closeOf, type HistoryRow } from './historyView';

/** Bundan az işlemli grup „az örnek“ sayılır */
export const MIN_SAMPLE = 8;
/** Bu puanın üstü (ve en çok bir artı olmayan ay) „sağlam“ */
export const ROBUST_SCORE = 1.5;

/** R toplamlarının yuvarlama artığı: 0,1 + 0,2 − 0,3 artı sayılmaz */
const EPS = 1e-9;
const clean = (x: number): number => (Math.abs(x) < EPS ? 0 : x);
const sum = (xs: readonly number[]): number => clean(xs.reduce((a, b) => a + b, 0));

export type Confidence = 'few' | 'robust' | 'promising' | 'weak';

/** Kazanç R toplamı / kayıp R toplamı; kazanç var ama kayıp yoksa `noLoss`; ikisi de yoksa null */
export type ProfitFactor = number | 'noLoss' | null;

export interface MonthStat {
  /** `YYYY-MM`, kapanış zamanının UTC ayı */
  month: string;
  totalR: number;
  n: number;
}

export interface BacktestStats {
  /** R değeri olan işlem sayısı */
  n: number;
  /** R değeri olmayan satır sayısı */
  noR: number;
  totalR: number;
  /** n = 0 iken 0 */
  avgR: number;
  /** R > 0 olanların oranı (0–1); n = 0 iken 0 */
  hitRate: number;
  profitFactor: ProfitFactor;
  /** Birikimli R'nin tepeden (başlangıç 0) en büyük düşüşü, artı sayı */
  maxDrawdown: number;
  /** Yalnız işlem olan aylar, eskiden yeniye */
  months: MonthStat[];
  /** Toplamı artıda olan ay sayısı (işlemli ay sayısı = `months.length`) */
  positiveMonths: number;
  /** Sağlamlık puanı: ortalama R × √n */
  score: number;
  confidence: Confidence;
}

type Traded = HistoryRow & { result_r: number };

const traded = (rows: readonly HistoryRow[]): Traded[] => rows.filter((r): r is Traded => r.result_r !== null);

const monthOf = (sec: number): string => new Date(sec * 1000).toISOString().slice(0, 7);

/** Aynı anda kapananlar tek adımdır: sonuç, satırların sırasına bağlı kalmaz */
function maxDrawdownOf(rows: readonly Traded[]): number {
  const byClose = new Map<number, number>();
  for (const r of rows) byClose.set(closeOf(r), (byClose.get(closeOf(r)) ?? 0) + r.result_r);
  let equity = 0;
  let peak = 0;
  let worst = 0;
  for (const [, r] of [...byClose].sort((a, b) => a[0] - b[0])) {
    equity += r;
    peak = Math.max(peak, equity);
    worst = Math.max(worst, peak - equity);
  }
  return clean(worst);
}

function monthsOf(rows: readonly Traded[]): MonthStat[] {
  const map = new Map<string, number[]>();
  for (const r of rows) {
    const month = monthOf(closeOf(r));
    map.set(month, [...(map.get(month) ?? []), r.result_r]);
  }
  return [...map].map(([month, rs]) => ({ month, totalR: sum(rs), n: rs.length })).sort((a, b) => a.month.localeCompare(b.month));
}

function confidenceOf(n: number, score: number, positiveMonths: number, activeMonths: number): Confidence {
  if (n < MIN_SAMPLE) return 'few';
  if (score > ROBUST_SCORE && positiveMonths >= activeMonths - 1) return 'robust';
  return score > 0 ? 'promising' : 'weak';
}

function profitFactorOf(gain: number, loss: number): ProfitFactor {
  if (loss > 0) return gain / loss;
  return gain > 0 ? 'noLoss' : null;
}

export function backtestStats(rows: readonly HistoryRow[]): BacktestStats {
  const trades = traded(rows);
  const n = trades.length;
  const rs = trades.map((r) => r.result_r);
  const totalR = sum(rs);
  const gain = sum(rs.filter((r) => r > 0));
  const loss = -sum(rs.filter((r) => r < 0));
  const months = monthsOf(trades);
  const positiveMonths = months.filter((m) => m.totalR > 0).length;
  const avgR = n === 0 ? 0 : totalR / n;
  const score = avgR * Math.sqrt(n);
  return {
    n,
    noR: rows.length - n,
    totalR,
    avgR,
    hitRate: n === 0 ? 0 : rs.filter((r) => r > 0).length / n,
    profitFactor: profitFactorOf(gain, loss),
    maxDrawdown: maxDrawdownOf(trades),
    months,
    positiveMonths,
    score,
    confidence: confidenceOf(n, score, positiveMonths, months.length),
  };
}

export type GroupDim = 'form' | 'tf' | 'symbol';

/** Seçilen boyutların değerleri (ör. `form`, `tf`), grubun satırları ve sayıları */
export type BacktestGroup<D extends GroupDim = GroupDim> = Pick<HistoryRow, D> & {
  /** Boyut değerleri `|` ile, ör. `BUT|H4|EURUSD` */
  key: string;
  /** Grubun bütün satırları (R'siz olanlar dahil) */
  rows: HistoryRow[];
  stats: BacktestStats;
};

export type SortBy = 'score' | 'totalR' | 'avgR' | 'n';

/** Büyükten küçüğe, yeni dizi. Eşitlikte puan, toplam R, işlem sayısı, anahtar. */
export function sortGroups<G extends { key: string; stats: BacktestStats }>(groups: readonly G[], by: SortBy): G[] {
  return [...groups].sort(
    (a, b) => b.stats[by] - a.stats[by] || b.stats.score - a.stats.score || b.stats.totalR - a.stats.totalR || b.stats.n - a.stats.n || a.key.localeCompare(b.key),
  );
}

/** Boyut(lar)a göre gruplar, puana göre sıralı. R değeri olan işlemi bulunmayan grup listeye girmez. */
export function groupStats<D extends GroupDim>(rows: readonly HistoryRow[], dims: readonly D[]): BacktestGroup<D>[] {
  const map = new Map<string, HistoryRow[]>();
  for (const row of rows) {
    const key = dims.map((d) => row[d]).join('|');
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  const groups = [...map].map(([key, list]) => {
    const values = Object.fromEntries(dims.map((d) => [d, list[0][d]])) as Pick<HistoryRow, D>;
    return { ...values, key, rows: list, stats: backtestStats(list) };
  });
  return sortGroups(
    groups.filter((g) => g.stats.n > 0),
    'score',
  );
}

export type ComboGroup = BacktestGroup<'form' | 'tf'>;

export interface Findings {
  /** R değeri olan hiç işlem yok; bu durumda bütün alanlar null */
  empty: boolean;
  /** En az bir kombinasyonun işlem sayısı `MIN_SAMPLE` ya da üstü */
  enough: boolean;
  /** En yüksek puanlı kombinasyon; `enough` ise yalnız yeterli örnekli olanlar arasından. Toplamı ekside olabilir. */
  best: ComboGroup | null;
  /** `best` kombinasyonunun satırları içinde en yüksek puanlı ürün */
  bestSymbolOfBest: BacktestGroup<'symbol'> | null;
  bestTf: BacktestGroup<'tf'> | null;
  /** Tek zaman dilimi varsa null */
  worstTf: BacktestGroup<'tf'> | null;
  bestSymbol: BacktestGroup<'symbol'> | null;
  /** Tek ürün varsa null */
  worstSymbol: BacktestGroup<'symbol'> | null;
  /** Yeterli örnekli, toplamı ekside olan en düşük puanlı kombinasyon; `best` olamaz */
  avoid: ComboGroup | null;
}

/** Puana göre sıralı listenin ilki ve (en az iki grup varsa) sonuncusu */
const ends = <G>(sorted: readonly G[]): [G | null, G | null] => [sorted[0] ?? null, sorted.length > 1 ? sorted[sorted.length - 1] : null];

export function findingsOf(rows: readonly HistoryRow[]): Findings {
  const combos = groupStats(rows, ['form', 'tf']);
  const sampled = combos.filter((g) => g.stats.n >= MIN_SAMPLE);
  const best = (sampled.length > 0 ? sampled : combos)[0] ?? null;
  const [bestTf, worstTf] = ends(groupStats(rows, ['tf']));
  const [bestSymbol, worstSymbol] = ends(groupStats(rows, ['symbol']));
  const losing = sampled.filter((g) => g.stats.totalR < 0 && g.key !== best?.key);
  return {
    empty: combos.length === 0,
    enough: sampled.length > 0,
    best,
    bestSymbolOfBest: best ? (groupStats(best.rows, ['symbol'])[0] ?? null) : null,
    bestTf,
    worstTf,
    bestSymbol,
    worstSymbol,
    avoid: losing[losing.length - 1] ?? null,
  };
}

export interface PieSlice {
  form: HistoryForm;
  /** Kazanan (R > 0) işlem sayısı */
  wins: number;
  /** Bütün kazananlar içindeki payı (0–1); hiç kazanan yoksa 0 */
  share: number;
  /** Formasyonun R değeri olan işlem sayısı */
  n: number;
  /** Formasyonun kendi isabeti (0–1) */
  hitRate: number;
}

/** İşlemi olan her formasyon (kazananı olmayan da), kazanan sayısına göre büyükten küçüğe */
export function pieSlices(rows: readonly HistoryRow[]): PieSlice[] {
  const forms = groupStats(rows, ['form']).map((g) => ({ form: g.form, wins: traded(g.rows).filter((r) => r.result_r > 0).length, n: g.stats.n, hitRate: g.stats.hitRate }));
  const allWins = forms.reduce((a, f) => a + f.wins, 0);
  return forms
    .map((f) => ({ form: f.form, wins: f.wins, share: allWins === 0 ? 0 : f.wins / allWins, n: f.n, hitRate: f.hitRate }))
    .sort((a, b) => b.wins - a.wins || a.form.localeCompare(b.form));
}
