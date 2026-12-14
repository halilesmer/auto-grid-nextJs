/**
 * C-Bruch der Harmoniken (1213-A3, Annahme, Halil 2026-12-13): GAR-24, BAT-20, BUT-17, CRB-17 und CYP-17 (1214-A1) wie ABCD-26. Der Trendzug dreht nach C gegen das D-Bein,
 * die Bezugszone des Wechsels liegt an C oder jenseits davon, und das vor dem Einstieg (ohne Einstieg: jederzeit nach C). Dann ist die Formation ungültig.
 * Anlass: USOUSD M15, Butterfly „gültig“, obwohl der Kurs nach C unter X fiel, über C stieg und erst danach das D bildete.
 * Reihen von Hand (e2e/fixtures/formation-rows.ts): nach C ein Tief L jenseits von X (Trend dreht in Richtung D), ein Hoch H über C (Trend dreht zurück,
 * Bezug C), dann das äußerste D.
 */
import { expect, test } from '@playwright/test';
import { analyzeBut, checkButCandidate } from '../../src/lib/formation/butChecks';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { checkGarCandidate } from '../../src/lib/formation/garChecks';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { checkCypCandidate } from '../../src/lib/formation/cypChecks';
import type { Candidate } from '../../src/lib/formation/types';
import { M, N, atOf, ctxOf, harmonic, makeRun, state, type At } from '../fixtures/formation-harmonic';
import { END, mirror } from '../fixtures/formation-rows';

const but = (name: string, fn: () => void) => test(name, { tag: '@FRM-13' }, fn);
const crb = (name: string, fn: () => void) => test(name, { tag: '@FRM-14' }, fn);
const garBat = (name: string, fn: () => void) => test(name, { tag: '@FRM-07' }, fn);
const cyp = (name: string, fn: () => void) => test(name, { tag: '@FRM-12' }, fn);

/** Punkte X, A, B, C mit eigenem D: D liegt `dLegs` Kerzen nach C */
const atFor = (legs: number[], dLegs: number): At => ({ ...atOf(legs), d: atOf(legs).c + dLegs });

// Butterfly: X 100, A 130, B 106 (0,8), C 120,16; L 98 unter X, H 125 über C, D 91,8 (1,2733)
const LEGS = [10, 30, 6, 6, 6, 6];
const AT = atFor(LEGS, 18);
const BUT_BREAK = harmonic([100, 130, 106, 120.16, 98, 125, 91.8], LEGS);
/** wie oben, H 118 bleibt unter C: kein Bruch */
const BUT_HOLD = harmonic([100, 130, 106, 120.16, 98, 118, 91.8], LEGS);
/** Einstieg an der Berührung von D 91,8 (langer, gleichmäßiger Zug C → D, RSI im Extrem), danach H 125 über C und ein neues Tief 90 */
const ENTRY_LEGS = [10, 30, 6, 40, 6, 6];
const BUT_AFTER_ENTRY = harmonic([100, 130, 106, 120.16, 91.8, 125, 90], ENTRY_LEGS);

// Crab: B 112 (0,6), C 123,68; L 98, H 127 über C, D 81,4 (1,62)
const CRB_LEGS = [10, 30, 6, 10, 10, 6];
const CRB_BREAK = harmonic([100, 130, 112, 123.68, 98, 127, 81.4], CRB_LEGS);
// Gartley und Bat: L 108 jenseits von B, H 125 über C, D am D-Level
const GB_LEGS = [10, 30, 6, 10, 10, 6];
const GAR_BREAK = harmonic([100, 130, 111.46, 120.73, 108, 125, 106.4], GB_LEGS);
const GAR_PLAIN = harmonic([100, 130, 111.46, 120.73, 106.4]);
const BAT_BREAK = harmonic([100, 130, 115, 122.5, 108, 125, 103.4], GB_LEGS);
const BAT_PLAIN = harmonic([100, 130, 115, 122.5, 103.4]);
// Cypher: X 100, A 130, B 115, C 139 (1.3); L 110 jenseits von B, H 148 über C (Trend dreht mit Bezug C), D 108,35 (0.786 von X → C)
const CYP_LEGS = [10, 4, 14, 10, 10, 6];
const CYP_BREAK = harmonic([100, 130, 115, 139, 110, 148, 108.35], CYP_LEGS);
const CYP_PLAIN_LEGS = [10, 4, 14, 8];
const CYP_PLAIN = harmonic([100, 130, 115, 139, 108.35], CYP_PLAIN_LEGS);

