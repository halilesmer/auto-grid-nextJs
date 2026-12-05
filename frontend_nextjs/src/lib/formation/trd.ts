/**
 * Trend (TRD): Bausteine als reine Funktionen über geschlossene Kerzen einer Zeiteinheit.
 * `buildTrend` läuft einmal von links nach rechts über die Kerzen. Bei Kerze k fließen nur Kerzen bis k ein
 * (ein Punkt entscheidet sich an der Kerze, mit der sein Fraktal fertig wird, Wechsel brauchen geschlossene Kerzen),
 * so gibt es keinen Blick in die Zukunft.
 */
import { closesBeyond, fractalIndices, otherSide, outward, wickEnd, zoneGeometry, type ZoneSide } from './frz';
import { wilderAtr } from './indicators';
import { FRZ_PARAMS, TRD_PARAMS, ruleHasNoSize, type ContextTimeframe, type TrendOptions } from './params';
import { legSplitRule } from './trdSplit';
import { zugRule, type ZugEdit, type ZugPoint } from './trdZug';
import type { FormationBar } from './types';

export type TrendDir = 'up' | 'down';
type Bars = readonly FormationBar[];

const N = FRZ_PARAMS.neighbors;

/** Arbeitszähler (Arbeitsgrenze im Test, nicht Zeit): `steps` = gelaufene Kerzen des Trendzugs über alle Läufe */
export const trendWork = { steps: 0 };

/** Richtung eines Zugs, der an einem Punkt dieser Seite endet (Hoch → aufwärts) */
export const legDir = (side: ZoneSide): TrendDir => (side === 'resistance' ? 'up' : 'down');
/** Seite des Extrems in Trendrichtung (Aufwärtstrend: Hochs) */
export const extremeSide = (dir: TrendDir): ZoneSide => (dir === 'up' ? 'resistance' : 'support');
export const counterSide = (dir: TrendDir): ZoneSide => (dir === 'up' ? 'support' : 'resistance');

/** Fertiges Fraktal als Kandidat für einen Wendepunkt (TRD-03) */
export interface TrdCand {
  idx: number;
  /** Index der Kerze, mit der das Fraktal fertig wird */
  doneAt: number;
  side: ZoneSide;
  price: number;
  /** gezeichnet: Teil des Trendzugs */
  drawn: boolean;
  /** Korrektur gegen den Trend zum Zeitpunkt des Kandidaten; null, solange es keinen Trend gab */
  isCorrection: boolean | null;
  /** Länge / Maß des Zugs (TRD-07, TRD-09); null, wenn es kein Maß gibt */
  ratio: number | null;
  /** Punkt wurde gezeichnet */
  accepted: boolean;
}

/** Gezeichneter Wendepunkt des Trendzugs */
export interface Pivot {
  idx: number;
  doneAt: number;
  side: ZoneSide;
  price: number;
  kind: 'start' | 'impulse' | 'correction';
  /** Länge des Zugs vom vorigen Punkt */
  len: number;
}

export interface TrendChange {
  /** Kerze, ab der der Wechsel gilt (zweiter Schluss) */
  k: number;
  to: TrendDir;
  /** Preis der Bezugszone (TRD-15, TRD-16) */
  refPrice: number;
  /** Index des Punkts der Bezugszone im Trendzug zum Zeitpunkt des Wechsels */
  refIdx: number;
  /** Kerzenindex dieses Punkts zum Zeitpunkt des Wechsels (der Punkt selbst kann später durch ein weiteres Extrem ersetzt werden) */
  refBar: number;
}

export interface TrendModel {
  tf: ContextTimeframe;
  bars: Bars;
  wave: (number | null)[];
  cands: TrdCand[];
  pivots: Pivot[];
  dir: TrendDir | null;
  /** Position im Trendzug, an der der laufende Trend beginnt */
  originPos: number;
  changes: TrendChange[];
  /** Schluss jenseits der Bezugszone ohne Bestätigung durch die zweite Kerze (TRD-17) */
  unconfirmedBreaks: number;
  /** laufende Reihe Schlüsse jenseits der Bezugszone am Ende der Kerzen */
  pendingRun: number;
  /** Maß der jüngsten Korrektur (TRD-09); null ohne Korrektur oder Maß */
  refCorrection: number | null;
  /** Kerzen mit Schluss jenseits des vorigen Extrems in Trendrichtung (TRD-12, TRD-30), Kerzenindizes */
  impulseBars: number[];
  /** Lebensdauer jedes je gezeichneten Wendepunkts: ab Kerze `from` bis vor Kerze `to` im Trendzug (to = Infinity: noch da) */
  spans: PivotSpan[];
}

