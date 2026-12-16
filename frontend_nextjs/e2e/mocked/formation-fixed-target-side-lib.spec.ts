/**
 * Kopf-Schulter, 2618 und Libra: liegt das eine Ziel nicht auf der Gewinnseite des Einstiegs, gibt es keinen Handel (1214-A2.3, Halil 2026-12-15, alle A).
 *
 * Befund (Messung aller Fixtures, Kerze für Kerze, 2026-12-15): OBO 6 Handel (4 davon gültig) und 2618 19 Handel (alle ungültig) mit dem Ziel hinter dem Einstieg.
 * Der Stand zählt ein Ziel nur auf der Gewinnseite (1120-A35.1): der Handel blieb bis zum Stop „offen“ und hielt den Vorrang (kei-buy-h4-02: 157 Kerzen).
 * - OBO (1214-A2.3.1): Ziel = Hals − h an der Bruchkerze, Einstieg = Schluss der Bruchkerze. Schließt sie schon jenseits des Ziels, liegt es hinter dem Einstieg.
 * - 2618 (1214-A2.3.2): Einstieg = 0.618, Ziel = nahe Kante der Zone von I. Reicht die Zone (Manipulationsregel: Körperkanten der Nachbarn) über 0.618 zurück, liegt
 *   es hinter dem Einstieg; −0.272 ist kein Ersatz.
 * - LIB (1214-A2.3.4): `chooseEntry` zählt nur eine Kante, von der aus das Ziel auf der Gewinnseite liegt; liegt es von beiden aus dahinter, kein Handel. In den Fixtures
 *   gibt es keinen solchen Fall (vorbeugend).
 * Wie TDF (1214-A2.1): ohne Handel zeigt sich die Basis einmal, zum Schluss ihrer Einstiegskerze (Grund `targetBehind`, kein Stand, keine Zielmarke); danach ist sie
 * kein Kandidat mehr. Der Schutz steht in der Formation, wo das Ziel entsteht (1214-A2.3.3), nicht in `tradeStatusOf`: dieselbe Rechnung speist den gezeigten
 * Kandidaten (`evaluate`) und die Auswahl (`lightOf`).
 *
 * Reihen (Verkauf; Kauf = Spiegel an 200):
 * - OBO wie formation-ended-trade-drop-lib.spec.ts: LS 135, N1 120, K 150, N2 121, RS 136; Ziel Hals − h = 92,375. Die Bruchkerze 73 schließt bei 90 (Ziel dahinter);
 *   Gegenprobe bei 116,5.
 * - 2618: Doppeltop H1 130, N 112, H2 129,85; die Kerze 43 ist I (Docht bis 98, Körper 119 bis 119,5; Nachbarn mit Körpern über 118,8): die Zone von I reicht bis 119,
 *   die Kerze 44 berührt 0.618 (117,683). Ziel 119 liegt über dem Einstieg eines Verkaufs.
 * - LIB wie formation-ended-trade-drop-lib.spec.ts: P1 130, P2 140, P3 105; die Kerze von P3 (30) hat den Körper bei 133,6 bis 133,9, ihre Nachbarn ebenso: die Zone von P3
 *   reicht bis 133,6, über beide Kanten (Zone 129,8 und 0.786 = 132,51).
 * FRM-10 Kopf-Schulter · FRM-08 2618 · FRM-09 Libra · FRM-54 Formationsverlauf (Handel am Kern)
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext } from '../../src/lib/formation/context';
import { analyze2618, check2618Candidate } from '../../src/lib/formation/f2618Checks';
import { parseFixture } from '../../src/lib/formation/fixture';
import { pendingEntryOf } from '../../src/lib/formation/entryLevel';
import { chooseEntry, type LibShape } from '../../src/lib/formation/lib';
import { analyzeLib, checkLibCandidate, compare, lazy, noTradeOf } from '../../src/lib/formation/libChecks';
import { analyzeObo } from '../../src/lib/formation/oboChecks';
import type { ContextTimeframe } from '../../src/lib/formation/params';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, patched, plain, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const obo = (title: string, fn: () => void) => test(title, { tag: ['@FRM-10', '@FRM-54'] }, fn);
const f2618 = (title: string, fn: () => void) => test(title, { tag: ['@FRM-08', '@FRM-54'] }, fn);
const lib = (title: string, fn: () => void) => test(title, { tag: ['@FRM-09', '@FRM-54'] }, fn);

const ctxOf = (rows: Row[]) => new FormationContext('TEST', { H4: { bars: barsOf(rows, H4), missing: [] } }, { trend: FIXTURE_TREND });
/** Gezeigter Kandidat zum Schluss der Kerze `k` (die Reihe bis dahin) */
const shownAt = (analyze: (ctx: FormationContext, t: number) => { tf: string; candidate: Candidate }[], rows: Row[], k: number): Candidate =>
  analyze(ctxOf(rows.slice(0, k + 1)), (k + 1) * H4).find((x) => x.tf === 'H4')!.candidate;
