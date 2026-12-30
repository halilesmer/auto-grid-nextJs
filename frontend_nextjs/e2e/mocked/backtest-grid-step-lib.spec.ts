/**
 * ENG-36: Der Bot-Nachbau im Browser lässt ein Setup mit ungültigem Grid-Schritt (0, negativ,
 * keine Zahl, kleiner als ein point) aus – wie grid_execution/config.extract_zone_config.
 */
import { expect, test } from '@playwright/test';
import { extractZoneConfig, InvalidZoneConfigError } from '../../src/lib/backtest/engine/config';
import { handleSlidingGrid } from '../../src/lib/backtest/engine/handler';
import type { SymbolInfos } from '../../src/lib/backtest/engine/helpers';
import { manageDynamicGrid } from '../../src/lib/backtest/engine/orchestrator';
import { EngineState, type EngineLogEntry } from '../../src/lib/backtest/engine/state';
import type { Broker, ZoneDict } from '../../src/lib/backtest/engine/types';
import type { ZoneSettings } from '../../src/store/types';
import { invalidSteps } from '../../src/utils/zoneHelpers';

const INFOS = {
  USOUSD: { point: 0.001, digits: 3, volume_min: 0.01, volume_max: 100, volume_step: 0.01, trade_tick_value: 1, trade_tick_size: 0.001 },
} as unknown as SymbolInfos;

const zone = (patch: Record<string, unknown> = {}) =>
  ({ symbol: 'USOUSD', order_type: 'BUY', min_price: 90, max_price: 110, grid_step: 0.1, lot_size: 0.01, ...patch }) as unknown as ZoneDict;

const newState = (logs: EngineLogEntry[] = []) => new EngineState(() => 0, (entry) => logs.push(entry));

const INVALID: Array<[string, Record<string, unknown>]> = [
  ['0', { grid_step: 0 }],
  ['negativ', { grid_step: -0.1 }],
  ['kleiner als ein point', { grid_step: 0.0005 }],
  ['null', { grid_step: null }],
  ['leer', { grid_step: '' }],
  ['Betrag 0', { grid_step: 0, step_by_loss: true }],
  ['SELL', { order_type: 'SELL', grid_step: 0 }],
  ['eigener SELL-Schritt 0', { order_type: 'BOTH', sync_buy_sell: false, sell_grid_step: 0 }],
];

for (const [name, patch] of INVALID) {
  test(`Ungültiger Grid-Schritt (${name}) wird abgelehnt`, { tag: '@ENG-36' }, () => {
    expect(() => extractZoneConfig(zone(patch), 0, INFOS, newState())).toThrow(InvalidZoneConfigError);
  });
}

test('Ungenutzte Seite und Fraktal-Modus brauchen keinen Schritt', { tag: '@ENG-36' }, () => {
  expect(() => extractZoneConfig(zone({ sync_buy_sell: false, sell_grid_step: 0 }), 0, INFOS, newState())).not.toThrow();
  expect(() => extractZoneConfig(zone({ entry_mode: 'fractal', grid_step: 0 }), 0, INFOS, newState())).not.toThrow();
  expect(extractZoneConfig(zone({ grid_step: 0.001 }), 0, INFOS, newState()).gridStep).toBeCloseTo(0.001);
});

test('Der Grund steht einmal im Log, nach einer Reparatur erneut', { tag: '@ENG-36' }, () => {
  const logs: EngineLogEntry[] = [];
  const state = newState(logs);
  const run = (z: ZoneDict) => handleSlidingGrid({} as Broker, z, 0, [], [], INFOS, state, 100);
  const broken = zone({ grid_step: 0 });

  for (let i = 0; i < 3; i++) expect(run(broken)).toBe(false);
  expect(logs.filter((l) => l.code === 'config.badStep')).toHaveLength(1);

  // Gültige Konfiguration setzt die Merke zurück (die Broker-Attrappe lässt den Rest scheitern)
  run(zone());
  run(broken);
  expect(logs.filter((l) => l.code === 'config.badStep')).toHaveLength(2);
});

for (const [name, patch, code] of [
  ['Preisgrenzen vertauscht', { min_price: 110, max_price: 90 }, 'config.minNotBelowMax'],
  ['Text als Preis', { max_price: 'abc' }, 'config.badStep'],
  ['leerer Preis', { min_price: null }, 'config.badStep'],
  ['Text als TP', { take_profit: 'abc' }, 'config.badStep'],
] as const) {
  test(`Ein Durchlauf mit ungültiger Zone (${name}) meldet den Grund einmal`, { tag: '@ENG-36' }, () => {
    const logs: EngineLogEntry[] = [];
    const state = newState(logs);
    const broker = {
      positionsGet: () => [],
      ordersGet: () => [],
      symbolInfoTick: () => ({ bid: 100, ask: 100.01, time: 1, time_msc: 1000 }),
    } as unknown as Broker;
    let active = {};
    for (let i = 0; i < 3; i++) active = manageDynamicGrid(broker, [zone(patch)], active, INFOS, state)[1];
    expect(logs.filter((l) => l.level === 'ERROR').map((l) => l.code)).toEqual([code]);
  });
}

test('Oberfläche prüft wie der Bot: fehlendes Feld nimmt den Ersatzwert, Zahl als Text gilt', { tag: '@ENG-36' }, () => {
  const check = (patch: Record<string, unknown>) => invalidSteps(zone(patch) as unknown as ZoneSettings, {}).map((s) => s.field);

  expect(check({ order_type: 'SELL', sync_buy_sell: false, grid_step: 0.1 })).toEqual([]);
  expect(check({ grid_step: undefined })).toEqual([]);
  expect(check({ grid_step: '0.1' })).toEqual([]);
  expect(check({ grid_step: '' })).toEqual(['grid_step']);
  expect(check({ grid_step: null })).toEqual(['grid_step']);
  expect(check({ order_type: 'SELL', sync_buy_sell: false, grid_step: 0.1, sell_grid_step: 0 })).toEqual(['sell_grid_step']);
});