export interface PivotSpan {
  pivot: Pivot;
  from: number;
  to: number;
}

export const lastOf = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

/** Fraktale je Kerze, mit der sie fertig werden (TRD-03) */
export function fractalsByDone(bars: Bars): Map<number, { idx: number; side: ZoneSide }[]> {
  const byDone = new Map<number, { idx: number; side: ZoneSide }[]>();
  for (const side of ['resistance', 'support'] as const) {
    for (const idx of fractalIndices(bars, side)) {
      const list = byDone.get(idx + N) ?? [];
      list.push({ idx, side });
      byDone.set(idx + N, list);
    }
  }
  return byDone;
}

export const emptyTrend = (tf: ContextTimeframe, bars: Bars, wave: (number | null)[]): TrendModel => ({
  tf,
  bars,
  wave,
  cands: [],
  pivots: [],
  dir: null,
  originPos: 0,
  changes: [],
  unconfirmedBreaks: 0,
  pendingRun: 0,
  refCorrection: null,
  impulseBars: [],
  spans: [],
});

/** Neuer Impuls: erster Schluss jenseits des vorigen Extrems in Trendrichtung (TRD-12) */
export function noteImpulse(m: TrendModel, k: number): void {
  if (!m.dir) return;
  const side = extremeSide(m.dir);
  let ext: Pivot | undefined;
  for (let i = m.pivots.length - 1; i >= 0; i--) if (m.pivots[i].side === side) { ext = m.pivots[i]; break; }
  if (ext && closesBeyond(m.bars[k], ext.price, extremeSide(m.dir))) m.impulseBars.push(k);
}

/** Bezugspunkt des Wechsels (TRD-15, TRD-16): der Gegenpunkt, an dem der laufende Impuls begann */
export function changeRef(m: TrendModel): Pivot | undefined {
  if (!m.dir) return undefined;
  const side = extremeSide(m.dir);
  let pos = -1;
  for (let i = m.pivots.length - 1; i >= 0; i--) if (m.pivots[i].side === side) { pos = i; break; }
  return pos > 0 ? m.pivots[pos - 1] : undefined;
}

/** Position in `m.cands` des Kandidaten je Kerze und Seite (der erste, wie `m.cands.find`) */
type CandIndex = Map<number, number>;
const candKey = (idx: number, side: ZoneSide): number => idx * 2 + (side === 'resistance' ? 1 : 0);

/**
 * Der Lauf ändert keinen Kandidaten, Wendepunkt oder Lebensdauer-Eintrag einer früheren Kerze: er ersetzt ihn durch eine Kopie. So teilt
 * `TrendRun.snapshot` die Objekte, ohne dass ein späterer Schritt einen Stand ändert.
 */
function setDrawn(m: TrendModel, byPoint: CandIndex, p: ZugPoint, drawn: boolean): void {
  const pos = byPoint.get(candKey(p.idx, p.side));
  if (pos !== undefined && m.cands[pos].drawn !== drawn) m.cands[pos] = { ...m.cands[pos], drawn };
}

function appendPivot(m: TrendModel, f: ZugPoint, byPoint: CandIndex, k: number): void {
  const prev = lastOf(m.pivots);
  if (prev && !m.dir) m.dir = legDir(f.side);
  let kind: Pivot['kind'] = 'start';
  if (prev) kind = legDir(f.side) === m.dir ? 'impulse' : 'correction';
  const pivot: Pivot = { ...f, kind, len: prev ? Math.abs(f.price - prev.price) : 0 };
  m.pivots.push(pivot);
  m.spans.push({ pivot, from: k, to: Infinity });
  setDrawn(m, byPoint, f, true);
}

