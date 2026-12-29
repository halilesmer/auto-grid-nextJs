/**
 * Geçmiş penceresinin saf yardımcıları (1202-A3, PR 4): ayar kümesi anahtarı, satır sonucu, süzgeçler, kısmi veri sayımı, bitmiş işlemin kart etiketi.
 * React ve ağ yok; kayıt biçimi `HistoryRecord` (history.ts) ve worker'ın `trades` satırıdır.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { DAY_SEC } from '@/lib/serverTime';
import { isEnded, type HistoryForm, type HistoryRecord } from './history';
import type { ContextTimeframe, TrendSettings } from './params';
import { RULE_VERSION } from './ruleVersion';
import { DEFAULT_FORMATION_RULES, rulesFingerprint, rulesKeySuffix, sanitizeFormationRules, type FormationRules } from './rules';
import { realizedOutcomesOf, singleOutcomesOf } from './trade';
import { sanitizeTrendSettings, trendFingerprint } from './trdPath';
import type { TradeStatus } from './tradeStatus';
import type { Candidate } from './types';

/** Hiç taranmamış ürün: bu kadar gün geri taranır (1202-A3.6.1) */
export const HISTORY_FIRST_DAYS = 10;
export const HISTORY_FIRST_SEC = HISTORY_FIRST_DAYS * DAY_SEC;

/** Taramaya giren kullanıcı girdileri (3.11): trend ayarı ve AB=CD giriş kuralı */
export interface HistorySettings {
  trend: TrendSettings;
  entryRule: boolean;
  /** Einstellbare Formationsregeln (1208-A8); fehlt das Feld oder gleicht es der Voreinstellung, bleibt der Satzschlüssel wie vor 1208-A8 */
  rules?: FormationRules;
}

/** Regeln einer Menge; ältere Aufrufer ohne Feld = Voreinstellung */
export const rulesOf = (s: Pick<HistorySettings, 'rules'>): FormationRules => s.rules ?? DEFAULT_FORMATION_RULES;

/** Ayar kümesi anahtarı: `trendFingerprint` + giriş kuralı (1202-A3.6.4.1) */
export const setKeyOf = (s: HistorySettings): string => {
  // Voreinstellung: Schlüssel bleibt wie vor 1208-A8. Der Fingerabdruck hat nie `|` und nur Zeichen des Worker-Musters (siehe rules.ts).
  return `${trendFingerprint(s.trend)}|e${s.entryRule ? 1 : 0}${rulesKeySuffix(rulesOf(s))}`;
};

/** Zum Worker geht `rules` nur bei Abweichung (kleiner, und ältere Sätze ohne Feld bleiben gleich lesbar) */
export const storedSettings = (s: HistorySettings): Omit<HistorySettings, 'rules'> & { rules?: FormationRules } => {
  const { rules, ...rest } = s;
  return rules && rulesFingerprint(rules) ? { ...rest, rules } : rest;
};

/** Worker'dan gelen saklı ayar; bozuksa null */
export function parseSettings(raw: unknown): HistorySettings | null {
  const r = raw as { trend?: unknown; entryRule?: unknown; rules?: unknown } | null;
  if (!r || typeof r !== 'object' || typeof r.trend !== 'object' || r.trend === null) return null;
  // Alter Satz ohne `rules`: Voreinstellung (Regelbuch)
  return { trend: sanitizeTrendSettings(r.trend), entryRule: r.entryRule !== false, rules: sanitizeFormationRules(r.rules) };
}

/** Satır özeti: tablo ve tarayıcıda saklanan kopya için gereken alanlar */
export type HistoryRow = Pick<HistoryRecord, 'key' | 'symbol' | 'form' | 'tf' | 'side' | 'rule_version' | 'status' | 'big_open' | 'reentry_open' | 'end_time' | 'result_r' | 'entry_time' | 'valid_at' | 'partial' | 'checked_to'>;

export const ROW_FIELDS = ['key', 'symbol', 'form', 'tf', 'side', 'rule_version', 'status', 'big_open', 'reentry_open', 'end_time', 'result_r', 'entry_time', 'valid_at', 'partial', 'checked_to'] as const;

export const slimRow = (t: HistoryRow): HistoryRow => Object.fromEntries(ROW_FIELDS.map((k) => [k, t[k]])) as unknown as HistoryRow;

export const rowEnded = (t: Pick<HistoryRow, 'status' | 'big_open' | 'reentry_open'>): boolean => isEnded(t.status, t.big_open, t.reentry_open);

/** Eski kural sürümü: etiket türetilir, saklanmaz (1202-A3.6.3.2) */
export const isOldRule = (t: Pick<HistoryRow, 'form' | 'rule_version'>): boolean => t.rule_version < RULE_VERSION[t.form as HistoryForm];

