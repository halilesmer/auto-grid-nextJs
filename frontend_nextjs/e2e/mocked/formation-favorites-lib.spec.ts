/**
 * Filter der Favoriten-Suche ohne Browser (scan.ts): gezählte Formationen (gültig oder im Aufbau), ein Produkt je Formation einmal,
 * Zeitraum „Hepsi“ und Knopf „Zorunlu şartlar“ (nur gültige).
 * FRM-29 Suche über Favoriten und Filter
 */
import { test, expect } from '@playwright/test';
import { favoriteSymbols, favoriteTarget, formedHits, formedSummary, timeframeCount, type FavoritesScope, type FormedHit, type ScanFormation, type ScanHit } from '../../src/lib/formation/scan';
import type { Verdict } from '../../src/lib/formation/types';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-29' }, body);

/** Ein Treffer; `penultimate` setzt den vorletzten Punkt C, ohne den ein Treffer im Aufbau nicht zählt */
function hit(form: ScanFormation, tf: 'D1' | 'H4' | 'H1' | 'M15', verdict: Verdict, penultimate = false): ScanHit {
  const points: Record<string, { time: number; price: number }> = { A: { time: 1, price: 1 } };
  if (penultimate) points.C = { time: 2, price: 1 };
  return { form, tf, candidate: { code: form, side: 'buy', tf, points, checks: [], drawings: [], verdict } };
}

frm('formedHits behält gezählte Treffer, markiert die im Aufbau und nennt jede Formation je Zeitraum einmal', () => {
  const hits = [
    hit('ABCD', 'H4', 'valid'),
    hit('ABCD', 'H4', 'valid'),
    // Im Aufbau ohne vorletzten Punkt zählt nicht (wie das Badge der Einzelansicht)
    hit('GAR', 'H4', 'forming'),
    hit('CRB', 'H4', 'forming', true),
    hit('BAT', 'D1', 'valid'),
    hit('BUT', 'H1', 'invalid', true),
    // Erst im Aufbau, dann gültig: der gültige gilt, an der Stelle des ersten
    hit('CYP', 'M15', 'forming', true),
    hit('CYP', 'M15', 'valid'),
    hit('CYP', 'M15', 'forming', true),
  ];
  expect(formedHits(hits)).toEqual([
    { form: 'ABCD', tf: 'H4' },
    { form: 'CRB', tf: 'H4', forming: true },
    { form: 'BAT', tf: 'D1' },
    { form: 'CYP', tf: 'M15' },
  ]);
});

const results: Record<string, FormedHit[]> = {
  EURUSD: [{ form: 'ABCD', tf: 'H4' }, { form: 'BAT', tf: 'D1' }, { form: 'GAR', tf: 'H1', forming: true }],
  GBPUSD: [{ form: 'ABCD', tf: 'H4' }, { form: 'CDT', tf: 'H4' }],
  USDJPY: [{ form: 'ABCD', tf: 'M15', forming: true }],
  XAUUSD: [],
};
const valid = (tf: FavoritesScope['tf']): FavoritesScope => ({ tf, onlyValid: true });
const all = (tf: FavoritesScope['tf']): FavoritesScope => ({ tf, onlyValid: false });

frm('formedSummary nennt je Zeitraum nur Formationen mit Treffer, in Reihenfolge der Formationen, mit den Produkten', () => {
  expect(formedSummary(results, valid('H4'))).toEqual([
    { form: 'ABCD', symbols: ['EURUSD', 'GBPUSD'] },
    { form: 'CDT', symbols: ['GBPUSD'] },
  ]);
  expect(formedSummary(results, valid('D1'))).toEqual([{ form: 'BAT', symbols: ['EURUSD'] }]);
  expect(formedSummary(results, valid('M15'))).toEqual([]);
  // Ohne „Zorunlu şartlar“ zählen die Treffer im Aufbau mit
  expect(formedSummary(results, all('M15'))).toEqual([{ form: 'ABCD', symbols: ['USDJPY'] }]);
});

