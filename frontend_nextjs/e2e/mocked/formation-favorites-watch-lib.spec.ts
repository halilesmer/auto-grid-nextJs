/**
 * Knopf „Takip“ der Favoriten ohne Browser (scan.ts): noch nicht gültig, C-Punkt da (wenn die Formation einen hat),
 * mindestens 3 erfüllte Pflichtregeln; ungültige nie. Höchstens einer der Knöpfe „Zorunlu şartlar“/„Takip“ zählt.
 * FRM-51 Favoriten: Knopf Takip (1202-A1)
 */
import { test, expect } from '@playwright/test';
import { favoriteSymbols, formedHits, formedSummary, timeframeCount, watchesHit, type FavoritesScope, type FormedHit, type ScanFormation, type ScanHit } from '../../src/lib/formation/scan';
import type { Check, CheckState, Verdict } from '../../src/lib/formation/types';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-51' }, body);

const check = (id: string, state: CheckState, extra: Partial<Check> = {}): Check => ({ id, kind: 'required', status: 'confirmed', state, drawings: [], ...extra });

/** Ein Treffer mit `met` erfüllten und einer offenen Pflichtregel; `points` = gesetzte Punkte */
function hit(form: ScanFormation, verdict: Verdict, met: number, points: string[], tf: 'D1' | 'H4' | 'H1' | 'M15' = 'H4', extra: Check[] = []): ScanHit {
  const checks = [...Array.from({ length: met }, (_, i) => check(`${form}-${i + 1}`, 'met')), check(`${form}-99`, 'unmeasurable'), ...extra];
  return { form, tf, candidate: { code: form, side: 'buy', tf, points: Object.fromEntries(points.map((p, i) => [p, { time: i + 1, price: 1 }])), checks, drawings: [], verdict } };
}

frm('watchesHit: im Aufbau mit C und mindestens 3 erfüllten Pflichtregeln', () => {
  expect(watchesHit(hit('BAT', 'forming', 3, ['X', 'A', 'B', 'C']))).toBe(true);
  expect(watchesHit(hit('BAT', 'forming', 4, ['X', 'A', 'B', 'C']))).toBe(true);
  // Nur 2 Regeln erfüllt
  expect(watchesHit(hit('BAT', 'forming', 2, ['X', 'A', 'B', 'C']))).toBe(false);
  // C fehlt: das C-Bein ist nicht fertig
  expect(watchesHit(hit('BAT', 'forming', 4, ['X', 'A', 'B']))).toBe(false);
  // Gültige stehen unter „Zorunlu şartlar“, ungültige nirgends
  expect(watchesHit(hit('BAT', 'valid', 6, ['X', 'A', 'B', 'C', 'D']))).toBe(false);
  expect(watchesHit(hit('BAT', 'invalid', 5, ['X', 'A', 'B', 'C']))).toBe(false);
});

frm('watchesHit: inaktive Regeln zählen nicht mit', () => {
  const inactive = [check('BAT-50', 'met', { inactive: true })];
  expect(watchesHit(hit('BAT', 'forming', 2, ['X', 'A', 'B', 'C'], 'H4', inactive))).toBe(false);
  const bonus = [check('BAT-51', 'met', { kind: 'bonus' })];
  expect(watchesHit(hit('BAT', 'forming', 2, ['X', 'A', 'B', 'C'], 'H4', bonus))).toBe(false);
});

frm('watchesHit: Formationen ohne C-Punkt zählen nur die Regeln (1202-A1.2)', () => {
  // Libra ohne P3 (vorletzter Punkt): zählt nicht als Treffer, steht aber unter Takip
  expect(watchesHit(hit('LIB', 'forming', 3, ['P1', 'P2']))).toBe(true);
  expect(watchesHit(hit('LIB', 'forming', 2, ['P1', 'P2', 'P3']))).toBe(false);
  expect(watchesHit(hit('OBO', 'forming', 3, ['LS', 'H']))).toBe(true);
});

frm('formedHits markiert Takip je Paar und hält Paare ohne gezählten Treffer getrennt', () => {
  const hits = [
    // Gültig und ein zweiter Kandidat im Aufbau mit 3 Regeln auf demselben Paar
    hit('GAR', 'valid', 6, ['X', 'A', 'B', 'C', 'D']),
    hit('GAR', 'forming', 3, ['X', 'A', 'B', 'C']),
    hit('BAT', 'forming', 4, ['X', 'A', 'B', 'C']),
    hit('CRB', 'forming', 2, ['X', 'A', 'B', 'C']),
    hit('LIB', 'forming', 3, ['P1', 'P2']),
    hit('BUT', 'invalid', 5, ['X', 'A', 'B', 'C']),
  ];
  expect(formedHits(hits)).toEqual([
    { form: 'GAR', tf: 'H4', watch: true },
    { form: 'BAT', tf: 'H4', forming: true, watch: true },
    { form: 'CRB', tf: 'H4', forming: true },
    { form: 'LIB', tf: 'H4', forming: true, watch: true, watchOnly: true },
  ]);
});

const results: Record<string, FormedHit[]> = {
  EURUSD: [{ form: 'GAR', tf: 'H4' }, { form: 'BAT', tf: 'H4', forming: true, watch: true }],
  GBPUSD: [{ form: 'CRB', tf: 'H4', forming: true }, { form: 'LIB', tf: 'D1', forming: true, watch: true, watchOnly: true }],
  USDJPY: [{ form: 'GAR', tf: 'H1', watch: true }],
};
const scope = (tf: FavoritesScope['tf'], mode: FavoritesScope['mode']): FavoritesScope => ({ tf, mode });

frm('Takip zählt nur Takip-Paare, Zorunlu şartlar nur gültige, beide los alle gezählten', () => {
  expect(formedSummary(results, scope('H4', 'watch'))).toEqual([{ form: 'BAT', symbols: ['EURUSD'] }]);
  expect(formedSummary(results, scope('H4', 'valid'))).toEqual([{ form: 'GAR', symbols: ['EURUSD'] }]);
  expect(formedSummary(results, scope('H4', 'all'))).toEqual([
    { form: 'GAR', symbols: ['EURUSD'] },
    { form: 'BAT', symbols: ['EURUSD'] },
    { form: 'CRB', symbols: ['GBPUSD'] },
  ]);
  // Libra ohne P3 steht nur unter Takip
  expect(formedSummary(results, scope('D1', 'all'))).toEqual([]);
  expect(formedSummary(results, scope('D1', 'watch'))).toEqual([{ form: 'LIB', symbols: ['GBPUSD'] }]);
  expect(timeframeCount(results, scope('ALL', 'watch'))).toBe(3);
  expect(timeframeCount(results, scope('ALL', 'valid'))).toBe(2);
  expect(favoriteSymbols(['USDJPY', 'EURUSD', 'GBPUSD'], results, scope('ALL', 'watch'), 'GAR')).toEqual(['USDJPY']);
});
