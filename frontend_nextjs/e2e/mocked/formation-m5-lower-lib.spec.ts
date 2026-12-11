/**
 * M5 als tiefere Zeiteinheit von M15 (1208-A6.3.3, Halil: B): jede Regel, die „die Formations-Zeiteinheit oder eine tiefere“ liest, sieht unter M15 die M5-Kerzen,
 * wie unter H1 die M15-Kerzen. Jeder Fall hat das Signal nur in M5; die M15-Reihe allein hat es nicht. M5 hat keine Zonen, keine Fib und keine Suche.
 * Kerzen sind Zeilen [Open, High, Low, Close] (e2e/fixtures/formation-rows.ts); die M5-Kerze i beginnt bei i · 300 s, also liegen drei M5-Kerzen in einer M15-Kerze.
 * FRM-63 M5 als tiefere Zeiteinheit von M15
 */
import { expect, test } from '@playwright/test';
import { shapeOf } from '../../src/lib/formation/abcd';
import { checkAbcdCandidate } from '../../src/lib/formation/abcdChecks';
import { checkButCandidate } from '../../src/lib/formation/butChecks';
import { checkCdtCandidate } from '../../src/lib/formation/cdtChecks';
import { lowerAbcdAt, lowerCandleAt } from '../../src/lib/formation/cLeg';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { lowerTrendDir } from '../../src/lib/formation/enc';
import { LOAD_DAYS, formationRequests } from '../../src/lib/formation/requests';
import { buildEnv, lowerTfOf, type Env } from '../../src/lib/formation/reasons';
import type { Pivot } from '../../src/lib/formation/trd';
import { analyzeSig, type SigOptions } from '../../src/lib/formation/sigChecks';
import type { Anchor, Candidate, CheckState, FormationBar } from '../../src/lib/formation/types';
import { AT, atOf, harmonic, lowerRows, makeRun } from '../fixtures/formation-harmonic';
import { END, M15, M5, barsOf, plain, zig, type Row } from '../fixtures/formation-rows';
import { DEFAULT_FORMATION_RULES } from '../../src/lib/formation/rules';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const M: CheckState = 'met';
const N: CheckState = 'unmet';
const U: CheckState = 'unmeasurable';
const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-63' }, fn);

type In = { M15: Row[]; M5?: Row[] };
const ctxOf = (input: In) => {
  const bars: ContextInput = { M15: barsOf(input.M15, M15) };
  if (input.M5) bars.M5 = barsOf(input.M5, M5);
  return new FormationContext('TEST', bars, { trend: FIXTURE_TREND });
};
const wick = (rows: Row[], idx: number, high: boolean): Anchor => ({ time: idx * M15, price: high ? rows[idx][1] : rows[idx][2] });
const state = (c: Candidate, id: string): CheckState => {
  const hit = c.checks.find((x) => x.id === id);
  if (!hit) throw new Error(`keine Prüfung ${id}`);
  return hit.state;
};

/** M5-Reihe: flache Kerzen (Spanne 0,2) bis zur M15-Kerze `idx`, danach `tail` ab dem Beginn dieser M15-Kerze */
const m5Rows = (idx: number, flat: number, tail: Row[]): Row[] => [...Array.from({ length: idx * (M15 / M5) }, () => plain(flat, flat)), ...tail];
/** Umkehrkerze am Preis p: volumenstarke Vorkerze gegen die Seite und Engulf in Trade-Richtung (wie `lowerRows`); Verkauf gespiegelt */
const engulfTail = (p: number, side: 'buy' | 'sell'): Row[] =>
  side === 'buy'
    ? [[p + 0.5, p + 0.6, p - 0.1, p], [p, p + 1.2, p - 0.1, p + 1.1]]
    : [[p - 0.5, p + 0.1, p - 0.6, p], [p, p + 0.1, p - 1.2, p - 1.1]];

// ---- Daten -----------------------------------------------------------------------------------------------------

