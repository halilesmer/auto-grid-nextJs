import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { addRecent, removeRecent } from '@/lib/formation/backtestFilter';

interface State {
  /** Hesap başına „daha önce seçilen“ ürünler, en çok 30 (yalnız bu tarayıcıda) */
  recent: Record<string, string[]>;
  add: (accountId: string, symbol: string) => void;
  remove: (accountId: string, symbol: string) => void;
}

export const useBacktestFormationStore = create<State>()(
  persist(
    (set) => ({
      recent: {},
      add: (accountId, symbol) => set((s) => ({ recent: { ...s.recent, [accountId]: addRecent(s.recent[accountId] ?? [], symbol) } })),
      remove: (accountId, symbol) => set((s) => ({ recent: { ...s.recent, [accountId]: removeRecent(s.recent[accountId] ?? [], symbol) } })),
    }),
    { name: 'grid-robot-bt-formation', storage: createJSONStorage(() => localStorage), version: 1 },
  ),
);
