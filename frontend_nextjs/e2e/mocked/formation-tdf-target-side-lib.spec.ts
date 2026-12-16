/**
 * Trendfortsetzung: das Ziel liegt immer auf der Gewinnseite des Einstiegs (1214-A2.1, Halil 2026-12-14).
 *
 * Live-Befund (H1, 2026-12-14): AUDCAD-Flagge Verkauf, Einstieg 0,96555, TP1 0,96565 (1 Pip über dem Einstieg); EURUSD-Box Verkauf, Einstieg 1,10717,
 * Ziel 1,10761. Der Stand zählt ein Ziel nur auf der Gewinnseite (1120-A35.1) und prüft TP2 erst nach TP1: der Handel blieb einen Monat „offen“, hielt den
 * Vorrang und verdeckte spätere Trendfortsetzungen. Ursache: schließt die Bruchkerze schon jenseits des ersten Ziels (Flagge: nahe Kante der Zone von H1;
 * Dreieck und Box: die Höhe H ab der Kante), liegt es hinter dem Einstieg.
 *
 * Regelbuch (Handel, alle Unterformen): deckt Ziel 1 den Stop nicht, muss Ziel 2 angestrebt werden; Flagge: bei sehr großen Kerzen TP1 auslassen und TP2
 * nehmen. Darum: liegt das erste Ziel nicht auf der Gewinnseite, ist das zweite Ziel der Form das eine Ziel (Flagge: Masthöhe = TP2; Dreieck: das fernere
 * von Höhe und Mast; Box: AB=CD = Masthöhe ab dem Tief der Pause). Liegt auch das zweite dahinter, gibt es keinen Handel (Grund `behindEntry`).
 *
 * Reihen (Kauf; Verkauf = Spiegel an 200): die Flagge, das Dreieck und die Box aus formation-tdf-lib.spec.ts / formation-ended-trade-drop-lib.spec.ts, die
 * Bruchkerze schließt weiter oben.
 * - Flagge: H1 160 (Zone 158,25 bis 160), Mast 118 → 160, C2 141; Bruchkerze 77 schließt bei 159,5 (über 158,25): TP1 158,25 liegt hinter dem Einstieg,
 *   das Ziel ist die Masthöhe 141 + 42 = 183. Schließt sie bei 184, liegt auch 183 dahinter: kein Handel.
 * - Dreieck: H1 160, L1 146, H2 159, L2 150; Höhe 174, Mast 146 + 42 = 188; Bruchkerze 78 schließt bei 175: das Ziel ist 188.
 * - Box: H1 160, Böden 146, Höhe 170,625, Mast 188; Bruchkerze 86 schließt bei 175: das Ziel ist 188.
 * Ohne Ziel auf der Gewinnseite ist die Basis mit der Einstiegskerze verbraucht: sie zeigt sich einmal (zum Schluss dieser Kerze), danach nicht mehr (wie ein beendeter Handel).
 * TP2 der Flagge hinter dem Einstieg (echte Reihe gar-buy-h4-01, ungültige Verkaufsflagge mit Pause tiefer als der Mast): TP1 ist das eine Ziel; vorher blieb der Rest nach TP1
 * offen (Stand „tp1“ noch 156 Kerzen später).
 * FRM-11 Formationserkennung: Trendfortsetzung · FRM-54 Formationsverlauf (Handel am Kern)
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { crvGate } from '../../src/lib/formation/trade';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { openTargetOf } from '../../src/lib/formation/drawingLayout';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import { singleTargetView } from '../../src/lib/formation/tradeView';
import type { TdfForm } from '../../src/lib/formation/tdfForms';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, patched, plain, walk, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const tdf = (title: string, fn: () => void) => test(title, { tag: ['@FRM-11', '@FRM-54'] }, fn);

// Ohne CRV-Sperre (1214-A2.2.1, wie die Mechanik-Tests in formation-ended-trade-drop-lib.spec.ts): die Reihen dieser Datei haben ein CRV unter 1; geprüft wird die Wahl des Ziels (1214-A2.1), nicht das Einstiegs-Tor (formation-entry-gate-lib.spec.ts)
test.beforeEach(() => {
  crvGate.on = false;
});
test.afterEach(() => {
  crvGate.on = true;
});

const LEAD: Row[] = Array.from({ length: 40 }, () => plain(100, 100));
const legs = (count: number, slow: Record<number, number> = {}): number[] => Array.from({ length: count }, (_, i) => slow[i] ?? 4);
/** Volumenstarke Bruchkerze `at`, die bei `close` schließt (Docht 8 unter dem Körper, wie `wide` in formation-tdf-lib.spec.ts) */
const breakAt = (rows: Row[], at: number, close: number): Row[] => {
  const o = rows[at][0];
  return patched(rows, at, [o, Math.max(o, close) + 0.1, Math.min(o, close) - 8, close]).slice(0, at + 1);
};
const FLAG = [...LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 154, 141, 170, 150], legs(10, { 8: 8 }), 3)];
const TRI = [...LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 159, 150, 175, 160], legs(10, { 8: 8 }), 3)];
const BOX = [...LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 159, 146.5, 159, 146, 175, 160], legs(12, { 10: 8 }), 3)];

