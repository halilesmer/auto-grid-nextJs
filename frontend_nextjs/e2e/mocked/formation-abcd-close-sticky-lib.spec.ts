/**
 * AB=CD: ABCD-22 bleibt ☑ (1130-A1.5). Ein Schluss jenseits der Zone am D ist ein Schlussstopp: die Zone ist gebrochen, später gilt „hier war ein AB=CD“ nicht mehr.
 * Bisher maß `evaluateFull` die Regel jede Kerze neu am heutigen D und an den heutigen Zonen; 50 Fälle im H1-Jahr (XAUUSD 30, EURUSD 20) fielen aus der Liste.
 * Echte H1-Kerzen (long-leg-*-h1.json, Zeiten UTC), H4 und D1 daraus gebildet, DEFAULT_TREND_SETTINGS, nur der H1-Kandidat.
 * M2: das D bleibt, die Zone fällt aus der Liste (XAUUSD 12. Jan, EURUSD 9. März). M1: das D rückt, der Schluss liegt vor dem neuen D (EURUSD 17. Feb, XAUUSD 28. Apr).
 * Kein Blick in die Zukunft (1213-A5.1): der Merkzettel des Kontexts darf einen Schluss, den eine spätere Suche fand, einer früheren nicht zeigen.
 * FRM-05 AB=CD Prüfungen
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { analyzeAbcd, closedBeyondEarlier } from '../../src/lib/formation/abcdChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { historyTrades } from '../../src/lib/formation/history';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { buildEnv } from '../../src/lib/formation/reasons';
import { DEFAULT_FORMATION_RULES, type FormationRules } from '../../src/lib/formation/rules';
import { clearShownMemo } from '../../src/lib/formation/shownTrade';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';
import * as X from '../fixtures/abcd-extended-rows';
import { H4, barsOf, walk, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const frm = (title: string, fn: () => void) => test(title, { tag: '@FRM-05' }, fn);
const iso = (s: string) => Date.parse(`${s}Z`) / 1000;

function ctxOf(sym: 'xauusd' | 'eurusd'): FormationContext {
  const raw = JSON.parse(readFileSync(`e2e/fixtures/long-leg-${sym}-h1.json`, 'utf-8')) as number[][];
  const bars: FormationBar[] = raw.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
  const agg = (sec: number) => {
    const out: FormationBar[] = [];
    for (const b of bars) {
      const t = b.time - (b.time % sec);
      const l = out[out.length - 1];
      if (l && l.time === t) Object.assign(l, { high: Math.max(l.high, b.high), low: Math.min(l.low, b.low), close: b.close });
      else out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close });
    }
    return out;
  };
  return new FormationContext(sym.toUpperCase(), { H1: { bars, missing: [] }, H4: { bars: agg(4 * 3600), missing: [] }, D1: { bars: agg(86400), missing: [] } }, { trend: DEFAULT_TREND_SETTINGS });
}
const xau = ctxOf('xauusd');
const eur = ctxOf('eurusd');

/** H1-Kandidat zum Schluss der Kerze `close` (Schlusszeit) mit Anfang A */
function candidateAt(ctx: FormationContext, a: string, close: string): Candidate {
  // die Suche läuft Kerze für Kerze (Vorrang, Speicher je Kontext), wie im Chart
  const to = iso(close);
  let found: Candidate | undefined;
  for (let t = to - 36 * 3600; t <= to; t += 3600) {
    const c = analyzeAbcd(ctx, t).find((x) => x.tf === 'H1' && x.candidate.points.A?.time === iso(a))?.candidate;
    if (t === to) found = c;
  }
  expect(found, `Kandidat A ${a} fehlt um ${close}`).toBeTruthy();
  return found!;
}
const state22 = (c: Candidate) => c.checks.find((x) => x.id === 'ABCD-22')?.state;

test.describe('AB=CD: ABCD-22 bleibt ☑ (1130-A1.5)', () => {
  frm('M2 XAUUSD Verkauf (A 2. Jan 20:00): ☑ um 13:00 am 12. Jan, die Zone fällt um 14:00 aus der Liste, ☑ bleibt', () => {
    expect(state22(candidateAt(xau, '2026-01-02T20:00', '2026-01-12T13:00'))).toBe('met');
    for (const h of ['14:00', '15:00']) {
      const c = candidateAt(xau, '2026-01-02T20:00', `2026-01-12T${h}`);
      expect(state22(c), h).toBe('met');
      expect(c.invalidBy ?? [], h).toContain('ABCD-22');
    }
  });

  frm('M2 EURUSD Kauf (A 4. März 13:00): ☑ um 15:00 am 9. März, um 16:00 bleibt ☑', () => {
    expect(state22(candidateAt(eur, '2026-03-04T13:00', '2026-03-09T15:00'))).toBe('met');
    const c = candidateAt(eur, '2026-03-04T13:00', '2026-03-09T16:00');
    expect(state22(c)).toBe('met');
    expect(c.invalidBy ?? []).toContain('ABCD-22');
  });

  frm('M1 EURUSD Kauf (A 13. Feb 20:00): das D rückt auf 1,18376, der Schluss davor zählt: um 06:00 am 17. Feb ungültig durch ABCD-22', () => {
    expect(state22(candidateAt(eur, '2026-02-13T20:00', '2026-02-17T04:00'))).toBe('met');
    const c = candidateAt(eur, '2026-02-13T20:00', '2026-02-17T06:00');
    expect(state22(c)).toBe('met');
    expect(c.verdict).toBe('invalid');
    expect(c.invalidBy ?? []).toContain('ABCD-22');
  });

  frm('M1 XAUUSD Kauf (A 21. Apr 01:00): D 4555,69 → 4555,12, ABCD-22 bleibt ☑ statt ABCD-20 allein', () => {
    expect(state22(candidateAt(xau, '2026-04-21T01:00', '2026-04-28T15:00'))).toBe('met');
    const c = candidateAt(xau, '2026-04-21T01:00', '2026-04-28T16:00');
    expect(state22(c)).toBe('met');
    expect(c.invalidBy ?? []).toContain('ABCD-22');
  });
});