/** Ein gezeigter Handel mit Stand, dessen Ziel nicht auf der Gewinnseite liegt (der „Hayalet“ dieser Änderung) */
const ghost = (c: Candidate): boolean => {
  const t = c.trade;
  if (!t?.status || t.entry == null || t.tp1 == null) return false;
  return c.side === 'sell' ? t.tp1 >= t.entry : t.tp1 <= t.entry;
};
const ids = (c: Candidate) => c.drawings.map((d) => d.id);

/** Echte Reihe: Kandidat zum Schluss der Kerze `i` (Kerzen bis `i`, Trend der Fixture) */
function fixtureOf(name: string) {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const tf = fx.timeframe as ContextTimeframe;
  const ctxAt = (i: number) => new FormationContext(fx.symbol, { [tf]: { bars: fx.bars.slice(0, i + 1), missing: [] } }, { trend: trendOf(fx.bars) });
  const at = <A extends { tf: string; candidate: Candidate }>(analyze: (ctx: FormationContext, t: number) => A[], i: number) =>
    analyze(ctxAt(i), fx.bars[i].time + TIMEFRAME_SEC[tf]).find((x) => x.tf === tf)!.candidate;
  const anchor = (i: number, price: number) => ({ time: fx.bars[i].time, price });
  return { fx, tf, ctxAt, at, anchor };
}

// --- Kopf-Schulter ---------------------------------------------------------------------------------------------------------------------------------------

const oboRows = (close: number): Row[] => {
  const rows: Row[] = [...Array.from({ length: 40 }, () => plain(100, 100)), ...zig([100, 120, 108, 135, 120, 150, 121, 136, 110, 90], 4, 3)];
  return patched(rows, 73, [rows[73][0], rows[73][0] + 0.1, close - 1, close]);
};

test.describe('OBO: Ziel hinter dem Einstieg, kein Handel (1214-A2.3.1)', () => {
  for (const sell of [true, false]) {
    const side = sell ? 'Verkauf' : 'Kauf (Spiegel)';
    const px = (p: number) => (sell ? p : 200 - p);
    const rows = sell ? oboRows(90) : mirror(oboRows(90));

    obo(`${side}: die Bruchkerze schließt jenseits von Hals − h, zum Schluss der Bruchkerze ohne Ziel, Stand und Zielmarke`, () => {
      const c = shownAt(analyzeObo, rows, 73);
      expect(c.side).toBe(sell ? 'sell' : 'buy');
      expect(c.points.B?.time).toBe(73 * H4);
      const t = c.trade!;
      expect(t.entry).toBeCloseTo(px(90), 9);
      expect(t.tp1).toBeNull();
      expect(t.reason.tp1).toBe('targetBehind');
      expect(t.status).toBeUndefined();
      expect(t.entryIdx).toBeUndefined();
      // die Messung der Kopfhöhe bleibt, Zielmarke und Weg zum Ziel fehlen
      expect(ids(c)).toContain('Z-OBO-04');
      expect(ids(c)).not.toContain('Z-OBO-05');
      expect(ids(c)).not.toContain('Z-OBO-08');
    });

    obo(`${side}: eine Kerze später ist die Basis kein Kandidat mehr (kein offener Handel bis zum Stop)`, () => {
      for (const k of [74, 76]) {
        const c = shownAt(analyzeObo, rows, k);
        expect(c.points.B?.time, `Kerze ${k}`).not.toBe(73 * H4);
        expect(ghost(c), `Kerze ${k}`).toBe(false);
      }
    });

    obo(`${side}, Gegenprobe: schließt die Bruchkerze vor dem Ziel, läuft der Handel wie bisher`, () => {
      const c = shownAt(analyzeObo, sell ? oboRows(116.5) : mirror(oboRows(116.5)), 74);
      const t = c.trade!;
      expect(t.entryIdx).toBe(73);
      expect(t.entry).toBeCloseTo(px(116.5), 9);
      expect(t.tp1).toBeCloseTo(px(92.375), 9);
      expect(t.status?.kind).toBe('open');
      expect(ids(c)).toContain('Z-OBO-05');
    });
  }

  obo('echte Reihe kei-buy-h4-02 (Kauf, Bruch in Kerze 60, Einstieg 175,39, Hals + h 174,81): kein Handel, die Basis hält den Vorrang nicht', () => {
    const { fx, at } = fixtureOf('kei-buy-h4-02');
    const entry = at(analyzeObo, 60);
    expect(entry.side).toBe('buy');
    expect(entry.trade?.entry).toBeCloseTo(175.39, 9);
    expect(entry.trade?.tp1).toBeNull();
    expect(entry.trade?.reason.tp1).toBe('targetBehind');
    expect(entry.trade?.status).toBeUndefined();
    // vorher stand dieser Handel bis zum Ende der Reihe (Kerze 216) „offen“
    for (const k of [61, 100, fx.bars.length - 1]) {
      const c = at(analyzeObo, k);
      expect(c.trade?.entryIdx, `Kerze ${k}`).not.toBe(60);
      expect(ghost(c), `Kerze ${k}`).toBe(false);
    }
  });
});

