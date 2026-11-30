/**
 * AB=CD: Einstiegsregel (1126-A20.2.1.2). Der Handel geht nur ein, wenn der Kandidat zum Schluss der Einstiegskerze gültig ist (kein `causesInvalid`).
 * RSI(7) am D im Extrem (ABCD-17 oder ABCD-18): Einstieg an Level 1. Sonst Einstieg am Schluss der Umkehrkerze (ABCD-20), Stop = Abstand Einstieg → TP1
 * gegen die Position. Ein Ausschluss vor der Umkehrkerze ist endgültig. Echte Kerzen (XAUUSD und EURUSD H1, H4 und D1 daraus gebaut).
 * Die Zeit ist die Öffnungszeit der Einstiegskerze (Brokerzeit).
 * FRM-05 AB=CD
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { analyzeAbcd } from '../../src/lib/formation/abcdChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { splitDaily } from '../../src/lib/formation/weekly';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';

const load = (name: string): FormationBar[] =>
  (JSON.parse(readFileSync(`e2e/fixtures/long-leg-${name}-h1.json`, 'utf-8')) as number[][]).map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
const agg = (bars: FormationBar[], sec: number): FormationBar[] => {
  const out: FormationBar[] = [];
  for (const b of bars) {
    const t = Math.floor(b.time / sec) * sec;
    const l = out[out.length - 1];
    if (l && l.time === t) {
      l.high = Math.max(l.high, b.high);
      l.low = Math.min(l.low, b.low);
      l.close = b.close;
    } else out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out;
};
/** Spiegel am Preis: Kaufen ↔ Verkaufen, RSI, Kerzengrößen und Engulf sind symmetrisch */
const mirror = (bars: FormationBar[], pivot: number): FormationBar[] => bars.map((b) => ({ time: b.time, open: pivot - b.open, high: pivot - b.low, low: pivot - b.high, close: pivot - b.close }));
const ctxOf = (symbol: string, h1: FormationBar[]) => {
  const d = splitDaily(agg(h1, 86400), []);
  return new FormationContext(symbol, { H1: { bars: h1, missing: [] }, H4: { bars: agg(h1, 14400), missing: [] }, D1: d.d1, W1: d.w1 }, { trend: DEFAULT_TREND_SETTINGS });
};
const XAU = load('xauusd');
const EUR = load('eurusd');
const shown = (ctx: FormationContext, iso: string): Candidate => analyzeAbcd(ctx, Date.parse(`${iso}:00Z`) / 1000).find((a) => a.tf === 'H1')!.candidate;
/** Zum Schluss der Kerze, die um `open` öffnet */
const closeOf = (ctx: FormationContext, open: string): Candidate => shown(ctx, new Date(Date.parse(`${open}:00Z`) + 3600_000).toISOString().slice(0, 16));
const state = (c: Candidate, id: string) => c.checks.find((x) => x.id === id)!.state;
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-05' }, fn);

const timeOf = (bars: FormationBar[], c: Candidate) => new Date(bars[c.trade!.entryIdx!].time * 1000).toISOString().slice(0, 16);
/** 1:1-Stop: Abstand Einstieg → Stop gleich Abstand Einstieg → TP1 (TP1 am Einstieg) */
const expectOneToOne = (c: Candidate) => {
  const t = c.trade!;
  expect(Math.abs(t.entry! - t.stop!)).toBeCloseTo(Math.abs(t.tp1AtEntry! - t.entry!), 6);
};

