/**
 * Meldungen des Formationsalarms kommen vom Worker (FRM-84, plan 1219-A1 Phase 4): der Worker vergleicht und merkt, der Browser zeigt.
 * - Live: WebSocket-Nachricht `formation_alarm` (`handleAlarmSocketMessage`, aufgerufen von `useWebSocketManager`).
 * - Beim Öffnen und nach einem Verbindungsabbruch: Einträge nach dem zuletzt gesehenen (`catchUp`; 1219-A1.12).
 * Karte zeigt jeder Tab; Systemmeldung und Ton nur der Tab, der den Web Lock hält (`feedRuntime.holder`).
 * Im Browser bleibt nur die Nummer des zuletzt gesehenen Eintrags je Konto (localStorage).
 */
import { announce } from './alarmNotify';
import { noticeOf, parseEntries, type HistoryEntry } from './alarmHistory';
import { useAlarmFeedStore } from '@/store/useAlarmFeedStore';
import { useAuthStore } from '@/store/useAuthStore';

export const SEEN_KEY = 'grid-robot-formation-alarm-seen';

/** Wird vom eingehängten Bauteil gesetzt: Seitenwechsel und ob dieser Tab Systemmeldung und Ton auslöst */
export const feedRuntime = {
  navigate: (url: string) => window.location.assign(url),
  holder: false,
};

/** Nummern, die dieser Tab schon gezeigt hat: eine Nachricht und die Abfrage danach zeigen denselben Eintrag nicht zweimal */
const shownHere = new Set<number>();

const seenKey = (accountId: string) => `${useAuthStore.getState().me?.id ?? ''}|${accountId}`;

function readSeen(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as unknown;
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Nummer des zuletzt gesehenen Eintrags; `null` = dieses Gerät hat dieses Konto noch nie gelesen */
export function lastSeen(accountId: string): number | null {
  const value = readSeen()[seenKey(accountId)];
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

/** Merkt die höchste gesehene Nummer (nie zurück: ein anderer Tab kann schon weiter sein) */
export function markSeen(accountId: string, serial: number) {
  try {
    const seen = readSeen();
    const key = seenKey(accountId);
    if ((seen[key] ?? -1) >= serial) return;
    localStorage.setItem(SEEN_KEY, JSON.stringify({ ...seen, [key]: serial }));
  } catch {
    // Speicher gesperrt: der nächste Start liest den Verlauf neu und merkt still
  }
}

/** Zeigt Einträge eines Kontos als Karte (und im Tab mit dem Lock als Systemmeldung und Ton) */
function show(accountId: string, entries: HistoryEntry[], sinceOpening: boolean) {
  const fresh = entries.filter((x) => !shownHere.has(x.serial)).sort((a, b) => a.serial - b.serial);
  if (fresh.length === 0) return;
  for (const x of fresh) shownHere.add(x.serial);
  markSeen(accountId, fresh[fresh.length - 1].serial);
  announce(accountId, fresh.map(noticeOf), { sinceOpening, quiet: !feedRuntime.holder, navigate: feedRuntime.navigate });
}

/** Nachricht des Workers (`formation_alarm`, `formation_alarm_clear`); alles andere ignoriert der Aufrufer */
export function handleAlarmSocketMessage(type: string, payload: unknown) {
  const store = useAlarmFeedStore.getState();
  const accountId = (payload as { account_id?: unknown } | null)?.account_id;
  if (typeof accountId !== 'string') return;
  if (type === 'formation_alarm_clear') {
    store.clearLocal(accountId);
    return;
  }
  const parsed = parseEntries((payload as { entries?: unknown }).entries).filter((x) => x.accountId === accountId);
  if (parsed.length === 0) return;
  const entries = parsed.map((x) => x.entry);
  store.receive(accountId, entries);
  // Eine einzelne Nachricht trägt die Treffer eines Produkts: bis zu drei einzeln, mehr als Sammelmeldung (wie `batchOf`)
  show(accountId, entries, false);
}

/**
 * Holt die Einträge, die dieses Gerät noch nicht gesehen hat. `opening`: erster Aufruf nach dem Öffnen der Seite → Karte „seit dem letzten Öffnen“.
 * Ein Gerät ohne gemerkte Nummer (neu oder Speicher gelöscht) merkt still die höchste Nummer; sonst käme der ganze alte Verlauf als Meldung.
 */
export async function catchUp(accountId: string, opening: boolean) {
  const store = useAlarmFeedStore.getState();
  const seen = lastSeen(accountId);
  if (seen === null) {
    const read = await store.read(accountId, 0);
    if (read) markSeen(accountId, read.latestId);
    return;
  }
  const read = await store.read(accountId, seen);
  if (!read) return;
  const news = read.fresh.filter((x) => x.serial > seen);
  show(accountId, news, opening && news.length > 0);
  if (news.length === 0) markSeen(accountId, read.latestId);
}
