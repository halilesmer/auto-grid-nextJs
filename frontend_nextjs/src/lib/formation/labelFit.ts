/**
 * Etiket ayırma (1124-F11.1): die Schriften am D (Abzeichen, „D?“-Abzeichen, Niveau-Schrift, Grund) überdecken sich nicht.
 * Feste Schriften (Grund an B und Linie, Ring) bleiben stehen; Abzeichen, D?-Abzeichen und Niveau-Schrift rutschen senkrecht auf die nächste freie Stelle.
 * Reine Funktion: die Breiten der Schriften sind Schätzungen (Zeichenzahl × Breite), bewusst großzügig.
 */
import type { DBadge } from './drawingLayout';
import type { DArrowModel, EntryTag } from './dArrow';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Breite eines Zeichens der 11-px-Schrift (px), bewusst etwas über dem Messwert (~5,5–6,4) */
export const CHAR_PX = 6.4;
/** Mindestabstand zwischen zwei Etiketten (px) */
const GAP = 3;
/** Schrifthöhe über und unter der Grundlinie (px): Oberkante −11, Höhe 14 */
const TEXT_TOP = 11;
const TEXT_H = 14;

export const pillWidth = (pill: { main: string; badge: string }) => (pill.main.length + pill.badge.length) * CHAR_PX + 30;

export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP;

/** Wie `overlaps`, aber `p` hat runde Ecken (Radius `r`, Vorgabe h/2 = Pille): eine Schrift schräg an einer Ecke trifft es nicht (1216-A2.1, Karte 1216-A6: Radius 8) */
export const pillOverlaps = (p: Rect, o: Rect, r = p.h / 2) => {
  if (!overlaps(p, o)) return false;
  if (overlaps({ x: p.x + r, y: p.y, w: Math.max(0, p.w - 2 * r), h: p.h }, o)) return true;
  if (overlaps({ x: p.x, y: p.y + r, w: p.w, h: Math.max(0, p.h - 2 * r) }, o)) return true;
  return [p.x + r, p.x + p.w - r].some((cx) => [p.y + r, p.y + p.h - r].some((cy) => Math.hypot(Math.max(o.x - cx, 0, cx - (o.x + o.w)), Math.max(o.y - cy, 0, cy - (o.y + o.h))) < r + GAP));
};

const textRect = (x: number, baseline: number, text: string, anchor: 'start' | 'end'): Rect => {
  const w = text.length * CHAR_PX;
  return { x: anchor === 'end' ? x - w : x, y: baseline - TEXT_TOP, w, h: TEXT_H };
};

/** Kleinste Verschiebung (0, +s, −s, +2s, …) in senkrechter Richtung, bei der `r` weder Hindernisse trifft noch den Zeichenbereich verlässt; 0, wenn es keine gibt */
export function freeShift(r: Rect, obstacles: readonly Rect[], height: number, step: number): number {
  const ok = (dy: number) => r.y + dy >= 2 && r.y + dy + r.h <= height - 2 && !obstacles.some((o) => overlaps({ ...r, y: r.y + dy }, o));
  if (ok(0)) return 0;
  for (let k = 1; k * step <= height; k++) {
    if (ok(k * step)) return k * step;
    if (ok(-k * step)) return -k * step;
  }
  return 0;
}

/** Karte des Durum etiketi (1215-A6, 1216-A6): Höhe der einzeiligen Karte und Abstand zur Linie (px) */
export const TAG_H = 24;
export const TAG_GAP = 10;
/** Kopfzeile (Name und Stand der Formation) und Trennlinie der zweizeiligen Karte: 21 + 1 + 24 = 46 px */
export const CARD_HEAD_H = 21;
/** Innenabstand links und rechts, Punkt und Abstände in der Kopfzeile (1216-A6.5: die Karte endet mit der Schrift) */
const CARD_PAD = 10;
const DOT = 7;
const DOT_GAP = 6;
const SUB_GAP = 7;
/** Eckenradius der Karte */
export const CARD_R = 8;
/** Halber Bereich, in dem der Bağ steht: er bleibt im geraden Teil der Karte */
const TAG_END = 12;
/** Senkrechter Schritt beim Ausweichen (px) */
const TAG_STEP = 12;
const EPS = 1e-6;

