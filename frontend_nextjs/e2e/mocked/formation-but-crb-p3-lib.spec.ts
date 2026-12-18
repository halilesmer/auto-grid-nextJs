/**
 * Butterfly und Crab, Entscheidungen 1209-A16/A20 (Halil, 2026-12-09): Einstieg an der Berührung nur bei RSI-Extrem am D, sonst am Schluss der
 * Umkehrkerze der tieferen Zeiteinheit (SIG-05); BUT-15 liest in D1 die W1; CRB-15 gilt ab H4; Pflicht-Berührungen mit 1 Pip Toleranz; SIG-38.
 * Kauf-Butterfly X 100, A 130, B 106, C 120.16, D 91.8; Kauf-Crab X 100, A 130, B 112, C 123.68, D 81.4; 1 Pip = 0.01 (Symbol TEST).
 * 1216-A14.1.2 (Halil, 2026-12-16): sperrt SIG-38 den Einstieg an der Berührung, wartet die Formation auf die Umkehrkerze (im Aufbau), auch bei „touch“.
 * FRM-13 Formationserkennung: Butterfly; FRM-14 Crab
 */
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { checkButCandidate } from '../../src/lib/formation/butChecks';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { DEFAULT_FORMATION_RULES, type FormationRules } from '../../src/lib/formation/rules';
import { SIG38_WAIT } from '../../src/lib/formation/xabcd';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { scanFormations } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { D1, END, H1, H4, M15, M5, barsOf, mirror, plain, zig, type Row } from '../fixtures/formation-rows';
import { M, N, U, atOf, chop, harmonic, state, type At } from '../fixtures/formation-harmonic';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const but = (name: string, fn: () => void) => test(name, { tag: '@FRM-13' }, fn);
const crb = (name: string, fn: () => void) => test(name, { tag: '@FRM-14' }, fn);

const STEP = { W1: 7 * D1, D1, H4, H1, M15, M5 } as const;
type Frame = keyof typeof STEP;
/** Formations-Zeiteinheit und ihre nächsttiefere */
const LADDER = [
  { tf: 'D1', lower: 'H4' },
  { tf: 'H4', lower: 'H1' },
  { tf: 'H1', lower: 'M15' },
  { tf: 'M15', lower: 'M5' },
] as const;
type Tf = (typeof LADDER)[number]['tf'];
type Check = typeof checkButCandidate;
type Frames = Partial<Record<Frame, Row[]>>;

const contextOf = (tf: Tf, own: Row[], others: Frames, rules?: FormationRules, spread?: { idx: number; value: number }) => {
  const ownBars = barsOf(own, STEP[tf]);
  if (spread) ownBars[spread.idx].spread = spread.value;
  const bars: ContextInput = { [tf]: ownBars };
  for (const k of Object.keys(others) as Frame[]) bars[k] = barsOf(others[k]!, STEP[k]);
  return new FormationContext('TEST', bars, { trend: FIXTURE_TREND, ...(rules ? { rules } : {}) });
};

/** Prüft die Punkte `at` einer Kauf-Formation aus `own` in `tf`; `others` sind die weiteren geladenen Zeiteinheiten */
function runIn(check: Check, own: Row[], at: At, tf: Tf, others: Frames = {}, buy = true, rules?: FormationRules, spread?: { idx: number; value: number }): Candidate {
  const point = (key: 'x' | 'a' | 'b' | 'c' | 'd', high: boolean) => ({ time: at[key]! * STEP[tf], price: high === buy ? own[at[key]!][1] : own[at[key]!][2] });
  const pts = { tf, x: point('x', false), a: point('a', true), b: point('b', false), c: point('c', true), d: point('d', false) };
  return check(contextOf(tf, own, others, rules, spread), END, pts);
}

/** Langer Zug C → D: gleichmäßige Kerzen, RSI(7) am D im Extrem, die Berührung ist die Kerze von D */
const LONG = [10, 30, 6, 40];
const AT = atOf(LONG);
/** Kurzer Zug C → D mit lautem Anlauf: RSI(7) am D nicht im Extrem (Umkehrweg) */
const SHORT = atOf();
const BUT_PTS = [100, 130, 106, 120.16, 91.8];
const CRB_PTS = [100, 130, 112, 123.68, 81.4];

const FORMS = [
  { code: 'BUT', check: checkButCandidate, points: BUT_PTS, touch: 'BUT-07', rsi: 'BUT-13', turn: 'BUT-16', tag: but, lines: ['Z-BUT-07', 'Z-BUT-09'] },
  { code: 'CRB', check: checkCrbCandidate, points: CRB_PTS, touch: 'CRB-04', rsi: 'CRB-13', turn: 'CRB-16', tag: crb, lines: ['Z-CRB-06', 'Z-CRB-08'] },
] as const;

