import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import type { ContextTimeframe } from './params';

/**
 * Lesetakt der Favoritensuche (1202-A12.9): ein (Konto, Produkt, Zeiteinheit)-Paar wird nur gelesen, wenn seit dem
 * letzten erfolgreichen Lesen eine neue Kerze dieser Zeiteinheit begonnen hat. Sonst gilt die gemerkte Antwort.
 * Bedeutung für die Anzeige: die entstehende H1-, H4- und D1-Kerze ist höchstens so alt wie ihre Zeiteinheit
 * (M15 ist immer frisch; die Suchzeit kommt aus der M15-Kerze).
 */

/** Beginn der Kerze von `tf`, in der `nowSec` (Brokerzeit, Sekunden) liegt */
export const candleSlot = (tf: ContextTimeframe, nowSec: number): number => {
  const sec = TIMEFRAME_SEC[tf];
  return Math.floor(nowSec / sec) * sec;
};

interface Cached<T> {
  slot: number;
  value: T;
}

/** Schlüssel: `${Konto}|${Produkt}|${Zeiteinheit}` */
export type TfCache<T> = Map<string, Cached<T>>;

/**
 * Liest über `read`, wenn für `key` keine Antwort aus der Kerze von `nowSec` gemerkt ist.
 * Gemerkt wird nur eine vollständige Antwort: ein Fehler (wirft) und eine Antwort mit fehlenden Kerzen
 * gelten nicht als gelesen, das Paar wird im nächsten Durchlauf erneut gelesen.
 */
export async function readTf<T extends { missing: readonly unknown[] }>(
  cache: TfCache<T>,
  key: string,
  tf: ContextTimeframe,
  nowSec: number,
  read: () => Promise<T>,
): Promise<T> {
  const slot = candleSlot(tf, nowSec);
  const hit = cache.get(key);
  if (hit && hit.slot === slot) return hit.value;
  const value = await read();
  if (value.missing.length === 0) cache.set(key, { slot, value });
  else cache.delete(key);
  return value;
}

/** Entfernt die Einträge von Produkten, die nicht mehr gesucht werden, und die anderer Konten */
export function pruneTfCache<T>(cache: TfCache<T>, accountId: string, symbols: readonly string[]): void {
  const keep = new Set(symbols.map((s) => `${accountId}|${s}|`));
  for (const key of [...cache.keys()]) {
    const prefix = key.slice(0, key.lastIndexOf('|') + 1);
    if (!keep.has(prefix)) cache.delete(key);
  }
}
