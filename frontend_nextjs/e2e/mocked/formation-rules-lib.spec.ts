/**
 * Einstellbare Formationsregeln (1208-A8, Phase 1): das Modell (`rules.ts`) und je Einstellung ein von Hand gerechneter Fall mit einem Wert,
 * der von der Voreinstellung (Regelbuch) abweicht. Kerzen sind Zeilen [Open, High, Low, Close] (e2e/fixtures/formation-rows.ts).
 * FRM-64 Einstellbare Formationsregeln
 */
import { expect, test } from '@playwright/test';
import { selectOrder } from '../../src/lib/formation/abcd';
import { checkAbcdCandidate } from '../../src/lib/formation/abcdChecks';
import { checkButCandidate } from '../../src/lib/formation/butChecks';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { checkGarCandidate } from '../../src/lib/formation/garChecks';
import { runHistoryScan } from '../../src/lib/formation/historyScanRun';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { checkLibCandidate } from '../../src/lib/formation/libChecks';
import { checkOboCandidate } from '../../src/lib/formation/oboChecks';
import { ABCD_PARAMS, DEFAULT_TREND_SETTINGS, ENTRY_PARAMS, FIB_PARAMS, GAR_PARAMS, LIB_PARAMS, OBO_PARAMS, TDF_PARAMS } from '../../src/lib/formation/params';
import {
  ABCD_DEEPEST_C,
  DEFAULT_FORMATION_RULES,
  rulesFingerprint,
  sanitizeFormationRules,
  type FormationRules,
  type HarmonicEntryMode,
} from '../../src/lib/formation/rules';
import { runScan } from '../../src/lib/formation/scanRun';
import { checkTdfCandidate } from '../../src/lib/formation/tdfChecks';
import type { Pivot } from '../../src/lib/formation/trd';
import type { Anchor, Candidate, CheckState } from '../../src/lib/formation/types';
import { END, H4, M15, barsOf, mirror, patched, plain, zig, type Row } from '../fixtures/formation-rows';
import { AT, M, N, atOf, chop, harmonic, lowerRows, makeRun, state, wick, type At } from '../fixtures/formation-harmonic';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const rulesTest = (title: string, fn: () => void) => test(title, { tag: '@FRM-64' }, fn);
const STEP = { H4, M15 } as const;
type Tf = keyof typeof STEP;

const ctxOf = (input: Partial<Record<Tf, Row[]>>, rules?: Partial<FormationRules>) => {
  const bars: ContextInput = {};
  for (const tf of Object.keys(input) as Tf[]) bars[tf] = barsOf(input[tf]!, STEP[tf]);
  return new FormationContext('TEST', bars, { trend: FIXTURE_TREND, ...(rules ? { rules: { ...DEFAULT_FORMATION_RULES, ...rules } } : {}) });
};
const stateOf = (c: Candidate, id: string): CheckState | undefined => c.checks.find((k) => k.id === id)?.state;

// ---- Modell --------------------------------------------------------------------------------------------------------

const OTHER: { [K in keyof FormationRules]: FormationRules[K][] } = {
  abcdDeepestC: [0.786, 0.886, 1],
  abcdPerfect: ['mark', 'only'],
  abcdExtended: [true],
  // allein ohne Wirkung (kein eigener Abdruck): geprüft in formation-rules-extended-lib.spec.ts
  abcdExtendEliminated: [],
  gartleyC: ['abcd'],
  harmonicEntry: ['rsi', 'reversal', 'touch'],
  libM15: [false],
  libM15NeedsH4: [false],
  oboM15: [true],
  tdfM15: [true],
};

rulesTest('die Voreinstellung sind die Konstanten aus params.ts (Werte des Regelbuchs)', () => {
  expect(DEFAULT_FORMATION_RULES).toEqual({
    abcdDeepestC: ABCD_PARAMS.maxCorrection,
    abcdPerfect: 'off',
    abcdExtended: false,
    abcdExtendEliminated: true,
    gartleyC: 'x886',
    harmonicEntry: ENTRY_PARAMS.butterflyCrab,
    libM15: LIB_PARAMS.allowM15,
    libM15NeedsH4: LIB_PARAMS.needsHigherTrend.includes('M15'),
    oboM15: !OBO_PARAMS.belowH1.includes('M15'),
    tdfM15: !TDF_PARAMS.belowH1.includes('M15'),
  });
  expect(DEFAULT_FORMATION_RULES).toEqual({ abcdDeepestC: 0.728, abcdPerfect: 'off', abcdExtended: false, abcdExtendEliminated: true, gartleyC: 'x886', harmonicEntry: 'rsiOrReversal', libM15: true, libM15NeedsH4: true, oboM15: false, tdfM15: false });
  expect(ABCD_DEEPEST_C).toEqual([0.728, FIB_PARAMS.farLevel, FIB_PARAMS.lastLevel, 1]);
  expect(GAR_PARAMS.cExclude).toBe(0.886);
});

