/**
 * Meldungsverlauf des Formationsalarms: jeder gemeldete Treffer ein Eintrag, je Konto, neueste zuerst.
 * Seit FRM-84 führt der Worker den Verlauf (die letzten 100 Einträge je Benutzer und Konto, 1219-A1.11); der Browser liest ihn nur.
 * Reine Funktionen ohne React und ohne Speicher.
 */
import { SCAN_FORMATIONS, type ScanFormation } from './scan';
import { ALARM_EVENTS, type AlarmChannels, type AlarmEvent, type AlarmNotice } from './alarm';
import type { Side } from './types';

/** Höchstzahl Einträge je Konto (wie im Worker); ältere fallen heraus */
export const HISTORY_LIMIT = 100;

/** Wie die Meldung auf den Schirm kam: einzeln, als Sammelmeldung eines Durchlaufs oder „Seit dem letzten Öffnen“ */
export type HistoryBatch = 'single' | 'many' | 'since';

export interface HistoryEntry {
  id: string;
  /** Nummer des Eintrags im Worker; wächst mit jeder Meldung und bleibt nach dem Löschen des Verlaufs gültig */
  serial: number;
  /** Zeitpunkt der Meldung, Millisekunden seit 1970 */
  at: number;
  /** Trefferschlüssel (alarm.ts `hitKey`) */
  key: string;
  symbol: string;
  form: ScanFormation;
  tf: AlarmNotice['tf'];
  side: Side;
  events: AlarmEvent[];
  batch: HistoryBatch;
  /** Kanäle der Zeile, die den Treffer meldete (Karte, System, Ton, Telegram) */
  channels: AlarmChannels;
}

const BATCHES: readonly HistoryBatch[] = ['single', 'many', 'since'];

/** Ein Eintrag aus dem Worker (Verlaufsroute oder WebSocket-Nachricht); ungültige Einträge ergeben `null` */
export function parseEntry(value: unknown): { accountId: string; entry: HistoryEntry } | null {
  if (typeof value !== 'object' || value === null) return null;
  const x = value as Record<string, unknown>;
  const channels = (typeof x.channels === 'object' && x.channels !== null ? x.channels : {}) as Record<string, unknown>;
  if (
    !Number.isSafeInteger(x.id) ||
    typeof x.account_id !== 'string' ||
    typeof x.at !== 'number' ||
    typeof x.key !== 'string' ||
    typeof x.symbol !== 'string' ||
    typeof x.tf !== 'string' ||
    !SCAN_FORMATIONS.includes(x.form as ScanFormation) ||
    (x.side !== 'buy' && x.side !== 'sell') ||
    !BATCHES.includes(x.batch as HistoryBatch) ||
    !Array.isArray(x.events) ||
    x.events.length === 0 ||
    !x.events.every((event) => ALARM_EVENTS.includes(event as AlarmEvent))
  ) {
    return null;
  }
  return {
    accountId: x.account_id,
    entry: {
      id: String(x.id),
      serial: x.id as number,
      at: x.at,
      key: x.key,
      symbol: x.symbol,
      form: x.form as ScanFormation,
      tf: x.tf as AlarmNotice['tf'],
      side: x.side,
      events: x.events as AlarmEvent[],
      batch: x.batch as HistoryBatch,
      channels: { system: channels.system === true, sound: channels.sound === true, telegram: channels.telegram === true },
    },
  };
}

/** Eine Liste aus dem Worker: gültige Einträge, neueste zuerst (nach Nummer), höchstens `HISTORY_LIMIT` */
export function parseEntries(value: unknown): { accountId: string; entry: HistoryEntry }[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(parseEntry)
    .filter((x): x is { accountId: string; entry: HistoryEntry } => x !== null)
    .sort((a, b) => b.entry.serial - a.entry.serial)
    .slice(0, HISTORY_LIMIT);
}

/** Neue Einträge kommen nach vorn; schon bekannte Nummern werden nicht doppelt aufgenommen, über der Grenze fallen die ältesten hinten heraus */
export function mergeHistory(history: readonly HistoryEntry[], entries: readonly HistoryEntry[]): HistoryEntry[] {
  const known = new Set(history.map((x) => x.serial));
  const fresh = entries.filter((x) => !known.has(x.serial));
  return [...fresh, ...history].sort((a, b) => b.serial - a.serial).slice(0, HISTORY_LIMIT);
}

/** Der Eintrag als Meldung für Karte, Systemmeldung und Ton (`alarmNotify.announce`) */
export function noticeOf(entry: HistoryEntry): AlarmNotice {
  return { key: entry.key, symbol: entry.symbol, form: entry.form, tf: entry.tf, side: entry.side, events: entry.events, channels: entry.channels };
}