const plainRows = (points: number[]) => harmonic(points, LONG);
const noisy = (points: number[]) => chop(harmonic(points), SHORT.d! - 5, SHORT.d! - 1);

/** Tiefere Reihe ohne Umkehrkerze; mit `idx` ein Engulf in Kaufrichtung am Preis von D in der Formationskerze `idx` */
function lowerOf(tf: Tf, price: number, idx: number | null, at: At = SHORT): { frames: Frames; lower: Frame } {
  const { lower } = LADDER.find((x) => x.tf === tf)!;
  const per = STEP[tf] / STEP[lower];
  const rows: Row[] = Array.from({ length: (at.d! + 8) * per }, () => plain(price + 1, price + 1));
  if (idx !== null) {
    rows[idx * per] = [price + 0.5, price + 0.6, price - 0.1, price];
    rows[idx * per + 1] = [price, price + 1.2, price - 0.1, price + 1.1];
  }
  return { frames: { [lower]: rows }, lower };
}

/** Volumenstarke Kerze gegen den Kauf in Zeile `k`, ohne das D-Level zu berühren */
function withWide(base: Row[], k: number): Row[] {
  const [, h, l] = base[k];
  const top = h + 8 * (h - l);
  const out = base.map((r) => [...r] as Row);
  out[k] = [top, top + 0.1, l, l + 0.01];
  return out;
}

const trade = (c: Candidate) => [c.trade!.entry, c.trade!.entryIdx];

