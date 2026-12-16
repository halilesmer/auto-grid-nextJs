/**
 * Kopf-Schulter (OBO/TOBO): ist die Kopfhöhe h kürzer als der Stop-Abstand |Einstieg − rechte Schulter|, gibt es keinen Handel (1214-A14.2.1, Halil 2026-12-16, A).
 * Das Regelbuch nennt den Satz ohne Kennung (nur PDF/TK). Gleichheit (h = Stop-Abstand) lässt den Handel bestehen.
 * Der Grund hat einen eigenen Schlüssel (`headShort`), getrennt von `targetBehind` und vom CRV: der zweite Einstieg (1214-A2.3.1) liest ihn nicht als CRV < 1.
 *
 * Reihe (Verkauf; Kauf = Spiegel an 200) wie formation-fixed-target-side-lib.spec.ts: LS 135, N1 120, K 150, N2 121, RS 136; Hals − h = 92,375, h = 29,5.
 * Die Bruchkerze 73 schließt bei 100: Ziel 92,375 liegt davor (kein `targetBehind`), der Stop-Abstand 136 − 100 = 36 ist länger als h = 29,5 → `headShort`.
 * Gegenprobe: Schluss bei 116,5 → Stop-Abstand 19,5 < h, der Handel läuft.
 * FRM-10 Formationserkennung: Kopf-Schulter · FRM-54 Formationsverlauf
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeObo } from '../../src/lib/formation/oboChecks';
import type { ContextTimeframe } from '../../src/lib/formation/params';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, patched, plain, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const obo = (title: string, fn: () => void) => test(title, { tag: ['@FRM-10', '@FRM-54'] }, fn);

const ctxOf = (rows: Row[]) => new FormationContext('TEST', { H4: { bars: barsOf(rows, H4), missing: [] } }, { trend: FIXTURE_TREND });
const shownAt = (rows: Row[], k: number): Candidate => analyzeObo(ctxOf(rows.slice(0, k + 1)), (k + 1) * H4).find((x) => x.tf === 'H4')!.candidate;
const ids = (c: Candidate) => c.drawings.map((d) => d.id);

const oboRows = (close: number): Row[] => {
  const rows: Row[] = [...Array.from({ length: 40 }, () => plain(100, 100)), ...zig([100, 120, 108, 135, 120, 150, 121, 136, 110, 90], 4, 3)];
  return patched(rows, 73, [rows[73][0], rows[73][0] + 0.1, close - 1, close]);
};

test.describe('OBO: Kopfhöhe kürzer als der Stop-Abstand, kein Handel (1214-A14.2.1)', () => {
  for (const sell of [true, false]) {
    const side = sell ? 'Verkauf' : 'Kauf (Spiegel)';
    const px = (p: number) => (sell ? p : 200 - p);
    const rowsAt = (close: number) => (sell ? oboRows(close) : mirror(oboRows(close)));

    obo(`${side}: Schluss bei 100 (h 29,5 < Stop-Abstand 36), zum Schluss der Bruchkerze ohne Ziel, Stand und Zielmarke`, () => {
      const c = shownAt(rowsAt(100), 73);
      expect(c.side).toBe(sell ? 'sell' : 'buy');
      expect(c.points.B?.time).toBe(73 * H4);
      const t = c.trade!;
      expect(t.entry).toBeCloseTo(px(100), 9);
      expect(t.stop).toBeCloseTo(px(136), 9);
      expect(t.tp1).toBeNull();
      expect(t.reason.tp1).toBe('headShort');
      expect(t.status).toBeUndefined();
      expect(t.entryIdx).toBeUndefined();
      // die Messung der Kopfhöhe bleibt, Zielmarke und Weg zum Ziel fehlen (wie bei `targetBehind`)
      expect(ids(c)).toContain('Z-OBO-04');
      expect(ids(c)).not.toContain('Z-OBO-05');
      expect(ids(c)).not.toContain('Z-OBO-08');
    });

    obo(`${side}: eine Kerze später ist die Basis kein Kandidat mehr`, () => {
      for (const k of [74, 76]) {
        const c = shownAt(rowsAt(100), k);
        expect(c.points.B?.time, `Kerze ${k}`).not.toBe(73 * H4);
        expect(c.trade?.entryIdx, `Kerze ${k}`).not.toBe(73);
      }
    });

    obo(`${side}, Gegenprobe: Schluss bei 116,5 (Stop-Abstand 19,5 ≤ h 29,5), der Handel läuft`, () => {
      const t = shownAt(rowsAt(116.5), 74).trade!;
      expect(t.entryIdx).toBe(73);
      expect(t.tp1).toBeCloseTo(px(92.375), 9);
      expect(t.reason.tp1).toBeUndefined();
      expect(t.status?.kind).toBe('open');
    });
  }

  function fixtureOf(name: string) {
    const path = `e2e/fixtures/formation/${name}.json`;
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const tf = fx.timeframe as ContextTimeframe;
    const at = (i: number): Candidate => {
      const ctx = new FormationContext(fx.symbol, { [tf]: { bars: fx.bars.slice(0, i + 1), missing: [] } }, { trend: trendOf(fx.bars) });
      return analyzeObo(ctx, fx.bars[i].time + TIMEFRAME_SEC[tf]).find((x) => x.tf === tf)!.candidate;
    };
    return { fx, at };
  }

  obo('echte Reihe t618-buy-h4-01 (Kauf, Bruch in Kerze 155; bisher Stop bei −1 R): kein Handel, kein Stand', () => {
    const { at } = fixtureOf('t618-buy-h4-01');
    const c = at(155);
    expect(c.side).toBe('buy');
    expect(c.trade?.reason.tp1).toBe('headShort');
    expect(c.trade?.tp1).toBeNull();
    expect(c.trade?.status).toBeUndefined();
    const t = c.trade!;
    expect(c.points.B).toBeDefined();
    expect(Math.abs(t.entry! - t.stop!)).toBeGreaterThan(0);
    for (const k of [156, 170]) expect(at(k).trade?.entryIdx, `Kerze ${k}`).not.toBe(155);
  });
});
