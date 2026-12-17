import { axiosInstance } from '@/lib/api';
import type { EnteredMark, EnteredSource } from '@/lib/formation/enteredTrade';
import type { HistoryRecord } from '@/lib/formation/history';

export type MarkBody =
  | { kind: 'order'; state: 'entered'; source: EnteredSource; marked_at: number; order_key: string; symbol: string; form: string; tf: string; side: string; order_price: number }
  | { kind: 'trade'; state: 'entered' | 'declined'; source: EnteredSource; marked_at: number; trade: HistoryRecord };

export interface StatusBody {
  key: string;
  status: HistoryRecord['status'];
  big_open: boolean;
  reentry_open: boolean;
  end_time: number | null;
  stop_by: 'close' | 'wick' | null;
  result_r: number | null;
  result_pips: number | null;
  checked_to: number;
}

const BASE = '/me/entered-trades';

/** /me/entered-trades: "İşleme girdim" işaretleri, kullanıcıya bağlı (worker_python/src/api/entered_trades.py, FRM-77) */
export const enteredTradesApi = {
  async list(scope: 'list' | 'all' = 'list', signal?: AbortSignal): Promise<EnteredMark[]> {
    const res = await axiosInstance.get<{ marks: EnteredMark[] }>(BASE, { params: { scope }, signal });
    return res.data.marks;
  },
  async put(body: MarkBody): Promise<EnteredMark> {
    return (await axiosInstance.post<{ mark: EnteredMark }>(BASE, body)).data.mark;
  },
  async fill(body: { order_key: string; trade: HistoryRecord; filled_at: number }): Promise<EnteredMark> {
    return (await axiosInstance.post<{ mark: EnteredMark }>(`${BASE}/fill`, body)).data.mark;
  },
  async orderPrice(key: string, price: number): Promise<EnteredMark> {
    return (await axiosInstance.post<{ mark: EnteredMark }>(`${BASE}/order-price`, { key, price })).data.mark;
  },
  async status(items: StatusBody[]): Promise<void> {
    await axiosInstance.post(`${BASE}/status`, { items });
  },
  async keepPrice(key: string, price: number): Promise<EnteredMark> {
    return (await axiosInstance.post<{ mark: EnteredMark }>(`${BASE}/keep-price`, { key, price })).data.mark;
  },
  async exit(body: { key: string; price: number; time: number; result_pips: number | null }): Promise<EnteredMark> {
    return (await axiosInstance.post<{ mark: EnteredMark }>(`${BASE}/exit`, body)).data.mark;
  },
  async unfill(key: string): Promise<void> {
    await axiosInstance.post(`${BASE}/unfill`, { key });
  },
  async remove(key: string): Promise<void> {
    await axiosInstance.delete(BASE, { params: { key } });
  },
  async clear(): Promise<void> {
    await axiosInstance.post(`${BASE}/clear`);
  },
};
