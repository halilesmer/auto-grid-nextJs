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

/** Pille des Durum etiketi (1215-A6): Höhe und Abstand zur Linie (px) */
export const TAG_H = 24;
export const TAG_GAP = 10;
/** Halbe Rundung der Pille: der Bağ steht im geraden Teil */
const TAG_END = 12;
/** Senkrechter Schritt beim Ausweichen (px) */
const TAG_STEP = 12;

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

export interface TagPlace {
  x: number;
  top: number;
  below: boolean;
  /** Verschiebung nach dem Begrenzen (px, links negativ) */
  shift: number;
  /** Bağ: senkrecht von der Pille (`y1`) zur Linie (`y2`), dort ein Punkt */
  leader: { x: number; y1: number; y2: number } | null;
}

/**
 * Ort der Pille bei waagerechter Verschiebung `shift` (1215-A6). Sie bleibt im Zeichenbereich, links von `maxX2` und mit dem Bağ über der Linie.
 * Über ihre ganze Breite hält sie 10 px Abstand zur Linie, die Linie bleibt also sichtbar. Hindernissen (`avoid`) weicht sie in 12-px-Schritten
 * weg von der Linie aus; ist auf ihrer Seite kein Platz, auf der anderen Seite. Reine Funktion.
 */
export function placeTag(tag: EntryTag, shift: number, height: number): TagPlace {
  const { w, h, line } = tag;
  const x0 = tag.x2 - w;
  const hasLine = tag.leader && line.length > 1;
  const lo = Math.max(2, hasLine ? line[0].x + 4 + TAG_END - w : 2);
  const hi = Math.max(lo, Math.min(tag.maxX2 - w, hasLine ? line[line.length - 1].x - TAG_END : Infinity));
  const x = Math.min(hi, Math.max(lo, x0 + shift));
  const ys = [lineYAt(line, x), lineYAt(line, x + w), ...line.filter((p) => p.x > x && p.x < x + w).map((p) => p.y)];
  const upper = Math.min(...ys), lower = Math.max(...ys);
  const topAt = (below: boolean, k: number) => (below ? lower + TAG_GAP + k * TAG_STEP : upper - TAG_GAP - h - k * TAG_STEP);
  const fits = (top: number) => top >= 2 && top + h <= height - 2 && !tag.avoid.some((o) => overlaps({ x, y: top, w, h }, o));
  let below = tag.below;
  let top = topAt(below, 0);
  search: for (const side of [tag.below, !tag.below]) {
    // Liegt die Linie außerhalb des Bildes, beginnt die Suche beim ersten Schritt, der ins Bild reicht; danach höchstens eine Bildhöhe
    const first = Math.max(0, Math.ceil(side ? (2 - lower - TAG_GAP) / TAG_STEP : (upper - TAG_GAP - height + 2) / TAG_STEP));
    for (let k = first; (k - first) * TAG_STEP <= height; k++) {
      const t = topAt(side, k);
      // weiter weg geht es nur aus dem Bild hinaus
      if (side ? t + h > height - 2 : t < 2) break;
      if (fits(t)) { below = side; top = t; break search; }
    }
  }
  let leader: TagPlace['leader'] = null;
  if (hasLine) {
    const lx = Math.max(x + TAG_END, line[0].x + 4, Math.min(x + w - TAG_END, line[line.length - 1].x, x + w / 2));
    leader = { x: lx, y1: below ? top : top + h, y2: lineYAt(line, lx) };
  }
  return { x, top, below, shift: x - x0, leader };
}

export interface Separated {
  model: DArrowModel;
  badges: DBadge[];
}

/** Verschiebt Abzeichen, D?-Abzeichen und Niveau-Schrift, bis keine Schrift mehr eine andere überdeckt */
export function separateLabels(model: DArrowModel, badges: readonly DBadge[], height: number): Separated {
  const fixed: Rect[] = [];
  const { reason, ring, level, marker } = model;
  if (reason) {
    fixed.push(textRect(reason.x2, reason.lineY + (reason.dir > 0 ? 14 : -6), reason.lineLabel, 'end'));
    if (reason.arrow && reason.arrowLabel) fixed.push(textRect(reason.arrowLabel.x, reason.arrowLabel.y, reason.arrowLabel.text, 'end'));
    fixed.push(textRect(reason.b.x + 10, reason.b.y + (reason.dir > 0 ? -9 : 17), reason.b.label, 'start'));
  }
  if (ring) fixed.push({ x: ring.x - 9, y: ring.y - 9, w: 18, h: 18 });
  if (model.arrowLabel) fixed.push(textRect(model.arrowLabel.x, model.arrowLabel.y, model.arrowLabel.text, 'end'));
  if (marker) {
    const centered = (t: string, baseline: number) => textRect(marker.anchor === 'end' ? marker.x : marker.x + (t.length * CHAR_PX) / 2, baseline, t, 'end');
    fixed.push({ x: marker.x - 6, y: marker.y - 6, w: 12, h: 12 }, centered(marker.label, marker.labelY));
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
  // Der Zielpfeil hat weder Etikett noch Kasten
  if (goal) return { model, badges: out };

  // Durum etiketi (A1.2) pill'in yerini alır; seine Stelle bestimmt `placeTag` (1215-A6), auch beim Ziehen mit denselben Hindernissen.
  // Die Niveau-Schrift hat keinen Bağ und bleibt darum zuerst nah an ihrer Linie; die Pille weicht der gezeichneten Schrift aus.
  if (model.tag) {
    const levelRect0: Rect | null = level ? textRect(level.x1 + 6, (level.y1 ?? level.y) - 6, level.label, 'start') : null;
    const levelDy0 = levelRect0 ? freeShift(levelRect0, [...fixed, ...badgeRects], height, 14) : 0;
    const levelAt = levelRect0 ? [{ ...levelRect0, y: levelRect0.y + levelDy0 }] : [];
    const tag = { ...model.tag, avoid: [...fixed, ...badgeRects, ...levelAt] };
    return { model: { ...model, tag, level: level ? { ...level, labelDy: levelDy0 } : null }, badges: out };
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