function applyEdit(m: TrendModel, edit: ZugEdit, byPoint: CandIndex, k: number): void {
  for (const gone of m.pivots.splice(m.pivots.length - edit.cut)) {
    setDrawn(m, byPoint, gone, false);
    for (let i = m.spans.length - 1; i >= 0; i--) if (m.spans[i].pivot === gone) { m.spans[i] = { ...m.spans[i], to: k }; break; }
  }
  for (const f of edit.add) appendPivot(m, f, byPoint, k);
  // die Regel `filter` kann den Punkt streichen, an dem der laufende Trend beginnt
  m.originPos = Math.min(m.originPos, m.pivots.length - 1);
}

/** Fraktale je fertiger Kerze und ATR je Reihe und ATR-Periode; beide liest der Lauf nur */
const prepared = new WeakMap<Bars, { byDone: Map<number, { idx: number; side: ZoneSide }[]>; atr: Map<number, number[]> }>();
function preparedOf(bars: Bars, atrPeriod: number): { byDone: Map<number, { idx: number; side: ZoneSide }[]>; atr: number[] } {
  let p = prepared.get(bars);
  if (!p) prepared.set(bars, (p = { byDone: fractalsByDone(bars), atr: new Map() }));
  let atr = p.atr.get(atrPeriod);
  if (!atr) p.atr.set(atrPeriod, (atr = wilderAtr(bars, atrPeriod)));
  return { byDone: p.byDone, atr };
}

/**
 * Lauf von `buildTrend` über eine Reihe, der nach jeder Kerze anhält (`advanceTo`). Bei Kerze k liest er nur Kerzen bis k (ATR, Fraktale, die mit k fertig
 * werden, EWO der Regel), also ist der Stand nach n Kerzen derselbe wie `buildTrend` über die ersten n Kerzen. `snapshot` gibt diesen Stand als
 * eigenes Modell zurück (Kopie; der Lauf kann danach weiterlaufen).
 */
export class TrendRun {
  readonly model: TrendModel;
  private readonly opt: TrendOptions;
  private readonly bars: Bars;
  private readonly byDone: Map<number, { idx: number; side: ZoneSide }[]>;
  private readonly minLeg: (idx: number) => number;
  private readonly nextEdit: ReturnType<typeof zugRule>;
  /** Kandidaten mit `isCorrection` und ohne `accepted` je Seite, alt → neu: nur sie zählen für `folded` */
  private readonly rejected: Record<ZoneSide, TrdCand[]> = { resistance: [], support: [] };
  private readonly byPoint: CandIndex = new Map();
  private k = 0;

  /** `shared`: Fraktale und ATR je Reihe (Objekt `bars`) nur einmal rechnen; nur für eine Reihe, die sich nicht ändert (die ganze Reihe eines Kontexts) */
  constructor(tf: ContextTimeframe, bars: Bars, wave: (number | null)[], options: Partial<TrendOptions> = {}, shared = false) {
    const opt: TrendOptions = { ...TRD_PARAMS.trend, changeCloses: TRD_PARAMS.changeCloses, ...options };
    this.opt = opt;
    this.bars = bars;
    const prep = shared ? preparedOf(bars, opt.atrPeriod) : { byDone: fractalsByDone(bars), atr: wilderAtr(bars, opt.atrPeriod) };
    this.byDone = prep.byDone;
    const { atr } = prep;
    this.minLeg = (idx: number) => opt.minSize * atr[idx];
    const base = zugRule(opt, bars, this.minLeg);
    // langer Schenkel: nur die Regel `welle382` teilt; der zweite Lauf (EWO-Wellen) teilt nie
    this.nextEdit =
      opt.rule === 'welle382' && opt.legMeasure !== 'off'
        ? legSplitRule(opt, bars, base, {
            measure: opt.legMeasure,
            mult: opt.legMult,
            atrMult: opt.legAtr,
            bars: opt.legBars,
            atr,
            inner: () => {
              const run = new TrendRun(tf, bars, wave, { ...opt, rule: 'welle', legMeasure: 'off' }, shared);
              return { advanceTo: (n) => run.advanceTo(n), pivots: run.model.pivots };
            },
          })
        : base;
    this.model = emptyTrend(tf, bars, wave);
  }

  /** Anzahl der gelaufenen Kerzen */
  get position(): number {
    return this.k;
  }

