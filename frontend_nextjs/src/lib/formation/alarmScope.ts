/**
 * Zeilen der Alarm-Matrix (1202-A3): „Alle Favoriten“ und je Produkt eine eigene Zeile. Reine Funktionen ohne React und Speicher.
 * Die Zeile „Alle Favoriten“ ist `prefs` (Ereignisse, Systemmeldung, Ton; Worker). Die Produktzeilen liegen je Konto im Worker (`rules`, alarmRows.ts).
 */
import { ALARM_EVENTS, ALARM_TFS, ALL_TFS, MY_EVENTS, type AlarmEvent, type AlarmRule, type AlarmTf } from './alarm';
import type { AlarmPrefs } from './alarmPersonal';

export const FAVORITES_ROW = 'favorites';

/** Die Spalten der Matrix in ihrer Reihenfolge: vier Stufen, die drei Spalten „İşlemdekiler“ (FRM-86), dann drei Kanäle: Ses, Tarayıcı, Telegram (1222-A2: Tarayıcı steht neben Telegram) */
export const RULE_FIELDS = ['watch', 'valid', 'target', 'stop', 'myTp1', 'myTp2', 'myStop', 'sound', 'system', 'telegram'] as const;
export type RuleField = (typeof RULE_FIELDS)[number];

/** Die Zeiteinheiten-Spalten (1215-A1): hinter den Kanälen; „Hepsi“ (`RULE_FIELDS`) berührt sie nie */
export const TF_FIELDS = ALARM_TFS;
export type AlarmField = RuleField | AlarmTf;
export const isTfField = (field: AlarmField): field is AlarmTf => (ALARM_TFS as readonly string[]).includes(field);

export const favoritesRule = (prefs: AlarmPrefs): AlarmRule => ({ events: { ...prefs.events }, system: prefs.system, sound: prefs.sound, telegram: prefs.telegram, tfs: { ...prefs.tfs } });

/** Meldet die Zeile eigene Handel (FRM-86)? */
export const reportsMine = (rule: AlarmRule): boolean => MY_EVENTS.some((e) => rule.events[e]);

/** Keine Zeiteinheit gewählt: die Zeile meldet nichts (Hinweis „· bildirmez“). „İşlemdekiler“ fragt nicht nach der Zeiteinheit und meldet weiter */
export const reportsNothing = (rule: AlarmRule): boolean => ALARM_TFS.every((tf) => !rule.tfs[tf]) && !reportsMine(rule);

export function getField(rule: AlarmRule, field: AlarmField): boolean {
  if (isTfField(field)) return rule.tfs[field];
  return field === 'system' || field === 'sound' || field === 'telegram' ? rule[field] : rule.events[field];
}

export function setField(rule: AlarmRule, field: AlarmField, on: boolean): AlarmRule {
  if (isTfField(field)) return { ...rule, tfs: { ...rule.tfs, [field]: on } };
  return field === 'system' || field === 'sound' || field === 'telegram' ? { ...rule, [field]: on } : { ...rule, events: { ...rule.events, [field]: on } };
}

/** Die Stufe „Hepsi“: alle zehn Felder gesetzt, keins gesetzt oder ein Teil (mixed) */
export type AllState = 'all' | 'none' | 'mixed';

export function allState(rules: readonly AlarmRule[], locked: readonly RuleField[] = []): AllState {
  const values = rules.flatMap((rule) => RULE_FIELDS.filter((f) => !locked.includes(f)).map((f) => getField(rule, f)));
  if (values.length === 0 || values.every((v) => !v)) return 'none';
  return values.every((v) => v) ? 'all' : 'mixed';
}

/** „Hepsi“ setzt alle Felder; gesperrte Felder (Systemmeldung ohne Erlaubnis des Browsers, Telegram ohne verbundenen Chat) bleiben, wie sie sind */
export function setAll(rule: AlarmRule, on: boolean, locked: readonly RuleField[] = []): AlarmRule {
  return RULE_FIELDS.filter((f) => !locked.includes(f)).reduce((next, f) => setField(next, f, on), rule);
}

export const isAlarmEvent = (value: unknown): value is AlarmEvent => ALARM_EVENTS.includes(value as AlarmEvent);

/** Gespeicherte Produktzeile aus dem alten Browser-Eintrag: Fehlendes ist aus */
export function parseRule(value: unknown): AlarmRule | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as { events?: Record<string, unknown>; system?: unknown; sound?: unknown; telegram?: unknown };
  const events = typeof v.events === 'object' && v.events !== null ? v.events : {};
  // Alte Einträge kennen keine Zeiteinheiten: alle vier an (1215-A1)
  return { events: Object.fromEntries(ALARM_EVENTS.map((e) => [e, events[e] === true])) as Record<AlarmEvent, boolean>, system: v.system === true, sound: v.sound === true, telegram: v.telegram === true, tfs: { ...ALL_TFS } };
}

export interface RuleSources {
  accountId: string;
  /** Produkte mit eigener Zeile (Schlüssel `${konto}|${produkt}` aus `enabled`) */
  own: readonly string[];
  /** Eigene Zeilen je Schlüssel `${konto}|${produkt}`; ein Produkt in `own` ohne Eintrag erbt die Zeile „Alle Favoriten“ */
  rules: Readonly<Record<string, AlarmRule>>;
  favoritesEnabled: boolean;
  favoriteSymbols: ReadonlySet<string>;
  prefs: AlarmPrefs;
}

/**
 * Die Regel, die für ein Produkt gilt (Entwurf M12): hat das Produkt eine eigene Zeile, gilt nur sie, auch wenn es Favorit ist; sonst, bei
 * eingeschaltetem „Alle Favoriten“, die Zeile der Favoriten; sonst keine. Dieselbe Formation wird so nie von zwei Zeilen gemeldet.
 */
export function effectiveRule(symbol: string, src: RuleSources): AlarmRule | null {
  const scope = `${src.accountId}|${symbol}`;
  if (src.own.includes(scope)) return src.rules[scope] ?? favoritesRule(src.prefs);
  if (src.favoritesEnabled && src.favoriteSymbols.has(symbol)) return favoritesRule(src.prefs);
  return null;
}
