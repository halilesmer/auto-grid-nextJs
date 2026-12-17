/**
 * Fraktal und Fraktal-Zone (FRZ): Bausteine als reine Funktionen über geschlossene Kerzen einer Zeiteinheit.
 * Index i = Fraktalkerze, „rechts“ sind spätere Kerzen. Die Liste enthält nur geschlossene Kerzen
 * (FormationContext.view), so gibt es keinen Blick in die Zukunft.
 */
import { FRZ_PARAMS } from './params';
import type { FormationBar } from './types';

export type ZoneSide = 'resistance' | 'support';
type Bars = readonly FormationBar[];

const N = FRZ_PARAMS.neighbors;

export const otherSide = (side: ZoneSide): ZoneSide => (side === 'resistance' ? 'support' : 'resistance');
/** Dochtende (FRZ-01): Widerstand = High, Unterstützung = Low */
export const wickEnd = (b: FormationBar, side: ZoneSide): number => (side === 'resistance' ? b.high : b.low);

/**
 * Preis, den ein Limit-Einstieg an dieser Seite erreichen muss (1214-A2.1.6, wie MT5): am Widerstand füllt ein Verkauf-Limit am Bid (Roh-Hoch),
 * an der Unterstützung ein Kauf-Limit am Ask (Ask-Schätzung, sonst Roh-Bid, sonst Tief). Ohne Bid-/Ask-Felder ist es `wickEnd`.
 * Die Struktur (äußerster Docht, H2) bleibt bei `wickEnd` der sauberen Kerze.
 */
export const fillEnd = (b: FormationBar, side: ZoneSide): number => (side === 'resistance' ? (b.bidHigh ?? b.high) : (b.askLow ?? b.bidLow ?? b.low));
/** Körperkante auf der Seite des Dochts (FRZ-11) */
const bodyEdge = (b: FormationBar, side: ZoneSide): number =>
  side === 'resistance' ? Math.max(b.open, b.close) : Math.min(b.open, b.close);
/** Schluss jenseits des Levels (FRZ-06): Widerstand darüber, Unterstützung darunter */
export const closesBeyond = (b: FormationBar, level: number, side: ZoneSide): boolean =>
  side === 'resistance' ? b.close > level : b.close < level;
const span = (b: FormationBar): number => b.high - b.low;
/** Rechnet so um, dass „weiter außen“ immer „größer“ heißt (Widerstand: Preis, Unterstützung: −Preis) */
export const outward = (side: ZoneSide, price: number): number => (side === 'resistance' ? price : -price);

export interface Rect {
  top: number;
  bottom: number;
}

/** Nachbarn der Kandidatenkerze (FRZ-02 bis FRZ-04) */
interface FractalProbe {
  leftBars: number;
  rightBars: number;
  /** Nachbarn, die jenseits des Dochtendes schließen */
  beyond: number;
}

/** Nachbarn zählen nur bis zur nächsten Datenlücke (`gapBefore`), wie im Chart (findFractals) */
export function probeFractal(bars: Bars, i: number, side: ZoneSide): FractalProbe {
  const level = wickEnd(bars[i], side);
  let leftBars = 0;
  while (leftBars < N && i - leftBars > 0 && !bars[i - leftBars].gapBefore) leftBars++;
  let rightBars = 0;
  while (rightBars < N && i + rightBars + 1 < bars.length && !bars[i + rightBars + 1].gapBefore) rightBars++;
  let beyond = 0;
  for (let k = i - leftBars; k <= i + rightBars; k++) {
    if (k !== i && closesBeyond(bars[k], level, side)) beyond++;
  }
  return { leftBars, rightBars, beyond };
}

const isFractal = (p: FractalProbe): boolean => p.leftBars === N && p.rightBars === N && p.beyond === 0;

