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
import { analyzeObo } from '../../src/lib/formation/oboChecks';
import { analyzeLib } from '../../src/lib/formation/libChecks';
import { analyzeCdt } from '../../src/lib/formation/cdtChecks';
import { analyze2618 } from '../../src/lib/formation/f2618Checks';
import { analyzeTdf as analyzeTdfGated } from '../../src/lib/formation/tdfChecks';
import { crvGate } from '../../src/lib/formation/trade';
import { shownTrades } from '../../src/lib/formation/history';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import type { Candidate } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, patched, plain, walk, zig, type Row } from '../fixtures/formation-rows';
import { CHART_TREND_HL2, FIXTURE_TREND, named } from '../fixtures/formation-trend';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import { EURUSD_H1_0817_0831, EURUSD_H4_0720_0914, type VanishRow } from '../fixtures/formation-vanish-rows';

const harmonic = (title: string, fn: () => void) => test(title, { tag: '@FRM-07' }, fn);
const abcd = (title: string, fn: () => void) => test(title, { tag: '@FRM-05' }, fn);
const obo = (title: string, fn: () => void) => test(title, { tag: ['@FRM-10', '@FRM-54'] }, fn);
const lib = (title: string, fn: () => void) => test(title, { tag: ['@FRM-09', '@FRM-54'] }, fn);
const cdt = (title: string, fn: () => void) => test(title, { tag: ['@FRM-06', '@FRM-54'] }, fn);
const f2618 = (title: string, fn: () => void) => test(title, { tag: ['@FRM-08', '@FRM-54'] }, fn);
const tdf = (title: string, fn: () => void) => test(title, { tag: ['@FRM-11', '@FRM-54'] }, fn);

type Analyze = (ctx: FormationContext, t: number) => { tf: string; candidate: Candidate }[];
const ctxOf = (rows: Row[]) => new FormationContext('TEST', { H4: { bars: barsOf(rows, H4), missing: [] } }, { trend: FIXTURE_TREND });
/** Gezeigter Kandidat zum Schluss der Kerze `idx` (sie ist dann die letzte) */
const shownAfter = (analyze: Analyze, ctx: FormationContext, idx: number) => analyze(ctx, (idx + 1) * H4).find((a) => a.tf === 'H4')!.candidate;
const abcdMechanics: Analyze = (ctx, t) => analyzeAbcd(ctx, t, { entryRule: false });
/**
 * Trendfortsetzung ohne die CRV-Sperre (1214-A2.2.1): die handgebauten Flaggen und Dreiecke haben ein CRV unter 1 (Flagge 0,59, Dreieck 0,92; die XAUUSD-Reihe ebenso),
 * und diese Datei prüft die Mechanik eines eingegangenen Handels, nicht das Einstiegs-Tor (das prüft formation-entry-gate-lib.spec.ts). Wie AB=CD ohne Einstiegsregel.
 */
const analyzeTdf: typeof analyzeTdfGated = (ctx, t) => {
  crvGate.on = false;
  try {
    return analyzeTdfGated(ctx, t);
  } finally {
    crvGate.on = true;
  }
};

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
  /** Stand am Ende; ohne Angabe `stopped` */
  end?: 'stopped' | 'target' | 'breakeven' | 'tp12';
  /** Stand in der Kerze vor dem Ende; ohne Angabe `open` (TDF-Flagge nach TP1: `tp1`) */
  running?: 'open' | 'tp1';
}

const BUT_ROWS = zig([100, 130, 106.42, 120.99, 66], [18, 4, 4, 16], 0);
const GAR_ROWS = zig([100, 130, 111.46, 122.92, 95], [18, 4, 4, 16], 0);
const ABCD_ROWS = [...zig([100, 130, 114, 160], [8, 8, 14], 0), ...Array.from({ length: 6 }, () => plain(159.5, 159.6))];

/**
 * OBO (1203-P1 Schritt 3): Verkauf, LS 135 (Index 54), N1 120 (58), K 150 (62), N2 121 (66), RS 136 (70); der Schluss der Kerze 73 (116,5) bricht die
 * Nackenlinie: Einstieg 116,5, Stop = RS 136 (Schluss darüber), ein Ziel = Hals − h = 92,375 (Docht darunter). Reihen wie formation-obo-lib.spec.ts.
 */
const oboRows = (points: number[]): Row[] => {
  const rows: Row[] = [...Array.from({ length: 40 }, () => plain(100, 100)), ...zig(points, 4, 3)];
  return patched(rows, 73, [rows[73][0], rows[73][0] + 0.1, 108, 116.5]);
};
const OBO_STOP_ROWS = oboRows([100, 120, 108, 135, 120, 150, 121, 136, 110, 140]);
const OBO_TARGET_ROWS = oboRows([100, 120, 108, 135, 120, 150, 121, 136, 110, 90]);

