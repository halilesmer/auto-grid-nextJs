/**
 * Zielpfeil der Kopf-Schulter bei offenem Handel (1214-A2.7.1 = B), ohne Browser: wie bei der Trendfortsetzung (FRM-71) geht der Pfeil schräg vom Ausbruchspunkt B
 * (dritter Punkt von Z-OBO-04, Nackenlinie an der Bruchkerze) zum Ziel (Z-OBO-05) an der letzten Kerze, mit „hedefe n pip“; das letzte Stück von Z-OBO-04 (B → Ziel, senkrecht) entfällt.
 * Im Aufbau, nach dem Ende des Handels, ungültig und ohne Handel (`headShort`, `targetBehind`) gibt es keinen Pfeil.
 * Dazu 1214-A2.6: die Zonenschrift („Bölge“) verdeckt keinen Punktnamen (K, LS, RS …).
 * FRM-71 Zielpfeil bei offenem Handel, FRM-10 Kopf-Schulter
 */
import { expect, test } from '@playwright/test';
import { layoutDArrow } from '../../src/lib/formation/dArrow';
import { layoutDrawings, type DrawingGroup, type Prim } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS, type EntrySettings } from '../../src/lib/formation/entrySettings';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { pipOf } from '../../src/lib/formation/xabcd';
import { translate } from '../../src/i18n/translate';
import type { Lang } from '../fixtures/i18n';
import { H4, loadPointCase, type PointCase } from '../fixtures/formation-point-arrow';

const frm = (name: string, fn: () => void) => test(name, { tag: ['@FRM-71', '@FRM-10'] }, fn);
const PX_PER_PIP = 0.5;

const OPEN: PointCase[] = [
  // Kâr/zarar oranı ≥ 1 (2,91 und 1,21): ab 1214-A2.2.1 öffnet ein Handel mit Verhältnis unter 1 nicht mehr, diese Fälle bleiben Handel
  { name: 'Verkauf', form: 'OBO', fixture: 'obo-gone-h4-01', iso: '2026-01-05T04:00' },
  { name: 'Kauf', form: 'OBO', fixture: 'obo-buy-h4-01', iso: '2025-11-18T00:00' },
];
const ENDED: PointCase = { name: 'Ziel erreicht', form: 'OBO', fixture: 'obo-sell-h4-01', iso: '2025-11-27T08:00' };
const INVALID: PointCase = { name: 'ungültig', form: 'OBO', fixture: 'obo-sell-h4-01', iso: '2025-11-12T08:00' };
const FORMING: PointCase = { name: 'im Aufbau', form: 'OBO', fixture: 'obo-sell-h4-01', iso: '2025-11-14T16:00' };
const HEAD_SHORT: PointCase = { name: 'Kopf zu kurz', form: 'OBO', fixture: 'obo-buy-h4-01', iso: '2025-11-07T16:00' };

function layout(c: PointCase, over: { opts?: EntrySettings; live?: number; lang?: Lang; pxPerPip?: number; barPx?: number; lastX?: number } = {}) {
  const { candidate, last, fixture } = loadPointCase(c);
  const pip = pipOf(fixture.symbol);
  const x = (time: number) => (over.lastX ?? 800) + ((time - last.time) / H4) * (over.barPx ?? 8);
  const y = (price: number) => 600 - ((price - last.close) / pip) * (over.pxPerPip ?? PX_PER_PIP);
  const lang = over.lang ?? 'tr';
  const shared = {
    candidate,
    form: c.form,
    width: 900,
    lastBar: { time: last.time, close: last.close },
    barSec: H4,
    x,
    y,
    text: (key: string, params?: Record<string, string | number>) => translate(lang, key as never, { tf: 'D1', up: 'W1', ...params }),
    fmt: (n: number) => String(Number(n.toFixed(5))),
    opts: over.opts ?? DEFAULT_ENTRY_SETTINGS,
    live: over.live ?? null,
  };
  const model = layoutDArrow({ ...shared, pip, ratio: (n) => n.toFixed(3), pips: (n) => n.toFixed(1), ruleName: (id) => ruleText(lang, id) ?? id });
  const groups = layoutDrawings({ ...shared, yRsi: () => null });
  const measure = candidate.drawings.find((d) => d.id === 'Z-OBO-04')?.anchors;
  return { candidate, model, groups, measure, last, pip, x, y };
}

const measureLines = (l: ReturnType<typeof layout>) => l.groups.find((g) => g.id === 'Z-OBO-04')?.prims.filter((p) => p.kind === 'line').length ?? 0;

