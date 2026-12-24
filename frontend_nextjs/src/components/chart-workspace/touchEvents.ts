/**
 * Verabredung zwischen der Berührungsführung des Telefons (`usePhoneTouch`, UI-39) und den Menüs der Trend- und Indikatorlinien.
 * Diese beiden hören auf den Doppelklick der Chart-Bibliothek; bei Berührung nimmt sie 500 ms statt 350 ms und trifft nur genau.
 */
/** Doppeltipp auf eine Linie des Charts (`detail`: clientX, clientY), am Host des Charts */
export const CHART_DOUBLE_TAP_EVENT = 'chart-double-tap';
/** Am Host, solange die letzte Eingabe eine Berührung war, die `usePhoneTouch` führt */
export const TOUCH_ATTRIBUTE = 'data-phone-touch';

export type ChartDoubleTap = CustomEvent<{ clientX: number; clientY: number }>;

/** Den Doppelklick der Bibliothek übergehen: die Berührung meldet ihren eigenen */
export const touchOwnsDouble = (host: HTMLElement) => host.hasAttribute(TOUCH_ATTRIBUTE);
