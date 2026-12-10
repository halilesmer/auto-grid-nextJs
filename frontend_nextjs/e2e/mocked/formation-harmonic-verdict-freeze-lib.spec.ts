/**
 * Harmonische frieren Prüfliste, Urteil und `invalidBy` am Einstieg ein (1209-A36, Halil 2026-12-10, „girişte donsun“), wie AB=CD (1130-A1.1): was
 * danach geschieht (Schluss jenseits von X, andere Zone, neuer Docht am D), zeigt nur der Handelsblock. Jede Aussage „bleibt“ wird gegen den Schluss
 * der Einstiegskerze gemessen. Echte Reihen: GAR-18, GAR-10 (abcd-breakc-h4-01, gar-sell-h4-01), BAT-17 (bat-sell-h4-01). Butterfly und Crab:
 * von Hand gerechnete Reihen mit Einstieg an der Umkehrkerze, in D1, H4, H1 und M15.
 * FRM-07 Gartley und Bat; FRM-13 Butterfly; FRM-14 Crab; FRM-54 Formationsverlauf
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { shownTrades } from '../../src/lib/formation/history';
import { scanFormations, type ScanFormation } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { D1, H1, H4, M15, M5, barsOf, plain, type Row } from '../fixtures/formation-rows';
import { atOf, chop, harmonic } from '../fixtures/formation-harmonic';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const HARMONICS: ScanFormation[] = ['GAR', 'BAT', 'BUT', 'CRB', 'CYP'];

function fixtureContext(name: string) {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const tf = fx.timeframe as 'H4';
  const ctx = new FormationContext(fx.symbol, { [tf]: { bars: fx.bars, missing: [] } } as ContextInput, { trend: trendOf(fx.bars) });
  return { fx, tf, ctx, close: (i: number) => fx.bars[i].time + TIMEFRAME_SEC[tf] };
}

const found = (ctx: FormationContext, t: number, form: ScanFormation): Candidate | undefined => scanFormations(ctx, t, [form]).find((h) => h.form === form)?.candidate;
const shown = (ctx: FormationContext, t: number, form: ScanFormation): Candidate => found(ctx, t, form)!;
/** Prüfliste ohne die Zeichnungs-Zuordnung (die folgt den heutigen Zeichnungen) */
const listOf = (c: Candidate) => c.checks.map((k) => [k.id, k.state, k.value]);
const frozenOf = (c: Candidate) => ({ list: listOf(c), verdict: c.verdict, invalidBy: c.invalidBy });
const stateOf = (c: Candidate, id: string) => c.checks.find((k) => k.id === id)!.state;

/** [Reihe, Formation, Einstiegskerze, spätere Kerze, was sich früher änderte] */
const REAL: [string, ScanFormation, number, number, string][] = [
  ['abcd-breakc-h4-01', 'GAR', 705, 706, 'GAR-10: die Zone am D fiel weg'],
  ['abcd-breakc-h4-01', 'GAR', 705, 709, 'GAR-18: H4-Schluss jenseits von X'],
  ['gar-sell-h4-01', 'GAR', 421, 422, 'GAR-18: H4-Schluss jenseits von X'],
  ['bat-sell-h4-01', 'BAT', 291, 294, 'BAT-17: H4-Schluss jenseits von X'],
];

test.describe('Echte Reihen: spätere Kerzen ändern Liste und Urteil nicht', () => {
  for (const [name, form, entry, later, what] of REAL) {
    test(`${name} ${form}, Einstieg ${entry}, Kerze ${later}: ${what}`, { tag: ['@FRM-07'] }, () => {
      const { ctx, close } = fixtureContext(name);
      const at = shown(ctx, close(entry), form);
      expect(at.trade!.entryIdx, 'Einstieg in dieser Kerze').toBe(entry);
      expect(at.verdict).toBe('valid');
      for (let i = entry + 1; i <= later; i++) {
        const c = shown(ctx, close(i), form);
        expect([c.trade!.entryIdx, c.side], `Kerze ${i}: derselbe Handel`).toEqual([entry, at.side]);
        expect(frozenOf(c), `Kerze ${i}`).toEqual(frozenOf(at));
      }
    });
  }

  test('der Schluss jenseits von X bleibt im Handelsblock sichtbar (Stand läuft weiter), die Liste steht', { tag: ['@FRM-07'] }, () => {
    const { ctx, close, fx } = fixtureContext('abcd-breakc-h4-01');
    const c = shown(ctx, close(709), 'GAR');
    expect(fx.bars[709].close).toBeLessThan(c.points.X!.price);
    expect(stateOf(c, 'GAR-18')).toBe('unmet');
    expect(c.trade!.status).toBeDefined();
  });
});