test.describe('FRM-71 Zielpfeil der Kopf-Schulter', () => {
  for (const c of OPEN) {
    frm(`offener Handel (${c.name}): Pfeil von B zum Ziel an der letzten Kerze, ohne senkrechtes Endstück`, () => {
      const l = layout(c);
      expect(l.candidate.verdict).toBe('valid');
      expect(l.candidate.trade!.status!.kind).toBe('open');
      const t = l.candidate.trade!;
      expect(Math.abs(t.tp1! - t.entry!) / Math.abs(t.stop! - t.entry!)).toBeGreaterThanOrEqual(1);
      expect(l.candidate.side).toBe(c.name === 'Verkauf' ? 'sell' : 'buy');
      const b = l.measure![2];
      const target = l.candidate.drawings.find((d) => d.id === 'Z-OBO-05')!.anchors[0].price;
      const m = l.model!;
      expect(m.state).toBe('open');
      const goal = m.goal!;
      expect(goal.x).toBeCloseTo(l.x(l.last.time), 6);
      expect(goal.y).toBeCloseTo(l.y(target), 6);
      // Beginn 6 px (bei kurzem Weg ein Viertel) nach B (nicht am Einstieg), Spitze 8 px (höchstens halber Weg) vor der Ringmitte, beide auf der Geraden B → Ziel
      const [bx, by] = [l.x(b.time), l.y(b.price)];
      const len = Math.hypot(goal.x - bx, goal.y - by);
      const [ux, uy] = [(goal.x - bx) / len, (goal.y - by) / len];
      const a = m.arrow!;
      const [tail, tip] = [Math.min(6, len / 4), Math.min(8, len / 2)];
      expect(a.x1).toBeCloseTo(bx + tail * ux, 6);
      expect(a.y1).toBeCloseTo(by + tail * uy, 6);
      expect(a.x2).toBeCloseTo(goal.x - tip * ux, 6);
      expect(a.y2).toBeCloseTo(goal.y - tip * uy, 6);
      const left = Math.max(0, (l.candidate.side === 'buy' ? target - l.last.close : l.last.close - target) / l.pip);
      expect(goal.badge!.text).toBe(`hedefe ${left.toFixed(1)} pip`);
      expect(goal.badge!.y > goal.y).toBe(l.candidate.side === 'sell');
      // Messung: K → Nacken → B bleibt (2 Linien), das Stück B → Ziel entfällt
      expect(measureLines(l)).toBe(2);
      expect(m.tag).toBeNull();
      expect(m.level).toBeNull();
      expect(m.tip!.body).toContain('kırılım noktasından');
    });
  }

  frm('Farbe, Pips aus, Sprachen, Hinweis', () => {
    const c = OPEN[0];
    expect(layout(c, { opts: { ...DEFAULT_ENTRY_SETTINGS, arrowColor: 'side' } }).model!.arrow!.color).toBe('var(--danger)');
    expect(layout(c, { opts: { ...DEFAULT_ENTRY_SETTINGS, pips: false } }).model!.goal!.badge).toBeNull();
    expect(layout(c, { lang: 'en' }).model!.goal!.badge!.text).toMatch(/^[\d.]+ pips to target$/);
    expect(layout(c, { lang: 'en' }).model!.tip!.body).toContain('breakout point');
    expect(layout(c, { lang: 'de' }).model!.goal!.badge!.text).toMatch(/^noch [\d.]+ Pips bis zum Ziel$/);
    expect(layout(c, { lang: 'de' }).model!.tip!.body).toContain('Ausbruchspunkt');
  });

  for (const c of [ENDED, INVALID, FORMING, HEAD_SHORT]) {
    frm(`${c.name}: kein Zielpfeil`, () => {
      const l = layout(c);
      expect(l.model?.goal ?? null).toBeNull();
      if (c === HEAD_SHORT) {
        expect(l.candidate.trade!.reason.tp1).toBe('headShort');
        expect(l.candidate.trade!.status).toBeUndefined();
      }
      // Messung unverändert, wo es sie gibt: K → Nacken → B → Ziel
      if (l.measure) expect(measureLines(l)).toBe(3);
    });
  }

  frm('Zieltyp „hinter dem Einstieg“ (targetBehind): ohne Z-OBO-05 kein Zielpfeil', () => {
    const l = layout(OPEN[0]);
    const candidate = { ...l.candidate, drawings: l.candidate.drawings.filter((d) => d.id !== 'Z-OBO-05') };
    const lay = layoutDrawings({
      candidate,
      form: 'OBO',
      width: 900,
      lastBar: { time: l.last.time, close: l.last.close },
      barSec: H4,
      stack: undefined as never,
      x: l.x,
      y: l.y,
      yRsi: () => null,
      text: (k: string) => k,
      fmt: String,
      opts: DEFAULT_ENTRY_SETTINGS,
    } as never);
    expect(lay.find((g) => g.id === 'Z-OBO-04')!.prims.filter((p) => p.kind === 'line')).toHaveLength(3);
  });
});

// ---- 1214-A2.6: Zonenschrift und Punktnamen ----
type TextPrim = Extract<Prim, { kind: 'text' }>;
const box = (p: TextPrim) => {
  const w = p.text.length * (p.bold ? 7 : 6);
  const x1 = p.anchor === 'end' ? p.x - w : p.x;
  return { x1, x2: x1 + w, y1: p.y - 10, y2: p.y + 3 };
};
const meets = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