// --- 2618 ------------------------------------------------------------------------------------------------------------------------------------------------

/** Verkauf: I = Kerze 43 (Docht bis 98, Körper und Nachbarn über 118,8, Manipulationsregel), Berührung von 0.618 (117,683) in Kerze 44 */
const F2618_ROWS: Row[] = [
  ...zig([120, 100, 130, 112, 129.85, 119.5], 8, 0),
  [119.5, 119.6, 98, 119.0],
  [119.0, 119.2, 118.8, 118.9],
  [118.9, 119.0, 118.7, 118.8],
  [118.8, 118.9, 118.6, 118.7],
  [118.7, 118.8, 118.5, 118.6],
];

test.describe('2618: Ziel hinter dem Einstieg, kein Handel (1214-A2.3.2)', () => {
  for (const sell of [true, false]) {
    const side = sell ? 'Verkauf' : 'Kauf (Spiegel)';
    const px = (p: number) => (sell ? p : 200 - p);
    const rows = sell ? F2618_ROWS : mirror(F2618_ROWS);

    f2618(`${side}: die Zone von I reicht über 0.618 zurück, zum Schluss der Berührung ohne Ziel, Stand und Weg zum Ziel`, () => {
      const c = shownAt(analyze2618, rows, 44);
      expect(c.side).toBe(sell ? 'sell' : 'buy');
      expect(c.points.I?.time).toBe(43 * H4);
      expect(c.points.K?.time).toBe(44 * H4);
      const t = c.trade!;
      expect(t.entry).toBeCloseTo(px(117.6833), 4);
      expect(t.tp1).toBeNull();
      expect(t.reason.tp1).toBe('targetBehind');
      expect(t.status).toBeUndefined();
      expect(t.entryIdx).toBeUndefined();
      // Z-2618-04 nennt nur den Stop, der Weg zum Ziel (Z-2618-05) fehlt
      const label = c.drawings.find((d) => d.id === 'Z-2618-04')!;
      expect(label.anchors).toHaveLength(1);
      expect(label.label).toBe('stop');
      expect(ids(c)).not.toContain('Z-2618-05');
    });

    f2618(`${side}: nach der Berührung ist die Basis kein Kandidat mehr (kein offener Handel bis zum Stop)`, () => {
      for (const k of [45, 47]) {
        const c = shownAt(analyze2618, rows, k);
        expect(c.points.K?.time, `Kerze ${k}`).not.toBe(44 * H4);
        expect(ghost(c), `Kerze ${k}`).toBe(false);
      }
    });
  }

  const real = [
    // trd-ref-d1-gbpcad: Kauf, I 1,81253 (Kerze 85), Einstieg 1,79672, Ziel 1,79627; vorher 202 Kerzen „offen“
    { name: 'trd-ref-d1-gbpcad', h1: [72, 1.74576], n: [82, 1.79903], h2: [83, 1.78694], i: [85, 1.81253], entryIdx: 86, entry: 1.79671538, until: 291 },
    // obo-sell-h4-01: Kauf, I 0,87674 (Kerze 228), Einstieg 0,87581, Ziel 0,87566
    { name: 'obo-sell-h4-01', h1: [223, 0.87489], n: [224, 0.87623], h2: [226, 0.87523], i: [228, 0.87674], entryIdx: 229, entry: 0.87580682, until: 247 },
  ] as const;
  for (const r of real) {
    f2618(`echte Reihe ${r.name} (Kauf, Berührung in Kerze ${r.entryIdx}): eigene Punkte ohne Handel, die Suche zeigt den Handel nie`, () => {
      const { fx, tf, ctxAt, at, anchor } = fixtureOf(r.name);
      const own = check2618Candidate(ctxAt(r.entryIdx), fx.bars[r.entryIdx].time + TIMEFRAME_SEC[tf], {
        tf,
        h1: anchor(r.h1[0], r.h1[1]),
        n: anchor(r.n[0], r.n[1]),
        h2: anchor(r.h2[0], r.h2[1]),
        i: anchor(r.i[0], r.i[1]),
      });
      expect(own.side).toBe('buy');
      expect(own.trade?.entry).toBeCloseTo(r.entry, 9);
      expect(own.trade?.tp1).toBeNull();
      expect(own.trade?.reason.tp1).toBe('targetBehind');
      expect(own.trade?.status).toBeUndefined();
      // zum Schluss der Berührung steht ein anderer Kandidat mit gleich vielen verletzten Bedingungen vor dieser Basis ohne Handel (`noTradeOf`; vorher zeigte die Suche hier den Hayalet)
      if (r.name === 'obo-sell-h4-01') expect(at(analyze2618, r.entryIdx).trade?.reason.tp1).not.toBe('targetBehind');
      for (const k of [r.entryIdx, r.entryIdx + 1, r.until]) {
        const c = at(analyze2618, k);
        expect(c.trade?.entryIdx, `Kerze ${k}`).not.toBe(r.entryIdx);
        expect(ghost(c), `Kerze ${k}`).toBe(false);
      }
    });
  }
});