/**
 * Fraktal-Cache (1130-A1.3): ob Kerze i ein Fraktal ist, hängt nur von den Kerzen i−N bis i+N ab. Jede Ansicht `view(tf, t)` ist ein vorderer
 * Teil derselben Reihe (dieselben Kerzenobjekte), also gilt das Ergebnis für jede längere Ansicht weiter.
 *  - Schlüssel: die erste Kerze der Reihe (Objektidentität, WeakMap) und die Seite.
 *  - Der Eintrag hält die Fraktale für alle Kerzen i < upto − N (`upto` = längste bisher gerechnete Ansicht), alt → neu.
 *  - Eine kürzere Ansicht (`asOf`-Schnitt) liest den vorderen Teil der Liste; eine längere rechnet nur die neuen Kerzen.
 *  - Ungültig bei anderen Kerzenobjekten an der ersten oder der letzten benutzten Stelle (neuer Kontext); dann beginnt er neu.
 */
interface FractalEntry {
  src: Bars;
  upto: number;
  out: number[];
}
const fractalCache = new WeakMap<FormationBar, Record<ZoneSide, FractalEntry | undefined>>();

/** Indizes aller Fraktale einer Seite, alt → neu (FRZ-01 bis FRZ-04) */
export function fractalIndices(bars: Bars, side: ZoneSide): number[] {
  const { list, end } = fractalIndexView(bars, side);
  return list.slice(0, end);
}

/**
 * Wie `fractalIndices`, ohne Kopie (1204-A2.5): die ersten `end` Einträge von `list` sind die Fraktale der Ansicht `bars`. `list` gehört dem Cache und wächst mit
 * längeren Ansichten; nur lesen, und nur sofort (eine spätere längere Ansicht hängt an).
 */
export function fractalIndexView(bars: Bars, side: ZoneSide): { list: readonly number[]; end: number } {
  const n = bars.length;
  if (n === 0) return { list: [], end: 0 };
  let slots = fractalCache.get(bars[0]);
  if (!slots) fractalCache.set(bars[0], (slots = { resistance: undefined, support: undefined }));
  let e = slots[side];
  const at = e ? Math.min(e.upto, n) - 1 : 0;
  if (e && (e.src[0] !== bars[0] || e.src[at] !== bars[at])) e = undefined;
  if (!e) slots[side] = e = { src: bars, upto: 0, out: [] };
  if (e.upto < n) {
    // Kerzen unterhalb von upto − N sind schon entschieden; ab dort fehlten die rechten Nachbarn
    for (let i = Math.max(N, e.upto - N); i < n - N; i++) {
      if (isFractal(probeFractal(bars, i, side))) e.out.push(i);
    }
    e.upto = n;
    e.src = bars;
  }
  // Kürzere Ansicht: nur Fraktale mit i < n − N (die Liste ist aufsteigend: Binärsuche statt Rückwärtslauf)
  let lo = 0;
  let hi = e.out.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (e.out[mid] < n - N) lo = mid + 1;
    else hi = mid;
  }
  return { list: e.out, end: lo };
}

type WidthRule = 'base' | 'thin' | 'wickless' | 'manipulation';

export interface ZoneGeometry extends Rect {
  /** Dochtende der Fraktalkerze */
  extreme: number;
  /** Höhe vom Dochtende bis zur Körperkante (FRZ-11) */
  baseHeight: number;
  /** FRZ-13: zu dünn; null, wenn die rechte Nachbarkerze fehlt */
  thin: boolean | null;
  /** FRZ-15: gar kein Docht */
  wickless: boolean;
  /** FRZ-16: Manipulationsdocht */
  manipulation: boolean;
  /** Regel, nach der die Breite bestimmt wurde */
  rule: WidthRule;
}

