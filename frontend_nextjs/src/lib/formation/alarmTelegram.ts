/**
 * Telegram-Texte des Formationsalarms (FRM-82, Plan 1219-A1.5/A1.10). Reine Funktionen ohne Browser und ohne Store: der
 * Scan-Dienst des Workers ruft sie über den Befehl `format` auf. Der Titel ist der Text der Browser-Systemmeldung
 * (`formation.alarm.system.*`); darunter Form, Richtung, Zeiteinheit, Kontoname und Brokerzeit. Ein Konto-Id (die MT5-Nummer)
 * kommt weder in den Text noch in die Adresse: die Adresse trägt nur die Nummer des Verlaufseintrags.
 */
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/config';
import { translate, type MessageKey } from '@/i18n/translate';
import { eventName, hitKey, MY_EVENTS, type AlarmEvent, type AlarmNotice } from './alarm';
import type { ScanFormation, ScanHit } from './scan';
import type { Trade } from './types';
import { telegramSummary, type TelegramState } from './telegramReady';

export type TelegramKind =
  | 'notice' | 'many' | 'outage_stopped' | 'outage_resumed' | 'test' | 'linked' | 'unlinked' | 'help' | 'code_invalid' | 'not_linked' | 'chat_taken'
  // FRM-95 (1229-A3): messages to invited persons
  | 'invite_welcome' | 'invite_invalid' | 'invite_own' | 'invite_already' | 'removed' | 'left' | 'stop_choice' | 'guest_help';

export interface TelegramNotice {
  symbol: string;
  form: ScanFormation;
  tf: string;
  side: 'buy' | 'sell';
  events: AlarmEvent[];
}

export interface TelegramJob {
  kind: TelegramKind;
  locale?: unknown;
  notice?: TelegramNotice;
  accountName?: string;
  /** FRM-95: name of the user who sends. In `notice` and `many` it marks the message of an invited person: no account name, button or link */
  sender?: string;
  /** `left`: whose messages end now, and whose messages still arrive */
  senders?: string[];
  remaining?: string[];
  /** Brokerzeit als Sekunden (MT5-Zeitachse: die Broker-Wanduhr als UTC-Zahl) */
  brokerTime?: number;
  trade?: NoticeTrade;
  /** `many`: Zahl der Meldungen und ihre Produkte in Reihenfolge (die Sammelmeldung des Browsers, `MAX_SINGLE_NOTICES`) */
  count?: number;
  symbols?: string[];
  /** `APP_PUBLIC_URL` des Workers; leer = kein Knopf */
  appUrl?: string;
  entryId?: number;
  /** `linked` (FRM-89): Stand des Benutzers; fehlt er (nicht lesbar), verspricht die Meldung nichts */
  state?: TelegramState;
  /** `many` (A3.8): jede Meldung der Sammelmeldung mit ihrer Verlaufs-Nr. (die Zeile trägt den Link) */
  items?: { symbol: string; form: ScanFormation; side: 'buy' | 'sell'; tf: string; entry?: number; events?: AlarmEvent[] }[];
  /** Ausfall (A3.9): Sekunden der Brokerzeit (Beginn des letzten guten M15-Abschnitts, Rückkehr-Abschnitt) und Zahl der gescheiterten Abschnitte */
  last_ok?: number;
  until?: number;
  failures?: number;
}

/**
 * Was die Meldung über den Preis in `stop` sagt (1229-A3.12): `onClose` = er wirkt mit dem Kerzenschluss, `closedBeyond` = eine Kerze hat jenseits davon
 * geschlossen, `touched` = es ist der Not-Stop und der Kurs hat ihn berührt. Fehlt es (alter Eintrag, beendeter Handel, Schließung in MT5), steht nur der Preis da.
 */
export type NoticeStopState = 'onClose' | 'closedBeyond' | 'touched';

