/**
 * Bat und Cypher, Entscheidungen 1208-A9, 1209-A13/A15/A21 (Halil, 2026-12-09): BAT-16 und CYP-14 entfallen, BAT-08 ohne AB=CD-Grenze (Obergrenze BAT-15),
 * BAT-18 und BAT-19 sowie CYP-16 als Verstärkungen, SIG-38 am Bat-D.
 * Kauf-Bat X 100, A 130, B 115, C 120.8, D 103.42; Kauf-Cypher X 100, A 130, B 115, C 139, D 108.35; 1 Pip = 0.01 (Symbol TEST).
 * FRM-07 Formationserkennung: Gartley und Bat; FRM-12 Cypher
 */
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { BAT_CHECK_IDS, checkBatCandidate } from '../../src/lib/formation/batChecks';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { checkCypCandidate, CYP_CHECK_IDS } from '../../src/lib/formation/cypChecks';
import { checkGarCandidate } from '../../src/lib/formation/garChecks';
import { realizedOutcomesOf } from '../../src/lib/formation/trade';
import { rerun, runOf } from '../../src/lib/formation/tradeStatus';
import { scanFormations } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { D1, H1, H4, M15, M5, barsOf, mirror, plain, zig, type Row } from '../fixtures/formation-rows';
import { AT, M, N, U, atOf, harmonic, lowerRows, makeRun, state, type At } from '../fixtures/formation-harmonic';
import { SIG38_WAIT } from '../../src/lib/formation/xabcd';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const bat = (name: string, fn: () => void) => test(name, { tag: '@FRM-07' }, fn);
const cyp = (name: string, fn: () => void) => test(name, { tag: '@FRM-12' }, fn);

const BAT_PTS = [100, 130, 115, 120.8, 103.42];
const BAT = harmonic(BAT_PTS);
const CYP_AT = atOf([10, 4, 14, 8]);
const CYP = harmonic([100, 130, 115, 139, 108.35], [10, 4, 14, 8]);
const UP = zig([100, 120, 110, 140, 125, 160], 8, 3);

const STEP = { W1: 7 * D1, D1, H4, H1, M15, M5 } as const;
type Frame = keyof typeof STEP;
/** Formations-Zeiteinheit, ihre nächsthöhere und nächsttiefere */
const LADDER = [
  { tf: 'D1', higher: 'W1', lower: 'H4' },
  { tf: 'H4', higher: 'D1', lower: 'H1' },
  { tf: 'H1', higher: 'H4', lower: 'M15' },
  { tf: 'M15', higher: 'H1', lower: 'M5' },
] as const;

type Check = typeof checkBatCandidate;

/** Prüft die Punkte `at` einer Kauf-Formation aus `own` in `tf`; `others` sind die weiteren geladenen Zeiteinheiten (auch W1) */
function runIn(check: Check, own: Row[], at: At, tf: 'D1' | 'H4' | 'H1' | 'M15', others: Partial<Record<Frame, Row[]>> = {}): Candidate {
  const step = STEP[tf];
  const bars: ContextInput = { [tf]: barsOf(own, step) };
  for (const k of Object.keys(others) as Frame[]) bars[k] = barsOf(others[k]!, STEP[k]);
  const point = (key: 'x' | 'a' | 'b' | 'c' | 'd', high: boolean) => ({ time: at[key]! * step, price: high ? own[at[key]!][1] : own[at[key]!][2] });
  const pts = { tf, x: point('x', false), a: point('a', true), b: point('b', false), c: point('c', true), d: point('d', false) };
  return check(new FormationContext('TEST', bars, { trend: FIXTURE_TREND }), 100_000_000, pts);
}

const kindOf = (c: Candidate, id: string) => {
  const k = c.checks.find((x) => x.id === id)!;
  return `${k.kind}/${k.status}`;
};