// --- Libra -----------------------------------------------------------------------------------------------------------------------------------------------

/** Verkauf (P1 130, P2 140, P3 105, Kanten 129,8 und 0.786 = 132,51): die Kerze von P3 und ihre Nachbarn haben Körper über 133,5 */
const LIB_ROWS: Row[] = (() => {
  let m = zig([100, 130, 112, 140, 105, 131, 100], [8, 8, 8, 4, 8, 8], 3);
  m = patched(m, 28, [139, 139.1, 134, 134.2]);
  m = patched(m, 29, [134.2, 134.3, 133.8, 133.9]);
  m = patched(m, 30, [133.9, 134.0, 105, 133.6]);
  m = patched(m, 31, [133.6, 133.8, 133.5, 133.7]);
  return patched(m, 32, [133.7, 133.9, 133.6, 133.8]);
})();

/** Form für `chooseEntry` (Verkauf; Kauf = Spiegel an 200): Kante der Zone 129,8 (zuerst erreicht), 0.786 = 132,51, Stop P2 140 */
function shapeOf(sell: boolean): LibShape {
  const px = (p: number) => (sell ? p : 200 - p);
  const pt = (idx: number, price: number) => ({ idx, price: px(price) });
  return {
    es: sell ? 'resistance' : 'support',
    cs: sell ? 'support' : 'resistance',
    p1: pt(10, 130),
    p2: pt(26, 140),
    c: pt(18, 112),
    p3: pt(30, 105),
    zone: sell ? { top: 140, bottom: 129.8 } : { top: 70.2, bottom: 60 },
    zoneEdge: px(129.8),
    level786: px(132.51),
    first: px(129.8),
    touch: null,
    windowEnd: 40,
  };
}

