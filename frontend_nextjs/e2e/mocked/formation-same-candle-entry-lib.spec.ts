/**
 * Gleiche Kerze: Ende und neuer Einstieg (Entscheidung 1202-A3.2.3 = B, Halil 2026-12-03: „B: yeni giriş öne“). Endet der Handel mit Vorrang in der
 * letzten Kerze und geht in derselben Kerze ein Handel derselben Formation (gleiche Prüffunktion, gleiche Zeiteinheit) auf der besten Basis ein, zeigt die
 * Suche den neuen Einstieg. Das Ende des alten Handels steht im Formationsverlauf (Handelsbuch, Aufzeichnung beim Worker).
 *
 * Vorher hielt der Vorrang (1120-A42.1: das Ende zeigt sich einmal) die Kerze; der neue Handel war zum Schluss seiner Einstiegskerze nicht gezeigt und blieb
 * nach Regel B (1122-A3.2) für immer verborgen. Seit 1202-A3.1 (die Suche zeigt die aktuelle Formation) und dem Verlauf (1202-A3) hat das Ende seinen Platz dort.
 *
 * Fälle (Kerzen ab 0, gemessen mit dem Code vor 1202-A3.2.3):
 * - fib-levelprice-h1-01 (GER40 H1, Gartley, Trend der Fixture): der Verkauf mit Einstieg in Kerze 303 (X 12-01 10:00) endet in Kerze 334 (12-03 21:00)
 *   am Einstieg (breakeven). In derselben Kerze geht der Verkauf der Basis X 12-03 14:00 bei 23783.13 ein. Vorher: Kerze 334 zeigte das Ende, Kerze 335
 *   eine Kauf-Basis ohne Einstieg.
 * - bat-sell-h4-01 (EURJPY H4, Cypher): der Verkauf mit Einstieg in Kerze 267 endet in Kerze 279 (12-04 12:00) mit TP1 und TP2. In derselben Kerze geht
 *   der Kauf der Basis X 12-01 12:00 bei 180.4097 ein. Vorher: nie gezeigt.
 * - Synthetische Reihe (`zig`, Gartley): der Kauf mit Einstieg in Kerze 23 endet in Kerze 33; in Kerze 33 geht ein Verkauf ein (Anstieg über 10 Kerzen, damit SIG-38 nicht greift).
 * Ohne neuen Einstieg in der Endkerze bleibt alles wie bisher: das Ende zeigt sich einmal (formation-ended-trade-drop-lib.spec.ts).
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeCyp } from '../../src/lib/formation/cypChecks';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import { shownTrades, toRecord } from '../../src/lib/formation/history';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';
import { H4, barsOf, zig } from '../fixtures/formation-rows';
import { remeasureAtVanish, replacedInSameCandle, vanishVerdict } from '../fixtures/formation-vanish';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const frm = (title: string, fn: () => void) => test(title, { tag: '@FRM-07' }, fn);
const DUR = { H1: 3600, H4: 14400 } as const;
const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 16);
const load = (name: string) => named(`e2e/fixtures/formation/${name}.json`, parseFixture(JSON.parse(readFileSync(`e2e/fixtures/formation/${name}.json`, 'utf-8'))));
type Analyze = (ctx: FormationContext, t: number) => { tf: string; candidate: Candidate }[];

/** Gezeigter Kandidat zum Schluss der Kerze `idx` (nur Kerzen bis dahin, wie die Golden-Läufe) */
function shownAfter(analyze: Analyze, fx: { symbol: string; timeframe: string; bars: FormationBar[] }, idx: number, trend = trendOf(fx.bars)): Candidate {
  const bars = fx.bars.slice(0, idx + 1);
  const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: bars } as ContextInput, { trend });
  return analyze(ctx, bars[idx].time + DUR[fx.timeframe as 'H1' | 'H4']).find((a) => a.tf === fx.timeframe)!.candidate;
}
/** Seite, Punkte X bis C (Zeit), Einstiegskerze, Stand, Endkerze */
const view = (c: Candidate) => ({
  side: c.side,
  points: (['X', 'A', 'B', 'C'] as const).map((k) => (c.points[k] ? iso(c.points[k].time) : null)),
  entryIdx: c.trade?.entryIdx ?? null,
  status: c.trade?.status?.kind ?? null,
  end: c.trade?.status?.endIdx ?? null,
});

