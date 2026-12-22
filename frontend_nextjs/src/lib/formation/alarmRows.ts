/**
 * Produktzeilen und Favoriten-Schalter des Formationsalarms (1208-A1): gehören dem Benutzer und liegen im Worker
 * (`user_prefs`, Schlüssel `formation_alarm_rows`). Gemerkter Stand, Verlauf und Konto bleiben im localStorage.
 * Ohne Store-Import, damit `useUserPrefsStore` und `alarmStore` ohne Kreis darauf zugreifen.
 *
 * Wert im Worker je Konto: `{ fav?: true, rows?: { <Produkt>: <Bitmaske> } }`. Eine Zeile als Zahl statt als Objekt braucht
 * etwa 14 statt 140 Byte: die allgemeine Grenze von 8 KB je Wert reicht so für mehrere hundert Zeilen.
 */
import { ALARM_TFS, ALL_TFS, MY_EVENTS, NO_EVENTS, type AlarmRule } from './alarm';
import { getField, parseRule, setField, type AlarmField } from './alarmScope';
import { ALARM_STORAGE_KEY } from './alarmPersonal';

export const ALARM_ROWS_BACKUP_KEY = 'grid-robot-formation-alarm-rows-backup';
/** Besitzer der alten Zeilen, sobald ein anderer Benutzer diesen Browser benutzt */
const ALARM_ROWS_OWNER_KEY = 'grid-robot-formation-alarm-rows-owner';

/**
 * Gehören die alten Zeilen einem anderen Benutzer? `browserOwner` = Besitzer des Browser-Speichers vor diesem Laden. Er wird beim
 * Laden überschrieben, darum merken sich die Zeilen ihren Besitzer selbst; sie bleiben liegen, bis er wieder da ist.
 */
export function legacyRowsAreForeign(userId: string | null, browserOwner: string | null): boolean {
  try {
    const owner = localStorage.getItem(ALARM_ROWS_OWNER_KEY) ?? browserOwner;
    if (owner === null || userId === null || owner === userId) return false;
    localStorage.setItem(ALARM_ROWS_OWNER_KEY, owner);
    return true;
  } catch {
    return false;
  }
}

export interface AlarmRows {
  /** Produkte mit eigener Zeile: `${konto}|${produkt}` */
  enabled: string[];
  /** Stufen und Kanäle je `${konto}|${produkt}` */
  rules: Record<string, AlarmRule>;
  /** Konten, für die alle Favoriten gemeldet werden */
  favoritesEnabled: string[];
}

export const DEFAULT_ROWS: AlarmRows = { enabled: [], rules: {}, favoritesEnabled: [] };

/**
 * Bit n der Maske = Feld n. Gespeichertes Format: die Reihenfolge bleibt, auch wenn die Matrix ihre Spalten umstellt.
 * Bit 0–4: Stufen und Kanäle, gesetzt = an. Bit 5–8 (1215-A1): M15, H1, H4, D1, gesetzt = AUS. So lesen alte Werte (0–31)
 * alle vier Zeiteinheiten als an. Bit 9 (FRM-82): Telegram, gesetzt = an; alte Werte (< 512) lesen es als aus.
 * Bit 10 (FRM-85): Stufe „Stop“, gesetzt = an; alte Werte (< 1024) lesen sie als aus.
 * Bit 11–13 (FRM-86): „İşlemdekiler“ TP1, TP2, Stop, gesetzt = an; alte Werte (< 2048) lesen sie als aus.
 */
const BITS: readonly AlarmField[] = ['watch', 'valid', 'target', 'system', 'sound'];
const TF_BIT_OFFSET = BITS.length;
const TELEGRAM_BIT = TF_BIT_OFFSET + ALARM_TFS.length;
const STOP_BIT = TELEGRAM_BIT + 1;
const MY_BIT_OFFSET = STOP_BIT + 1;
const NO_RULE: AlarmRule = { events: { ...NO_EVENTS }, system: false, sound: false, telegram: false, tfs: { ...ALL_TFS } };

