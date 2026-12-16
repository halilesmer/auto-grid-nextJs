/**
 * TDF in der Aufzeichnung (1203-P1 Schritt 7): `recheck` rechnet den Stand aus den gespeicherten Eingaben (`run`) auf neuen Kerzen nach und gibt dasselbe wie die volle Analyse.
 * Die Flagge hat zwei feste Ziele (TP1 = Zone von H1, TP2 = Masthöhe; HDL-15: nach TP1 steht der Stop am Einstieg), die anderen Unterformen ein Ziel (`tp2` ist leer).
 * Reihen: wie formation-ended-trade-drop-lib.spec.ts (synthetisch, Flagge mit Bruch in Kerze 77, Dreieck mit Bruch in Kerze 78) und die echte XAUUSD-M15-Reihe.
 */
import { expect, test } from '@playwright/test';
import { crvGate } from '../../src/lib/formation/trade';
import { FormationContext } from '../../src/lib/formation/context';
import { historyTrades, recheck } from '../../src/lib/formation/history';
import { noteIdCheck, noteTrade, tradeLedgerOf } from '../../src/lib/formation/shownTrade';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import { H4, barsOf, mirror, patched, plain, walk, zig, type Row } from '../fixtures/formation-rows';
import { CHART_TREND_HL2, FIXTURE_TREND } from '../fixtures/formation-trend';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';

const rec = (title: string, fn: () => void) => test(title, { tag: ['@FRM-11', '@FRM-54'] }, fn);

// Ohne CRV-Sperre (1214-A2.2.1, wie die Mechanik-Tests in formation-ended-trade-drop-lib.spec.ts): die Flaggen und die XAUUSD-Reihe dieser Datei haben ein CRV unter 1; geprüft wird das Handelsbuch eines eingegangenen Handels, nicht das Einstiegs-Tor (formation-entry-gate-lib.spec.ts)
test.beforeEach(() => {
  crvGate.on = false;
});
test.afterEach(() => {
  crvGate.on = true;
});

const LEAD: Row[] = Array.from({ length: 40 }, () => plain(100, 100));
const legs = (count: number, slow: Record<number, number> = {}): number[] => Array.from({ length: count }, (_, i) => slow[i] ?? 4);
const wide = (rows: Row[], at: number): Row[] => {
  const [o, , , c] = rows[at];
  return patched(rows, at, [o, Math.max(o, c) + 0.1, Math.min(o, c) - 8, c]);
};
const FLAG = wide([...LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 154, 141, 170, 150], legs(10, { 8: 8 }), 3)], 77).slice(0, 78);
const TRI = wide([...LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 159, 150, 175, 160], legs(10, { 8: 8 }), 3)], 78).slice(0, 79);

/** Name, Reihe, Einstiegskerze, Endkerze, Endstand, TP2 (Masthöhe; ohne: ein Ziel) */
const CASES: [string, Row[], number, number, string, number | null][] = [
  ['Flagge: Stop', [...FLAG, ...walk(151.875, [147, 143, 139.5])], 77, 80, 'stopped', 183],
  ['Flagge: TP1, dann Rest am Einstieg', [...FLAG, ...walk(151.875, [155, 159, 156, 150])], 77, 81, 'breakeven', 183],
  ['Flagge: TP1 und TP2', [...FLAG, ...walk(151.875, [155, 159, 170, 185])], 77, 81, 'tp12', 183],
  ['Dreieck: Stop', [...TRI, ...walk(162.5, [158, 153, 148])], 78, 81, 'stopped', null],
  ['Dreieck: das eine Ziel', [...TRI, ...walk(162.5, [166, 170, 175])], 78, 81, 'target', null],
];
for (const [name, rows, entryIdx, end, kind, tp2] of CASES) {
  for (const mirrored of [false, true]) {
    rec(`TDF ${name}${mirrored ? ' (Spiegel)' : ''}: recheck gibt auf jedem Teilstück denselben Stand wie die volle Analyse`, () => {
      const data = mirrored ? mirror([...rows]) : [...rows];
      const bars = barsOf(data, H4);
      const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: FIXTURE_TREND });
      const records = historyTrades(ctx, bars[30].time, bars[bars.length - 1].time + H4).filter((r) => r.form === 'TDF');
      expect(records, 'TDF-Handel').toHaveLength(1);
      const r = records[0];
      expect(r.status).toBe(kind);
      expect(r.end_time).toBe(bars[end].time);
      if (tp2 === null) expect(r.tp2).toBeNull();
      else expect(r.tp2).not.toBeNull();
      expect(r.result_r).not.toBeNull();
      // Teilstücke: von der Einstiegskerze bis zur Endkerze und danach
      for (let k = entryIdx; k < bars.length; k++) {
        const re = recheck(r, bars.slice(0, k + 1));
        expect(re, `Kerze ${k}`).not.toBeNull();
        if (k <= end) {
          const full = analyzeTdf(new FormationContext('TEST', { H4: { bars: bars.slice(0, k + 1), missing: [] } }, { trend: FIXTURE_TREND }), bars[k].time + H4)[0].candidate;
          expect(full.trade?.entryIdx, `Kerze ${k}: Einstiegskerze`).toBe(entryIdx);
          expect(re!.status, `Kerze ${k}: recheck gleicht der Analyse`).toBe(full.trade?.status?.kind);
        }
        if (k < end) expect(['open', 'tp1'], `Kerze ${k}: läuft`).toContain(re!.status);
        if (k >= end) {
          expect(re!.status, `Kerze ${k}`).toBe(kind);
          expect(re!.end_time).toBe(bars[end].time);
        }
      }
    });
  }
}

