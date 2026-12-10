/**
 * Vollständige Umkehrprüfung am Formationspunkt (BUT-16, CRB-16, GAR, BAT, CYP, ABCD-20, CDT-13):
 * Struktur des Engulf (SIG-23, SIG-25) mit volumenstarker umschlossener Kerze (SIG-24) und volumenstarken Engulf-Kerzen
 * bei zwei Kerzen (SIG-25), dazu der Ort (SIG-26): ein Docht der Engulf-Kerzen liegt am Formationspunkt.
 * Das Regelbuch nennt keine zeitliche Grenze; geprüft werden alle Kerzen ab der Kerze des Punkts.
 */
import { gapToRect } from './abcd';
import type { CandleTimeframe, ContextTimeframe } from './params';
import { ABCD_PARAMS } from './params';
import { touches, type Env } from './reasons';
import { engulfAt, zoneSideOf, type Engulf } from './sig';
import type { TimeframeView } from './context';
import { seriesOf } from './trdFormation';
import type { Rect } from './frz';
import type { CheckState, Side } from './types';

export interface ReversalAnchor {
  idx: number;
  price: number;
}

/**
 * Umkehrkerze in Trade-Richtung ab der Kerze von `anchor` (Index in `tf`) in den Zeiteinheiten `scans`.
 * Ort = Band um den Preis des Punkts (`ABCD_PARAMS.nearAtr` × ATR der Formations-Zeiteinheit) und Fraktalzonen der
 * Trade-Seite, die höchstens so weit vom Punkt entfernt liegen. Ohne ATR oder bei unbekannter Volumenstärke nicht messbar.
 */
export function reversalAt(env: Env, tf: ContextTimeframe, side: Side, anchor: ReversalAnchor, scans: readonly CandleTimeframe[]): CheckState {
  return reversalCandleAt(env, tf, side, anchor, scans).state;
}

/** Die erste gefundene Umkehrkerze: Zeiteinheit, Schluss der letzten Engulf-Kerze und ihre Spitze (Kauf: tiefstes Tief der Engulf-Kerzen, Verkauf: höchstes Hoch) */
export interface ReversalCandle {
  state: CheckState;
  /** Zeiteinheit der Engulf-Kerze: die der Formation oder die tiefere (unter M15 auch M5) */
  tf?: CandleTimeframe;
  close?: number;
  tip?: number;
  /** Öffnungszeit der Engulf-Kerze (Zeiteinheit `tf`) */
  time?: number;
}

/** Wie `reversalAt`, liefert bei ☑ zusätzlich die Kerze selbst; `reversalAt` gibt nur den Zustand zurück */
export function reversalCandleAt(env: Env, tf: ContextTimeframe, side: Side, anchor: ReversalAnchor, scans: readonly CandleTimeframe[]): ReversalCandle {
  const { first, unknown } = scanReversals(env, tf, side, anchor, scans, true);
  return first ?? { state: unknown ? 'unmeasurable' : 'unmet' };
}

/**
 * Alle Umkehrkerzen (☑) ab der Kerze von `anchor`, in der Reihenfolge der Zeiteinheiten `scans` und dann der Zeit; leer ohne ATR. Der Ort ist nur das Band um den Preis
 * des Punkts, ohne Fraktalzonen: die Zonen ändern sich mit der Zeit (Bruch, Umkehr), und ein Einstieg darf sich später nicht mehr ändern (kein Blick in die Zukunft).
 */
export function reversalCandlesAt(env: Env, tf: ContextTimeframe, side: Side, anchor: ReversalAnchor, scans: readonly CandleTimeframe[]): ReversalCandle[] {
  return scanReversals(env, tf, side, anchor, scans, false, false).all;
}

/** Merkzettel der Engulf-Kerzen je Reihe (1203-P1.16); `on = false` prüft jede Kerze bei jedem Aufruf neu (Vergleich im Test) */
export const reversalMemo = { on: true };
/** Zähler: geprüfte Kerzen (`engulfAt`) aller Suchen nach Umkehrkerzen */
export const reversalWork = { read: 0 };

/** Engulf-Kerzen einer Seite in einer Reihe, alle Kerzen bis vor `scanned` geprüft, aufsteigend nach letzter Kerze */
interface EngulfList {
  scanned: number;
  list: Engulf[];
}
const engulfLists = new WeakMap<TimeframeView, Record<Side, EngulfList>>();

/**
 * Die Engulf-Kerzen der Reihe, deren vorderer Teil `view` ist, bis mindestens zur letzten Kerze von `view` geprüft; null, wenn `view` kein gemeldeter vorderer Teil ist.
 * Ein Engulf hängt nur von seinen Kerzen und der Volumenstärke bis dahin ab (`engulfAt` liest k − 2 bis k, `wideRange` ist kausal): jede Ansicht derselben Reihe
 * liest die Einträge vor ihrer Länge, eine längere prüft nur die neuen Kerzen. Ort und Volumenstärke prüft der Aufrufer je Punkt. `bars`: die Kerzen der ganzen Reihe
 * (die Liste kann über die Ansicht hinausreichen).
 */
function engulfsOf(view: TimeframeView, side: Side): { list: Engulf[]; bars: TimeframeView['bars'] } | null {
  const full = seriesOf(view);
  const n = view.bars.length;
  if (!full || n > full.bars.length || (n > 0 && full.bars[n - 1] !== view.bars[n - 1])) return null;
  let bySide = engulfLists.get(full);
  if (!bySide) engulfLists.set(full, (bySide = { buy: { scanned: 0, list: [] }, sell: { scanned: 0, list: [] } }));
  const m = bySide[side];
  for (let k = m.scanned; k < n; k++) {
    reversalWork.read++;
    const e = engulfAt(view.bars, view.wide, k, side);
    if (e) m.list.push(e);
  }
  m.scanned = Math.max(m.scanned, n);
  return { list: m.list, bars: full.bars };
}

