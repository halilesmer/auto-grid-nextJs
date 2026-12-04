/**
 * 2618 in der Aufzeichnung (1203-P1 Schritt 6): `recheck` rechnet den Stand aus den gespeicherten Eingaben (`run`) auf neuen Kerzen nach und gibt dasselbe wie die volle
 * Analyse. Ein Ziel (1203-P1.9 a): `tp2` ist leer, der Stand endet mit `target` oder `stopped`.
 * Reihen: wie formation-ended-trade-drop-lib.spec.ts (synthetisch, Verkauf mit Berührung in Kerze 50, Ende in Kerze 56).
 */
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { analyze2618 } from '../../src/lib/formation/f2618Checks';
import { historyTrades, recheck } from '../../src/lib/formation/history';
import { H4, barsOf, mirror, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const rec = (title: string, fn: () => void) => test(title, { tag: ['@FRM-08', '@FRM-54'] }, fn);

const STOP: Row[] = zig([120, 100, 130, 112, 129.85, 98, 118.5, 136], 8, 3);
const TARGET: Row[] = zig([120, 100, 130, 112, 129.85, 98, 118.5, 90], 8, 3);

const CASES: [string, Row[], number, number, string][] = [
  ['Stop', STOP, 50, 56, 'stopped'],
  ['Ziel', TARGET, 50, 56, 'target'],
];
for (const [name, rows, entryIdx, end, kind] of CASES) {
  for (const mirrored of [false, true]) {
    rec(`2618 ${name}${mirrored ? ' (Spiegel)' : ''}: recheck gibt auf jedem Teilstück denselben Stand wie die volle Analyse`, () => {
      const data = mirrored ? mirror([...rows]) : [...rows];
      const bars = barsOf(data, H4);
      const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: FIXTURE_TREND });
      const records = historyTrades(ctx, bars[30].time, bars[bars.length - 1].time + H4).filter((r) => r.form === '2618');
      expect(records, '2618-Handel').toHaveLength(1);
      const r = records[0];
      expect(r.status).toBe(kind);
      expect(r.end_time).toBe(bars[end].time);
      expect(r.tp2).toBeNull();
      for (let k = entryIdx; k < bars.length; k++) {
        const re = recheck(r, bars.slice(0, k + 1));
        expect(re, `Kerze ${k}`).not.toBeNull();
        const full = analyze2618(new FormationContext('TEST', { H4: { bars: bars.slice(0, k + 1), missing: [] } }, { trend: FIXTURE_TREND }), bars[k].time + H4)[0].candidate;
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