  /** Läuft bis einschließlich Kerze n − 1 */
  advanceTo(n: number): void {
    while (this.k < n) this.step(this.k++);
  }

  /**
   * Stand nach den gelaufenen Kerzen als eigenes Modell, gleich `buildTrend` über diese Kerzen. Die Listen sind Kopien, ihre Einträge geteilt
   * (keiner ändert sich nach seiner Kerze, `setDrawn`). `bars` und `wave` sind die ersten `position` Werte der Reihe (die Ansicht hat sie schon).
   */
  snapshot(bars: Bars = this.model.bars.slice(0, this.k), wave: (number | null)[] = this.model.wave.slice(0, this.k)): TrendModel {
    const m = this.model;
    return {
      tf: m.tf,
      bars,
      wave,
      cands: m.cands.slice(),
      pivots: m.pivots.slice(),
      dir: m.dir,
      originPos: m.originPos,
      changes: m.changes.slice(),
      unconfirmedBreaks: m.unconfirmedBreaks,
      pendingRun: m.pendingRun,
      refCorrection: m.refCorrection,
      impulseBars: m.impulseBars.slice(),
      spans: m.spans.slice(),
    };
  }

  private step(k: number): void {
    trendWork.steps++;
    const { model: m, opt, bars, byDone, minLeg, nextEdit, rejected, byPoint } = this;
    // 1. Trendwechsel: Schlüsse jenseits des Gegenpunkts, an dem der Impuls begann (TRD-15 bis TRD-17)
    if (m.dir) {
      const ref = changeRef(m);
      if (ref) {
        if (closesBeyond(bars[k], ref.price, ref.side)) {
          m.pendingRun++;
          if (m.pendingRun >= opt.changeCloses) {
            const to: TrendDir = m.dir === 'up' ? 'down' : 'up';
            const refIdx = m.pivots.indexOf(ref);
            m.changes.push({ k, to, refPrice: ref.price, refIdx, refBar: ref.idx });
            m.dir = to;
            m.originPos = refIdx;
            m.pendingRun = 0;
            // die Züge seit der Bezugszone gehören zum neuen Trend: Impuls und Korrektur tauschen
            for (let i = refIdx < 0 ? Math.max(0, m.pivots.length + refIdx) : refIdx; i < m.pivots.length; i++) {
              const p = m.pivots[i];
              const kind: Pivot['kind'] = legDir(p.side) === to ? 'impulse' : 'correction';
              if (p.kind === kind) continue;
              const q: Pivot = { ...p, kind };
              m.pivots[i] = q;
              for (let j = m.spans.length - 1; j >= 0; j--) if (m.spans[j].pivot === p) { m.spans[j] = { ...m.spans[j], pivot: q }; break; }
            }
          }
        } else if (m.pendingRun > 0) {
          m.unconfirmedBreaks++;
          m.pendingRun = 0;
        }
      }
    }

    // 2. Fraktale, die mit Kerze k fertig werden (TRD-03)
    let batch = byDone.get(k) ?? [];
    // Außenkerze: Hoch- und Tief-Fraktal in einer Kerze; höchstens eine Seite wird ein Wendepunkt, zuerst die, die zum letzten Punkt wechselt
    const outerBar = batch.length === 2 && batch[0].idx === batch[1].idx;
    if (outerBar) {
      const prev = lastOf(m.pivots);
      batch = prev ? [...batch.filter((x) => x.side !== prev.side), ...batch.filter((x) => x.side === prev.side)] : batch.slice(0, 1);
    }
    for (const c of batch) {
      const price = wickEnd(bars[c.idx], c.side);
      const cand: TrdCand = {
        idx: c.idx,
        doneAt: k,
        side: c.side,
        price,
        drawn: false,
        isCorrection: null,
        ratio: null,
        accepted: false,
      };
      const last = lastOf(m.pivots);
      const legStart = last?.side === c.side ? m.pivots[m.pivots.length - 2] : last;
      const movesLeg = last?.side !== c.side || outward(c.side, price) > outward(c.side, last.price);
      // ein zweites, schwächeres Fraktal derselben Seite hinter einer verworfenen Korrektur zählt nicht als eigene Korrektur
      // Maßstab ist das äußerste verworfene Fraktal dieser Seite, nicht das älteste
      // Die verworfenen Korrekturen je Seite stehen in `rejected` (alt → neu); bei Gleichstand gewinnt die älteste, wie in der Suche über `m.cands`
      let folded: TrdCand | undefined;
      if (last) {
        for (const x of rejected[c.side]) {
          if (x.idx > last.idx && (!folded || outward(c.side, x.price) > outward(c.side, folded.price))) folded = x;
        }
      }
      const weaker = folded && outward(c.side, price) <= outward(c.side, folded.price);
      if (legStart && m.dir && legDir(c.side) !== m.dir && movesLeg && !weaker) {
        cand.isCorrection = true;
        if (!ruleHasNoSize(opt.rule)) {
          cand.ratio = Math.abs(price - legStart.price) / minLeg(c.idx);
          m.refCorrection = minLeg(c.idx);
        }
      }
      m.cands.push(cand);
      if (!byPoint.has(candKey(c.idx, c.side))) byPoint.set(candKey(c.idx, c.side), m.cands.length - 1);
      const edit = nextEdit(m.pivots, { idx: c.idx, doneAt: k, side: c.side, price });
      if (edit) {
        cand.accepted = true;
        applyEdit(m, edit, byPoint, k);
        if (outerBar) break;
      } else if (cand.isCorrection) rejected[c.side].push(cand);
    }

    noteImpulse(m, k);
  }
}

