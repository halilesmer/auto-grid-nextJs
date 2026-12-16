/**
 * Durum etiketi als Karte (1215-A6, 1216-A6): Vorgabestelle 10 px rechts der letzten Kerze und 10 px von der Linie auf der Seite des D (Verkauf darüber,
 * Kauf darunter), Bağ mit Punkt zur Linie, Verschiebung nach allen Seiten mit Grenzen, Ausweichen weg von der Linie, Größe nach der Schrift.
 * Reine Funktionen, ohne Browser: dArrow.ts + labelFit.ts.
 * FRM-49 D-Pfeil vor dem D
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeBut } from '../../src/lib/formation/butChecks';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import { layoutDArrow, type EntryTag } from '../../src/lib/formation/dArrow';
import type { DBadge } from '../../src/lib/formation/drawingLayout';
import { CARD_HEAD_H, CARD_R, CHAR_PX, TAG_GAP, TAG_H, lineYAt, nudgeTag, pillOverlaps, placeTag, separateLabels, sizeCard } from '../../src/lib/formation/labelFit';
import { DEFAULT_ENTRY_SETTINGS, type EntrySettings } from '../../src/lib/formation/entrySettings';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { pipOf } from '../../src/lib/formation/xabcd';
import { translate } from '../../src/i18n/translate';
import { named, trendOf } from '../fixtures/formation-trend';
import { POINT_CASES, loadPointCase } from '../fixtures/formation-point-arrow';
import { layoutExpectedD } from '../../src/lib/formation/drawingLayout';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-49' }, fn);
const H4 = 14400;
const WIDTH = 2000;
const HEIGHT = 600;
const at = (iso: string) => Date.parse(`${iso}:00Z`) / 1000;
const ANALYZE = { BUT: analyzeBut, GAR: analyzeGar } as const;

function setup(form: keyof typeof ANALYZE, name: string, iso: string) {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const ctx = new FormationContext(fixture.symbol, { H4: fixture.bars }, { trend: trendOf(fixture.bars) });
  const t = at(iso);
  const candidate = ANALYZE[form](ctx, t).find((a) => a.tf === 'H4')!.candidate;
  const last = fixture.bars.filter((b) => b.time + H4 <= t).slice(-1)[0];
  const pip = pipOf(fixture.symbol);
  // Die letzte Kerze steht bei x = 1500, der letzte Schluss in der Mitte der Höhe
  const x = (time: number) => 1500 + ((time - last.time) / H4) * 8;
  const y = (price: number) => HEIGHT / 2 - (price - last.close) * (5 / pip);
  const arrow = (opts: Partial<EntrySettings> = {}, live?: number | null) =>
    layoutDArrow({
      candidate, form, width: WIDTH, lastBar: { time: last.time, close: last.close }, barSec: H4, pip, x, y,
      text: (key, params) => translate('tr', key as never, params),
      fmt: (n) => String(Number(n.toFixed(5))), ratio: (n) => n.toFixed(3), pips: (n) => n.toFixed(1), ruleName: (id) => ruleText('tr', id) ?? id,
      opts: { ...DEFAULT_ENTRY_SETTINGS, ...opts }, live,
    });
  return { candidate, last, pip, arrow, x, y };
}

/** Etikett an einer waagerechten Linie bei y, für die reinen Prüfungen von `placeTag` */
const flatTag = (over: Partial<EntryTag> = {}): EntryTag => ({
  x2: 1510, maxX2: WIDTH - 6, line: [{ x: 0, y: 300 }, { x: WIDTH - 6, y: 300 }], leader: true, below: true,
  w: 180, h: TAG_H, main: '▲ AL girişi', sub: 'açık · +5,0 pip', color: 'var(--success)', border: 'var(--info)', pulse: false, faint: false, avoid: [],
  ...over,
});