test.describe('FRM-10 Zonenschrift deckt keinen Punktnamen (1214-A2.6)', () => {
  const all: PointCase[] = [
    ...[
      '2025-11-21T20:00', '2025-11-12T08:00', '2025-11-14T16:00', '2025-11-27T08:00', '2025-11-05T04:00',
    ].map((iso) => ({ name: `sell ${iso}`, form: 'OBO' as const, fixture: 'obo-sell-h4-01', iso })),
    ...[
      '2025-10-18T00:00', '2025-11-07T16:00', '2025-11-18T00:00', '2025-11-20T20:00', '2025-11-13T04:00', '2025-10-28T20:00',
    ].map((iso) => ({ name: `buy ${iso}`, form: 'OBO' as const, fixture: 'obo-buy-h4-01', iso })),
    ...['2025-10-07T12:00', '2025-10-24T16:00', '2025-11-07T20:00'].map((iso) => ({ name: `buy2 ${iso}`, form: 'OBO' as const, fixture: 'obo-buy-h4-02', iso })),
  ];
  const ZONES = ['Z-OBO-03', 'Z-OBO-07'];
  const zoneTexts = (groups: DrawingGroup[]) => groups.filter((g) => ZONES.includes(g.id)).flatMap((g) => g.prims.filter((p): p is TextPrim => p.kind === 'text'));
  const nameTexts = (groups: DrawingGroup[]) => groups.filter((g) => !ZONES.includes(g.id)).flatMap((g) => g.prims.filter((p): p is TextPrim => p.kind === 'text' && !!p.bold));

  for (const c of all) {
    frm(`${c.name}: Bölge-Schrift kreuzt keinen Punktnamen`, () => {
      // mehrere Maßstäbe (ab 6 px je Kerze und 0,5 px je Pip; darunter liegen Punkte und Zonen so dicht, dass kein Platz bleibt: die Schrift bleibt dann im Bild, kann aber Namen oder die andere Zonenschrift berühren): die Lage von Zone und Punktnamen zueinander hängt vom Zoom ab
      for (const pxPerPip of [0.5, 1, 2]) {
        for (const barPx of [6, 8, 16, 24]) for (const lastX of [600, 800, 835, 860, 890]) {
          const l = layout(c, { pxPerPip, barPx, lastX });
          for (const z of zoneTexts(l.groups)) for (const n of nameTexts(l.groups)) expect(meets(box(z), box(n)), `${z.text} / ${n.text} (${pxPerPip} px/pip, ${barPx} px/Kerze, letzte Kerze bei ${lastX})`).toBe(false);
          // 1214-A2.6 (Nachtrag): die Schrift liegt im Zeichenbereich (0 bis Breite, ohne Preisachse) und zwei Zonenschriften decken sich nicht
          const zones = zoneTexts(l.groups);
          const at = `${pxPerPip} px/pip, ${barPx} px/Kerze, letzte Kerze bei ${lastX}`;
          for (const z of zones) {
            expect(box(z).x1, `links im Bild (${at})`).toBeGreaterThanOrEqual(0);
            expect(box(z).x2, `rechts im Bild (${at})`).toBeLessThanOrEqual(900);
          }
          // der Zielpfeil (offener Handel) liegt nicht unter einer Zonenschrift
          // (nur mit dem üblichen rechten Rand von mindestens 60 px; knapper am Rand schiebt `separateLabels` die Schriften nach der Wahl noch auf den Pfeil)
          const arrow = lastX <= 840 ? l.model?.arrow : null;
          if (arrow) {
            const r = { x1: Math.min(arrow.x1, arrow.x2), x2: Math.max(arrow.x1, arrow.x2), y1: Math.min(arrow.y1, arrow.y2), y2: Math.max(arrow.y1, arrow.y2) };
            for (const z of zones) expect(meets(box(z), r), `Zonenschrift auf dem Zielpfeil (${at})`).toBe(false);
            // Zielring und Abzeichen „hedefe n pip“
            const goal = l.model!.goal!;
            const ring = { x1: goal.x - 6, x2: goal.x + 6, y1: goal.y - 6, y2: goal.y + 6 };
            const badge = goal.badge ? { x1: goal.badge.x, x2: goal.badge.x + goal.badge.w, y1: goal.badge.y, y2: goal.badge.y + goal.badge.h } : null;
            for (const z of zones) {
              expect(meets(box(z), ring), `Zonenschrift auf dem Zielring (${at})`).toBe(false);
              if (badge) expect(meets(box(z), badge), `Zonenschrift auf dem Abzeichen (${at})`).toBe(false);
            }
          }
          for (let i = 0; i < zones.length; i++) for (let j = i + 1; j < zones.length; j++) {
            // `separateLabels` hält rechts ausgerichtete Schriften mindestens 12 px auseinander (Schrifthöhe 11 px)
            const [a, b] = [box(zones[i]), box(zones[j])];
            const apart = Math.abs(zones[i].y - zones[j].y) >= 12 - 1e-9;
            expect(a.x1 < b.x2 && b.x1 < a.x2 && !apart, `zwei Zonenschriften (${at})`).toBe(false);
          }
        }
      }
    });
  }
});
