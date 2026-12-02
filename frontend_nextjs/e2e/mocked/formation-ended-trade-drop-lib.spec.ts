/**
 * Die Suche zeigt immer die aktuelle Formation (1202-A3.1, Halil 2026-12-02: „tarama her zaman güncel formasyonu arar“): eine Basis, deren Handel vor
 * der letzten Kerze endete (Stop, alle Ziele, Rest am Einstieg), ist kein Kandidat mehr. Das Ende zeigt sich einmal, zum Schluss der Endkerze (1120-A42.1).
 * `open` und `tp1` bleiben (der Rest ist offen).
 *
 * Live-Befund (EURUSD H4 Butterfly, 2026-12-02): Einstieg an XA 1,272, Stop mit Schluss jenseits des Stops; danach kein neuer Wendepunkt. Die Karte
 * zeigte weiter „gültig“ mit „Stop oldu“, die Favoriten zählten sie unter „Zorunlu şartlar“. Ursache: der Vorrang eines eingegangenen Handels endet mit
 * dem Handel, aber die beste Basis der letzten Wendepunkte (`bestRecent`) blieb die Basis des beendeten Handels. AB=CD: ebenso; nur eine verlorene
 * Proportion (1123-A) ließ das Tripel fallen.
 *
 * Reihen (`zig`, Wendepunkte auf Index 2, 20, 24, 28; danach läuft der letzte Zug ohne neuen Wendepunkt):
 * - Butterfly Kauf: X 100, A 130, B 106.42 (0.786), C 120.99 (0.618 von AB), Fall bis 66. Einstieg an 1.272 (Kerze 37), Stop mit Schluss in Kerze 42.
 * - Gartley Kauf: X 100, A 130, B 111.46 (0.618), C 122.92, Fall bis 95. Einstieg an 0.786 (Kerze 38), Stop mit Schluss in Kerze 43.
 * - AB=CD Verkauf (A, B, C auf Index 2, 10, 18): A 100, B 130, C 114, Anstieg bis 160 (D innerhalb 1.618 × AB), danach flach. Einstieg an Level 1
 *   (Kerze 27), Stop mit Schluss in Kerze 31. Gemessen ohne die Einstiegsregel 1126-A20.2.1.2 (sie braucht Zonen), wie die übrigen Tests der Suchmechanik.
 *
 * Ausnahme AB=CD (1114-A4.4): nach TP1 und TP2 bleibt das AB=CD aktuell, solange das Fenster des Wiedereinstiegs offen ist (eine Engulf-Zone am D ist
 * nicht durch einen Schluss verbraucht, `reentryWindowOpen`): ein neuer Handel ist möglich. Fall wie im Handelsblock-Test „Yeniden giriş“
 * (formation-trade.spec.ts): crb-form-h4-01 mit dem Docht 100,30 in Kerze 199, Kauf-AB=CD, TP1 und TP2 in Kerze 200.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { abcdFinishedBefore, analyzeAbcd } from '../../src/lib/formation/abcdChecks';
import { parseFixture } from '../../src/lib/formation/fixture';
import { buildEnv } from '../../src/lib/formation/reasons';
import { analyzeBat } from '../../src/lib/formation/batChecks';
import { analyzeBut } from '../../src/lib/formation/butChecks';
import { analyzeCrb } from '../../src/lib/formation/crbChecks';
import { analyzeCyp } from '../../src/lib/formation/cypChecks';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, plain, zig, type Row } from '../fixtures/formation-rows';
import { CHART_TREND_HL2, FIXTURE_TREND, named } from '../fixtures/formation-trend';
import { EURUSD_H1_0817_0831, EURUSD_H4_0720_0914, type VanishRow } from '../fixtures/formation-vanish-rows';

const harmonic = (title: string, fn: () => void) => test(title, { tag: '@FRM-07' }, fn);
const abcd = (title: string, fn: () => void) => test(title, { tag: '@FRM-05' }, fn);

type Analyze = (ctx: FormationContext, t: number) => { tf: string; candidate: Candidate }[];
const ctxOf = (rows: Row[]) => new FormationContext('TEST', { H4: { bars: barsOf(rows, H4), missing: [] } }, { trend: FIXTURE_TREND });
/** Gezeigter Kandidat zum Schluss der Kerze `idx` (sie ist dann die letzte) */
const shownAfter = (analyze: Analyze, ctx: FormationContext, idx: number) => analyze(ctx, (idx + 1) * H4).find((a) => a.tf === 'H4')!.candidate;
const abcdMechanics: Analyze = (ctx, t) => analyzeAbcd(ctx, t, { entryRule: false });