frm('formedSummary mit Hepsi fasst alle vier Zeiträume zusammen, ein Produkt je Formation einmal', () => {
  expect(formedSummary(results, valid('ALL'))).toEqual([
    { form: 'ABCD', symbols: ['EURUSD', 'GBPUSD'] },
    { form: 'BAT', symbols: ['EURUSD'] },
    { form: 'CDT', symbols: ['GBPUSD'] },
  ]);
  expect(formedSummary(results, all('ALL'))).toEqual([
    { form: 'ABCD', symbols: ['EURUSD', 'GBPUSD', 'USDJPY'] },
    { form: 'GAR', symbols: ['EURUSD'] },
    { form: 'BAT', symbols: ['EURUSD'] },
    { form: 'CDT', symbols: ['GBPUSD'] },
  ]);
});

frm('timeframeCount zählt Produkte mit mindestens einer Formation im Zeitraum, Hepsi über alle Zeiträume', () => {
  expect(timeframeCount(results, valid('H4'))).toBe(2);
  expect(timeframeCount(results, valid('D1'))).toBe(1);
  expect(timeframeCount(results, valid('H1'))).toBe(0);
  expect(timeframeCount(results, all('H1'))).toBe(1);
  expect(timeframeCount(results, valid('ALL'))).toBe(2);
  expect(timeframeCount(results, all('ALL'))).toBe(3);
});

frm('favoriteSymbols filtert die Tabelle nach Formation und behält die Reihenfolge der Favoriten', () => {
  const favorites = ['XAUUSD', 'GBPUSD', 'EURUSD', 'USDJPY'];
  expect(favoriteSymbols(favorites, results, valid('H4'), null)).toEqual(favorites);
  expect(favoriteSymbols(favorites, results, valid('H4'), 'ABCD')).toEqual(['GBPUSD', 'EURUSD']);
  expect(favoriteSymbols(favorites, results, valid('H4'), 'CDT')).toEqual(['GBPUSD']);
  expect(favoriteSymbols(favorites, results, valid('D1'), 'CDT')).toEqual([]);
  expect(favoriteSymbols(favorites, results, valid('ALL'), 'ABCD')).toEqual(['GBPUSD', 'EURUSD']);
  expect(favoriteSymbols(favorites, results, all('ALL'), 'ABCD')).toEqual(['GBPUSD', 'EURUSD', 'USDJPY']);
});

frm('favoriteTarget: Chart-Zeitraum, wenn die Formation dort steht, sonst der höchste Zeitraum mit Formation', () => {
  // Hepsi: EURUSD hat ABCD auf H4, BAT auf D1, GAR (im Aufbau) auf H1
  expect(favoriteTarget(results.EURUSD, valid('ALL'), null, 'H4')).toEqual({ form: 'ABCD', tf: 'H4' });
  expect(favoriteTarget(results.EURUSD, valid('ALL'), null, 'M15')).toEqual({ form: 'BAT', tf: 'D1' });
  expect(favoriteTarget(results.EURUSD, valid('ALL'), null, null)).toEqual({ form: 'BAT', tf: 'D1' });
  expect(favoriteTarget(results.EURUSD, valid('ALL'), 'ABCD', 'D1')).toEqual({ form: 'ABCD', tf: 'H4' });
  // Ein Treffer im Aufbau zählt nur ohne „Zorunlu şartlar“
  expect(favoriteTarget(results.EURUSD, valid('ALL'), 'GAR', 'H1')).toBeNull();
  expect(favoriteTarget(results.EURUSD, all('ALL'), 'GAR', 'D1')).toEqual({ form: 'GAR', tf: 'H1' });
  // Ein Zeitraum: nur dessen Formationen
  expect(favoriteTarget(results.GBPUSD, valid('H4'), null, 'H4')).toEqual({ form: 'ABCD', tf: 'H4' });
  expect(favoriteTarget(results.GBPUSD, valid('H4'), 'CDT', 'H4')).toEqual({ form: 'CDT', tf: 'H4' });
  expect(favoriteTarget(results.GBPUSD, valid('D1'), null, 'D1')).toBeNull();
  // Ein Chart auf einem Zeitraum ohne Formationssuche (z. B. M5) bleibt, wie bisher
  expect(favoriteTarget(results.GBPUSD, valid('H4'), null, null)).toBeNull();
  expect(favoriteTarget(undefined, valid('ALL'), null, 'H4')).toBeNull();
});
