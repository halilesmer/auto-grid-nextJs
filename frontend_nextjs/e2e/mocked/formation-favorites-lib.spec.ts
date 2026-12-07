/**
 * Filter der Favoriten-Suche ohne Browser (scan.ts): gezählte Formationen (gültig oder im Aufbau), ein Produkt je Formation einmal,
 * Zeitraum „Hepsi“ und Knopf „Zorunlu şartlar“ (nur gültige).
 * FRM-29 Suche über Favoriten und Filter
 */
import { test, expect } from '@playwright/test';
import { favoriteSymbols, favoriteTarget, formedHits, formedSummary, newestValidAt, timeframeCount, withOpenTrades, type FavoritesScope, type FormedHit, type ScanFormation, type ScanHit } from '../../src/lib/formation/scan';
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
const valid = (tf: FavoritesScope['tf']): FavoritesScope => ({ tf, mode: 'valid' });
const all = (tf: FavoritesScope['tf']): FavoritesScope => ({ tf, mode: 'all' });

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
  // 1207-A2: mit gewählter Formation nur Produkte mit dieser Formation (gesperrte Zeiträume)
  expect(timeframeCount(results, valid('H4'), 'CDT')).toBe(1);
  expect(timeframeCount(results, valid('D1'), 'CDT')).toBe(0);
});

frm('favoriteSymbols filtert die Tabelle nach Formation und behält die Reihenfolge der Favoriten', () => {
  const favorites = ['XAUUSD', 'GBPUSD', 'EURUSD', 'USDJPY'];
  // 1207-A2: mit „Zorunlu şartlar“ stehen Produkte mit gültiger Formation oben, die übrigen in der Reihenfolge der Liste
  expect(favoriteSymbols(favorites, results, valid('H4'), null)).toEqual(['GBPUSD', 'EURUSD', 'XAUUSD', 'USDJPY']);
  expect(favoriteSymbols(favorites, results, all('H4'), null)).toEqual(favorites);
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
  // 1207-A2: ein gewählter Zeitraum gilt auch, wenn der Chart woanders steht (der Chart folgt ihm erst beim Klick)
  expect(favoriteTarget(results.GBPUSD, valid('H4'), null, null)).toEqual({ form: 'ABCD', tf: 'H4' });
  expect(favoriteTarget(results.GBPUSD, valid('H4'), null, 'D1')).toEqual({ form: 'ABCD', tf: 'H4' });
  expect(favoriteTarget(undefined, valid('ALL'), null, 'H4')).toBeNull();
});

// 1207-A2.1: ein gültiger Treffer bleibt in „Zorunlu şartlar“, bis sein Handel endet; die jüngste Gültigkeit steht oben
frm('withOpenTrades hält offene Handel der Aufzeichnung als gültige Paare, auch wenn die Suche sie nicht mehr zeigt', () => {
  const found = { EURUSD: [{ form: 'ABCD', tf: 'H4', forming: true }] as FormedHit[], GBPUSD: [{ form: 'GAR', tf: 'H1' }] as FormedHit[] };
  const merged = withOpenTrades(found, [
    { symbol: 'EURUSD', form: 'ABCD', tf: 'H4', valid_at: 100 },
    { symbol: 'USDJPY', form: 'BAT', tf: 'D1', valid_at: 300 },
  ]);
  // Die Suche sieht ABCD nur noch im Aufbau, der Handel ist offen: das Paar gilt als gültig
  expect(merged.EURUSD).toEqual([{ form: 'ABCD', tf: 'H4', validAt: 100 }]);
  // Nicht mehr in der Suche: das Paar kommt aus der Aufzeichnung
  expect(merged.USDJPY).toEqual([{ form: 'BAT', tf: 'D1', validAt: 300 }]);
  expect(merged.GBPUSD).toEqual([{ form: 'GAR', tf: 'H1' }]);
  // Die Eingabe bleibt unverändert
  expect(found.EURUSD).toEqual([{ form: 'ABCD', tf: 'H4', forming: true }]);
  expect(withOpenTrades(found, [])).toBe(found);
});

frm('favoriteSymbols sortiert mit Zorunlu şartlar nach der jüngsten Gültigkeit; noch nicht aufgezeichnete stehen ganz oben', () => {
  const merged = withOpenTrades({ GBPUSD: [{ form: 'GAR', tf: 'H1' }] as FormedHit[] }, [
    { symbol: 'EURUSD', form: 'ABCD', tf: 'H4', valid_at: 100 },
    { symbol: 'USDJPY', form: 'BAT', tf: 'D1', valid_at: 300 },
  ]);
  const favorites = ['XAUUSD', 'EURUSD', 'USDJPY', 'GBPUSD'];
  expect(favoriteSymbols(favorites, merged, valid('ALL'), null)).toEqual(['GBPUSD', 'USDJPY', 'EURUSD', 'XAUUSD']);
  expect(newestValidAt(merged.GBPUSD, valid('ALL'), null)).toBe(Infinity);
  expect(newestValidAt(merged.USDJPY, valid('ALL'), null)).toBe(300);
  expect(newestValidAt(merged.USDJPY, valid('H4'), null)).toBeNull();
  expect(newestValidAt(merged.XAUUSD, valid('ALL'), null)).toBeNull();
  // Takip und „alle“ behalten die Reihenfolge der Liste
  expect(favoriteSymbols(favorites, merged, all('ALL'), null)).toEqual(favorites);
});