/**
 * LIB (1203-P1 Schritt 4): Verkauf, P1 130 (Index 10), C 112 (18), P2 140 (26), P3 105 (30); der Rücklauf berührt die Zonenkante 129,8 in Kerze 38 (Einstieg),
 * Stop = P2 140 (Schluss darüber, Kerze 51), das eine Ziel = obere Kante der Zone von P3 106,625 (Docht darunter, Kerze 45). Reihen wie formation-lib-lib.spec.ts.
 */
const LIB_STOP_ROWS = zig([100, 130, 112, 140, 105, 131, 120, 145], [8, 8, 8, 4, 8, 6, 8], 3);
const LIB_TARGET_ROWS = zig([100, 130, 112, 140, 105, 131, 100], [8, 8, 8, 4, 8, 8], 3);

/**
 * CDT (1203-P1 Schritt 5): Verkauf, Vorlauf-Hoch 120, Tief 100, H1 130 (Index 18, Zone 128,875 bis 130), N 112 (26), H2 berührt die Zone in Kerze 34 (Einstieg 128,875,
 * Stop = Außenkante 130, das eine Ziel = obere Kante der Zone von N 113,116). Stop: Kerze 35 schließt bei 130,4 über H1, ist aber nicht volumenstark und die Ausdehnung
 * liegt unter 0,272: CDT-15 (1203-P1.7) macht daraus keinen Stop, der Handel läuft weiter; Kerze 36 (Spanne 5,4, volumenstark) schließt bei 131,6 darüber: Stop. Der Not-SL
 * (132,4) wird nicht berührt. Ziel: Fall auf 100, der Docht der Kerze 39 liegt unter dem Ziel. Reihen wie formation-cdt-lib.spec.ts.
 */
const CDT_STOP_ROWS: Row[] = [
  ...zig([120, 100, 130, 112, 129.85], 8, 0),
  plain(129.85, 130.4),
  [130.4, 131.8, 126.4, 131.6],
  ...Array.from({ length: 5 }, () => plain(131.6, 131.5)),
];
const CDT_TARGET_ROWS = zig([120, 100, 130, 112, 129.85, 100], 8, 3);

/**
 * 2618 (1203-P1 Schritt 6): Verkauf, Doppeltop wie in formation-2618-lib.spec.ts (Vorlauf-Hoch 120, Tief 100, H1 130, N 112, H2 129,85), Fall auf I 98 (Index 42), Rücklauf
 * auf K 118,5: der Docht der Kerze 50 berührt 0.618 (117,68): Einstieg. Stop = Außenkante der Zonen von H1 und H2 (130; Schluss darüber), das eine Ziel = obere Kante der Zone
 * von I (99,28; Docht darunter; TP2 −0.272 bleibt eine Zeichnung, 1203-P1.9 a). Stop: Anstieg auf 136, Kerze 56 schließt bei 131,6 über 130. Ziel: Fall auf 90, der Docht der
 * Kerze 56 liegt unter 99,28. Vor dieser Änderung blieb ein beendeter 2618 „gültig“, weil 2618-09 nur die Schlüsse vor der Berührung zählt.
 */
const F2618_STOP_ROWS = zig([120, 100, 130, 112, 129.85, 98, 118.5, 136], 8, 3);
const F2618_TARGET_ROWS = zig([120, 100, 130, 112, 129.85, 98, 118.5, 90], 8, 3);

/**
 * TDF (1203-P1 Schritt 7): die Reihen von formation-tdf-lib.spec.ts bis zur Bruchkerze, danach der Pfad des Handels.
 * Flagge (Kauf): Bruch in Kerze 77 (Einstieg 151,875), Stop = Außenkante der Zone von C2 (141, Schluss darunter), TP1 = nahe Kante der Zone von H1 (158,25), TP2 = Masthöhe (183).
 * Nach TP1 steht der Stop am Einstieg (HDL-15): ein Schluss darunter beendet den Rest am Einstieg (`breakeven`); TP2 beendet den Handel (`tp12`).
 * Dreieck (Kauf): Bruch in Kerze 78 (Einstieg 162,5), Stop = Außenkante der Zone von L2 (150, Schluss darunter), das eine Ziel = die Höhe H über der Oberkante (174, Docht).
 */