/** Stand eines Laufs nach n Kerzen (`TrendRun.snapshot` ohne Kopie): Bilder, deren Kerzen eine Liste nicht änderten, teilen sie mit dem Bild davor */
interface TapeFrame {
  cands: readonly TrdCand[];
  pivots: readonly Pivot[];
  spans: readonly PivotSpan[];
  changes: readonly TrendChange[];
  impulseBars: readonly number[];
  dir: TrendDir | null;
  originPos: number;
  unconfirmedBreaks: number;
  pendingRun: number;
  refCorrection: number | null;
}

/**
 * Ein Lauf über eine ganze Reihe, der den Stand nach jeder Kerze behält (1205-A2): `snapshot(n)` gleicht `buildTrend` über die ersten n Kerzen, `dirAt(n)` dessen
 * Richtung, in jeder Reihenfolge der Anfragen. Ein `TrendRun` kann nur vorwärts laufen; eine frühere Kerzenzahl brauchte einen neuen Lauf ab Kerze 0 (die Regel B fragt
 * die Einstiegsschlüsse rückwärts an). Der Lauf liest bei Kerze k nur Kerzen bis k, und ein Schritt ändert keinen Eintrag einer früheren Kerze (`setDrawn` ersetzt
 * durch eine Kopie); also ist das Bild nach n Kerzen der Stand von `buildTrend` über n Kerzen. Ein Schritt ändert die Listen nur so: Kandidaten (und mit ihnen
 * Wendepunkte und Lebensdauern) nur, wenn ein Fraktal fertig wird (`cands` wächst); Wendepunkte und Lebensdauern auch beim Trendwechsel (`changes` wächst);
 * `impulseBars` nur durch Anhängen. Unveränderte Listen teilt das Bild mit dem davor.
 * Speicher: jede Kerze, mit der ein Fraktal fertig wird, kopiert die Kandidatenliste; das wächst etwa mit dem Quadrat der Kerzenzahl. Bei den Ladetagen der Seite
 * (`LOAD_DAYS`, höchstens etwa 1400 Kerzen je Zeiteinheit) sind das etwa 4 MB je Kontext (Messung 1205-A2); für viel längere Reihen nicht gedacht.
 */
export class TrendTape {
  private readonly run: TrendRun;
  private readonly frames: TapeFrame[];
  private readonly length: number;

  /** `shared` wie bei `TrendRun`: nur für eine Reihe, die sich nicht ändert */
  constructor(tf: ContextTimeframe, bars: Bars, wave: (number | null)[], options: Partial<TrendOptions> = {}, shared = true) {
    this.run = new TrendRun(tf, bars, wave, options, shared);
    this.frames = [frameOf(this.run.model, null)];
    this.length = bars.length;
  }

