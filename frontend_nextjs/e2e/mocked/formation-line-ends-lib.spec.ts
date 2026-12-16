/**
 * Linienenden Kopf-Schulter und Dreieck (1214-A14.5.2.1/.2, Halil 2026-12-16).
 *
 * - A14.5.2.1 = A: Nackenlinie (Z-OBO-02) und untere Dreieckslinie (Z-TDF-05) enden mit der Bruchkerze; ohne Bruch laufen sie bis zur letzten Kerze (wie die Flaggenlinien, 1214-A2.2.2).
 *   Beide Linien haben zwei Anker; der Zeichner zeichnet nur die ersten zwei Anker einer Trendlinie (drawingLayout `case 'trendline'`).
 * - A14.5.2.2 = A: der Weg zum Ziel (Z-OBO-08) hat zwei Anker `[RS, B]`.
 * - Die Einstiegshöhe ändert sich nicht: sie liegt auf der Geraden N1–N2.
 * FRM-10 Kopf-Schulter, FRM-11 Trendfortsetzung
 */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { FormationContext } from '../../src/lib/formation/context';
import { layoutDrawings } from '../../src/lib/formation/drawingLayout';
import { pendingEntryOf } from '../../src/lib/formation/entryLevel';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, atIso, loadPointCase } from '../fixtures/formation-point-arrow';
import { named, trendOf } from '../fixtures/formation-trend';

const tag = { tag: ['@FRM-10', '@FRM-11'] };

const OBO_BREAK = { name: 'obo', form: 'OBO', fixture: 'obo-sell-h4-01', iso: '2025-11-24T16:00' } as const;
const OBO_FORMING = { name: 'obo', form: 'OBO', fixture: 'obo-sell-h4-01', iso: '2025-12-02T12:00' } as const;
const TRI_FIXTURE = 'tdf-tri-h4-02';
const TRI_BREAK_ISO = '2025-12-16T20:00';
const TRI_FORMING_ISO = '2025-12-16T12:00';

function triangle(iso: string) {
  const path = `e2e/fixtures/formation/${TRI_FIXTURE}.json`;
  const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const t = atIso(iso);
  const ctx = new FormationContext(fixture.symbol, { H4: fixture.bars }, { trend: trendOf(fixture.bars) });
  const form = analyzeTdf(ctx, t).find((a) => a.tf === 'H4')!.forms.find((f) => f.form === 'triangle');
  const closed = fixture.bars.filter((b) => b.time + H4 <= t);
  return { candidate: form?.candidate as Candidate | undefined, closed };
}
const drawing = (c: Candidate, id: string) => c.drawings.find((d) => d.id === id);
const drawnEnd = (c: Candidate, form: 'OBO' | 'TDF', id: string, last: { time: number; close: number }): number => {
  const groups = layoutDrawings({ candidate: c, form, width: Number.MAX_SAFE_INTEGER, lastBar: last, x: (t) => t, y: (p) => p, yRsi: () => null, text: (k) => k, fmt: (n) => String(n) });
  const lines = groups.find((g) => g.id === id)!.prims.filter((p) => p.kind === 'line');
  expect(lines.length, `${id}: eine Linie`).toBe(1);
  const l = lines[0] as Extract<(typeof lines)[number], { kind: 'line' }>;
  return Math.max(l.x1, l.x2);
};

test('Kopf-Schulter mit Bruch: Nackenlinie hat zwei Anker, der letzte auf der Bruchkerze und auf der Geraden', tag, () => {
  const { candidate: c, last } = loadPointCase(OBO_BREAK);
  const a = drawing(c, 'Z-OBO-02')!.anchors;
  const b = c.points.B!;
  expect(a).toHaveLength(2);
  expect(a[1].time).toBe(b.time);
  const [n1, n2] = [c.points.N1!, c.points.N2!];
  const line = (t: number) => n1.price + ((n2.price - n1.price) * (t - n1.time)) / (n2.time - n1.time);
  expect(a[1].price).toBeCloseTo(line(b.time), 8);
  expect(drawnEnd(c, 'OBO', 'Z-OBO-02', { time: last.time, close: last.close })).toBe(b.time);
});