/**
 * Bayat kayıt (1214-A2.2.2 = A): eski kural sürümüyle yazılmış ve zamanı, aynı (sembol, formasyon) için GÜNCEL sürümlü imlecin taradığı aralıkta kalan kayıt.
 * Yeni kuralla tarama o aralıkta bu işlemi bulsaydı kaydı yeniden yazardı (worker aynı anahtarı yalnız daha yüksek sürümle günceller); yazmadıysa yeni kural işlemi açmıyor.
 *
 * Zaman = `valid_at` (giriş mumunun kapanışı): `historyTrades` işlemi bu zamana göre tarama penceresine alır (`validAt > from`, `validAt ≤ to`). Bitişe göre alınan,
 * ama `valid_at`'ı pencere dışında kalan işlem bayat sayılmaz (güvenli taraf).
 * Aralık = `(scanned_from, min(scanned_to, partial_from)]`: yeni sürümlü imleç baştan başlar (worker `_upsert_cursor`), `scanned_to` kesin taranmış sonu,
 * `partial_from` kısmi (eksik mumlu) verinin başıdır; kısmi kısım kesin değildir. Güncel imleç yoksa ya da sürümü eskiyse bayat yoktur (backtest boşalmasın).
 */
export type RangeCursor = { symbol: string; form: string; rule_version: number; scanned_from: number; scanned_to: number; partial_from: number | null };

export function isStaleRow(t: Pick<HistoryRow, 'symbol' | 'form' | 'rule_version' | 'valid_at'>, cursors: readonly RangeCursor[]): boolean {
  if (!isOldRule(t)) return false;
  const c = cursors.find((x) => x.symbol === t.symbol && x.form === t.form);
  if (!c || c.rule_version < RULE_VERSION[t.form as HistoryForm]) return false;
  const to = Math.min(c.scanned_to, c.partial_from ?? Infinity);
  return t.valid_at > c.scanned_from && t.valid_at <= to;
}

/** Bayat olmayan satırlar: Backtest ve Geçmiş sayıları yalnız bunları sayar */
export const liveRows = <T extends Pick<HistoryRow, 'symbol' | 'form' | 'rule_version' | 'valid_at'>>(rows: readonly T[], cursors: readonly RangeCursor[]): T[] => rows.filter((r) => !isStaleRow(r, cursors));

export type ResultKind = 'stop' | 'tp12' | 'tp123' | 'breakeven' | 'target';

/** Bitmiş satırın sonuç türü: stop, TP1 ve TP2, TP1+TP2+büyük hedef, TP1 sonra giriş, tek hedef alındı (1203-P1.1) */
export const resultKindOf = (status: HistoryRow['status']): ResultKind =>
  ({ stopped: 'stop', tp12: 'tp12', tp123: 'tp123', breakeven: 'breakeven', target: 'target', open: 'stop', tp1: 'stop' } as const)[status];

export type TfFilter = 'ALL' | ContextTimeframe;

export interface HistoryFilter {
  tf: TfFilter;
  form: HistoryForm | null;
}

/** Tabloya girenler: yalnız bitmişler, en yeni bitiş üstte */
export const endedRows = (rows: readonly HistoryRow[]): HistoryRow[] =>
  rows.filter(rowEnded).sort((a, b) => (b.end_time ?? 0) - (a.end_time ?? 0) || a.key.localeCompare(b.key));

/** 1207-A2.1: işlemi sürenler (bitmemiş, şimdiki kural sürümü); Favoriler'de „Zorunlu şartlar“ listesinde kalırlar. En yeni geçerlilik üstte. */
export const openRows = (rows: readonly HistoryRow[]): HistoryRow[] =>
  rows.filter((r) => !rowEnded(r) && !isOldRule(r)).sort((a, b) => b.valid_at - a.valid_at || a.key.localeCompare(b.key));

/** Zaman dilimi şeridi: her zaman diliminin satır sayısı (form süzgeci uygulanmış) */
export function tfCounts(rows: readonly HistoryRow[], form: HistoryForm | null): Record<TfFilter, number> {
  const out: Record<TfFilter, number> = { ALL: 0, M15: 0, H1: 0, H4: 0, D1: 0 };
  for (const r of rows) {
    if (form && r.form !== form) continue;
    out.ALL += 1;
    out[r.tf] += 1;
  }
  return out;
}

/** Formasyon düğmeleri: seçilen zaman dilimindeki satırlardan, yalnız kaydı olanlar */
export function formCounts(rows: readonly HistoryRow[], tf: TfFilter): { form: HistoryForm; count: number }[] {
  const map = new Map<HistoryForm, number>();
  for (const r of rows) if (tf === 'ALL' || r.tf === tf) map.set(r.form as HistoryForm, (map.get(r.form as HistoryForm) ?? 0) + 1);
  return [...map.entries()].map(([form, count]) => ({ form, count })).sort((a, b) => b.count - a.count || a.form.localeCompare(b.form));
}

