/**
 * Gartley, Entscheidungen 1208-A9 (Halil, 2026-12-08/09): A9.1 GAR-20 entfällt, A9.2 GAR-08 ohne AB=CD-Grenze, A9.3 GAR-18/BAT-17 in der eigenen
 * Zeiteinheit, A9.4 GAR-19 aus den höheren Zeiteinheiten, A9.5 GAR-22 und GAR-23, E-6 (SIG-38) am Gartley-D.
 * Reihen wie in formation-gar-bat-lib.spec.ts: Kauf-Gartley X 100, A 130, B 111.46, C 122.92, D 106.41; 1 Pip = 0.01 (Symbol TEST).
 * FRM-07 Formationserkennung: Gartley und Bat
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import { scanFormations } from '../../src/lib/formation/scan';
import { parseFixture } from '../../src/lib/formation/fixture';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { checkGarCandidate, GAR_CHECK_IDS, sig38Blocks } from '../../src/lib/formation/garChecks';
import { buildEnv } from '../../src/lib/formation/reasons';
import { higherAgainst, SIG38_WAIT } from '../../src/lib/formation/xabcd';
import type { ContextTimeframe } from '../../src/lib/formation/params';
import type { Candidate, CheckState } from '../../src/lib/formation/types';
import { D1, END, H1, H4, M15, M5, barsOf, mirror, plain, walk, zig, type Row } from '../fixtures/formation-rows';
import { AT, M, N, U, atOf, harmonic, lowerRows, makeRun, state, type Tf } from '../fixtures/formation-harmonic';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-07' }, fn);
const runGar = makeRun(checkGarCandidate);
const runBat = makeRun(checkBatCandidate);
const GAR_PTS = [100, 130, 111.46, 122.92, 106.41];
const BASE = harmonic(GAR_PTS);

// ---- A9.1: GAR-20 entfällt ---------------------------------------------------------------------------------------

test.describe('A9.1: M15 ohne Ausschluss', () => {
  frm('GAR-20 gibt es nicht mehr, GAR-21 bis GAR-23 bleiben (danach GAR-24, 1213-A3)', () => {
    expect(GAR_CHECK_IDS).not.toContain('GAR-20');
    expect(GAR_CHECK_IDS.slice(-4)).toEqual(['GAR-21', 'GAR-22', 'GAR-23', 'GAR-24']);
  });
  frm('Gartley in M15 ist gültig wie in H4; Bat in M15 ist nicht mehr ausgeschlossen', () => {
    // BASE hat einen steilen D-Zug (SIG-38): die Umkehrkerze der tieferen Zeiteinheit (M5) gibt der Gartley den Einstieg (1216-A14.1.2)
    const gar = runGar({ M15: BASE, M5: lowerRows(AT, 106.41, true, M15 / M5) }, AT, { tf: 'M15' });
    expect(gar.checks.some((c) => c.id === 'GAR-20')).toBe(false);
    expect(gar.verdict).toBe('valid');
    expect(gar.invalidBy).toEqual([]);
    const bat = runBat({ M15: harmonic([100, 130, 115, 120.8, 103.42]) }, AT, { tf: 'M15' });
    expect(bat.checks.some((c) => c.id === 'BAT-16')).toBe(false);
    // ungültig nur wegen AB=CD weit weg, nicht mehr wegen der Zeiteinheit
    expect(bat.invalidBy).toEqual(['BAT-09']);
  });
});

// ---- A9.2: GAR-08 ------------------------------------------------------------------------------------------------

test.describe('A9.2: C bis 0.886 (GAR-16), nicht bis 0.728', () => {
  const at = (c: number) => runGar({ H4: harmonic([100, 130, 111.46, c, 106.41]), H1: lowerRows(AT, 106.41, true) });
  frm('C an 0.8 und 0.85 von A → B: GAR-08 ☑, GAR-06 ☐, gültig', () => {
    for (const c of [126.29, 127.22]) {
      const cand = at(c);
      expect([state(cand, 'GAR-08'), state(cand, 'GAR-06'), state(cand, 'GAR-16'), cand.verdict]).toEqual([M, N, N, 'valid']);
    }
  });
  frm('C an 0.9: GAR-16 ☑ macht die Formation ungültig, GAR-08 ☐', () => {
    const cand = at(128.15);
    expect([state(cand, 'GAR-08'), state(cand, 'GAR-16'), cand.verdict]).toEqual([N, M, 'invalid']);
    expect(cand.invalidBy).toContain('GAR-16');
  });
  frm('C an 0.3: die untere Grenze von GAR-08 bleibt (☐)', () => {
    expect(state(at(117.02), 'GAR-08')).toBe(N);
  });
  frm('GAR-09 bleibt Pflicht: AB=CD-D 6.07 vom Gartley-D entfernt ist ungültig', () => {
    const farther = runGar({ H4: harmonic([100, 130, 111.46, 118.88, 106.41]) });
    expect([state(farther, 'GAR-09'), farther.verdict]).toEqual([N, 'invalid']);
  });
});

// ---- A9.3: GAR-18 und BAT-17 in der Zeiteinheit der Formation ----------------------------------------------------------

test.describe('A9.3: Schluss jenseits von X in der eigenen Zeiteinheit', () => {
  const STEPS = { D1, H4, H1, M15 } as const;
  const ctxOf = (input: Partial<Record<keyof typeof STEPS, Row[]>>) => {
    const bars: ContextInput = {};
    for (const tf of Object.keys(input) as (keyof typeof STEPS)[]) bars[tf] = barsOf(input[tf]!, STEPS[tf]);
    return new FormationContext('TEST', bars, { trend: FIXTURE_TREND });
  };
  /** Eine fremde Reihe, in der eine Kerze unter X (100) schließt */
  const CLOSE_BELOW: Row[] = [[101, 101.2, 98.5, 99], ...Array.from({ length: 5 }, () => plain(105, 105))];
  const CLEAN: Row[] = Array.from({ length: 6 }, () => plain(105, 105));
  const GAR_CLOSE_X: Row[] = [...BASE, [101, 101.2, 98.5, 99]];
  const run = (own: Row[], other: Row[], tf: 'M15' | 'H4') => {
    const rows = own;
    const step = STEPS[tf];
    const pts = { tf: tf as ContextTimeframe, x: { time: AT.x * step, price: rows[AT.x][2] }, a: { time: AT.a * step, price: rows[AT.a][1] }, b: { time: AT.b * step, price: rows[AT.b][2] }, c: { time: AT.c * step, price: rows[AT.c][1] }, d: { time: AT.d! * step, price: rows[AT.d!][2] } };
    return checkGarCandidate(ctxOf(tf === 'M15' ? { M15: own, H4: other } : { H4: own, D1: other }), END, pts);
  };
  frm('M15: ein H4-Schluss unter X zählt nicht mehr (früher GAR-18 ☑), der M15-Schluss zählt', () => {
    expect(state(run(BASE, CLOSE_BELOW, 'M15'), 'GAR-18')).toBe(N);
    expect(state(run(GAR_CLOSE_X, CLEAN, 'M15'), 'GAR-18')).toBe(M);
  });
  frm('H4: ein D1-Schluss unter X zählt nicht; der H4-Schluss zählt', () => {
    expect(state(run(BASE, CLOSE_BELOW, 'H4'), 'GAR-18')).toBe(N);
    expect(state(run(GAR_CLOSE_X, CLEAN, 'H4'), 'GAR-18')).toBe(M);
  });
  frm('BAT-17 misst dieselbe Zeiteinheit (A9.3 gilt auch für Bat)', () => {
    const bat = harmonic([100, 130, 115, 120.8, 103.42]);
    const batClose: Row[] = [...bat, [101, 101.2, 98.5, 99]];
    const check = (rows: Row[], other: Row[]) => {
      const pts = { tf: 'M15' as const, x: { time: AT.x * M15, price: rows[AT.x][2] }, a: { time: AT.a * M15, price: rows[AT.a][1] }, b: { time: AT.b * M15, price: rows[AT.b][2] }, c: { time: AT.c * M15, price: rows[AT.c][1] }, d: { time: AT.d! * M15, price: rows[AT.d!][2] } };
      return checkBatCandidate(ctxOf({ M15: rows, H4: other }), END, pts);
    };
    expect(state(check(bat, CLOSE_BELOW), 'BAT-17')).toBe(N);
    expect(state(check(batClose, CLEAN), 'BAT-17')).toBe(M);
  });
});