test.describe('A9.1: kein Ausschluss von M15', () => {
  bat('BAT-16 gibt es nicht mehr, BAT-17 bis BAT-19 bleiben (danach BAT-20, 1213-A3)', () => {
    expect(BAT_CHECK_IDS).not.toContain('BAT-16');
    expect(BAT_CHECK_IDS.slice(-4)).toEqual(['BAT-17', 'BAT-18', 'BAT-19', 'BAT-20']);
  });
  cyp('CYP-14 gibt es nicht mehr, CYP-16 ist neu (danach CYP-17, 1214-A1)', () => {
    expect(CYP_CHECK_IDS).not.toContain('CYP-14');
    expect(CYP_CHECK_IDS.slice(-3)).toEqual(['CYP-15', 'CYP-16', 'CYP-17']);
  });
  bat('Bat: in D1, H1 und M15 dasselbe Urteil wie in H4', () => {
    const h4 = runIn(checkBatCandidate, BAT, AT, 'H4');
    for (const { tf } of LADDER) {
      const c = runIn(checkBatCandidate, BAT, AT, tf);
      expect([c.verdict, c.invalidBy], tf).toEqual([h4.verdict, h4.invalidBy]);
    }
  });
  cyp('Cypher: M15 ist nicht ausgeschlossen', () => {
    const c = runIn(checkCypCandidate, CYP, CYP_AT, 'M15', { H1: UP });
    expect(c.invalidBy).toEqual([]);
    expect(c.verdict).toBe('valid');
  });
});

test.describe('A13.1: BAT-08 ohne AB=CD-Grenze', () => {
  const at = (c: number) => makeRun(checkBatCandidate)({ H4: harmonic([100, 130, 115, c, 103.42]) });
  bat('C an 0.8 und 0.9 von A → B: BAT-08 ☑, BAT-15 ☐', () => {
    for (const c of [127, 128.5]) {
      const cand = at(c);
      expect([state(cand, 'BAT-08'), state(cand, 'BAT-15')], `C ${c}`).toEqual([M, N]);
    }
  });
  bat('C in der Fraktalzone von A: BAT-15 ☑ und BAT-08 ☐, ungültig', () => {
    const cand = at(129.99);
    expect([state(cand, 'BAT-08'), state(cand, 'BAT-15'), cand.verdict]).toEqual([N, M, 'invalid']);
  });
  bat('C an 0.3: die untere Grenze bleibt (☐)', () => {
    expect(state(at(119.5), 'BAT-08')).toBe(N);
  });
});

test.describe('A13.2 und A21.2: Trend der höheren und Umkehrkerze in der tieferen Zeiteinheit', () => {
  bat('BAT-18 und BAT-19 sind Verstärkungen aus Nebenquelle (bonus, secondary)', () => {
    const c = runIn(checkBatCandidate, BAT, AT, 'H4');
    expect([kindOf(c, 'BAT-18'), kindOf(c, 'BAT-19')]).toEqual(['bonus/secondary', 'bonus/secondary']);
  });
  cyp('CYP-16 ist eine Verstärkung aus Nebenquelle (bonus, secondary)', () => {
    expect(kindOf(runIn(checkCypCandidate, CYP, CYP_AT, 'H4'), 'CYP-16')).toBe('bonus/secondary');
  });

  for (const { tf, higher, lower } of LADDER) {
    const per = STEP[tf] / STEP[lower];
    bat(`BAT-18 ${tf}: Trend in ${higher} mit dem Trade ☑, dagegen ☐, ohne ${higher} nicht messbar`, () => {
      const run = (others: Partial<Record<Frame, Row[]>>) => state(runIn(checkBatCandidate, BAT, AT, tf, others), 'BAT-18');
      expect(run({ [higher]: UP })).toBe(M);
      expect(run({ [higher]: mirror(UP) })).toBe(N);
      expect(run({})).toBe(U);
    });
    bat(`BAT-19 ${tf}: Umkehrkerze in ${lower} ab D ☑, ohne ☐, ohne ${lower} nicht messbar`, () => {
      const run = (others: Partial<Record<Frame, Row[]>>) => state(runIn(checkBatCandidate, BAT, AT, tf, others), 'BAT-19');
      expect(run({ [lower]: lowerRows(AT, 103.42, true, per) })).toBe(M);
      expect(run({ [lower]: lowerRows(AT, 103.42, false, per) })).toBe(N);
      expect(run({})).toBe(U);
    });
    cyp(`CYP-16 ${tf}: Umkehrkerze in ${lower} ab D ☑, ohne ☐, ohne ${lower} nicht messbar`, () => {
      const run = (others: Partial<Record<Frame, Row[]>>) => state(runIn(checkCypCandidate, CYP, CYP_AT, tf, others), 'CYP-16');
      expect(run({ [lower]: lowerRows(CYP_AT, 108.35, true, per) })).toBe(M);
      expect(run({ [lower]: lowerRows(CYP_AT, 108.35, false, per) })).toBe(N);
      expect(run({})).toBe(U);
    });
  }

  bat('BAT-18 und BAT-19 ändern das Urteil nicht', () => {
    const alone = runIn(checkBatCandidate, BAT, AT, 'H4');
    const against = runIn(checkBatCandidate, BAT, AT, 'H4', { D1: mirror(UP), H1: lowerRows(AT, 103.42, false, H4 / H1) });
    expect([against.verdict, against.invalidBy]).toEqual([alone.verdict, alone.invalidBy]);
  });
});

