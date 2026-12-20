import { axiosInstance } from '@/lib/api';

/** `GET /me/formation-alarm/history` (worker_python/src/api/formation_alarm_history.py, FRM-84); die Einträge prüft `parseEntries` */
export interface AlarmHistoryReply {
  entries: unknown[];
  /** Höchste Nummer im Verlauf dieses Kontos (0 = nie ein Eintrag) */
  latest_id: number;
  limit: number;
  /** Der Alarm-Dienst des Workers läuft (`FORMATION_ALARM_WORKER`); aus = der Browser bekommt keine Meldungen */
  enabled: boolean;
}

export const alarmHistoryApi = {
  async get(account: string, since = 0, signal?: AbortSignal): Promise<AlarmHistoryReply> {
    return (await axiosInstance.get<AlarmHistoryReply>('/me/formation-alarm/history', { params: { account, since }, signal })).data;
  },
  async clear(account: string): Promise<void> {
    await axiosInstance.delete('/me/formation-alarm/history', { params: { account } });
  },
};
