/**
 * Meldungen des Formationsalarms: Karte in der App, Systemmeldung über den Service Worker und Ton.
 * Die Systemmeldung läuft über `registration.showNotification`, weil `new Notification` auf Android nicht geht.
 * Ein Klick darauf wird im Service Worker (public/service-worker.js) behandelt und führt zur Adresse in `data.url`.
 */
import { toast } from '@/components/ui/animated-toast';
import { t, type MessageKey } from '@/i18n';
import { eventName, type AlarmNotice } from './alarm';
import type { HistoryBatch } from './alarmHistory';
import { FINAL_POINT } from './scan';

/** Ab so vielen Meldungen in einem Durchlauf kommt eine Sammelmeldung statt einer Karte je Treffer */
export const MAX_SINGLE_NOTICES = 3;
/** Wie die Meldungen eines Durchlaufs gezeigt werden: Karte je Treffer, Sammelmeldung oder „Seit dem letzten Öffnen“ */
export function batchOf(count: number, sinceOpening: boolean): HistoryBatch {
  if (sinceOpening) return 'since';
  return count > MAX_SINGLE_NOTICES ? 'many' : 'single';
}

/** Wie viele Produktnamen die Sammelmeldung nennt */
const NAMED_SYMBOLS = 3;

export const notificationPermission = (): NotificationPermission | 'unsupported' => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

/** Adresse der Chartseite für einen Alarm: mit Notice zeigt sie Produkt, Formation und Zeiteinheit, ohne nur die Seite des Kontos (kein `mode`, 1107-A21) */
export function formationUrl(accountId: string, notice?: Pick<AlarmNotice, 'symbol' | 'form' | 'tf'>): string {
  const params = new URLSearchParams({ account: accountId });
  if (notice) {
    params.set('symbol', notice.symbol);
    params.set('form', notice.form);
    params.set('tf', notice.tf);
  }
  return `/chart?${params.toString()}`;
}

function eventKey(notice: AlarmNotice, prefix: 'notice' | 'system'): MessageKey {
  const name = eventName(notice.events);
  return `formation.alarm.${prefix}.${name}` as MessageKey;
}

function describe(notice: AlarmNotice) {
  return {
    form: t(`formation.form.${notice.form}` as MessageKey),
    side: t(`formation.side.${notice.side}` as MessageKey),
    symbol: notice.symbol,
    tf: notice.tf,
    point: FINAL_POINT[notice.form],
  };
}

function beep() {
  try {
    const context = new AudioContext();
    const tone = context.createOscillator();
    tone.connect(context.destination);
    tone.frequency.value = 880;
    tone.start();
    tone.stop(context.currentTime + 0.25);
    tone.onended = () => void context.close();
  } catch (error) {
    // Ohne Nutzergeste oder Audio-Unterstützung bleibt der Ton aus; die Meldung selbst erscheint trotzdem
    console.warn('formation alarm: sound not played', error);
  }
}

export async function showSystem(title: string, body: string, tag: string, url: string) {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    // renotify: derselbe Treffer meldet erst „gültig“, später den Zielpunkt; ohne renotify bliebe die zweite Meldung still (fehlt in den TS-DOM-Typen)
    await registration?.showNotification(title, { body, tag, data: { url }, icon: '/icon-192.png', renotify: true } as NotificationOptions);
  } catch (error) {
    // Die Karte in der App ist schon da; eine fehlgeschlagene Systemmeldung darf den Durchlauf nicht stoppen
    console.warn('formation alarm: system notification not shown', error);
  }
}

interface Line {
  title: string;
  body: string;
  tag: string;
  url: string;
  kind: 'success' | 'warning' | 'info' | 'error';
  /** Knopf auf der Karte; fehlt bei der Sammelmeldung */
  action: { label: string; hint: string } | null;
}

function kindOf(notice: AlarmNotice): Line['kind'] {
  if (notice.events.includes('stop')) return 'error';
  return notice.events.includes('valid') ? 'success' : 'warning';
}

/** Farbe der Sammelmeldung: nur Stops rot, gemischt neutral, ohne Stop grün */
function summaryKind(stopped: number, count: number): Line['kind'] {
  if (stopped === 0) return 'success';
  return stopped === count ? 'error' : 'info';
}

function lines(accountId: string, notices: AlarmNotice[], sinceOpening: boolean): Line[] {
  const overview = formationUrl(accountId);
  const stopped = notices.filter((notice) => notice.events.includes('stop')).length;
  if (sinceOpening) {
    const count = notices.length;
    return [{ title: t(stopped > 0 ? 'formation.alarm.notice.since.stop' : 'formation.alarm.notice.since', { count }), body: summarySymbols(notices), tag: `formation-alarm-since-${accountId}`, url: overview, kind: 'info', action: { label: t('formation.alarm.openFavorites'), hint: t('formation.alarm.openFavorites.hint') } }];
  }
  if (notices.length > MAX_SINGLE_NOTICES) {
    return [{ title: t(stopped > 0 ? 'formation.alarm.notice.many.stop' : 'formation.alarm.notice.many', { count: notices.length }), body: summarySymbols(notices), tag: `formation-alarm-many-${accountId}`, url: overview, kind: summaryKind(stopped, notices.length), action: null }];
  }
  return notices.map((notice) => ({
    title: t(eventKey(notice, 'notice'), describe(notice)),
    body: t('formation.alarm.system.detail', describe(notice)),
    tag: `${accountId}|${notice.key}`,
    url: formationUrl(accountId, notice),
    kind: kindOf(notice),
    action: { label: t('formation.alarm.show'), hint: t('formation.alarm.show.hint') },
  }));
}

function summarySymbols(notices: AlarmNotice[]): string {
  const symbols = [...new Set(notices.map((notice) => notice.symbol))];
  const named = symbols.slice(0, NAMED_SYMBOLS).join(', ');
  return symbols.length > NAMED_SYMBOLS ? t('formation.alarm.notice.more', { symbols: named }) : named;
}

/** Titel der Systemmeldung: bei einem einzelnen Treffer nach Ereignis und Produkt, sonst wie die Karte */
function systemTitle(notice: AlarmNotice | undefined, line: Line): string {
  return notice ? t(eventKey(notice, 'system'), { symbol: notice.symbol }) : line.title;
}

/**
 * `quiet` (andere Tabs): nur die Karte, Systemmeldung und Ton löst der Tab mit dem Web Lock aus.
 * Die Kanäle kommen aus der Zeile, die den Treffer meldet (`notice.channels`): eine Systemmeldung je Treffer, bei einer Sammelmeldung eine, sobald ein Treffer sie will.
 */
export function announce(accountId: string, notices: AlarmNotice[], options: { sinceOpening: boolean; quiet?: boolean; navigate: (url: string) => void }) {
  if (notices.length === 0) return;
  const { sinceOpening, quiet = false, navigate } = options;
  const single = batchOf(notices.length, sinceOpening) === 'single';
  const allowed = !quiet && notificationPermission() === 'granted';
  for (const [i, line] of lines(accountId, notices, sinceOpening).entries()) {
    toast[line.kind](line.title, { duration: 10_000, userDuration: true, action: line.action ? { ...line.action, onClick: () => navigate(line.url) } : undefined });
    const wantsSystem = single ? notices[i].channels.system : notices.some((notice) => notice.channels.system);
    if (allowed && wantsSystem) void showSystem(systemTitle(single ? notices[i] : undefined, line), line.body, line.tag, line.url);
  }
  if (!quiet && notices.some((notice) => notice.channels.sound)) beep();
}