test.describe('AB=CD: Einstiegsregel (1126-A20.2.1.2)', () => {
  // Weg der Umkehrkerze: RSI(7) am D nicht im Extrem (ABCD-17, ABCD-18 ☐), ABCD-20 ☑ an der Kerze 16:00; Level 1 war früher erreicht
  frm('XAUUSD 2026-07-17 16:00 Kauf, Umkehrweg: Einstieg am Schluss der Umkehrkerze, Stop 1:1 zu TP1; davor im Aufbau ohne Handel', () => {
    const ctx = ctxOf('XAUUSD', XAU);
    const before = closeOf(ctx, '2026-07-17T15:00');
    expect(before.verdict).toBe('forming');
    expect(before.trade?.entry ?? null).toBeNull();
    const c = closeOf(ctx, '2026-07-17T16:00');
    expect(c.side).toBe('buy');
    expect(c.verdict).toBe('valid');
    expect(['ABCD-17', 'ABCD-18', 'ABCD-20'].map((id) => state(c, id))).toEqual(['unmet', 'unmet', 'met']);
    expect(timeOf(XAU, c)).toBe('2026-07-17T16:00');
    expect(c.trade!.entry).toBe(XAU[c.trade!.entryIdx!].close);
    expect(c.trade!.entry).toBeCloseTo(3997.47, 2);
    expect(c.trade!.stop).toBeCloseTo(3942.36, 2);
    expectOneToOne(c);
    expect(c.trade!.status?.kind).toBe('open');
    // TP1 wird später erreicht (der Stand folgt den Kerzen nach dem Einstieg)
    expect(closeOf(ctx, '2026-07-22T00:00').trade!.status?.kind).toBe('tp1');
  });

  frm('Spiegel: derselbe Umkehrweg als Verkauf (Preise gespiegelt)', () => {
    const ctx = ctxOf('XAUUSD', mirror(XAU, 10000));
    expect(closeOf(ctx, '2026-07-17T15:00').trade?.entry ?? null).toBeNull();
    const c = closeOf(ctx, '2026-07-17T16:00');
    expect(c.side).toBe('sell');
    expect(c.trade!.entry).toBeCloseTo(10000 - 3997.47, 2);
    expect(c.trade!.stop).toBeCloseTo(10000 - 3942.36, 2);
    expectOneToOne(c);
  });

  // Weg des RSI: ABCD-17 und ABCD-18 ☑ am D; Einstieg an Level 1 in der Kerze, die es erreicht
  frm('XAUUSD 2026-10-07 15:00 Kauf, RSI-Weg: Einstieg an Level 1', () => {
    const c = closeOf(ctxOf('XAUUSD', XAU), '2026-10-07T15:00');
    expect(c.side).toBe('buy');
    expect(c.verdict).toBe('valid');
    expect(['ABCD-17', 'ABCD-18'].map((id) => state(c, id))).toEqual(['met', 'met']);
    expect(c.trade!.entry).toBeCloseTo(4061.99, 2);
    expect(timeOf(XAU, c)).toBe('2026-10-07T15:00');
  });

  frm('XAUUSD 2026-10-09 07:00 Verkauf, RSI-Weg: Liste und Urteil bleiben am Einstieg, auch wenn ABCD-22 und ABCD-23 später greifen würden (1130-A1.1)', () => {
    const ctx = ctxOf('XAUUSD', XAU);
    const atEntry = closeOf(ctx, '2026-10-09T07:00');
    expect(atEntry.side).toBe('sell');
    expect(atEntry.verdict).toBe('valid');
    expect(atEntry.trade!.entry).toBeCloseTo(4186.73, 2);
    const later = closeOf(ctx, '2026-10-09T09:00');
    // Entscheidung 1130-A1.1: die ganze Liste friert am Einstieg ein (vorher: `invalid` durch ABCD-22 und ABCD-23)
    expect(later.verdict).toBe('valid');
    expect(later.invalidBy).toEqual(atEntry.invalidBy);
    expect(later.checks.map((c) => [c.id, c.state])).toEqual(atEntry.checks.map((c) => [c.id, c.state]));
    // der Handelsblock bleibt wie beim Einstieg
    expect([later.trade!.entry, later.trade!.stop, later.trade!.entryIdx]).toEqual([atEntry.trade!.entry, atEntry.trade!.stop, atEntry.trade!.entryIdx]);
  });

  frm('EURUSD 2026-06-01 16:00 Kauf, RSI-Weg: ABCD-17 und ABCD-18 bleiben wie am Einstieg, der Handel läuft bis TP1 und TP2', () => {
    const ctx = ctxOf('EURUSD', EUR);
    const c = closeOf(ctx, '2026-06-01T16:00');
    expect(c.side).toBe('buy');
    expect(r5(c.trade!.entry!)).toBe(1.16201);
    expect(['ABCD-17', 'ABCD-18'].map((id) => state(c, id))).toEqual(['met', 'met']);
    const end = closeOf(ctx, '2026-06-03T00:00');
    expect(end.trade!.status?.kind).toBe('tp12');
    expect(['ABCD-17', 'ABCD-18'].map((id) => state(end, id))).toEqual(['met', 'met']);
  });

  // 1130-A1.1: nach dem Einstieg friert die ganze Liste samt Urteil ein; die späteren Kerzen ändern nur den Handelsblock
  frm('EURUSD 2026-06-01 16:00 Kauf: am 3. Juni 12:00 ist das Urteil gültig und die Liste wie am Einstieg (vorher ungültig durch ABCD-19, ABCD-21, ABCD-22)', () => {
    const ctx = ctxOf('EURUSD', EUR);
    const atEntry = closeOf(ctx, '2026-06-01T16:00');
    const later = closeOf(ctx, '2026-06-03T12:00');
    expect(atEntry.verdict).toBe('valid');
    expect(later.verdict).toBe('valid');
    expect(later.invalidBy).toEqual([]);
    expect(later.checks.map((c) => [c.id, c.state, c.kind])).toEqual(atEntry.checks.map((c) => [c.id, c.state, c.kind]));
    expect(['ABCD-14', 'ABCD-15'].map((id) => state(later, id))).toEqual(['met', 'met']);
    expect(['ABCD-19', 'ABCD-21', 'ABCD-22'].map((id) => state(later, id))).toEqual(['unmet', 'unmet', 'unmet']);
    expect(later.trade!.status?.kind).toBe('tp12');
    // vor der Einstiegskerze gibt es noch keinen Einstieg
    expect(closeOf(ctx, '2026-06-01T15:00').trade?.entry ?? null).toBeNull();
  });

  // H4 aus UTC-Kovalen der H1-Kerzen (Brokerkerzen können am Tagesrand abweichen). Kein zweiter Umkehrweg in den echten Daten (1130-A1.6): dieser H4-Handel ist RSI-Weg.
  frm('XAUUSD 2026-03-18 16:00 H4 Kauf, RSI-Weg: Einstieg an Level 1, Stop 2·Einstieg − TP1, später ausgestoppt', () => {
    const ctx = ctxOf('XAUUSD', XAU);
    const h4 = (iso: string): Candidate => analyzeAbcd(ctx, Date.parse(`${iso}:00Z`) / 1000).find((a) => a.tf === 'H4')!.candidate;
    const c = h4('2026-03-18T20:00');
    expect(c.side).toBe('buy');
    expect(c.verdict).toBe('valid');
    expect(['ABCD-17', 'ABCD-18', 'ABCD-20'].map((id) => state(c, id))).toEqual(['met', 'met', 'unmet']);
    expect(timeOf(agg(XAU, 14400), c)).toBe('2026-03-18T16:00');
    expect(c.trade!.entry).toBeCloseTo(4816.24, 2);
    expect(c.trade!.entry).not.toBe(agg(XAU, 14400)[c.trade!.entryIdx!].close);
    expect(c.trade!.stop).toBeCloseTo(4654.88, 2);
    expect(c.trade!.status?.kind).toBe('open');
    expect(h4('2026-03-19T19:00').trade!.status?.kind).toBe('stopped');
  });

  // Der Kandidat ist am Schluss der Einstiegskerze ungültig: kein Handel (vorher ging der Handel an Level 1 ein und stand mit Urteil „ungültig“)
  frm('XAUUSD 2026-04-13 01:00 Kauf, RSI-Weg ungültig (ABCD-23): kein Handel', () => {
    const c = closeOf(ctxOf('XAUUSD', XAU), '2026-04-13T01:00');
    expect(c.side).toBe('buy');
    expect(c.verdict).toBe('invalid');
    expect(c.invalidBy).toContain('ABCD-23');
    expect(c.trade).toBeUndefined();
  });

  // Ein Ausschluss vor der Umkehrkerze ist endgültig (ABCD-22 nach D, XAUUSD 2026-09-16)
  frm('XAUUSD 2026-09-16 Verkauf, Umkehrweg: im Aufbau, bis ABCD-22 greift; dann ohne Handel', () => {
    const ctx = ctxOf('XAUUSD', XAU);
    for (const t of ['2026-09-16T06:00', '2026-09-16T08:00']) {
      const w = closeOf(ctx, t);
      expect(w.side).toBe('sell');
      expect(w.verdict).toBe('forming');
      expect(w.trade?.entry ?? null).toBeNull();
    }
    const dead = closeOf(ctx, '2026-09-16T09:00');
    expect(dead.verdict).toBe('invalid');
    expect(dead.invalidBy).toContain('ABCD-22');
    expect(dead.trade).toBeUndefined();
    expect(closeOf(ctx, '2026-09-16T12:00').trade).toBeUndefined();
  });
});