  /** Bild nach n Kerzen (0 ≤ n ≤ Länge der Reihe); läuft bei Bedarf weiter */
  private frame(n: number): TapeFrame {
    if (!Number.isInteger(n) || n < 0 || n > this.length) throw new RangeError(`TrendTape: ${n} Kerzen, Reihe hat ${this.length}`);
    const { run, frames } = this;
    const m = run.model;
    while (frames.length <= n) {
      const cands = m.cands.length;
      const changes = m.changes.length;
      const impulses = m.impulseBars.length;
      run.advanceTo(frames.length);
      frames.push(frameOf(m, frames[frames.length - 1], m.cands.length !== cands, m.changes.length !== changes, m.impulseBars.length !== impulses));
    }
    return frames[n];
  }

  /** Richtung von `buildTrend` über die ersten n Kerzen */
  dirAt(n: number): TrendDir | null {
    return this.frame(n).dir;
  }

  /** Stand nach n Kerzen als eigenes Modell, tief gleich `buildTrend` über die ersten n Kerzen; die Listen sind Kopien, ihre Einträge geteilt (wie `TrendRun.snapshot`) */
  snapshot(n: number, bars: Bars = this.run.model.bars.slice(0, n), wave: (number | null)[] = this.run.model.wave.slice(0, n)): TrendModel {
    const f = this.frame(n);
    return {
      tf: this.run.model.tf,
      bars,
      wave,
      cands: f.cands.slice(),
      pivots: f.pivots.slice(),
      dir: f.dir,
      originPos: f.originPos,
      changes: f.changes.slice(),
      unconfirmedBreaks: f.unconfirmedBreaks,
      pendingRun: f.pendingRun,
      refCorrection: f.refCorrection,
      impulseBars: f.impulseBars.slice(),
      spans: f.spans.slice(),
    };
  }
}

/** Bild des laufenden Modells; `prev` null: alle Listen kopiert. `fractal`: Kandidaten kamen dazu; `change`: Trendwechsel; `impulse`: Impulskerze dazu */
function frameOf(m: TrendModel, prev: TapeFrame | null, fractal = true, change = true, impulse = true): TapeFrame {
  const moved = prev === null || fractal || change;
  return {
    cands: prev === null || fractal ? m.cands.slice() : prev.cands,
    pivots: moved ? m.pivots.slice() : prev.pivots,
    spans: moved ? m.spans.slice() : prev.spans,
    changes: prev === null || change ? m.changes.slice() : prev.changes,
    impulseBars: prev === null || impulse ? m.impulseBars.slice() : prev.impulseBars,
    dir: m.dir,
    originPos: m.originPos,
    unconfirmedBreaks: m.unconfirmedBreaks,
    pendingRun: m.pendingRun,
    refCorrection: m.refCorrection,
  };
}

export function buildTrend(
  tf: ContextTimeframe,
  bars: Bars,
  wave: (number | null)[],
  options: Partial<TrendOptions> = {},
): TrendModel {
  const run = new TrendRun(tf, bars, wave, options);
  run.advanceTo(bars.length);
  return run.model;
}

/** Längen der Züge einer Art im laufenden Trend, alt → neu */
export function lensOf(m: TrendModel, kind: 'impulse' | 'correction'): number[] {
  return m.pivots.slice(m.originPos).filter((p) => p.kind === kind).map((p) => p.len);
}

export interface TrendLine {
  /** Anker in Zeit und Preis, nach Spike-Ersatz (TRD-36) */
  a: { time: number; price: number };
  b: { time: number; price: number };
  /** Anker waren ein Spike-Docht und wurden ersetzt */
  replaced: boolean;
  /** Pivot-Positionen der Anker im Trendzug */
  posA: number;
  posB: number;
  /** Kerze der Freigabe: erster Schluss jenseits des Extrems vor dem zweiten Anker (TRD-34); vorher gibt es die Linie nicht */
  release: number;
}

/** Anker eines Punkts: bei einem Manipulationsdocht (FRZ-16) das äußerste Dochtende der direkten Nachbarn */
function anchorOf(m: TrendModel, p: Pivot): { time: number; price: number; replaced: boolean } {
  const geom = zoneGeometry(m.bars, p.idx, p.side, m.tf);
  if (!geom.manipulation) return { time: m.bars[p.idx].time, price: p.price, replaced: false };
  const nb = [p.idx - 1, p.idx + 1].filter((k) => k >= 0 && k < m.bars.length);
  let best = nb[0];
  for (const k of nb) if (outward(p.side, wickEnd(m.bars[k], p.side)) > outward(p.side, wickEnd(m.bars[best], p.side))) best = k;
  return { time: m.bars[best].time, price: wickEnd(m.bars[best], p.side), replaced: true };
}

