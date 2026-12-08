/**
 * Gespeicherte Einstellungen und gemerkter Stand des Formationsalarms (localStorage, ein Eintrag für alle Konten).
 * Ohne React-Bezug außer `subscribe`/`snapshot`/`serverSnapshot` für `useSyncExternalStore`.
 */
import type { AlarmMemory, AlarmRule } from './alarm';
import { parseLegacyRows, rowsValue, sameRows, type AlarmRows } from './alarmRows';
import { parseHistory, type HistoryEntry } from './alarmHistory';
import { ALARM_STORAGE_KEY, DEFAULT_PERSONAL, parsePersonal, personalValue, samePersonal, type AlarmPersonal, type AlarmPrefs } from './alarmPersonal';
import { alarmLabel, useUserPrefsStore } from '@/store/useUserPrefsStore';
import { useAlarmPrefsStore } from '@/store/useAlarmPrefsStore';

const STORAGE_KEY = ALARM_STORAGE_KEY;

export type { AlarmPrefs };

/**
 * Der Alarm-Stand besteht aus zwei Teilen: den Feldern des Benutzers im Worker (`active`, `prefs`, USR-15; `enabled`, `rules`,
 * `favoritesEnabled`, 1208-A1) und dem Stand dieses Geräts (localStorage). `snapshot()` liefert beide; `save()` verteilt sie.
 */
export interface Stored {
  /** Hauptschalter des Alarms: aus = keine Suche, keine Meldung; alle Auswahlen bleiben. (Benutzer, Worker) */
  active: boolean;
  /** Ereignisse, Formationen, Systemmeldung, Ton (Benutzer, Worker) */
  prefs: AlarmPrefs;
  /** Die Felder des Benutzers sind aus dem Worker gelesen: vorher sucht und meldet der Alarm nicht */
  personalLoaded: boolean;
  /** Schalter je Konto und Symbol: `${konto}|${symbol}` (Benutzer, Worker) */
  enabled: string[];
  /** Zeilen der Produkte mit eigenem Alarm: Stufen und Kanäle je `${konto}|${symbol}`. Ein Produkt in `enabled` ohne Eintrag erbt „Alle Favoriten“. (Benutzer, Worker) */
  rules: Record<string, AlarmRule>;
  /** Konten, für die alle Favoriten gemeldet werden (Benutzer, Worker) */
  favoritesEnabled: string[];
  memory: Record<string, AlarmMemory>;
  /** Meldungsverlauf je Konto, neueste zuerst; getrennt von `memory`. Fehlt in älteren Speicherständen. */
  history: Record<string, HistoryEntry[]>;
  /** Zuletzt gewähltes Konto: der Alarm sucht damit weiter, wenn nach dem Neuladen keins gewählt ist. Die Kontowahl der Seiten ändert es nie. */
  account: string | null;
}

/** Der Stand dieses Geräts (im Browser gespeichert) */
type LocalPart = Pick<Stored, 'memory' | 'history' | 'account'>;
/** Alter Eintrag: vor 1208-A1 standen auch die Zeilen im Browser */
type EntryPart = LocalPart & AlarmRows;

const LOCAL_DEFAULTS: EntryPart = { enabled: [], rules: {}, favoritesEnabled: [], memory: {}, history: {}, account: null };

export const DEFAULTS: Stored = { ...DEFAULT_PERSONAL, personalLoaded: false, ...LOCAL_DEFAULTS };

// `watch` fehlt in Ständen von vor FRM-51: erlaubt, `evaluateAlarm` nimmt dann den Stand der nächsten Suche still auf
const isSeen = (value: unknown): value is { valid: boolean; target: boolean; watch?: boolean } => {
  if (typeof value !== 'object' || value === null) return false;
  const x = value as { valid?: unknown; target?: unknown; watch?: unknown };
  return typeof x.valid === 'boolean' && typeof x.target === 'boolean' && (x.watch === undefined || typeof x.watch === 'boolean');
};

