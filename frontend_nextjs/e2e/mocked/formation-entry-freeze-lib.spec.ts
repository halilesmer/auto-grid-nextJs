/**
 * 1208-A4 P4: CDT-07 liest über D1 das W1, 2618-08 gilt ab H4 (1209-A22.2), die Libra ist auf M15 offen (1209-A22.1 = B), Kopf-Schulter und
 * Trendfortsetzung bleiben dort ausgeschlossen (1209-A23.1); Doppeltop/-boden, Libra, Kopf-Schulter, Trendfortsetzung und 2618 frieren Prüfliste,
 * Urteil und `invalidBy` am Einstieg ein (1210-A16.1 = A), wie AB=CD (1130-A1.1) und die Harmoniken (1209-A36).
 * FRM-06 Doppeltop/-boden; FRM-08 2618; FRM-09 Libra; FRM-10 Kopf-Schulter; FRM-11 Trendfortsetzung; FRM-54 Formationsverlauf
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { checkCdtCandidate } from '../../src/lib/formation/cdtChecks';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { shownTrades } from '../../src/lib/formation/history';
import { libWork } from '../../src/lib/formation/libChecks';
import { LIB_PARAMS, OBO_PARAMS, TDF_PARAMS } from '../../src/lib/formation/params';
import { crvGate } from '../../src/lib/formation/trade';
import { scanFormations, type ScanFormation } from '../../src/lib/formation/scan';
import { clearShownMemo } from '../../src/lib/formation/shownTrade';
import { analyzeTdf, checkTdfCandidate } from '../../src/lib/formation/tdfChecks';
import type { Anchor, Candidate } from '../../src/lib/formation/types';
import { D1, END, H4, M15, barsOf, mirror, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const W1 = 7 * D1;
const stateOf = (c: Candidate, id: string) => c.checks.find((k) => k.id === id)!.state;
const at = (rows: Row[], idx: number, high: boolean, step: number): Anchor => ({ time: idx * step, price: high ? rows[idx][1] : rows[idx][2] });

test.describe('CDT-07: die höhere Zeiteinheit von D1 ist W1 (1209-A22.2)', () => {
  const base = zig([120, 100, 130, 112, 129.85], 8, 3);
  const up = zig([10, 40, 28, 38]);
  // das Doppeltop liegt weit hinter dem W1-Lauf: dessen Kerzen sind alle geschlossen
  const shift = up.length * W1;
  const d1 = barsOf(base, D1, shift);
  const run = (w1: Row[] | null) => {
    const input: ContextInput = { D1: d1, ...(w1 ? { W1: barsOf(w1, W1) } : {}) };
    const point = (idx: number, high: boolean): Anchor => ({ time: d1[idx].time, price: at(base, idx, high, D1).price });
    return checkCdtCandidate(new FormationContext('TEST', input, { trend: FIXTURE_TREND }), END, { tf: 'D1', h1: point(18, true), n: point(26, false), h2: point(34, true) });
  };

  test('W1 fällt: ☑, W1 steigt: ☐, ohne W1: nicht messbar', { tag: '@FRM-06' }, () => {
    expect(stateOf(run(mirror(up)), 'CDT-07')).toBe('met');
    expect(stateOf(run(up), 'CDT-07')).toBe('unmet');
    expect(stateOf(run(null), 'CDT-07')).toBe('unmeasurable');
  });

  test('CDT-07 bleibt eine Verstärkung', { tag: '@FRM-06' }, () => {
    expect(run(up).checks.find((k) => k.id === 'CDT-07')!.kind).toBe('bonus');
  });
});

test.describe('M15: die Libra ist offen, Kopf-Schulter und Trendfortsetzung bleiben ausgeschlossen (1209-A22.1, A23.1)', () => {
  test('die Schalter in params.ts', { tag: ['@FRM-09', '@FRM-10', '@FRM-11'] }, () => {
    expect(LIB_PARAMS.allowM15).toBe(true);
    expect(LIB_PARAMS.needsHigherTrend).toContain('M15');
    expect([...OBO_PARAMS.belowH1]).toEqual(['M15']);
    expect([...TDF_PARAMS.belowH1]).toEqual(['M15']);
  });

  test('TDF-08 ☑ auf M15, ☐ auf H4', { tag: '@FRM-11' }, () => {
    const rows = zig([100, 130, 112, 129], 8, 3);
    for (const [tf, step, want] of [['M15', M15, 'met'], ['H4', H4, 'unmet']] as const) {
      const ctx = new FormationContext('TEST', { [tf]: barsOf(rows, step) } as ContextInput, { trend: FIXTURE_TREND });
      const c = checkTdfCandidate(ctx, END, { form: 'bowl', tf, h1: at(rows, 10, true, step), low: at(rows, 18, false, step) });
      expect(stateOf(c, 'TDF-08'), tf).toBe(want);
    }
  });
});

// ---- Einfrieren am Einstieg --------------------------------------------------------------------------------------

function fixtureContext(name: string) {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const tf = fx.timeframe as 'H4';
  const ctx = new FormationContext(fx.symbol, { [tf]: { bars: fx.bars, missing: [] } } as ContextInput, { trend: trendOf(fx.bars) });
  const idx = (time: number) => fx.bars.findIndex((b) => b.time === time);
  return { fx, tf, ctx, idx, close: (i: number) => fx.bars[i].time + TIMEFRAME_SEC[tf] };
}

const found = (ctx: FormationContext, t: number, form: ScanFormation): Candidate | undefined => scanFormations(ctx, t, [form]).find((h) => h.form === form)?.candidate;
/** Prüfliste ohne die Zeichnungs-Zuordnung (die folgt den heutigen Zeichnungen) */
const frozenOf = (c: Candidate) => ({ list: c.checks.map((k) => [k.id, k.kind, k.state, k.value]), verdict: c.verdict, invalidBy: c.invalidBy });