const D = DEFAULT_FORMATION_RULES;
const ON: FormationRules = { ...D, abcdExtended: true };
const rowsCtx = (rows: Row[], rules: FormationRules) => new FormationContext('TEST', { H4: barsOf(rows, H4) }, { trend: FIXTURE_TREND, entryRule: true, rules });
/** Zum Schluss der Kerze `idx` */
const closeAt = (idx: number) => (idx + 1) * H4;

/**
 * Ein Kontext sucht zuerst am Ende der Reihe (`late`), dann früher (`early`): gleich wie ein neuer Kontext, ganze Kandidaten mit Prüfungen.
 * `clearShownMemo`: sonst übernähme der neue Kontext die früheren Schlüsse des ersten (Merkzettel je Reihe, shownTrade.ts) und wäre nicht neu.
 */
function sameAsFresh(ctxOf: () => FormationContext, late: number, early: number): Candidate {
  clearShownMemo();
  const shared = ctxOf();
  analyzeAbcd(shared, late);
  clearShownMemo();
  const fresh = analyzeAbcd(ctxOf(), early);
  expect(analyzeAbcd(shared, early)).toEqual(fresh);
  return fresh[0].candidate;
}

/** A 100, B 130, C 109; D 142 auf gleichmäßigem Schenkel: Einstieg an Level 1, erst danach Schlüsse jenseits der Zone */
const TRADE: Row[] = [...zig([...X.VORLAUF, 142], 8, 0), ...walk(142, [138, 137, 143, 146])];

test.describe('AB=CD: ABCD-22 schaut nicht voraus (1213-A5.1)', () => {
  frm('Einstellung aus: nach einer Suche am Ende zeigt die frühere Kerze noch keinen Schluss jenseits der Zone', () => {
    const early = sameAsFresh(() => rowsCtx(TRADE, D), TRADE.length * H4, closeAt(65));
    expect(state22(early)).toBe('unmet');
    expect(early.verdict).toBe('valid');
  });

  test('Uzayan AB=CD (A), Stufe 1,618: ein späterer Schluss jenseits der Zone zählt früher nicht', { tag: ['@FRM-05', '@FRM-69'] }, () => {
    // Index 72 berührt 157,54 (Einstieg), Index 73 schließt mit 159,5 jenseits der Zone
    const rows = X.after([...X.TOUCH_1618, 159.5, 158]);
    const early = sameAsFresh(() => rowsCtx(rows, ON), rows.length * H4, closeAt(72));
    expect(early.checks.find((c) => c.id === 'ABCD-30')?.value).toBe(1.618);
    expect(state22(early)).toBe('unmet');
    expect(early.verdict).toBe('valid');
  });

  test('Verlauf: ein Handel, nach dessen Einstieg eine Kerze jenseits der Zone schloss, wird aufgezeichnet', { tag: ['@FRM-05', '@FRM-54'] }, () => {
    // die Suche läuft zuerst bis zum Ende, danach rechnet der Verlauf den Einstiegsschluss: der spätere Schluss darf ihn nicht „ungültig“ machen
    const recorded = historyTrades(rowsCtx(TRADE, D), 0, TRADE.length * H4, ['ABCD']);
    expect(recorded.map((r) => r.entry)).toEqual([139]);
  });

  frm('Grenze: der Merkzettel zählt nur Schlüsse vor der letzten Kerze (die letzte misst die Suche selbst)', () => {
    // Index 67 erreicht Level 1 (Schluss 138), Index 69 schließt mit 141 jenseits der Zone
    const rows = X.after([...X.UP, 138, 137, 141, 143]);
    const ctx = rowsCtx(rows, D);
    const bars = barsOf(rows, H4);
    const p = { a: { idx: X.A_IDX, price: bars[X.A_IDX].low }, b: { idx: X.B_IDX, price: bars[X.B_IDX].high }, c: { idx: X.C_IDX, price: bars[X.C_IDX].low } };
    const seenAt = (idx: number) => closedBeyondEarlier(buildEnv(ctx, closeAt(idx), 'H4')!, p, ctx);
    expect(seenAt(70)).toBe(true);
    expect([68, 69, 70].map(seenAt)).toEqual([false, false, true]);
  });

  frm('Echte H4-Kerzen (gar-buy-h4-03): die Suche am Ende ändert die frühere Kerze nicht', () => {
    const path = 'e2e/fixtures/formation/gar-buy-h4-03.json';
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const ctxOf = () => new FormationContext(fx.symbol, { H4: { bars: fx.bars, missing: [] } }, { trend: trendOf(fx.bars), entryRule: true });
    const early = sameAsFresh(ctxOf, fx.bars[fx.bars.length - 1].time + H4, 1766044800);
    expect(state22(early)).toBe('unmet');
  });
});
