/**
 * Gespeicherte Einstellungen und gemerkter Stand des Formationsalarms (localStorage, ein Eintrag für alle Konten).
 * Ohne React-Bezug außer `subscribe`/`snapshot`/`serverSnapshot` für `useSyncExternalStore`.
 */
import type { AlarmRule } from './alarm';
import { parseLegacyRows, rowsValue, sameRows, type AlarmRows } from './alarmRows';
import { ALARM_STORAGE_KEY, DEFAULT_PERSONAL, parsePersonal, personalValue, samePersonal, type AlarmPersonal, type AlarmPrefs } from './alarmPersonal';
import { alarmLabel, useUserPrefsStore } from '@/store/useUserPrefsStore';
import { useAlarmPrefsStore } from '@/store/useAlarmPrefsStore';

const STORAGE_KEY = ALARM_STORAGE_KEY;

export type { AlarmPrefs };

/**
 * Der Alarm-Stand besteht aus zwei Teilen: den Feldern des Benutzers im Worker (`active`, `prefs`, USR-15; `enabled`, `rules`,
 * `favoritesEnabled`, 1208-A1) und dem Stand dieses Geräts (localStorage: nur das zuletzt gewählte Konto). `snapshot()` liefert beide; `save()` verteilt sie.
 * Seit FRM-84 vergleicht und merkt nur der Worker; gemerkter Stand und Verlauf liegen dort und nicht mehr im Browser.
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
  /** Zuletzt gewähltes Konto: der Alarm sucht damit weiter, wenn nach dem Neuladen keins gewählt ist. Die Kontowahl der Seiten ändert es nie. */
  account: string | null;
}

/** Der Stand dieses Geräts (im Browser gespeichert) */
type LocalPart = Pick<Stored, 'account'>;
/** Alter Eintrag: vor 1208-A1 standen auch die Zeilen im Browser */
type EntryPart = LocalPart & AlarmRows;

const LOCAL_DEFAULTS: EntryPart = { enabled: [], rules: {}, favoritesEnabled: [], account: null };

export const DEFAULTS: Stored = { ...DEFAULT_PERSONAL, personalLoaded: false, ...LOCAL_DEFAULTS };

/** Gespeicherte Daten stammen aus dem Browser und können fehlen oder veraltet sein: alles wird geprüft, Fehlendes nimmt den Standard */
export function parseLocal(raw: string | null): EntryPart {
  if (!raw) return LOCAL_DEFAULTS;
  const data: Partial<Record<keyof Stored, unknown>> = JSON.parse(raw) ?? {};
  return {
    ...parseLegacyRows(data as Record<string, unknown>),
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

/** Felder des Browser-Alarms bis FRM-84: gemerkter Stand und Verlauf. Sie werden einmal gelöscht (der Worker führt beides). */
const OBSOLETE_FIELDS = ['memory', 'history'] as const;

/** Entfernt die alten Felder aus dem Eintrag, falls vorhanden; gibt zurück, ob etwas gelöscht wurde */
export function purgeObsoleteFields(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object' || !OBSOLETE_FIELDS.some((field) => field in data)) return false;
    for (const field of OBSOLETE_FIELDS) delete data[field];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

function readLocal(): LocalPart {
  if (local) return local;
  try {
    purgeObsoleteFields();
    const { account } = parseLocal(localStorage.getItem(STORAGE_KEY));
    local = { account };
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
  const part: LocalPart = { account: next.account };
  local = part;
  try {
    let old: Record<string, unknown> = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) old = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      // Kaputter Eintrag: er wird überschrieben und heilt sich so selbst
    }
    for (const field of OBSOLETE_FIELDS) delete old[field];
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
