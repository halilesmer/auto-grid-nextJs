/**
 * Geriye tarama şeridinin saf mantığı (1208-B1 adım 4, 2b, BKT-37; karar 1209-B9.1 = A): seçili tarih aralığının taranmamış kısmı, parça sayısı,
 * tahmini süre ve kalan süre. Arayüz ve ağ yok; motor `backwardScan.ts`.
 */
import { DAY_SEC } from '@/lib/serverTime';
import { BACKWARD_MAX_DAYS, backwardWindow, chunkPlan } from './backwardScan';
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

export type StripState = 'none' | 'missing' | 'running' | 'stopped' | 'done';

export interface StripInput {
  /** İleri tarama bitti ve imleçler okundu */
  ready: boolean;
  running: boolean;
  /** Bu seçim için son çalışma kullanıcı tarafından durduruldu */
  cancelled: boolean;
  /** Bu seçim için son çalışma bitti ve şerit "bitti"yi gösteriyor */
  justDone: boolean;
  plan: BackwardPlan;
}

/** Şeridin durumu (tasarım: 1 eksik aralık, 2 taranıyor, 3 durduruldu, 5 bitti; 4 uyarı ayrı bir satırdır, `plan.limit`) */
export function stripState(i: StripInput): StripState {
  if (i.running) return 'running';
  if (i.justDone) return 'done';
  if (!i.ready || i.plan.missing === null) return 'none';
  return i.cancelled || i.plan.done > 0 ? 'stopped' : 'missing';
}
