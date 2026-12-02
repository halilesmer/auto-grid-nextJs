import { axiosInstance } from '@/lib/api';
import type { HistoryRecord } from '@/lib/formation/history';

/** Kayıt, worker'ın döndürdüğü biçimde (worker_python/src/api/formation_history.py, FRM-54) */
export type ApiTrade = HistoryRecord & { ended: boolean; updated_at: number };

export interface ApiCursor {
  symbol: string;
  form: string;
  rule_version: number;
  scanned_from: number;
  scanned_to: number;
  partial_from: number | null;
}

export interface ApiSet {
  set_key: string;
  settings: unknown;
  trade_count: number;
  ended_count: number;
  first_entry: number | null;
  last_end: number | null;
  scanned_from: number | null;
  oldest_scanned_to: number | null;
  newest_scanned_to: number | null;
  partial: boolean;
  created_at: number;
  last_used_at: number;
}

export interface SyncBody {
  set_key: string;
  settings: unknown;
  symbol: string;
  versions: Record<string, number>;
  scanned_from: number;
  scanned_to: number;
  complete_to: number;
  trades: HistoryRecord[];
}

const base = (accountId: string) => `/formation-history/${encodeURIComponent(accountId)}`;
/** Worker sayfa başına en çok 2000 kayıt verir */
const PAGE = 2000;

/** GET/POST /formation-history/{id}: hesaba bağlı formasyon geçmiş kaydı. Tarama tarayıcıda yapılır, worker yalnız saklar. */
export const formationHistoryApi = {
  async sets(accountId: string, signal?: AbortSignal): Promise<ApiSet[]> {
    const res = await axiosInstance.get<{ sets: ApiSet[] }>(`${base(accountId)}/sets`, { signal });
    return res.data.sets;
  },
  /** Kümenin bütün kayıtları (sayfalar birleştirilir) ve imleçleri */
  async trades(accountId: string, setKey: string, signal?: AbortSignal): Promise<{ trades: ApiTrade[]; cursors: ApiCursor[] }> {
    const trades: ApiTrade[] = [];
    let offset = 0;
    for (;;) {
      const res = await axiosInstance.get<{ trades: ApiTrade[]; next_offset: number | null; cursors: ApiCursor[] }>(base(accountId), { params: { set: setKey, limit: PAGE, offset }, signal });
      trades.push(...res.data.trades);
      if (res.data.next_offset === null) return { trades, cursors: res.data.cursors };
      offset = res.data.next_offset;
    }
  },
  async sync(accountId: string, body: SyncBody, signal?: AbortSignal): Promise<ApiCursor[]> {
    const res = await axiosInstance.post<{ cursors: ApiCursor[] }>(`${base(accountId)}/sync`, body, { signal });
    return res.data.cursors;
  },
};
