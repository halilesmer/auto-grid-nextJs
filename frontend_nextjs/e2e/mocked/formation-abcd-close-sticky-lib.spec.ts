/**
 * AB=CD: ABCD-22 bleibt ☑ (1130-A1.5). Ein Schluss jenseits der Zone am D ist ein Schlussstopp: die Zone ist gebrochen, später gilt „hier war ein AB=CD“ nicht mehr.
 * Bisher maß `evaluateFull` die Regel jede Kerze neu am heutigen D und an den heutigen Zonen; 50 Fälle im H1-Jahr (XAUUSD 30, EURUSD 20) fielen aus der Liste.
 * Echte H1-Kerzen (long-leg-*-h1.json, Zeiten UTC), H4 und D1 daraus gebildet, DEFAULT_TREND_SETTINGS, nur der H1-Kandidat.
 * M2: das D bleibt, die Zone fällt aus der Liste (XAUUSD 12. Jan, EURUSD 9. März). M1: das D rückt, der Schluss liegt vor dem neuen D (EURUSD 17. Feb, XAUUSD 28. Apr).
 * FRM-05 AB=CD Prüfungen
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { analyzeAbcd } from '../../src/lib/formation/abcdChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';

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
