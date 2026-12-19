/**
 * Telegram-Texte des Formationsalarms (FRM-82, Plan 1219-A1.5/A1.10). Reine Funktionen ohne Browser und ohne Store: der
 * Scan-Dienst des Workers ruft sie über den Befehl `format` auf. Der Titel ist der Text der Browser-Systemmeldung
 * (`formation.alarm.system.*`); darunter Form, Richtung, Zeiteinheit, Kontoname und Brokerzeit. Ein Konto-Id (die MT5-Nummer)
 * kommt weder in den Text noch in die Adresse: die Adresse trägt nur die Nummer des Verlaufseintrags.
 */
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/config';
import { translate, type MessageKey } from '@/i18n/translate';
import { eventName, type AlarmEvent } from './alarm';
import type { ScanFormation } from './scan';

export type TelegramKind = 'notice' | 'outage_stopped' | 'outage_resumed' | 'test' | 'linked' | 'unlinked' | 'help';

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
  trade?: { entry?: number; stop?: number; target?: number };
  /** `APP_PUBLIC_URL` des Workers; leer = kein Knopf */
  appUrl?: string;
  entryId?: number;
}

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

/** Adresse des Knopfs: `<APP_PUBLIC_URL>/chart?alarm=<Verlaufs-Nr.>`; nur http(s), sonst kein Knopf */
export function chartUrl(appUrl: string | undefined, entryId: number | undefined): string | null {
  const base = (appUrl ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s]+$/i.test(base) || !Number.isInteger(entryId)) return null;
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
