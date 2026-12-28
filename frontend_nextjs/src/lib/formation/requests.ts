import type { Timeframe } from '@/lib/analysis/candles';
import type { RatesRequest } from '@/hooks/useMarketRates';
import { DAY_SEC } from '@/lib/serverTime';
import { HISTORY_DAYS, LOWER_ONLY_TF, TREND_LEAD_DAYS, type CandleTimeframe } from './params';
import { W1_HISTORY_DAYS } from './weekly';

/** Verlaufsfenster in Tagen; M5 (nur tiefere Zeiteinheit von M15) hat das Fenster von M15 */
const historyDays = (tf: CandleTimeframe): number => HISTORY_DAYS[tf === LOWER_ONLY_TF ? 'M15' : tf];

/**
 * Tage, die die Suche je Zeiteinheit lädt: D1 den Verlauf für W1 (die D1-Ansicht ist derselbe Verlauf), sonst Verlaufsfenster plus Vorlauf des Trendzugs.
 * M5 so viel wie M15 (1208-A6.3.3): jede M15-Kerze hat ihre M5-Kerzen.
 */
export const LOAD_DAYS: Record<CandleTimeframe, number> = {
  D1: Math.max(HISTORY_DAYS.D1, W1_HISTORY_DAYS),
  H4: HISTORY_DAYS.H4 + TREND_LEAD_DAYS.H4,
  H1: HISTORY_DAYS.H1 + TREND_LEAD_DAYS.H1,
  M15: HISTORY_DAYS.M15 + TREND_LEAD_DAYS.M15,
  M5: HISTORY_DAYS.M15 + TREND_LEAD_DAYS.M15,
};

/** Die fünf Kerzen-Anfragen eines Produkts (Kontext plus M5); `to` = Ende des laufenden Brokertags (MT5-Sekunden). */
export function formationRequests(accountId: string, symbol: string, to: number): Record<CandleTimeframe, RatesRequest> {
  const one = (timeframe: Timeframe & CandleTimeframe): RatesRequest => ({ accountId, symbol, timeframe, from: to - LOAD_DAYS[timeframe] * DAY_SEC, to, clean: true });
  return { D1: one('D1'), H4: one('H4'), H1: one('H1'), M15: one('M15'), M5: one('M5') };
}

/** Anfang des Verlaufsfensters der Zeiteinheit bis `to` (ohne Vorlauf) */
export const historyStart = (tf: CandleTimeframe, to: number): number => to - historyDays(tf) * DAY_SEC;

/** Fehlender Bereich im Verlaufsfenster der Zeiteinheit bis `to`: nur er setzt den Lückenhinweis (Lücken im Vorlauf ändern die Suche im Fenster nicht sichtbar) */
export const gapInHistory = (tf: CandleTimeframe, missing: readonly { from: number; to: number }[], to: number): boolean =>
  missing.some((m) => m.to > historyStart(tf, to) && m.from < to);
