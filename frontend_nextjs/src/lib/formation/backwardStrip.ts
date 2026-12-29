/**
 * Geriye tarama şeridinin saf mantığı (1208-B1 adım 4, 2b, BKT-37; karar 1209-B9.1 = A): seçili tarih aralığının taranmamış kısmı, parça sayısı,
 * tahmini süre ve kalan süre. Arayüz ve ağ yok; motor `backwardScan.ts`.
 */
import { DAY_SEC } from '@/lib/serverTime';
import { BACKWARD_MAX_DAYS, backwardWindow, chunkPlan, markedGap, type Chunk } from './backwardScan';
import type { HistoryForm } from './history';
import { HISTORY_FIRST_SEC } from './historyView';
import type { ApiCursor } from '@/services/formationHistoryApi';

/** Bir parçanın ilk tahmini (ms): ölçüm 2026-12-09, 30 günlük parçada CPU 5,4–9,8 s, ortalama 6,3 s; tarama başlayınca gerçek değerler geçer */
export const BACKWARD_CHUNK_MS = 6500;
/** Bir ürünün mum yüklemesi (ms): ölçümde 6 istek, 1,6–4,1 s */
export const BACKWARD_LOAD_MS = 3000;

export interface BackwardPlan {
  /** Taranacak ürünler (aralığın başına ulaşmamış ya da hiç taranmamış) */
  needed: string[];
  /** Aralığın başına zaten ulaşmış ürün sayısı */
  done: number;
  /** Toplam parça sayısı (taranacak ürünler için) */
  chunks: number;
  /** Eksik aralık [from, to): from = etkin aralık başı, to = en yeni eksik aralık sonu; eksik yoksa null */
  missing: { from: number; to: number } | null;
  /** Aralık başı 12 aydan eski: taranabilecek en eski an (`now − 365 gün`) */
  limit: number | null;
}

const EMPTY: BackwardPlan = { needed: [], done: 0, chunks: 0, missing: null, limit: null };

/**
 * Seçili ürünler ve aralık başı için plan. Aralık başı yoksa (`Hepsi` zaman aralığı) geriye tarama yoktur. İmleci olmayan ya da eski kural sürümlü ürün
 * önce ileri taranır; sonra bugünkü ilk tarama gibi 10 gün geriye başlar sayılır (parça sayısı buna göre).
 */
export function backwardPlan(cursors: readonly ApiCursor[], symbols: readonly string[], forms: readonly HistoryForm[], rangeStart: number | null, now: number): BackwardPlan {
  if (rangeStart === null) return EMPTY;
  const limitSec = now - BACKWARD_MAX_DAYS * DAY_SEC;
  const limit = rangeStart < limitSec ? limitSec : null;
  const needed: string[] = [];
  let done = 0;
  let chunks = 0;
  let from = Infinity;
  let to = -Infinity;
  for (const symbol of symbols) {
    const win = backwardWindow(cursors, symbol, forms, rangeStart, now);
    if (win.kind === 'done') {
      done += 1;
      continue;
    }
    const first = Math.floor(Math.max(rangeStart, limitSec) / 900) * 900;
    const span = win.kind === 'scan' ? { from: win.from, to: win.to } : { from: first, to: Math.floor((now - HISTORY_FIRST_SEC) / 900) * 900 };
    const n = chunkPlan(span.from, span.to).length;
    if (n === 0) {
      done += 1;
      continue;
    }
    needed.push(symbol);
    chunks += n;
    from = Math.min(from, span.from);
    to = Math.max(to, span.to);
  }
  return { needed, done, chunks, missing: needed.length > 0 ? { from, to } : null, limit };
}

/** Taramanın ilk tahmini (ms) */
export const estimateMs = (plan: Pick<BackwardPlan, 'needed' | 'chunks'>, chunkMs: number = BACKWARD_CHUNK_MS): number => plan.needed.length * BACKWARD_LOAD_MS + plan.chunks * chunkMs;