// ---- A9.4: GAR-19 -------------------------------------------------------------------------------------------------

/** Hoch 130 nach 10 Kerzen (Wave 18,1), zweites Hoch 131 nach 16 Kerzen Gegenbewegung (Wave 10,5): Divergenz */
const DIVERGENT = [...Array.from({ length: 40 }, () => plain(100, 100)), ...zig([100, 130, 110, 131], [10, 6, 16], 3)];
/** Hoch 140 in 4 Kerzen, zweites Hoch 141 nach 16 Kerzen: keine Divergenz */
const STRONG = [...Array.from({ length: 40 }, () => plain(100, 100)), ...zig([100, 140, 120, 141], [4, 6, 16], 3)];
/** RSI(7) lange im Extrem: 40 Kerzen +2 je Kerze */
const RUN = walk(100, Array.from({ length: 40 }, (_, i) => 102 + 2 * i));
const FLAT = Array.from({ length: 60 }, () => plain(100, 100));
const STEPS_ALL = { W1: 7 * D1, D1, H4, H1, M15 } as const;

function gar19(tf: ContextTimeframe, input: Partial<Record<keyof typeof STEPS_ALL, Row[]>>): CheckState {
  const bars: ContextInput = {};
  for (const k of Object.keys(input) as (keyof typeof STEPS_ALL)[]) bars[k] = barsOf(input[k]!, STEPS_ALL[k]);
  const env = buildEnv(new FormationContext('T', bars, { trend: FIXTURE_TREND }), END, tf)!;
  return higherAgainst(env, tf, 'buy');
}