/**
 * Positionen der Wendepunkte, durch die die Trendlinie laufen darf (TRD-34, TRD-35): die Gegenseite ab dem Trendbeginn.
 * Der Punkt direkt vor dem Trendbeginn gehört dazu: Er ist das Extrem, von dem der Trend ausgeht (Abwärtstrend: das Hoch vor dem ersten Tief),
 * und die Linie der Lehrerzeichnung beginnt dort (auch am Docht vor einem Spike, TRD-36).
 */
export function lineAnchorPositions(m: TrendModel): number[] {
  if (!m.dir) return [];
  const side = counterSide(m.dir);
  const from = Math.max(0, m.originPos - 1);
  return m.pivots.flatMap((p, pos) => (pos >= from && p.side === side ? [pos] : []));
}

/**
 * Gültige Linien des laufenden Trends, alt → neu (TRD-34, TRD-35): durch die letzten 2 Tiefs (Aufwärtstrend) bzw. Hochs.
 * Die Linie gilt erst, wenn nach dem zweiten Anker ein Schluss jenseits des Extrems davor kam (zweiter Impuls).
 */
export function trendLines(m: TrendModel): TrendLine[] {
  if (!m.dir) return [];
  const poss = lineAnchorPositions(m);
  const out: TrendLine[] = [];
  for (let j = 1; j < poss.length; j++) {
    const line = lineThrough(m, poss[j - 1], poss[j]);
    if (line) out.push(line);
  }
  return out;
}

/**
 * Linie durch zwei Wendepunkte derselben Seite an den Positionen `posA` und `posB` des Trendzugs (TRD-34 bis TRD-36). null, wenn die Punkte
 * nicht in Richtung der Gegenseite laufen (Aufwärts: zweites Tief höher) oder nach dem zweiten Punkt kein Schluss jenseits des Extrems davor kam.
 */
export function lineThrough(m: TrendModel, posA: number, posB: number): TrendLine | null {
  const first = m.pivots[posA];
  const second = m.pivots[posB];
  const side = second.side;
  const es = otherSide(side);
  const rising = outward(side, second.price) < outward(side, first.price);
  if (!rising) return null;
  const before = [...m.pivots.slice(0, posB)].reverse().find((p) => p.side === es);
  if (!before) return null;
  let release = -1;
  for (let k = second.idx + 1; k < m.bars.length; k++) {
    if (closesBeyond(m.bars[k], before.price, es)) {
      release = k;
      break;
    }
  }
  if (release < 0) return null;
  const a = anchorOf(m, first);
  const b = anchorOf(m, second);
  return { a, b, replaced: a.replaced || b.replaced, posA, posB, release };
}

export const lineAt = (line: TrendLine, time: number): number =>
  line.a.price + ((line.b.price - line.a.price) * (time - line.a.time)) / (line.b.time - line.a.time);

export interface LineScan {
  touches: number;
  /** Schluss jenseits der Linie nach dem zweiten Anker */
  violated: boolean;
}

/** Berührung (TRD-40): Docht erreicht oder durchsticht die Linie, der Schluss liegt nicht jenseits */
export function scanLine(m: TrendModel, line: TrendLine): LineScan {
  const side = counterSide(m.dir!);
  const from = m.pivots[line.posB].idx + 1;
  let touches = 0;
  let violated = false;
  // die Kerzen direkt nach dem Anker liegen noch an der Linie und zählen nicht als neue Berührung
  let prevTouch = true;
  for (let k = from; k < m.bars.length; k++) {
    const b = m.bars[k];
    const level = lineAt(line, b.time);
    const reaches = side === 'support' ? b.low <= level : b.high >= level;
    const beyond = closesBeyond(b, level, side);
    if (beyond) violated = true;
    const touch = reaches && !beyond;
    if (touch && !prevTouch) touches++;
    prevTouch = touch;
  }
  return { touches, violated };
}
