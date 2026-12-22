/**
 * Persönliche Felder des Formationsalarms (USR-15): gehören dem Benutzer und liegen im Worker (`user_prefs`, Schlüssel
 * `formation_alarm`). Produktzeilen und Favoriten-Schalter: `alarmRows.ts`. Gemerkter Stand und Verlauf bleiben im localStorage.
 * Ohne Store-Import, damit `useUserPrefsStore` und `alarmStore` ohne Kreis darauf zugreifen.
 */
import { SCAN_FORMATIONS } from './scan';
import { ALARM_TFS, ALL_TFS, NO_EVENTS, type AlarmEvent, type AlarmSettings, type AlarmTf } from './alarm';

export const ALARM_STORAGE_KEY = 'grid-robot-formation-alarm';

export interface AlarmPrefs extends AlarmSettings {
  /** Ereignisse, Systemmeldung und Ton sind die Zeile „Alle Favoriten“ der Matrix (Produktzeilen: `rules`, alarmRows.ts) */
  /** Browser-Meldung zusätzlich zur Karte im Fenster */
  system: boolean;
  sound: boolean;
  /** Telegram-Kanal der Zeile „Alle Favoriten“ (FRM-82); nur der Worker sendet */
  telegram: boolean;
  /** Zeiteinheiten der Zeile „Alle Favoriten“ (1215-A1) */
  tfs: Record<AlarmTf, boolean>;
}

export interface AlarmPersonal {
  /** Hauptschalter: aus = keine Suche, keine Meldung; alle Auswahlen bleiben */
  active: boolean;
  prefs: AlarmPrefs;
}

export const DEFAULT_PERSONAL: AlarmPersonal = {
  active: true,
  prefs: { events: { ...NO_EVENTS, valid: true, target: true }, forms: SCAN_FORMATIONS, system: false, sound: false, telegram: false, tfs: { ...ALL_TFS } },
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Wert aus dem Worker oder aus dem alten Speicher: alles wird geprüft, Fehlendes nimmt den Standard */
export function parsePersonal(v: unknown): AlarmPersonal {
  if (!isRecord(v)) return DEFAULT_PERSONAL;
  const events: Partial<Record<AlarmEvent, unknown>> = isRecord(v.events) ? v.events : {};
  return {
    active: v.active !== false,
    prefs: {
      // Ältere Werte kennen „Takip“, „Stop“ (FRM-85) und „İşlemdekiler“ (FRM-86) nicht: aus, damit das Update keine neuen Meldungen auslöst
      events: { watch: events.watch === true, valid: events.valid !== false, target: events.target !== false, stop: events.stop === true, myTp1: events.myTp1 === true, myTp2: events.myTp2 === true, myStop: events.myStop === true },
      forms: Array.isArray(v.forms) ? SCAN_FORMATIONS.filter((form) => (v.forms as unknown[]).includes(form)) : SCAN_FORMATIONS,
      system: v.system === true,
      sound: v.sound === true,
      // Fehlt das Feld (Wert von vor FRM-82), ist Telegram aus
      telegram: v.telegram === true,
      // Fehlt das Feld (Wert von vor 1215-A1), sind alle vier Zeiteinheiten an: das Update ändert nichts
      tfs: Object.fromEntries(ALARM_TFS.map((tf) => [tf, !isRecord(v.tfs) || v.tfs[tf] !== false])) as Record<AlarmTf, boolean>,
    },
  };
}

/** Der Wert für `PUT /me/prefs/formation_alarm` */
export const personalValue = (p: AlarmPersonal): Record<string, unknown> => ({
  active: p.active,
  events: { ...p.prefs.events },
  forms: [...p.prefs.forms],
  system: p.prefs.system,
  sound: p.prefs.sound,
  telegram: p.prefs.telegram,
  tfs: { ...p.prefs.tfs },
});

export const samePersonal = (a: AlarmPersonal, b: AlarmPersonal) => JSON.stringify(personalValue(a)) === JSON.stringify(personalValue(b));

/** Persönliche Felder aus dem alten Browser-Eintrag (Quelle der einmaligen Übernahme); null = nichts zu übernehmen */
export function readLegacyPersonal(): AlarmPersonal | null {
  try {
    const raw = localStorage.getItem(ALARM_STORAGE_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data) || (!('active' in data) && !('prefs' in data))) return null;
    return parsePersonal({ active: data.active, ...(isRecord(data.prefs) ? data.prefs : {}) });
  } catch {
    return null;
  }
}

/** Nach der Übernahme: die persönlichen Felder verschwinden aus dem Browser-Eintrag, die Konto-Felder bleiben */
export function stripLegacyPersonal(): void {
  try {
    const raw = localStorage.getItem(ALARM_STORAGE_KEY);
    if (!raw) return;
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) return;
    delete data.active;
    delete data.prefs;
    localStorage.setItem(ALARM_STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* gesperrter Speicher: die Übernahme wird beim nächsten Öffnen wiederholt, sie ist harmlos */
  }
}
