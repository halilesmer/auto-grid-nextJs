/**
 * Trendfortsetzung (TDF): gemeinsame Bausteine als reine Funktionen über geschlossene Kerzen einer Zeiteinheit.
 * `es` ist die Seite des Extrems in Trendrichtung (Aufwärtstrend: Widerstand, Hochs), `cs` die Gegenseite. Der Impuls endet in H1 (fertiges
 * Fraktal von `es`) und beginnt im letzten Wendepunkt von `cs` im Trendzug des Nutzers vor H1 (1203-A2.1). Die Pause danach
 * wird aktiv mit dem Körperschluss jenseits ihrer Kante in Trendrichtung. Es fließen nur Kerzen der übergebenen Liste ein, also nur
 * geschlossene Kerzen bis t. Preise laufen über `outward(Seite, Preis)`: Kauf (Hochs) und Verkauf (Tiefs) sind derselbe Code.
 */
import { closesBeyond, outward, otherSide, wickEnd, type Rect, type ZoneSide } from './frz';
import { necklineAt, type ObPoint } from './obo';
import { nearEdge } from './cdt';
import type { Pivot } from './trd';
import type { FormationBar, Side } from './types';

type Bars = readonly FormationBar[];

/** Handelsrichtung = Trendrichtung: Hochs als Extrem heißt Kauf */
export const sideOf = (es: ZoneSide): Side => (es === 'resistance' ? 'buy' : 'sell');
/** Vorzeichen der Trendrichtung im Preis */
export const signOf = (es: ZoneSide): 1 | -1 => (es === 'resistance' ? 1 : -1);

export interface Impulse {
  /** Beginn des Impulses (Mastbeginn); null ohne Wendepunkt der Gegenseite im Trendzug davor */
  s: ObPoint | null;
  /** voriger Wendepunkt von `es` im Trendzug vor S, vor dem die vorige Korrektur lag */
  prev: ObPoint | null;
  /** Mastlänge in Preis, 0 ohne Beginn */
  mast: number;
}

/**
 * Impuls zu H1 (TDF-02, TDF-10, 1203-A2.1): der Mast beginnt im letzten Wendepunkt der Gegenseite im Trendzug des Nutzers vor H1, derselben
 * Linie, die der Chart zeichnet (1105-A5.1). Ein Rücksetzer, der im Zug kein Wendepunkt ist (Regel „Fibo 382“: unter 0.382, FIB-07), teilt den
 * Mast nicht. Liegt zwischen diesem Wendepunkt und H1 ein Wendepunkt in Trendrichtung jenseits von H1, ist H1 kein Impulsende: kein Mast.
 */
export function impulseOf(es: ZoneSide, h1: ObPoint, pivots: readonly Pivot[]): Impulse {
  const cs = otherSide(es);
  let j = pivots.length - 1;
  while (j >= 0 && !(pivots[j].side === cs && pivots[j].idx < h1.idx)) j--;
  const start = j >= 0 ? pivots[j] : null;
  const beyond = start !== null && pivots.some((p) => p.side === es && p.idx > start.idx && p.idx < h1.idx && outward(es, p.price) > outward(es, h1.price));
  if (start === null || beyond) return { s: null, prev: null, mast: 0 };
  let k = j - 1;
  while (k >= 0 && pivots[k].side !== es) k--;
  const s: ObPoint = { idx: start.idx, price: start.price };
  const prev: ObPoint | null = k >= 0 ? { idx: pivots[k].idx, price: pivots[k].price } : null;
  return { s, prev, mast: Math.max(0, outward(es, h1.price) - outward(es, s.price)) };
}

/** Tiefe eines Preises als Anteil des Masts, gemessen von H1 aus (0 bei H1, 1 am Mastbeginn) */
export function depthOf(es: ZoneSide, h1: ObPoint, mast: number, price: number): number | null {
  return mast > 0 ? (outward(es, h1.price) - outward(es, price)) / mast : null;
}

/** Äußerstes Dochtende der Seite `side` in den Kerzen `from`…`to`; null ohne Kerze */
export function pauseExtreme(bars: Bars, side: ZoneSide, from: number, to: number): ObPoint | null {
  let best: ObPoint | null = null;
  for (let k = Math.max(0, from); k <= Math.min(to, bars.length - 1); k++) {
    const price = wickEnd(bars[k], side);
    if (best === null || outward(side, price) > outward(side, best.price)) best = { idx: k, price };
  }
  return best;
}

/** Gerade durch zwei Punkte, zur Zeit `time` (nach beiden Seiten verlängert) */
export function lineAt(bars: Bars, a: ObPoint, b: ObPoint, time: number): number {
  return necklineAt({ t1: bars[a.idx].time, t2: bars[b.idx].time }, a, b, time);
}

/** Erste Kerze nach `from`, die mit dem Körper jenseits der Kante (Seite `side`) schließt; null ohne solche (Docht allein zählt nicht) */
export function closeBeyondAfter(bars: Bars, side: ZoneSide, edgeAt: (time: number) => number, from: number): number | null {
  for (let k = from + 1; k < bars.length; k++) if (closesBeyond(bars[k], edgeAt(bars[k].time), side)) return k;
  return null;
}

/** Äußere Kante einer Zone der Seite `side` (Widerstand: oben, Unterstützung: unten) */
export const farEdge = (side: ZoneSide, zone: Rect): number => (side === 'resistance' ? zone.top : zone.bottom);

/** Der Docht erreicht die nahe Kante der Zone (Berührung nach CDT-05, ohne Toleranz) */
export const reaches = (side: ZoneSide, wick: number, zone: Rect): boolean => outward(side, wick) >= outward(side, nearEdge(side, zone));

/** Ein Punkt der Berührungsfolge: `top` = Berührung oben (Seite `es`), sonst unten */
export interface Touch {
  idx: number;
  top: boolean;
}

/**
 * Abwechselnd gezählte Berührungen ab dem Impulsende (TDF-28, TDF-29): oben → unten → oben → unten. Eine erneute Berührung derselben
 * Seite ohne Gegenseite dazwischen zählt nicht. Die Folge beginnt mit der ersten Berührung oben.
 */
export function alternatingCount(touches: readonly Touch[]): { top: number; bottom: number } {
  const sorted = [...touches].sort((a, b) => a.idx - b.idx);
  const chain: Touch[] = [];
  for (const t of sorted) {
    if (chain.length === 0 && !t.top) continue;
    if (chain.length === 0 || chain[chain.length - 1].top !== t.top) chain.push(t);
  }
  return { top: chain.filter((t) => t.top).length, bottom: chain.filter((t) => !t.top).length };
}
