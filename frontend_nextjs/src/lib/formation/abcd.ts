/**
 * AB=CD (ABCD): Bausteine als reine Funktionen über geschlossene Kerzen einer Zeiteinheit.
 * A, B und C sind Wendepunkte des Trendzugs (trd.ts, jeder ein fertiges Fraktal; ABCD-02 prüft B und C); D ist der äußerste Docht seit C.
 * Es fließen nur Kerzen der übergebenen Liste ein, also nur geschlossene Kerzen bis t.
 * Preise laufen über `outward(Seite, Preis)`; eine Verkaufs-Formation (B ist ein Hoch) und ihr Spiegelbild sind derselbe Code.
 */
import { otherSide, outward, wickEnd, type ZoneSide } from './frz';
import { ABCD_PARAMS } from './params';
import { legDir, type Pivot, type TrendModel } from './trd';
import { tradeSideOf } from './sig';
import type { FormationBar, Side } from './types';

type Bars = readonly FormationBar[];

export interface AbcdPoint {
  idx: number;
  price: number;
}

/** Stufe des verlängerten AB=CD (1208-A8, P6): D-Ziel bei `ratio` × AB ab C; nur Kerzen nach `after` (Schluss jenseits der Zone davor) zählen als Berührung */
export interface AbcdStage {
  ratio: number;
  after: number;
}

/** A, B, C vor der Messung: Kerzenindex und Preis */
export interface AbcdPoints {
  a: AbcdPoint;
  b: AbcdPoint;
  c: AbcdPoint;
  /** fehlt beim AB=CD am Level 1 */
  stage?: AbcdStage;
}

export interface AbcdShape extends AbcdPoints {
  /** Seite von B (Hoch = Widerstand): dort liegt D */
  es: ZoneSide;
  /** Seite von A und C */
  cs: ZoneSide;
  /** Seite des Trades am D: Verkauf, wenn B ein Hoch ist */
  side: Side;
  /** Länge AB */
  len: number;
  /** Anteil von AB, den die Korrektur B → C zurückläuft; null bei Länge 0 */
  depth: number | null;
  /** D-Ziel der trendbasierten Ausdehnung A → B → C: Level 1 (Länge CD = Länge AB), beim verlängerten AB=CD das Level der Stufe */
  level1: number;
  /** äußerster Docht in Richtung B seit C; null ohne Kerze nach C (oder der Eingabe-Punkt) */
  d: AbcdPoint | null;
  /** nur mit `stage`: eine Kerze nach der Stufe hat das Level mit Toleranz erreicht (oder das D ist eingegeben) */
  touched?: boolean;
}

/**
 * Wählt A, B, C aus den Wendepunkten: C ist einer der letzten `lookbackPivots` Wendepunkte, B und A die zwei davor.
 * Genommen wird das jüngste C, dessen AB ein Impuls des Trendzugs und dessen Korrekturtiefe die Formbedingungen ABCD-04 bis ABCD-06 erfüllt; gibt es keines,
 * der letzte Wendepunkt. Liegt ein späterer Wendepunkt schon jenseits von B, ist er das D (es zählt der äußerste Docht seit C).
 * Weniger als drei Wendepunkte: null.
 */
export function selectPoints(pivots: readonly Pivot[]): AbcdPoints | null {
  return selectOrder(pivots)[0] ?? null;
}

/** Korrekturtiefe von C in AB im erlaubten Bereich (ABCD_PARAMS.minCorrection bis `deepestC`, Regelbuch maxCorrection) */
export function depthOk(p: AbcdPoints, deepestC: number = ABCD_PARAMS.maxCorrection): boolean {
  const len = Math.abs(p.b.price - p.a.price);
  if (len === 0) return false;
  const side: ZoneSide = p.b.price > p.a.price ? 'resistance' : 'support';
  const depth = (outward(side, p.b.price) - outward(side, p.c.price)) / len;
  return depth >= ABCD_PARAMS.minCorrection && depth <= deepestC;
}