// Suche und Formationsverlauf nennen dasselbe Urteil: der Verlauf nimmt es zum Schluss der Einstiegskerze (1202-A3.17), die Suche friert es dort ein
test.describe('Suche und Verlauf: gleiches Urteil', () => {
  for (const [name, from, to] of [['abcd-breakc-h4-01', 690, 718], ['gar-sell-h4-01', 405, 430], ['bat-sell-h4-01', 280, 300]] as const) {
    test(`${name}: jeder gezeigte harmonische Handel hat in jeder späteren Suche das Urteil des Verlaufs`, { tag: ['@FRM-07', '@FRM-54'] }, () => {
      const { ctx, close, fx } = fixtureContext(name);
      const records = shownTrades(ctx, close(from), close(to)).filter((r) => (HARMONICS as string[]).includes(r.form));
      expect(records.length, 'Handel im Fenster').toBeGreaterThan(0);
      let later = 0;
      for (const r of records) {
        const entry = fx.bars.findIndex((b) => b.time === r.entryTime);
        for (let i = entry + 1; i <= Math.min(to, fx.bars.length - 1); i++) {
          const c = found(ctx, close(i), r.form);
          if (c?.trade?.entryIdx !== entry || c.trade.entry !== r.candidate.trade!.entry) continue;
          later++;
          expect(c.verdict, `${r.form} Einstieg ${entry}, Kerze ${i}`).toBe(r.verdict);
        }
      }
      expect(later, 'spätere Suchen mit demselben Handel').toBeGreaterThan(0);
    });
  }
});

// ---- Butterfly und Crab: Einstieg an der Umkehrkerze (1209-A16.1) ------------------------------------------------

const STEP = { D1, H4, H1, M15, M5 } as const;
const LADDER = [
  { tf: 'D1', lower: 'H4' },
  { tf: 'H4', lower: 'H1' },
  { tf: 'H1', lower: 'M15' },
  { tf: 'M15', lower: 'M5' },
] as const;
const SHORT = atOf();

test.describe('Butterfly und Crab: auch der Einstieg an der Umkehrkerze friert ein', () => {
  for (const [form, tag, points] of [['BUT', '@FRM-13', [100, 130, 106, 120.16, 91.8]], ['CRB', '@FRM-14', [100, 130, 112, 123.68, 81.4]]] as const) {
    for (const { tf, lower } of LADDER) {
      test(`${form} ${tf}: ein späterer Docht unter D ändert Liste und Urteil nicht`, { tag }, () => {
        const D = points[4];
        const turn = SHORT.d! + 2;
        // Kurzer Zug C → D mit lautem Anlauf: RSI am D nicht im Extrem, Einstieg erst am Engulf der tieferen Zeiteinheit in der Formationskerze `turn`
        const own = chop(harmonic([...points]), SHORT.d! - 5, SHORT.d! - 1).slice(0, turn + 1);
        const entry = own[turn][3];
        const per = STEP[tf] / STEP[lower];
        const low: Row[] = Array.from({ length: (turn + 4) * per }, () => plain(D + 1, D + 1));
        low[turn * per] = [D + 0.5, D + 0.6, D - 0.1, D];
        low[turn * per + 1] = [D, D + 1.2, D - 0.1, D + 1.1];
        // danach: ein tieferer Docht am D (Schluss auf Höhe des Einstiegs), dann Ruhe
        const later: Row[] = [[entry, entry + 0.1, D - 0.8, entry], plain(entry, entry), plain(entry, entry)];
        const ctx = new FormationContext('TEST', { [tf]: barsOf([...own, ...later], STEP[tf]), [lower]: barsOf(low, STEP[lower]) } as ContextInput, { trend: FIXTURE_TREND });
        const at = shown(ctx, (turn + 1) * TIMEFRAME_SEC[tf], form);
        expect(at.trade!.entryIdx, 'Einstieg an der Umkehrkerze').toBe(turn);
        for (let i = turn + 1; i <= turn + later.length; i++) {
          const c = shown(ctx, (i + 1) * TIMEFRAME_SEC[tf], form);
          expect(c.trade!.entryIdx).toBe(turn);
          expect(c.points.D!.price, 'D folgt dem neuen Docht').toBe(D - 0.8);
          expect(frozenOf(c), `Kerze ${i}`).toEqual(frozenOf(at));
        }
      });
    }
  }
});