for (const f of FORMS) {
  const D = f.points[4];
  const A = f.points[1];

  test.describe(`${f.code}: Einstieg (SIG-05)`, () => {
    f.tag(`${f.code}: Spread der Berührungskerze über dem Risiko (1216-A14.2 = B): kein Einstieg an der Berührung, im Aufbau; die Umkehrkerze öffnet den Handel`, () => {
      const rows = plainRows(f.points);
      const direct = runIn(f.check, rows, AT, 'H4', lowerOf('H4', D, null, AT).frames);
      expect(trade(direct)).toEqual([rows[AT.d!][2], AT.d]);
      const spread = { idx: AT.d!, value: (direct.trade!.stop! - direct.trade!.entry!) * 1.5 * (direct.side === 'buy' ? -1 : 1) };
      const waiting = runIn(f.check, rows, AT, 'H4', lowerOf('H4', D, null, AT).frames, true, undefined, spread);
      expect([waiting.verdict, waiting.trade!.entry, waiting.trade!.reason.entry]).toEqual(['forming', null, 'spread.wait']);
      const entered = runIn(f.check, rows, AT, 'H4', lowerOf('H4', D, AT.d!, AT).frames, true, undefined, spread);
      expect([entered.verdict, entered.trade!.blocked, entered.trade!.entryIdx]).toEqual(['valid', undefined, AT.d]);
      expect(entered.trade!.entry).not.toBe(rows[AT.d!][2]);
    });

    for (const { tf } of LADDER) {
      f.tag(`${f.code} ${tf}: RSI am D im Extrem → Einstieg an der Berührung, auch mit Umkehrkerze`, () => {
        const rows = plainRows(f.points);
        const c = runIn(f.check, rows, AT, tf, lowerOf(tf, D, AT.d!, AT).frames);
        expect(state(c, f.rsi)).toBe(M);
        expect(trade(c)).toEqual([rows[AT.d!][2], AT.d]);
      });

      f.tag(`${f.code} ${tf}: RSI nicht im Extrem → Einstieg am Schluss der Umkehrkerze, Stop 1:1`, () => {
        const rows = noisy(f.points);
        for (const k of [SHORT.d!, SHORT.d! + 2]) {
          const c = runIn(f.check, rows, SHORT, tf, lowerOf(tf, D, k).frames);
          expect([state(c, f.rsi), state(c, f.turn)], `Kerze ${k}`).toEqual([N, M]);
          expect(trade(c), `Kerze ${k}`).toEqual([rows[k][3], k]);
          const tp1 = D + 0.382 * (A - D);
          expect(c.trade!.tp1AtEntry!).toBeCloseTo(tp1, 6);
          expect(c.trade!.stop!).toBeCloseTo(2 * rows[k][3] - tp1, 6);
          expect(c.drawings.find((d) => d.id === f.lines[1])!.anchors[0]).toEqual({ time: k * STEP[tf], price: rows[k][3] });
        }
      });

      f.tag(`${f.code} ${tf}: weder RSI-Extrem noch Umkehrkerze → kein Einstieg, im Aufbau`, () => {
        const c = runIn(f.check, noisy(f.points), SHORT, tf, lowerOf(tf, D, null).frames);
        expect([c.trade!.entry, c.trade!.stop, c.trade!.tp1]).toEqual([null, null, null]);
        expect(c.trade!.reason.entry).toBe(f.turn);
        expect([state(c, f.touch), state(c, f.turn), c.verdict]).toEqual([M, N, 'forming']);
        for (const id of f.lines) expect(c.drawings.map((d) => d.id)).not.toContain(id);
      });
    }

    f.tag(`${f.code}: ohne tiefere Zeiteinheit kein Einstieg ohne RSI-Extrem; Verkauf (Spiegel) steigt wie der Kauf ein`, () => {
      const none = runIn(f.check, noisy(f.points), SHORT, 'H4');
      expect([none.trade!.entry, state(none, f.turn)]).toEqual([null, U]);
      const rows = mirror(noisy(f.points));
      const frames = { H1: mirror(lowerOf('H4', D, SHORT.d! + 2).frames.H1!) };
      const c = runIn(f.check, rows, SHORT, 'H4', frames, false);
      expect(trade(c)).toEqual([rows[SHORT.d! + 2][3], SHORT.d! + 2]);
      expect(c.trade!.stop!).toBeGreaterThan(c.trade!.entry!);
    });

    f.tag(`${f.code}: liegt TP1 schon hinter dem Schluss der Umkehrkerze, gibt es keinen Handel`, () => {
      const rows = noisy(f.points).slice(0, SHORT.d! + 1);
      const far = D + 0.5 * (A - D);
      rows.push(plain(rows[SHORT.d!][3], far), plain(far, far));
      const c = runIn(f.check, rows, SHORT, 'H4', lowerOf('H4', D, SHORT.d! + 2).frames);
      expect(c.trade).toBeUndefined();
      expect(state(c, f.turn)).toBe(M);
    });
  });

  test.describe(`${f.code}: welche Umkehrkerze zählt`, () => {
    f.tag(`${f.code}: auch eine Umkehrkerze der Formations-Zeiteinheit gibt den Einstieg (wie AB=CD), in jeder Zeiteinheit`, () => {
      const rows = noisy(f.points).slice(0, SHORT.d! + 1);
      rows.push([D + 9, D + 9.1, D + 0.05, D + 0.1], [D + 0.1, D + 10, D + 0.05, D + 9.9]);
      for (const { tf } of LADDER) {
        const c = runIn(f.check, rows, SHORT, tf);
        expect([...trade(c), state(c, f.turn)], tf).toEqual([D + 9.9, SHORT.d! + 2, U]);
      }
    });
    f.tag(`${f.code}: reicht die tiefere Reihe nicht bis zur Berührung zurück, zählt auch keine spätere Umkehrkerze`, () => {
      const rows = noisy(f.points);
      const { frames } = lowerOf('H4', D, SHORT.d! + 2);
      const from = (SHORT.d! + 1) * 4;
      const ctx = new FormationContext('TEST', { H4: barsOf(rows, H4), H1: barsOf(frames.H1!.slice(from), H1, from * H1) }, { trend: FIXTURE_TREND });
      const point = (key: 'x' | 'a' | 'b' | 'c' | 'd', high: boolean) => ({ time: SHORT[key]! * H4, price: high ? rows[SHORT[key]!][1] : rows[SHORT[key]!][2] });
      const c = f.check(ctx, END, { tf: 'H4', x: point('x', false), a: point('a', true), b: point('b', false), c: point('c', true), d: point('d', false) });
      expect([c.trade!.entry, state(c, f.turn)]).toEqual([null, U]);
    });
  });

  test.describe(`${f.code}: SIG-38`, () => {
    const wait = { entry: SIG38_WAIT, stop: SIG38_WAIT, tp1: SIG38_WAIT };
    for (const { tf } of LADDER) {
      // 1216-A14.1.2: die Sperre an der Berührung macht die Formation nicht ungültig und lässt sie nicht ohne Einstieg gültig: sie wartet auf die Umkehrkerze
      f.tag(`${f.code} ${tf}: volumenstarke Kerze gegen den Kauf vor der Berührung → kein Einstieg an der Berührung, Einstieg am Schluss der Umkehrkerze`, () => {
        const rows = withWide(plainRows(f.points), AT.d! - 1);
        const c = runIn(f.check, rows, AT, tf, lowerOf(tf, D, AT.d! + 2, AT).frames);
        expect(state(c, f.rsi)).toBe(M);
        expect(trade(c)).toEqual([rows[AT.d! + 2][3], AT.d! + 2]);
        expect(c.verdict).toBe('valid');
      });

      f.tag(`${f.code} ${tf}: volumenstarke Kerze gegen den Kauf vor der Berührung, keine Umkehrkerze → im Aufbau, Grund SIG-38`, () => {
        const c = runIn(f.check, withWide(plainRows(f.points), AT.d! - 1), AT, tf, lowerOf(tf, D, null, AT).frames);
        expect(state(c, f.rsi)).toBe(M);
        expect([c.trade!.entry, c.trade!.stop, c.trade!.tp1, c.trade!.reason]).toEqual([null, null, null, wait]);
        expect(c.verdict).toBe('forming');
        for (const id of f.lines) expect(c.drawings.map((d) => d.id)).not.toContain(id);
      });
    }

    f.tag(`${f.code}: Einstellung „an der Berührung“ wartet nach SIG-38 ebenso auf die Umkehrkerze (1216-A14.1.2.1)`, () => {
      const rules: FormationRules = { ...DEFAULT_FORMATION_RULES, harmonicEntry: 'touch' };
      const rows = withWide(plainRows(f.points), AT.d! - 1);
      const waiting = runIn(f.check, rows, AT, 'H4', lowerOf('H4', D, null, AT).frames, true, rules);
      expect([waiting.trade!.entry, waiting.trade!.reason, waiting.verdict]).toEqual([null, wait, 'forming']);
      const entered = runIn(f.check, rows, AT, 'H4', lowerOf('H4', D, AT.d! + 2, AT).frames, true, rules);
      expect(trade(entered)).toEqual([rows[AT.d! + 2][3], AT.d! + 2]);
    });

    f.tag(`${f.code}: Einstellung „nur RSI“ kennt keine Umkehrkerze: nach SIG-38 kein Einstieg`, () => {
      const rules: FormationRules = { ...DEFAULT_FORMATION_RULES, harmonicEntry: 'rsi' };
      const c = runIn(f.check, withWide(plainRows(f.points), AT.d! - 1), AT, 'H4', lowerOf('H4', D, AT.d! + 2, AT).frames, true, rules);
      expect([c.trade!.entry, c.trade!.reason]).toEqual([null, { entry: 'SIG-38', stop: 'SIG-38', tp1: 'SIG-38' }]);
    });

    f.tag(`${f.code}: der Umkehrweg liest SIG-38 nicht (wie ABCD-27)`, () => {
      const rows = withWide(noisy(f.points), SHORT.d! - 1);
      const c = runIn(f.check, rows, SHORT, 'H4', lowerOf('H4', D, SHORT.d! + 2).frames);
      expect(state(c, f.rsi)).toBe(N);
      expect(trade(c)).toEqual([rows[SHORT.d! + 2][3], SHORT.d! + 2]);
    });
  });

  test.describe(`${f.code}: spätere Kerzen ändern den Einstieg nicht`, () => {
    /** die Suche zu jedem Schluss ab der Berührung */
    const searched = (tf: Tf, rows: Row[], frames: Frames, at: At) => {
      const ctx = contextOf(tf, rows, frames);
      return rows.slice(at.d!).map((_, i) => scanFormations(ctx, (at.d! + i + 1) * TIMEFRAME_SEC[tf], [f.code]).find((h) => h.form === f.code)!.candidate);
    };
    const longer = (rows: Row[]) => [...rows, plain(rows[rows.length - 1][3], D + 4), plain(D + 4, D + 5), plain(D + 5, D + 5)];
    for (const { tf } of LADDER) {
      f.tag(`${f.code} ${tf}: Einstieg an der Berührung bleibt`, () => {
        for (const [i, c] of searched(tf, longer(plainRows(f.points)), {}, AT).entries()) expect(c.trade!.entryIdx, `Schluss ${i}`).toBe(AT.d);
      });
      f.tag(`${f.code} ${tf}: bis zur Umkehrkerze kein Einstieg, danach derselbe`, () => {
        const rows = longer(noisy(f.points));
        const list = searched(tf, rows, lowerOf(tf, D, SHORT.d! + 2).frames, SHORT);
        for (const [i, c] of list.entries()) expect(c.trade?.entryIdx, `Schluss ${i}`).toBe(i < 2 ? undefined : SHORT.d! + 2);
      });
    }
  });
}