/**
 * Reihenfolge der Wahl: unter den letzten `lookbackPivots` Wendepunkten jedes C mit Impuls-AB und gültiger Korrekturtiefe, jüngstes zuerst; danach die
 * letzten drei Wendepunkte, wenn sie kein gültiges Tripel sind (ohne gültiges Tripel sind sie die Wahl). `selectPoints` ist das erste; die folgenden gelten, wenn das erste einen beim Einstieg nicht gezeigten Handel trägt (1122-A1.4 b).
 */
export function selectOrder(pivots: readonly Pivot[], deepestC: number = ABCD_PARAMS.maxCorrection): AbcdPoints[] {
  const n = pivots.length;
  if (n < 3) return [];
  const pt = (p: Pivot): AbcdPoint => ({ idx: p.idx, price: p.price });
  const at = (j: number): AbcdPoints => ({ a: pt(pivots[j - 2]), b: pt(pivots[j - 1]), c: pt(pivots[j]) });
  const out: AbcdPoints[] = [];
  // AB ist ein Impuls des Trendzugs (ABCD-01, 1126-A13.2); die Art von C ändert sich später durch Ereignisse im D-Bein, die ABCD-05 und ABCD-26 messen, nicht die Wahl
  const valid = (j: number) => pivots[j - 1].kind === 'impulse' && depthOk(at(j), deepestC);
  for (let j = n - 1; j >= Math.max(2, n - ABCD_PARAMS.lookbackPivots); j--) if (valid(j)) out.push(at(j));
  // kein gültiges Tripel an n − 1 (Tiefe oder AB kein Impuls): die letzten drei Wendepunkte zuletzt (ohne gültiges Tripel die Wahl selbst, ABCD-01 hält dann nicht)
  if (!valid(n - 1)) out.push(at(n - 1));
  return out;
}

/** Äußerster Docht auf der Seite `es` nach Kerze `from` (ohne `from`) bis Kerze `to` (einschließlich; Standard: letzte Kerze); null ohne spätere Kerze */
export function extremeAfter(bars: Bars, from: number, es: ZoneSide, to: number = bars.length - 1): AbcdPoint | null {
  let best: AbcdPoint | null = null;
  for (let k = from + 1; k <= Math.min(to, bars.length - 1); k++) {
    const price = wickEnd(bars[k], es);
    if (best === null || outward(es, price) > outward(es, best.price)) best = { idx: k, price };
  }
  return best;
}

/** Formen und Verhältnisse; `d` überschreibt den gemessenen äußersten Docht (eigene Punkte); `limit`: D wird nur bis zu dieser Kerze gemessen (Ende des Handels, 1124-A2.1) */
export function shapeOf(bars: Bars, p: AbcdPoints, d?: AbcdPoint, limit?: number): AbcdShape {
  const es: ZoneSide = p.b.price > p.a.price ? 'resistance' : 'support';
  const len = Math.abs(p.b.price - p.a.price);
  const level1 = p.c.price + (p.stage?.ratio ?? 1) * (p.b.price - p.a.price);
  // Die Kerze der Stufe und alle davor zählen nicht: das neue Level gab es erst nach ihrem Schluss
  const reachedAfter = p.stage ? extremeAfter(bars, p.stage.after, es, limit) : null;
  return {
    ...p,
    es,
    cs: otherSide(es),
    side: tradeSideOf(es),
    len,
    depth: len > 0 ? (outward(es, p.b.price) - outward(es, p.c.price)) / len : null,
    level1,
    d: d ?? extremeAfter(bars, p.c.idx, es, limit),
    ...(p.stage ? { touched: !!d || (!!reachedAfter && len > 0 && (outward(es, level1) - outward(es, reachedAfter.price)) / len <= ABCD_PARAMS.tolerance) } : {}),
  };
}

/** Preis der Ausdehnung A → B jenseits von B um `ratio` × AB (−0.272 ↔ 0.272) */
export const extensionPrice = (s: AbcdShape, ratio: number): number => s.b.price + ratio * (s.b.price - s.a.price);

