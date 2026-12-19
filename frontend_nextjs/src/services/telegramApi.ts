import { axiosInstance } from '@/lib/api';
import type { AlarmTf } from '@/lib/formation/alarm';
import type { ScanFormation } from '@/lib/formation/scan';

/** /me/telegram: Telegram-Bindung des Benutzers (worker_python/src/api/telegram.py, FRM-82) */
export type TelegramState = 'not_configured' | 'not_linked' | 'linked' | 'blocked';

export interface TelegramInfo {
  state: TelegramState;
  configured: boolean;
  linked: boolean;
  blocked: boolean;
  bot_username: string | null;
  /** Sekunden (Unix) */
  linked_at: number | null;
  code_pending: boolean;
}

export interface TelegramLink {
  url: string;
  code: string;
  expires_in: number;
}

/** `GET /me/formation-alarm/entry/{id}`: ein Verlaufseintrag des Workers (der Link der Telegram-Schaltfläche) */
export interface AlarmEntry {
  id: number;
  account_id: string;
  key: string;
  symbol: string;
  form: ScanFormation;
  tf: AlarmTf;
  side: 'buy' | 'sell';
  at: number;
}

export const telegramApi = {
  async get(signal?: AbortSignal): Promise<TelegramInfo> {
    return (await axiosInstance.get<TelegramInfo>('/me/telegram', { signal })).data;
  },
  async link(): Promise<TelegramLink> {
    return (await axiosInstance.post<TelegramLink>('/me/telegram/link')).data;
  },
  async test(): Promise<void> {
    await axiosInstance.post('/me/telegram/test');
  },
  async unlink(): Promise<void> {
    await axiosInstance.delete('/me/telegram');
  },
  async entry(id: number, signal?: AbortSignal): Promise<AlarmEntry> {
    return (await axiosInstance.get<AlarmEntry>(`/me/formation-alarm/entry/${id}`, { signal })).data;
  },
};