const toMask = (rule: AlarmRule) => {
  const stages = BITS.reduce((mask, field, i) => (getField(rule, field) ? mask | (1 << i) : mask), 0);
  const withTfs = ALARM_TFS.reduce((mask, tf, i) => (rule.tfs[tf] ? mask : mask | (1 << (TF_BIT_OFFSET + i))), stages);
  const mine = MY_EVENTS.reduce((mask, event, i) => (rule.events[event] ? mask | (1 << (MY_BIT_OFFSET + i)) : mask), 0);
  return withTfs | (rule.telegram ? 1 << TELEGRAM_BIT : 0) | (rule.events.stop ? 1 << STOP_BIT : 0) | mine;
};
const fromMask = (mask: number) => {
  const stages = BITS.reduce((rule, field, i) => setField(rule, field, (mask & (1 << i)) !== 0), NO_RULE);
  const withTfs = ALARM_TFS.reduce((rule, tf, i) => setField(rule, tf, (mask & (1 << (TF_BIT_OFFSET + i))) === 0), stages);
  const mine = MY_EVENTS.reduce((rule, event, i) => setField(rule, event, (mask & (1 << (MY_BIT_OFFSET + i))) !== 0), withTfs);
  return { ...mine, events: { ...mine.events, stop: (mask & (1 << STOP_BIT)) !== 0 }, telegram: (mask & (1 << TELEGRAM_BIT)) !== 0 };
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

interface AccountValue {
  fav?: true;
  rows?: Record<string, number>;
}

/** Der Wert für `PUT /me/prefs/formation_alarm_rows` */
export function rowsValue(rows: AlarmRows): Record<string, unknown> {
  const accounts = new Map<string, AccountValue>();
  const account = (id: string) => {
    const found = accounts.get(id) ?? {};
    accounts.set(id, found);
    return found;
  };
  for (const id of rows.favoritesEnabled) account(id).fav = true;
  for (const scope of rows.enabled) {
    const cut = scope.indexOf('|');
    const rule = rows.rules[scope];
    if (cut < 1 || !rule) continue;
    (account(scope.slice(0, cut)).rows ??= {})[scope.slice(cut + 1)] = toMask(rule);
  }
  return Object.fromEntries(accounts);
}

/** Wert aus dem Worker: alles wird geprüft, Ungültiges fällt weg */
export function parseRows(value: unknown): AlarmRows {
  const result: AlarmRows = { enabled: [], rules: {}, favoritesEnabled: [] };
  if (!isRecord(value)) return result;
  for (const [id, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue;
    if (entry.fav === true) result.favoritesEnabled.push(id);
    for (const [symbol, mask] of Object.entries(isRecord(entry.rows) ? entry.rows : {})) {
      if (typeof mask !== 'number' || !Number.isInteger(mask)) continue;
      const scope = `${id}|${symbol}`;
      result.enabled.push(scope);
      result.rules[scope] = fromMask(mask);
    }
  }
  return result;
}

export const sameRows = (a: AlarmRows, b: AlarmRows) => JSON.stringify(rowsValue(a)) === JSON.stringify(rowsValue(b));

/** Die Felder des alten Browser-Eintrags (vor 1208-A1), geprüft; Fehlendes ist leer */
export function parseLegacyRows(data: Record<string, unknown>): AlarmRows {
  const rules: AlarmRows['rules'] = {};
  for (const [scope, value] of Object.entries(isRecord(data.rules) ? data.rules : {})) {
    const rule = parseRule(value);
    if (rule) rules[scope] = rule;
  }
  return { enabled: strings(data.enabled), rules, favoritesEnabled: strings(data.favoritesEnabled) };
}

/**
 * Zeilen aus dem alten Browser-Eintrag (Quelle der einmaligen Übernahme); null = nichts zu übernehmen. Ein leerer Eintrag
 * zählt nicht, damit ein leeres Gerät im Worker nichts anlegt. Eine Zeile ohne Regel (Stand von vor der Matrix) erbt `inherited`.
 */
export function readLegacyRows(inherited: AlarmRule): AlarmRows | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(ALARM_STORAGE_KEY) ?? 'null');
    if (!isRecord(data)) return null;
    const rows = parseLegacyRows(data);
    if (rows.enabled.length === 0 && rows.favoritesEnabled.length === 0) return null;
    return { ...rows, rules: Object.fromEntries(rows.enabled.map((scope) => [scope, rows.rules[scope] ?? inherited])) };
  } catch {
    return null;
  }
}

/** Entfernt die alten Zeilen aus dem Browser-Eintrag. `backup`: der Worker hat andere Zeilen, diese werden vorher einmal gesichert. */
export function retireLegacyRows(backup: AlarmRows | null = null): void {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(ALARM_STORAGE_KEY) ?? 'null');
    if (!isRecord(data) || !('enabled' in data || 'rules' in data || 'favoritesEnabled' in data)) return;
    if (backup && !localStorage.getItem(ALARM_ROWS_BACKUP_KEY)) localStorage.setItem(ALARM_ROWS_BACKUP_KEY, JSON.stringify(rowsValue(backup)));
    delete data.enabled;
    delete data.rules;
    delete data.favoritesEnabled;
    localStorage.setItem(ALARM_STORAGE_KEY, JSON.stringify(data));
    localStorage.removeItem(ALARM_ROWS_OWNER_KEY);
  } catch {
    /* gesperrter Speicher: beim nächsten Öffnen erneut */
  }
}
