/**
 * Fiyat eksenindeki Stop ve hedef etiketleri (FRM-87, 1222-B1): fiyatlar grafikte çizilenle aynıdır, giriş beklenirken de, her formasyonda.
 * Kaynak: çizimdeki `stop` / `target` yazılarının fiyatı ve işlem alanları (`trade.stop`, `tp1`, `tp2`). Saf fonksiyon, React ve grafik yok.
 */
import { FINAL_POINT, type ScanFormation } from './scan';
import type { Anchor, Candidate } from './types';

/** Preis eines Fib-Levels: zwei Anker → Ende + Level × (Start − Ende); mit drittem Anker C (fibExt) → C + Level × (B − A) */
export const fibLevelPrice = ([start, end, from]: [Anchor, Anchor, Anchor?], level: number): number =>
  from ? from.price + level * (end.price - start.price) : end.price + level * (start.price - end.price);

/** D formasyonlarının hedef (ve Cypher'de stop) fibleri */
const TARGET_FIBS = new Set(['Z-ABCD-05', 'Z-GAR-06', 'Z-BAT-06', 'Z-BUT-05', 'Z-CRB-04', 'Z-CYP-03', 'Z-CYP-07']);

export interface AxisLevel { kind: 'stop' | 'target'; price: number }

export function tradeAxisLevels(candidate: Candidate): AxisLevel[] {
  // Çizimi olmayan aday (hedefi girişin gerisinde kalan Libra): grafikte çizgi yok, etiket de yok
  if (candidate.verdict === 'invalid' || candidate.drawings.length === 0) return [];
  const trade = candidate.trade;
  let drawnStop: number | null = null;
  const targets: (number | null | undefined)[] = [trade?.tp1, trade?.tp2, trade?.tp3];
  for (const d of candidate.drawings) {
    // Giriş beklenirken (dönüş mumu) işlemde hedef yok, ama hedef fibi çizilir: adı ve fiyatı yine eksende (1230-A1.1). Bir çizimin adı ancak burada fiyatı varsa çizgiden kalkar
    if (TARGET_FIBS.has(d.id) && d.anchors.length > 1) {
      for (const level of d.levels ?? []) {
        const price = fibLevelPrice([d.anchors[0], d.anchors[1]], level);
        if (level < 0) drawnStop ??= price; // Cypher: eksi seviye stoptur
        else if (trade?.tp1 == null) targets.push(price);
      }
    }
    if (d.tool !== 'label') continue;
    const [first, second] = d.anchors;
    // İki çapalı yazı: Stop ve hedef (drawingLayout.ts, case 'label')
    if (second) targets.push(second.price);
    if (first && (second || d.label === 'stop')) drawnStop = first.price;
    else if (first && d.label === 'target') targets.push(first.price);
  }
  // Dönüş mumuyla giriş: stop bölgenin ötesinde, işlemdeki değer geçerli; yoksa çizgi (TP1 sonrası taşınan stop) önce gelir
  const first = trade?.reversal && trade.stop !== null ? trade.stop : (drawnStop ?? trade?.stop ?? null);
  // Taşınan stop: D formasyonlarında grafik de onu çizer (0102-A4, `layoutDrawings`); stop çizimi olmayan formasyonda (Trend devamı) zaten yalnız işlem bilir
  const follows = drawnStop === null || FINAL_POINT[candidate.code as ScanFormation] === 'D';
  const stop = follows && trade?.status?.stopMovedIdx !== undefined ? trade.status.stopNow : first;
  const out: AxisLevel[] = stop === null ? [] : [{ kind: 'stop', price: stop }];
  for (const price of targets) {
    if (price === null || price === undefined || out.some((l) => l.kind === 'target' && Math.abs(l.price - price) < 1e-9)) continue;
    out.push({ kind: 'target', price });
  }
  return out;
}

export type AxisKind = 'entry' | 'b' | AxisLevel['kind'];
export interface AxisSpec { kind: AxisKind; price: number; color: string }

/**
 * Eksendeki fiyatın adı (1230-A1.1): Giriş, B, Stop, Hedef ya da birden çok hedefte Hedef 1, Hedef 2. Ad fiyat etiketine bağlıdır (`createPriceLine` `title`):
 * etiketler birbirini itince ikisi birlikte kayar.
 */
export function axisNames(kinds: readonly AxisKind[], text: (key: string) => string): string[] {
  const targets = kinds.filter((k) => k === 'target').length;
  let n = 0;
  return kinds.map((kind) => {
    if (kind === 'b') return 'B';
    if (kind !== 'target' || targets < 2) return text(`formation.draw.${kind}`);
    n += 1;
    return n <= 3 ? text(`formation.draw.target${n}`) : text('formation.draw.target');
  });
}

/** Adların grafiğin sağında kapladığı en geniş yer (px): çizgiler ve yazılar ondan önce biter; ad kutusu = metin + iki yan boşluk + kenar (kütüphanenin ölçüsü) */
export const axisNameWidth = (names: readonly string[], fontSize: number, measure: (text: string) => number): number =>
  names.length === 0 ? 0 : Math.ceil(Math.max(...names.map(measure)) + 1 + (10 / 12) * fontSize);
