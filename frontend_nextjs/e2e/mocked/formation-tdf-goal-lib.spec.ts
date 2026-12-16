/**
 * Zielpfeil der Trendfortsetzung bei offenem Handel (1213-A1.3), ohne Browser: vom LOW schräg zum Ziel an der letzten Kerze, mit „noch n Pips“;
 * die gestrichelte Messlinie (4. Punkt von Z-TDF-03) entfällt dann. Ohne offenen Handel bleibt alles wie bisher.
 * FRM-71 Zielpfeil der Trendfortsetzung
 */
import { expect, test } from '@playwright/test';
import { crvGate } from '../../src/lib/formation/trade';
import { layoutDArrow } from '../../src/lib/formation/dArrow';
import { layoutDrawings } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS, type EntrySettings } from '../../src/lib/formation/entrySettings';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { pipOf } from '../../src/lib/formation/xabcd';
import type { TradeStatusKind } from '../../src/lib/formation/tradeStatus';
import type { Candidate } from '../../src/lib/formation/types';
import { translate } from '../../src/i18n/translate';
import type { Lang } from '../fixtures/i18n';
import { H4, loadPointCase, POINT_CASES, type PointCase } from '../fixtures/formation-point-arrow';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-71' }, fn);
const PX_PER_PIP = 0.5;

const OPEN: PointCase[] = [
  { name: 'Verkauf, Flagge', form: 'TDF', fixture: 'tdf-flag-h4-02', iso: '2026-01-29T20:00' },
  { name: 'Verkauf, Schale', form: 'TDF', fixture: 'tdf-bowl-h4-01', iso: '2026-01-20T12:00' },
  { name: 'Kauf, Box', form: 'TDF', fixture: 'tdf-box-h4-01', iso: '2026-02-27T16:00' },
];
const ENDED: PointCase = { name: 'Ziel erreicht', form: 'TDF', fixture: 'tdf-bowl-h4-01', iso: '2026-01-21T16:00' };

function layout(c: PointCase, over: { opts?: EntrySettings; live?: number; lang?: Lang; patch?: (c: Candidate) => Candidate } = {}) {
  // ohne CRV-Sperre (1214-A2.2.1): die offenen Handel dieser echten Reihen haben ein CRV unter 1; geprüft wird die Zeichnung eines offenen Handels, nicht das Einstiegs-Tor
  crvGate.on = false;
  let loaded: ReturnType<typeof loadPointCase>;
  try {
    loaded = loadPointCase(c);
  } finally {
    crvGate.on = true;
  }
  const candidate = over.patch ? over.patch(loaded.candidate) : loaded.candidate;
  const { last } = loaded;
  const pip = pipOf(loaded.fixture.symbol);
  const x = (time: number) => 800 + ((time - last.time) / H4) * 8;
  const y = (price: number) => 600 - ((price - last.close) / pip) * PX_PER_PIP;
  const lang = over.lang ?? 'tr';
  const shared = {
    candidate,
    form: c.form,
    width: 900,
    lastBar: { time: last.time, close: last.close },
    barSec: H4,
    x,
    y,
    text: (key: string, params?: Record<string, string | number>) => translate(lang, key as never, params),
    fmt: (n: number) => String(Number(n.toFixed(5))),
    opts: over.opts ?? DEFAULT_ENTRY_SETTINGS,
    live: over.live ?? null,
  };
  const model = layoutDArrow({ ...shared, pip, ratio: (n) => n.toFixed(3), pips: (n) => n.toFixed(1), ruleName: (id) => ruleText(lang, id) ?? id });
  const zigzag = layoutDrawings({ ...shared, yRsi: () => null }).find((g) => g.id === 'Z-TDF-03');
  const measure = candidate.drawings.find((d) => d.id === 'Z-TDF-03')!.anchors;
  return { candidate, model, zigzag, measure, last, pip, x, y };
}

const zigzagLines = (l: ReturnType<typeof layout>) => l.zigzag!.prims.filter((p) => p.kind === 'line').length;

