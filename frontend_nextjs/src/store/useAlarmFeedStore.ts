import { create } from 'zustand';
import { mergeHistory, parseEntries, type HistoryEntry } from '@/lib/formation/alarmHistory';
import { alarmHistoryApi } from '@/services/alarmHistoryApi';

interface AlarmFeedState {
  /** Verlauf je Konto aus dem Worker, neueste zuerst (nur Konten, die schon gelesen wurden) */
  entries: Record<string, HistoryEntry[]>;
  /** Die WebSocket-Verbindung steht (Meldungen kommen sofort); sonst fragt der Browser den Verlauf in Abständen ab */
  wsConnected: boolean;
  /** Läuft der Alarm-Dienst im Worker? `null` = noch nicht gelesen (FRM-84: aus = keine Meldungen im Browser) */
  workerEnabled: boolean | null;
  setWsConnected: (on: boolean) => void;
  /** Liest den Verlauf eines Kontos; `since` > 0 liefert nur neuere Einträge und mischt sie ein. Gibt die neuen Einträge und die höchste Nummer zurück, bei Fehler `null` */
  read: (accountId: string, since?: number) => Promise<{ fresh: HistoryEntry[]; latestId: number } | null>;
  /** Neue Einträge aus einer WebSocket-Nachricht */
  receive: (accountId: string, entries: HistoryEntry[]) => void;
  /** Leert den Verlauf im Speicher (nach dem Löschen oder einer Nachricht eines anderen Geräts) */
  clearLocal: (accountId: string) => void;
  /** Löscht den Verlauf im Worker; die anderen Geräte erfahren es über den WebSocket */
  clear: (accountId: string) => Promise<void>;
}

export const useAlarmFeedStore = create<AlarmFeedState>()((set, get) => ({
  entries: {},
  wsConnected: false,
  workerEnabled: null,
  setWsConnected: (on) => set({ wsConnected: on }),
  async read(accountId, since = 0) {
    try {
      const reply = await alarmHistoryApi.get(accountId, since);
      const fresh = parseEntries(reply.entries).map((x) => x.entry);
      set((s) => {
        const workerEnabled = reply.enabled !== false;
        // Eine Teilabfrage (`since` > 0) ergänzt nur einen schon vollständig gelesenen Verlauf; sonst bliebe ein unvollständiger Verlauf stehen
        if (since > 0 && !(accountId in s.entries)) return { workerEnabled };
        return { workerEnabled, entries: { ...s.entries, [accountId]: mergeHistory(since > 0 ? s.entries[accountId] : [], fresh) } };
      });
      return { fresh, latestId: reply.latest_id };
    } catch {
      return null;
    }
  },
  receive(accountId, entries) {
    // Ein Konto, dessen Verlauf noch nicht gelesen wurde, wird beim Öffnen des Menüs vollständig gelesen
    if (!(accountId in get().entries)) return;
    set((s) => ({ entries: { ...s.entries, [accountId]: mergeHistory(s.entries[accountId] ?? [], entries) } }));
  },
  clearLocal: (accountId) => set((s) => ({ entries: { ...s.entries, [accountId]: [] } })),
  async clear(accountId) {
    await alarmHistoryApi.clear(accountId);
    get().clearLocal(accountId);
  },
}));