/** [Reihe, Formation, Einstiegskerze (Zeit), spätere Kerze, Urteil am Einstieg, was sich früher änderte, Kennung] */
const REAL: [string, ScanFormation, number, number, string, string, string][] = [
  ['bat-buy-h4-01', 'CDT', 1764835200, 283, 'valid', 'CDT-15: Schluss über H1', '@FRM-06'],
  ['crb-buy-h4-01', '2618', 1761321600, 92, 'invalid', '2618-01/03: die Form „reift“ nach dem Einstieg', '@FRM-08'],
  ['trd-up-d1-01', 'LIB', 1754524800, 98, 'valid', 'LIB-13: Schluss jenseits von P2', '@FRM-09'],
  ['but-buy-h4-01', 'OBO', 1765440000, 81, 'valid', 'OBO-13: Schluss jenseits der rechten Schulter', '@FRM-10'],
  ['gar-bad-h4-01', 'TDF', 1761278400, 104, 'forming', 'TDF-05: die Basis wird ungültig', '@FRM-11'],
];

/**
 * Reihen, deren Handel ein CRV unter 1 hat (1214-A2.2.1: kein Handel): crb-buy-h4-01 2618. Diese Tests prüfen das Einfrieren eines eingegangenen Handels, nicht das
 * Einstiegs-Tor (formation-entry-gate-lib.spec.ts); sie laufen ohne die CRV-Sperre, wie die Mechanik-Tests in formation-ended-trade-drop-lib.spec.ts.
 */
const BELOW_ONE = new Set(['crb-buy-h4-01']);
const gated = (name: string, fn: () => void) => () => {
  crvGate.on = !BELOW_ONE.has(name);
  try {
    fn();
  } finally {
    crvGate.on = true;
  }
};

test.describe('Echte Reihen: spätere Kerzen ändern Liste, Urteil und invalidBy nicht (1210-A16.1)', () => {
  for (const [name, form, entryTime, later, verdict, what, tag] of REAL) {
    test(`${name} ${form}, Kerze ${later}: ${what}`, { tag }, gated(name, () => {
      const { ctx, close, idx } = fixtureContext(name);
      const entry = idx(entryTime);
      const shown = found(ctx, close(entry), form)!;
      expect(shown.trade!.entryIdx, 'Einstieg in dieser Kerze').toBe(entry);
      expect(shown.verdict).toBe(verdict);
      let seen = 0;
      for (let i = entry + 1; i <= later; i++) {
        const c = found(ctx, close(i), form);
        if (c?.trade?.entryIdx !== entry || c.trade.entry !== shown.trade!.entry) continue;
        seen++;
        expect(frozenOf(c), `Kerze ${i}`).toEqual(frozenOf(shown));
        expect(c.points.B?.time, `Kerze ${i}: B`).toBe(shown.points.B?.time);
      }
      expect(seen, 'spätere Suchen mit demselben Handel').toBeGreaterThan(0);
    }));
  }
});

