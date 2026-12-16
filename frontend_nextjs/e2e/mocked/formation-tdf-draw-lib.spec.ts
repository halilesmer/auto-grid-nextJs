/**
 * Trendfortsetzung, Flagge: Zeichnungen (1214-A2.2, Halil 2026-12-15).
 *
 * - A2.2.1: der Mast (Z-TDF-02) trägt die Beschriftung `mast` („Mast (gemessene Bewegung)“), nicht die der Zone von H1.
 * - A2.2.2: die Flaggenlinien (Z-TDF-01a/01b) enden mit der Bruchkerze; ohne Bruch laufen sie bis zur letzten Kerze.
 * - A14.5.1: das gilt für die gezeichnete Linie (`layoutDrawings`, eine Trendlinie zeichnet nur ihre ersten zwei Anker), nicht nur für die Anker; vorher endete Z-TDF-01a bei F1.
 * Reihen wie in formation-tdf-target-side-lib.spec.ts (Flagge, Bruchkerze 77 schließt bei 159,5).
 * FRM-11 Formationserkennung: Trendfortsetzung
 */
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { layoutDrawings } from '../../src/lib/formation/drawingLayout';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, patched, plain, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const tdf = (title: string, fn: () => void) => test(title, { tag: ['@FRM-11'] }, fn);

const LEAD: Row[] = Array.from({ length: 40 }, () => plain(100, 100));
const legs = (count: number, slow: Record<number, number> = {}): number[] => Array.from({ length: count }, (_, i) => slow[i] ?? 4);
const FLAG = [...LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 154, 141, 170, 150], legs(10, { 8: 8 }), 3)];
const breakAt = (rows: Row[], at: number, close: number): Row[] => {
  const o = rows[at][0];
  return patched(rows, at, [o, Math.max(o, close) + 0.1, Math.min(o, close) - 8, close]).slice(0, at + 1);
};
/** Kerzen nach dem Bruch, die zwischen Einstieg und Stop bleiben (der Handel bleibt offen) */
const calm = (n: number): Row[] => Array.from({ length: n }, () => plain(159, 160));

function candidateOf(rows: Row[]): Candidate {
  const ctx = new FormationContext('TEST', { H4: { bars: barsOf(rows, H4), missing: [] } }, { trend: FIXTURE_TREND });
  const c = analyzeTdf(ctx, rows.length * H4).find((x) => x.tf === 'H4')!.candidate;
  expect(c, 'Kandidat').toBeTruthy();
  return c!;
}
const timeOf = (rows: Row[], idx: number) => barsOf(rows, H4)[idx].time;
const endOf = (c: Candidate, id: string) => c.drawings.find((d) => d.id === id)!.anchors.at(-1)!.time;
/** Rechtes Ende der gezeichneten Linie (x = Zeit): wie die Seite sie zeichnet */
function drawnEndOf(c: Candidate, id: string, rows: Row[]): number {
  const bars = barsOf(rows, H4);
  const last = bars[bars.length - 1];
  const groups = layoutDrawings({
    candidate: c,
    form: 'TDF',
    width: Number.MAX_SAFE_INTEGER,
    lastBar: { time: last.time, close: last.close },
    x: (t) => t,
    y: (p) => p,
    yRsi: () => null,
    text: (k) => k,
    fmt: (n) => String(n),
  });
  const lines = groups.find((g) => g.id === id)!.prims.filter((p) => p.kind === 'line');
  expect(lines.length, `${id}: eine Linie`).toBe(1);
  const l = lines[0] as Extract<(typeof lines)[number], { kind: 'line' }>;
  return Math.max(l.x1, l.x2);
}

for (const sell of [false, true]) {
  const rowsOf = (rows: Row[]) => (sell ? mirror(rows) : rows);
  const side = sell ? 'Verkauf (Spiegel)' : 'Kauf';

  tdf(`Flagge ${side}: der Mast hat die Beschriftung „mast“`, () => {
    const c = candidateOf(rowsOf(breakAt(FLAG, 77, 159.5)));
    expect(c.drawings.find((d) => d.id === 'Z-TDF-02')?.label).toBe('mast');
  });

  tdf(`Flagge ${side}: die Flaggenlinien enden mit der Bruchkerze, auch wenn danach Kerzen folgen`, () => {
    const rows = rowsOf([...breakAt(FLAG, 77, 159.5), ...calm(5)]);
    const c = candidateOf(rows);
    expect(c.trade?.entryIdx).toBe(77);
    expect(endOf(c, 'Z-TDF-01a')).toBe(timeOf(rows, 77));
    expect(endOf(c, 'Z-TDF-01b')).toBe(timeOf(rows, 77));
    expect(drawnEndOf(c, 'Z-TDF-01a', rows)).toBe(timeOf(rows, 77));
    expect(drawnEndOf(c, 'Z-TDF-01b', rows)).toBe(timeOf(rows, 77));
    expect(timeOf(rows, 77)).toBeLessThan(timeOf(rows, rows.length - 1));
  });

  tdf(`Flagge ${side}: ohne Bruch laufen die Flaggenlinien bis zur letzten Kerze`, () => {
    const rows = rowsOf(FLAG.slice(0, 77));
    const c = candidateOf(rows);
    expect(endOf(c, 'Z-TDF-01a')).toBe(timeOf(rows, rows.length - 1));
    expect(drawnEndOf(c, 'Z-TDF-01a', rows)).toBe(timeOf(rows, rows.length - 1));
    expect(drawnEndOf(c, 'Z-TDF-01b', rows)).toBe(timeOf(rows, rows.length - 1));
  });
}
