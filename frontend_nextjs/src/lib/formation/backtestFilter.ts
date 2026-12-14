/**
 * Formasyon backtest sekmesinin saf süzgeç yardımcıları (1208-B1 adım 3, BKT-35). React ve ağ yok; metin yok.
 * Girdi: bitmiş satırlar (`endedRows`). Hesap `backtestStats.ts` içindedir; burada yalnız süzme, sayım ve iki ek bulgu bulunur.
 */
import type { HistoryForm } from './history';
import { closeOf, type HistoryRow } from './historyView';
import { groupStats, sortGroups, type BacktestGroup } from './backtestStats';
import type { ContextTimeframe } from './params';

/** Sembol süzgeci: Favoriler, Hepsi (kayıtlı bütün ürünler) ya da tek ürün */
export type SymbolSel = { kind: 'fav' } | { kind: 'all' } | { kind: 'one'; symbol: string };

export interface BtFilter {
  symbol: SymbolSel;
  form: HistoryForm | null;
  tf: ContextTimeframe | null;
  /** İşlemin giriş anı [from, to) saniye; null = sınırsız. İşlem açıldığı aralıkta sayılır, sonucu sonradan gelse de (1213-A1.4.4.1) */
  from: number | null;
  to: number | null;
}

export type FilterDim = 'symbol' | 'form' | 'tf';

/** Seçilen ürün adları büyük harfle karşılaştırılır (Setup adı EURUSD, broker adı EURUSDm olabilir) */
const up = (s: string): string => s.toUpperCase();

const symbolHit = (r: HistoryRow, sel: SymbolSel, favorites: ReadonlySet<string>): boolean =>
  sel.kind === 'all' || (sel.kind === 'fav' ? favorites.has(up(r.symbol)) : up(r.symbol) === up(sel.symbol));

/** `skip`: o boyutun süzgeci uygulanmaz (seçeneğin yanındaki sayı, öteki süzgeçlerin sonucunu izler) */
export function filterBacktestRows(rows: readonly HistoryRow[], f: BtFilter, favorites: ReadonlySet<string>, skip?: FilterDim): HistoryRow[] {
  return rows.filter((r) => {
    if (f.from !== null && r.entry_time < f.from) return false;
    if (f.to !== null && r.entry_time >= f.to) return false;
    if (skip !== 'symbol' && !symbolHit(r, f.symbol, favorites)) return false;
    if (skip !== 'form' && f.form !== null && r.form !== f.form) return false;
    if (skip !== 'tf' && f.tf !== null && r.tf !== f.tf) return false;
    return true;
  });
}

/** R değeri olan işlemler: seçeneğin yanındaki sayı bunları sayar (istatistik de yalnız bunları kullanır) */
export const tradedCount = (rows: readonly HistoryRow[]): number => rows.filter((r) => r.result_r !== null).length;

/** Seçeneğin yanındaki sayı: o boyut değeri için, öteki süzgeçlerin sonucundaki işlem sayısı */
export function optionCount(rows: readonly HistoryRow[], f: BtFilter, favorites: ReadonlySet<string>, dim: FilterDim, value: string): number {
  const base = filterBacktestRows(rows, f, favorites, dim);
  return tradedCount(base.filter((r) => (dim === 'symbol' ? up(r.symbol) === up(value) : r[dim] === value)));
}

/** Bir kümede kayıtlı ürünler (satır ve imleç), harf sırasıyla */
export function savedSymbols(rows: readonly HistoryRow[], cursors: readonly { symbol: string }[]): string[] {
  return [...new Set([...rows.map((r) => r.symbol), ...cursors.map((c) => c.symbol)])].sort((a, b) => a.localeCompare(b));
}

export const RECENT_MAX = 30;

/** En yeni başta, aynı ad (büyük/küçük harf farkı olmadan) bir kez, en çok `RECENT_MAX` */
export function addRecent(list: readonly string[], symbol: string): string[] {
  return [symbol, ...list.filter((s) => up(s) !== up(symbol))].slice(0, RECENT_MAX);
}

export const removeRecent = (list: readonly string[], symbol: string): string[] => list.filter((s) => up(s) !== up(symbol));

export interface WinExtras {
  /** En son kazanan (R > 0) işlemin ürünü; kazanan yoksa null */
  lastWinSymbol: string | null;
  /** Toplam R'si en yüksek formasyon; toplamı artı değilse `wins` yine de verilir, metin işareti kontrol eder */
  topForm: BacktestGroup<'form'> | null;
}

export function winExtras(rows: readonly HistoryRow[]): WinExtras {
  const wins = rows.filter((r) => r.result_r !== null && r.result_r > 0).sort((a, b) => closeOf(b) - closeOf(a) || a.key.localeCompare(b.key));
  return {
    lastWinSymbol: wins[0]?.symbol ?? null,
    topForm: sortGroups(groupStats(rows, ['form']), 'totalR')[0] ?? null,
  };
}
