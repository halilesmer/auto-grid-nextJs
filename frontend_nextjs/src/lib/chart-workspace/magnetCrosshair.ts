import type { MagnetMode } from 'lightweight-charts-drawing';

/**
 * Zayıf mıknatısın erişimi (px). Çizim kütüphanesinin kendi yakalaması da bu değeri kullanır (lightweight-charts-drawing 0.6.2,
 * `pa = 50`): imleç göstergesi ile tıklamada konan nokta aynı yere düşsün diye ikisi aynı kalır.
 */
export const WEAK_MAGNET_REACH_PX = 50;

export interface Ohlc { open: number; high: number; low: number; close: number }
export interface MagnetKeys { ctrl: boolean; shift: boolean }

/**
 * Geçerli mıknatıs kipi. Ctrl/⌘ ayarı tersine çevirir (kapalı → güçlü, açık → kapalı); Shift imleç göstergesini kapatır
 * (Shift ikinci noktada açı yakalamaya ayrılmıştır, kütüphane orada mıknatısı da kapatır).
 */
export function effectiveMagnet(mode: MagnetMode, keys: MagnetKeys): MagnetMode {
  if (keys.shift) return 'off';
  if (keys.ctrl) return mode === 'off' ? 'strong' : 'off';
  return mode;
}

/**
 * Çizim kütüphanesi serbest çizimde (fırça, vurgulayıcı) ve resimde mıknatıs kullanmaz (`startFreehand` yakalamadan geçmez,
 * `placementClick` resimde `dataAt` öncesinde döner). Gösterge de orada yakalamaz, yoksa çizgi imleçte olmayan yere sıçrar.
 */
export function magnetAppliesTo(kind: string, freehand: boolean | undefined): boolean {
  return kind !== 'image' && !freehand;
}

/**
 * Mumun dört seviyesinden (açılış, yüksek, düşük, kapanış) imlece en yakın olanı; mıknatıs tutmuyorsa `null`.
 * `toY` fiyatı panonun piksel satırına çevirir. Güçlü kip her zaman tutar, zayıf kip yalnız `reach` pikselin içinde.
 */
export function magnetPrice(bar: Ohlc, cursorY: number, toY: (price: number) => number | null, mode: MagnetMode, reach = WEAK_MAGNET_REACH_PX): number | null {
  if (mode === 'off') return null;
  let best: { price: number; distance: number } | null = null;
  for (const price of [bar.open, bar.high, bar.low, bar.close]) {
    const y = toY(price);
    if (y === null || !Number.isFinite(y)) continue;
    const distance = Math.abs(y - cursorY);
    if (best === null || distance < best.distance) best = { price, distance };
  }
  if (best === null) return null;
  return mode === 'strong' || best.distance < reach ? best.price : null;
}