/** Strecke, um die der D-Docht Level 1 verfehlt, als Anteil von AB (0, wenn Level 1 erreicht ist); null ohne D oder AB */
export function shortfall(s: AbcdShape): number | null {
  if (!s.d || s.len === 0) return null;
  return Math.max(0, outward(s.es, s.level1) - outward(s.es, s.d.price)) / s.len;
}

/** D gilt als erreicht, wenn Level 1 höchstens um die Toleranz verfehlt ist (ABCD-08) */
export const dReached = (s: AbcdShape): boolean => {
  const miss = shortfall(s);
  return miss !== null && miss <= ABCD_PARAMS.tolerance && s.touched !== false;
};

/**
 * Einstiegskerze (HDL-14): die erste Kerze nach C, die Level 1 mit Toleranz erreicht; ohne erreichtes D null. Gleiche Rechnung wie `shortfall`
 * (Anteil von AB), damit Schleife und `dReached` an der Toleranzgrenze nicht auseinanderlaufen. Ein eigenes D, dessen Preis nicht auf einem Docht
 * liegt, kann keine Kerze treffen: dann gilt die Kerze des D.
 */
export function entryIdxOf(bars: Bars, s: AbcdShape): number | null {
  if (!s.d || !dReached(s)) return null;
  const last = bars.length - 1;
  const missAt = (k: number) => Math.max(0, outward(s.es, s.level1) - outward(s.es, wickEnd(bars[k], s.es))) / s.len;
  let k = (s.stage?.after ?? s.c.idx) + 1;
  while (k <= last && missAt(k) > ABCD_PARAMS.tolerance) k++;
  return k > last ? s.d.idx : k;
}

/**
 * Level 1 innerer AB=CD-Bewegungen im D-Bein (ABCD-09, ABCD-15): je drei aufeinanderfolgende Wendepunkte nach C
 * (A' an der Seite von C, B' an der Seite von B, C' wieder an der Seite von C) ergeben D' = C' + (B' − A').
 */
export function innerLevels(trend: TrendModel, s: AbcdShape): number[] {
  const q = trend.pivots.filter((p) => p.idx > s.c.idx);
  const out: number[] = [];
  for (let i = 0; i + 2 < q.length; i++) {
    if (q[i].side === s.cs && q[i + 1].side === s.es && q[i + 2].side === s.cs) {
      out.push(q[i + 2].price + (q[i + 1].price - q[i].price));
    }
  }
  return out;
}

/** Abstand eines Preises zum Rechteck (0 = darin) */
export const gapToRect = (rect: { top: number; bottom: number }, price: number): number =>
  Math.max(rect.bottom - price, price - rect.top, 0);

/**
 * ABCD-26: der Trendzug wechselt nach C gegen das D-Bein (Verkaufs-Formation: abwärts, Kauf-Formation: aufwärts), bevor D
 * erreicht ist, und die Bezugszone des Wechsels liegt an C oder jenseits davon: der Kurs hat C gebrochen. `entryIdx` ist
 * die Kerze, die Level 1 (mit Toleranz) zuerst erreicht (Einstieg, HDL-14), null solange D nicht erreicht ist. Ein Wechsel
 * ab dieser Kerze ist der Weg zum Ziel und zählt nicht, auch wenn der äußerste Docht später noch weiterläuft.
 */
export function trendBreaksC(trend: TrendModel, s: AbcdShape, entryIdx: number | null): boolean {
  const against = legDir(s.cs);
  return trend.changes.some(
    (ch) =>
      ch.k > s.c.idx &&
      (entryIdx === null || ch.k < entryIdx) &&
      ch.to === against &&
      outward(s.cs, ch.refPrice) >= outward(s.cs, s.c.price),
  );
}

/** ABCD-25: in dieser Zeiteinheit gilt AB=CD nicht */
export const timeframeExcluded = (tf: string): boolean => ABCD_PARAMS.excludedTimeframes.includes(tf);
