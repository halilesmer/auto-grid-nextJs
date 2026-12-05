/**
 * Trendfortsetzung (TDF): Kandidaten der vier Unterformen aus den fertigen Fraktalen. Jede Unterform ist eine Pause nach H1:
 * Flagge (zwei Gegenwellen, fallende obere Linie), steigendes Dreieck (zweiter Anlauf an die Zone von H1), Schale (flache Korrektur
 * bis 0.236, mit optionalem Henkel) und Konsolidierung (Box mit Berührungen oben und unten). Die Kandidaten sind kausal: sie nutzen
 * nur fertige Fraktale der übergebenen Kerzen. Welcher Kandidat gilt, entscheidet `analyzeTdf` an den Bedingungen.
 */
import { fractalIndexView, otherSide, outward, wickEnd, zoneGeometry, type ZoneGeometry, type ZoneSide } from './frz';
import { innerExtreme, peaksOf, recentPeaksOf, type ObPoint } from './obo';
import { FRZ_PARAMS, TDF_PARAMS, type ContextTimeframe } from './params';
import { closeBeyondAfter, farEdge, lineAt, reaches } from './tdf';
import type { FormationBar } from './types';

type Bars = readonly FormationBar[];

export type TdfForm = 'flag' | 'triangle' | 'bowl' | 'box';

interface FlagBase {
  form: 'flag';
  h1: ObPoint;
  /** erstes Tief der Korrektur, zweites Hoch (unter der Zone von H1) und zweites Tief; `c2` fehlt, solange die zweite Welle nicht fertig ist */
  c1: ObPoint;
  f1: ObPoint;
  c2: ObPoint | null;
}
interface TriangleBase {
  form: 'triangle';
  h1: ObPoint;
  /** tiefstes Fraktal zwischen H1 und H2, zweites Hoch an der Zone von H1, Tief nach H2 (fehlt noch) */
  l1: ObPoint;
  h2: ObPoint;
  l2: ObPoint | null;
}
interface BowlBase {
  form: 'bowl';
  h1: ObPoint;
  /** tiefstes Fraktal der Pause und der Henkel (Tief einer zweiten kleinen Korrektur nach der Schale) */
  low: ObPoint;
  handle: ObPoint | null;
}
interface BoxBase {
  form: 'box';
  h1: ObPoint;
  /** weitere Berührungen oben (ohne H1) und alle Berührungen unten; die erste unten legt die untere Zone fest */
  tops: ObPoint[];
  bottoms: ObPoint[];
}
export type TdfBase = FlagBase | TriangleBase | BowlBase | BoxBase;

/**
 * `zoneGeometry` mit Gedächtnis: die Zone hängt nur von der Fraktalkerze, ihren direkten Nachbarn, der Seite und der Zeiteinheit ab (frz.ts). Die Basen und ihre Messung fragen dieselben
 * Zonen sehr oft (jede Änderungskerze, jede Suche der Regel B). Gemerkt je Kerze-Objekt, geprüft an denselben Nachbar-Objekten (fehlt der rechte Nachbar, ist es ein anderer Eintrag).
 * Die Zone wird nur gelesen.
 */
const zoneMemo = new WeakMap<FormationBar, { left: FormationBar | undefined; right: FormationBar | undefined; side: ZoneSide; tf: ContextTimeframe; zone: ZoneGeometry }[]>();
export function zoneAt(bars: Bars, i: number, side: ZoneSide, tf: ContextTimeframe): ZoneGeometry {
  const b = bars[i];
  const left = i > 0 ? bars[i - 1] : undefined;
  const right = i + 1 < bars.length ? bars[i + 1] : undefined;
  let list = zoneMemo.get(b);
  if (!list) zoneMemo.set(b, (list = []));
  for (const e of list) if (e.side === side && e.tf === tf && e.left === left && e.right === right) return e.zone;
  const zone = zoneGeometry(bars, i, side, tf);
  list.push({ left, right, side, tf, zone });
  return zone;
}

/** Jüngste Fraktale von `es`, jüngstes zuerst: die Kandidaten für das Impulsende H1 (das Fraktal vor der Pause) */
export function recentPeaks(bars: Bars, es: ZoneSide): ObPoint[] {
  return recentPeaksOf(bars, es, TDF_PARAMS.maxImpulses).reverse();
}

/**
 * Die Punkte `peaksOf` je Seite, einmal gerechnet: sie hängen nur von den Fraktalen der Ansicht ab (die ersten `end` Einträge der Fraktal-Liste der Reihe, `fractalIndexView`), also teilen
 * alle vorderen Teile einer Reihe mit derselben Zahl fertiger Fraktale dieselben Punkte (die Unterformen und die früheren Kerzen fragen sie oft; die Listen werden nur gelesen)
 */