test.describe('A9.4: GAR-19 aus den höheren Zeiteinheiten', () => {
  frm('H4: RSI-Lauf in D1, Divergenz in W1 → ☑; W1 ohne Divergenz → ☐; ohne W1 → nicht messbar', () => {
    expect(gar19('H4', { H4: FLAT, D1: RUN, W1: DIVERGENT })).toBe(M);
    expect(gar19('H4', { H4: FLAT, D1: RUN, W1: STRONG })).toBe(N);
    expect(gar19('H4', { H4: FLAT, D1: RUN })).toBe(U);
  });
  frm('H4: der RSI-Lauf in H4 selbst zählt nicht mehr, nur der in D1', () => {
    expect(gar19('H4', { H4: RUN, D1: FLAT, W1: DIVERGENT })).toBe(N);
    expect(gar19('H4', { H4: FLAT, D1: RUN, W1: DIVERGENT })).toBe(M);
  });
  frm('D1: es gibt keine zweithöhere Zeiteinheit, die Bedingung ist nie messbar', () => {
    expect(gar19('D1', { D1: FLAT, W1: DIVERGENT })).toBe(U);
    expect(gar19('D1', { D1: DIVERGENT, W1: RUN })).toBe(U);
  });
  frm('H1: RSI-Lauf in H4, Divergenz in D1 und W1', () => {
    expect(gar19('H1', { H1: FLAT, H4: RUN, D1: DIVERGENT, W1: DIVERGENT })).toBe(M);
    expect(gar19('H1', { H1: FLAT, H4: RUN, D1: DIVERGENT, W1: STRONG })).toBe(N);
    expect(gar19('H1', { H1: FLAT, H4: RUN, D1: DIVERGENT })).toBe(U);
    expect(gar19('H1', { H1: FLAT, H4: FLAT, D1: DIVERGENT, W1: DIVERGENT })).toBe(N);
  });
  frm('M15: RSI-Lauf in H1, Divergenz in H4 und D1', () => {
    expect(gar19('M15', { M15: FLAT, H1: RUN, H4: DIVERGENT, D1: DIVERGENT })).toBe(M);
    expect(gar19('M15', { M15: FLAT, H1: RUN, H4: DIVERGENT, D1: STRONG })).toBe(N);
    expect(gar19('M15', { M15: FLAT, H1: RUN, H4: DIVERGENT })).toBe(U);
    expect(gar19('M15', { M15: FLAT, H1: FLAT, H4: DIVERGENT, D1: DIVERGENT })).toBe(N);
  });
});

// ---- A9.5: GAR-22 und GAR-23 ---------------------------------------------------------------------------------------