test.describe('M5: Laden und Kontext', () => {
  frm('Die Suche lädt M5 so viele Tage wie M15; M5 ist keine Zeiteinheit der Suche', () => {
    expect(LOAD_DAYS.M5).toBe(LOAD_DAYS.M15);
    const r = formationRequests('acc', 'EURUSD', 1_000_000);
    expect(Object.keys(r)).toEqual(['D1', 'H4', 'H1', 'M15', 'M5']);
    expect([r.M5.timeframe, r.M5.from]).toEqual(['M5', r.M15.from]);
    const ctx = ctxOf({ M15: zig([100, 130, 114, 144], 8, 0), M5: m5Rows(4, 100, []) });
    expect(ctx.timeframes()).toEqual(['M15']);
    expect(ctx.series('M5')!.bars).toHaveLength(12);
  });

  frm('Unter M15 ist M5 die tiefere Zeiteinheit (ohne M5-Kerzen keine); M5 hat keine Fib und keine Zonen', () => {
    const rows = zig([100, 130, 114, 144], 8, 0);
    const env = buildEnv(ctxOf({ M15: rows, M5: m5Rows(26, 143, engulfTail(144, 'sell')) }), END, 'M15')!;
    expect(lowerTfOf(env, 'M15')).toBe('M5');
    expect(env.views.get('M5')!.bars.length).toBe(26 * 3 + 2);
    expect(env.fibs.has('M5' as never)).toBe(false);
    expect([...env.frz.zones, ...env.frz.reversed].every((z) => z.tf === 'M15')).toBe(true);
    expect(lowerTfOf(buildEnv(ctxOf({ M15: rows }), END, 'M15')!, 'M15')).toBeUndefined();
    expect(lowerTfOf(buildEnv(ctxOf({ M15: rows, M5: [] }), END, 'M15')!, 'M15')).toBeUndefined();
  });
});

// ---- Umkehrkerze am Formationspunkt ------------------------------------------------------------------------------

/** AB=CD Verkauf: A 100, B 130, C 114, D 144 = Level 1 als letzte Kerze (Index 26), ohne eigene Umkehrkerze */
const S1 = zig([100, 130, 114, 144], 8, 0);
const ABC = { a: 2, b: 10, c: 18 };
const abcd = (input: In) =>
  checkAbcdCandidate(ctxOf(input), END, { tf: 'M15', a: wick(input.M15, ABC.a, false), b: wick(input.M15, ABC.b, true), c: wick(input.M15, ABC.c, false) });

test.describe('M5: Umkehrkerze und Engulf in der tieferen Zeiteinheit von M15', () => {
  frm('ABCD-20: Engulf nur in M5 nach dem D ist ☑; M5 ohne Engulf und ohne M5 ☐', () => {
    expect(state(abcd({ M15: S1, M5: m5Rows(26, 143, engulfTail(144, 'sell')) }), 'ABCD-20')).toBe(M);
    expect(state(abcd({ M15: S1, M5: m5Rows(26, 143, [plain(143, 143)]) }), 'ABCD-20')).toBe(N);
    expect(state(abcd({ M15: S1 }), 'ABCD-20')).toBe(N);
  });

  /** Doppeltop: H1 130@18, N 112@26, H2 129,85@34, RSI(7) an H2 über 80 (volle Umkehrprüfung) */
  const CDT = zig([120, 100, 130, 112, 129.85], 8, 3);
  const cdt = (input: In) =>
    checkCdtCandidate(ctxOf(input), END, { tf: 'M15', h1: wick(input.M15, 18, true), n: wick(input.M15, 26, false), h2: wick(input.M15, 34, true) });
  frm('CDT-13: Engulf nur in M5 nach H2 ist ☑; ohne M5 ☐', () => {
    expect(state(cdt({ M15: CDT, M5: m5Rows(34, 128.85, engulfTail(129.85, 'sell')) }), 'CDT-13')).toBe(M);
    expect(state(cdt({ M15: CDT }), 'CDT-13')).toBe(N);
  });

  const runBut = makeRun(checkButCandidate);
  const BUT = harmonic([100, 130, 106, 120.16, 91.8]);
  frm('BUT-16: Engulf in M5 ab der Kerze von D ist ☑, M5 ohne Umkehrkerze ☐, ohne M5 nicht messbar', () => {
    expect(state(runBut({ M15: BUT, M5: lowerRows(AT, 91.8, true, M15 / M5) }, AT, { tf: 'M15' }), 'BUT-16')).toBe(M);
    expect(state(runBut({ M15: BUT, M5: lowerRows(AT, 91.8, false, M15 / M5) }, AT, { tf: 'M15' }), 'BUT-16')).toBe(N);
    expect(state(runBut({ M15: BUT }, AT, { tf: 'M15' }), 'BUT-16')).toBe(U);
  });

  const CRAB_AT = atOf([10, 40, 6, 3]);
  const runCrb = makeRun(checkCrbCandidate, CRAB_AT);
  const CRB = harmonic([100, 130, 112, 123.68, 81.4], [10, 40, 6, 3]);
  frm('CRB-16: Engulf in M5 ab der Kerze von D ist ☑, ohne M5 nicht messbar', () => {
    expect(state(runCrb({ M15: CRB, M5: lowerRows(CRAB_AT, 81.4, true, M15 / M5) }, CRAB_AT, { tf: 'M15' }), 'CRB-16')).toBe(M);
    expect(state(runCrb({ M15: CRB }, CRAB_AT, { tf: 'M15' }), 'CRB-16')).toBe(U);
  });

  frm('C-Bein: Umkehrkerze in C-Bein-Richtung in M5 ab der C-Kerze, Wert M5; ohne M5 nicht messbar', () => {
    const s = shapeOf(barsOf(S1, M15), { a: { idx: 2, price: 100 }, b: { idx: 10, price: 130 }, c: { idx: 18, price: 114 } });
    const env = buildEnv(ctxOf({ M15: S1, M5: m5Rows(18, 115, engulfTail(114, 'buy')) }), END, 'M15')!;
    expect(lowerCandleAt(env, 'M15', s)).toMatchObject({ state: M, tf: 'M5', close: 115.1 });
    expect(lowerCandleAt(buildEnv(ctxOf({ M15: S1 }), END, 'M15')!, 'M15', s).state).toBe(U);
  });
});

