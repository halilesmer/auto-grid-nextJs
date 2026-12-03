/**
 * WebSocket-Wiederverbindung (1202-A12.1.7): nie aufgeben, Pause 1 s, 2 s, 4 s … höchstens 30 s.
 * Nach `ERROR_AFTER_RETRIES` Fehlversuchen wird `wsError` gesetzt; die Versuche gehen trotzdem weiter.
 */
export const ERROR_AFTER_RETRIES = 10;
export const BASE_DELAY_MS = 1000;
export const MAX_DELAY_MS = 30000;

/** Pause vor dem nächsten Versuch; `retries` = bisherige Fehlversuche seit der letzten Verbindung. */
export function backoffDelayMs(retries: number): number {
  // Der Exponent ist begrenzt: 2 ** große Zahl wird nur unnötig groß (das Maximum greift ohnehin)
  return Math.min(BASE_DELAY_MS * 2 ** Math.min(retries, 16), MAX_DELAY_MS);
}

/** Ab wie vielen Fehlversuchen der Fehlertext gesetzt wird (die Versuche enden dadurch nicht). */
export function shouldReportWsError(retries: number): boolean {
  return retries >= ERROR_AFTER_RETRIES;
}
