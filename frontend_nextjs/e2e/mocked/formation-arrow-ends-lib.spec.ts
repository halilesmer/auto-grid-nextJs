/**
 * Linien zu Ziel und Einstieg enden in einem schrägen Pfeil statt in einem Kreis (1224-A20), ohne Browser, auf echten Fixture-Reihen:
 * Messlinie der Trendfortsetzung und der Kopf-Schulter, Weg zum „D?“ bei fehlendem B-Bruch, „H2?“ nach der Berührung, hinzugefügte Formationen, Grund bei Ungültig.
 * Neigung überall `ARROW_SLANT`; die Spitze liegt genau auf dem Preis.
 * FRM-88 Pfeilspitzen an Ziel und Einstieg
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { layoutDArrow } from '../../src/lib/formation/dArrow';
import { ARROW_SLANT, headPoints, layoutDrawings, layoutExpectedD, targetLegendOf, type Prim } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS } from '../../src/lib/formation/entrySettings';
import { parseFixture } from '../../src/lib/formation/fixture';
import { scanFormations, type ScanFormation } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { pipOf } from '../../src/lib/formation/xabcd';
import { atIso, H4, loadPointCase, POINT_CASES } from '../fixtures/formation-point-arrow';
import { named, trendOf } from '../fixtures/formation-trend';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-88' }, fn);
type Head = Extract<Prim, { kind: 'head' }>;
type Line = Extract<Prim, { kind: 'line' }>;

function hit(form: ScanFormation, fixture: string, iso: string): { candidate: Candidate; last: { time: number; close: number }; symbol: string } {
  const path = `e2e/fixtures/formation/${fixture}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const t = atIso(iso);
  const ctx = new FormationContext(fx.symbol, { H4: fx.bars }, { trend: trendOf(fx.bars) });
  const found = scanFormations(ctx, t).find((h) => h.form === form && h.tf === 'H4');
  expect(found, `${form} in ${fixture} ${iso}`).toBeDefined();
  const closed = fx.bars.filter((b) => b.time + H4 <= t);
  return { candidate: found!.candidate, last: closed[closed.length - 1], symbol: fx.symbol };
}

function draw(form: ScanFormation, s: { candidate: Candidate; last: { time: number; close: number }; symbol: string }, over: { added?: boolean; pxPerPip?: number } = {}) {
  const pip = pipOf(s.symbol);
  const x = (time: number) => 1400 + ((time - s.last.time) / H4) * 8;
  const y = (price: number) => 600 - ((price - s.last.close) / pip) * (over.pxPerPip ?? 0.5);
  const shared = { candidate: s.candidate, form, width: 2000, lastBar: s.last, barSec: H4, x, y, text: (k: string) => k, fmt: String, opts: DEFAULT_ENTRY_SETTINGS, live: null };
  const groups = layoutDrawings({ ...shared, yRsi: () => null, added: over.added });
  const model = layoutDArrow({ ...shared, pip, ratio: String, pips: String, ruleName: (id) => id });
  const prims = groups.filter((g) => g.pane === 'price').flatMap((g) => g.prims);
  return { groups, model, prims, x, y, heads: prims.filter((p): p is Head => p.kind === 'head') };
}

/** Neigung einer Linie, die in der Spitze endet: waagerechter / senkrechter Weg, nach rechts */
const slantOf = (l: Line, h: Head) => (h.x - l.x1) / Math.abs(h.y - l.y1);