const peaksMemo = new WeakMap<readonly number[], { ends: number[]; byEnd: Map<number, { last: FormationBar | undefined; out: ObPoint[] }> }>();
function peaks(bars: Bars, side: ZoneSide): ObPoint[] {
  const { list, end } = fractalIndexView(bars, side);
  let memo = peaksMemo.get(list);
  if (!memo) peaksMemo.set(list, (memo = { ends: [], byEnd: new Map() }));
  // dieselbe Kerze am letzten Fraktal (wie der Fraktal-Cache prüft, ob es dieselbe Reihe ist)
  const lastOf = (e: number) => (e > 0 ? bars[list[e - 1]] : undefined);
  const hit = memo.byEnd.get(end);
  if (hit && hit.last === lastOf(end)) return hit.out;
  // Fortsetzung der nächstkleineren gemerkten Zahl von Fraktalen: dieselbe Rechnung wie `peaksOf` (benachbarte Fraktale sind ein Punkt, das äußerste gilt), nur ab dort
  let lo = 0;
  let hi = memo.ends.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (memo.ends[mid] < end) lo = mid + 1;
    else hi = mid;
  }
  const from = lo > 0 ? memo.ends[lo - 1] : -1;
  const base = from > 0 ? memo.byEnd.get(from) : undefined;
  let out: ObPoint[];
  if (base && base.last === lastOf(from)) {
    out = base.out.slice();
    let lastIdx = list[from - 1];
    for (let m = from; m < end; m++) {
      const idx = list[m];
      const point: ObPoint = { idx, price: wickEnd(bars[idx], side) };
      if (idx - lastIdx > FRZ_PARAMS.neighbors) out.push(point);
      else if (outward(side, point.price) > outward(side, out[out.length - 1].price)) out[out.length - 1] = point;
      lastIdx = idx;
    }
  } else out = peaksOf(bars, side);
  if (!memo.byEnd.has(end)) memo.ends.splice(lo, 0, end);
  memo.byEnd.set(end, { last: lastOf(end), out });
  return out;
}

/** Punkte nach der Kerze `idx` (die Punkte stehen aufsteigend nach Kerze) */
function after(points: readonly ObPoint[], idx: number): ObPoint[] {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].idx <= idx) lo = mid + 1;
    else hi = mid;
  }
  return points.slice(lo);
}

function flagBases(bars: Bars, es: ZoneSide, tf: ContextTimeframe, h1: ObPoint): FlagBase[] {
  const cs = otherSide(es);
  const zone = zoneAt(bars, h1.idx, es, tf);
  const out: FlagBase[] = [];
  for (const c1 of after(peaks(bars, cs), h1.idx).slice(0, TDF_PARAMS.maxWaves)) {
    // F1 liegt unter der Zone von H1 (sonst ist es ein Dreieck) und die Linie H1 → F1 fällt
    const highs = after(peaks(bars, es), c1.idx).filter((p) => !reaches(es, p.price, zone) && outward(es, p.price) < outward(es, h1.price));
    for (const f1 of highs.slice(0, TDF_PARAMS.maxWaves)) {
      const brk = closeBeyondAfter(bars, es, (time) => lineAt(bars, h1, f1, time), f1.idx);
      out.push({ form: 'flag', h1, c1, f1, c2: innerExtreme(bars, cs, f1.idx, brk ?? bars.length) });
    }
  }
  return out;
}

function triangleBases(bars: Bars, es: ZoneSide, tf: ContextTimeframe, h1: ObPoint): TriangleBase[] {
  const cs = otherSide(es);
  const zone = zoneAt(bars, h1.idx, es, tf);
  const edge = farEdge(es, zone);
  const out: TriangleBase[] = [];
  const touching = after(peaks(bars, es), h1.idx).filter((p) => reaches(es, p.price, zone));
  for (const h2 of touching.slice(0, TDF_PARAMS.maxWaves)) {
    const l1 = innerExtreme(bars, cs, h1.idx, h2.idx);
    if (l1 === null) continue;
    const brk = closeBeyondAfter(bars, es, () => edge, h2.idx);
    out.push({ form: 'triangle', h1, l1, h2, l2: innerExtreme(bars, cs, h2.idx, brk ?? bars.length) });
  }
  return out;
}

function bowlBases(bars: Bars, es: ZoneSide, tf: ContextTimeframe, h1: ObPoint): BowlBase[] {
  const cs = otherSide(es);
  const edge = farEdge(es, zoneAt(bars, h1.idx, es, tf));
  const brk = closeBeyondAfter(bars, es, () => edge, h1.idx);
  const end = brk ?? bars.length;
  const low = innerExtreme(bars, cs, h1.idx, end);
  if (low === null) return [];
  // Henkel: nach der Schale ein Hoch und danach ein weiteres Tief vor dem Ausbruch
  const rise = after(peaks(bars, es), low.idx).find((p) => p.idx < end);
  const handle = rise ? (after(peaks(bars, cs), rise.idx).find((p) => p.idx < end) ?? null) : null;
  return [{ form: 'bowl', h1, low, handle }];
}

function boxBases(bars: Bars, es: ZoneSide, tf: ContextTimeframe, h1: ObPoint): BoxBase[] {
  const cs = otherSide(es);
  const zoneH = zoneAt(bars, h1.idx, es, tf);
  const edge = farEdge(es, zoneH);
  const brk = closeBeyondAfter(bars, es, () => edge, h1.idx);
  const end = brk === null ? bars.length - 1 : brk - 1;
  const lows = after(peaks(bars, cs), h1.idx).filter((p) => p.idx <= end);
  if (lows.length === 0) return [];
  const floor = zoneAt(bars, lows[0].idx, cs, tf);
  const bottoms = lows.filter((p) => reaches(cs, p.price, floor));
  const tops = after(peaks(bars, es), h1.idx).filter((p) => p.idx <= end && reaches(es, p.price, zoneH));
  return [{ form: 'box', h1, tops, bottoms }];
}

/** Alle Kandidaten der Unterformen für ein Impulsende */
export function basesFor(bars: Bars, es: ZoneSide, tf: ContextTimeframe, h1: ObPoint): TdfBase[] {
  return [...flagBases(bars, es, tf, h1), ...triangleBases(bars, es, tf, h1), ...bowlBases(bars, es, tf, h1), ...boxBases(bars, es, tf, h1)];
}