const verdictOf = (c: Candidate) => [c.verdict, c.invalidBy];

test.describe('Harmoniken: Trend bricht C vor dem Einstieg (1213-A3)', () => {
  but('BUT-17 ☑: Kurs unter X, dann über C, erst danach D: ungültig', () => {
    const c = makeRun(checkButCandidate)({ H4: BUT_BREAK }, AT);
    expect(state(c, 'BUT-17')).toBe(M);
    expect(verdictOf(c)).toEqual(['invalid', ['BUT-17']]);
  });

  but('BUT-17: Spiegelfall (Verkauf) wie der Kauf', () => {
    const c = makeRun(checkButCandidate)({ H4: mirror(BUT_BREAK) }, AT, { buy: false });
    expect([c.side, ...verdictOf(c)]).toEqual(['sell', 'invalid', ['BUT-17']]);
  });

  but('BUT-17 ☐: das Hoch nach C bleibt unter C', () => {
    expect(state(makeRun(checkButCandidate)({ H4: BUT_HOLD }, AT), 'BUT-17')).toBe(N);
  });

  but('BUT-17 ☐: ein Bruch von C nach dem Einstieg ist der Weg zum Ziel', () => {
    const c = makeRun(checkButCandidate)({ H4: BUT_AFTER_ENTRY }, atFor(ENTRY_LEGS, 40));
    expect(c.trade?.entry).toBe(91.8);
    expect([state(c, 'BUT-17'), c.verdict]).toEqual([N, 'valid']);
  });

  but('Suche: die Butterfly mit gebrochenem C (X 100, A 130, B 106, C 120,16) wird nicht mehr gezeigt', () => {
    const shown = analyzeBut(ctxOf({ H4: BUT_BREAK }), END).map((r) => r.candidate);
    for (const c of shown) expect(c.points.C?.price === 120.16 && c.points.X?.price === 100, JSON.stringify(c.points)).toBe(false);
  });

  crb('CRB-17 ☑: Kurs unter X, dann über C, erst danach D: ungültig', () => {
    const c = makeRun(checkCrbCandidate)({ H4: CRB_BREAK }, atFor(CRB_LEGS, 26));
    expect(state(c, 'CRB-17')).toBe(M);
    expect(c.invalidBy).toContain('CRB-17');
    expect(c.verdict).toBe('invalid');
  });

  garBat('GAR-24 ☑ nach Trendwechsel über C vor dem Einstieg, ☐ ohne Wechsel', () => {
    const broken = makeRun(checkGarCandidate)({ H4: GAR_BREAK }, atFor(GB_LEGS, 26));
    expect([state(broken, 'GAR-24'), broken.invalidBy?.includes('GAR-24')]).toEqual([M, true]);
    expect(state(makeRun(checkGarCandidate)({ H4: GAR_PLAIN }), 'GAR-24')).toBe(N);
  });

  garBat('BAT-20 ☑ nach Trendwechsel über C vor dem Einstieg, ☐ ohne Wechsel', () => {
    const broken = makeRun(checkBatCandidate)({ H4: BAT_BREAK }, atFor(GB_LEGS, 26));
    expect([state(broken, 'BAT-20'), broken.invalidBy?.includes('BAT-20')]).toEqual([M, true]);
    expect(state(makeRun(checkBatCandidate)({ H4: BAT_PLAIN }), 'BAT-20')).toBe(N);
  });

  cyp('CYP-17 ☑ nach Trendwechsel über C vor dem Einstieg, ☐ ohne Wechsel', () => {
    const broken = makeRun(checkCypCandidate)({ H4: CYP_BREAK }, atFor(CYP_LEGS, 26));
    expect([state(broken, 'CYP-17'), broken.invalidBy?.includes('CYP-17'), broken.verdict]).toEqual([M, true, 'invalid']);
    expect(state(makeRun(checkCypCandidate)({ H4: CYP_PLAIN }, atOf(CYP_PLAIN_LEGS)), 'CYP-17')).toBe(N);
  });
});