test.describe('FRM-71 Zielpfeil der Trendfortsetzung', () => {
  for (const c of OPEN) {
    frm(`offener Handel (${c.name}): Pfeil vom LOW zum Ziel an der letzten Kerze, ohne Messlinie`, () => {
      const l = layout(c);
      expect(l.candidate.verdict).toBe('valid');
      const low = l.measure[2];
      const target = l.candidate.drawings.find((d) => d.id === 'Z-TDF-09')!.anchors[0].price;
      const m = l.model!;
      expect(m.state).toBe('open');
      const goal = m.goal!;
      expect(goal.x).toBeCloseTo(l.x(l.last.time), 6);
      expect(goal.y).toBeCloseTo(l.y(target), 6);
      // Beginn 6 px nach dem LOW, Spitze 8 px vor der Ringmitte, beide auf der Geraden LOW → Ziel
      const [lx, ly] = [l.x(low.time), l.y(low.price)];
      const len = Math.hypot(goal.x - lx, goal.y - ly);
      const [ux, uy] = [(goal.x - lx) / len, (goal.y - ly) / len];
      const a = m.arrow!;
      expect(a.x1).toBeCloseTo(lx + 6 * ux, 6);
      expect(a.y1).toBeCloseTo(ly + 6 * uy, 6);
      expect(a.x2).toBeCloseTo(goal.x - 8 * ux, 6);
      expect(a.y2).toBeCloseTo(goal.y - 8 * uy, 6);
      expect(a.color).toBe('var(--muted-foreground)');
      const left = Math.max(0, (l.candidate.side === 'buy' ? target - l.last.close : l.last.close - target) / l.pip);
      expect(goal.badge!.text).toBe(`hedefe ${left.toFixed(1)} pip`);
      // Abzeichen bleibt im Bild; beim Verkauf unter dem Ring, beim Kauf darüber
      expect(goal.badge!.x + goal.badge!.w).toBeLessThanOrEqual(894);
      expect(goal.badge!.y > goal.y).toBe(l.candidate.side === 'sell');
      // Messlinie: nur noch Mast und Rücklauf, der 4. Punkt entfällt
      expect(zigzagLines(l)).toBe(2);
      expect(m.tag).toBeNull();
      expect(m.level).toBeNull();
    });
  }

  frm('Farbe nach Handelsrichtung, Live-Kurs, Pips aus, Sprachen', () => {
    const c = OPEN[1];
    expect(layout(c, { opts: { ...DEFAULT_ENTRY_SETTINGS, arrowColor: 'side' } }).model!.arrow!.color).toBe('var(--danger)');
    const base = layout(c);
    const live = base.last.close + 100 * base.pip;
    const target = base.candidate.drawings.find((d) => d.id === 'Z-TDF-09')!.anchors[0].price;
    expect(layout(c, { live, lang: 'en' }).model!.goal!.badge!.text).toBe(`${((live - target) / base.pip).toFixed(1)} pips to target`);
    expect(layout(c, { lang: 'de' }).model!.goal!.badge!.text).toMatch(/^noch [\d.]+ Pips bis zum Ziel$/);
    expect(layout(c, { opts: { ...DEFAULT_ENTRY_SETTINGS, pips: false } }).model!.goal!.badge).toBeNull();
  });

  frm('beendeter Handel: kein Pfeil, die Messlinie bleibt', () => {
    const l = layout(ENDED);
    expect(l.candidate.trade!.status!.kind).toBe('target');
    expect(l.model).toBeNull();
    expect(zigzagLines(l)).toBe(3);
  });

  frm('Stand des Handels: nach TP1 bleibt der Pfeil, nach Stop, Einstieg-Ausstieg und beiden Zielen nicht', () => {
    const as = (kind: TradeStatusKind) => layout(OPEN[0], { patch: (c) => ({ ...c, trade: { ...c.trade!, status: { ...c.trade!.status!, kind } } }) });
    expect(as('tp1').model!.goal).toBeTruthy();
    for (const kind of ['stopped', 'breakeven', 'tp12'] as const) {
      expect(as(kind).model, kind).toBeNull();
      expect(zigzagLines(as(kind)), kind).toBe(3);
    }
  });

  frm('im Aufbau: kein Zielpfeil, die Messlinie bleibt', () => {
    const l = layout(POINT_CASES.tdf);
    expect(l.candidate.verdict).toBe('forming');
    expect(l.model?.goal ?? null).toBeNull();
    expect(zigzagLines(l)).toBeGreaterThanOrEqual(3);
  });

  frm('Formationen ohne eigenen Zielpfeil bekommen keinen (Kopf-Schulter hat ihn seit 1214-A2.7.1: formation-obo-goal-lib.spec.ts)', () => {
    const c = OPEN[1];
    const l = layout(c);
    const other = layoutDArrow({
      candidate: l.candidate,
      form: 'LIB',
      width: 900,
      lastBar: { time: l.last.time, close: l.last.close },
      barSec: H4,
      pip: l.pip,
      x: l.x,
      y: l.y,
      text: (key) => key,
      fmt: String,
      ratio: String,
      pips: String,
      ruleName: (id) => id,
      opts: DEFAULT_ENTRY_SETTINGS,
    });
    expect(other).toBeNull();
  });
});