test.describe('A15.2 (SIG-38): volumenstarke Kerze gegen den Trade vor der Berührung des Bat-D', () => {
  // langer Zug C → D: gleichmäßige Kerzen, keine ist volumenstark; die Berührung ist die Kerze von D
  const LONG = [10, 30, 6, 40];
  const AT_LONG = atOf(LONG);
  const rows = (points = BAT_PTS) => harmonic(points, LONG);
  /** Die Kerze vor der Berührung wird sehr breit und läuft gegen den Kauf (Schluss unter der Eröffnung), ohne das D-Level zu berühren */
  const withWide = (base: Row[], k: number): Row[] => {
    const [, h, l] = base[k];
    const top = h + 8 * (h - l);
    const out = base.map((r) => [...r] as Row);
    out[k] = [top, top + 0.1, l, l + 0.01];
    return out;
  };
  // SIG-38 entscheidet zum Schluss der Berührungskerze: die Reihe endet an der Kerze von D
  const upToD = (r: Row[]) => r.slice(0, AT_LONG.d! + 1);
  const run = (r: Row[]) => makeRun(checkBatCandidate)({ H4: upToD(r) }, AT_LONG);

  bat('ohne breite Kerze: Einstieg am D-Level (Grundlage der anderen Fälle)', () => {
    const c = run(rows());
    expect(c.trade!.entry).not.toBeNull();
    expect(state(c, 'BAT-08')).toBe(M);
    expect(state(c, 'BAT-11')).not.toBe(M);
  });
  bat('breite Kerze gegen den Kauf direkt vor der Berührung: kein Einstieg an der Berührung, die Formation wartet auf die Umkehrkerze, der Handelsblock nennt SIG-38 (1216-A14.1.2)', () => {
    const c = run(withWide(rows(), AT_LONG.d! - 1));
    expect([c.trade!.entry, c.trade!.stop, c.trade!.tp1, c.trade!.reason]).toEqual([null, null, null, { entry: SIG38_WAIT, stop: SIG38_WAIT, tp1: SIG38_WAIT }]);
    expect([c.verdict, c.invalidBy]).toEqual([run(rows()).verdict, run(rows()).invalidBy]);
    expect(c.drawings.map((d) => d.id)).not.toContain('Z-BAT-09');
    expect(c.drawings.map((d) => d.id)).not.toContain('Z-BAT-07');
  });
  bat('Cypher kennt SIG-38 nicht: dieselbe breite Kerze lässt ihren Einstieg stehen', () => {
    const long = [10, 4, 14, 40];
    const at = atOf(long);
    const base = harmonic([100, 130, 115, 139, 108.35], long);
    const c = makeRun(checkCypCandidate)({ H4: withWide(base, at.d! - 1).slice(0, at.d! + 1) }, at);
    expect(c.trade!.entry).not.toBeNull();
  });

  /** die Suche zu jedem Schluss ab der Berührung: der Bat des Zeitpunkts */
  const searched = (r: Row[]) => {
    const all = [...upToD(r), ...Array.from({ length: 4 }, () => plain(106.5, 107))];
    const bars = barsOf(all, H4);
    const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } } as ContextInput, { trend: FIXTURE_TREND });
    return all.slice(AT_LONG.d!).map((_, i) => scanFormations(ctx, bars[AT_LONG.d! + i].time + TIMEFRAME_SEC.H4, ['BAT']).find((h) => h.form === 'BAT')!.candidate);
  };
  bat('ein eingegangener Handel bleibt: die späteren Schlüsse zeigen denselben Einstieg (keine rückwirkende Löschung)', () => {
    const list = searched(rows());
    expect(list[0].trade!.entryIdx).toBe(AT_LONG.d);
    for (const [i, c] of list.entries()) expect(c.trade!.entryIdx, `Schluss ${i}`).toBe(AT_LONG.d);
  });
  bat('eine gesperrte Formation wartet zu den späteren Schlüssen weiter (nicht verborgen, kein Einstieg an der Berührung)', () => {
    const list = searched(withWide(rows(), AT_LONG.d! - 1));
    for (const [i, c] of list.entries()) expect([c.trade!.reason.entry, c.trade?.entryIdx], `Schluss ${i}`).toEqual([SIG38_WAIT, undefined]);
  });
});