/** Zone einer Fraktalkerze (FRZ-11 mit FRZ-13 bis FRZ-16) */
export function zoneGeometry(bars: Bars, i: number, side: ZoneSide): ZoneGeometry {
  const b = bars[i];
  const left = i > 0 ? bars[i - 1] : undefined;
  const right = i + 1 < bars.length ? bars[i + 1] : undefined;
  const extreme = wickEnd(b, side);
  const baseHeight = Math.abs(extreme - bodyEdge(b, side));
  const wickless = baseHeight === 0;
  const thin = right ? baseHeight > 0 && baseHeight < FRZ_PARAMS.thinRatio * span(right) : null;
  const manipulation = baseHeight > 0 && baseHeight >= FRZ_PARAMS.manipulation.ratio * Math.abs(b.close - b.open);

  // Rechnung in Außen-Koordinaten u: weiter außen = größer. far = Dochtseite, near = zum Kurs hin.
  const uExtreme = outward(side, extreme);
  let uFar = uExtreme;
  let uNear = uExtreme - baseHeight;
  let rule: WidthRule = 'base';
  if (wickless) {
    rule = 'wickless';
    uNear = uExtreme - (left ? FRZ_PARAMS.wicklessDepth * span(left) : 0);
  } else if (manipulation && (left || right)) {
    // Außenkante: äußerstes Dochtende der direkten Nachbarn, höchstens das eigene Dochtende (1214-A2.8.2).
    // Innenkante: die innere der beiden Körperkanten, der eigenen und der äußersten Körperkante der Nachbarn
    rule = 'manipulation';
    const own = outward(side, bodyEdge(b, side));
    // Ohne Zwischenfelder: zoneGeometry läuft je Fraktal und Ansicht, Felder und Spread kosteten sichtbar GC
    let nbBody = -Infinity;
    let nbWick = -Infinity;
    if (left) {
      nbBody = outward(side, bodyEdge(left, side));
      nbWick = outward(side, wickEnd(left, side));
    }
    if (right) {
      nbBody = Math.max(nbBody, outward(side, bodyEdge(right, side)));
      nbWick = Math.max(nbWick, outward(side, wickEnd(right, side)));
    }
    uFar = Math.min(uExtreme, Math.max(own, nbWick));
    uNear = Math.min(own, nbBody);
  } else if (thin === true && right) {
    rule = 'thin';
    uNear = uExtreme - FRZ_PARAMS.thinWiden * span(right);
  }
  const rect: Rect = side === 'resistance' ? { top: uFar, bottom: uNear } : { top: -uNear, bottom: -uFar };
  return { ...rect, extreme, baseHeight, thin, wickless, manipulation, rule };
}

export interface ZoneScan {
  /** erster Schluss jenseits des Dochtendes nach der Bildung (FRZ-06) */
  firstBreak: number | null;
  /** nach dem Bruch Schluss zurück jenseits der anderen Zonenkante (FRZ-10) */
  backBreak: number | null;
  /** Dochte jenseits ohne Schluss vor dem Bruch (FRZ-08) */
  wickBreaches: number;
}

/**
 * Rechnung von scanZone: läuft von `max(from, e.k)` bis `to` und schreibt in den Eintrag (siehe `ScanEntry`).
 */
function scanRange(bars: Bars, side: ZoneSide, zone: Rect & { extreme: number }, from: number, to: number, e: ScanEntry): void {
  for (let k = Math.max(from, e.k); k < to; k++) {
    const b = bars[k];
    if (e.firstBreak === null) {
      if (closesBeyond(b, zone.extreme, side)) e.firstBreak = k;
      else if (side === 'resistance' ? b.high > zone.extreme : b.low < zone.extreme) e.breaches.push(k);
    } else if (e.backBreak === null) {
      if (side === 'resistance' ? b.close < zone.bottom : b.close > zone.top) e.backBreak = k;
    }
  }
  if (to > e.k) e.k = to;
}