rulesTest('Fingerabdruck: leer für die Voreinstellung; sonst kurz, ohne „|“ und nur Zeichen des Satzschlüssels', () => {
  expect(rulesFingerprint(DEFAULT_FORMATION_RULES)).toBe('');
  expect(rulesFingerprint({ ...DEFAULT_FORMATION_RULES })).toBe('');
  const seen = new Set<string>();
  let all: FormationRules = DEFAULT_FORMATION_RULES;
  for (const key of Object.keys(OTHER) as (keyof FormationRules)[]) {
    for (const value of OTHER[key]) {
      const rules = { ...DEFAULT_FORMATION_RULES, [key]: value };
      const fp = rulesFingerprint(rules);
      expect(fp, `${key}=${value}`).toMatch(/^[A-Za-z0-9_.:/+-]+$/);
      expect(seen.has(fp), `${key}=${value}: eigener Abdruck`).toBe(false);
      seen.add(fp);
      all = { ...all, [key]: value };
    }
  }
  // Worker: `HISTORY_SET_KEY` = ^[A-Za-z0-9_.:|/+-]{1,200}$ (worker_python/src/api/models.py); der Trend-Abdruck steht im selben Schlüssel
  const longest = { ...all, abcdDeepestC: 0.786, harmonicEntry: 'reversal' as const, abcdExtendEliminated: false };
  const setKey = `${setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true })}|${rulesFingerprint(longest)}`;
  expect(setKey).toMatch(/^[A-Za-z0-9_.:|/+-]{1,200}$/);
  expect(setKey.length).toBeLessThan(120);
});

rulesTest('sanitize: unbekannte Schlüssel fallen weg, kaputte Werte werden zur Voreinstellung', () => {
  for (const raw of [undefined, null, 5, 'x', []]) expect(sanitizeFormationRules(raw)).toEqual(DEFAULT_FORMATION_RULES);
  const broken = { abcdDeepestC: 0.9, abcdPerfect: 'always', abcdExtended: 'yes', abcdExtendEliminated: 'no', gartleyC: 'none', harmonicEntry: 'both', libM15: 'no', libM15NeedsH4: 0, oboM15: 1, tdfM15: null, extra: true };
  expect(sanitizeFormationRules(broken)).toEqual(DEFAULT_FORMATION_RULES);
  const chosen: FormationRules = { abcdDeepestC: 1, abcdPerfect: 'only', abcdExtended: true, abcdExtendEliminated: false, gartleyC: 'abcd', harmonicEntry: 'touch', libM15: false, libM15NeedsH4: false, oboM15: true, tdfM15: true };
  expect(sanitizeFormationRules(JSON.parse(JSON.stringify({ ...chosen, extra: 1 })))).toEqual(chosen);
  expect(Object.keys(sanitizeFormationRules({ ...chosen, extra: 1 }))).not.toContain('extra');
});

rulesTest('settingsKey: die Voreinstellung ergibt den bisherigen Schlüssel, eine Abweichung einen anderen', () => {
  const input = { H4: barsOf([plain(1, 1)], H4) };
  const keyOf = (rules?: FormationRules) => new FormationContext('TEST', input, { trend: FIXTURE_TREND, ...(rules ? { rules } : {}) }).settingsKey;
  const today = JSON.stringify({ symbol: 'TEST', trend: FIXTURE_TREND, entryRule: true });
  expect(keyOf()).toBe(today);
  expect(keyOf({ ...DEFAULT_FORMATION_RULES })).toBe(today);
  expect(new FormationContext('TEST', input, { trend: FIXTURE_TREND, rules: undefined }).settingsKey).toBe(today);
  const other = keyOf({ ...DEFAULT_FORMATION_RULES, oboM15: true });
  expect(other).not.toBe(today);
  expect(other).toContain('oboM15');
});

// ---- AB=CD ---------------------------------------------------------------------------------------------------------

