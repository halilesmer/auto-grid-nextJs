import { expect, test } from '@playwright/test';

import { zoneSymbolOf } from '../../src/lib/backtest/engine/zoneSelector';
import { brokerSymbol, indexSymbols, sameSymbol, symbolDetailOf, valueOfSymbol } from '../../src/lib/symbolName';
import type { SymbolDetail } from '../../src/store/types';
import { getSymbolConfig, normalizeZoneLots } from '../../src/utils/zoneHelpers';
import { makeZone } from '../fixtures/data';

/** ENG-37 (1227-A3.48): Symbolname in der Schreibweise des Brokers; dieselbe Regel wie worker src/utils/symbol_name.py */
const TAG = { tag: '@ENG-37' };

const symbol = (name: string, over: Partial<SymbolDetail> = {}) =>
  ({ name, digits: 5, point: 0.00001, volume_min: 0.01, volume_max: 100, volume_step: 0.01, ...over }) as SymbolDetail;

test('ein Name in anderer Schreibweise findet das eine Symbol des Brokers', TAG, () => {
  const details = indexSymbols([symbol('EURUSDm', { digits: 3 }), symbol('XAUUSD')]);
  for (const typed of ['EURUSDm', 'EURUSDM', ' eurusdm ']) {
    expect(symbolDetailOf(details, typed)?.name).toBe('EURUSDm');
    expect(brokerSymbol(typed, details)).toBe('EURUSDm');
    expect(sameSymbol(typed, 'EURUSDm', details)).toBe(true);
    expect(getSymbolConfig(typed, details).precision).toBe(3);
  }
  expect(symbolDetailOf(details, 'GBPUSD')).toBeUndefined();
  expect(brokerSymbol('gbpusd', details)).toBe('GBPUSD');
  expect(sameSymbol('EURUSDm', 'XAUUSD', details)).toBe(false);
});

test('zwei Symbole, die sich nur in der Groß-/Kleinschreibung unterscheiden, brauchen den genauen Namen', TAG, () => {
  const details = indexSymbols([symbol('EURUSDM', { volume_min: 0.5 }), symbol('EURUSDm', { volume_min: 0.1 })]);
  expect(Object.values(details).map((s) => s.name).sort()).toEqual(['EURUSDM', 'EURUSDm']);
  expect(symbolDetailOf(details, 'EURUSDM')?.volume_min).toBe(0.5);
  expect(symbolDetailOf(details, 'EURUSDm')?.volume_min).toBe(0.1);
  expect(symbolDetailOf(details, 'eurusdm')).toBeUndefined();
  expect(brokerSymbol('eurusdm', details)).toBe('eurusdm');
  expect(sameSymbol('EURUSDM', 'EURUSDm', details)).toBe(false);
  expect(normalizeZoneLots(makeZone({ symbol: 'EURUSDm', lot_size: 0.01 }), details).lot_size).toBe(0.1);
});

test('Preise des Bots: Namen des Brokers oder (alter Worker) in Großbuchstaben', TAG, () => {
  expect(valueOfSymbol({ EURUSDm: 1.1 }, 'EURUSDM')).toBe(1.1);
  expect(valueOfSymbol({ EURUSDM: 1.1 }, 'EURUSDm')).toBe(1.1);
  expect(valueOfSymbol(undefined, 'EURUSDm')).toBeUndefined();
});

test('der Backtest-Motor behält die Schreibweise, wie der Bot', TAG, () => {
  expect(zoneSymbolOf({ symbol: ' EURUSDm ' })).toBe('EURUSDm');
});
