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

/** Eingeladene Empfänger (worker_python/src/api/telegram.py, FRM-95); Zeiten in Unix-Sekunden */
export type GuestState = 'active' | 'paused' | 'unreachable' | 'left';

export interface GuestPerson {
  id: number;
  /** Telegram-Name; kann leer sein */
  name: string;
  state: GuestState;
  since: number;
  updated_at: number;
}

export interface GuestInvite {
  id: number;
  created_at: number;
  expires_at: number;
}

export interface Guests {
  sender_name: string | null;
  limit: number;
  /** belegte Plätze: Personen außer „ausgetreten“ und offene Einladungen */
  used: number;
  persons: GuestPerson[];
  invites: GuestInvite[];
}

/** Die Adresse steht nur in dieser Antwort: der Worker hält nur ihren Hash */
export interface NewInvite extends GuestInvite {
  url: string;
}

export const telegramApi = {
  async guests(): Promise<Guests> {
    return (await axiosInstance.get<Guests>('/me/telegram/recipients')).data;
  },
  async invite(senderName?: string): Promise<NewInvite> {
    return (await axiosInstance.post<NewInvite>('/me/telegram/invites', senderName === undefined ? {} : { sender_name: senderName })).data;
  },
  async cancelInvite(id: number): Promise<void> {
    await axiosInstance.delete(`/me/telegram/invites/${id}`);
  },
  async setSenderName(senderName: string): Promise<void> {
    await axiosInstance.put('/me/telegram/sender-name', { sender_name: senderName });
  },
  async setPaused(id: number, paused: boolean): Promise<void> {
    await axiosInstance.post(`/me/telegram/recipients/${id}/${paused ? 'pause' : 'resume'}`);
  },
  async removeGuest(id: number): Promise<void> {
    await axiosInstance.delete(`/me/telegram/recipients/${id}`);
  },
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
