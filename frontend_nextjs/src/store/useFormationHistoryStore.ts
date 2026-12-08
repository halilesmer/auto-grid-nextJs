import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { slimRow, type HistoryRow } from '@/lib/formation/historyView';
import type { ApiCursor, ApiSet } from '@/services/formationHistoryApi';

/** Tarayıcıda saklanan son kopya, küme başına (worker kapalıyken gösterilir) */
export interface HistoryCopy {
  rows: HistoryRow[];
  cursors: ApiCursor[];
  /** Kopyanın alındığı an (Date.now) */
  fetchedAt: number;
}

interface AccountCache {
  sets: ApiSet[];
  byKey: Record<string, HistoryCopy>;
}

/** Bağlantı durumu: worker'a ulaşıldı mı */
export type HistoryStatus = 'idle' | 'loading' | 'scanning' | 'ready' | 'unreachable';

interface State {
  /** Hesap başına son kopya (persist) */
  caches: Record<string, AccountCache>;
  /** Seçili küme anahtarı; null = şimdiki ayar */
  selectedKey: string | null;
  status: HistoryStatus;
  progress: { done: number; total: number } | null;
  /** Taraması hata veren ürünler */
  failed: string[];
  /** 1207-A3.3: senkronizasyonun açıldığı an (Date.now), `${hesap}|${küme}`; bundan önce okunan kopya eski sayılır. Saklanmaz. */
  activeSince: Record<string, number>;
  /** Açık senkronizasyon sayısı (Favoriler listesi ve Geçmiş penceresi aynı kümeyi açabilir); son kapanınca an silinir */
  activeCount: Record<string, number>;
  /** `true`: bir senkronizasyon açıldı (ilkse an yazılır); `false`: kapandı */
  setActive: (key: string, on: boolean) => void;
  setSets: (accountId: string, sets: ApiSet[]) => void;
  setCopy: (accountId: string, setKey: string, copy: HistoryCopy) => void;
  select: (key: string | null) => void;
  setStatus: (status: HistoryStatus) => void;
  setProgress: (progress: State['progress']) => void;
  setFailed: (symbols: string[]) => void;
}

/** Tarayıcı kopyası küme başına en çok bu kadar satır, hesap başına en çok bu kadar küme tutar (localStorage sınırı) */
export const COPY_ROWS_MAX = 1500;
export const COPY_SETS_MAX = 3;

const empty: AccountCache = { sets: [], byKey: {} };

export const useFormationHistoryStore = create<State>()(
  persist(
    (set) => ({
      caches: {},
      selectedKey: null,
      status: 'idle',
      progress: null,
      failed: [],
      activeSince: {},
      activeCount: {},
      setActive: (key, on) =>
        set((s) => {
          const count = Math.max(0, (s.activeCount[key] ?? 0) + (on ? 1 : -1));
          const activeCount = { ...s.activeCount, [key]: count };
          const activeSince = { ...s.activeSince };
          if (count === 0) delete activeSince[key];
          else if (activeSince[key] === undefined) activeSince[key] = Date.now();
          return { activeCount, activeSince };
        }),
      setSets: (accountId, sets) => set((s) => ({ caches: { ...s.caches, [accountId]: { ...(s.caches[accountId] ?? empty), sets } } })),
      setCopy: (accountId, setKey, copy) =>
        set((s) => {
          const cur = s.caches[accountId] ?? empty;
          const byKey = { ...cur.byKey, [setKey]: { ...copy, rows: copy.rows.map(slimRow).slice(0, COPY_ROWS_MAX) } };
          // En eski kopyalar düşer
          const keep = Object.entries(byKey).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt).slice(0, COPY_SETS_MAX);
          return { caches: { ...s.caches, [accountId]: { ...cur, byKey: Object.fromEntries(keep) } } };
        }),
      select: (selectedKey) => set({ selectedKey }),
      setStatus: (status) => set({ status }),
      setProgress: (progress) => set({ progress }),
      setFailed: (failed) => set({ failed }),
    }),
    { name: 'grid-robot-formation-history', storage: createJSONStorage(() => localStorage), partialize: (s) => ({ caches: s.caches }), version: 1 },
  ),
);