/** Kalan süre (ms): kalan parça × şimdiye kadarki ortalama parça süresi (parça yoksa varsayılan) */
export function remainingMs(totalChunks: number, chunksDone: number, chunkMsTotal: number): number {
  const avg = chunksDone > 0 ? chunkMsTotal / chunksDone : BACKWARD_CHUNK_MS;
  return Math.max(0, totalChunks - chunksDone) * avg;
}

/** Süre yazımı için sayı ve birim: 1,5 dakikaya kadar saniye (5'in katına yuvarlanır), sonrası dakika (yukarı yuvarlanır) */
export function durationParts(ms: number): { unit: 'second' | 'minute'; n: number } {
  if (ms < 90_000) return { unit: 'second', n: Math.max(5, Math.ceil(ms / 5000) * 5) };
  return { unit: 'minute', n: Math.ceil(ms / 60_000) };
}

/** İleri taramanın "güncel" sayıldığı süre (saniye): bu kadar eski imleç ya da bu kadar önce yapılmış denetim yeniden taranmaz (1213-A1.4.3) */
export const FRESH_SEC = 3600;

/**
 * "Uygula" planı (1213-A1.4.3): geriye planına (`backwardPlan`: aralık başı) ileri kısmı ekler. Geriye tamam olan bir ürün yalnız
 * imleci aralık sonunun (en geç şimdi) `FRESH_SEC`'inden daha geride kaldıysa ve bu oturumda az önce denetlenmediyse yeniden taranır.
 * Böylece aynı kural, ürün ve tarih için ikinci "Uygula" tarama başlatmaz.
 * Seçilen aralıkta işaretli boşluğu (`markedGap`) olan ürün de taranır (1229-A1.1); `gapWaits`: boşluk az önce denendi ve mumlar hâlâ eksikti.
 */
export function applyPlan(
  cursors: readonly ApiCursor[], symbols: readonly string[], forms: readonly HistoryForm[], rangeStart: number, rangeEnd: number, now: number,
  checked: (symbol: string) => boolean = () => false,
  gapWaits: (symbol: string, from: number) => boolean = () => false,
): BackwardPlan {
  const base = backwardPlan(cursors, symbols, forms, rangeStart, now);
  // Aralığın son mumunda açılan işlem (en uzun D1) mum kapanınca kaydedilir: geçmiş aralıkta imleç bir gün ileride olmalı (1213-A1.4.4.1)
  const until = Math.min(rangeEnd + DAY_SEC, now - FRESH_SEC);
  const stale = symbols.filter((symbol) => !base.needed.includes(symbol) && !checked(symbol)
    && forms.some((form) => (cursors.find((c) => c.symbol === symbol && c.form === form)?.scanned_to ?? -Infinity) < until));
  const gaps = new Map<string, Chunk>();
  for (const symbol of symbols) {
    const gap = markedGap(cursors, symbol, forms, { from: rangeStart, to: rangeEnd }, now);
    if (gap && !gapWaits(symbol, gap.from)) gaps.set(symbol, gap);
  }
  if (stale.length === 0 && gaps.size === 0) return base;
  const needed = symbols.filter((s) => base.needed.includes(s) || stale.includes(s) || gaps.has(s));
  const chunks = [...gaps.values()].reduce((n, gap) => n + chunkPlan(gap.from, gap.to).length, base.chunks);
  return { ...base, needed, chunks, done: base.done - (needed.length - base.needed.length) };
}

export type StripState = 'none' | 'running' | 'stopped' | 'done' | 'cached';

export interface StripInput {
  running: boolean;
  /** Bu seçim için son çalışma kullanıcı tarafından durduruldu */
  cancelled: boolean;
  /** Bu seçim için son çalışma bitti ve şerit "bitti"yi gösteriyor */
  justDone: boolean;
  /** Son "Uygula" taranacak bir şey bulmadı */
  cached: boolean;
}

/** Şeridin durumu (1213-A1.3.2: "henüz taranmadı" şeridi yok; uyarı ayrı bir satırdır, `plan.limit`) */
export function stripState(i: StripInput): StripState {
  if (i.running) return 'running';
  if (i.justDone) return 'done';
  if (i.cancelled) return 'stopped';
  return i.cached ? 'cached' : 'none';
}
