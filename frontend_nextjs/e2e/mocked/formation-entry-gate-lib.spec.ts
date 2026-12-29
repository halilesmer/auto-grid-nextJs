/**
 * Einstiegs-Tor und zweiter Einstieg (1214-A2): kein Handel bei CRV unter 1 (A2.2.1 = A, Regelbuch HDL-02; genau 1 eröffnet), bei einem Risiko unter dem Spread der
 * Einstiegskerze (A2.8.1 = A; genau der Spread eröffnet) und, nach dem Tor mit CRV unter 1, der Einstieg mit der Umkehrkerze der tieferen Zeiteinheit (A2.3.1 = A, SIG-29):
 * Schluss eines volumenstarken Engulf im Bereich zwischen Einstieg und Stop, Stop jenseits der Engulf-Zone, Ziel unverändert. Das Fenster schließt mit dem Ziel oder einem
 * Schluss jenseits des Stops; kein Einstieg ändert sich später (kausal). Eine Basis ohne Handel ist mit ihrer Kerze verbraucht (`usedUpBefore`).
 *
 * Reihen: H4 ruhig um 100,2 (Schlüsse weit über dem Stop 97, Hochs unter den Zielen). H1 ab der Berührung (H4-Kerze 40 = H1-Kerze 160) im Bereich 99,5; in H1 168 eine volumenstarke
 * Abwärtskerze, in H1 169 der Engulf (Schluss 99,15 über ihrem Hoch 99,05, Tief 98,4). Beide liegen in H4-Kerze 42 (H1 168 bis 171), die mit H1 171 schließt.
 * FRM-75
 */
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { openEntry, secondEntryOf, usedUpBefore, type DirectEntry } from '../../src/lib/formation/entryOpen';
import { buildEnv } from '../../src/lib/formation/reasons';
import { entryGate } from '../../src/lib/formation/trade';
import { withTrade } from '../../src/lib/formation/tradeApply';
import { invalidAtEntry } from '../../src/lib/formation/scan';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { named } from '../fixtures/formation-trend';
import { readFileSync } from 'node:fs';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';
import { layoutDrawings } from '../../src/lib/formation/drawingLayout';
import { H1, H4, barsOf, mirror, plain, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const t75 = (name: string, fn: () => void) => test(name, { tag: '@FRM-75' }, fn);

const K = 40;
const h4Rows = (): Row[] => Array.from({ length: 60 }, () => plain(100.2, 100.2));
/** H1-Reihe: vor der Berührung ruhig um 100,5, danach im Bereich 99,5; `engulf` legt die Abwärtskerze (168) und den Engulf (169) */
function h1Rows(o: { engulfLow?: number; engulf?: boolean } = {}): Row[] {
  const rows: Row[] = Array.from({ length: 240 }, (_, k) => (k < 4 * K ? plain(100.5, 100.5) : plain(99.5, 99.5)));
  if (o.engulf !== false) {
    rows[168] = [99.0, 99.05, 98.4, 98.45];
    rows[169] = [98.45, 99.2, o.engulfLow ?? 98.4, 99.15];
  }
  return rows;
}
const ctxOf = (h4: Row[], h1: Row[], tweak?: (bars: FormationBar[]) => void) => {
  const bars = barsOf(h4, H4);
  tweak?.(bars);
  return new FormationContext('TEST', { H4: bars, H1: barsOf(h1, H1) }, { trend: FIXTURE_TREND });
};
const envAt = (ctx: FormationContext, t: number) => buildEnv(ctx, t, 'H4')!;
/** Direkter Kauf an der Berührung (H4 40): Einstieg 100, Stop 97, Ziel 102 → CRV 0,67 */
const DIRECT: DirectEntry = { idx: K, by: 'touch', entry: 100, stop: 97, tp1: 102, second: true };
const AFTER = 200 * H1;

t75('entryGate: CRV unter 1 → crv; genau 1 (auch in Dezimalzahlen) und darüber → Einstieg; ohne Ziel keine CRV-Sperre', () => {
  expect(entryGate({ entry: 100, stop: 90, tp1: 105 }, 'buy')).toBe('crv');
  expect(entryGate({ entry: 100, stop: 110, tp1: 95.5 }, 'sell')).toBe('crv');
  expect(entryGate({ entry: 100, stop: 90, tp1: 110 }, 'buy')).toBeNull();
  expect(entryGate({ entry: 1.1, stop: 1.09, tp1: 1.11 }, 'buy')).toBeNull();
  expect(entryGate({ entry: 0.83669, stop: 0.83721, tp1: 0.83617 }, 'sell')).toBeNull();
  expect(entryGate({ entry: 100, stop: 90, tp1: 125 }, 'buy')).toBeNull();
  expect(entryGate({ entry: 100, stop: 90, tp1: null }, 'buy')).toBeNull();
  // ein Ziel hinter dem Einstieg ist erst recht kein Handel
  expect(entryGate({ entry: 100, stop: 90, tp1: 99 }, 'buy')).toBe('crv');
});

t75('entryGate: Risiko unter dem Spread → spread; genau der Spread → Einstieg; ohne Spread keine Sperre; ohne Risiko bleibt es noRisk', () => {
  // 12 Punkte Spread bei 5 Stellen: 12 × 0,00001 = 0,00012000000000000002
  const spread = 12 * 0.00001;
  expect(entryGate({ entry: 1.23456, stop: 1.23445, tp1: 1.235, spread }, 'buy')).toBe('spread');
  expect(entryGate({ entry: 1.23456, stop: 1.23444, tp1: 1.235, spread }, 'buy')).toBeNull();
  expect(entryGate({ entry: 1.23456, stop: 1.23467, tp1: 1.234, spread }, 'sell')).toBe('spread');
  expect(entryGate({ entry: 1.23456, stop: 1.23445, tp1: 1.235 }, 'buy')).toBeNull();
  expect(entryGate({ entry: 1.23456, stop: 1.23445, tp1: 1.235, spread: null }, 'buy')).toBeNull();
  expect(entryGate({ entry: 1.23456, stop: 1.23456, tp1: 1.235, spread }, 'buy')).toBe('noRisk');
});

t75('openEntry: genau der Spread eröffnet; ein Risiko unter dem Spread wartet auf die Umkehrkerze (1216-A14.2 = B), ohne sie bleibt die Basis im Aufbau', () => {
  const at = (spread: number, rows = h1Rows()) => envAt(ctxOf(h4Rows(), rows, (b) => (b[K].spread = spread)), AFTER);
  // Einstieg 100, Stop 97 (Risiko 3), Ziel 106: das CRV (2) lässt den direkten Einstieg zu; nur der Spread der Einstiegskerze sperrt
  const d: DirectEntry = { idx: K, by: 'touch', entry: 100, stop: 97, tp1: 106, second: true };
  expect(openEntry(at(3), 'H4', 'buy', d)).toMatchObject({ open: true, entry: 100, stop: 97, idx: K });
  // Zustand 1: der Spread sperrt, keine Umkehrkerze → die Basis wartet (nicht verbraucht)
  expect(openEntry(at(3.5, h1Rows({ engulf: false })), 'H4', 'buy', d)).toEqual({ open: false, block: { by: 'spread', wait: true, idx: K, tf: 'H1' } });
  // Zustand 2: die Umkehrkerze (Schluss 99,15, Stop 98,4, Risiko 0,75; ihre Kerze trägt keinen Spread) öffnet den Handel
  expect(openEntry(at(3.5), 'H4', 'buy', d)).toEqual({ open: true, entry: 99.15, stop: 98.4, idx: 42, by: 'touch', reversal: { tf: 'H1', time: 169 * H1 } });
  // das Tor misst neu: hat die Umkehrkerze selbst einen Spread über dem Risiko, schließt das Fenster in ihrer Kerze
  const h4 = barsOf(h4Rows(), H4);
  h4[K].spread = 3.5;
  const h1 = barsOf(h1Rows(), H1);
  h1[169].spread = 1;
  const ctx = new FormationContext('TEST', { H4: h4, H1: h1 }, { trend: FIXTURE_TREND });
  expect(openEntry(envAt(ctx, AFTER), 'H4', 'buy', d)).toEqual({ open: false, block: { by: 'spread', endIdx: 42, idx: K, tf: 'H1' } });
});

t75('openEntry: Stop auf dem Einstieg (kein Risiko) wartet ebenso auf die Umkehrkerze; ohne sie bleibt die Basis im Aufbau', () => {
  const none: DirectEntry = { idx: K, by: 'touch', entry: 100, stop: 100, tp1: 103, second: true };
  const flat: Row[] = Array.from({ length: 240 }, () => plain(100.5, 100.5));
  expect(openEntry(envAt(ctxOf(h4Rows(), flat), AFTER), 'H4', 'buy', none)).toEqual({ open: false, block: { by: 'noRisk', wait: true, idx: K, tf: 'H1' } });
});

t75('Zweiter Einstieg: mit der Umkehrkerze der tieferen ZE öffnet der Handel am Schluss des Engulf, Stop jenseits der Engulf-Zone, Einstiegskerze = ihre H4-Kerze', () => {
  const o = openEntry(envAt(ctxOf(h4Rows(), h1Rows()), AFTER), 'H4', 'buy', DIRECT);
  expect(o).toEqual({ open: true, entry: 99.15, stop: 98.4, idx: 42, by: 'touch', reversal: { tf: 'H1', time: 169 * H1 } });
});

t75('Zweiter Einstieg: CRV unter 1 auch mit der Umkehrkerze → kein Handel, das Fenster schließt in ihrer Kerze', () => {
  // Engulf-Tief 97,5: Risiko 1,65, Gewinn bis 100,5 nur 1,35
  const o = openEntry(envAt(ctxOf(h4Rows(), h1Rows({ engulfLow: 97.5 })), AFTER), 'H4', 'buy', { ...DIRECT, tp1: 100.5 });
  expect(o).toEqual({ open: false, block: { by: 'crv', endIdx: 42, idx: K, tf: 'H1' } });
});

t75('Zweiter Einstieg: erreicht ein Docht das Ziel oder den Not-SL vor dem Engulf, oder schließt eine H4-Kerze jenseits des Stops, gibt es keinen Handel', () => {
  const target = h1Rows();
  target[165] = [99.5, 102.1, 99.4, 99.5];
  expect(openEntry(envAt(ctxOf(h4Rows(), target), AFTER), 'H4', 'buy', DIRECT)).toEqual({ open: false, block: { by: 'crv', endIdx: 41, idx: K, tf: 'H1' } });
  const h4 = h4Rows();
  h4[41] = [100.2, 100.3, 96.8, 96.9];
  expect(openEntry(envAt(ctxOf(h4, h1Rows()), AFTER), 'H4', 'buy', DIRECT)).toEqual({ open: false, block: { by: 'crv', endIdx: 41, idx: K, tf: 'H1' } });
  // ein Docht am Not-SL (Stop 97 − ATR 0,2 der ruhigen H4-Kerzen) ohne Schluss jenseits des Stops schließt das Fenster ebenso, wie er den direkten Handel beendet hätte
  const wick = h1Rows();
  wick[165] = [99.5, 99.6, 96.5, 99.5];
  expect(openEntry(envAt(ctxOf(h4Rows(), wick), AFTER), 'H4', 'buy', DIRECT)).toEqual({ open: false, block: { by: 'crv', endIdx: 41, idx: K, tf: 'H1' } });
});

t75('1227-A3.47: ein Ziel, das der Preis in der Einstiegskerze vor der Berührung erreicht hat, schließt das Fenster nicht; nach der Berührung schließt es', () => {
  const entered = { open: true, entry: 99.15, stop: 98.4, idx: 42, by: 'touch', reversal: { tf: 'H1', time: 169 * H1 } };
  const closed = { open: false, block: { by: 'crv', endIdx: K, idx: K, tf: 'H1' } };
  const open = (rows: Row[], d: DirectEntry = DIRECT, side: 'buy' | 'sell' = 'buy', h4 = h4Rows()) => openEntry(envAt(ctxOf(h4, rows), AFTER), 'H4', side, d);
  // H1 160 (erste der Einstiegskerze): Hoch am Ziel, Tief noch über dem Einstieg; H1 161 berührt den Einstieg
  const before = h1Rows();
  before[160] = [101, 102.1, 100.4, 100.5];
  expect(open(before)).toEqual(entered);
  // dieselbe Kerze am Ende der Einstiegskerze: der Einstieg (H1 160) liegt davor, das Ziel zählt
  const after = h1Rows();
  after[163] = [99.5, 102.1, 99.4, 99.5];
  expect(open(after)).toEqual(closed);
  // Ziel und Einstieg in derselben H1-Kerze: die Reihenfolge ist offen, das Fenster bleibt offen
  const both = h1Rows();
  both[160] = [101, 102.1, 99.4, 99.5];
  expect(open(both)).toEqual(entered);
  // … außer sie ist sicher: die Kerze öffnet schon am Einstieg oder schließt am Ziel
  const opensAt = h1Rows();
  opensAt[160] = [99.8, 102.1, 99.4, 99.5];
  expect(open(opensAt)).toEqual(closed);
  // die Eröffnung ist Bid, der Kauf füllt am Ask: mit Spread 0,3 liegt der Ask zur Eröffnung (100,1) noch über dem Einstieg, die Reihenfolge bleibt offen
  const askAbove = ctxOf(h4Rows(), opensAt);
  const h1 = askAbove.view('H1', AFTER)!.bars;
  h1[160].bidLow = h1[160].low;
  h1[160].askLow = h1[160].low + 0.3;
  expect(openEntry(envAt(askAbove, AFTER), 'H4', 'buy', DIRECT)).toEqual(entered);
  const closesAt = h1Rows();
  closesAt[160] = [101, 102.2, 99.4, 102.1];
  expect(open(closesAt)).toEqual(closed);
  // fehlt der tieferen Zeiteinheit die Kerze mit der Berührung, schließt die Einstiegskerze das Fenster nicht
  const noTouch = h1Rows();
  noTouch[160] = [101, 102.1, 100.4, 100.5];
  for (const i of [161, 162, 163]) noTouch[i] = plain(100.5, 100.5);
  expect(open(noTouch)).toEqual(entered);
  // Verkauf: Spiegelbild
  expect(open(mirror(before), { ...DIRECT, entry: 100, stop: 103, tp1: 98 }, 'sell', mirror(h4Rows()))).toEqual({ ...entered, entry: 100.85, stop: 101.6 });
});

t75('1227-A3.47: ein gemerkter Stand (dieselbe Reihe, wachsende Ansicht) gibt dasselbe Ergebnis wie eine neue Suche', () => {
  const rows = h1Rows();
  rows[160] = [101, 102.1, 100.4, 100.5];
  rows[162] = [99.5, 102.1, 99.4, 99.5];
  const one = ctxOf(h4Rows(), rows);
  for (const t of [164, 165, 168, 172, 200]) {
    const got = openEntry(envAt(one, t * H1), 'H4', 'buy', DIRECT);
    expect(got, `H1 ${t}`).toEqual(openEntry(envAt(ctxOf(h4Rows(), rows), t * H1), 'H4', 'buy', DIRECT));
    // das Ziel in H1 162 liegt nach der Berührung in H1 161
    expect(got).toEqual({ open: false, block: { by: 'crv', endIdx: K, idx: K, tf: 'H1' } });
  }
});

t75('Sperre durch eine Regel (veto, 1216-A14.1.2): auch bei CRV über 1 kein direkter Einstieg, die Umkehrkerze der tieferen ZE öffnet; ohne sie wartet die Basis; ohne veto öffnet der direkte Einstieg', () => {
  // Einstieg 100, Stop 97, Ziel 106: CRV 2, das Tor lässt den direkten Einstieg zu
  const good: DirectEntry = { ...DIRECT, tp1: 106 };
  const env = envAt(ctxOf(h4Rows(), h1Rows()), AFTER);
  expect(openEntry(env, 'H4', 'buy', good)).toMatchObject({ open: true, entry: 100, stop: 97, idx: K });
  expect(openEntry(env, 'H4', 'buy', { ...good, veto: '2618-10' })).toEqual({ open: true, entry: 99.15, stop: 98.4, idx: 42, by: 'touch', reversal: { tf: 'H1', time: 169 * H1 } });
  const noEngulf = envAt(ctxOf(h4Rows(), h1Rows({ engulf: false })), AFTER);
  expect(openEntry(noEngulf, 'H4', 'buy', { ...good, veto: '2618-10' })).toEqual({ open: false, block: { by: 'veto', rule: '2618-10', wait: true, idx: K, tf: 'H1' } });
  // das Ziel erreicht vor der Umkehrkerze: das Fenster schließt, die Basis ist verbraucht
  const target = h1Rows({ engulf: false });
  target[165] = [99.5, 106.1, 99.4, 99.5];
  expect(openEntry(envAt(ctxOf(h4Rows(), target), AFTER), 'H4', 'buy', { ...good, veto: '2618-10' })).toEqual({ open: false, block: { by: 'veto', rule: '2618-10', endIdx: 41, idx: K, tf: 'H1' } });
  // Spread an der Berührung zusätzlich zur Regel: die Umkehrkerze öffnet, ohne sie wartet die Basis (1216-A14.2 = B)
  const spread = envAt(ctxOf(h4Rows(), h1Rows(), (b) => (b[K].spread = 5)), AFTER);
  expect(openEntry(spread, 'H4', 'buy', { ...good, veto: '2618-10' })).toMatchObject({ open: true, entry: 99.15, stop: 98.4, idx: 42 });
});

t75('Zweiter Einstieg ohne Kerzen der tieferen ZE: das Fenster schließt mit Ziel oder Stop der H4-Kerzen, eine Umkehrkerze gibt es nicht', () => {
  const h4 = h4Rows();
  const only = (rows: Row[]) => buildEnv(new FormationContext('TEST', { H4: barsOf(rows, H4) }, { trend: FIXTURE_TREND }), AFTER, 'H4')!;
  expect(openEntry(only(h4), 'H4', 'buy', DIRECT)).toEqual({ open: false, block: { by: 'crv', wait: true, idx: K } });
  h4[44] = [100.2, 102.2, 100.1, 100.2];
  expect(openEntry(only(h4), 'H4', 'buy', DIRECT)).toEqual({ open: false, block: { by: 'crv', endIdx: 44, idx: K } });
});

t75('Zweiter Einstieg: ohne Umkehrkerze wartet die Basis; ein Engulf in einer noch offenen H4-Kerze zählt erst mit ihrem Schluss', () => {
  expect(openEntry(envAt(ctxOf(h4Rows(), h1Rows({ engulf: false })), AFTER), 'H4', 'buy', DIRECT)).toEqual({ open: false, block: { by: 'crv', wait: true, idx: K, tf: 'H1' } });
  const ctx = ctxOf(h4Rows(), h1Rows());
  // H1 169 ist zu, H4 42 noch offen
  expect(secondEntryOf(envAt(ctx, 170 * H1), 'H4', 'buy', { ...DIRECT, tp1: 102 })).toEqual({ kind: 'waiting' });
  expect(secondEntryOf(envAt(ctx, 172 * H1), 'H4', 'buy', { ...DIRECT, tp1: 102 })).toMatchObject({ kind: 'entered', idx: 42, entry: 99.15 });
});

t75('Zweiter Einstieg ist kausal: zu jedem Schluss davor wartet er, ab der Einstiegskerze bleibt derselbe Einstieg (vorwärts und rückwärts gerechnet)', () => {
  const ctx = ctxOf(h4Rows(), h1Rows());
  const times = Array.from({ length: 80 }, (_, i) => (K + 1 + i / 4) * H4).filter((t) => t % H1 === 0);
  const forward = times.map((t) => JSON.stringify(openEntry(envAt(ctx, t), 'H4', 'buy', DIRECT)));
  const backward = [...times].reverse().map((t) => JSON.stringify(openEntry(envAt(ctx, t), 'H4', 'buy', DIRECT))).reverse();
  expect(backward).toEqual(forward);
  const opened = JSON.stringify({ open: true, entry: 99.15, stop: 98.4, idx: 42, by: 'touch', reversal: { tf: 'H1', time: 169 * H1 } });
  // zum Schluss der Einstiegskerze K selbst trägt die wartende Basis `now` (sie weicht dort einem Handel derselben Kerze)
  const waiting = (t: number) => JSON.stringify({ open: false, block: { by: 'crv', wait: true, idx: K, tf: 'H1', ...(t < (K + 2) * H4 ? { now: true } : {}) } });
  times.forEach((t, i) => expect(forward[i]).toBe(t >= 43 * H4 ? opened : waiting(t)));
});

t75('Ohne zweiten Einstieg (Harmoniken, CDT mit Bestätigungskerze) verbraucht CRV unter 1 die Basis mit der Einstiegskerze', () => {
  expect(openEntry(envAt(ctxOf(h4Rows(), h1Rows()), AFTER), 'H4', 'buy', { ...DIRECT, second: false })).toEqual({ open: false, block: { by: 'crv', endIdx: K, idx: K } });
});

const candidate = (code: string): Candidate => ({ code, side: 'buy', tf: 'H4', points: {}, checks: [], drawings: [], verdict: 'valid' });

t75('withTrade: CRV unter 1 ohne Umkehrkerze → Werte bleiben, kein Stand, Grund crv (wartend); genau 1 → Stand ab der Einstiegskerze', () => {
  const env = envAt(ctxOf(h4Rows(), h1Rows({ engulf: false })), AFTER);
  const run = { entryIdx: K, fixed: true as const, entryBy: 'touch' as const };
  const below = withTrade(candidate('OBO'), env, 'H4', { entry: 100, stop: 97, tp1: 102, reason: {}, single: true }, true, run).trade!;
  expect(below).toMatchObject({ entry: 100, stop: 97, tp1: 102, blocked: { by: 'crv', wait: true, idx: K, tf: 'H1' } });
  expect(below.status).toBeUndefined();
  expect(below.entryIdx).toBeUndefined();
  expect(below.sig29).toMatchObject({ state: 'unmet' });
  const one = withTrade(candidate('OBO'), env, 'H4', { entry: 100, stop: 97, tp1: 103, reason: {}, single: true }, true, run).trade!;
  expect(one.blocked).toBeUndefined();
  expect(one).toMatchObject({ entry: 100, entryIdx: K, sig29: { state: 'met', value: 1 } });
  expect(one.status).toBeDefined();
  // vor dem Einstieg (ohne Lauf): Formation mit zweitem Einstieg wartet, Harmonik nicht
  expect(withTrade(candidate('OBO'), env, 'H4', { entry: 100, stop: 97, tp1: 102, reason: {} }, true).trade!.blocked).toEqual({ by: 'crv', wait: true, tf: 'H1' });
  expect(withTrade(candidate('GAR'), env, 'H4', { entry: 100, stop: 97, tp1: 102, reason: {} }, false).trade!.blocked).toEqual({ by: 'crv' });
});

t75('withTrade: mit der Umkehrkerze Einstieg und Stop der Kerze, Einstiegskerze 42, SIG-29 ☑ mit dem CRV des direkten Einstiegs; Harmonik ohne zweiten Einstieg', () => {
  const env = envAt(ctxOf(h4Rows(), h1Rows()), AFTER);
  const tr = withTrade(candidate('LIB'), env, 'H4', { entry: 100, stop: 97, tp1: 102, reason: {}, single: true }, true, { entryIdx: K, fixed: true, entryBy: 'touch' }).trade!;
  expect(tr).toMatchObject({ entry: 99.15, stop: 98.4, tp1: 102, entryIdx: 42, reversal: { tf: 'H1', time: 169 * H1 }, sig29: { state: 'met' } });
  expect(tr.sig29!.value).toBeCloseTo(2 / 3, 9);
  expect(tr.status).toBeDefined();
  expect(tr.blocked).toBeUndefined();
  const second = withTrade(candidate('CDT'), env, 'H4', { entry: 100, stop: 97, tp1: 102, reason: {}, single: true }, true, { entryIdx: K, fixed: true, entryBy: 'touch', second: false }).trade!;
  expect(second).toMatchObject({ entry: 100, blocked: { by: 'crv', endIdx: K, idx: K } });
});

t75('usedUpBefore: eine Basis ohne Handel ist nach ihrer Kerze verbraucht, wartend nie; ein Stand oder „invalid“ zählt nicht', () => {
  const c = (blocked: NonNullable<Candidate['trade']>['blocked'], status?: object) =>
    ({ trade: { entry: 1, stop: 0, emergencyStop: null, tp1: 2, reason: {}, blocked, ...(status ? { status } : {}) } }) as unknown as Candidate;
  expect(usedUpBefore(c({ by: 'crv', endIdx: 10 }), 11)).toBe(true);
  expect(usedUpBefore(c({ by: 'crv', endIdx: 10 }), 10)).toBe(false);
  expect(usedUpBefore(c({ by: 'crv', wait: true }), 50)).toBe(false);
  expect(usedUpBefore(c({ by: 'invalid', endIdx: 1 }), 50)).toBe(false);
  expect(usedUpBefore(c(undefined), 50)).toBe(false);
});

t75('invalidAtEntry (1214-A2.5.1): ungültig mit Stand → Grund „invalid“ mit der ersten Regel, der Stand bleibt für die Auswahl; gültig, im Aufbau und ohne Stand bleiben', () => {
  const status = { kind: 'open', entryTime: 0 };
  const base = { ...candidate('OBO'), trade: { entry: 1, stop: 0, emergencyStop: null, tp1: 2, reason: {}, status, entryIdx: 3 } } as unknown as Candidate;
  const invalid = invalidAtEntry({ ...base, verdict: 'invalid', invalidBy: ['OBO-12', 'OBO-01'] });
  expect(invalid.trade).toMatchObject({ entry: 1, stop: 0, tp1: 2, status, entryIdx: 3, blocked: { by: 'invalid', rule: 'OBO-12' } });
  expect(invalidAtEntry(base)).toBe(base);
  const forming = { ...base, verdict: 'forming' as const };
  expect(invalidAtEntry(forming)).toBe(forming);
  const noStatus = { ...base, verdict: 'invalid' as const, trade: { ...base.trade!, status: undefined } };
  expect(invalidAtEntry(noStatus)).toBe(noStatus);
});

t75('Regel B gilt auch für eine wartende Basis: ein Dreieck mit CRV unter 1 (direkter Einstieg 208, damals nicht gezeigt) verdrängt den Handel der Schale in Kerze 212 nicht (bat-sell-h4-01)', () => {
  const path = 'e2e/fixtures/formation/bat-sell-h4-01.json';
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const bars = fx.bars.slice(0, Math.floor((fx.bars.length - 1) * 0.8) + 1);
  const ctx = new FormationContext(fx.symbol, { H4: bars }, { trend: DEFAULT_TREND_SETTINGS });
  const shown = (k: number) => analyzeTdf(ctx, bars[k].time + H4).find((a) => a.tf === 'H4')!.candidate;
  // ohne Regel B für die wartende Basis zeigte Kerze 212 das Ende des alten Handels (176) und die Schale wäre für immer verborgen
  for (const k of [212, 214, bars.length - 1]) expect(shown(k).trade, `Kerze ${k}`).toMatchObject({ entry: 180.482, entryIdx: 212 });
});

t75('Grafik: beim zweiten Einstieg steht die Stop-Schrift (Z-OBO-06, Z-LIB-05, Z-2618-04) am Stop des Handels, wie im Handelsblock; ohne zweiten Einstieg am Stop der Formation', () => {
  const T = 40 * H4;
  const stopLabel = { id: 'Z-OBO-06', tool: 'label', anchors: [{ time: T, price: 110 }], rules: ['OBO-13'], side: 'sell', label: 'stop' } as const;
  const base = { points: {}, drawings: [stopLabel], verdict: 'valid', side: 'sell', checks: [] } as unknown as Candidate;
  const trade = { entry: 105, stop: 107, tp1: 100, entryIdx: 39 };
  const labelY = (c: Candidate) => {
    const g = layoutDrawings({ candidate: c, form: 'OBO', width: 500, lastBar: { time: T, close: 104 }, x: (t) => t / H4, y: (p) => 300 - p, yRsi: (v) => v, text: (k) => k, fmt: (n) => String(n) }).find((x) => x.id === 'Z-OBO-06')!;
    const p = g.prims.find((x) => x.kind === 'text')!;
    return p.kind === 'text' ? p.y : NaN;
  };
  // Schrift 4 px über der Linie (y = 300 − Preis)
  expect(labelY({ ...base, trade: { ...trade, reversal: { tf: 'H1', time: T - 3600 } } } as Candidate)).toBe(300 - 107 - 4);
  expect(labelY({ ...base, trade } as Candidate)).toBe(300 - 110 - 4);
});
