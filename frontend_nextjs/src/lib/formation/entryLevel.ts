/**
 * Giriş seviyesi, tek kaynak (D oku 1201-A1): beklenen D'nin fiyatı, D okunun ucu, D? halkası, rozetler ve bantlar
 * hep bu fonksiyondan gelir. Önce formun kendi Fib seviyesine bakar (işlemin gerçekten açıldığı yer), yoksa eski sırayla
 * gider: yatay çizgi → bölge ortası → `trade.entry`.
 * Ayrı dosya: `dArrow.ts` `drawingLayout.ts`'i, `drawingLayout.ts` bunu içe aktarır (döngü olmasın).
 */
import type { ScanFormation } from './scan';
import type { Candidate } from './types';

/** D seviyesini veren Fib: çizim, `levels` içindeki yeri ve kaynak adı (ör. XA, AB, XC) */
export interface EntryFib {
  drawing: string;
  level: number;
  leg: string;
}

/** Formun giriş seviyesi, `*Checks.ts` içindeki `dTarget` / `dLevel` / `entry` ile birebir aynı fiyat (A1.6, A1.7) */
export const ENTRY_FIB: Partial<Record<ScanFormation, EntryFib>> = {
  BUT: { drawing: 'Z-BUT-01', level: 2, leg: 'XA' },
  GAR: { drawing: 'Z-GAR-03', level: 3, leg: 'AB' },
  BAT: { drawing: 'Z-BAT-02', level: 2, leg: 'XA' },
  CRB: { drawing: 'Z-CRB-01', level: 5, leg: 'XA' },
  CYP: { drawing: 'Z-CYP-02', level: 0, leg: 'XC' },
};

/** Preis eines Fib-Niveaus der Zeichnung `drawing` (Anker 1 → Anker 2: Ende + Stufe × (Start − Ende)) */
export function fibLevel(c: Candidate, drawing: string, index: number): { price: number; ratio: number } | null {
  const d = c.drawings.find((z) => z.id === drawing);
  const [start, end] = d?.anchors ?? [];
  const ratio = d?.levels?.[index];
  if (!start || !end || ratio === undefined) return null;
  return { price: end.price + ratio * (start.price - end.price), ratio };
}

export interface EntryLevel {
  price: number;
  /** Oran der Fib-Stufe mit Vorzeichen (Gartley: −0,272, wie die Fib-Zeichnung); null, wenn das Niveau nicht aus einem Fib kommt */
  ratio: number | null;
  /** Name der Strecke (XA, AB, XC); null ohne Fib */
  leg: string | null;
}

export function entryLevelOf(c: Candidate, form: ScanFormation): EntryLevel | null {
  const fib = ENTRY_FIB[form];
  if (fib) {
    const f = fibLevel(c, fib.drawing, fib.level);
    if (f) return { price: f.price, ratio: f.ratio, leg: fib.leg };
  }
  const hline = c.drawings.find((d) => d.tool === 'hline')?.anchors[0]?.price;
  const zone = c.drawings.find((d) => d.tool === 'zone')?.anchors;
  const price = hline ?? (zone && zone.length >= 2 ? (zone[0].price + zone[1].price) / 2 : (c.trade?.entry ?? null));
  return price === null || price === undefined ? null : { price, ratio: null, leg: null };
}