const ctxOf = (rows: Row[]) => new FormationContext('TEST', { H4: { bars: barsOf(rows, H4), missing: [] } }, { trend: FIXTURE_TREND });
/** Kandidat zum Schluss der letzten Kerze der Reihe: der gezeigte, mit `form` der beste dieser Unterform */
function candidateOf(rows: Row[], form?: TdfForm): Candidate {
  const a = analyzeTdf(ctxOf(rows), rows.length * H4).find((x) => x.tf === 'H4')!;
  const c = form ? a.forms.find((f) => f.form === form)?.candidate : a.candidate;
  expect(c, `Kandidat ${form ?? 'gezeigt'}`).toBeTruthy();
  return c!;
}
const target09 = (c: Candidate) => c.drawings.find((d) => d.id === 'Z-TDF-09')?.anchors[0]?.price;

interface Case {
  name: string;
  rows: Row[];
  form?: TdfForm;
  entryIdx: number;
  entry: number;
  /** das eine Ziel (Kauf) */
  goal: number;
  /** Kerze, in der der Docht das Ziel erreicht (Pfad 3 Kerzen nach dem Einstieg) */
  endIdx: number;
  path: number[];
}

const CASES: Case[] = [
  { name: 'Flagge', rows: breakAt(FLAG, 77, 159.5), entryIdx: 77, entry: 159.5, goal: 183, endIdx: 80, path: [165, 175, 185] },
  { name: 'Dreieck', rows: breakAt(TRI, 78, 175), form: 'triangle', entryIdx: 78, entry: 175, goal: 188, endIdx: 81, path: [180, 185, 190] },
  { name: 'Box', rows: breakAt(BOX, 86, 175), form: 'box', entryIdx: 86, entry: 175, goal: 188, endIdx: 89, path: [180, 185, 190] },
];

