/**
 * Giriş seviyesi, tek kaynak (D oku 1201-A1): beklenen D'nin fiyatı, D okunun ucu, D? halkası, rozetler ve bantlar
 * hep bu fonksiyondan gelir. Önce formun kendi Fib seviyesine bakar (işlemin gerçekten açıldığı yer), yoksa eski sırayla
 * gider: yatay çizgi → bölge ortası → `trade.entry`.
 * Ayrı dosya: `dArrow.ts` `drawingLayout.ts`'i, `drawingLayout.ts` bunu içe aktarır (döngü olmasın).
 * Son noktası D olmayan formasyonların (CDT, LIB, OBO, TDF, 2618) beklenen girişi: `pendingEntryOf` (1208-A3).
 */
import { necklineAt } from './obo';
import type { ScanFormation } from './scan';
import type { Candidate, Drawing } from './types';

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

/** Beklenen giriş einer Formation, deren Endpunkt nicht D ist (1208-A3): wo der Preis hin muss und wie der Einstieg entsteht */
export interface PendingEntry {
  /** Preis des Einstiegs zur Zeit `time`; waagerecht überall gleich, bei Nacken- und Flaggenlinie schräg */
  priceAt: (time: number) => number;
  sloped: boolean;
  /** Beginn der Giriş çizgisi (Zeit) */
  from: number | null;
  /** `touch`: Berührung genügt; `cdt`: Berührung der Zone von H1 (mit RSI an H1 oder Umkehrkerze); `close`: eine Kerze muss jenseits schließen */
  how: 'touch' | 'cdt' | 'close';
  /** CDT: die Zone ist berührt, aber es gibt keinen Einstieg; die Regel, auf die gewartet wird (A3.3) */
  waiting: 'CDT-12' | 'CDT-13' | null;
  /** TDF: die Form ist noch nicht fertig (Flagge ohne C2, Box ohne genug Berührungen): ein Schluss allein gibt noch keinen Einstieg */
  shapeOpen?: boolean;
}

const flat = (price: number, from: number | null, how: PendingEntry['how'], waiting: PendingEntry['waiting'] = null): PendingEntry => ({ priceAt: () => price, sloped: false, from, how, waiting });

/** Gerade durch die ersten zwei Anker der Zeichnung (Nackenlinie Z-OBO-02, obere Flaggenlinie Z-TDF-01a) */
function slopedOf(d: Drawing | undefined): PendingEntry | null {
  const [a, b] = d?.anchors ?? [];
  if (!a || !b || a.time === b.time) return null;
  const times = { t1: a.time, t2: b.time };
  const point = (p: typeof a) => ({ idx: 0, price: p.price });
  return { priceAt: (time) => necklineAt(times, point(a), point(b), time), sloped: true, from: b.time, how: 'close', waiting: null };
}

/**
 * Giriş, auf den eine Formation im Aufbau wartet; `null`, wenn der Endpunkt schon erreicht ist, das Niveau fehlt oder die Formation ein D hat (dann gilt `entryLevelOf`).
 * Quellen wie in `*Checks.ts`: 2618 und Libra der Einstieg des Handels (Berührung), CDT die nahe Kante der Zone von H1 (Z-CDT-01), Kopf-Schulter die Nackenlinie
 * (Z-OBO-02), Trendfortsetzung die Kante der Aktivierung (Flagge: obere Linie Z-TDF-01a, sonst die ferne Kante der Zone von H1, Z-TDF-04).
 */
export function pendingEntryOf(c: Candidate, form: ScanFormation): PendingEntry | null {
  if (c.verdict !== 'forming' || c.pointHeld) return null;
  const drawing = (id: string) => c.drawings.find((d) => d.id === id);
  const stateOf = (id: string) => c.checks.find((k) => k.id === id)?.state;
  const buy = c.side === 'buy';
  switch (form) {
    case '2618':
    case 'LIB': {
      const price = c.trade?.entry;
      // 1214-A2.3: liegt das Ziel hinter dem Einstieg, wird der Handel nie eröffnet: keine wartende Linie
      if (c.points.K || price === null || price === undefined || c.trade?.reason.tp1 === 'targetBehind') return null;
      // die Linie beginnt am ersten Punkt: so hat ihre Beschriftung links Platz
      return flat(price, (form === 'LIB' ? c.points.P1 : c.points.H1)?.time ?? null, 'touch');
    }
    case 'CDT': {
      const zone = drawing('Z-CDT-01')?.anchors;
      if (!zone || zone.length < 2 || (c.trade?.entry ?? null) !== null) return null;
      // nahe Kante: dort, woher der Kurs kommt (Verkauf: Unterkante der Widerstandszone)
      const edge = buy ? Math.max(zone[0].price, zone[1].price) : Math.min(zone[0].price, zone[1].price);
      const reason = c.trade?.reason.entry;
      return flat(edge, zone[0].time, 'cdt', reason === 'CDT-12' || reason === 'CDT-13' ? reason : null);
    }
    case 'OBO':
      return stateOf('OBO-11') === 'unmet' ? slopedOf(drawing('Z-OBO-02')) : null;
    case 'TDF': {
      // ein Bruch vor der fertigen Form steht schon im Handel, auch wenn TDF-04 noch nicht messbar ist
      if (stateOf('TDF-04') === 'met' || (c.trade?.entry ?? null) !== null) return null;
      const shapeOpen = stateOf('TDF-04') === 'unmeasurable';
      const line = drawing('Z-TDF-01a');
      if (line) {
        const sloped = slopedOf(line);
        return sloped && { ...sloped, shapeOpen };
      }
      const zone = drawing('Z-TDF-04')?.anchors;
      if (!zone || zone.length < 2) return null;
      // ferne Kante: Kauf bricht nach oben aus, Verkauf nach unten
      return { ...flat(buy ? Math.max(zone[0].price, zone[1].price) : Math.min(zone[0].price, zone[1].price), zone[0].time, 'close'), shapeOpen };
    }
    default:
      return null;
  }
}
