/**
 * Trendfortsetzung: Basis ohne messbares Ziel (Grund TDF-09) nach dem Ausbruch (1214-A14.3.1 = A, Halil 2026-12-16: „A: düşsün“).
 *
 * Befund (Messung über 110 Fixtures, 2026-12-15): eine Basis ohne messbares Ziel (Flagge oder Schale ohne Mast, Dreieck ohne Pause, Box ohne Höhe) hat keinen Handel,
 * blieb aber nach dem Ausbruch die aktuelle Formation (Median 5, höchstens 35 Kerzen) und verdeckte zum Schluss derselben Kerze Handel anderer Unterformen (Regel B: ein
 * Handel, der zum Schluss seiner Einstiegskerze nicht gezeigt war, bleibt verborgen).
 *
 * Regel wie bei „Ziel hinter dem Einstieg“ (1214-A2.1): die Basis zeigt sich einmal, zum Schluss der Bruchkerze; eine Kerze später ist sie kein Kandidat mehr. Bei gleicher
 * Zahl verletzter Bedingungen steht sie hinter den Basen mit Handel (`noTradeOf`).
 * - Sentetisch: Flagge ohne Mast (Reihe aus formation-tdf-target-side-lib.spec.ts), Bruchkerze 15 schließt bei 159.
 * - Echte Reihe tdf-flag-h4-02 (Verkauf), Kerze 174: die umgekehrte Schale (H1 169) bricht ohne Ziel aus; in derselben Kerze geht eine Verkaufsflagge ein
 *   (Einstieg 185,418, Ziel 183,904), die das Ziel in Kerze 177 erreicht. Vorher war die Schale bis Kerze 181 gezeigt und der Handel der Flagge nie.
 * FRM-11 Formationserkennung: Trendfortsetzung · FRM-54 Formationsverlauf (Handel am Kern)
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { clearShownMemo } from '../../src/lib/formation/shownTrade';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import { crvGate } from '../../src/lib/formation/trade';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, patched, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const tdf = (title: string, fn: () => void) => test(title, { tag: ['@FRM-11', '@FRM-54'] }, fn);

const ctxOf = (rows: Row[]) => new FormationContext('TEST', { H4: { bars: barsOf(rows, H4), missing: [] } }, { trend: FIXTURE_TREND });
const all = (a: { candidate: Candidate | null; forms: { candidate: Candidate | null }[] }) => [a.candidate, ...a.forms.map((f) => f.candidate)].filter((c): c is Candidate => !!c);

/** Flagge ohne Mast: H1 160, C1 146, F1 154, C2 141; Bruchkerze 15 schließt bei 159 (TP1 158,25 hinter dem Einstieg, kein TP2: kein messbares Ziel) */
const NO_MAST = (() => {
  const base = zig([160, 146, 154, 141, 170, 150], 4, 3);
  const o = base[15][0];
  return patched(base, 15, [o, 159.1, Math.min(o, 159) - 8, 159]);
})();

test.describe('TDF: Basis ohne messbares Ziel nach dem Ausbruch (1214-A14.3.1)', () => {
  for (const sell of [false, true]) {
    const side = sell ? 'Verkauf (Spiegel)' : 'Kauf';
    const series = sell ? mirror(NO_MAST) : NO_MAST;
    const entry = sell ? 41 : 159;
    const isFlag = (c: Candidate) => !!c.points.C1 && c.trade?.entry !== undefined && Math.abs(c.trade.entry! - entry) < 1e-9;

    tdf(`Flagge ohne Mast ${side}: zum Schluss der Bruchkerze gezeigt (Grund TDF-09), eine Kerze später kein Kandidat mehr`, () => {
      const at = analyzeTdf(ctxOf(series.slice(0, 16)), 16 * H4).find((x) => x.tf === 'H4')!;
      const flag = all(at).find(isFlag)!;
      expect(flag, 'Flagge zum Schluss der Bruchkerze').toBeTruthy();
      expect(flag.trade?.reason.tp1).toBe('TDF-09');
      expect(flag.trade?.entryIdx).toBeUndefined();
      const next = analyzeTdf(ctxOf(series.slice(0, 17)), 17 * H4).find((x) => x.tf === 'H4')!;
      expect(all(next).some(isFlag)).toBe(false);
    });
  }

  const path = 'e2e/fixtures/formation/tdf-flag-h4-02.json';
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const at = (k: number) => {
    const ctx = new FormationContext(fx.symbol, { H4: { bars: fx.bars.slice(0, k + 1), missing: [] } }, { trend: trendOf(fx.bars) });
    return analyzeTdf(ctx, fx.bars[k].time + H4).find((x) => x.tf === 'H4')!;
  };

  tdf('Echte Reihe tdf-flag-h4-02, Kerze 174: die Schale ohne Ziel steht hinter dem Handel der Verkaufsflagge derselben Kerze', () => {
    // die Schale ohne Ziel steht auch in ihrer Unterform hinter einer Schale mit Handel (`noTradeOf`); gezeigt wird die Flagge
    const shown = at(174).candidate!;
    expect(shown.side).toBe('sell');
    expect(shown.points.C1).toBeDefined();
    expect(shown.trade?.entryIdx).toBe(174);
    expect(shown.trade?.entry).toBeCloseTo(185.418, 6);
  });

  tdf('Echte Reihe tdf-flag-h4-02, Kerzen 175–177: der Handel der Verkaufsflagge bleibt gezeigt bis zum Ziel, die Schale ohne Ziel ist kein Kandidat mehr', () => {
    for (const k of [175, 176, 177]) {
      const a = at(k);
      expect(a.candidate?.trade?.entryIdx, `Kerze ${k}`).toBe(174);
      expect(a.candidate?.points.C1, `Kerze ${k}`).toBeDefined();
      // die Schale ohne Ziel (Einstieg = Schluss der Kerze 174, ohne Bruchpunkt B, weil sie keinen Handel hat)
      expect(all(a).some((c) => c.trade?.reason.tp1 === 'TDF-09' && c.trade.entry === fx.bars[174].close), `Kerze ${k}`).toBe(false);
    }
    expect(at(177).candidate?.trade?.status?.kind).toBe('target');
  });

  tdf('Echte Reihe tdf-flag-h4-02, Kerze 174: Ablesungen ohne CRV-Sperre bleiben nicht im Merkzettel (gleiches Ergebnis wie ein frischer Lauf, unabhängig von der Dateireihenfolge)', () => {
    const shape = (c: Candidate | null) => ({ side: c?.side, entryIdx: c?.trade?.entryIdx, entry: c?.trade?.entry, hasC1: !!c?.points.C1 });
    try {
      clearShownMemo();
      const fresh = shape(at(174).candidate);
      expect(fresh.side, 'frischer Lauf mit Sperre').toBe('sell');
      clearShownMemo();
      crvGate.on = false;
      at(174); // schreibt den Merkzettel ohne Sperre (wie formation-tdf-goal-lib.spec.ts)
      crvGate.on = true;
      expect(shape(at(174).candidate), 'neuer Kontext mit Sperre nach einem Lauf ohne Sperre').toEqual(fresh);
    } finally {
      crvGate.on = true;
      clearShownMemo();
    }
  });
});