test.describe('LIB: nur eine Kante mit dem Ziel auf der Gewinnseite ist Einstieg (1214-A2.3.4)', () => {
  for (const sell of [true, false]) {
    const side = sell ? 'Verkauf' : 'Kauf (Spiegel)';
    const px = (p: number) => (sell ? p : 200 - p);

    lib(`${side}: chooseEntry nimmt die erste Kante, wenn das Ziel vor beiden liegt; die andere, wenn es nur vor ihr liegt; keine, wenn es hinter beiden liegt`, () => {
      const s = shapeOf(sell);
      // vor beiden (wie bisher): die zuerst erreichte Kante, CRV (129,8 − 106,625) / (140 − 129,8)
      const both = chooseEntry(s, px(106.625))!;
      expect(both.price).toBeCloseTo(px(129.8), 9);
      expect(both.crv).toBeCloseTo((129.8 - 106.625) / (140 - 129.8), 9);
      // zwischen den Kanten: nur 0.786 hat das Ziel auf der Gewinnseite (vorher: 129,8 mit dem Betrag als CRV)
      const one = chooseEntry(s, px(131))!;
      expect(one.price).toBeCloseTo(px(132.51), 9);
      expect(one.crv).toBeCloseTo((132.51 - 131) / (140 - 132.51), 9);
      // hinter beiden: kein Einstieg
      expect(chooseEntry(s, px(133.6))).toBeNull();
    });

    lib(`${side}: die Zone von P3 reicht über beide Kanten, eigene Punkte ohne Einstieg, Ziel und Stand; die Suche zeigt keinen Handel mit Ziel dahinter`, () => {
      const rows = sell ? LIB_ROWS : mirror(LIB_ROWS);
      const bars = barsOf(rows, H4);
      const a = (i: number, high: boolean) => ({ time: bars[i].time, price: high === sell ? bars[i].high : bars[i].low });
      for (const k of [33, 36]) {
        const c = checkLibCandidate(ctxOf(rows.slice(0, k + 1)), (k + 1) * H4, { tf: 'H4', p1: a(10, true), p2: a(26, true), p3: a(30, false) });
        expect(c.side, `Kerze ${k}`).toBe(sell ? 'sell' : 'buy');
        expect(c.points.P3?.price, `Kerze ${k}`).toBeCloseTo(px(105), 9);
        const t = c.trade!;
        expect(t.entry, `Kerze ${k}`).toBeNull();
        expect(t.tp1, `Kerze ${k}`).toBeNull();
        expect(t.reason.tp1, `Kerze ${k}`).toBe('targetBehind');
        expect(t.status, `Kerze ${k}`).toBeUndefined();
      }
      for (const k of [33, 36, 40]) expect(ghost(shownAt(analyzeLib, rows, k)), `Kerze ${k}`).toBe(false);
    });
  }

  for (const sell of [true, false]) {
    const side = sell ? 'Verkauf' : 'Kauf (Spiegel)';
    // 1214-A14.6 (a): `lightOf` lässt eine berührte Basis ohne Ziel nach der Berührungskerze fallen. P3 = Kerze 30, Berührung = Kerze 31 (LIB_ROWS)
    lib(`${side}: die Basis ohne Ziel zeigt sich zum Schluss der Berührungskerze einmal (targetBehind), danach ist sie kein Kandidat mehr`, () => {
      const rows = sell ? LIB_ROWS : mirror(LIB_ROWS);
      const c = shownAt(analyzeLib, rows, 31);
      expect(c.side).toBe(sell ? 'sell' : 'buy');
      expect(c.points.P3?.time).toBe(30 * H4);
      expect(c.trade?.entry).toBeNull();
      expect(c.trade?.tp1).toBeNull();
      expect(c.trade?.reason.tp1).toBe('targetBehind');
      expect(c.trade?.status).toBeUndefined();
      // danach zeigt die Suche eine andere Basis (hier die Gegenseite ab P3 = Kerze 32) und nie mehr die Basis mit P3 = Kerze 30
      for (const k of [32, 33, 36, 40]) {
        const n = shownAt(analyzeLib, rows, k);
        expect(n.points.P3?.time, `Kerze ${k}`).not.toBe(30 * H4);
        expect(n.trade?.reason.tp1, `Kerze ${k}`).not.toBe('targetBehind');
      }
    });
  }

  lib('echte Reihe crb-buy-h4-01 (Kauf, P3 1,15904, Kerzen 199 bis 203, vor der Berührung): keine Kante hat das Ziel auf der Gewinnseite, kein Einstieg und keine wartende Linie', () => {
    const { at } = fixtureOf('crb-buy-h4-01');
    for (const k of [199, 203]) {
      const c = at(analyzeLib, k);
      expect(c.side, `Kerze ${k}`).toBe('buy');
      expect(c.points.P3?.price, `Kerze ${k}`).toBeCloseTo(1.15904, 9);
      // vorher: Einstieg 1,15905 (Kante), Ziel 1,157455 darunter
      expect(c.trade?.entry, `Kerze ${k}`).toBeNull();
      expect(c.trade?.tp1, `Kerze ${k}`).toBeNull();
      expect(c.trade?.reason.tp1, `Kerze ${k}`).toBe('targetBehind');
      expect(c.points.E, `Kerze ${k}`).toBeUndefined();
    }
  });
});