/**
 * Volumenstarke Engulf-Kerzen (SIG-23 bis SIG-25) der Zeiteinheit `x`, deren letzte Kerze ab `from` öffnet: ihre Öffnungszeit und die Kerzen
 * (für den Ort, den der Aufrufer prüft). Kausal: jede hängt nur an Kerzen bis zu ihr.
 */
export function strongEngulfs(env: Env, x: CandleTimeframe, side: Side, from: number): { time: number; bars: TimeframeView['bars'] }[] {
  const view = env.views.get(x);
  if (!view) return [];
  const strong = (e: Engulf) => e.prevWide === true && (e.count === 1 || e.engulfWide === true);
  const out: { time: number; bars: TimeframeView['bars'] }[] = [];
  const add = (e: Engulf) => {
    if (strong(e)) out.push({ time: view.bars[e.idx].time, bars: view.bars.slice(e.prevIdx, e.idx + 1) });
  };
  const memo = reversalMemo.on ? engulfsOf(view, side) : null;
  if (memo) {
    for (let j = firstEngulfFrom(memo.list, memo.bars, from); j < memo.list.length && memo.list[j].idx < view.bars.length; j++) add(memo.list[j]);
    return out;
  }
  for (let k = firstAtOrAfter(view.bars, from); k < view.bars.length; k++) {
    const e = engulfAt(view.bars, view.wide, k, side);
    if (e) add(e);
  }
  return out;
}

/** Erster Engulf, dessen letzte Kerze ab `time` öffnet (Liste aufsteigend), sonst die Länge */
function firstEngulfFrom(list: readonly Engulf[], bars: readonly { time: number }[], time: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[list[mid].idx].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Erste Kerze mit Öffnungszeit ab `time` (aufsteigend), sonst die Länge */
function firstAtOrAfter(bars: readonly { time: number }[], time: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Umkehrkerze aus einem Engulf am Ort `places` (☑), `unknown` bei unbekannter Volumenstärke, sonst null (Engulf-Kerzen nicht volumenstark oder nicht am Ort) */
function candleOf(view: TimeframeView, e: Engulf, side: Side, places: readonly Rect[]): ReversalCandle | 'unknown' | null {
  const strong = [e.prevWide, ...(e.count === 2 ? [e.engulfWide] : [])];
  if (strong.some((w) => w === false)) return null;
  let at = false;
  for (let i = e.prevIdx; i <= e.idx && !at; i++) if (places.some((r) => touches(r, view.bars[i]))) at = true;
  if (!at) return null;
  if (strong.some((w) => w === null)) return 'unknown';
  let tip = side === 'buy' ? Infinity : -Infinity;
  for (let i = e.prevIdx + 1; i <= e.idx; i++) tip = side === 'buy' ? Math.min(tip, view.bars[i].low) : Math.max(tip, view.bars[i].high);
  return { state: 'met', tf: view.tf as CandleTimeframe, close: view.bars[e.idx].close, tip, time: view.bars[e.idx].time };
}

function scanReversals(
  env: Env,
  tf: ContextTimeframe,
  side: Side,
  anchor: ReversalAnchor,
  scans: readonly CandleTimeframe[],
  firstOnly: boolean,
  withZones = true,
): { first: ReversalCandle | null; all: ReversalCandle[]; unknown: boolean } {
  const none = { first: { state: 'unmeasurable' as CheckState }, all: [], unknown: false };
  const base = env.views.get(tf);
  const atr = base ? (base.atr[anchor.idx] ?? null) : null;
  if (!base || atr === null) return none;
  const near = ABCD_PARAMS.nearAtr * atr;
  const places: Rect[] = [{ top: anchor.price + near, bottom: anchor.price - near }];
  for (const z of withZones ? [...env.frz.zones, ...env.frz.reversed] : []) {
    if (z.side === zoneSideOf(side) && scans.includes(z.tf) && gapToRect(z.rect, anchor.price) <= near) places.push(z.rect);
  }
  const from = base.bars[anchor.idx].time;
  let unknown = false;
  const all: ReversalCandle[] = [];
  for (const x of scans) {
    const view = env.views.get(x);
    if (!view) continue;
    // Engulf-Kerzen ab der Kerze des Punkts: aus der Liste der Reihe (gemerkt) oder Kerze für Kerze
    const memo = reversalMemo.on ? engulfsOf(view, side) : null;
    const engulfs: Iterable<Engulf> = memo
      ? (function* () {
          const { list, bars } = memo;
          for (let j = firstEngulfFrom(list, bars, from); j < list.length && list[j].idx < view.bars.length; j++) yield list[j];
        })()
      : (function* () {
          for (let k = firstAtOrAfter(view.bars, from); k < view.bars.length; k++) {
            reversalWork.read++;
            const e = engulfAt(view.bars, view.wide, k, side);
            if (e) yield e;
          }
        })();
    for (const e of engulfs) {
      const hit = candleOf(view, e, side, places);
      if (hit === null) continue;
      if (hit === 'unknown') unknown = true;
      else {
        if (firstOnly) return { first: hit, all: [hit], unknown };
        all.push(hit);
      }
    }
  }
  return { first: null, all, unknown };
}