test.describe('1 Pip Toleranz der Pflicht-Level, keine bei den Ausschlüssen', () => {
  const butAt = (p: Partial<Record<1 | 2 | 3 | 4, number>>) => BUT_PTS.map((v, i) => p[i as 1] ?? v);
  const crbAt = (p: Partial<Record<1 | 2 | 3 | 4, number>>) => CRB_PTS.map((v, i) => p[i as 1] ?? v);
  /** Bedingung, Punkte 0.005 vor dem Level (innerhalb 1 Pip), Punkte 0.02 davor */
  const TOUCH: [Check, string, number[], number[]][] = [
    [checkButCandidate, 'BUT-02', butAt({ 2: 106.425 }), butAt({ 2: 106.44 })],
    [checkButCandidate, 'BUT-04', butAt({ 3: 115.163 }), butAt({ 3: 115.148 })],
    [checkButCandidate, 'BUT-07', butAt({ 4: 91.845 }), butAt({ 4: 91.86 })],
    [checkCrbCandidate, 'CRB-02', crbAt({ 3: 118.871 }), crbAt({ 3: 118.856 })],
    [checkCrbCandidate, 'CRB-04', crbAt({ 4: 81.465 }), crbAt({ 4: 81.48 })],
    [checkCrbCandidate, 'CRB-06', crbAt({ 2: 118.545 }), crbAt({ 2: 118.56 })],
    [checkCrbCandidate, 'CRB-08', crbAt({ 2: 103.425 }), crbAt({ 2: 103.44 })],
  ];
  /** Ausschluss, Punkte 0.005 vor der Grenze */
  const EXCLUDE: [Check, string, number[]][] = [
    [checkButCandidate, 'BUT-03', butAt({ 2: 103.425 })],
    [checkButCandidate, 'BUT-05', butAt({ 3: 127.259 })],
    [checkCrbCandidate, 'CRB-03', crbAt({ 3: 127.943 })],
    [checkCrbCandidate, 'CRB-07', crbAt({ 2: 106.425 })],
    [checkCrbCandidate, 'CRB-09', crbAt({ 2: 100.005 })],
  ];
  const tagOf = (id: string) => (id.startsWith('BUT') ? but : crb);

  for (const [check, id, near, far] of TOUCH) {
    tagOf(id)(`${id}: 1 Pip davor ☑, weiter weg ☐, in jeder Zeiteinheit`, () => {
      for (const { tf } of LADDER) {
        const at = (p: number[]) => state(runIn(check, harmonic(p, LONG), AT, tf), id);
        expect([at(near), at(far)], tf).toEqual([M, N]);
      }
    });
  }
  for (const [check, id, near] of EXCLUDE) {
    tagOf(id)(`${id}: 1 Pip vor der Grenze kein Ausschluss, in jeder Zeiteinheit`, () => {
      for (const { tf } of LADDER) expect(state(runIn(check, harmonic(near, LONG), AT, tf), id), tf).toBe(N);
    });
  }
  but('D 1 Pip vor 1.272: Einstieg an dieser Berührung', () => {
    const rows = harmonic(butAt({ 4: 91.845 }), LONG);
    expect(trade(runIn(checkButCandidate, rows, AT, 'H4'))).toEqual([91.845, AT.d]);
  });
});