/** Gespeicherte Daten stammen aus dem Browser und können fehlen oder veraltet sein: alles wird geprüft, Fehlendes nimmt den Standard */
export function parseLocal(raw: string | null): EntryPart {
  if (!raw) return LOCAL_DEFAULTS;
  const data: Partial<Record<keyof Stored, unknown>> = JSON.parse(raw) ?? {};
  const memory: Stored['memory'] = {};
  for (const [scope, entries] of Object.entries((data.memory ?? {}) as Record<string, Record<string, unknown>>)) {
    memory[scope] = Object.fromEntries(Object.entries(entries).filter(([, seen]) => isSeen(seen))) as AlarmMemory;
  }
  const history: Stored['history'] = {};
  for (const [accountId, entries] of Object.entries((data.history ?? {}) as Record<string, unknown>)) {
    const valid = parseHistory(entries);
    if (valid.length > 0) history[accountId] = valid;
  }
  return {
    ...parseLegacyRows(data as Record<string, unknown>),
    memory,
    history,
    account: typeof data.account === 'string' && data.account !== '' ? data.account : null,
  };
}

/** Ganzer alter Eintrag (Stand des Geräts plus die früheren Felder des Benutzers); die Prüfungen laufen ohne Browser darüber */
export function parseStored(raw: string | null): Stored {
  const legacy = raw ? (JSON.parse(raw) as { active?: unknown; prefs?: unknown } | null) : null;
  const personal = parsePersonal({ active: legacy?.active, ...(typeof legacy?.prefs === 'object' && legacy.prefs ? legacy.prefs : {}) });
  return { ...personal, personalLoaded: false, ...parseLocal(raw) };
}

let local: LocalPart | null = null;
let merged: Stored | null = null;
let mergedFrom: { local: LocalPart; personal: AlarmPersonal; rows: AlarmRows; loaded: boolean } | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function readLocal(): LocalPart {
  if (local) return local;
  try {
    const { memory, history, account } = parseLocal(localStorage.getItem(STORAGE_KEY));
    local = { memory, history, account };
  } catch (error) {
    // Speicher gesperrt oder Inhalt kaputt: der Alarm läuft mit Standardwerten im Arbeitsspeicher weiter
    console.warn('formation alarm: stored settings unreadable', error);
    local = LOCAL_DEFAULTS;
  }
  return local;
}

/** Stand des Geräts und Felder des Benutzers zusammen; dieselbe Referenz, solange sich keiner der Teile ändert (useSyncExternalStore) */
export function snapshot(): Stored {
  const { personal, loaded, rows, rowsLoaded } = useAlarmPrefsStore.getState();
  const part = readLocal();
  const both = loaded && rowsLoaded;
  if (merged && mergedFrom && mergedFrom.local === part && mergedFrom.personal === personal && mergedFrom.rows === rows && mergedFrom.loaded === both) return merged;
  mergedFrom = { local: part, personal, rows, loaded: both };
  merged = { ...part, ...rows, active: personal.active, prefs: personal.prefs, personalLoaded: both };
  return merged;
}

/**
 * Speichert beide Teile: den Stand des Geräts im Browser, geänderte Felder des Benutzers im Worker (USR-15, 1208-A1).
 * Alte Felder des Benutzers im Browser-Eintrag bleiben bis zur Übernahme stehen (sie sind deren Quelle).
 */
export function save(next: Stored) {
  const part: LocalPart = { memory: next.memory, history: next.history, account: next.account };
  local = part;
  try {
    let old: Record<string, unknown> = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) old = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      // Kaputter Eintrag: er wird überschrieben und heilt sich so selbst
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...old, ...part }));
  } catch (error) {
    console.warn('formation alarm: settings not stored', error);
  }
  const personal: AlarmPersonal = { active: next.active, prefs: next.prefs };
  if (!samePersonal(personal, useAlarmPrefsStore.getState().personal)) {
    void useUserPrefsStore.getState().change('formation_alarm', personalValue(personal), alarmLabel, { silent: true });
  }
  const rows: AlarmRows = { enabled: next.enabled, rules: next.rules, favoritesEnabled: next.favoritesEnabled };
  if (!sameRows(rows, useAlarmPrefsStore.getState().rows)) {
    void useUserPrefsStore.getState().change('formation_alarm_rows', rowsValue(rows), alarmLabel, { silent: true });
  }
  notify();
}

export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const unsubscribeStore = useAlarmPrefsStore.subscribe(listener);
  return () => {
    listeners.delete(listener);
    unsubscribeStore();
  };
};
/** Ein anderer Tab hat gespeichert: der Arbeitsspeicher wird neu gelesen, damit dieser Tab ihn nicht überschreibt */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    local = null;
    notify();
  });
}

export const serverSnapshot = () => DEFAULTS;