/** Verkaufs-AB=CD A 100, B 130, C bei `depth` von AB, D = C + 30 (Level 1 genau erreicht); Züge von 8 Kerzen, A, B, C an 2, 10, 18 */
const abcdRows = (depth: number): Row[] => zig([100, 130, 130 - 30 * depth, 160 - 30 * depth], 8, 3);
const abcd = (depth: number, rules?: Partial<FormationRules>): Candidate => {
  const rows = abcdRows(depth);
  return checkAbcdCandidate(ctxOf({ H4: rows }, rules), END, { tf: 'H4', a: wick(rows, 2, false), b: wick(rows, 10, true), c: wick(rows, 18, false) });
};

rulesTest('AB=CD, C bei 0,8: ABCD-06 hält erst ab der Stufe 0,886; bei 100 % gibt es die Regel nicht', () => {
  for (const deepest of [undefined, 0.786]) {
    const c = abcd(0.8, deepest === undefined ? undefined : { abcdDeepestC: deepest });
    expect(stateOf(c, 'ABCD-06'), String(deepest)).toBe(N);
    expect(c.invalidBy, String(deepest)).toContain('ABCD-06');
  }
  const wider = abcd(0.8, { abcdDeepestC: 0.886 });
  expect(stateOf(wider, 'ABCD-06')).toBe(M);
  expect(wider.invalidBy).not.toContain('ABCD-06');
  const none = abcd(0.95, { abcdDeepestC: 1 });
  expect(stateOf(none, 'ABCD-06')).toBeUndefined();
  expect(stateOf(none, 'ABCD-05')).toBe(M);
  expect(none.invalidBy).not.toContain('ABCD-06');
});

rulesTest('AB=CD, 100 %: C jenseits von A bleibt durch ABCD-05 ungültig', () => {
  const c = abcd(1.1, { abcdDeepestC: 1 });
  expect(stateOf(c, 'ABCD-05')).toBe(N);
  expect(c.invalidBy).toContain('ABCD-05');
});

rulesTest('AB=CD, Wahl der Punkte: ein C bei 0,8 gilt erst ab 0,886 als Tripel', () => {
  const pivot = (idx: number, price: number, kind: Pivot['kind']): Pivot => ({ idx, price, kind, side: 'support' }) as Pivot;
  // letzte drei Wendepunkte ungültig (C bei 1,1), davor A 100, B 130, C 106 (0,8)
  const pivots = [pivot(1, 100, 'impulse'), pivot(5, 130, 'impulse'), pivot(9, 106, 'correction'), pivot(13, 100, 'correction')];
  expect(selectOrder(pivots).map((p) => p.c.idx)).toEqual([13]);
  expect(selectOrder(pivots, 0.886).map((p) => p.c.idx)).toEqual([9, 13]);
});

// ---- Gartley -------------------------------------------------------------------------------------------------------

const runGar = makeRun(checkGarCandidate);
/** Kauf-Gartley X 100, A 130, B 111,46, C, D 106,41 (A → B = 18,54): C 126,29 = 0,8; C 128,15 = 0,9 */
const gar = (c: number, rules?: Partial<FormationRules>) => {
  const rows = harmonic([100, 130, 111.46, c, 106.41]);
  return runGar({ H4: rows }, AT, { rules });
};

rulesTest('Gartley, „folgt AB=CD“: GAR-08 hört an der AB=CD-Grenze auf, nie über 0,886; GAR-16 bleibt', () => {
  expect(state(gar(126.29), 'GAR-08')).toBe(M);
  const followDefault = gar(126.29, { gartleyC: 'abcd' });
  expect(state(followDefault, 'GAR-08')).toBe(N);
  expect(followDefault.invalidBy).toContain('GAR-08');
  expect(state(gar(126.29, { gartleyC: 'abcd', abcdDeepestC: 0.786 }), 'GAR-08')).toBe(N);
  expect(state(gar(126.29, { gartleyC: 'abcd', abcdDeepestC: 0.886 }), 'GAR-08')).toBe(M);
  const deep = gar(128.15, { gartleyC: 'abcd', abcdDeepestC: 1 });
  expect([state(deep, 'GAR-08'), state(deep, 'GAR-16')]).toEqual([N, M]);
  expect(deep.invalidBy).toContain('GAR-16');
  // ohne „folgt AB=CD“ wirkt die AB=CD-Stufe nicht auf Gartley
  expect(state(gar(126.29, { abcdDeepestC: 0.786 }), 'GAR-08')).toBe(M);
});