test('Kopf-Schulter ohne Bruch: der letzte Anker liegt auf der letzten Kerze', tag, () => {
  const { candidate: c, last } = loadPointCase(OBO_FORMING);
  expect(c.points.B).toBeUndefined();
  const a = drawing(c, 'Z-OBO-02')!.anchors;
  expect(a).toHaveLength(2);
  expect(a[1].time).toBe(last.time);
  expect(drawnEnd(c, 'OBO', 'Z-OBO-02', { time: last.time, close: last.close })).toBe(last.time);
});

test('Kopf-Schulter: Weg zum Ziel Z-OBO-08 hat zwei Anker [RS, B]', tag, () => {
  const r = loadPointCase({ name: 'obo', form: 'OBO', fixture: 'obo-sell-h4-01', iso: '2025-11-24T16:00' });
  const c = r.candidate;
  const d = drawing(c, 'Z-OBO-08');
  if (!d) throw new Error('Z-OBO-08 fehlt: Fall wählen, in dem der Handel ein Ziel hat');
  expect(d.anchors).toHaveLength(2);
  expect(d.anchors[0].time).toBe(c.points.RS!.time);
  expect(d.anchors[1].time).toBe(c.points.B!.time);
});

test('Kopf-Schulter: Einstiegshöhe liegt auf der Geraden N1–N2', tag, () => {
  const { candidate: c } = loadPointCase(OBO_FORMING);
  const a = drawing(c, 'Z-OBO-02')!.anchors;
  const [n1, n2] = [c.points.N1!, c.points.N2!];
  const slope = (n2.price - n1.price) / (n2.time - n1.time);
  expect((a[1].price - a[0].price) / (a[1].time - a[0].time)).toBeCloseTo(slope, 12);
  expect(a[0].time).toBe(n1.time);
});

test('Dreieck mit Bruch: Z-TDF-05 hat zwei Anker, der letzte auf der Bruchkerze, auf der Geraden L1–L2', tag, () => {
  const { candidate: c, closed } = triangle(TRI_BREAK_ISO);
  expect(c, 'Dreieck').toBeTruthy();
  const a = drawing(c!, 'Z-TDF-05')!.anchors;
  const last = closed[closed.length - 1];
  expect(a).toHaveLength(2);
  const b = c!.points.B!;
  expect(a[1].time).toBe(b.time);
  const [l1, l2] = [c!.points.L1!, c!.points.L2!];
  const line = (t: number) => l2.price + ((l2.price - l1.price) / (l2.time - l1.time)) * (t - l2.time);
  expect(a[1].price).toBeCloseTo(line(b.time), 8);
  expect(drawnEnd(c!, 'TDF', 'Z-TDF-05', { time: last.time, close: last.close })).toBe(b.time);
});

test('Dreieck ohne Bruch: der letzte Anker liegt auf der letzten Kerze', tag, () => {
  const { candidate: c, closed } = triangle(TRI_FORMING_ISO);
  expect(c, 'Dreieck').toBeTruthy();
  expect(c!.points.B).toBeUndefined();
  const last = closed[closed.length - 1];
  const a = drawing(c!, 'Z-TDF-05')!.anchors;
  expect(a).toHaveLength(2);
  expect(a[1].time).toBe(last.time);
  expect(drawnEnd(c!, 'TDF', 'Z-TDF-05', { time: last.time, close: last.close })).toBe(last.time);
});

test('Einstiegshöhe (pendingEntryOf) stimmt mit der unabhängig berechneten Geraden N1–N2 überein', tag, () => {
  const { candidate: c } = loadPointCase(OBO_FORMING);
  const p = pendingEntryOf(c, 'OBO');
  expect(p, 'wartender Einstieg').toBeTruthy();
  const [n1, n2] = [c.points.N1!, c.points.N2!];
  for (const t of [n2.time, n2.time + 3 * H4, n2.time + 40 * H4]) {
    expect(p!.priceAt(t)).toBeCloseTo(n1.price + ((n2.price - n1.price) * (t - n1.time)) / (n2.time - n1.time), 8);
  }
});