/** Handelsblock eines Treffers (A1.5): Einstieg, Stop, Not-Stop, Ziel (TP1); nur Werte, die es gibt. `stop` ist der geltende Stop, nach einem Stop der, der auslöste */
export interface NoticeTrade {
  entry?: number;
  stop?: number;
  stopState?: NoticeStopState;
  /** Nur bei laufendem Handel vor TP1: danach gilt der Not-Stop nicht mehr */
  emergency?: number;
  target?: number;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Der Handelsblock des Treffers für die Telegram-Meldung. Ohne Handelswerte oder bei einem Handel ohne Einstieg (`blocked`: der Handelsblock zeigt
 * „İşlem yok“) gibt es keinen Block: null.
 */
export function noticeTrade(hit: ScanHit | undefined): NoticeTrade | null {
  const trade = hit?.candidate.trade;
  if (!trade || trade.blocked) return null;
  const out: NoticeTrade = {};
  if (num(trade.entry)) out.entry = trade.entry;
  Object.assign(out, stopOf(trade));
  if (num(trade.tp1)) out.target = trade.tp1;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Stop-Werte der Meldung (1229-A3.12), wie der Handelsblock im Chart: nach dem Nachziehen (TP1, Engulf) gilt `stopNow`. Ein Handel, der anders als am Stop
 * endete (`endIdx`), bekommt nur den Preis: über eine geschlossene Position gibt es nichts anzukündigen.
 */
function stopOf(trade: Trade): Pick<NoticeTrade, 'stop' | 'stopState' | 'emergency'> {
  const status = trade.status;
  if (status?.kind === 'stopped') {
    // Docht am Not-Stop (`stopBy: wick`): der Handel endete dort, sonst am Schluss-Stop, der zuletzt galt
    if (status.stopBy === 'wick' && num(trade.emergencyStop)) return { stop: trade.emergencyStop, stopState: 'touched' };
    return num(status.stopNow) ? { stop: status.stopNow, ...(status.stopBy === 'close' ? { stopState: 'closedBeyond' } : {}) } : {};
  }
  if (status && status.endIdx !== undefined) return num(trade.stop) ? { stop: trade.stop } : {};
  const stop = status?.stopMovedIdx !== undefined ? status.stopNow : trade.stop;
  const beforeTp1 = !status || status.kind === 'open';
  return {
    ...(num(stop) ? { stop, stopState: 'onClose' } : {}),
    ...(beforeTp1 && num(trade.emergencyStop) ? { emergency: trade.emergencyStop } : {}),
  };
}

/** Hängt jeder Meldung den Handelsblock ihres Treffers an (nur der Worker; die Meldungen des Browsers bleiben, wie sie sind) */
export function withTrades<T extends AlarmNotice>(symbol: string, hits: readonly ScanHit[], notices: readonly T[]): (T & { trade?: NoticeTrade })[] {
  const byKey = new Map(hits.map((hit) => [hitKey(symbol, hit), hit]));
  return notices.map((notice) => {
    const trade = noticeTrade(byKey.get(notice.key));
    return trade ? { ...notice, trade } : notice;
  });
}

/** Wie viele Produktnamen die Sammelmeldung nennt (alarmNotify.ts) */
const NAMED_SYMBOLS = 3;
/** Wie viele Zeilen die Telegram-Sammelmeldung auflistet (Grenze der Nachricht: 4096 Zeichen) */
const LISTED_ITEMS = 15;

export interface TelegramMessage {
  text: string;
  button: { text: string; url: string } | null;
  /** `stop_choice`: labels of the buttons for the own link and for "all" */
  own?: string;
  all?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `2026-12-19 12:15` aus der Brokerzeit (die Zahl ist schon die Wanduhr des Brokers, darum UTC-Felder) */
export function brokerClock(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const appBase = (appUrl: string | undefined): string | null => {
  const base = (appUrl ?? '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s]+$/i.test(base) ? base : null;
};

/** Adresse des Knopfs: `<APP_PUBLIC_URL>/chart?alarm=<Verlaufs-Nr.>`; nur http(s), sonst kein Knopf */
export function chartUrl(appUrl: string | undefined, entryId: number | undefined): string | null {
  const base = appBase(appUrl);
  if (!base || !Number.isInteger(entryId)) return null;
  return `${base}/chart?alarm=${entryId}`;
}

const price = (v: number) => String(Number(v.toPrecision(10)));

const STOP_KEYS: Record<NoticeStopState | 'plain', string> = {
  plain: 'formation.alarm.telegram.stop',
  onClose: 'formation.alarm.telegram.stop.onClose',
  closedBeyond: 'formation.alarm.telegram.stop.closedBeyond',
  touched: 'formation.alarm.telegram.emergency.touched',
};

export function formatTelegram(job: TelegramJob): TelegramMessage {
  const locale: Locale = isLocale(job.locale) ? job.locale : DEFAULT_LOCALE;
  const t = (key: string, params?: Record<string, string | number>) => translate(locale, key as MessageKey, params);
  // The message of an invited person (1229-A3.6) has the sender in place of the account, and nothing that opens the app
  const guest = typeof job.sender === 'string';
  const sender = (job.sender ?? '').trim();
  const name = guest ? '' : (job.accountName ?? '').trim();
  const appUrl = guest ? undefined : job.appUrl;
  const from = guest && sender ? t('formation.alarm.telegram.sender', { name: sender }) : null;
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').join(', ') : '');
  switch (job.kind) {
    case 'notice': {
      const n = job.notice;
      if (!n) throw new Error('bad job: notice');
      const lines = [
        t(`formation.alarm.system.${eventName(n.events)}`, { symbol: n.symbol }),
        t('formation.alarm.system.detail', { form: t(`formation.form.${n.form}`), side: t(`formation.side.${n.side}`), tf: n.tf }),
      ];
      if (name) lines.push(t('formation.alarm.telegram.account', { name }));
      if (from) lines.push(from);
      if (Number.isFinite(job.brokerTime)) lines.push(t('formation.alarm.telegram.time', { time: brokerClock(job.brokerTime as number) }));
      const trade = job.trade;
      if (trade && Number.isFinite(trade.entry)) lines.push(t('formation.alarm.telegram.entry', { price: price(trade.entry as number) }));
      if (trade && Number.isFinite(trade.stop)) lines.push(t(STOP_KEYS[trade.stopState ?? 'plain'] ?? STOP_KEYS.plain, { price: price(trade.stop as number), tf: n.tf }));
      if (trade && Number.isFinite(trade.emergency)) lines.push(t('formation.alarm.telegram.emergency', { price: price(trade.emergency as number) }));
      if (trade && Number.isFinite(trade.target)) lines.push(t('formation.alarm.telegram.target', { price: price(trade.target as number) }));
      const url = chartUrl(appUrl, job.entryId);
      return { text: lines.join('\n'), button: url ? { text: t('formation.alarm.telegram.open'), url } : null };
    }
    case 'many': {
      const count = num(job.count) ? job.count : 0;
      const items = Array.isArray(job.items) ? job.items.filter((it) => it && typeof it.symbol === 'string') : [];
      if (items.length > 0) {
        // A3.8: Liste, jede Zeile ein Link. Reiner Text (kein parse_mode): Telegram macht die Adressen selbst antippbar, ein Produktname kann nichts einschleusen
        // FRM-86: „TP1“ und „Stop“ eines eigenen Handels tragen ihren Namen wie der Stop der Stufe
        const named = (it: (typeof items)[number]) => Array.isArray(it.events) && it.events.some((e) => e === 'stop' || (MY_EVENTS as readonly string[]).includes(e));
        // FRM-85: ein Stop ist keine neue Formation; dann nennt der Titel nur die Zahl der Meldungen
        const lines = [t(items.some(named) ? 'formation.alarm.notice.many.stop' : 'formation.alarm.notice.many', { count })];
        if (name) lines.push(t('formation.alarm.telegram.account', { name }));
        if (from) lines.push(from);
        if (Number.isFinite(job.brokerTime)) lines.push(t('formation.alarm.telegram.time', { time: brokerClock(job.brokerTime as number) }));
        for (const it of items.slice(0, LISTED_ITEMS)) {
          lines.push('', `${it.symbol} · ${t(`formation.form.${it.form}`)} ${t(`formation.side.${it.side}`)} · ${it.tf}${named(it) ? ` · ${t(`formation.alarm.history.event.${eventName(it.events!)}`)}` : ''}`);
          const url = chartUrl(appUrl, it.entry);
          if (url) lines.push(url);
        }
        if (items.length > LISTED_ITEMS) lines.push('', t('formation.alarm.telegram.more', { count: items.length - LISTED_ITEMS }));
        return { text: lines.join('\n'), button: null };
      }
      // Alte Zeile ohne `items` (vor Phase 3b in die Warteschlange gelegt): die Sammelmeldung des Browsers (alarmNotify.ts `lines`/`summarySymbols`)
      const symbols = [...new Set(Array.isArray(job.symbols) ? job.symbols.filter((s): s is string => typeof s === 'string') : [])];
      const named = symbols.slice(0, NAMED_SYMBOLS).join(', ');
      const body = symbols.length > NAMED_SYMBOLS ? t('formation.alarm.notice.more', { symbols: named }) : named;
      const base = appBase(appUrl);
      return { text: [t('formation.alarm.notice.many', { count }), from, body].filter(Boolean).join('\n'), button: base ? { text: t('formation.alarm.telegram.open'), url: `${base}/chart` } : null };
    }
    case 'outage_stopped': {
      // A3.9: Titel, Konto, Dauer: letzter guter Lauf und Zahl der Abschnitte; ohne bekannte Zeit nur die Zahl
      const lines = [t('formation.alarm.telegram.stopped'), t('formation.alarm.telegram.account', { name: name || '—' })];
      const count = num(job.failures) && job.failures > 0 ? job.failures : 3;
      lines.push(num(job.last_ok) && job.last_ok > 0 ? t('formation.alarm.telegram.stopped.detail', { count, time: brokerClock(job.last_ok) }) : t('formation.alarm.telegram.stopped.detail.nolast', { count }));
      return { text: lines.join('\n'), button: null };
    }
    case 'outage_resumed': {
      const lines = [t('formation.alarm.telegram.resumed'), t('formation.alarm.telegram.account', { name: name || '—' })];
      if (num(job.last_ok) && job.last_ok > 0 && num(job.until) && job.until > job.last_ok) {
        const from = brokerClock(job.last_ok);
        const to = brokerClock(job.until);
        const minutes = Math.round((job.until - job.last_ok) / 60);
        const duration = minutes >= 60 ? t('formation.alarm.telegram.duration.hm', { h: Math.floor(minutes / 60), min: minutes % 60 }) : t('formation.alarm.telegram.duration.min', { min: minutes });
        lines.push(t('formation.alarm.telegram.resumed.detail', { duration, from, to: to.slice(0, 10) === from.slice(0, 10) ? to.slice(11) : to }));
      } else {
        lines.push(t('formation.alarm.telegram.resumed.detail.nolast'));
      }
      return { text: lines.join('\n'), button: null };
    }
    case 'linked': {
      if (!job.state) return { text: t('formation.alarm.telegram.linked'), button: null };
      const { count, mineOnly } = telegramSummary(job.state);
      if (count === 0) return { text: t('formation.alarm.telegram.linked.none'), button: null };
      return { text: t(mineOnly ? 'formation.alarm.telegram.linked.mine' : 'formation.alarm.telegram.linked.ready', { count }), button: null };
    }
    case 'invite_welcome':
    case 'removed':
      return { text: t(`formation.alarm.telegram.${job.kind}`, { name: sender || '—' }), button: null };
    case 'left': {
      const lines = [t('formation.alarm.telegram.left', { names: list(job.senders) || '—' })];
      if (list(job.remaining)) lines.push(t('formation.alarm.telegram.left.remaining', { names: list(job.remaining) }));
      return { text: lines.join('\n'), button: null };
    }
    case 'stop_choice':
      return { text: t('formation.alarm.telegram.stop_choice'), button: null, own: t('formation.alarm.telegram.stop_choice.own'), all: t('formation.alarm.telegram.stop_choice.all') };
    case 'invite_invalid':
    case 'invite_own':
    case 'invite_already':
    case 'guest_help':
    case 'test':
    case 'unlinked':
    case 'help':
    // FRM-90: Antworten an Chats ohne Benutzer (kein Name, Konto oder Code im Text)
    case 'code_invalid':
    case 'not_linked':
    case 'chat_taken':
      return { text: t(`formation.alarm.telegram.${job.kind}`), button: null };
    default:
      throw new Error(`bad job: kind ${String((job as { kind: unknown }).kind)}`);
  }
}