// ---- Signal an der letzten Kerze (SIG-28, SIG-29, G8) ------------------------------------------------------------

const rise = (n: number, end = 100): Row[] => Array.from({ length: n }, (_, i) => plain(end - n + i, end - n + i + 1));
const walk = (from: number, closes: number[]): Row[] => closes.map((c, i): Row => plain(i === 0 ? from : closes[i - 1], c));
/** Seitwärts ohne Engulf (RSI um 50) */
const CHOP = walk(100, Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 101 : 100)));
/** Vorkerze abwärts (Spanne 6,2) und Aufwärts-Engulf, Schluss 102,5 über deren Hoch 101,2 */
const ENG_BUY: Row[] = [...rise(24), [101, 101.2, 95, 95.5], [95.5, 103, 95.2, 102.5]];
const sig = (input: In, options: SigOptions) => {
  const found = analyzeSig(ctxOf(input), END, options).find((a) => a.tf === 'M15');
  if (!found) throw new Error('keine Zeiteinheit M15');
  return found;
};

test.describe('M5: Engulf der tieferen Zeiteinheit an der letzten Kerze', () => {
  frm('SIG-28: Engulf in M5 öffnet den Weg trotz RSI bei 50; ohne M5 nicht messbar', () => {
    expect(state(sig({ M15: CHOP, M5: ENG_BUY }, { side: 'buy' }).candidate, 'SIG-28')).toBe(M);
    expect(state(sig({ M15: CHOP, M5: rise(26) }, { side: 'buy' }).candidate, 'SIG-28')).toBe(N);
    expect(state(sig({ M15: CHOP }, { side: 'buy' }).candidate, 'SIG-28')).toBe(U);
  });

  frm('SIG-29: CRV 1 mit Umkehrkerze in M5 ist ☑, ohne Umkehrkerze ☐', () => {
    const trade = { entry: 100, stop: 99, tp1: 101 };
    expect(state(sig({ M15: CHOP, M5: ENG_BUY }, { side: 'buy', trade }).candidate, 'SIG-29')).toBe(M);
    expect(state(sig({ M15: CHOP, M5: rise(26) }, { side: 'buy', trade }).candidate, 'SIG-29')).toBe(N);
  });

  frm('G8: Engulf nur in M5 zählt als Grund; ohne M5 nicht messbar', () => {
    const g8 = (input: In) => sig(input, { side: 'buy' }).reasons.find((r) => r.id === 'G8')!.met;
    expect(g8({ M15: CHOP, M5: ENG_BUY })).toBe(true);
    expect(g8({ M15: CHOP, M5: rise(26) })).toBe(false);
    expect(g8({ M15: CHOP })).toBeNull();
  });
});

// ---- Erken dönüş (1114-A4.5) -------------------------------------------------------------------------------------

/**
 * Widerstand 140, A 100, B 130, C 114 → Level 1 144; D 140,5 (Index 74) berührt die Zone. Danach eine M15-Kerze ohne Engulf (Schluss 138 über dem Tief
 * der D-Kerze): sie schließt das Fraktal am D, damit die Zone 140 steht
 */
const ER_D = 74;
const ER_ROWS: Row[] = (() => {
  const rows = zig([60, 140, 100, 130, 114, 126, 120, 140.5], [8, 8, 8, 8, 8, 8, 24], 0);
  rows[ER_D] = [136, 140.5, 135.8, 139];
  rows.push([139, 139.5, 137.5, 138]);
  return rows;
})();
/** Drei M5-Kerzen in der D-Kerze: Anstieg bis 140,5 (volumenstark), dann Engulf mit Schluss 134 */
const ER_M5 = m5Rows(ER_D, 136, [[136, 137, 135.8, 136.9], [136.9, 140.5, 135.9, 140.3], [140.3, 140.4, 133.9, 134]]);