test.describe('Suche: endet ein Handel in der letzten Kerze und geht dort ein neuer ein, zeigt sie den neuen (1202-A3.2.3)', () => {
  frm('fib-levelprice-h1-01, Gartley: Kerze 334 zeigt den neuen Verkauf, Kerze 335 zeigt ihn offen', () => {
    const fx = load('fib-levelprice-h1-01');
    // Vorbedingung: in Kerze 333 läuft der Verkauf von Kerze 303
    expect(view(shownAfter(analyzeGar, fx, 333))).toEqual({
      side: 'sell',
      points: ['2025-12-01T10:00', '2025-12-01T14:00', '2025-12-01T20:00', '2025-12-01T22:00'],
      entryIdx: 303,
      status: 'tp1',
      end: null,
    });
    const next = { side: 'sell', points: ['2025-12-03T14:00', '2025-12-03T16:00', '2025-12-03T17:00', '2025-12-03T18:00'], entryIdx: 334, status: 'open', end: null };
    const at334 = shownAfter(analyzeGar, fx, 334);
    expect(view(at334)).toEqual(next);
    expect(at334.trade!.entry).toBeCloseTo(23783.132, 3);
    expect(view(shownAfter(analyzeGar, fx, 335))).toEqual(next);
  });

  frm('bat-sell-h4-01, Cypher: Kerze 279 zeigt den neuen Kauf, ab Kerze 280 offen', () => {
    const fx = load('bat-sell-h4-01');
    expect(view(shownAfter(analyzeCyp, fx, 278))).toMatchObject({ side: 'sell', entryIdx: 267, status: 'tp1', end: null });
    const next = { side: 'buy', points: ['2025-12-01T12:00', '2025-12-02T12:00', '2025-12-02T16:00', '2025-12-03T12:00'], entryIdx: 279, status: 'open', end: null };
    const at279 = shownAfter(analyzeCyp, fx, 279);
    expect(view(at279)).toEqual(next);
    expect(at279.trade!.entry).toBeCloseTo(180.4097, 4);
    for (const i of [280, 281, 282]) expect(view(shownAfter(analyzeCyp, fx, i)), `Kerze ${i}`).toEqual(next);
  });

  // Synthetisch: Gartley-Kauf X 100, A 114.82, B 86.06, C 94.15, D 69.79; danach Anstieg bis 104.75 (TP des Kaufs) und ein Verkauf auf der nächsten Basis.
  // Der Anstieg läuft über 10 Kerzen: mit 4 Kerzen wäre die Kerze vor dem Verkauf volumenstark gegen ihn und SIG-38 (1209-E-6) würde den Einstieg verhindern;
  // dieser Test misst den Wechsel in derselben Kerze, nicht SIG-38 (formation-gar-a9-lib.spec.ts)
  const ZIG = zig([100, 114.82, 86.06, 94.15, 69.79, 104.75, 73.95, 87.69], [4, 3, 8, 8, 10, 4, 6], 6);
  const zigFx = { symbol: 'TEST', timeframe: 'H4', bars: barsOf(ZIG, H4) };
  frm('Synthetisch (zig), Gartley: der Kauf endet in Kerze 33, der Verkauf aus Kerze 33 ist gezeigt und bleibt gezeigt', () => {
    const before = view(shownAfter(analyzeGar, zigFx, 32, FIXTURE_TREND));
    expect(before).toMatchObject({ side: 'buy', entryIdx: 23, end: null });
    const at33 = view(shownAfter(analyzeGar, zigFx, 33, FIXTURE_TREND));
    expect(at33).toMatchObject({ side: 'sell', entryIdx: 33, status: 'open', end: null });
    const at34 = view(shownAfter(analyzeGar, zigFx, 34, FIXTURE_TREND));
    expect(at34.entryIdx, 'der neue Handel ist beim Einstieg gezeigt, also nicht verborgen (Regel B)').toBe(33);
    expect(at34.points).toEqual(at33.points);
  });

  frm('Formationsverlauf: das Ende des alten Handels und der neue Handel stehen beide im Verlauf (fib-levelprice-h1-01, Gartley)', () => {
    const fx = load('fib-levelprice-h1-01');
    const ctx = new FormationContext(fx.symbol, { H1: fx.bars } as ContextInput, { trend: trendOf(fx.bars) });
    const to = fx.bars[335].time + DUR.H1;
    const gar = shownTrades(ctx, fx.bars[300].time, to).filter((t) => t.form === 'GAR' && t.tf === 'H1');
    const byEntry = (idx: number) => gar.find((t) => t.entryTime === fx.bars[idx].time);
    // alter Handel: zum Schluss seiner Einstiegskerze gezeigt, im Stand zu `to` am Einstieg beendet, Ende in Kerze 334
    const old = byEntry(303);
    expect(old, 'alter Verkauf (Einstieg Kerze 303) im Verlauf').toBeDefined();
    const oldRec = toRecord(old!, fx.symbol, fx.bars)!;
    expect(oldRec.status).toBe('breakeven');
    expect(oldRec.end_time).toBe(fx.bars[334].time);
    // neuer Handel: zum Schluss der Kerze 334 gezeigt, also im Verlauf; offen
    const fresh = byEntry(334);
    expect(fresh, 'neuer Verkauf (Einstieg Kerze 334) im Verlauf').toBeDefined();
    expect(fresh!.candidate.side).toBe('sell');
    expect(toRecord(fresh!, fx.symbol, fx.bars)!.status).toBe('open');
  });
  frm('Verlaufsscan (FRM-39): der alte Handel fällt in Kerze 334 weg, weil dort ein neuer einging; das ist kein `candidateVanished` (fib-levelprice-h1-01)', () => {
    const fx = load('fib-levelprice-h1-01');
    const ctx = new FormationContext(fx.symbol, { H1: fx.bars } as ContextInput, { trend: trendOf(fx.bars) });
    const p = shownAfter(analyzeGar, fx, 333).points;
    const trade = { tf: 'H1' as const, form: 'GAR' as const, points: { X: p.X!, A: p.A!, B: p.B!, C: p.C! } };
    const hitsAt = (t: number) => analyzeGar(ctx, t).map((a) => ({ form: 'GAR', tf: a.tf, candidate: a.candidate }));
    const t334 = fx.bars[334].time + DUR.H1;
    const r = remeasureAtVanish(ctx, t334, trade);
    expect(r).toEqual({ state: 'breakeven', finished: false, endTime: fx.bars[334].time });
    expect(replacedInSameCandle(ctx, t334, trade, r, hitsAt(t334))).toBe(true);
    expect(vanishVerdict(false, r, true)).toBe('replaced');
    // Gegenprobe: ohne neuen Einstieg der gleichen Formation bleibt das Verschwinden ein Verstoß
    expect(replacedInSameCandle(ctx, t334, trade, r, [])).toBe(false);
    expect(replacedInSameCandle(ctx, t334, { tf: 'H1', form: 'BAT' }, r, hitsAt(t334))).toBe(false);
    expect(vanishVerdict(false, r, false)).toBe('violation');
    // eine Kerze früher läuft der Handel noch: kein Ersatz
    const t333 = fx.bars[333].time + DUR.H1;
    const r333 = remeasureAtVanish(ctx, t333, trade);
    expect(r333.endTime).toBeNull();
    expect(replacedInSameCandle(ctx, t333, trade, r333, hitsAt(t333))).toBe(false);
  });
});