/** Handel, wie die Karte ihn zeigt: Einstieg, Einstiegskerze, Stand, Endkerze */
const tradeOf = (c: Candidate) =>
  c.trade?.entryIdx === undefined ? null : { entryIdx: c.trade.entryIdx, status: c.trade.status?.kind ?? null, end: c.trade.status?.endIdx ?? null };

interface Case {
  name: string;
  analyze: Analyze;
  rows: Row[];
  entryIdx: number;
  endIdx: number;
  side: 'buy' | 'sell';
}

const BUT_ROWS = zig([100, 130, 106.42, 120.99, 66], [18, 4, 4, 16], 0);
const GAR_ROWS = zig([100, 130, 111.46, 122.92, 95], [18, 4, 4, 16], 0);
const ABCD_ROWS = [...zig([100, 130, 114, 160], [8, 8, 14], 0), ...Array.from({ length: 6 }, () => plain(159.5, 159.6))];

const CASES: (Case & { tag: typeof harmonic })[] = [
  { tag: harmonic, name: 'Butterfly Kauf', analyze: analyzeBut, rows: BUT_ROWS, entryIdx: 37, endIdx: 42, side: 'buy' },
  { tag: harmonic, name: 'Butterfly Verkauf (Spiegel)', analyze: analyzeBut, rows: mirror(BUT_ROWS), entryIdx: 37, endIdx: 42, side: 'sell' },
  { tag: harmonic, name: 'Gartley Kauf', analyze: analyzeGar, rows: GAR_ROWS, entryIdx: 38, endIdx: 43, side: 'buy' },
  { tag: abcd, name: 'AB=CD Verkauf', analyze: abcdMechanics, rows: ABCD_ROWS, entryIdx: 27, endIdx: 31, side: 'sell' },
];