/** Breite einer 11-px-Schrift: Messung im Browser, sonst die großzügige Schätzung */
export type TextWidth = (text: string, weight: 500 | 600 | 700) => number;

/** Kopf der Karte: Name und Stand der gewählten Formation (ihr Abzeichen ist in der Karte aufgegangen) */
export interface CardHead {
  id: string;
  label: string;
  status: 'forming' | 'valid';
}

/** Größe der Karte: mit Kopf 46 px hoch; die Breite folgt der längeren Zeile plus 2 × 10 px, gemessen wenn `textW` da ist (1216-A6.5) */
export function sizeCard(tag: EntryTag, head: CardHead | null, textW?: TextWidth): EntryTag {
  const meas = (text: string, weight: 500 | 600 | 700) => (textW ? textW(text, weight) : text.length * CHAR_PX);
  const row = meas(tag.main, 700) + SUB_GAP + meas(tag.sub, 500);
  const top = head ? DOT + DOT_GAP + meas(head.label, 600) : 0;
  return { ...tag, head, w: Math.round(Math.max(row, top) + 2 * CARD_PAD), h: head ? CARD_HEAD_H + 1 + TAG_H : TAG_H };
}

/** Höhe der Linie bei `x`; Punkte von links nach rechts, außerhalb gilt der Endpunkt */
export function lineYAt(line: readonly { x: number; y: number }[], x: number): number {
  if (line.length === 0) return 0;
  if (x <= line[0].x) return line[0].y;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    if (x <= b.x) return b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  }
  return line[line.length - 1].y;
}

/**
 * Verschiebung der Karte gegenüber der Vorgabestelle (1216-A6): `dx` waagerecht (px); `dy` senkrecht als Abstand der Kartenmitte von der Linie
 * an ihrer Stelle, damit die Karte mit der Linie wandert, wenn der Chart sich verschiebt oder die Skala sich ändert.
 * `dy === null`: die Karte steht an der Vorgabestelle und weicht Schriften aus; ein Zahlenwert heißt „von Hand gesetzt“, dann weicht sie nicht mehr aus.
 */
export interface TagOffset {
  dx: number;
  dy: number | null;
}
export const TAG_AUTO: TagOffset = { dx: 0, dy: null };

export interface TagPlace {
  x: number;
  top: number;
  below: boolean;
  /** Verschiebung nach dem Begrenzen (px, links negativ) */
  shift: number;
  /** 12-px-Schritte weg von der Linie (0: 10 px Abstand); null, wenn keine Stelle frei war oder die Karte von Hand steht */
  steps: number | null;
  /** Bağ: senkrecht von der Karte (`y1`) zur Linie (`y2`), dort ein Punkt */
  leader: { x: number; y1: number; y2: number } | null;
  /** Die Verschiebung, die genau diese Stelle ergibt: Ausgang für das Ziehen */
  offset: { dx: number; dy: number };
  /** Höchste und tiefste Höhe der Linie unter der Karte */
  band: { upper: number; lower: number };
}

/**
 * Ort der Karte bei Verschiebung `offset` (1215-A6, 1216-A6). Sie bleibt im Zeichenbereich, links von `maxX2` und mit dem Bağ an der Linie.
 * Über ihre ganze Breite hält sie 10 px Abstand zur Linie, die Linie bleibt also sichtbar. Vorgabe: auf der Seite des D (`tag.below`), Schriften
 * (`avoid`) weicht sie in 12-px-Schritten weg von der Linie aus; ist auf ihrer Seite kein Platz, auf der anderen Seite. Von Hand gesetzt (`dy`) steht
 * sie, wo man sie ablegt; fällt sie auf die Linie, geht sie auf die Seite, auf der ihre Mitte liegt. Eine Zahl für `offset` ist `{ dx, dy: null }`. Reine Funktion.
 */