/**
 * Scan-Cache (1130-A1.3). Eine Zone wird von vielen Ansichten derselben Reihe geprüft (jede Ansicht `view(tf, t)` ist ein vorderer
 * Teil der ganzen Reihe, ihre Kerzen sind dieselben Objekte). Ergebnis und Kerzenreihe bleiben gleich, nur die Rechnung entfällt:
 *  - Schlüssel: die Kerze `from` (Objektidentität, WeakMap, so fällt der Eintrag mit der Reihe weg) und je Zone Seite, Dochtende, top und bottom
 *    (Zahlenvergleich, kein Text: der Aufruf läuft zehntausendfach).
 *  - Der Eintrag hält die Prüfung bis `k` (alle Kerzen < k): erster Bruch, Rückbruch und die Indizes der Dochtverletzungen. Das ist
 *    unabhängig vom Ende der Ansicht: ein Blick auf n Kerzen nimmt nur, was vor n liegt, und rechnet weiter, wenn k < n.
 *  - Ungültig wird er, wenn die Kerzen nicht mehr dieselben Objekte sind (`src[j] !== bars[j]` bei `from` oder beim letzten benutzten
 *    Index), etwa bei einem neuen Kontext oder neu gesetzter `gapBefore`; dann beginnt er neu. Kerzen werden nie verändert.
 *  - Der `asOf`-Schnitt ist die Länge `bars.length` der Ansicht: kürzere Ansichten lesen aus dem Verlauf, ohne zu verändern.
 */
interface ScanEntry {
  side: ZoneSide;
  extreme: number;
  top: number;
  bottom: number;
  src: Bars;
  k: number;
  firstBreak: number | null;
  backBreak: number | null;
  breaches: number[];
}
const scanCache = new WeakMap<FormationBar, ScanEntry[]>();

/** Läuft von `from` (erste Kerze nach der Bildung) bis zur letzten Kerze */
export function scanZone(bars: Bars, side: ZoneSide, zone: Rect & { extreme: number }, from: number): ZoneScan {
  const n = bars.length;
  if (from >= n) return { firstBreak: null, backBreak: null, wickBreaches: 0 };
  const anchor = bars[from];
  let list = scanCache.get(anchor);
  if (!list) scanCache.set(anchor, (list = []));
  let slot = -1;
  for (let j = 0; j < list.length; j++) {
    const c = list[j];
    if (c.side === side && c.extreme === zone.extreme && c.top === zone.top && c.bottom === zone.bottom) {
      slot = j;
      break;
    }
  }
  let e: ScanEntry | undefined = slot >= 0 ? list[slot] : undefined;
  if (e && (e.src[from] !== anchor || e.src[Math.min(e.k, n) - 1] !== bars[Math.min(e.k, n) - 1])) e = undefined;
  if (!e) {
    e = { side, extreme: zone.extreme, top: zone.top, bottom: zone.bottom, src: bars, k: from, firstBreak: null, backBreak: null, breaches: [] };
    if (slot >= 0) list[slot] = e;
    else list.push(e);
  }
  if (e.k < n) {
    // Länger als alle bisherigen Ansichten: weiterrechnen. Der Eintrag zeigt danach auf die längere Reihe.
    scanRange(bars, side, zone, from, n, e);
    e.src = bars;
  }
  const firstBreak = e.firstBreak !== null && e.firstBreak < n ? e.firstBreak : null;
  const backBreak = e.backBreak !== null && e.backBreak < n ? e.backBreak : null;
  let wickBreaches = 0;
  while (wickBreaches < e.breaches.length && e.breaches[wickBreaches] < n) wickBreaches++;
  return { firstBreak, backBreak, wickBreaches };
}

/**
 * Tests der Zone (FRZ-31): eine Kerze von `from` bis `to` kommt bis auf testReach × Zonenhöhe an die Zone.
 * Ein weiterer Test zählt erst, wenn dazwischen ein Gegenfraktal (`counter`, Indizes) fertig geworden ist.
 * `skip` schließt Kerzen aus, die selbst zur Bildung der Zone gehören.
 */
