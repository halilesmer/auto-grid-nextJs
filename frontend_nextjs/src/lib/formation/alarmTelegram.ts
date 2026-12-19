/**
 * Telegram-Texte des Formationsalarms (FRM-82, Plan 1219-A1.5/A1.10). Reine Funktionen ohne Browser und ohne Store: der
 * Scan-Dienst des Workers ruft sie über den Befehl `format` auf. Der Titel ist der Text der Browser-Systemmeldung
 * (`formation.alarm.system.*`); darunter Form, Richtung, Zeiteinheit, Kontoname und Brokerzeit. Ein Konto-Id (die MT5-Nummer)
 * kommt weder in den Text noch in die Adresse: die Adresse trägt nur die Nummer des Verlaufseintrags.
 */
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/config';
import { translate, type MessageKey } from '@/i18n/translate';
import { eventName, hitKey, type AlarmEvent, type AlarmNotice } from './alarm';
import type { ScanFormation, ScanHit } from './scan';

export type TelegramKind = 'notice' | 'many' | 'outage_stopped' | 'outage_resumed' | 'test' | 'linked' | 'unlinked' | 'help';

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
  /** Brokerzeit als Sekunden (MT5-Zeitachse: die Broker-Wanduhr als UTC-Zahl) */
  brokerTime?: number;
  trade?: NoticeTrade;
  /** `many`: Zahl der Meldungen und ihre Produkte in Reihenfolge (die Sammelmeldung des Browsers, `MAX_SINGLE_NOTICES`) */
  count?: number;
  symbols?: string[];
  /** `APP_PUBLIC_URL` des Workers; leer = kein Knopf */
  appUrl?: string;
  entryId?: number;
}

/** Handelsblock eines Treffers (A1.5): Einstieg, Stop, Ziel (TP1); nur Werte, die es gibt */
export interface NoticeTrade {
  entry?: number;
  stop?: number;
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
  if (num(trade.stop)) out.stop = trade.stop;
  if (num(trade.tp1)) out.target = trade.tp1;
  return Object.keys(out).length > 0 ? out : null;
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

export interface TelegramMessage {
  text: string;
  button: { text: string; url: string } | null;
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

export function formatTelegram(job: TelegramJob): TelegramMessage {
  const locale: Locale = isLocale(job.locale) ? job.locale : DEFAULT_LOCALE;
  const t = (key: string, params?: Record<string, string | number>) => translate(locale, key as MessageKey, params);
  const name = (job.accountName ?? '').trim();
  switch (job.kind) {
    case 'notice': {
      const n = job.notice;
      if (!n) throw new Error('bad job: notice');
      const lines = [
        t(`formation.alarm.system.${eventName(n.events)}`, { symbol: n.symbol }),
        t('formation.alarm.system.detail', { form: t(`formation.form.${n.form}`), side: t(`formation.side.${n.side}`), tf: n.tf }),
      ];
      if (name) lines.push(t('formation.alarm.telegram.account', { name }));
      if (Number.isFinite(job.brokerTime)) lines.push(t('formation.alarm.telegram.time', { time: brokerClock(job.brokerTime as number) }));
      const trade = job.trade;
      if (trade && Number.isFinite(trade.entry)) lines.push(t('formation.alarm.telegram.entry', { price: price(trade.entry as number) }));
      if (trade && Number.isFinite(trade.stop)) lines.push(t('formation.alarm.telegram.stop', { price: price(trade.stop as number) }));
      if (trade && Number.isFinite(trade.target)) lines.push(t('formation.alarm.telegram.target', { price: price(trade.target as number) }));
      const url = chartUrl(job.appUrl, job.entryId);
      return { text: lines.join('\n'), button: url ? { text: t('formation.alarm.telegram.open'), url } : null };
    }
    case 'many': {
      // Wie die Sammelmeldung des Browsers (alarmNotify.ts `lines`/`summarySymbols`): Zahl, die ersten Produkte, „und weitere“; Knopf zur Chartseite
      const count = num(job.count) ? job.count : 0;
      const symbols = [...new Set(Array.isArray(job.symbols) ? job.symbols.filter((s): s is string => typeof s === 'string') : [])];
      const named = symbols.slice(0, NAMED_SYMBOLS).join(', ');
      const body = symbols.length > NAMED_SYMBOLS ? t('formation.alarm.notice.more', { symbols: named }) : named;
      const base = appBase(job.appUrl);
      return { text: [t('formation.alarm.notice.many', { count }), body].filter(Boolean).join('\n'), button: base ? { text: t('formation.alarm.telegram.open'), url: `${base}/chart` } : null };
    }
    case 'outage_stopped':
      return { text: t('formation.alarm.telegram.stopped', { name: name || '—' }), button: null };
    case 'outage_resumed':
      return { text: t('formation.alarm.telegram.resumed', { name: name || '—' }), button: null };
    case 'test':
    case 'linked':
    case 'unlinked':
    case 'help':
      return { text: t(`formation.alarm.telegram.${job.kind}`), button: null };
    default:
      throw new Error(`bad job: kind ${String((job as { kind: unknown }).kind)}`);
  }
}