test.describe('A13.3: Engulf-Schluss-Stop der Bat', () => {
  // Einstieg am D-Level 103.42, Stop 1:1 bei 93.27, TP1 bei 113.57; D als Berührung nach einem langen, ruhigen Zug
  const LONG = [10, 30, 6, 40];
  const AT_LONG = atOf(LONG);
  const upToD = harmonic(BAT_PTS, LONG).slice(0, AT_LONG.d! + 1);
  const BEFORE: Row = [104, 104.2, 103.5, 103.7];
  /** volumenstarker Kauf-Engulf am D: Zone 103 bis 104 */
  const ENGULF: Row = [103.7, 112, 103, 111];
  const CLOSE_UNDER: Row = [105, 105.2, 102, 102.5];
  const ENGULF_IDX = AT_LONG.d! + 2;
  const run = (after: Row[], buy = true) => {
    const rows = [...upToD, ...after];
    return makeRun(checkBatCandidate)({ H4: buy ? rows : mirror(rows) }, AT_LONG, { buy });
  };
  const status = (c: Candidate) => c.trade!.status!;
  const stopLine = (c: Candidate) => c.drawings.find((d) => d.id === 'Z-BAT-07')!.anchors[0];

  bat('der Engulf zieht den Stop an seine ferne Kante; Handelsblock, Ziele und Not-SL bleiben', () => {
    const before = run([]);
    const c = run([BEFORE, ENGULF]);
    expect([status(c).stopNow, status(c).stopMovedIdx, status(c).stopMovedBy, status(c).kind]).toEqual([103, ENGULF_IDX, 'engulf', 'open']);
    expect([c.trade!.entry, c.trade!.stop, c.trade!.tp1AtEntry]).toEqual([before.trade!.entry, before.trade!.stop, before.trade!.tp1AtEntry]);
    expect(stopLine(c)).toEqual({ time: ENGULF_IDX * H4, price: 103 });
    expect(stopLine(before).price).toBe(before.trade!.stop);
  });

  bat('ein Schluss jenseits des Engulf beendet den Handel mit weniger als 1 R Verlust; ein Docht allein nicht', () => {
    const c = run([BEFORE, ENGULF, CLOSE_UNDER]);
    expect([status(c).kind, status(c).stopBy, status(c).endIdx, status(c).stopNow]).toEqual(['stopped', 'close', ENGULF_IDX + 1, 103]);
    const trade = c.trade!;
    const out = realizedOutcomesOf({ ...trade, entry: trade.entry!, stop: trade.stop! }, c.side, status(c))!;
    expect(out.stop).toBeCloseTo((103 - trade.entry!) / (trade.entry! - trade.stop!), 6);
    expect(out.stop).toBeGreaterThan(-0.1);
    expect(status(run([BEFORE, ENGULF, [105, 105.2, 102, 104]])).kind).toBe('open');
  });

  bat('trifft dieselbe Kerze den Not-SL mit dem Docht, gilt dieser, auch wenn sie unter dem Engulf schließt', () => {
    for (const buy of [true, false]) {
      const c = run([BEFORE, ENGULF, [105, 105.2, 80, 102.5]], buy);
      expect([status(c).kind, status(c).stopBy, status(c).endIdx]).toEqual(['stopped', 'wick', ENGULF_IDX + 1]);
    }
  });

  bat('Verkauf (Spiegel): derselbe Stop, gespiegelt', () => {
    const c = run([BEFORE, ENGULF, CLOSE_UNDER], false);
    expect([status(c).kind, status(c).stopMovedBy, status(c).stopNow]).toEqual(['stopped', 'engulf', 97]);
  });

  bat('ohne volumenstarken Engulf oder mit einer Zone abseits von D bleibt der Stop', () => {
    const weak: Row = [103.7, 104.25, 103.65, 104.22];
    const high: Row[] = [[108, 108.2, 107.5, 107.7], [107.7, 112, 107.4, 111]];
    for (const after of [[BEFORE, weak, CLOSE_UNDER], [...high, CLOSE_UNDER]]) {
      const c = run(after);
      expect([status(c).kind, status(c).tightened]).toEqual(['open', undefined]);
    }
  });

  bat('nach TP1 gilt der Einstieg (näher als der Engulf), die Stop-Linie folgt', () => {
    const c = run([BEFORE, ENGULF, [111, 115, 110.9, 114]]);
    expect([status(c).kind, status(c).stopNow, status(c).stopMovedIdx, status(c).stopMovedBy]).toEqual(['tp1', c.trade!.entry, ENGULF_IDX + 1, undefined]);
    expect(stopLine(c)).toEqual({ time: (ENGULF_IDX + 1) * H4, price: c.trade!.entry });
  });

  bat('Aufzeichnung (recheck): ein Engulf nach dem Aufzeichnen zählt beim Nachrechnen wie in der vollen Messung', () => {
    const run0 = runOf(status(run([])))!;
    const rows = [...upToD, BEFORE, ENGULF, CLOSE_UNDER];
    expect(rerun(run0, barsOf(rows, H4))).toEqual(status(run([BEFORE, ENGULF, CLOSE_UNDER])));
  });

  test('Gartley und Cypher ziehen keinen Stop nach', { tag: ['@FRM-07', '@FRM-12'] }, () => {
    const gar = makeRun(checkGarCandidate)({ H4: [...harmonic([100, 130, 111.46, 122.92, 106.41], LONG).slice(0, AT_LONG.d! + 1), [107, 107.2, 106.5, 106.7], [106.7, 115, 106, 114]] }, AT_LONG);
    expect(gar.trade!.status!.tightened).toBeUndefined();
    expect(runOf(gar.trade!.status!)!.tighten).toBeUndefined();
    const long = [10, 4, 14, 40];
    const at = atOf(long);
    const c = makeRun(checkCypCandidate)({ H4: harmonic([100, 130, 115, 139, 108.35], long).slice(0, at.d! + 1) }, at);
    expect(runOf(c.trade!.status!)!.tighten).toBeUndefined();
  });
});