// 1214-A14.6 (b): Reihenfolge der Basen (`compare`); die Berührung ohne Ziel steht bei gleicher Zahl verletzter Bedingungen hinter einem Handel, auch wenn ihr P3 jünger ist
const rank = (c: Candidate, misses: number, p3: number) => {
  lazy.set(c, { base: { es: 'resistance', pair: { p1: { idx: 10, price: 130 }, p2: { idx: 26, price: 140 } }, p3: { idx: p3, price: 105 } }, misses } as never);
  return c;
};
const baseOf = (noTrade: boolean): Candidate => ({
  code: 'LIB',
  side: 'sell',
  tf: 'H4',
  points: noTrade ? { P3: { time: 0, price: 105 }, K: { time: 0, price: 132.51 } } : { P3: { time: 0, price: 105 } },
  checks: [],
  drawings: [],
  verdict: 'invalid',
  trade: noTrade
    ? { entry: null, stop: 140, emergencyStop: null, tp1: null, reason: { tp1: 'targetBehind' }, single: true }
    : { entry: 129.8, stop: 140, emergencyStop: null, tp1: 106.6, reason: {}, single: true },
});
test.describe('LIB: Reihenfolge der Basen, Berührung ohne Ziel (1214-A14.6)', () => {
  lib('noTradeOf zählt nur eine berührte Basis mit targetBehind', () => {
    expect(noTradeOf(baseOf(true))).toBe(1);
    expect(noTradeOf(baseOf(false))).toBe(0);
    const noK = baseOf(true);
    delete noK.points.K;
    expect(noTradeOf(noK)).toBe(0);
  });
  lib('gleiche Zahl verletzter Bedingungen: der Handel steht vor der Basis ohne Ziel, auch wenn deren P3 jünger ist', () => {
    const noTrade = rank(baseOf(true), 2, 30);
    const trade = rank(baseOf(false), 2, 20);
    expect(compare(trade, noTrade)).toBeLessThan(0);
    expect(compare(noTrade, trade)).toBeGreaterThan(0);
    expect([noTrade, trade].sort(compare)).toEqual([trade, noTrade]);
  });
  lib('weniger verletzte Bedingungen gehen vor: die Basis ohne Ziel mit weniger Verstößen steht vor dem Handel', () => {
    const noTrade = rank(baseOf(true), 1, 20);
    const trade = rank(baseOf(false), 2, 30);
    expect(compare(noTrade, trade)).toBeLessThan(0);
  });
  lib('gleiche Zahl und beide mit Handel: das jüngere P3 steht vorn (die Regel gilt nur zwischen Handel und Basis ohne Ziel)', () => {
    const older = rank(baseOf(false), 2, 20);
    const newer = rank(baseOf(false), 2, 30);
    expect(compare(newer, older)).toBeLessThan(0);
  });
});

test('2618 und LIB vor der Berührung: mit dem Ziel hinter dem Einstieg zeichnet der Chart keine wartende Einstiegslinie (1214-A2.3)', { tag: ['@FRM-08', '@FRM-09', '@FRM-54'] }, () => {
  const c = (reason: Record<string, string>): Candidate => ({
    code: '2618',
    side: 'sell',
    tf: 'H4',
    points: { H1: { time: 0, price: 130 } },
    checks: [],
    drawings: [],
    verdict: 'forming',
    trade: { entry: 117.68, stop: 130, emergencyStop: null, tp1: null, reason },
  });
  expect(pendingEntryOf(c({}), '2618')).not.toBeNull();
  expect(pendingEntryOf(c({ tp1: 'targetBehind' }), '2618')).toBeNull();
  expect(pendingEntryOf({ ...c({ tp1: 'targetBehind' }), code: 'LIB', points: { P1: { time: 0, price: 130 } } }, 'LIB')).toBeNull();
});