test.describe('A9.5: Trend der höheren Zeiteinheit und Umkehrkerze in der tieferen', () => {
  const UP = zig([100, 120, 110, 140, 125, 160], 8, 3);
  const rule = (id: string, kind: string, status: string) => (c: Candidate) => {
    const k = c.checks.find((x) => x.id === id)!;
    return [k.kind, k.status].join('/') === `${kind}/${status}`;
  };
  frm('GAR-22 und GAR-23 sind Verstärkungen aus Nebenquelle (bonus, secondary)', () => {
    const c = runGar({ H4: BASE });
    expect(rule('GAR-22', 'bonus', 'secondary')(c)).toBe(true);
    expect(rule('GAR-23', 'bonus', 'secondary')(c)).toBe(true);
  });
  frm('GAR-22 H4: D1 steigt → ☑ (Kauf), D1 fällt → ☐, ohne D1 → nicht messbar', () => {
    expect(state(runGar({ H4: BASE, D1: UP }), 'GAR-22')).toBe(M);
    expect(state(runGar({ H4: BASE, D1: mirror(UP) }), 'GAR-22')).toBe(N);
    expect(state(runGar({ H4: BASE }), 'GAR-22')).toBe(U);
  });
  frm('GAR-22 D1: der Trend in W1 zählt (nicht die Butterfly-Regel BUT-15, die in D1 nichts misst)', () => {
    const run = (weekly: Row[] | null) => {
      const bars: ContextInput = { D1: barsOf(BASE, D1) };
      if (weekly) bars.W1 = barsOf(weekly, 7 * D1);
      const pts = { tf: 'D1' as const, x: { time: AT.x * D1, price: BASE[AT.x][2] }, a: { time: AT.a * D1, price: BASE[AT.a][1] }, b: { time: AT.b * D1, price: BASE[AT.b][2] }, c: { time: AT.c * D1, price: BASE[AT.c][1] }, d: { time: AT.d! * D1, price: BASE[AT.d!][2] } };
      return checkGarCandidate(new FormationContext('TEST', bars, { trend: FIXTURE_TREND }), END, pts);
    };
    expect(state(run(UP), 'GAR-22')).toBe(M);
    expect(state(run(mirror(UP)), 'GAR-22')).toBe(N);
    expect(state(run(null), 'GAR-22')).toBe(U);
  });
  frm('GAR-22 Verkauf: D1 fällt → ☑', () => {
    expect(state(runGar({ H4: mirror(BASE), D1: mirror(UP) }, AT, { buy: false }), 'GAR-22')).toBe(M);
    expect(state(runGar({ H4: mirror(BASE), D1: UP }, AT, { buy: false }), 'GAR-22')).toBe(N);
  });
  frm('GAR-23 H4: Engulf in H1 ab D → ☑, ohne → ☐, ohne H1 → nicht messbar', () => {
    expect(state(runGar({ H4: BASE, H1: lowerRows(AT, 106.41, true) }), 'GAR-23')).toBe(M);
    expect(state(runGar({ H4: BASE, H1: lowerRows(AT, 106.41, false) }), 'GAR-23')).toBe(N);
    expect(state(runGar({ H4: BASE }), 'GAR-23')).toBe(U);
  });
  frm('GAR-23 M15: die Umkehrkerze steht in M5', () => {
    const m15 = (lower: Row[] | null) => runGar({ M15: BASE, ...(lower ? { M5: lower } : {}) } as Partial<Record<Tf, Row[]>>, AT, { tf: 'M15' });
    expect(state(m15(lowerRows(AT, 106.41, true, M15 / M5)), 'GAR-23')).toBe(M);
    expect(state(m15(lowerRows(AT, 106.41, false, M15 / M5)), 'GAR-23')).toBe(N);
    expect(state(m15(null), 'GAR-23')).toBe(U);
  });
  frm('GAR-22 und GAR-23 ändern das Urteil nicht', () => {
    const plainRun = runGar({ H4: BASE });
    const withBoth = runGar({ H4: BASE, D1: mirror(UP), H1: lowerRows(AT, 106.41, false) });
    expect([withBoth.verdict, withBoth.invalidBy]).toEqual([plainRun.verdict, plainRun.invalidBy]);
  });
});

// ---- E-6: SIG-38 am Gartley-D -----------------------------------------------------------------------------------