export const filterRows = (rows: readonly HistoryRow[], f: HistoryFilter): HistoryRow[] => rows.filter((r) => (f.tf === 'ALL' || r.tf === f.tf) && (f.form === null || r.form === f.form));

/** Grafiğin açılacağı an: bitiş mumunun kapanışı (`?at=`, FRM-38; 1202-A3.22) */
export const closeOf = (r: Pick<HistoryRow, 'tf' | 'end_time' | 'valid_at'>): number => (r.end_time ?? r.valid_at - TIMEFRAME_SEC[r.tf]) + TIMEFRAME_SEC[r.tf];

/** Kısmi veri: verisi eksik kalan ürün sayısı (imleçte `partial_from` dolu) */
export const partialSymbols = (cursors: readonly { symbol: string; partial_from: number | null }[]): number => new Set(cursors.filter((c) => c.partial_from !== null).map((c) => c.symbol)).size;

type CursorLike = { symbol: string; form: string; rule_version: number; scanned_to: number };

/**
 * Bir ürünün tarama planı (1206-A2.1): imleci olmayan ya da kural sürümü eskimiş formasyonlar (`stale`), güncel imleçlerin en eskisi (`freshTo`, güncel yoksa null)
 * ve taramanın başlayacağı an (`from`): eskimiş formasyon varsa `now − 10 gün` (güncel bir imleç daha eskiyse o), yoksa `freshTo`. Böylece hiçbir formasyonun imleci aradan atlanmaz (worker boşlukta 409 verir).
 */
export interface ScanPlan {
  from: number;
  stale: HistoryForm[];
  freshTo: number | null;
}

export function scanPlan(cursors: readonly CursorLike[], symbol: string, forms: readonly HistoryForm[], now: number): ScanPlan {
  const fallback = Math.floor((now - HISTORY_FIRST_SEC) / TIMEFRAME_SEC.M15) * TIMEFRAME_SEC.M15;
  const stale: HistoryForm[] = [];
  let freshTo: number | null = null;
  for (const form of forms) {
    const c = cursors.find((x) => x.symbol === symbol && x.form === form);
    if (c && c.rule_version >= RULE_VERSION[form]) freshTo = freshTo === null ? c.scanned_to : Math.min(freshTo, c.scanned_to);
    else stale.push(form);
  }
  const oldest = stale.length > 0 ? fallback : Infinity;
  const from = freshTo === null ? fallback : Math.min(oldest, freshTo);
  return { from, stale, freshTo };
}

/**
 * Taranacak formasyonlar (1206-A2.1): eskimiş formasyon varken güncel imleçler `to`'ya ulaşmışsa (yeni mum yok) yalnız eskimişler; aksi hâlde hepsi tek geçişte
 * (güncellerin yeni mumu varsa iki ayrı geçiş tek geçişten pahalıdır).
 */
export function scanForms(plan: ScanPlan, forms: readonly HistoryForm[], to: number): HistoryForm[] {
  if (plan.stale.length > 0 && (plan.freshTo === null || plan.freshTo >= to)) return [...plan.stale];
  return [...forms];
}

/** Bir ürünün taramaya başlayacağı an (`scanPlan(...).from`) */
export const scanFrom = (cursors: readonly CursorLike[], symbol: string, forms: readonly HistoryForm[], now: number): number => scanPlan(cursors, symbol, forms, now).from;

/** Bitmiş işlemin kart etiketi (3. tahta): sonuç türü ve R; bitmemişse null */
export interface EndedLabel {
  kind: ResultKind;
  r: number | null;
}

/** Aday bitmiş bir işlem taşıyorsa etiketi; `endIdx` taşımayan durum (açık, TP1, büyük hedefli TP2) güncel sayılır */
export function endedLabelOf(candidate: Candidate): EndedLabel | null {
  const trade = candidate.trade;
  const status = trade?.status as TradeStatus | undefined;
  if (!trade || !status || status.endIdx === undefined || status.kind === 'open' || status.kind === 'tp1') return null;
  const kind = resultKindOf(status.kind);
  // tek hedef (1203-P1.1): stop −1, hedef = kâr/zarar oranı
  if (trade.single) {
    const single = singleOutcomesOf(trade, candidate.side);
    const byKind: Partial<Record<ResultKind, number>> = single ? { stop: single.stop, target: single.target } : {};
    const r = byKind[kind] ?? null;
    return { kind, r: r !== null && Number.isFinite(r) ? r : null };
  }
  const outcomes = trade.entry === null || trade.stop === null ? null : realizedOutcomesOf({ ...trade, entry: trade.entry, stop: trade.stop }, candidate.side, status);
  const r = outcomes ? { stop: outcomes.stop, breakeven: outcomes.tp1, tp12: outcomes.tp12, tp123: outcomes.tp123 ?? null, target: null }[kind] : null;
  return { kind, r: r !== null && Number.isFinite(r) ? r : null };
}