const TDF_LEAD: Row[] = Array.from({ length: 40 }, () => plain(100, 100));
const tdfLegs = (count: number, slow: Record<number, number> = {}): number[] => Array.from({ length: count }, (_, i) => slow[i] ?? 4);
const tdfWide = (rows: Row[], at: number): Row[] => {
  const [o, , , c] = rows[at];
  return patched(rows, at, [o, Math.max(o, c) + 0.1, Math.min(o, c) - 8, c]);
};
const TDF_FLAG = tdfWide([...TDF_LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 154, 141, 170, 150], tdfLegs(10, { 8: 8 }), 3)], 77).slice(0, 78);
const TDF_TRI = tdfWide([...TDF_LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 159, 150, 175, 160], tdfLegs(10, { 8: 8 }), 3)], 78).slice(0, 79);
/**
 * Schale (1205-A1.1, „bir Mum kaydır“): H1 160 (Index 62), Tief 147 (Index 70). Die Bruchkerze 71 schließt bei 174,8 über der Zone von H1 (Kante 160). Das Tief ist ein Fraktal erst, wenn
 * die zwei Nachbarkerzen rechts da sind (71, 72), also zum Schluss der Kerze 72: die Schale entsteht eine Kerze nach dem Bruch. Der Einstieg ist der Schluss der Kerze 72 (171,25), wenn er noch
 * über der Kante liegt. Schließt Kerze 72 bei 158 darunter, gibt es aus diesem Bruch keinen Einstieg.
 */
const TDF_BOWL_LATE: Row[] = [...TDF_LEAD, ...zig([100, 120, 108, 135, 118, 160, 147, 175, 160, 150], [4, 4, 4, 4, 4, 8, 1, 4, 4], 3)].slice(0, 78);
const TDF_BOWL_LATE_BEYOND: Row[] = patched(TDF_BOWL_LATE, 71, [147.2, 174.9, 147.1, 174.8]);
const TDF_BOWL_LATE_BACK: Row[] = patched(TDF_BOWL_LATE_BEYOND, 72, [TDF_BOWL_LATE_BEYOND[72][0], TDF_BOWL_LATE_BEYOND[72][1], 150, 158]);
const TDF_FLAG_STOP = [...TDF_FLAG, ...walk(151.875, [147, 143, 139.5])];
const TDF_FLAG_BREAKEVEN = [...TDF_FLAG, ...walk(151.875, [155, 159, 156, 150])];
const TDF_FLAG_TP2 = [...TDF_FLAG, ...walk(151.875, [155, 159, 170, 185])];
const TDF_TRI_STOP = [...TDF_TRI, ...walk(162.5, [158, 153, 148])];
const TDF_TRI_TARGET = [...TDF_TRI, ...walk(162.5, [166, 170, 175])];

