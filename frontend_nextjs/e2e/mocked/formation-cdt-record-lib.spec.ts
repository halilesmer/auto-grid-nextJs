/**
 * CDT in der Aufzeichnung (1203-P1 Schritt 5): `recheck` rechnet den Stand aus den gespeicherten Eingaben (`run`) auf neuen Kerzen nach und gibt dasselbe wie die volle
 * Analyse, auch mit der Stop-Ausnahme CDT-15 (1203-P1.7): die Ausnahme steht als Daten im Stand, nicht als Funktion.
 * Reihen: wie formation-ended-trade-drop-lib.spec.ts (synthetisch, Verkauf mit Berührung in Kerze 34) und echte XAUUSD-M15-Kerzen (Verkauf: Kerze 728, Ziel 752).
 */
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { analyzeCdt, checkCdtCandidate } from '../../src/lib/formation/cdtChecks';
import { pairsAt, pairsSweep, pivotPairs } from '../../src/lib/formation/cdtBase';
import { buildEnvWithoutZones } from '../../src/lib/formation/reasons';
import { historyTrades, recheck } from '../../src/lib/formation/history';
import { H4, barsOf, mirror, plain, zig, type Row } from '../fixtures/formation-rows';
import { CHART_TREND_HL2, FIXTURE_TREND } from '../fixtures/formation-trend';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import type { FormationBar } from '../../src/lib/formation/types';

const rec = (title: string, fn: () => void) => test(title, { tag: ['@FRM-06', '@FRM-54'] }, fn);

const STOP: Row[] = [...zig([120, 100, 130, 112, 129.85], 8, 0), plain(129.85, 130.4), [130.4, 131.8, 126.4, 131.6], ...Array.from({ length: 5 }, () => plain(131.6, 131.5))];
const TARGET = zig([120, 100, 130, 112, 129.85, 100], 8, 3);

const CASES: [string, Row[], number, number, string][] = [
  ['Stop', STOP, 34, 36, 'stopped'],
  ['Ziel', TARGET, 34, 39, 'target'],
];
for (const [name, rows, entryIdx, end, kind] of CASES) {
  for (const mirrored of [false, true]) {
    rec(`CDT ${name}${mirrored ? ' (Spiegel)' : ''}: recheck gibt auf jedem Teilstück denselben Stand wie die volle Analyse`, () => {
      const data = mirrored ? mirror([...rows]) : [...rows];
      const bars = barsOf(data, H4);
      const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: FIXTURE_TREND });
      const records = historyTrades(ctx, bars[30].time, bars[bars.length - 1].time + H4).filter((r) => r.form === 'CDT');
      expect(records, 'CDT-Handel').toHaveLength(1);
      const r = records[0];
      expect(r.status).toBe(kind);
      expect(r.end_time).toBe(bars[end].time);
      expect(r.tp2).toBeNull();
      // Teilstücke: bis vor die Einstiegskerze und jede Kerze danach
      for (let k = entryIdx; k < bars.length; k++) {
        const re = recheck(r, bars.slice(0, k + 1));
        expect(re, `Kerze ${k}`).not.toBeNull();
        const full = analyzeCdt(new FormationContext('TEST', { H4: { bars: bars.slice(0, k + 1), missing: [] } }, { trend: FIXTURE_TREND }), bars[k].time + H4)[0].candidate;
        if (k < end) {
          expect(re!.status, `Kerze ${k}: recheck`).toBe('open');
          expect(full.trade?.status?.kind, `Kerze ${k}: Analyse`).toBe('open');
        } else if (k === end) {
          expect(re!.status, `Kerze ${k}: recheck`).toBe(kind);
          expect(full.trade?.status?.kind, `Kerze ${k}: Analyse`).toBe(kind);
        }
        if (k >= end) expect(re!.end_time).toBe(bars[end].time);
      }
    });
  }
}

// Der Kauf mit Berührung in Kerze 529 (H1 472, N 518, Stop in Kerze 577) ist seit 1204-A3.2 kein Doppelboden mehr: der Trend der M15 dreht zwischen H1 und H2 nach oben,
// mit einem Schluss über dem Anfang des Impulses zu H1 (CDT-06, zweiter Satz). Den Stop-Pfad deckt die synthetische Reihe STOP oben ab.
rec('CDT echte XAUUSD-M15-Kerzen: recheck des Verkaufs (Kerze 728, Ziel 752) wie die volle Analyse; der frühere Kauf in Kerze 529 fällt über CDT-06 weg', () => {
  const bars: FormationBar[] = XAUUSD_M15_0925_1008.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
  const ctx = new FormationContext('XAUUSD', { M15: { bars, missing: [] } }, { trend: CHART_TREND_HL2 });
  const records = historyTrades(ctx, bars[300].time, bars[bars.length - 1].time + 900).filter((r) => r.form === 'CDT');
  const byEntry = new Map(records.map((r) => [bars.findIndex((b) => b.time === r.entry_time), r]));
  expect([...byEntry.keys()].sort()).toEqual([728]);
  const old = checkCdtCandidate(ctx, bars[529].time + 900, { tf: 'M15', h1: { time: bars[472].time, price: bars[472].low }, n: { time: bars[518].time, price: bars[518].high } });
  expect(old.checks.find((k) => k.id === 'CDT-06')?.state, 'CDT-06 am früheren Kauf').toBe('unmet');
  expect(old.verdict).toBe('invalid');
  for (const [entryIdx, end, kind] of [[728, 752, 'target']] as [number, number, string][]) {
    const r = byEntry.get(entryIdx)!;
    expect(r.status).toBe(kind);
    for (const k of [end - 1, end, end + 20]) {
      const re = recheck(r, bars.slice(0, k + 1))!;
      const want = k < end ? 'open' : kind;
      expect(re.status, `Einstieg ${entryIdx}, Kerze ${k}`).toBe(want);
      if (k >= end) expect(re.end_time).toBe(bars[end].time);
    }
  }
});

// Die früheren Basen kommen aus den Spannen des Trendzugs (`pairsAt`); sie müssen den Paaren der Umgebung zu den ersten k + 1 Kerzen gleichen (sonst fehlt eine frühere Basis)
rec('CDT: die Paare aus den Spannen des Trends gleichen den Paaren der Umgebung zu jeder früheren Kerze', () => {
  const bars: FormationBar[] = XAUUSD_M15_0925_1008.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
  const ctx = new FormationContext('XAUUSD', { M15: { bars, missing: [] } }, { trend: CHART_TREND_HL2 });
  const full = buildEnvWithoutZones(ctx, bars[bars.length - 1].time + 900, 'M15')!;
  const trend = full.trends.get('M15');
  const key = (pairs: ReturnType<typeof pivotPairs>) => pairs.map((p) => `${p.es}|${p.h1.idx}|${p.h1.price}|${p.first.idx}|${p.first.price}`).join(' ');
  const sweep = pairsSweep();
  const bad: string[] = [];
  let compared = 0;
  for (let k = 60; k < bars.length; k += 3) {
    const env = buildEnvWithoutZones(ctx, bars[k].time + 900, 'M15')!;
    compared++;
    const want = key(pivotPairs(env, 'M15'));
    if (want !== key(pairsAt(trend, k))) bad.push(`Kerze ${k}`);
    if (want !== key(sweep(trend, k))) bad.push(`Lauf, Kerze ${k}`);
  }
  expect(bad).toEqual([]);
  expect(compared).toBeGreaterThan(200);
});
