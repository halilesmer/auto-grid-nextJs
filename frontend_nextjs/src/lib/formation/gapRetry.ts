/**
 * Eksik mumlu yerin (işaretli boşluk, `partial_from`) yeniden deneme belleği (1229-A1.1): bir tarama boşluğun başında takılıp ilerlemediyse aynı yer bir sonraki M15 mumuna
 * kadar yeniden denenmez; yoksa Geçmiş penceresinin her açılışı ve her "Uygula" aynı aralığı boşuna yükler ve tarar. İlerleyen tarama başka bir başlangıç verir, o hemen
 * denenir. Yalnız oturum belleği: sayfa yenilenince bir kez daha denenir.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';

export interface GapRetry {
  /** Bu başlangıç bu M15 mumunda ilerlemeden denendi mi (`now`: MT5 saniyesi) */
  waits: (key: string, from: number, now: number) => boolean;
  /** `from`'dan başlayan deneme ilerlemedi */
  note: (key: string, from: number, now: number) => void;
}

const slotOf = (now: number): number => Math.floor(now / TIMEFRAME_SEC.M15);

export function createGapRetry(): GapRetry {
  const tried = new Map<string, number>();
  return {
    waits: (key, from, now) => tried.get(`${key}|${from}`) === slotOf(now),
    note: (key, from, now) => {
      // eski mumların denemeleri artık bir şey söylemez
      for (const [k, slot] of tried) if (slot !== slotOf(now)) tried.delete(k);
      tried.set(`${key}|${from}`, slotOf(now));
    },
  };
}

/** Sekmenin belleği: ileri tarama ve geriye tarama paylaşır */
export const gapRetry = createGapRetry();
export const gapKey = (accountId: string, setKey: string, symbol: string): string => `${accountId}|${setKey}|${symbol}`;