const CASES: (Case & { tag: typeof harmonic })[] = [
  { tag: harmonic, name: 'Butterfly Kauf', analyze: analyzeBut, rows: BUT_ROWS, entryIdx: 37, endIdx: 42, side: 'buy' },
  { tag: harmonic, name: 'Butterfly Verkauf (Spiegel)', analyze: analyzeBut, rows: mirror(BUT_ROWS), entryIdx: 37, endIdx: 42, side: 'sell' },
  { tag: harmonic, name: 'Gartley Kauf', analyze: analyzeGar, rows: GAR_ROWS, entryIdx: 38, endIdx: 43, side: 'buy' },
  { tag: abcd, name: 'AB=CD Verkauf', analyze: abcdMechanics, rows: ABCD_ROWS, entryIdx: 27, endIdx: 31, side: 'sell' },
  { tag: obo, name: 'OBO Verkauf: Stop (Schluss jenseits der rechten Schulter)', analyze: analyzeObo, rows: OBO_STOP_ROWS, entryIdx: 73, endIdx: 78, side: 'sell' },
  { tag: obo, name: 'OBO Kauf (Spiegel): Stop', analyze: analyzeObo, rows: mirror(OBO_STOP_ROWS), entryIdx: 73, endIdx: 78, side: 'buy' },
  { tag: obo, name: 'OBO Verkauf: das eine Ziel (Hals − h)', analyze: analyzeObo, rows: OBO_TARGET_ROWS, entryIdx: 73, endIdx: 78, side: 'sell', end: 'target' },
  { tag: obo, name: 'OBO Kauf (Spiegel): das eine Ziel', analyze: analyzeObo, rows: mirror(OBO_TARGET_ROWS), entryIdx: 73, endIdx: 78, side: 'buy', end: 'target' },
  { tag: lib, name: 'LIB Verkauf: Stop (Schluss jenseits von P2)', analyze: analyzeLib, rows: LIB_STOP_ROWS, entryIdx: 38, endIdx: 51, side: 'sell' },
  { tag: lib, name: 'LIB Kauf (Spiegel): Stop', analyze: analyzeLib, rows: mirror(LIB_STOP_ROWS), entryIdx: 38, endIdx: 51, side: 'buy' },
  { tag: lib, name: 'LIB Verkauf: das eine Ziel (Zone von P3)', analyze: analyzeLib, rows: LIB_TARGET_ROWS, entryIdx: 38, endIdx: 45, side: 'sell', end: 'target' },
  { tag: cdt, name: 'CDT Verkauf: Stop (CDT-15: erst die volumenstarke Kerze 36, nicht schon der erste Schluss über H1)', analyze: analyzeCdt, rows: CDT_STOP_ROWS, entryIdx: 34, endIdx: 36, side: 'sell' },
  { tag: cdt, name: 'CDT Kauf (Spiegel): Stop', analyze: analyzeCdt, rows: mirror(CDT_STOP_ROWS), entryIdx: 34, endIdx: 36, side: 'buy' },
  { tag: cdt, name: 'CDT Verkauf: das eine Ziel (Zone von N)', analyze: analyzeCdt, rows: CDT_TARGET_ROWS, entryIdx: 34, endIdx: 39, side: 'sell', end: 'target' },
  { tag: cdt, name: 'CDT Kauf (Spiegel): das eine Ziel', analyze: analyzeCdt, rows: mirror(CDT_TARGET_ROWS), entryIdx: 34, endIdx: 39, side: 'buy', end: 'target' },
  { tag: f2618, name: '2618 Verkauf: Stop (Schluss über der Außenkante der Zone von H1 und H2)', analyze: analyze2618, rows: F2618_STOP_ROWS, entryIdx: 50, endIdx: 56, side: 'sell' },
  { tag: f2618, name: '2618 Kauf (Spiegel): Stop', analyze: analyze2618, rows: mirror(F2618_STOP_ROWS), entryIdx: 50, endIdx: 56, side: 'buy' },
  { tag: f2618, name: '2618 Verkauf: das eine Ziel (Zone von I)', analyze: analyze2618, rows: F2618_TARGET_ROWS, entryIdx: 50, endIdx: 56, side: 'sell', end: 'target' },
  { tag: f2618, name: '2618 Kauf (Spiegel): das eine Ziel', analyze: analyze2618, rows: mirror(F2618_TARGET_ROWS), entryIdx: 50, endIdx: 56, side: 'buy', end: 'target' },
  { tag: tdf, name: 'TDF Flagge Kauf: Stop (Schluss unter der Zone von C2)', analyze: analyzeTdf, rows: TDF_FLAG_STOP, entryIdx: 77, endIdx: 80, side: 'buy' },
  { tag: tdf, name: 'TDF Flagge Verkauf (Spiegel): Stop', analyze: analyzeTdf, rows: mirror(TDF_FLAG_STOP), entryIdx: 77, endIdx: 80, side: 'sell' },
  { tag: tdf, name: 'TDF Flagge Kauf: TP1, dann Schluss unter dem Einstieg (Rest am Einstieg, HDL-15)', analyze: analyzeTdf, rows: TDF_FLAG_BREAKEVEN, entryIdx: 77, endIdx: 81, side: 'buy', end: 'breakeven', running: 'tp1' },
  { tag: tdf, name: 'TDF Flagge Verkauf (Spiegel): TP1, dann Rest am Einstieg', analyze: analyzeTdf, rows: mirror(TDF_FLAG_BREAKEVEN), entryIdx: 77, endIdx: 81, side: 'sell', end: 'breakeven', running: 'tp1' },
  { tag: tdf, name: 'TDF Flagge Kauf: TP1 und TP2 (Masthöhe)', analyze: analyzeTdf, rows: TDF_FLAG_TP2, entryIdx: 77, endIdx: 81, side: 'buy', end: 'tp12', running: 'tp1' },
  { tag: tdf, name: 'TDF Flagge Verkauf (Spiegel): TP1 und TP2', analyze: analyzeTdf, rows: mirror(TDF_FLAG_TP2), entryIdx: 77, endIdx: 81, side: 'sell', end: 'tp12', running: 'tp1' },
  { tag: tdf, name: 'TDF Dreieck Kauf: Stop (Schluss unter der Zone von L2)', analyze: analyzeTdf, rows: TDF_TRI_STOP, entryIdx: 78, endIdx: 81, side: 'buy' },
  { tag: tdf, name: 'TDF Dreieck Verkauf (Spiegel): Stop', analyze: analyzeTdf, rows: mirror(TDF_TRI_STOP), entryIdx: 78, endIdx: 81, side: 'sell' },
  { tag: tdf, name: 'TDF Dreieck Kauf: das eine Ziel (Höhe über der Oberkante)', analyze: analyzeTdf, rows: TDF_TRI_TARGET, entryIdx: 78, endIdx: 81, side: 'buy', end: 'target' },
  { tag: tdf, name: 'TDF Dreieck Verkauf (Spiegel): das eine Ziel', analyze: analyzeTdf, rows: mirror(TDF_TRI_TARGET), entryIdx: 78, endIdx: 81, side: 'sell', end: 'target' },
  { tag: lib, name: 'LIB Kauf (Spiegel): das eine Ziel', analyze: analyzeLib, rows: mirror(LIB_TARGET_ROWS), entryIdx: 38, endIdx: 45, side: 'buy', end: 'target' },
];

