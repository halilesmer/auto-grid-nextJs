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
    // Ay, işlemin açıldığı aydır (süzgeç de giriş anına göre sayar, 1213-A1.4.4.2); eğri ve düşüş kapanış sırasıyla
    const month = monthOf(r.entry_time);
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

/**
 * Birikimli R eğrisi (1208-B1 adım 5, BKT-36): 0'dan başlar, kapanış sırasıyla; aynı anda kapananlar tek adımdır (düşüş hesabıyla aynı kural).
 * R değeri olmayan satır girmez. Hiç işlem yoksa `[0]`.
 */
export function equityCurve(rows: readonly HistoryRow[]): number[] {
  const byClose = new Map<number, number>();
  for (const r of traded(rows)) byClose.set(closeOf(r), (byClose.get(closeOf(r)) ?? 0) + r.result_r);
  let equity = 0;
  const points = [0];
  for (const [, r] of [...byClose].sort((a, b) => a[0] - b[0])) {
    equity = clean(equity + r);
    points.push(equity);
  }
  return points;
}

/** Eksen sınırı, en uç noktanın bu kat üstündedir (uç noktanın yazısı çerçeveden taşmasın) */
const AXIS_PAD = 1.1;

/** Saçılım grafiğinde en az bu kadar işlemi olan kombinasyon çizilir */
export const SCATTER_MIN_N = 3;

export interface ScatterPoint {
  key: string;
  form: HistoryForm;
  tf: HistoryRow['tf'];
  n: number;
  avgR: number;
  totalR: number;
  /** Yatay yer: n / xMax (0–1) */
  fx: number;
  /** Dikey yer: avgR / yMax (−1…1) */
  fy: number;
  /** Nokta yarıçapı (px): toplam R büyüdükçe büyür, en çok 19 */
  radius: number;
}

export interface Scatter {
  points: ScatterPoint[];
  /** Yatay eksenin üst sınırı (işlem sayısı): en büyük n'nin %10 üstü, en az 10; en sağdaki nokta ve yazısı kesilmez */
  xMax: number;
  /** Dikey eksenin sınırı (±ort. R): en büyük |ort. R|'nin %10 üstü, en az 0,5 */
  yMax: number;
  /** „Sağlam bölge“ yatayda bu yerden başlar (`MIN_SAMPLE / xMax`); dikeyde ort. R > 0 */
  zoneFrom: number;
}

/** Formasyon × zaman dilimi noktaları; eksenler veriye göre ölçeklenir, eksen sınırı noktayı kırpmaz */
export function scatterOf(rows: readonly HistoryRow[]): Scatter {
  const combos = groupStats(rows, ['form', 'tf']).filter((g) => g.stats.n >= SCATTER_MIN_N);
  const xMax = Math.max(10, Math.ceil(Math.max(0, ...combos.map((g) => g.stats.n)) * AXIS_PAD));
  const yMax = Math.max(0.5, ...combos.map((g) => Math.abs(g.stats.avgR) * AXIS_PAD));
  return {
    points: combos.map((g) => ({
      key: g.key,
      form: g.form,
      tf: g.tf,
      n: g.stats.n,
      avgR: g.stats.avgR,
      totalR: g.stats.totalR,
      fx: g.stats.n / xMax,
      fy: g.stats.avgR / yMax,
      radius: 5 + Math.min(14, Math.abs(g.stats.totalR) / 2),
    })),
    xMax,
    yMax,
    zoneFrom: MIN_SAMPLE / xMax,
  };
}

/**
 * Övülebilecek kombinasyonlar (formasyon × zaman dilimi), puana göre: yeterli örnekli olanlar (en az 3 tane varsa yalnız onlar, yoksa hepsi);
 * toplamı artıda olmayan hiç girmez. Podyum ilk 3'ü, saçılımın „en sağlam beş“ satırı ilk 5'i alır.
 */
export function robustCombos(rows: readonly HistoryRow[]): ComboGroup[] {
  const all = groupStats(rows, ['form', 'tf']);
  const sampled = all.filter((g) => g.stats.n >= MIN_SAMPLE);
  return (sampled.length >= 3 ? sampled : all).filter((g) => g.stats.totalR > 0);
}

export interface MonthGridRow {
  form: HistoryForm;
  /** `months` ile aynı sırada; o ayda işlem yoksa null */
  cells: (MonthStat | null)[];
  positiveMonths: number;
  activeMonths: number;
}

export interface MonthGrid {
  /** İşlem olan bütün aylar (`YYYY-MM`), eskiden yeniye */
  months: string[];
  /** Formasyon başına bir satır, puana göre */
  rows: MonthGridRow[];
}

/** Formasyon × ay tablosu (tutarlılık görünümü) */
export function monthGrid(rows: readonly HistoryRow[]): MonthGrid {
  const groups = groupStats(rows, ['form']);
  const months = [...new Set(groups.flatMap((g) => g.stats.months.map((m) => m.month)))].sort();
  return {
    months,
    rows: groups.map((g) => ({
      form: g.form,
      cells: months.map((m) => g.stats.months.find((x) => x.month === m) ?? null),
      positiveMonths: g.stats.positiveMonths,
      activeMonths: g.stats.months.length,
    })),
  };
}

/** İşlemi olan küp çubuğu en az bu kadar piksel yüksekliğinde görünür */
export const CUBE_MIN_PX = 2;

/** Küp görünümündeki en büyük |toplam R|: girdi, formasyon × zaman dilimi × ürün gruplarının toplam R'leri; boşsa 0 */
export const cubeMaxAbs = (totals: readonly number[]): number => Math.max(0, ...totals.map(Math.abs));

/**
 * Küp çubuğunun yüksekliği (px): göreli ölçek, |toplam R| / `maxAbs` × `usable`. İşlemi olan çubuk en az `CUBE_MIN_PX`, işlemi olmayan (n = 0) tam `CUBE_MIN_PX`.
 * Bütün toplamlar sıfırsa (`maxAbs` 0) işlemli çubuk da `CUBE_MIN_PX` olur.
 */
export function cubeBarHeight(totalR: number, n: number, maxAbs: number, usable: number): number {
  if (n === 0 || maxAbs <= 0) return CUBE_MIN_PX;
  return Math.max(CUBE_MIN_PX, Math.min(usable, (Math.abs(totalR) / maxAbs) * usable));
}

/** Bir kombinasyona tıklanınca açılan işlem (BKT-34): en son biten (kapanış zamanı); eşitlikte anahtar. Satır yoksa null. */
export function lastEndedRow(rows: readonly HistoryRow[]): HistoryRow | null {
  return rows.reduce<HistoryRow | null>((best, r) => (!best || closeOf(r) > closeOf(best) || (closeOf(r) === closeOf(best) && r.key.localeCompare(best.key) < 0) ? r : best), null);
}