// ---- Butterfly und Crab --------------------------------------------------------------------------------------------

/** RSI am D im Extrem (langer, gleichmäßiger Zug C → D), wie formation-but-lib TOUCH */
const TOUCH_LEGS = [10, 30, 6, 40];
/** Kurzer Anlauf zu D mit Gegenbewegungen (`chop` auf den Kerzen D − `from` bis D − 2): RSI(7) am D nicht im Extrem, keine SIG-38-Kerze vor der Berührung */
const CALM_LEGS = [10, 30, 6, 8];
const runBut = makeRun(checkButCandidate);
const runCrb = makeRun(checkCrbCandidate);
const FORMS = [
  // turn: Schluss der Umkehrkerze; low: Docht der Berührungskerze (Kauf, beide Werte von Hand an den Reihen ablesbar)
  { form: 'BUT', run: runBut, points: [100, 130, 106, 120.16, 91.8], low: 91.8, turn: 92, from: 4 },
  { form: 'CRB', run: runCrb, points: [100, 130, 112, 123.68, 81.4], low: 81.4, turn: 81.6, from: 6 },
] as const;

for (const { form, run, points, low, turn, from } of FORMS) {
  /** H1 liegt unter H4 und trägt die Umkehrkerze am D */
  const trade = (rows: Row[], at: At, mode: HarmonicEntryMode) => run({ H4: rows, H1: lowerRows(at, low, true) }, at, { rules: { harmonicEntry: mode } }).trade;
  const extreme = (mode: HarmonicEntryMode) => trade(harmonic([...points], TOUCH_LEGS), atOf(TOUCH_LEGS), mode);
  const calm = (mode: HarmonicEntryMode) => {
    const at = atOf(CALM_LEGS);
    return trade(chop(harmonic([...points], CALM_LEGS), at.d! - from, at.d! - 2), at, mode);
  };

  rulesTest(`${form}: RSI am D im Extrem – „RSI oder Umkehr“, „nur RSI“ und „ohne Bedingung“ steigen an der Berührung ein, „nur Umkehrkerze“ nicht`, () => {
    const book = extreme('rsiOrReversal');
    expect(book?.entry).toBeCloseTo(low, 6);
    expect(extreme('rsi')?.entry).toBeCloseTo(low, 6);
    expect(extreme('touch')?.entry).toBeCloseTo(low, 6);
    expect(extreme('reversal')?.entry ?? null).not.toBe(book?.entry);
  });

  rulesTest(`${form}: RSI nicht im Extrem – Umkehrkerze (Regelbuch und „nur Umkehr“), „nur RSI“ kein Einstieg, „ohne Bedingung“ an der Berührung`, () => {
    expect(calm('rsiOrReversal')?.entry).toBeCloseTo(turn, 6);
    expect(calm('reversal')?.entry).toBeCloseTo(turn, 6);
    const rsiOnly = calm('rsi');
    expect(rsiOnly?.entry).toBeNull();
    expect(rsiOnly?.reason.entry).toBe(`${form}-13`);
    expect(calm('touch')?.entry).toBeCloseTo(low, 6);
  });
}

// ---- M15: Libra, Kopf-Schulter, Trendfortsetzung ---------------------------------------------------------------------

/** Libra-Basis (formation-lib-lib): P1 130 (10), C 112 (18), P2 140 (26), P3 105 (30), K 131 (38) */
const LIB_BASE = zig([100, 130, 112, 140, 105, 131], [8, 8, 8, 4, 8], 3);
const H4_UP = zig([100, 120, 110, 140, 125, 160], 8, 3);
const lib = (h4: Row[], rules?: Partial<FormationRules>) => {
  const point = (idx: number, high: boolean): Anchor => wick(LIB_BASE, idx, high, M15);
  return checkLibCandidate(ctxOf({ H4: h4, M15: LIB_BASE }, rules), END, { tf: 'M15', p1: point(10, true), p2: point(26, true), p3: point(30, false) });
};

rulesTest('Libra, „M15 aus“: LIB-16 schließt aus', () => {
  const off = lib(mirror(H4_UP), { libM15: false });
  expect(stateOf(off, 'LIB-16')).toBe(M);
  expect(off.invalidBy).toContain('LIB-16');
  expect(stateOf(lib(mirror(H4_UP)), 'LIB-16')).toBe(N);
});