export function placeTag(tag: EntryTag, offset: TagOffset | number, height: number): TagPlace {
  const off: TagOffset = typeof offset === 'number' ? { dx: offset, dy: null } : offset;
  const { w, h, line } = tag;
  const x0 = tag.x2 - w;
  const hasLine = tag.leader && line.length > 1;
  const lo = Math.max(2, hasLine ? line[0].x + 4 + TAG_END - w : 2);
  const hi = Math.max(lo, Math.min(tag.maxX2 - w, hasLine ? line[line.length - 1].x - TAG_END : Infinity));
  const x = Math.min(hi, Math.max(lo, x0 + off.dx));
  const ys = [lineYAt(line, x), lineYAt(line, x + w), ...line.filter((p) => p.x > x && p.x < x + w).map((p) => p.y)];
  const upper = Math.min(...ys), lower = Math.max(...ys);
  const centreLine = lineYAt(line, x + w / 2);
  const topAt = (below: boolean, k: number) => (below ? lower + TAG_GAP + k * TAG_STEP : upper - TAG_GAP - h - k * TAG_STEP);
  const fits = (top: number) => top >= 2 && top + h <= height - 2 && !tag.avoid.some((o) => pillOverlaps({ x, y: top, w, h }, o, CARD_R));
  let below = tag.below;
  let top = topAt(below, 0);
  let steps: number | null = null;
  if (off.dy !== null) {
    const clamp = (v: number) => Math.max(2, Math.min(height - 2 - h, v));
    top = clamp(centreLine + off.dy - h / 2);
    if (top < lower + TAG_GAP - EPS && top + h > upper - TAG_GAP + EPS) {
      // auf der Linie abgelegt: auf die Seite, auf der die Mitte der Karte liegt, sonst auf die andere, wenn dort Platz ist
      const wantBelow = top + h / 2 > centreLine;
      const okBelow = lower + TAG_GAP + h <= height - 2, okAbove = upper - TAG_GAP >= 2 + h;
      below = wantBelow ? okBelow || !okAbove : !okAbove && okBelow;
      top = clamp(topAt(below, 0));
    } else {
      below = top + h / 2 > centreLine;
    }
  } else {
    search: for (const side of [tag.below, !tag.below]) {
      // Liegt die Linie außerhalb des Bildes, beginnt die Suche beim ersten Schritt, der ins Bild reicht; danach höchstens eine Bildhöhe
      const first = Math.max(0, Math.ceil(side ? (2 - lower - TAG_GAP) / TAG_STEP : (upper - TAG_GAP - height + 2) / TAG_STEP));
      for (let k = first; (k - first) * TAG_STEP <= height; k++) {
        const t = topAt(side, k);
        // weiter weg geht es nur aus dem Bild hinaus
        if (side ? t + h > height - 2 : t < 2) break;
        if (fits(t)) { below = side; top = t; steps = k; break search; }
      }
    }
  }
  let leader: TagPlace['leader'] = null;
  if (hasLine) {
    const lx = Math.max(x + TAG_END, line[0].x + 4, Math.min(x + w - TAG_END, line[line.length - 1].x, x + w / 2));
    leader = { x: lx, y1: below ? top : top + h, y2: lineYAt(line, lx) };
  }
  return { x, top, below, shift: x - x0, steps, leader, offset: { dx: x - x0, dy: top + h / 2 - centreLine }, band: { upper, lower } };
}

/**
 * Pfeiltaste (1216-A6): die neue Verschiebung nach einem Schritt von `step` px. Waagerecht bleibt `dy` wie es ist (steht die Karte an der Vorgabestelle,
 * weicht sie weiter aus); senkrecht wird die Karte von Hand gesetzt. Läuft sie dabei auf die Linie zu, springt sie über sie hinweg auf die andere Seite.
 */
export function nudgeTag(tag: EntryTag, offset: TagOffset, key: 'left' | 'right' | 'up' | 'down', step: number, height: number): TagOffset {
  const p = placeTag(tag, offset, height);
  if (key === 'left' || key === 'right') return { dx: p.shift + (key === 'left' ? -step : step), dy: offset.dy };
  let top = p.top + (key === 'up' ? -step : step);
  if (key === 'down' && !p.below && top + tag.h > p.band.upper - TAG_GAP + EPS) top = p.band.lower + TAG_GAP;
  if (key === 'up' && p.below && top < p.band.lower + TAG_GAP - EPS) top = p.band.upper - TAG_GAP - tag.h;
  const centreLine = lineYAt(tag.line, p.x + tag.w / 2);
  return { dx: p.shift, dy: top + tag.h / 2 - centreLine };
}

