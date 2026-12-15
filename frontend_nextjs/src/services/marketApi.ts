import { axiosInstance } from '@/lib/api';
import type { MissingRange, Timeframe } from '@/lib/analysis/candles';

/**
 * GET /market/{id}/clock: Abstand der Brokeruhr zu UTC (worker_python/src/api/market.py).
 * `reliable` = frisch gemessen. Ohne Messung (Markt zu) kommt der protokollierte Abstand des Servers (`source: 'log'`,
 * 1213-A1.1.2), gibt es keinen, sind die Werte null. Grafik und Statistik nutzen nur `reliable`, der Backtest jeden Abstand.
 */
export type BrokerClock =
  | {
      account_id: string;
      reliable: true;
      offset_sec: number;
      offset_hours: number;
      raw_sec: number;
      source_symbol: string;
      measured_at: number;
      server_now: number;
      cached: boolean;
    }
  | { account_id: string; reliable: false; offset_sec: number | null; offset_hours: number | null; server_now: number | null; cached: boolean; source?: 'log' };

/** Zeitzonen reichen von UTC−12 bis UTC+14; ein Abstand außerhalb stammt aus einem alten Tick (Markt zu), nicht aus der Brokeruhr */
const MIN_OFFSET_SEC = -12 * 3600;
const MAX_OFFSET_SEC = 14 * 3600;

export async function fetchBrokerClock(accountId: string): Promise<BrokerClock> {
  const res = await axiosInstance.get<BrokerClock>(`/market/${encodeURIComponent(accountId)}/clock`);
  const clock = res.data;
  if (clock.offset_sec !== null && (clock.offset_sec < MIN_OFFSET_SEC || clock.offset_sec > MAX_OFFSET_SEC)) {
    return { account_id: clock.account_id, reliable: false, offset_sec: null, offset_hours: null, server_now: null, cached: clock.cached };
  }
  return clock;
}

/** GET /market/{id}/rates: Kerzen [from, to) in MT5-Zeit, spaltenweise (market_sync.get_rates). */
export interface RatesResponse {
  account_id: string;
  source: string;
  symbol: string;
  timeframe: string;
  from: number;
  to: number;
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: (number | null)[];
  s: (number | null)[];
  /** `clean=1` (1214-A2.1): ohne Rollover-Spitzen, Ask-Schätzung, Kerzen mit noch nicht geladenem M5 */
  co?: (number | null)[];
  ch?: (number | null)[];
  cl?: (number | null)[];
  al?: (number | null)[];
  ah?: (number | null)[];
  clean_missing?: { from: number; to: number; reason: string }[];
  /** Zeit der laufenden (nie gespeicherten) Kerze, falls sie in der Antwort ist */
  live_from: number | null;
  digits: number | null;
  point: number | null;
  /** Weitere Kerzen ab hier (höchstens 50.000 je Antwort); null = vollständig */
  next_from: number | null;
  missing: MissingRange[];
  db_full: boolean;
  server_now: number | null;
  offset_sec: number | null;
}

export interface RatesQuery {
  symbol: string;
  timeframe: Timeframe;
  from: number;
  to: number;
  /** Formationssuche (1214-A2.1): Rollover-Spitzen entfernt, Ask-Schätzung; nur M5 bis D1 */
  clean?: boolean;
}

export async function fetchRates(accountId: string, query: RatesQuery, signal?: AbortSignal): Promise<RatesResponse> {
  const res = await axiosInstance.get<RatesResponse>(`/market/${encodeURIComponent(accountId)}/rates`, {
    params: query,
    signal,
  });
  return res.data;
}

/** Ein Eintrag von GET /market/{id}/quotes; null = das Terminal kennt das Produkt nicht oder hat keinen Preis */
export interface Quote {
  last: number;
  prev_close: number;
  digits: number;
}

export async function fetchQuotes(accountId: string, symbols: readonly string[], signal?: AbortSignal): Promise<Record<string, Quote | null>> {
  const res = await axiosInstance.get<{ quotes: Record<string, Quote | null> }>(`/market/${encodeURIComponent(accountId)}/quotes`, {
    params: { symbols: symbols.join(',') },
    signal,
  });
  return res.data.quotes;
}

/** GET /market/{id}/calc-context (TLS-01): Konto- und Margendaten für den Grid-Risiko-Rechner; nur lesend. */
export interface CalcContext {
  account_id: string;
  symbol: string;
  balance: number;
  leverage: number;
  currency: string;
  /** Stop-out-Stufe des Kontos (Prozent oder Geld, je nach `margin_so_mode`); null = unbekannt */
  margin_so_so: number | null;
  /** MT5 ACCOUNT_STOPOUT_MODE_*: 0 Prozent, 1 Geld */
  margin_so_mode: number | null;
  bid: number;
  ask: number;
  /** Marge von 1 Lot (Kauf) beim Preis `margin_price`; null = MT5 konnte sie nicht berechnen */
  margin_per_lot: number | null;
  margin_price: number | null;
}

export async function fetchCalcContext(accountId: string, symbol: string, signal?: AbortSignal): Promise<CalcContext> {
  const res = await axiosInstance.get<CalcContext>(`/market/${encodeURIComponent(accountId)}/calc-context`, {
    params: { symbol },
    signal,
  });
  return res.data;
}