test.describe('E-6 (SIG-38): volumenstarke Kerze gegen den Trade vor der Berührung', () => {
  // langer Zug C → D: gleichmäßige Kerzen, keine ist volumenstark; die Berührung ist die Kerze von D
  const LONG = [10, 30, 6, 40];
  const AT_LONG = atOf(LONG);
  const rows = (points = GAR_PTS) => harmonic(points, LONG);
  /** Die Kerze vor der Berührung wird sehr breit und läuft gegen den Kauf (Schluss unter der Eröffnung), ohne das D-Level zu berühren */
  const withWide = (base: Row[], k: number, against = true): Row[] => {
    const [, h, l] = base[k];
    const span = h - l;
    const out = base.map((r) => [...r] as Row);
    out[k] = against ? [h + 8 * span, h + 8 * span + 0.1, l, l + 0.01] : [l, h + 8 * span, l - 0.001 + 0.002, h + 8 * span - 0.01];
    return out;
  };
  // SIG-38 entscheidet zum Schluss der Berührungskerze (wie ABCD-27): die Reihe endet an der Kerze von D
  const upToD = (r: Row[]) => r.slice(0, AT_LONG.d! + 1);
  const run = (r: Row[]) => runGar({ H4: upToD(r) }, AT_LONG);
  const noEntry = (c: Candidate) => ({ entry: c.trade!.entry, stop: c.trade!.stop, tp1: c.trade!.tp1, reason: c.trade!.reason });

  frm('ohne breite Kerze: Einstieg am D-Level (Grundlage der anderen Fälle)', () => {
    const c = run(rows());
    expect(c.trade!.entry).not.toBeNull();
    expect(state(c, 'GAR-08')).toBe(M);
    expect(state(c, 'GAR-10')).not.toBe(M);
  });
  frm('breite Kerze gegen den Kauf direkt vor der Berührung: kein Einstieg an der Berührung, die Formation wartet auf die Umkehrkerze, der Handelsblock nennt SIG-38 (1216-A14.1.2)', () => {
    const c = run(withWide(rows(), AT_LONG.d! - 1));
    expect(noEntry(c)).toEqual({ entry: null, stop: null, tp1: null, reason: { entry: SIG38_WAIT, stop: SIG38_WAIT, tp1: SIG38_WAIT } });
    // sie wird nicht ungültig, sondern bleibt im Aufbau; die Zeichnungen von Einstieg und Stop fehlen
    expect([c.verdict, c.invalidBy]).toEqual([run(rows()).verdict, run(rows()).invalidBy]);
    expect(c.drawings.map((d) => d.id)).not.toContain('Z-GAR-09');
    expect(c.drawings.map((d) => d.id)).not.toContain('Z-GAR-07');
  });
  frm('eine breite Kerze mit dem Trade (steigend beim Kauf) blockiert nicht', () => {
    expect(run(withWide(rows(), AT_LONG.d! - 1, false)).trade!.entry).not.toBeNull();
  });
  frm('eine breite Kerze früher als die letzte geschlossene blockiert nicht', () => {
    expect(run(withWide(rows(), AT_LONG.d! - 3)).trade!.entry).not.toBeNull();
  });
  frm('Verkauf (Spiegel): eine breite, steigende Kerze davor blockiert', () => {
    const mirrored = mirror(withWide(rows(), AT_LONG.d! - 1));
    const c = runGar({ H4: upToD(mirrored) }, AT_LONG, { buy: false });
    expect(c.trade!.reason.entry).toBe(SIG38_WAIT);
    expect(c.trade!.entry).toBeNull();
  });
  frm('GAR-08 ☐ hebt die Ausnahme nicht auf: C an 0.3 mit breiter Kerze bleibt ohne Einstieg', () => {
    const c = run(withWide(rows([100, 130, 111.46, 117.02, 106.41]), AT_LONG.d! - 1));
    expect(state(c, 'GAR-08')).toBe(N);
    expect(c.trade!.reason.entry).toBe(SIG38_WAIT);
  });

  frm('Ausnahme Cross-Zone: GAR-08 ☑ und GAR-10 ☑ heben die Blockade auf, jede andere Kombination nicht', () => {
    const view = { bars: [{ open: 1, close: 1 }, { open: 2, close: 1 }, { open: 1, close: 1 }], wide: [false, true, null] };
    const blocks = (g08: CheckState, g10: CheckState) => sig38Blocks(view, 'support', 2, g08, g10);
    expect([blocks(N, N), blocks(M, N), blocks(N, M), blocks(U, M), blocks(M, U)]).toEqual([true, true, true, true, true]);
    expect(blocks(M, M)).toBe(false);
  });
  frm('sig38Blocks: Richtung, Messbarkeit und erste Kerze', () => {
    const down = { bars: [{ open: 2, close: 1 }, { open: 1, close: 1 }], wide: [true, true] };
    const up = { bars: [{ open: 1, close: 2 }, { open: 1, close: 1 }], wide: [true, true] };
    expect([sig38Blocks(down, 'support', 1, N, N), sig38Blocks(down, 'resistance', 1, N, N)]).toEqual([true, false]);
    expect([sig38Blocks(up, 'support', 1, N, N), sig38Blocks(up, 'resistance', 1, N, N)]).toEqual([false, true]);
    expect(sig38Blocks({ ...down, wide: [null, true] }, 'support', 1, N, N)).toBe(false);
    expect(sig38Blocks(down, 'support', 0, N, N)).toBe(false);
  });

  frm('ein eingegangener Handel bleibt: spätere Kerzen ändern den Einstieg nicht (keine rückwirkende Löschung)', () => {
    const entered = run(rows());
    const later = runGar({ H4: [...upToD(rows()), plain(106.5, 107), plain(107, 107.5)] }, AT_LONG);
    expect(entered.trade!.entry).not.toBeNull();
    expect(later.trade!.entryIdx).toBe(entered.trade!.entryIdx);
    expect(later.trade!.entry).toBe(entered.trade!.entry);
  });

  frm('echte Reihe (tdf-flag-h4-01): der Verkauf mit Einstieg in Kerze 124 bleibt zu den Schlüssen 125 bis 129 gezeigt (die Ausnahme GAR-10 kippt in Kerze 128)', () => {
    const path = 'e2e/fixtures/formation/tdf-flag-h4-01.json';
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const ctx = new FormationContext(fx.symbol, { H4: fx.bars } as ContextInput, { trend: trendOf(fx.bars) });
    for (let i = 124; i <= 129; i++) {
      const c = analyzeGar(ctx, fx.bars[i].time + TIMEFRAME_SEC.H4).find((a) => a.tf === 'H4')!.candidate;
      expect([c.side, c.trade?.entryIdx], `Schluss ${i}`).toEqual(['sell', 124]);
    }
  });

  frm('mit einer Umkehrkerze am D steigt die gesperrte Formation am Schluss der Umkehrkerze ein und ist gültig (1216-A14.1.2)', () => {
    // BASE: steiler D-Zug mit volumenstarker Kerze vor der Berührung, sonst gültig
    const waiting = runGar({ H4: BASE, H1: lowerRows(AT, 106.41, false) });
    expect([waiting.verdict, waiting.trade!.entry, waiting.trade!.reason.entry]).toEqual(['forming', null, SIG38_WAIT]);
    const c = runGar({ H4: BASE, H1: lowerRows(AT, 106.41, true) });
    expect(c.verdict).toBe('valid');
    expect(c.trade!.entryIdx).toBe(AT.d);
    expect(c.trade!.entry).not.toBeNull();
    expect(c.trade!.reason.entry).toBeUndefined();
  });

  frm('eine gesperrte Formation wartet zu den späteren Schlüssen weiter (nicht verborgen, kein Einstieg an der Berührung)', () => {
    const rowsAll = [...upToD(withWide(rows(), AT_LONG.d! - 1)), ...Array.from({ length: 4 }, () => plain(106.5, 107))];
    const bars = barsOf(rowsAll, H4);
    const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } } as ContextInput, { trend: FIXTURE_TREND });
    const shown = (i: number) => scanFormations(ctx, bars[i].time + 4 * 3600, ['GAR']).find((h) => h.form === 'GAR')!.candidate;
    for (let i = AT_LONG.d! - 1; i < bars.length; i++) {
      const c = shown(i);
      if (i >= AT_LONG.d!) expect(c.trade!.reason.entry, `Schluss ${i}`).toBe(SIG38_WAIT);
      expect(c.trade!.entryIdx, `Schluss ${i}`).toBeUndefined();
    }
  });

});