test.describe('TDF: Ziel hinter dem Einstieg (1214-A2.1)', () => {
  for (const c of CASES) {
    for (const sell of [false, true]) {
      const px = (p: number) => (sell ? 200 - p : p);
      const rowsOf = (rows: Row[]) => (sell ? mirror(rows) : rows);
      const side = sell ? 'Verkauf (Spiegel)' : 'Kauf';

      tdf(`${c.name} ${side}: das erste Ziel liegt hinter dem Einstieg, das zweite Ziel der Form ist das eine Ziel`, () => {
        const cand = candidateOf(rowsOf(c.rows), c.form);
        expect(cand.verdict).toBe('valid');
        const trade = cand.trade!;
        expect(trade.entryIdx).toBe(c.entryIdx);
        expect(trade.entry).toBeCloseTo(px(c.entry), 9);
        expect(trade.tp1).toBeCloseTo(px(c.goal), 9);
        expect(trade.tp2).toBeUndefined();
        expect(trade.single).toBe(true);
        expect(trade.firstBehind).toBe(true);
        // das Ziel liegt auf der Gewinnseite
        expect(sell ? trade.tp1! < trade.entry! : trade.tp1! > trade.entry!).toBe(true);
        expect(trade.status?.kind).toBe('open');
        // die Zeichnung des Ziels (Zielpfeil, Etikett) zeigt dasselbe Ziel
        expect(target09(cand)).toBeCloseTo(px(c.goal), 9);
        expect(openTargetOf(cand, 'TDF')?.target).toBeCloseTo(px(c.goal), 9);
        // der Handelsblock nennt die Herkunft: das zweite Ziel, weil das erste hinter dem Einstieg lag
        expect(singleTargetView(trade, cand.side, 'TDF', cand.points).note).toBe('formation.trade.targetNote.tdf.second');
      });

      tdf(`${c.name} ${side}: erreicht der Kurs das Ziel, endet der Handel (er bleibt nicht offen)`, () => {
        const cand = candidateOf(rowsOf([...c.rows, ...walk(c.entry, c.path)]), c.form);
        expect(cand.trade?.status?.kind).toBe('target');
        expect(cand.trade?.status?.endIdx).toBe(c.endIdx);
        expect(cand.trade?.status?.tp1Fill).toBeCloseTo(px(c.goal), 9);
      });
    }
  }

  for (const sell of [false, true]) {
    const side = sell ? 'Verkauf (Spiegel)' : 'Kauf';
    const rows = sell ? mirror(breakAt(FLAG, 77, 184)) : breakAt(FLAG, 77, 184);

    tdf(`Flagge ${side}: liegen beide Ziele hinter dem Einstieg, gibt es keinen Handel und keinen Zielpfeil`, () => {
      const cand = candidateOf(rows);
      expect(cand.verdict).toBe('valid');
      const trade = cand.trade!;
      expect(trade.entry).toBeCloseTo(sell ? 16 : 184, 9);
      expect(trade.tp1).toBeNull();
      expect(trade.tp2).toBeUndefined();
      expect(trade.reason.tp1).toBe('behindEntry');
      expect(trade.status).toBeUndefined();
      expect(trade.entryIdx).toBeUndefined();
      expect(target09(cand)).toBeUndefined();
      expect(openTargetOf(cand, 'TDF')).toBeNull();
    });
  }

  for (const sell of [false, true]) {
    const side = sell ? 'Verkauf (Spiegel)' : 'Kauf';
    const base = breakAt(FLAG, 77, 184);
    const rows = [...base, ...walk(184, [185])];
    tdf(`Flagge ${side}: ohne Handel ist die Basis mit der Einstiegskerze verbraucht, eine Kerze später ist sie kein Kandidat mehr`, () => {
      const series = sell ? mirror(rows) : rows;
      const breakTime = barsOf(series, H4)[77].time;
      const byBreak = (c: Candidate) => c.points.B?.time === breakTime;
      // zum Schluss der Einstiegskerze: gezeigt, ohne Handel
      const atEntry = analyzeTdf(ctxOf(series.slice(0, 78)), 78 * H4).find((x) => x.tf === 'H4')!;
      expect(byBreak(atEntry.candidate)).toBe(true);
      expect(atEntry.candidate.trade?.reason.tp1).toBe('behindEntry');
      // eine Kerze später: weder gezeigt noch beste Basis ihrer Unterform
      const a = analyzeTdf(ctxOf(series), series.length * H4).find((x) => x.tf === 'H4')!;
      expect([a.candidate, ...a.forms.map((f) => f.candidate)].some(byBreak)).toBe(false);
    });
  }

  tdf('Flagge mit TP2 hinter dem Einstieg (echte Reihe gar-buy-h4-01, Verkauf, Einstieg in Kerze 63): TP1 ist das eine Ziel, der Handel endet', () => {
    const path = 'e2e/fixtures/formation/gar-buy-h4-01.json';
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const at = (i: number) => {
      const ctx = new FormationContext(fx.symbol, { H4: { bars: fx.bars.slice(0, i + 1), missing: [] } }, { trend: trendOf(fx.bars) });
      return analyzeTdf(ctx, fx.bars[i].time + H4).find((x) => x.tf === 'H4')!.candidate;
    };
    const cand = at(64);
    const trade = cand.trade!;
    expect(cand.side).toBe('sell');
    expect(trade.entryIdx).toBe(63);
    expect(trade.entry).toBeCloseTo(1.16759, 9);
    // TP2 (Masthöhe ab dem Ende der Pause) läge bei 1,16777, über dem Einstieg eines Verkaufs
    expect(trade.tp1).toBeCloseTo(1.15584, 9);
    expect(trade.tp2).toBeUndefined();
    expect(trade.single).toBe(true);
    expect(trade.firstBehind).toBeUndefined();
    expect(target09(cand)).toBeCloseTo(1.15584, 9);
    expect(singleTargetView(trade, cand.side, 'TDF', cand.points).note).toBe('formation.trade.targetNote.tdf.flag1');
    // am Ende der Reihe ist dieser Handel beendet, er hält die aktuelle Formation nicht zurück
    expect(at(fx.bars.length - 1).trade?.entryIdx).not.toBe(63);
  });

  tdf('Basis ohne Handel und Handel einer anderen Unterform in derselben Kerze (echte Reihe tdf-tri-h4-01, Kerze 168): gezeigt wird der Handel, die Regel B verbirgt ihn danach nicht', () => {
    const path = 'e2e/fixtures/formation/tdf-tri-h4-01.json';
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const ctx = new FormationContext(fx.symbol, { H4: { bars: fx.bars, missing: [] } }, { trend: FIXTURE_TREND });
    const at = (k: number) => analyzeTdf(ctx, fx.bars[k].time + H4).find((x) => x.tf === 'H4')!;
    // Kerze 168: die Schale (H1 163) bricht aus, ihr Ziel liegt hinter dem Einstieg (kein Handel); die Box (H1 163) geht in derselben Kerze ein, Ziel über dem Einstieg
    const a = at(168);
    const bowl = a.forms.find((f) => f.form === 'bowl')!.candidate;
    expect(bowl.trade?.reason.tp1).toBe('behindEntry');
    expect(a.candidate.points.FLOOR).toBeDefined();
    expect(a.candidate.trade?.entryIdx).toBe(168);
    expect(a.candidate.trade!.tp1!).toBeGreaterThan(a.candidate.trade!.entry!);
    // eine Kerze später: der Handel der Box bleibt gezeigt (zum Schluss seiner Einstiegskerze war er gezeigt)
    const next = at(169).candidate;
    expect(next.points.FLOOR).toBeDefined();
    expect(next.trade?.entryIdx).toBe(168);
    expect(next.trade?.status?.kind).toBe('open');
  });

  tdf('Flagge ohne Mast (kein TP2): auch mit TP1 hinter dem Einstieg bleibt der Grund „kein Ziel“ (TDF-09), wie vorher', () => {
    const base = zig([160, 146, 154, 141, 170, 150], 4, 3);
    const o = base[15][0];
    const rows = patched(base, 15, [o, 159.1, Math.min(o, 159) - 8, 159]).slice(0, 16);
    const a = analyzeTdf(ctxOf(rows), rows.length * H4).find((x) => x.tf === 'H4')!;
    const flag = [a.candidate, ...a.forms.map((f) => f.candidate)].find((c) => c.points.C1 && c.trade?.entry === 159)!;
    expect(flag.trade?.tp1).toBeCloseTo(158.25, 9);
    expect(flag.trade?.reason.tp1).toBe('TDF-09');
    expect(flag.trade?.entryIdx).toBeUndefined();
  });

  tdf('Gegenprobe: liegt TP1 auf der Gewinnseite, bleiben die zwei Ziele der Flagge (TP1 Zone von H1, TP2 Masthöhe)', () => {
    const cand = candidateOf(breakAt(FLAG, 77, 151.875));
    const trade = cand.trade!;
    expect(trade.entry).toBeCloseTo(151.875, 9);
    expect(trade.tp1).toBeCloseTo(158.25, 9);
    expect(trade.tp2).toBeCloseTo(183, 9);
    expect(trade.single).toBeUndefined();
    expect(trade.firstBehind).toBeUndefined();
  });
});