// Die echte Reihe: der Kauf (Flagge) mit Einstieg in Kerze 713 erreicht TP1 in Kerze 728 und endet am Einstieg in Kerze 745 (Urteil `invalid`, kommt also nicht in die Aufzeichnung);
// `recheck` rechnet mit denselben Eingaben wie die Analyse. Gültige TDF stehen in den echten Reihen nur als offene Handel.
rec('TDF echte XAUUSD-M15-Kerzen: der Stand der Analyse (TP1, Rest am Einstieg) folgt aus den Eingaben des Handels', () => {
  const bars: FormationBar[] = XAUUSD_M15_0925_1008.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
  const at = (k: number) => analyzeTdf(new FormationContext('XAUUSD', { M15: { bars: bars.slice(0, k + 1), missing: [] } }, { trend: CHART_TREND_HL2 }), bars[k].time + 900)[0].candidate;
  const open = at(744).trade!;
  expect(open.entryIdx).toBe(713);
  expect(open.status?.kind).toBe('tp1');
  expect(open.tp2, 'Flagge mit zwei Zielen').toBeDefined();
  expect(open.single).toBeUndefined();
  const ended = at(745).trade!;
  expect(ended.status?.kind).toBe('breakeven');
  expect(ended.status?.endIdx).toBe(745);
});

// Handelsbuch: die Kennung eines notierten Kandidaten (`tf|tradeKey|pointsKey`) wird je Objekt einmal gebaut (frühere Basen mit beendetem Handel kommen in jeder Suche wieder).
// Im Test baut `noteIdCheck` sie jedes Mal neu und vergleicht; ein Kandidat, der nach dem Notieren geändert würde, bricht dann die Suche statt still eine alte Kennung zu behalten.
rec('Handelsbuch: die gemerkte Kennung gleicht der neu gebauten, eine Änderung nach dem Notieren fällt im Test auf', () => {
  const bars = barsOf([...LEAD], H4);
  const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: FIXTURE_TREND });
  const ledger = tradeLedgerOf(ctx, 'TDF');
  const names = ['H1'] as const;
  const c: Candidate = {
    code: 'TDF',
    side: 'buy',
    tf: 'H4',
    points: { H1: { time: bars[5].time, price: 101 } },
    checks: [],
    drawings: [],
    verdict: 'valid',
    trade: { entry: 100, stop: 99, emergencyStop: null, tp1: 102, reason: {}, status: { kind: 'open', stopNow: 99 }, entryIdx: 10 },
  };
  const was = noteIdCheck.on;
  noteIdCheck.on = true;
  try {
    noteTrade(ledger, 'H4', bars.slice(0, 20), c, names);
    noteTrade(ledger, 'H4', bars.slice(0, 30), c, names);
    expect([...ledger.trades.values()].map((t) => t.measuredTo)).toEqual([bars[29].time]);
    c.points.H1 = { time: bars[5].time, price: 101.5 };
    expect(() => noteTrade(ledger, 'H4', bars.slice(0, 31), c, names)).toThrow(/gemerkte Kennung/);
  } finally {
    noteIdCheck.on = was;
  }
});