// Suche und Formationsverlauf nennen dasselbe Urteil: der Verlauf nimmt es zum Schluss der Einstiegskerze (1202-A3.17), die Suche friert es dort ein
test.describe('Suche und Verlauf: gleiches Urteil', () => {
  for (const [name, form, entryTime, later, , , tag] of REAL) {
    test(`${name} ${form}: jeder gezeigte Handel hat in jeder späteren Suche das Urteil des Verlaufs`, { tag: [tag, '@FRM-54'] }, gated(name, () => {
      const { ctx, close, fx, idx } = fixtureContext(name);
      const from = Math.max(60, idx(entryTime) - 5);
      const to = Math.min(later + 10, fx.bars.length - 1);
      const records = shownTrades(ctx, close(from), close(to)).filter((r) => r.form === form);
      expect(records.length, 'Handel im Fenster').toBeGreaterThan(0);
      let compared = 0;
      for (const r of records) {
        const entry = idx(r.entryTime);
        for (let i = entry + 1; i <= to; i++) {
          const c = found(ctx, close(i), r.form);
          if (c?.trade?.entryIdx !== entry || c.trade.entry !== r.candidate.trade!.entry) continue;
          compared++;
          expect(c.verdict, `${r.form} Einstieg ${entry}, Kerze ${i}`).toBe(r.verdict);
        }
      }
      expect(compared, 'spätere Suchen mit demselben Handel').toBeGreaterThan(0);
    }));
  }
});

test('TDF: die Suche nennt die Unterform auch beim eingefrorenen Kandidaten', { tag: '@FRM-11' }, () => {
  const { ctx, close, idx } = fixtureContext('gar-bad-h4-01');
  const entry = idx(1761278400);
  for (const i of [entry, entry + 1]) {
    const found = analyzeTdf(ctx, close(i))[0];
    expect(found.candidate.trade!.entryIdx, `Kerze ${i}`).toBe(entry);
    expect(found.form, `Kerze ${i}`).toBe('flag');
  }
});

// Die Seite baut zu jeder neuen Kerze einen neuen Kontext (mit neuen Kerzenobjekten): die Ablesung am Einstieg kommt aus dem Merkzettel der Reihe, nicht aus einer neuen Suche
test.describe('Merkzettel der Ablesung am Einstieg', () => {
  for (const [name, form, entryTime, later, , , tag] of REAL) {
    test(`${name} ${form}: gemerkt wie neu gerechnet, auch mit einer Kerze mehr; geänderte Kerzen rechnen neu`, { tag: [tag, '@FRM-54'] }, () => {
      const { fx, tf, idx, close } = fixtureContext(name);
      const entry = idx(entryTime);
      const scan = (i: number, bars = fx.bars) => {
        const ctx = new FormationContext(fx.symbol, { [tf]: { bars: bars.slice(0, i + 1).map((b) => ({ ...b })), missing: [] } } as ContextInput, { trend: trendOf(fx.bars) });
        return frozenOf(found(ctx, close(i), form)!);
      };
      const last = Math.min(later, fx.bars.length - 1);
      clearShownMemo();
      const fresh = scan(last);
      clearShownMemo();
      scan(last - 1);
      expect(scan(last), 'nach der Suche zur Kerze davor').toEqual(fresh);
      libWork.evaluated = 0;
      expect(scan(last), 'dieselben Kerzen noch einmal').toEqual(fresh);
      // eine andere erste Kerze (verschobenes Fenster): nichts übernehmen, das Ergebnis bleibt das der neuen Reihe
      const moved = fx.bars.map((b, i) => (i === 0 ? { ...b, close: b.close + (b.high - b.close) / 2 } : b));
      const again = scan(last, moved);
      clearShownMemo();
      expect(again, 'wie ohne Merkzettel').toEqual(scan(last, moved));
      expect(entry).toBeLessThan(last);
    });
  }
});