export function countTests(
  bars: Bars,
  side: ZoneSide,
  zone: Rect,
  from: number,
  to: number,
  skip: (k: number) => boolean,
  counter: readonly number[],
): number {
  const reach = FRZ_PARAMS.testReach * (zone.top - zone.bottom);
  let tests = 0;
  let armed = true;
  // Kleinster Gegenfraktal-Index nach dem letzten Test; er ändert sich nur mit dem letzten Test, nicht je Kerze
  let nextCounter = Infinity;
  // Kleinstes Element > after: bei aufsteigender Liste (Ausgabe von fractalIndices oder leer) per Bisektion, sonst wie zuvor über die ganze Liste
  let ascending = true;
  for (let j = 1; j < counter.length; j++) {
    if (counter[j] < counter[j - 1]) {
      ascending = false;
      break;
    }
  }
  const counterAfter = (after: number): number => {
    if (!ascending) return counter.reduce((min, f) => (f > after && f < min ? f : min), Infinity);
    let lo = 0;
    let hi = counter.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (counter[mid] > after) hi = mid;
      else lo = mid + 1;
    }
    return lo < counter.length ? counter[lo] : Infinity;
  };
  for (let k = from; k <= to; k++) {
    if (!armed && nextCounter + N < k) armed = true;
    if (skip(k)) continue;
    const b = bars[k];
    const touch = side === 'resistance' ? b.high >= zone.bottom - reach : b.low <= zone.top + reach;
    if (touch && armed) {
      tests++;
      armed = false;
      nextCounter = counterAfter(k);
    }
  }
  return tests;
}

/**
 * Suchweg (FRZ-19): Linie am Dochtende der letzten geschlossenen Kerze, von dort nach links. Die erste Kerze, die die Linie
 * erreicht, ist die 1. Zone; jede weitere muss ein höheres High (Widerstand) bzw. tieferes Low (Unterstützung) haben.
 * `live` = Fraktale ohne Verletzung, alt → neu. Ergebnis: Indizes, nah → fern.
 */
export function searchZones(bars: Bars, side: ZoneSide, live: readonly number[]): { line: number; found: number[] } {
  const line = wickEnd(bars[bars.length - 1], side);
  const found: number[] = [];
  let threshold = line;
  for (let p = live.length - 1; p >= 0; p--) {
    const e = outward(side, wickEnd(bars[live[p]], side));
    const ok = found.length === 0 ? e >= outward(side, threshold) : e > outward(side, threshold);
    if (ok) {
      found.push(live[p]);
      threshold = wickEnd(bars[live[p]], side);
    }
  }
  return { line, found };
}

/** Lücke zwischen zwei Rechtecken; 0, wenn sie sich überlappen */
export function rectGap(a: Rect, b: Rect): number {
  return Math.max(0, Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top));
}

/** Zusammenlegen (FRZ-22): überlappend oder Lücke ≤ mergeGap × Höhe der kleineren Zone */
function shouldMerge(a: Rect, b: Rect): boolean {
  const smaller = Math.min(a.top - a.bottom, b.top - b.bottom);
  return rectGap(a, b) <= FRZ_PARAMS.mergeGap * smaller;
}

/** Gruppen über die Merge-Beziehung (transitiv); Ergebnis: Positionen je Gruppe */
export function mergeGroups(rects: readonly Rect[]): number[][] {
  const parent = rects.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  for (let a = 0; a < rects.length; a++) {
    for (let b = a + 1; b < rects.length; b++) {
      if (shouldMerge(rects[a], rects[b])) parent[find(b)] = find(a);
    }
  }
  const groups = new Map<number, number[]>();
  rects.forEach((_, k) => {
    const root = find(k);
    groups.set(root, [...(groups.get(root) ?? []), k]);
  });
  return [...groups.values()];
}

/** Stärke aus Tests und Zonen ineinander (FRZ-29, FRZ-32, FRZ-34): 0 potenziell, 1 stark, 2 sehr stark */
export function strengthOf(tests: number, nest: number): 0 | 1 | 2 {
  if (tests >= FRZ_PARAMS.veryStrongTests || nest >= FRZ_PARAMS.veryStrongNest) return 2;
  if (tests >= FRZ_PARAMS.strongTests || nest >= FRZ_PARAMS.strongNest) return 1;
  return 0;
}