test.describe('A16.2 und A20.1: Zeiteinheiten', () => {
  const UP = zig([100, 120, 110, 140, 125, 160], 8, 3);
  but('BUT-15 in D1 liest die W1: mit dem Trade ☑, dagegen ☐, ohne W1 nicht messbar', () => {
    const run = (others: Frames) => state(runIn(checkButCandidate, plainRows(BUT_PTS), AT, 'D1', others), 'BUT-15');
    expect([run({ W1: UP }), run({ W1: mirror(UP) }), run({})]).toEqual([M, N, U]);
  });
  but('BUT-15 unter D1 liest die nächsthöhere Zeiteinheit', () => {
    for (const [tf, higher] of [['H4', 'D1'], ['H1', 'H4'], ['M15', 'H1']] as const) {
      const run = (others: Frames) => state(runIn(checkButCandidate, plainRows(BUT_PTS), AT, tf, others), 'BUT-15');
      expect([run({ [higher]: UP }), run({ [higher]: mirror(UP) }), run({})], tf).toEqual([M, N, U]);
    }
  });
  crb('CRB-15 gilt ab H4: D1 und H4 ☑, H1 und M15 ☐', () => {
    for (const { tf } of LADDER) expect(state(runIn(checkCrbCandidate, plainRows(CRB_PTS), AT, tf), 'CRB-15'), tf).toBe(tf === 'D1' || tf === 'H4' ? M : N);
  });
});