/** Kleinster senkrechter Abstand der Pille zur Linie über ihre ganze Breite (positiv: berührt sie nicht) */
const clearance = (tag: EntryTag, p: { x: number; top: number }) => {
  let best = Infinity;
  for (let x = p.x; x <= p.x + tag.w; x += 1) {
    const ly = lineYAt(tag.line, x);
    best = Math.min(best, Math.max(p.top - ly, ly - (p.top + tag.h)));
  }
  return best;
};

test.describe('FRM-49 Durum etiketi als Karte (1215-A6, 1216-A6)', () => {
  frm('bekliyor (Kauf): rechte Kante 10 px rechts der letzten Kerze, 10 px unter der Linie (Seite des D), Bağ endet auf der Linie', () => {
    const r = setup('BUT', 'but-buy-h4-02', '2025-11-19T04:00');
    const m = r.arrow()!;
    expect(m.state).toBe('wait');
    const tag = m.tag!;
    expect(tag.x2).toBe(1510);
    expect(tag.h).toBe(24);
    expect(tag.leader).toBe(true);
    const lineY = m.level!.y;
    // Kauf: D ist ein Tief, die Karte steht unter der Linie, auch wenn der Kurs darunter liegt (1216-A6)
    expect(tag.below).toBe(true);
    const p = placeTag(tag, 0, HEIGHT);
    expect(p.x + tag.w).toBe(1510);
    expect(clearance(tag, p)).toBeCloseTo(TAG_GAP, 5);
    expect(p.leader!.y2).toBeCloseTo(lineY, 5);
    // Mitte der Pille; beginnt die Linie weiter rechts, sitzt der Bağ 4 px hinter ihrem Anfang
    expect(p.leader!.x).toBeCloseTo(Math.max(p.x + tag.w / 2, tag.line[0].x + 4), 5);
    expect(p.leader!.y1).toBe(p.below ? p.top : p.top + tag.h);
    // nicht mehr am rechten Rand (Preisachse)
    expect(p.x + tag.w).toBeLessThan(WIDTH - 6 - 100);
  });

  frm('bekliyor (Verkauf): die Karte steht über der Linie, 10 px Abstand, Bağ nach unten', () => {
    const r = setup('BUT', 'but-sell-h4-01', '2026-01-09T08:00');
    const m = r.arrow()!;
    expect(m.state).toBe('wait');
    const tag = m.tag!;
    expect(tag.below).toBe(false);
    const p = placeTag(tag, 0, HEIGHT);
    expect(p.below).toBe(false);
    expect(clearance(tag, p)).toBeCloseTo(TAG_GAP, 5);
    expect(p.leader!.y1).toBe(p.top + tag.h);
    expect(p.leader!.y2).toBeCloseTo(m.level!.y, 5);
  });

  frm('işlem açık (Verkauf): Linie ab der Einstiegskerze; über der Linie bleibt rechts Platz für „Giriş“, ganz nach rechts gezogen hält die Karte davor', () => {
    const r = setup('GAR', 'gar-sell-h4-01', '2025-11-26T12:00');
    const entry = r.candidate.trade!.entry!;
    const m = r.arrow({}, entry - 23.1 * r.pip)!;
    expect(m.state).toBe('open');
    const tag = m.tag!;
    expect(tag.below).toBe(false);
    expect(tag.line[0].y).toBeCloseTo(r.y(entry), 6);
    expect(tag.line[0].x).toBeGreaterThan(0);
    const reserve = 'Giriş'.length * CHAR_PX + 10;
    expect(tag.maxX2).toBeCloseTo(WIDTH - 6 - reserve, 6);
    const far = placeTag(tag, 5000, HEIGHT);
    expect(far.x + tag.w).toBeCloseTo(WIDTH - 6 - reserve, 6);
    expect(far.shift).toBeCloseTo(WIDTH - 6 - reserve - 1510, 6);
    // Kauf: die Karte steht unter der Linie, dort gibt es keine Schrift am rechten Ende, sie darf bis an den Rand
    const buy = setup('GAR', 'gar-buy-h4-01', '2025-11-17T12:00');
    const loss = buy.arrow({}, buy.candidate.trade!.entry! + 23.1 * buy.pip)!.tag!;
    expect(loss.below).toBe(true);
    expect(loss.maxX2).toBe(WIDTH - 6);
  });

  frm('B zuerst und „Giriş çizgisi yalnız işlem açılınca“: keine gezeichnete Linie, also kein Bağ', () => {
    const b = setup('BUT', 'but-buy-h4-02', '2025-10-23T16:00').arrow()!;
    expect(b.state).toBe('bBreak');
    expect(b.tag!.leader).toBe(false);
    expect(placeTag(b.tag!, 0, HEIGHT).leader).toBeNull();
    const w = setup('BUT', 'but-buy-h4-02', '2025-11-19T04:00').arrow({ entryWhen: 'open' })!;
    expect(w.level).toBeNull();
    expect(w.tag!.leader).toBe(false);
  });

  frm('ziehen: waagerecht, Abstand zur Linie bleibt; links endet es am Rand, der Bağ bleibt auf der Linie', () => {
    const tag = flatTag();
    const left = placeTag(tag, -200, HEIGHT);
    expect(left.shift).toBe(-200);
    expect(left.top).toBe(placeTag(tag, 0, HEIGHT).top);
    expect(left.leader!.x).toBeCloseTo(1510 - 200 - tag.w / 2, 6);
    expect(placeTag(tag, -99999, HEIGHT).x).toBe(2);
    expect(placeTag(tag, 99999, HEIGHT).x + tag.w).toBe(WIDTH - 6);
    // Linie beginnt bei x = 1400: die Pille kann nicht ganz links davon stehen, der Bağ trifft die Linie
    const short = flatTag({ line: [{ x: 1400, y: 300 }, { x: WIDTH - 6, y: 300 }] });
    const p = placeTag(short, -99999, HEIGHT);
    expect(p.leader!.x).toBeGreaterThanOrEqual(1404);
    expect(p.leader!.x).toBeLessThanOrEqual(p.x + short.w - 12);
  });

  frm('schräge Linie: 10 px Abstand über die ganze Breite, der Punkt sitzt auf der Linie', () => {
    const line = [{ x: 0, y: 500 }, { x: 1500, y: 260 }, { x: WIDTH - 6, y: 200 }];
    for (const below of [true, false]) {
      const tag = flatTag({ line, below });
      for (const shift of [0, -300, 200]) {
        const p = placeTag(tag, shift, HEIGHT);
        expect(clearance(tag, p)).toBeGreaterThanOrEqual(TAG_GAP - 1e-6);
        expect(p.leader!.y2).toBeCloseTo(lineYAt(line, p.leader!.x), 6);
      }
    }
  });

  frm('ausweichen: weg von der Linie in 12-px-Schritten; ist die Seite voll, auf die andere Seite; die Linie bleibt frei', () => {
    const base = flatTag();
    const free = placeTag(base, 0, HEIGHT);
    const block = { x: free.x, y: free.top, w: base.w, h: base.h };
    const once = placeTag({ ...base, avoid: [block] }, 0, HEIGHT);
    expect(once.below).toBe(true);
    // 12 und 24 px reichen nicht: `overlaps` hält 3 px Luft zum Hindernis
    expect(once.top - free.top).toBe(36);
    expect(once.leader!.y1).toBe(once.top);
    expect(once.leader!.y2).toBe(300);
    const wall = { x: 0, y: 302, w: WIDTH, h: HEIGHT };
    const other = placeTag({ ...base, avoid: [wall] }, 0, HEIGHT);
    expect(other.below).toBe(false);
    expect(other.top + base.h).toBe(300 - TAG_GAP);
    expect(clearance(base, other)).toBeGreaterThanOrEqual(TAG_GAP);
  });

  /** Schmale Formation auf dem Schirm: die Linie beginnt (X) 40 px rechts der linken Kante der Pille, ihre Schrift steht dort über der Linie */
  const narrowOf = (m: NonNullable<ReturnType<ReturnType<typeof setup>['arrow']>>, lineEnd = WIDTH - 6) => {
    const p0 = placeTag(m.tag!, 0, HEIGHT);
    const x1 = p0.x + 40;
    const lineY = m.level!.y;
    return { x1, lineY, model: { ...m, level: { ...m.level!, x1, x2: lineEnd }, tag: { ...m.tag!, line: [{ x: x1, y: lineY }, { x: lineEnd, y: lineY }] } } };
  };
  const hits = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  frm('separateLabels, schmale Formation (1216-A2.1): die Karte rückt bis zum Anfang der Linie und hält 10 px, die Niveau-Schrift steht auf ihrer Linie rechts der Karte (Verkauf: beide über der Linie)', () => {
    const r = setup('BUT', 'but-sell-h4-01', '2026-01-09T08:00');
    const m = r.arrow()!;
    const { x1, lineY, model: narrow } = narrowOf(m);
    const fitted = separateLabels(narrow, [], HEIGHT);
    const p = placeTag(fitted.model.tag!, 0, HEIGHT);
    expect(p.steps).toBe(0);
    expect(p.below ? p.top - lineY : lineY - (p.top + TAG_H)).toBeCloseTo(TAG_GAP, 5);
    // der Bağ steht am Anfang der Linie, der gerade Teil der Pille endet dort
    expect(p.leader!.x).toBeCloseTo(x1 + 4, 5);
    expect(p.x + m.tag!.w).toBeCloseTo(x1 + 16, 5);
    // die Schrift bleibt auf ihrer Linie (6 px darüber) und beginnt 4 px rechts der Pille
    const level = fitted.model.level!;
    expect(level.labelDy).toBe(0);
    const labelX = level.x1 + 6 + (level.labelDx ?? 0);
    expect(labelX).toBeCloseTo(p.x + m.tag!.w + 4, 5);
    const labelRect = { x: labelX, y: lineY - 6 - 11, w: level.label.length * CHAR_PX, h: 14 };
    expect(hits({ x: p.x, y: p.top, w: m.tag!.w, h: TAG_H }, labelRect)).toBe(false);
    // weiter nach links geht es nicht: der Bağ bliebe sonst neben der Linie
    expect(placeTag(fitted.model.tag!, -50, HEIGHT).x).toBeCloseTo(p.x, 5);
    // nach rechts über die Schrift weicht die Pille wie bisher in 12-px-Schritten aus
    const over = placeTag(fitted.model.tag!, 40, HEIGHT);
    const gap = over.below ? over.top - lineY : lineY - (over.top + TAG_H);
    expect(gap).toBeGreaterThan(TAG_GAP);
    expect(((gap - TAG_GAP) / 12) % 1).toBeCloseTo(0, 5);
    expect(hits({ x: over.x, y: over.top, w: m.tag!.w, h: TAG_H }, labelRect)).toBe(false);
  });

  frm('separateLabels, schmale Formation, Verkauf mit Kopfzeile (Karte 46 px): Option A gilt sauber, genau 10 px, Bağ am Linienanfang, Schrift rechts der Karte', () => {
    const r = setup('BUT', 'but-sell-h4-01', '2026-01-09T08:00');
    const m = r.arrow()!;
    const { x1, lineY, model: narrow } = narrowOf(m);
    const head = { id: 'BUT-H4', label: 'Butterfly · oluşuyor', status: 'forming' as const };
    const fitted = separateLabels(narrow, [], HEIGHT, undefined, head);
    const card = fitted.model.tag!;
    expect(card.h).toBe(46);
    expect(card.below).toBe(false);
    const p = placeTag(card, 0, HEIGHT);
    expect(p.steps).toBe(0);
    expect(p.below).toBe(false);
    expect(lineY - (p.top + 46)).toBeCloseTo(TAG_GAP, 5);
    expect(p.leader!.x).toBeCloseTo(x1 + 4, 5);
    expect(p.x + card.w).toBeCloseTo(x1 + 16, 5);
    const level = fitted.model.level!;
    expect(level.labelDy).toBe(0);
    const labelX = level.x1 + 6 + (level.labelDx ?? 0);
    expect(labelX).toBeCloseTo(p.x + card.w + 4, 5);
    const labelRect = { x: labelX, y: lineY - 6 - 11, w: level.label.length * CHAR_PX, h: 14 };
    expect(hits({ x: p.x, y: p.top, w: card.w, h: 46 }, labelRect)).toBe(false);
  });

  frm('separateLabels, schmale Formation ohne Platz rechts: die Schrift bleibt am Anfang der Linie, die Karte weicht aus (10 + 12k)', () => {
    const r = setup('BUT', 'but-sell-h4-01', '2026-01-09T08:00');
    const m = r.arrow()!;
    // die Linie endet 100 px hinter X: rechts der Pille ist für die Schrift kein Platz
    const { x1, lineY, model: narrow } = narrowOf(m, 0);
    narrow.level.x2 = x1 + 100;
    narrow.tag.line = [{ x: x1, y: lineY }, { x: x1 + 100, y: lineY }];
    const fitted = separateLabels(narrow, [], HEIGHT);
    expect(fitted.model.level!.labelDx).toBeUndefined();
    expect(fitted.model.level!.labelDy).toBe(0);
    const p = placeTag(fitted.model.tag!, 0, HEIGHT);
    const gap = p.below ? p.top - lineY : lineY - (p.top + TAG_H);
    expect(gap).toBeGreaterThan(TAG_GAP);
    expect(((gap - TAG_GAP) / 12) % 1).toBeCloseTo(0, 5);
    const labelRect = { x: x1 + 6, y: lineY - 6 - 11, w: narrow.level.label.length * CHAR_PX, h: 14 };
    expect(hits({ x: p.x, y: p.top, w: m.tag!.w, h: TAG_H }, labelRect)).toBe(false);
  });

  frm('Linie außerhalb des Bildes: die Pille bleibt im Zeichenbereich', () => {
    const above = placeTag(flatTag({ line: [{ x: 0, y: -80 }, { x: WIDTH - 6, y: -80 }], below: true }), 0, HEIGHT);
    expect(above.top).toBeGreaterThanOrEqual(2);
    const under = placeTag(flatTag({ line: [{ x: 0, y: 900 }, { x: WIDTH - 6, y: 900 }], below: false }), 0, HEIGHT);
    expect(under.top + TAG_H).toBeLessThanOrEqual(HEIGHT - 2);
    // sehr weit außerhalb (starker Zoom): dieselbe Stelle am Rand, ohne lange Suche
    const far = placeTag(flatTag({ line: [{ x: 0, y: -5e6 }, { x: WIDTH - 6, y: -5e6 }], below: true }), 0, HEIGHT);
    expect(far.top).toBeGreaterThanOrEqual(2);
    expect(far.top).toBeLessThan(2 + 12);
  });

  frm('separateLabels: Abzeichen an der Vorgabestelle wird Hindernis; die Pille weicht weg von der Linie aus', () => {
    const r = setup('BUT', 'but-buy-h4-02', '2025-11-19T04:00');
    const m = r.arrow()!;
    const p0 = placeTag(m.tag!, 0, HEIGHT);
    const badge: DBadge = { id: 'CRB-H4', label: 'Crab ✓', status: 'valid', selected: false, x: p0.x, y: p0.top, bx: p0.x + 20, by: p0.top, w: 70, h: 20 };
    const fitted = separateLabels(m, [badge], HEIGHT);
    expect(fitted.model.tag!.avoid.length).toBeGreaterThan(0);
    const p = placeTag(fitted.model.tag!, 0, HEIGHT);
    expect(p.below).toBe(p0.below);
    expect(Math.abs(p.top - p0.top)).toBeGreaterThanOrEqual(12);
    const lineY = m.level!.y;
    expect(p.below ? p.top - lineY : lineY - (p.top + TAG_H)).toBeGreaterThan(TAG_GAP);
  });

  frm('Größe: die Karte endet mit der Schrift (2 × 10 px Rand), mit Kopf 46 px hoch, ohne Kopf 24 px; gemessene Breite ersetzt die Schätzung', () => {
    const tag = flatTag({ main: '▼ SAT girişi', sub: 'bekliyor · 286,1 pip' });
    const measured = (text: string, weight: 500 | 600 | 700) => text.length * (weight === 700 ? 7 : 6);
    const alone = sizeCard(tag, null, measured);
    expect(alone.h).toBe(TAG_H);
    expect(alone.w).toBe(Math.round(tag.main.length * 7 + 7 + tag.sub.length * 6 + 20));
    const head = { id: 'LIB-H4', label: 'Libra · oluşuyor ve çok uzun bir ad', status: 'forming' as const };
    const two = sizeCard(tag, head, measured);
    expect(two.h).toBe(CARD_HEAD_H + 1 + TAG_H);
    expect(two.h).toBe(46);
    // die Kopfzeile ist die längere: Punkt 7 + 6 + Schrift
    expect(two.w).toBe(7 + 6 + head.label.length * 6 + 20);
    expect(two.head).toEqual(head);
    // ohne Messung gilt die großzügige Schätzung
    expect(sizeCard(tag, null).w).toBe(Math.round((tag.main.length + tag.sub.length) * CHAR_PX + 7 + 20 - 7 * 0));
  });

  frm('2B ziehen: die Karte steht, wo man sie ablegt; Abstand zur Linie ≥ 10 px über die ganze Breite, Bağ steht auf der Linie', () => {
    const tag = flatTag({ h: 46, below: false });
    const home = placeTag(tag, { dx: 0, dy: null }, HEIGHT);
    expect(home.below).toBe(false);
    expect(home.top + tag.h).toBe(300 - TAG_GAP);
    // 100 px weiter oben und 60 px nach links
    const up = placeTag(tag, { dx: -60, dy: home.offset.dy - 100 }, HEIGHT);
    expect(up.top).toBe(home.top - 100);
    expect(up.x).toBe(home.x - 60);
    expect(up.steps).toBeNull();
    expect(up.leader!.y1).toBe(up.top + tag.h);
    expect(up.leader!.y2).toBe(300);
    // ab Anfang der Ablage bleibt die Verschiebung dieselbe (Ausgang für den nächsten Zug)
    expect(placeTag(tag, up.offset, HEIGHT).top).toBe(up.top);
    // weit unter der Linie
    const down = placeTag(tag, { dx: 0, dy: 200 }, HEIGHT);
    expect(down.below).toBe(true);
    expect(clearance(tag, down)).toBeGreaterThanOrEqual(TAG_GAP);
    // Linie wandert um 40 px (Chart verschoben): die Karte wandert mit, der Abstand bleibt
    const moved = flatTag({ h: 46, below: false, line: [{ x: 0, y: 340 }, { x: WIDTH - 6, y: 340 }] });
    expect(placeTag(moved, up.offset, HEIGHT).top).toBe(up.top + 40);
  });

  frm('auf die Linie abgelegt: die Karte geht auf die Seite, auf der ihre Mitte liegt, mit 10 px Abstand', () => {
    const tag = flatTag({ h: 46, below: false });
    // Mitte 5 px über der Linie (dy = -5): oben
    const a = placeTag(tag, { dx: 0, dy: -5 }, HEIGHT);
    expect(a.below).toBe(false);
    expect(a.top + tag.h).toBe(300 - TAG_GAP);
    // Mitte 5 px unter der Linie: unten
    const b = placeTag(tag, { dx: 0, dy: 5 }, HEIGHT);
    expect(b.below).toBe(true);
    expect(b.top).toBe(300 + TAG_GAP);
    expect(clearance(tag, b)).toBeGreaterThanOrEqual(TAG_GAP);
    // schräge Linie: die Karte hält den Abstand an der steilsten Stelle
    const line = [{ x: 0, y: 500 }, { x: 1500, y: 260 }, { x: WIDTH - 6, y: 200 }];
    for (const dy of [-30, 0, 30]) {
      const s = flatTag({ h: 46, line, below: false });
      for (const dx of [-400, 0, 300]) expect(clearance(s, placeTag(s, { dx, dy }, HEIGHT))).toBeGreaterThanOrEqual(TAG_GAP - 1e-6);
    }
  });

  frm('Zeichenbereich: von Hand gesetzt bleibt die Karte im Kerzen-Pane (oben, unten, links, rechts)', () => {
    const tag = flatTag({ h: 46 });
    const top = placeTag(tag, { dx: 0, dy: -9999 }, HEIGHT);
    expect(top.top).toBeGreaterThanOrEqual(2);
    const bottom = placeTag(tag, { dx: 0, dy: 9999 }, HEIGHT);
    expect(bottom.top + tag.h).toBeLessThanOrEqual(HEIGHT - 2);
    expect(placeTag(tag, { dx: -99999, dy: 0 }, HEIGHT).x).toBe(2);
    expect(placeTag(tag, { dx: 99999, dy: 0 }, HEIGHT).x + tag.w).toBe(WIDTH - 6);
    // die Linie liegt fast am oberen Rand: oben ist kein Platz, die Karte geht nach unten
    const edge = flatTag({ h: 46, line: [{ x: 0, y: 30 }, { x: WIDTH - 6, y: 30 }] });
    const p = placeTag(edge, { dx: 0, dy: -20 }, HEIGHT);
    expect(p.below).toBe(true);
    expect(p.top).toBe(30 + TAG_GAP);
  });

  frm('Pfeiltasten: 10 px (Umschalt 40), ↑↓ setzen von Hand; die Karte springt über die Linie', () => {
    const tag = flatTag({ h: 46, below: false });
    const home = placeTag(tag, { dx: 0, dy: null }, HEIGHT);
    // ← → lassen die Karte an der Vorgabestelle (dy bleibt null: sie weicht weiter aus)
    const left = nudgeTag(tag, { dx: 0, dy: null }, 'left', 10, HEIGHT);
    expect(left).toEqual({ dx: -10, dy: null });
    expect(nudgeTag(tag, left, 'right', 40, HEIGHT).dx).toBe(30);
    // ↑: 10 px nach oben, von Hand
    const up = nudgeTag(tag, { dx: 0, dy: null }, 'up', 10, HEIGHT);
    expect(placeTag(tag, up, HEIGHT).top).toBe(home.top - 10);
    // ↓ aus 10 px Abstand: ein Schritt auf die Linie zu springt auf die andere Seite, 10 px unter der Linie
    const jump = nudgeTag(tag, { dx: 0, dy: null }, 'down', 10, HEIGHT);
    const below = placeTag(tag, jump, HEIGHT);
    expect(below.below).toBe(true);
    expect(below.top).toBe(300 + TAG_GAP);
    // und zurück: ↑ springt wieder nach oben
    const back = placeTag(tag, nudgeTag(tag, jump, 'up', 10, HEIGHT), HEIGHT);
    expect(back.below).toBe(false);
    expect(back.top + tag.h).toBe(300 - TAG_GAP);
    // weiter weg von der Linie bewegt sich nur um den Schritt
    expect(placeTag(tag, nudgeTag(tag, up, 'up', 40, HEIGHT), HEIGHT).top).toBe(home.top - 50);
  });

  frm('Hindernisse: die Karte (Ecken 8 px) weicht nur der Schrift aus, die sie trifft; von Hand gesetzt weicht sie nicht', () => {
    const tag = flatTag({ h: 46, below: false });
    const free = placeTag(tag, 0, HEIGHT);
    const block = { x: free.x + 10, y: free.top + 10, w: 40, h: 14 };
    const avoided = placeTag({ ...tag, avoid: [block] }, 0, HEIGHT);
    expect(avoided.steps).toBeGreaterThan(0);
    // von Hand gesetzt: bleibt, wo sie ist (auch über der Schrift)
    const manual = placeTag({ ...tag, avoid: [block] }, free.offset, HEIGHT);
    expect(manual.top).toBe(free.top);
    expect(manual.steps).toBeNull();
    // eine Schrift schräg an der Ecke trifft die runde Ecke nicht
    const card = { x: 100, y: 100, w: 150, h: 46 };
    const corner = { x: 100 - 3 - 8 + 1, y: 100 - 3 - 8 + 1, w: 8, h: 8 };
    expect(pillOverlaps(card, corner, CARD_R)).toBe(false);
    expect(pillOverlaps(card, { ...corner, x: 110, y: 110 }, CARD_R)).toBe(true);
  });

  // 1216-A6: die Regel gilt für alle Formationen: Libra, 2618, CDT, Kopf-Schulter, Trendfortsetzung (Endpunkt nicht D) und die Harmoniken oben
  for (const [key, c] of Object.entries(POINT_CASES)) {
    frm(`alle Formationen (${key}): Vorgabeseite = Seite des D, 10 px Abstand, Kopfzeile aus dem Abzeichen, Bağ auf der Linie`, () => {
      const { fixture, candidate, last } = loadPointCase(c);
      const pip = pipOf(fixture.symbol);
      const x = (time: number) => 1500 + ((time - last.time) / H4) * 8;
      const y = (price: number) => HEIGHT / 2 - ((price - last.close) / pip) * 4;
      const text = (key2: string, params?: Record<string, string | number>) => translate('tr', key2 as never, params);
      const m = layoutDArrow({
        candidate, form: c.form, width: WIDTH, lastBar: { time: last.time, close: last.close }, barSec: H4, pip, x, y, text,
        fmt: (n) => String(Number(n.toFixed(5))), ratio: (n) => n.toFixed(3), pips: (n) => n.toFixed(1), ruleName: (id) => ruleText('tr', id) ?? id,
        opts: DEFAULT_ENTRY_SETTINGS, live: null,
      });
      expect(m).not.toBeNull();
      const tag = m!.tag;
      if (!tag) return; // diese Lage hat keine Karte (z. B. ohne gezeichnetes Niveau)
      expect(tag.below).toBe(candidate.side === 'buy');
      const d = layoutExpectedD({ items: [{ id: `${c.form}-H4`, form: c.form as never, candidate }], selectedId: `${c.form}-H4`, width: WIDTH, height: HEIGHT, lastTime: last.time, barSec: H4, close: last.close, atr: null, x, y, text: text as never, fmt: String, opts: DEFAULT_ENTRY_SETTINGS, live: null, cardId: `${c.form}-H4` });
      // das Abzeichen der gewählten Formation ist in der Karte aufgegangen: kein eigenes Abzeichen, nur die Kopfzeile
      expect(d.badges).toHaveLength(0);
      const head = d.head ? { id: d.head.id, label: d.head.label, status: d.head.status } : null;
      const fitted = separateLabels(m!, d.badges, HEIGHT, undefined, head);
      const card = fitted.model.tag!;
      expect(card.h).toBe(head ? 46 : TAG_H);
      const p = placeTag(card, 0, HEIGHT);
      if (p.steps === 0) {
        expect(p.below).toBe(candidate.side === 'buy');
        expect(clearance(card, p)).toBeCloseTo(TAG_GAP, 5);
      } else {
        // Schrift im Weg: sie weicht in 12-px-Schritten aus, der Abstand bleibt ≥ 10 px
        expect(clearance(card, p)).toBeGreaterThanOrEqual(TAG_GAP - 1e-6);
      }
      if (p.leader) expect(p.leader.y2).toBeCloseTo(lineYAt(card.line, p.leader.x), 5);
    });
  }
});