test.describe('M5: Erken dönüş einer M15-Formation', () => {
  frm('Engulf nur in M5 an der Zone vor Level 1: Einstieg beim M5-Schluss 134; ohne M5 kein früher Einstieg', () => {
    const er = (input: In) =>
      checkAbcdCandidate(ctxOf(input), END, { tf: 'M15', a: wick(input.M15, 18, false), b: wick(input.M15, 26, true), c: wick(input.M15, 34, false) });
    const with5 = er({ M15: ER_ROWS, M5: ER_M5 });
    expect(with5.trade?.earlyReversal).toBeDefined();
    expect(with5.trade!.entry).toBeCloseTo(134, 9);
    expect(with5.trade!.stop).toBeCloseTo(140, 9);
    expect(er({ M15: ER_ROWS }).trade?.earlyReversal).toBeUndefined();
  });
});

// ---- Trend der tieferen Zeiteinheit (ENC-01, kleines AB=CD im C-Bein) ------------------------------------------

test.describe('M5: Trend der tieferen Zeiteinheit von M15', () => {
  frm('ENC-01: die Trendrichtung der tieferen Zeiteinheit kommt unter M15 aus M5; ohne M5 nicht messbar', () => {
    const m15 = zig([100, 130, 114, 144, 128, 150], 6, 3);
    const up = zig([100, 130, 114, 144], 8, 0);
    expect(lowerTrendDir(buildEnv(ctxOf({ M15: m15, M5: up }), END, 'M15')!, 'M15', 20)).toBe('up');
    expect(lowerTrendDir(buildEnv(ctxOf({ M15: m15, M5: up.map(([o, h, l, c]): Row => [200 - o, 200 - l, 200 - h, 200 - c]) }), END, 'M15')!, 'M15', 20)).toBe('down');
    expect(lowerTrendDir(buildEnv(ctxOf({ M15: m15 }), END, 'M15')!, 'M15', 20)).toBeUndefined();
  });

  /**
   * Kleines AB=CD in der B → C-Korrektur (wie formation-abcd-cleg.spec.ts mit H4/H1): große M15-Kerzen A 100@1, B 130@2, C 114@4; M5-Kerzen ab einer Kerze
   * vor B (i · 300 s ab 1500 s), die C-Kerze liegt in M5 auf Index 7 bis 9. Kleines a 128@1, b 120@3, c 124@5 (Tiefe 0,5), d 115,5@8 erreicht Level 1 = 116.
   */
  frm('C-Bein: kleines AB=CD in M5 unter einer M15-Formation ist ☑, Wert M5; ohne M5 nicht messbar', () => {
    const big: FormationBar[] = [[105, 106, 104, 105], [102, 103, 100, 101], [125, 130, 124, 128], [122, 124, 118, 119], [116, 117, 114, 115], [118, 120, 117, 119]].map(
      ([open, high, low, close], i) => ({ time: i * M15, open, high, low, close }),
    );
    const s = shapeOf(big, { a: { idx: 1, price: 100 }, b: { idx: 2, price: 130 }, c: { idx: 4, price: 114 } });
    const pv = [{ idx: 1, top: true, price: 128 }, { idx: 3, top: false, price: 120 }, { idx: 5, top: true, price: 124 }, { idx: 8, top: false, price: 115.5 }];
    const low: FormationBar[] = Array.from({ length: 16 }, (_, i) => {
      const w = pv.find((p) => p.idx === i);
      return { time: 2 * M15 - M5 + i * M5, open: 120, high: w?.top ? w.price : 121, low: w && !w.top ? w.price : 119, close: 120 };
    });
    const pivots = pv.map((p): Pivot => ({ idx: p.idx, doneAt: p.idx + 2, side: p.top ? 'resistance' : 'support', price: p.price, kind: 'correction', len: 1 }));
    const env = (withM5: boolean) =>
      ({
        views: new Map<string, unknown>([['M15', { bars: big }], ...(withM5 ? [['M5', { bars: low }] as [string, unknown]] : [])]),
        trends: new Map<string, unknown>(withM5 ? [['M5', { bars: low, pivots }]] : []),
        rules: DEFAULT_FORMATION_RULES,
      }) as unknown as Env;
    expect(lowerAbcdAt(env(true), 'M15', s)).toEqual({ state: M, tf: 'M5' });
    expect(lowerAbcdAt(env(false), 'M15', s).state).toBe(U);
  });
});
