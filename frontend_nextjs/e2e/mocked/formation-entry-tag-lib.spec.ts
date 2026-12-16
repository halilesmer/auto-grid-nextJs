/**
 * Durum etiketi als Pille (1215-A6): Vorgabestelle 10 px rechts der letzten Kerze und 10 px von der Linie, Bağ mit Punkt zur Linie,
 * waagerechte Verschiebung mit Grenzen, Ausweichen weg von der Linie. Reine Funktionen, ohne Browser: dArrow.ts + labelFit.ts.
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
import { CHAR_PX, TAG_GAP, TAG_H, lineYAt, placeTag, separateLabels } from '../../src/lib/formation/labelFit';
import { DEFAULT_ENTRY_SETTINGS, type EntrySettings } from '../../src/lib/formation/entrySettings';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { pipOf } from '../../src/lib/formation/xabcd';
import { translate } from '../../src/i18n/translate';
import { named, trendOf } from '../fixtures/formation-trend';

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

test.describe('FRM-49 Durum etiketi als Pille (1215-A6)', () => {
  frm('bekliyor: rechte Kante 10 px rechts der letzten Kerze, 10 px von der Linie auf der Preisseite, Bağ endet auf der Linie', () => {
    const r = setup('BUT', 'but-buy-h4-02', '2025-11-19T04:00');
    const m = r.arrow()!;
    expect(m.state).toBe('wait');
    const tag = m.tag!;
    expect(tag.x2).toBe(1510);
    expect(tag.h).toBe(24);
    expect(tag.leader).toBe(true);
    const lineY = m.level!.y;
    // Kauf unter dem Preis: der Kurs kommt von oben, das Etikett steht über der Linie
    expect(tag.below).toBe(HEIGHT / 2 > lineY);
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

  frm('işlem açık: Linie ab der Einstiegskerze; über der Linie bleibt rechts Platz für „Giriş“, ganz nach rechts gezogen hält die Pille davor', () => {
    const r = setup('GAR', 'gar-buy-h4-01', '2025-11-17T12:00');
    const entry = r.candidate.trade!.entry!;
    const m = r.arrow({}, entry + 23.1 * r.pip)!;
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
    // Preis unter dem Einstieg: unter der Linie gibt es keine Schrift am rechten Ende, die Pille darf bis an den Rand
    const loss = r.arrow({}, entry - 30 * r.pip)!.tag!;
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

  frm('separateLabels, schmale Formation (1216-A2.1): die Pille rückt bis zum Anfang der Linie und hält 10 px, die Niveau-Schrift steht auf ihrer Linie rechts der Pille', () => {
    const r = setup('BUT', 'but-buy-h4-02', '2025-11-19T04:00');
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

  frm('separateLabels, schmale Formation ohne Platz rechts: die Schrift bleibt am Anfang der Linie, die Pille weicht aus (10 + 12k)', () => {
    const r = setup('BUT', 'but-buy-h4-02', '2025-11-19T04:00');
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
});