test.describe('Suche: ein beendeter Handel hält den Platz der aktuellen Formation nicht (1202-A3.1)', () => {
  for (const c of CASES) {
    c.tag(`${c.name}: läuft bis zum Stop, zeigt das Ende zum Schluss der Endkerze einmal, danach nie wieder`, () => {
      const ctx = ctxOf(c.rows);
      // Vorbedingung: der Handel läuft in der Kerze vor dem Ende
      const running = shownAfter(c.analyze, ctx, c.endIdx - 1);
      expect(running.side).toBe(c.side);
      expect(tradeOf(running)).toEqual({ entryIdx: c.entryIdx, status: 'open', end: null });
      // Ende in der letzten Kerze: es zeigt sich einmal (1120-A42.1)
      const ending = shownAfter(c.analyze, ctx, c.endIdx);
      expect(tradeOf(ending)).toEqual({ entryIdx: c.entryIdx, status: 'stopped', end: c.endIdx });
      // jede spätere Kerze: der beendete Handel ist kein Kandidat mehr; ohne andere Basis gibt es keinen Kandidaten
      const after: string[] = [];
      for (let i = c.endIdx + 1; i < c.rows.length; i++) {
        const shown = shownAfter(c.analyze, ctx, i);
        const t = tradeOf(shown);
        if (t && t.end !== null && t.end < i) after.push(`Kerze ${i}: ${shown.verdict} ${JSON.stringify(t)}`);
      }
      expect(after, 'beendeter Handel nach seiner Endkerze gezeigt').toEqual([]);
    });
  }

  // Schutz auf echten Kerzen (EURUSD H1 und H4, Chart-Standard-Trendzug bis 2026-11-24): Kerze für Kerze trägt kein gezeigter Kandidat einen Handel,
  // der vor der letzten Kerze endete
  const FORMS: [string, Analyze][] = [
    ['GAR', analyzeGar],
    ['BAT', analyzeBat],
    ['BUT', analyzeBut],
    ['CRB', analyzeCrb],
    ['CYP', analyzeCyp],
  ];
  const WINDOWS: ['H1' | 'H4', VanishRow[]][] = [
    ['H1', EURUSD_H1_0817_0831],
    ['H4', EURUSD_H4_0720_0914],
  ];
  const DUR = { H1: 3600, H4: 14400 } as const;
  harmonic('Schutz (echte EURUSD-Kerzen, alle Harmoniken): Kerze für Kerze kein gezeigter Handel, der vor der letzten Kerze endete', () => {
    const stale: string[] = [];
    let endedShown = 0;
    for (const [tf, rows] of WINDOWS) {
      const bars = rows.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
      const ctx = new FormationContext('EURUSD', { [tf]: { bars, missing: [] } }, { trend: CHART_TREND_HL2 });
      for (const [form, analyze] of FORMS) {
        for (let i = 60; i < bars.length; i++) {
          const c = analyze(ctx, bars[i].time + DUR[tf]).find((a) => a.tf === tf)!.candidate;
          const end = c.trade?.status?.endIdx;
          if (c.trade?.entryIdx === undefined || end === undefined) continue;
          if (end === i) endedShown++;
          else stale.push(`${tf} ${form} ${new Date(bars[i].time * 1000).toISOString().slice(0, 16)}: ${c.verdict} ${c.trade.status!.kind} Ende ${new Date(bars[end].time * 1000).toISOString().slice(0, 16)}`);
        }
      }
    }
    expect(stale).toEqual([]);
    // Vorbedingung: die Fenster enthalten beendete Handel, die ihr Ende einmal zeigen
    expect(endedShown, 'gezeigte Enden').toBeGreaterThan(0);
  });

  abcd('AB=CD nach TP1 und TP2 mit offenem Wiedereinstieg bleibt aktuell; schließt eine Kerze jenseits der Zone, fällt es weg (1114-A4.4)', () => {
    const bars = named('e2e/fixtures/formation/crb-form-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/crb-form-h4-01.json', 'utf-8')))).bars;
    bars[199].low = 100.3;
    const now = 1763496000;
    const h4 = bars.filter((b) => b.time + H4 <= now);
    const shownAt = (rows: typeof h4, t: number) => {
      const ctx = new FormationContext('EURUSD', { H4: { bars: rows, missing: [] } }, { trend: FIXTURE_TREND });
      const c = analyzeAbcd(ctx, t, { entryRule: false }).find((a) => a.tf === 'H4')!.candidate;
      const view = buildEnv(ctx, t, 'H4')!.views.get('H4')!;
      return { c, last: view.bars.length - 1, finished: abcdFinishedBefore(c, view.bars.length - 1, view.bars, view.wide) };
    };
    const open = shownAt(h4, now);
    // beendet (TP2 in Kerze 200, zwei Kerzen vor der letzten), das Fenster ist offen: der Wiedereinstieg steht im Handelsblock
    expect(tradeOf(open.c)).toEqual({ entryIdx: open.c.trade!.entryIdx, status: 'tp12', end: 200 });
    expect(open.last).toBe(202);
    expect(open.c.trade!.reentry).toBeDefined();
    expect(open.finished).toBe(false);
    // eine Kerze schließt jenseits der fernen Kante der Zone (Kauf: unter dem Stop des Wiedereinstiegs): die Zone ist verbraucht, das AB=CD ist beendet
    const far = open.c.trade!.reentry!.stop!;
    const prev = h4[h4.length - 1];
    const consumed = [...h4, { time: prev.time + H4, open: prev.close, high: prev.close, low: far - 0.05, close: far - 0.02 }];
    const after = shownAt(consumed, now + H4);
    const same = after.c.trade?.entryIdx === open.c.trade!.entryIdx && after.c.trade?.entry === open.c.trade!.entry;
    expect(same, 'beendetes AB=CD nach verbrauchter Zone gezeigt').toBe(false);
  });
});