test.describe('Suche: ein beendeter Handel hält den Platz der aktuellen Formation nicht (1202-A3.1)', () => {
  for (const c of CASES) {
    c.tag(`${c.name}: läuft bis zum Ende, zeigt das Ende zum Schluss der Endkerze einmal, danach nie wieder`, () => {
      const ctx = ctxOf(c.rows);
      // Vorbedingung: der Handel läuft in der Kerze vor dem Ende
      const running = shownAfter(c.analyze, ctx, c.endIdx - 1);
      expect(running.side).toBe(c.side);
      expect(tradeOf(running)).toEqual({ entryIdx: c.entryIdx, status: c.running ?? 'open', end: null });
      // Ende in der Kerze: es zeigt sich einmal (1120-A42.1)
      const ending = shownAfter(c.analyze, ctx, c.endIdx);
      expect(tradeOf(ending)).toEqual({ entryIdx: c.entryIdx, status: c.end ?? 'stopped', end: c.endIdx });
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


  // 1205-A1.1: der letzte Punkt der Schale (das Tief) reift eine Kerze nach dem Bruch. Die Basis gibt es erst ab Kerze 72; der Einstieg ist der Schluss dieser Kerze, nicht der Bruch.
  for (const mirrored of [false, true]) {
    tdf(`TDF Schale${mirrored ? ' (Spiegel)' : ''}: reift das Tief nach dem Bruch (K = 71), ist der Einstieg der Schluss von K + 1 (Kerze 72), wenn er noch jenseits der Kante liegt`, () => {
      const ctx = ctxOf(mirrored ? mirror(TDF_BOWL_LATE_BEYOND) : TDF_BOWL_LATE_BEYOND);
      // im Bruch ist die Schale noch keine Basis: kein Einstieg
      expect(tradeOf(shownAfter(analyzeTdf, ctx, 71)), 'Bruchkerze').toBeNull();
      const entered = shownAfter(analyzeTdf, ctx, 72);
      expect(tradeOf(entered)).toEqual({ entryIdx: 72, status: 'open', end: null });
      expect(entered.side).toBe(mirrored ? 'sell' : 'buy');
      expect(entered.verdict).toBe('valid');
      // der Einstieg ist der Schluss der Einstiegskerze (171,25), das Volumen (TDF-05) bleibt an der Bruchkerze 71
      expect(entered.trade!.entry).toBeCloseTo(mirrored ? 200 - 171.25 : 171.25, 6);
      expect(entered.points.B.time).toBe(71 * H4);
      expect(entered.checks.find((c) => c.id === 'TDF-05')?.state).toBe('met');
      expect(tradeOf(shownAfter(analyzeTdf, ctx, 74))?.entryIdx).toBe(72);
    });
    tdf(`TDF Schale${mirrored ? ' (Spiegel)' : ''}: schließt K + 1 nicht mehr jenseits der Kante, gibt es aus diesem Bruch keinen Einstieg`, () => {
      const ctx = ctxOf(mirrored ? mirror(TDF_BOWL_LATE_BACK) : TDF_BOWL_LATE_BACK);
      for (const i of [71, 72, 73, 74]) {
        const shown = shownAfter(analyzeTdf, ctx, i);
        expect(tradeOf(shown), `Kerze ${i}`).toBeNull();
      }
    });
  }

  // Kein Blick in die Zukunft: das Urteil des verschobenen Einstiegs (Kerze 72) hängt nur von den Kerzen bis dahin ab. Der Formationsverlauf rechnet den Handel in einem späteren Lauf mit allen
  // Kerzen; ändern sich die Kerzen nach 72 stark, bleiben Einstieg und Urteil im Verlauf dieselben.
  tdf('TDF Schale: Einstieg K + 1 und sein Urteil im Formationsverlauf hängen nicht von den Kerzen nach der Einstiegskerze ab', () => {
    const wild = TDF_BOWL_LATE_BEYOND.map((r, i): Row => (i > 72 ? [r[0] - 60, r[1] - 59, r[2] - 61, r[3] - 60] : r));
    const record = (rows: Row[]) => {
      const bars = barsOf(rows, H4);
      const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: FIXTURE_TREND });
      // nur Handel mit Einstieg bis Kerze 72: die anderen Kerzen danach dürfen eigene, spätere Handel ergeben. In `wild` geht in Kerze 75 ein Verkauf ein; vor 1214-A14.3.1 verbarg ihn
      // die Regel B, weil eine gebrochene Basis ohne Ziel (TDF-09) über ihren Bruch hinaus gezeigt wurde. Er ist ein gültiger Handel aus den anderen Kerzen, kein Blick in die Zukunft
      // ohne CRV-Sperre wie `analyzeTdf` oben (die Schale hat ein CRV unter 1)
      crvGate.on = false;
      try {
        return shownTrades(ctx, bars[40].time, bars[bars.length - 1].time + H4)
          .filter((t) => t.form === 'TDF' && t.entryTime <= 72 * H4)
          .map((t) => `${t.key}|${t.points}|${t.verdict}`);
      } finally {
        crvGate.on = true;
      }
    };
    const plainRecord = record(TDF_BOWL_LATE_BEYOND);
    expect(plainRecord.filter((k) => k.includes(`|${72 * H4}|`) && k.endsWith('|valid')), 'Einstieg in Kerze 72, gültig').toHaveLength(1);
    expect(record(wild)).toEqual(plainRecord);
  });

  // Gerade Gegenprobe zu 1205-A1.1: eine ungültige Basis, deren letzter Punkt erst nach dem Bruch reift, behält den Einstieg im Bruch wie ohne die
  // Verschiebung; ihr Handel wird verfolgt und nimmt sie nach dem Ende aus der Auswahl. Ließe man sie ohne Einstieg, bliebe sie als ungültiger Kandidat stehen und verdrängte die Schale darunter.
  // Reihe: die Flagge aus formation-tdf-lib.spec.ts; die erste Welle (H1 135, H2 160 über der Zone) ergibt ein ungültiges Dreieck mit spätem H2, das in den Kerzen 60 bis 67 nicht gezeigt werden darf.
  tdf('TDF: eine ungültige Basis mit spät reifendem Punkt behält den Einstieg im Bruch, ihr beendeter Handel verdrängt andere Basen nicht (Gegenprobe zu 1205-A1.1)', () => {
    const ctx = ctxOf(TDF_FLAG);
    // das Dreieck selbst hat im Bruch einen Handel (Einstieg = Bruchkerze), sonst könnte es nie enden
    const late = shownAfter(analyzeTdf, ctx, 77);
    expect(tradeOf(late)?.entryIdx).toBe(77);
    const sameBase = (c: Candidate) => c.points.H1?.time === late.points.H1?.time && c.points.H2?.time === late.points.H2?.time;
    for (let i = 60; i <= 67; i++) {
      const shown = shownAfter(analyzeTdf, ctx, i);
      expect(sameBase(shown), `Kerze ${i}: gezeigt wird nicht das späte ungültige Dreieck`).toBe(false);
      // 1214-A14.3.1: keine gebrochene Basis ohne Ziel (TDF-09) nach ihrer Bruchkerze; bis dahin zeigte die Suche hier eine Schale, die in Kerze 40 brach
      expect(shown.points.B !== undefined && shown.trade?.reason?.tp1 === 'TDF-09', `Kerze ${i}: keine gebrochene Basis ohne Ziel`).toBe(false);
    }
    // 1214-A14.3.1: der Kauf mit Einstieg in Kerze 60 (Boden 58, Bruch 60) ist sichtbar; vorher verbarg ihn die Regel B hinter der Basis ohne Ziel
    const entered = shownAfter(analyzeTdf, ctx, 60);
    expect(entered.side).toBe('buy');
    expect(tradeOf(entered)?.entryIdx).toBe(60);
    expect(entered.points.FLOOR?.time).toBe(58 * H4);
  });

  // Schutz auf echten Kerzen (EURUSD H1 und H4, Chart-Standard-Trendzug bis 2026-11-24): Kerze für Kerze trägt kein gezeigter Kandidat einen Handel,
  // der vor der letzten Kerze endete
  const FORMS: [string, Analyze][] = [
    ['GAR', analyzeGar],
    ['BAT', analyzeBat],
    ['BUT', analyzeBut],
    ['CRB', analyzeCrb],
    ['CYP', analyzeCyp],
    ['OBO', analyzeObo],
    ['LIB', analyzeLib],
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

  // OBO auf echten Kerzen (EURUSD H1, Chart-Standard-Trendzug). Der Verkauf mit Einstieg in Kerze 171 (Ziel in Kerze 193) ist seit 1214-A14.2.1 kein Trade mehr:
  // Kopfhöhe 0,00205 < Stop-Abstand 0,00210. Das Ende-einmal-Verhalten bleibt mit Handeln der Kopfhöhe ≥ Stop-Abstand gesichert: Kauf mit Einstieg in Kerze 45
  // (Kopfhöhe/Stop-Abstand 1,47, Ziel in Kerze 49) und Verkauf mit Einstieg in Kerze 216 (2,42, Stop in Kerze 221)
  obo('OBO auf echten EURUSD-H1-Kerzen: ein Ziel (Kerze 49) und ein Stop (Kerze 221) zeigen ihr Ende einmal, danach nie wieder; Kopfhöhe unter dem Stop-Abstand gibt keinen Handel', () => {
    const bars = EURUSD_H1_0817_0831.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
    const ctx = new FormationContext('EURUSD', { H1: { bars, missing: [] } }, { trend: CHART_TREND_HL2 });
    const shown = (i: number) => analyzeObo(ctx, bars[i].time + 3600).find((a) => a.tf === 'H1')!.candidate;
    for (const i of [171, 192, 193]) expect(tradeOf(shown(i)), `Kerze ${i}: kein Handel`).toBeNull();
    expect(tradeOf(shown(48))).toEqual({ entryIdx: 45, status: 'open', end: null });
    expect(tradeOf(shown(49))).toEqual({ entryIdx: 45, status: 'target', end: 49 });
    expect(tradeOf(shown(220))).toEqual({ entryIdx: 216, status: 'open', end: null });
    expect(tradeOf(shown(221))).toEqual({ entryIdx: 216, status: 'stopped', end: 221 });
    for (const i of [50, 60, 100, 194, 200, 222, 230]) {
      const t = tradeOf(shown(i));
      expect(t === null || t.end === null || t.end >= i, `Kerze ${i}: beendeter Handel gezeigt ${JSON.stringify(t)}`).toBe(true);
    }
  });

  // LIB auf echten Kerzen (EURUSD H1; 1203-A2.2: P1, C und P2 sind Wendepunkte, im Chart-Standard-Zug liegt hier keine Ecke bei 179/185, also Mindestgröße 0,5 ATR): Verkauf mit Berührung in Kerze 196 (gültig, P1 179, P2 185, P3 194), er läuft über Kerze 215
  // (dort liegt schon eine jüngere Basis) und erreicht das eine Ziel 1,16393 in Kerze 216 (Docht); der Stop 1,1659 wird nie geschlossen
  lib('LIB auf echten EURUSD-H1-Kerzen: das eine Ziel (Kerze 216) zeigt sein Ende einmal, danach nie wieder', () => {
    const bars = EURUSD_H1_0817_0831.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
    const ctx = new FormationContext('EURUSD', { H1: { bars, missing: [] } }, { trend: { ...CHART_TREND_HL2, rule: 'groesse', minSize: 0.5 } });
    const shown = (i: number) => analyzeLib(ctx, bars[i].time + 3600).find((a) => a.tf === 'H1')!.candidate;
    expect(tradeOf(shown(196))).toEqual({ entryIdx: 196, status: 'open', end: null });
    expect(shown(196).verdict).toBe('valid');
    expect(tradeOf(shown(215))).toEqual({ entryIdx: 196, status: 'open', end: null });
    expect(tradeOf(shown(216))).toEqual({ entryIdx: 196, status: 'target', end: 216 });
    for (const i of [217, 220, 230]) {
      const t = tradeOf(shown(i));
      expect(t === null || t.end === null || t.end >= i, `Kerze ${i}: beendeter Handel gezeigt ${JSON.stringify(t)}`).toBe(true);
    }
  });

  // CDT auf echten Kerzen (XAUUSD M15, Chart-Standard-Trendzug; dieselben Handel stehen in der Reihe H4 + H1 + M15): ein Verkauf mit Berührung in Kerze 728 (gültig)
  // erreicht das eine Ziel 4146 in Kerze 752. Der frühere Kauf mit Berührung in Kerze 529 (Stop in Kerze 577) ist seit 1204-A3.2 kein Doppelboden mehr: der Trend dreht
  // zwischen H1 und H2 nach oben (CDT-06, zweiter Satz), also zeigt die Suche dort keinen Handel; den Stop-Pfad decken die synthetischen Fälle oben ab.
  cdt('CDT auf echten XAUUSD-M15-Kerzen: das eine Ziel (Kerze 752) zeigt sein Ende einmal, danach nie wieder; kein Kauf in Kerze 529 (CDT-06)', () => {
    const bars = XAUUSD_M15_0925_1008.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
    const ctx = new FormationContext('XAUUSD', { M15: { bars, missing: [] } }, { trend: CHART_TREND_HL2 });
    const shown = (i: number) => analyzeCdt(ctx, bars[i].time + 900).find((a) => a.tf === 'M15')!.candidate;
    // 1205-B1.1: ein früheres Paar hat nun einen Einstieg über die Bestätigungskerze (CDT-13) und endet am Ziel; danach zeigt die Suche das Paar mit der Berührung in Kerze 529.
    // Es ist kein Doppelboden (CDT-06 ☐) und bleibt ungültig, zeigt aber seinen Handel wie ungültige Kandidaten der anderen Formationen auch (Golden der Basis: 15 CDT, mehrere
    // Hundert je OBO, LIB, TDF …). In die Geschichte kommt er nie (`formation-history-lib`: nur gültige Handel). Erwartet je Kerze: Paar (H1, N, H2 als Kerzenindex), Urteil, Einstieg.
    const idxOf = (t?: number) => (t === undefined ? null : bars.findIndex((b) => b.time === t));
    const expected: Record<number, { pair: (number | null)[]; invalidBy: string[]; entryIdx: number | null; status: string | null }> = {
      528: { pair: [509, 518, 528], invalidBy: ['CDT-02', 'CDT-15'], entryIdx: null, status: null },
      529: { pair: [472, 518, 529], invalidBy: ['CDT-06'], entryIdx: 529, status: 'open' },
      576: { pair: [472, 518, 531], invalidBy: ['CDT-06'], entryIdx: 529, status: 'open' },
      // 1210-A16.1: der Schluss über H1 (CDT-15) kommt nach dem Einstieg; die Liste steht wie in Kerze 529, der Stop zeigt sich im Handel
      577: { pair: [472, 518, 577], invalidBy: ['CDT-06'], entryIdx: 529, status: 'stopped' },
    };
    for (const [key, want] of Object.entries(expected)) {
      const c = shown(Number(key));
      expect(
        { pair: [idxOf(c.points.H1?.time), idxOf(c.points.N?.time), idxOf(c.points.H2?.time)], verdict: c.verdict, invalidBy: c.invalidBy, entryIdx: c.trade?.entryIdx ?? null, status: c.trade?.status?.kind ?? null },
        `Kerze ${key}`,
      ).toEqual({ pair: want.pair, verdict: 'invalid', invalidBy: want.invalidBy, entryIdx: want.entryIdx, status: want.status });
    }
    expect(tradeOf(shown(751))).toEqual({ entryIdx: 728, status: 'open', end: null });
    expect(shown(728).verdict).toBe('valid');
    expect(tradeOf(shown(752))).toEqual({ entryIdx: 728, status: 'target', end: 752 });
    for (const i of [578, 600, 700, 753, 800, 847]) {
      const t = tradeOf(shown(i));
      expect(t === null || t.end === null || t.end >= i, `Kerze ${i}: beendeter Handel gezeigt ${JSON.stringify(t)}`).toBe(true);
    }
  });

  // TDF auf echten Kerzen (XAUUSD M15, Chart-Standard-Trendzug; Urteile `invalid`, die Suche zeigt sie trotzdem): ein Verkauf (Flagge) mit Einstieg in Kerze 550 endet im Stop in Kerze 560;
  // ein Kauf (Schale) mit Einstieg in Kerze 685 erreicht das eine Ziel in Kerze 699; ein Kauf (Flagge) mit Einstieg in Kerze 713 erreicht TP1 in Kerze 728 (Stand `tp1`) und endet am Einstieg in Kerze 745.
  // Gültige TDF stehen in den echten Reihen nur als offene Handel (EURUSD H1, Verkauf mit Einstieg in Kerze 221, Dreieck): den Pfad bis zum Ende decken die synthetischen Fälle oben ab.
  tdf('TDF auf echten XAUUSD-M15-Kerzen: Stop (Kerze 560), das eine Ziel (Kerze 699) und TP1 mit Rest am Einstieg (Kerze 745) zeigen ihr Ende einmal, danach nie wieder', () => {
    const bars = XAUUSD_M15_0925_1008.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
    const ctx = new FormationContext('XAUUSD', { M15: { bars, missing: [] } }, { trend: CHART_TREND_HL2 });
    const shown = (i: number) => analyzeTdf(ctx, bars[i].time + 900).find((a) => a.tf === 'M15')!.candidate;
    expect(tradeOf(shown(559))).toEqual({ entryIdx: 550, status: 'open', end: null });
    expect(tradeOf(shown(560))).toEqual({ entryIdx: 550, status: 'stopped', end: 560 });
    expect(tradeOf(shown(698))).toEqual({ entryIdx: 685, status: 'open', end: null });
    expect(tradeOf(shown(699))).toEqual({ entryIdx: 685, status: 'target', end: 699 });
    expect(tradeOf(shown(744))).toEqual({ entryIdx: 713, status: 'tp1', end: null });
    expect(tradeOf(shown(745))).toEqual({ entryIdx: 713, status: 'breakeven', end: 745 });
    for (const i of [562, 570, 700, 746, 760]) {
      const t = tradeOf(shown(i));
      expect(t === null || t.end === null || t.end >= i, `Kerze ${i}: beendeter Handel gezeigt ${JSON.stringify(t)}`).toBe(true);
    }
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