rulesTest('Libra, „M15 ohne H4-Trend“: LIB-07 ist keine Pflicht mehr und zeigt als Verstärkung die gemessene Richtung', () => {
  const strict = lib(H4_UP);
  expect(stateOf(strict, 'LIB-07')).toBe(N);
  expect(strict.invalidBy).toContain('LIB-07');
  const free = lib(H4_UP, { libM15NeedsH4: false });
  expect(free.checks.find((k) => k.id === 'LIB-07')).toMatchObject({ kind: 'bonus', state: N });
  expect(free.invalidBy).toEqual([]);
  expect(free.verdict).toBe('valid');
  expect(lib(mirror(H4_UP), { libM15NeedsH4: false }).checks.find((k) => k.id === 'LIB-07')).toMatchObject({ kind: 'bonus', state: M });
});

const LEAD: Row[] = Array.from({ length: 40 }, () => plain(100, 100));
const series = (points: number[], legs: number | number[] = 4): Row[] => [...LEAD, ...zig(points, legs, 3)];
const wide = (rows: Row[], at: number, low: number, close: number): Row[] => patched(rows, at, [rows[at][0], rows[at][0] + 0.1, low, close]);
/** Kopf-Schulter-Basis (formation-obo-lib): LS, N1, K, N2, RS an 54, 58, 62, 66, 70 */
const OBO_BASE = wide(series([100, 120, 108, 135, 120, 150, 121, 136, 110]), 73, 108, 116.5);
const obo = (rules?: Partial<FormationRules>) => {
  const point = (idx: number, high: boolean): Anchor => wick(OBO_BASE, idx, high, M15);
  return checkOboCandidate(ctxOf({ M15: OBO_BASE }, rules), END, {
    tf: 'M15', ls: point(54, true), n1: point(58, false), k: point(62, true), n2: point(66, false), rs: point(70, true),
  });
};

rulesTest('Kopf-Schulter auf M15 an: OBO-14 schließt nicht mehr aus, die Trendfortsetzung bleibt ausgeschlossen', () => {
  expect(obo().invalidBy).toEqual(['OBO-14']);
  expect(stateOf(obo({ tdfM15: true }), 'OBO-14')).toBe(M);
  const on = obo({ oboM15: true });
  expect(stateOf(on, 'OBO-14')).toBe(N);
  expect(on.invalidBy).toEqual([]);
});

rulesTest('Trendfortsetzung auf M15 an: TDF-08 schließt nicht mehr aus; die Kopf-Schulter-Einstellung wirkt nicht darauf', () => {
  const rows = zig([100, 130, 112, 129], 8, 3);
  const tdf = (rules?: Partial<FormationRules>) =>
    checkTdfCandidate(ctxOf({ M15: rows }, rules), END, { form: 'bowl', tf: 'M15', h1: wick(rows, 10, true, M15), low: wick(rows, 18, false, M15) });
  expect(stateOf(tdf(), 'TDF-08')).toBe(M);
  expect(stateOf(tdf({ oboM15: true }), 'TDF-08')).toBe(M);
  expect(stateOf(tdf({ tdfM15: true }), 'TDF-08')).toBe(N);
});

// ---- Aufträge der Web Worker ----------------------------------------------------------------------------------------

rulesTest('die Aufträge von Suche und Verlauf reichen die Regeln an den Kontext weiter', () => {
  const input: ContextInput = { M15: barsOf(OBO_BASE, M15) };
  const base = { id: 1, symbol: 'TEST', input, trend: FIXTURE_TREND, entryRule: true };
  const at = OBO_BASE.length * M15;
  const oboOf = (rules?: FormationRules) => {
    const res = runScan({ ...base, at, ...(rules ? { rules } : {}) });
    return res.ok ? res.hits.filter((h) => h.form === 'OBO').map((h) => h.candidate.invalidBy?.includes('OBO-14') ?? false) : null;
  };
  const withObo: FormationRules = { ...DEFAULT_FORMATION_RULES, oboM15: true };
  expect(oboOf()).not.toContain(false);
  expect(oboOf(withObo)).toContain(false);
  const history = (rules?: FormationRules) => runHistoryScan({ ...base, from: 0, to: at, open: [], forms: ['OBO'], ...(rules ? { rules } : {}) });
  const count = (r: ReturnType<typeof runHistoryScan>) => (r.ok ? r.trades.length : -1);
  expect(count(history())).toBe(0);
  expect(count(history(withObo))).toBeGreaterThan(0);
});