export interface Separated {
  model: DArrowModel;
  badges: DBadge[];
}

/**
 * Verschiebt Abzeichen, D?-Abzeichen und Niveau-Schrift, bis keine Schrift mehr eine andere überdeckt.
 * `textW` misst die Breite einer 11-px-Schrift im Browser (Stärke 500, 600 oder 700); ohne sie gilt die großzügige Schätzung. Gemessen werden die
 * Niveau-Schrift und die Pips-Schrift des Abstandspfeils (1216-A2.1) und die Zeilen der Karte (1216-A6.5). `head` ist die Kopfzeile der Karte.
 */
export function separateLabels(model0: DArrowModel, badges: readonly DBadge[], height: number, textW?: TextWidth, head: CardHead | null = null): Separated {
  // 1216-A6: Größe und Kopf der Karte zuerst; alles Weitere rechnet mit ihnen
  const model: DArrowModel = model0.tag ? { ...model0, tag: sizeCard(model0.tag, head, textW) } : model0;
  const fixed: Rect[] = [];
  const { reason, ring, level, marker } = model;
  if (reason) {
    fixed.push(textRect(reason.x2, reason.lineY + (reason.dir > 0 ? 14 : -6), reason.lineLabel, 'end'));
    if (reason.arrow && reason.arrowLabel) fixed.push(textRect(reason.arrowLabel.x, reason.arrowLabel.y, reason.arrowLabel.text, 'end'));
    fixed.push(textRect(reason.b.x + 10, reason.b.y + (reason.dir > 0 ? -9 : 17), reason.b.label, 'start'));
  }
  if (ring) fixed.push({ x: ring.x - 9, y: ring.y - 9, w: 18, h: 18 });
  if (model.arrowLabel) {
    const a = model.arrowLabel;
    const w = model.tag && textW ? textW(a.text, 700) + 2 : a.text.length * CHAR_PX;
    fixed.push({ x: a.x - w, y: a.y - TEXT_TOP, w, h: TEXT_H });
  }
  if (marker) {
    const centered = (t: string, baseline: number) => textRect(marker.anchor === 'end' ? marker.x : marker.x + (t.length * CHAR_PX) / 2, baseline, t, 'end');
    // Kurzer Pfeil statt des Rings (1224-A20.13): seine ganze Fläche
    const a = marker.arrow;
    fixed.push(a ? { x: a.x1 - 2, y: Math.min(a.y1, a.y2), w: a.x2 - a.x1 + 6, h: Math.abs(a.y2 - a.y1) } : { x: marker.x - 6, y: marker.y - 6, w: 12, h: 12 }, centered(marker.label, marker.labelY));
    if (marker.note) fixed.push(centered(marker.note, marker.noteY));
  }

  // Zielring und Zielabzeichen der Trendfortsetzung (1213-A1.3) stehen fest
  const { goal } = model;
  if (goal) {
    fixed.push({ x: goal.x - 6, y: goal.y - 6, w: 12, h: 12 });
    if (goal.badge) fixed.push(goal.badge);
  }

  const out = badges.map((b) => ({ ...b }));
  const rectOf = (b: DBadge): Rect => ({ x: b.bx, y: b.by, w: b.w, h: b.h });
  out.forEach((b, i) => {
    const others = out.filter((_, j) => j !== i).map(rectOf);
    b.by += freeShift(rectOf(b), [...fixed, ...others], height, 12);
  });
  const badgeRects = out.map(rectOf);
  // Der Zielpfeil ohne Etikett (nicht bei den Harmoniken) hat auch keinen Kasten
  if (goal && !model.tag) return { model, badges: out };

  // Durum etiketi (A1.2) pill'in yerini alır; seine Stelle bestimmt `placeTag` (1215-A6), auch beim Ziehen mit denselben Hindernissen.
  // Die Niveau-Schrift hat keinen Bağ und bleibt darum zuerst nah an ihrer Linie; die Pille weicht der gezeichneten Schrift aus.
  if (model.tag) {
    const base = [...fixed, ...badgeRects];
    const levelY1 = level ? (level.y1 ?? level.y) : 0;
    const levelRectAt = (x: number, baseline: number): Rect => ({ x, y: baseline - TEXT_TOP, w: textW ? textW(level!.label, 600) + 2 : level!.label.length * CHAR_PX, h: TEXT_H });
    const levelRect0 = level ? levelRectAt(level.x1 + 6, levelY1 - 6) : null;
    const levelDy0 = levelRect0 ? freeShift(levelRect0, base, height, 14) : 0;
    const levelAt = levelRect0 ? [{ ...levelRect0, y: levelRect0.y + levelDy0 }] : [];
    const tag = { ...model.tag, avoid: [...base, ...levelAt] };
    const plain: Separated = { model: { ...model, tag, level: level ? { ...level, labelDy: levelDy0 } : null }, badges: out };
    // 1216-A2.1 (A): Liegt die Niveau-Schrift an der 10-px-Stelle der Pille (schmale Formation: X kurz vor der letzten Kerze), rückt die Pille
    // nach links, bis ihr Bağ am Anfang der Linie steht, und die Schrift beginnt 4 px rechts der Pille auf ihrer Linie; liegt dort eine andere
    // Schrift, rückt sie wie bisher in 14-px-Schritten. Ist dort kein Platz für beide, bleibt es bei 10 + 12k.
    const at10 = (t: EntryTag, shift: number) => { const p = placeTag(t, shift, height); return p.steps === 0 && p.below === t.below; };
    if (!level || !model.tag.leader || model.tag.line.length < 2 || at10(tag, 0)) return plain;
    const { w, h } = model.tag;
    const free = placeTag({ ...model.tag, avoid: [] }, 0, height);
    if (!levelAt.some((r) => overlaps({ x: free.x, y: free.top, w, h }, r))) return plain;
    const right = placeTag({ ...model.tag, avoid: [] }, -1e9, height).x + w;
    const left = placeTag({ ...model.tag, x2: right, avoid: base }, 0, height);
    if (left.steps !== 0 || left.below !== model.tag.below) return plain;
    const pillRect: Rect = { x: left.x, y: left.top, w, h };
    const lx = Math.max(level.x1 + 6, right + 4);
    const levelLine = level.mid && level.y1 !== undefined && level.y2 !== undefined
      ? [{ x: level.x1, y: level.y1 }, level.mid, { x: level.x2, y: level.y2 }]
      : [{ x: level.x1, y: level.y }, { x: level.x2, y: level.y }];
    const baseline = lineYAt(levelLine, lx) - 6;
    const rect0 = levelRectAt(lx, baseline);
    const dy = freeShift(rect0, [...base, pillRect], height, 14);
    const rect = { ...rect0, y: rect0.y + dy };
    // die Schrift darf bis 4 px hinter das Linienende reichen (der Zeichenbereich endet 6 px dahinter)
    if (rect.x + rect.w > level.x2 + 4 || rect.y < 2 || rect.y + rect.h > height - 2 || [...base, pillRect].some((o) => overlaps(rect, o))) return plain;
    const moved = { ...model.tag, x2: right, avoid: [...base, rect] };
    if (!at10(moved, 0)) return plain;
    return { model: { ...model, tag: moved, level: { ...level, labelDx: lx - (level.x1 + 6), labelDy: baseline + 6 - levelY1 + dy } }, badges: out };
  }

  const w = pillWidth(model.pill);
  const pillX = Math.max(2, model.pill.x - w);
  const pillRect: Rect = { x: pillX, y: model.pill.y - 11, w, h: 22 };
  const levelRect: Rect | null = level ? textRect(level.x1 + 6, (level.y1 ?? level.y) - 6, level.label, 'start') : null;
  const pillDy = freeShift(pillRect, [...fixed, ...badgeRects, ...(levelRect ? [levelRect] : [])], height, 12);
  const pillMoved = { ...pillRect, y: pillRect.y + pillDy };
  const levelDy = levelRect ? freeShift(levelRect, [...fixed, ...badgeRects, pillMoved], height, 14) : 0;

  return {
    model: {
      ...model,
      pill: { ...model.pill, y: model.pill.y + pillDy },
      level: level ? { ...level, labelDy: levelDy } : null,
    },
    badges: out,
  };
}
