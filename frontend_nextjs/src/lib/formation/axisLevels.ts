/**
 * Fiyat eksenindeki Stop ve hedef etiketleri (FRM-87, 1222-B1): fiyatlar grafikte çizilenle aynıdır, giriş beklenirken de, her formasyonda.
 * Kaynak: çizimdeki `stop` / `target` yazılarının fiyatı ve işlem alanları (`trade.stop`, `tp1`, `tp2`). Saf fonksiyon, React ve grafik yok.
 */
import type { Candidate } from './types';

export interface AxisLevel { kind: 'stop' | 'target'; price: number }

export function tradeAxisLevels(candidate: Candidate): AxisLevel[] {
  // Çizimi olmayan aday (hedefi girişin gerisinde kalan Libra): grafikte çizgi yok, etiket de yok
  if (candidate.verdict === 'invalid' || candidate.drawings.length === 0) return [];
  const trade = candidate.trade;
  let drawnStop: number | null = null;
  const targets: (number | null | undefined)[] = [trade?.tp1, trade?.tp2];
  for (const d of candidate.drawings) {
    if (d.tool !== 'label') continue;
    const [first, second] = d.anchors;
    // İki çapalı yazı: Stop ve hedef (drawingLayout.ts, case 'label')
    if (second) targets.push(second.price);
    if (first && (second || d.label === 'stop')) drawnStop = first.price;
    else if (first && d.label === 'target') targets.push(first.price);
  }
  // Dönüş mumuyla giriş: stop bölgenin ötesinde, işlemdeki değer geçerli; yoksa çizgi (TP1 sonrası taşınan stop) önce gelir
  const stop = trade?.reversal && trade.stop !== null ? trade.stop : (drawnStop ?? trade?.stop ?? null);
  const out: AxisLevel[] = stop === null ? [] : [{ kind: 'stop', price: stop }];
  for (const price of targets) {
    if (price === null || price === undefined || out.some((l) => l.kind === 'target' && Math.abs(l.price - price) < 1e-9)) continue;
    out.push({ kind: 'target', price });
  }
  return out;
}
