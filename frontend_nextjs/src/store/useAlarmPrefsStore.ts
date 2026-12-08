import { create } from 'zustand';
import { DEFAULT_PERSONAL, readLegacyPersonal, type AlarmPersonal } from '@/lib/formation/alarmPersonal';
import { DEFAULT_ROWS, readLegacyRows, type AlarmRows } from '@/lib/formation/alarmRows';
import { favoritesRule } from '@/lib/formation/alarmScope';

interface AlarmPrefsState {
  personal: AlarmPersonal;
  /** Der Wert des Benutzers ist aus dem Worker gelesen (oder übernommen): vorher sucht und meldet der Alarm nicht */
  loaded: boolean;
  rows: AlarmRows;
  /** Wie `loaded`, für die Zeilen (1208-A1) */
  rowsLoaded: boolean;
}

// Vor dem Laden zeigt die Anzeige den alten Browser-Wert (falls noch da), damit sie nicht aufblitzt
const initialPersonal = typeof window === 'undefined' ? DEFAULT_PERSONAL : (readLegacyPersonal() ?? DEFAULT_PERSONAL);
const initialRows = typeof window === 'undefined' ? DEFAULT_ROWS : (readLegacyRows(favoritesRule(initialPersonal.prefs)) ?? DEFAULT_ROWS);

/** Alarm-Felder des Benutzers (worker `formation_alarm`, USR-15, und `formation_alarm_rows`). `alarmStore.snapshot()` mischt sie mit den Feldern des Geräts. */
export const useAlarmPrefsStore = create<AlarmPrefsState>()(() => ({
  personal: initialPersonal,
  loaded: false,
  rows: initialRows,
  rowsLoaded: false,
}));
