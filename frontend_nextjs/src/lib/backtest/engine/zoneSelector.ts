/**
 * Welche Zone ist aktiv, hat der Kurs sie verlassen?
 * Quelle: worker_python/src/core/grid_zone_selector.py (is_zone_exited, zone_symbol_of,
 * exit_follows_entry, zone_contains_price, detect_zone_entry).
 */
import { getCurrentMarketPrice, pyFloat, toTimeframe, zget } from './helpers';
import { pyRound } from './pyRound';
import type { EngineState } from './state';
import type { Broker, Position, ZoneDict } from './types';

/** Symbol der Zone in der Schreibweise des Brokers; der Runner setzt sie vor dem Lauf ein, wie der Bot beim Lesen der Einstellungen */
export function zoneSymbolOf(zone: ZoneDict): string {
  return String(zget(zone, 'symbol', '') ?? '').trim();
}

/** Schlusskurs der letzten geschlossenen Kerze des Ausstiegs-Zeitrahmens; ohne Kerze `fallback` */
export function closedCandleClose(broker: Broker, zone: ZoneDict, symbol: string, fallback: number): number {
  const rates = broker.copyRatesFromPos(symbol, toTimeframe(zget(zone, 'exit_timeframe', 'M15')), 1, 1);
  return rates && rates.length > 0 ? rates[0].close : fallback;
}

/** Grenzen und Kurs, wie der Bot sie vergleicht: auf 5 Stellen gerundet; beide Grenzen gehören zur Zone */
export function zoneBounds(zone: ZoneDict): { min: number; max: number } {
  return { min: pyRound(pyFloat(zget(zone, 'min_price', 0)), 5), max: pyRound(pyFloat(zget(zone, 'max_price', 0)), 5) };
}
export const boundPrice = (price: number): number => pyRound(price, 5);

function inRange(zone: ZoneDict, price: number): boolean {
  const { min, max } = zoneBounds(zone);
  const p = boundPrice(price);
  return min <= p && p <= max;
}

export function isZoneExited(broker: Broker, zone: ZoneDict, currentAvgPrice: number, symbol: string): boolean {
  if (zget(zone, 'exit_condition', 'Anlık Fiyat') === 'Anlık Fiyat') return !inRange(zone, currentAvgPrice);
  return !inRange(zone, closedCandleClose(broker, zone, symbol, currentAvgPrice));
}

/**
 * Ist ein Kurs außerhalb der Zone ein Ausstieg (1227-A3.5)? Nur wenn der Kurs schon in der Zone war oder sie eine
 * offene Position hat; sonst liegt die Zone vor dem Kurs und wartet auf ihn. „Mum Kapanışı“: eine Kerze, die vor
 * dem Öffnen der Position schloss, ist kein Ausstieg. Ohne Öffnungszeit (Paritätsmodus) zählt die Position.
 */
export function exitFollowsEntry(broker: Broker, zone: ZoneDict, symbol: string, priceEntered: boolean, zonePositions: readonly Position[]): boolean {
  if (priceEntered) return true;
  if (zonePositions.length === 0 || zget(zone, 'exit_condition', 'Anlık Fiyat') === 'Anlık Fiyat') return zonePositions.length > 0;
  const running = broker.copyRatesFromPos(symbol, toTimeframe(zget(zone, 'exit_timeframe', 'M15')), 0, 1);
  if (!running || running.length === 0) return true;
  return zonePositions.some((p) => Math.trunc((p.time_msc ?? 0) / 1000) < running[0].time);
}

/** Liegt der Kurs der Zone (Mittelkurs bzw. Schlusskurs der Ausstiegskerze) in ihrem Bereich? Ohne Tick: false */
export function zoneContainsPrice(broker: Broker, zone: ZoneDict): boolean {
  const sym = zoneSymbolOf(zone);
  const bid = getCurrentMarketPrice(broker, sym, 'SELL');
  const ask = getCurrentMarketPrice(broker, sym, 'BUY');
  if (bid === null || ask === null) return false;
  const tickPrice = (bid + ask) / 2.0;
  const price = zget(zone, 'exit_condition', 'Anlık Fiyat') === 'Anlık Fiyat' ? tickPrice : closedCandleClose(broker, zone, sym, tickPrice);
  return inRange(zone, price);
}

/** Einstieg einer Zone: schon eingetreten → true; sonst tritt sie ein, wenn sie den Kurs enthält (mit Log) */
export function detectZoneEntry(broker: Broker, zone: ZoneDict, idx: number, entered: boolean, state: EngineState): boolean {
  if (entered) return true;
  if (!zoneContainsPrice(broker, zone)) return false;
  state.log('INFO', 'zone.entered', { zone: idx + 1, symbol: zoneSymbolOf(zone) });
  return true;
}
