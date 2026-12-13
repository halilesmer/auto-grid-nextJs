import { create } from 'zustand';
import type { BtSaved } from '@/lib/formation/btSaved';

/** Kayıtlı backtest süzgeçlerinin tarayıcıdaki kopyası; asıl kaynak worker (`useUserPrefsStore`, anahtar `bt_formation_filters`) */
export const useBacktestFiltersStore = create<{ byAccount: Record<string, BtSaved> }>()(() => ({ byAccount: {} }));