test.describe('FRM-88 Pfeilspitzen an Ziel und Einstieg', () => {
  const MEASURE = [
    { name: 'Trendfortsetzung, kein Handel', form: 'TDF', fixture: 'abcd-breakc-h4-01', iso: '2026-09-09T04:00', id: 'Z-TDF-03' },
    { name: 'Trendfortsetzung im Aufbau', form: 'TDF', fixture: 'abcd-breakc-h4-01', iso: '2026-09-03T04:00', id: 'Z-TDF-03' },
    { name: 'Kopf-Schulter, Ziel erreicht', form: 'OBO', fixture: 'abcd-neg-h4-01', iso: '2025-06-12T04:00', id: 'Z-OBO-04' },
  ] as const;
  for (const c of MEASURE) {
    frm(`${c.name}: die Messlinie endet schräg in einer Pfeilspitze auf dem Zielpreis, ohne Punkt`, () => {
      const s = hit(c.form, c.fixture, c.iso);
      const d = draw(c.form, s);
      const group = d.groups.find((g) => g.id === c.id)!;
      const target = s.candidate.drawings.find((g) => g.id === c.id)!.anchors[3];
      const heads = group.prims.filter((p): p is Head => p.kind === 'head');
      expect(targetLegendOf(s.candidate, c.form)).toBe('measureArrow');
      expect(heads).toHaveLength(1);
      expect(heads[0].y).toBeCloseTo(d.y(target.price), 6);
      expect(heads[0].tone).toBe('target');
      const measure = group.prims.filter((p): p is Line => p.kind === 'line' && p.role === 'zigzag');
      expect(measure).toHaveLength(3);
      expect(slantOf(measure[2], heads[0])).toBeCloseTo(ARROW_SLANT, 6);
      // die drei Strukturpunkte behalten ihren Punkt, das Ziel nicht
      expect(group.prims.filter((p) => p.kind === 'circle' && !p.open)).toHaveLength(3);
      expect(group.prims.some((p) => p.kind === 'circle' && Math.abs(p.y - heads[0].y) < 0.01 && !p.open)).toBe(false);
    });
  }

  for (const c of [
    { form: 'BUT', fixture: 'abcd-breakc-h4-01', iso: '2026-09-11T20:00' },
    { form: 'CRB', fixture: 'abcd-breakc-h4-01', iso: '2026-07-30T12:00' },
    { form: 'CYP', fixture: 'cyp-bad-h4-01', iso: '2025-11-26T00:00' },
  ] as const) {
    frm(`${c.form}, B noch nicht gebrochen: der gestrichelte Weg endet am „D?“ in einer Pfeilspitze statt im Ring`, () => {
      const s = hit(c.form, c.fixture, c.iso);
      const d = draw(c.form, s);
      expect(d.model!.state).toBe('bBreak');
      const path = d.prims.find((p): p is Line => p.kind === 'line' && p.role === 'expected')!;
      expect(d.heads).toHaveLength(1);
      expect(d.heads[0]).toMatchObject({ x: d.model!.dRing!.x, y: d.model!.dRing!.y, tone: 'side' });
      // in Richtung des Wegs
      expect(d.heads[0].angle).toBeCloseTo(Math.atan2(d.heads[0].y - path.y1, d.heads[0].x - path.x1), 6);
      expect(d.prims.some((p) => p.kind === 'circle' && p.open)).toBe(false);
    });
  }

  frm('Doppeltop berührt, Einstieg wartet: kurzer schräger Pfeil von der Kursseite auf die Kante, Name und Notiz auf der anderen Seite', () => {
    const { candidate, last, fixture } = loadPointCase(POINT_CASES.cdtWait);
    const m = draw('CDT', { candidate, last, symbol: fixture.symbol }).model!;
    expect(m.state).toBe('signal');
    const { arrow, x, y, labelY, noteY } = m.marker!;
    expect(candidate.side).toBe('sell');
    expect(arrow).toMatchObject({ x2: x, y2: y });
    // Verkauf: der Kurs kommt von unten
    expect(arrow!.y1 - y).toBeCloseTo(34, 6);
    expect((x - arrow!.x1) / 34).toBeCloseTo(ARROW_SLANT, 6);
    expect(labelY).toBeLessThan(y);
    expect(noteY).toBeLessThan(labelY);
    // vor der Berührung kommt der Abstandspfeil: dort bleibt der Ring
    const before = loadPointCase(POINT_CASES.cdtNoRsi);
    expect(draw('CDT', { candidate: before.candidate, last: before.last, symbol: before.fixture.symbol }).model!.marker!.arrow ?? null).toBeNull();
  });

  frm('Hinzugefügte Formation: genau ein schräger Pfeil an ihrem Einstieg, kein Ring', () => {
    // mit D: der eigene Weg trägt die Spitze, kein zweiter Pfeil darüber
    const but = hit('BUT', 'abcd-breakc-h4-01', '2026-09-11T20:00');
    const added = draw('BUT', but, { added: true });
    expect(added.heads).toHaveLength(1);
    expect(added.prims.some((p) => p.kind === 'circle' && p.open)).toBe(false);
    const expected = (form: ScanFormation, s: { candidate: Candidate; last: { time: number; close: number } }) =>
      layoutExpectedD({ items: [{ id: 'a', form, candidate: s.candidate }], selectedId: null, width: 2000, height: 2000, lastTime: s.last.time, barSec: H4, close: s.last.close, atr: null, x: added.x, y: added.y, text: (k) => k, fmt: String, opts: DEFAULT_ENTRY_SETTINGS });
    const d = expected('BUT', but);
    expect(d.badges).toHaveLength(1);
    expect([d.rings, d.arrows]).toEqual([[], []]);
    // ohne D (Kopf-Schulter …): blasser Pfeil vom Kurs her
    for (const k of ['obo', 'lib', 'f2618', 'cdtWait'] as const) {
      const s = loadPointCase(POINT_CASES[k]);
      const p = expected(POINT_CASES[k].form, s);
      expect(p.rings).toEqual([]);
      expect(p.arrows).toHaveLength(1);
      const a = p.arrows[0];
      expect([a.x2, a.y2]).toEqual([p.badges[0].x, p.badges[0].y]);
      expect((a.x2 - a.x1) / Math.abs(a.y2 - a.y1)).toBeCloseTo(ARROW_SLANT, 6);
    }
  });

  frm('Ungültig, B zu flach: auch der rote Pfeil von B zum Niveau steht schräg', () => {
    const s = hit('GAR', 'gar-buy-h4-01', '2025-11-21T04:00');
    const r = draw('GAR', s, { pxPerPip: 50 }).model!.reason!;
    expect(r.arrow).not.toBeNull();
    expect((r.arrow!.x2 - r.arrow!.x) / Math.abs(r.arrow!.y2 - r.arrow!.y1)).toBeCloseTo(ARROW_SLANT, 6);
  });

  frm('Einstieg nicht bestimmbar: der gestrichelte Weg der Trendfortsetzung endet am letzten Kurs in einer Pfeilspitze und beginnt am letzten gemessenen Punkt', () => {
    const s = hit('TDF', 'abcd-breakc-h4-01', '2026-09-03T04:00');
    // ohne Umrisslinien hat der Einstieg kein Niveau
    const bare: Candidate = { ...s.candidate, drawings: s.candidate.drawings.filter((d) => d.id === 'Z-TDF-03'), trade: undefined };
    const d = draw('TDF', { ...s, candidate: bare });
    const path = d.prims.find((p): p is Line => p.kind === 'line' && p.role === 'expected')!;
    const end = d.heads.find((h) => h.tone === 'side')!;
    expect([end.x, end.y]).toEqual([d.x(s.last.time), d.y(s.last.close)]);
    const low = bare.drawings[0].anchors[2];
    expect([path.x1, path.y1]).toEqual([d.x(low.time), d.y(low.price)]);
    expect(d.prims.some((p) => p.kind === 'circle' && p.open)).toBe(false);
  });

  frm('Pfeilspitze: Spitze auf dem Punkt, Grundseite gegen die Richtung', () => {
    const [tip, a, b] = headPoints(100, 50, 0, 10).split(' ').map((p) => p.split(',').map(Number));
    expect(tip).toEqual([100, 50]);
    expect(a[0]).toBeLessThan(100);
    expect(a[0]).toBeCloseTo(b[0], 6);
    expect((a[1] + b[1]) / 2).toBeCloseTo(50, 6);
  });
});
