/** ENG-31: Python-Golden-Folgen und Grenzen der Spread-Entscheidung im Browser. */
import { expect, test } from '@playwright/test';
import { loadGolden, loadScenario, runScenario, scenarioNames } from '../fixtures/parity';
import { tickSpread } from '../../src/lib/backtest/engine/spreadGuard';
import type { SymbolInfos } from '../../src/lib/backtest/engine/helpers';
import { EngineState } from '../../src/lib/backtest/engine/state';
import { spreadGuardError } from '../../src/lib/spreadGuardSettings';

for (const name of scenarioNames().filter((n) => n.startsWith('spread_'))) {
  test(`Spread-Schutz gleicht Python: ${name}`, { tag: '@ENG-31' }, () => {
    const events = runScenario(loadScenario(name));
    expect(events).toEqual(loadGolden(name));
    expect(events.some((e) => e.ev === 'place' || e.ev === 'market')).toBe(true);
    expect(events.some((e) => e.ev === 'cancel')).toBe(true);
  });
}

test('Frische, gleiche Grenze und defekte Kurse', { tag: '@ENG-31' }, () => {
  expect(tickSpread({ bid: 97, ask: 97.01, time: 1000, time_msc: 1000000 }, 1060, 3)).toBe(0.01);
  expect(tickSpread({ bid: 97, ask: 97.01, time: 1000, time_msc: 1000000 }, 1061, 3)).toBeNull();
  expect(tickSpread({ bid: 97, ask: 96, time: 1000, time_msc: 1000000 }, 1000, 3)).toBeNull();
  expect(tickSpread({ bid: 97, ask: NaN, time: 1000, time_msc: 1000000 }, 1000, 3)).toBeNull();
  expect(tickSpread(null, 1000, 3)).toBeNull();
});

test('Unvollständige Felder und Grid mit Fraktal werden abgelehnt', { tag: '@ENG-31' }, () => {
  expect(spreadGuardError({ spread_guard: { enabled: true, mode: 'fixed' } })).toBeTruthy();
  expect(spreadGuardError({ spread_guard: { enabled: true, mode: 'fixed', max_spread: true } })).toBeTruthy();
  expect(spreadGuardError({ entry_mode: 'fractal', spread_guard: { enabled: true, mode: 'grid', grid_percent: 10 } })).toBeTruthy();
  expect(spreadGuardError({ spread_guard: { enabled: true, mode: 'relative', multiplier: 3, bootstrap: 'manual' } })).toBeTruthy();
});


test('Manueller Start lernt auch bei gesperrtem Einstieg', { tag: '@ENG-31' }, () => {
  let now = 1000;
  const state = new EngineState(() => now);
  const guard = state.spreadGuard;
  guard.configure([{ symbol: 'TEST', magic: 200001, spread_guard: { enabled: true, mode: 'relative', multiplier: 3, bootstrap: 'manual', initial_spread: 0.001 } }], {}, state);
  for (let i = 0; i < 60; i++) {
    guard.observe(new Map([['TEST', 0.01]]), now);
    expect(guard.evaluate(200001, 0.01, now)).toBe(false);
    now += 60;
  }
  expect(guard.status.get(200001)).toMatchObject({ samples: 60, reference: 0.01, limit: 0.003, blocked: true });
});

test('Grenzgleichheit, strenge 80 Prozent und 30 Sekunden Erholung', { tag: '@ENG-31' }, () => {
  const state = new EngineState(() => 1000);
  const guard = state.spreadGuard;
  guard.configure([{ symbol: 'TEST', magic: 200001, spread_guard: { enabled: true, mode: 'fixed', max_spread: 0.01 } }], {}, state);
  expect(guard.evaluate(200001, 0.01, 0)).toBe(true);
  expect(guard.evaluate(200001, 0.02, 1)).toBe(false);
  expect(guard.evaluate(200001, 0.008, 2)).toBe(false);
  expect(guard.evaluate(200001, 0.008, 32)).toBe(false);
  expect(guard.evaluate(200001, 0.007, 33)).toBe(false);
  expect(guard.evaluate(200001, null, 62)).toBe(false);
  expect(guard.evaluate(200001, 0.007, 63)).toBe(false);
  expect(guard.evaluate(200001, 0.007, 92)).toBe(false);
  expect(guard.evaluate(200001, 0.007, 93)).toBe(true);
});

test('Normaler Spread 0: Grenze rechnet mit einem Punkt statt 0', { tag: '@ENG-31' }, () => {
  let now = 1000;
  const state = new EngineState(() => now);
  const guard = state.spreadGuard;
  const { symbol } = loadScenario('spread_relative_zero');
  guard.configure([{ symbol: symbol.name, magic: 200001, spread_guard: { enabled: true, mode: 'relative', multiplier: 3, bootstrap: 'wait' } }],
    { [symbol.name]: symbol as unknown as SymbolInfos[string] }, state);
  for (let i = 0; i < 60; i++) {
    guard.observe(new Map([[symbol.name, 0]]), now);
    now += 60;
  }
  guard.evaluate(200001, 0, now);
  expect(guard.status.get(200001)).toMatchObject({ reference: 0, limit: 0.003 });
  expect(guard.evaluate(200001, 0.004, now)).toBe(false);
});

/** Fester Schutz mit Grenze 0,011 bei gelerntem normalem Spread `normal` (1228-A8.3) */
function learnedGuard(normal: number, limit = 0.011) {
  const state = new EngineState(() => 0);
  const guard = state.spreadGuard;
  guard.configure([{ symbol: 'TEST', magic: 200001, spread_guard: { enabled: true, mode: 'fixed', max_spread: limit } }], {}, state);
  for (let i = 0; i < 60; i++) guard.observe(new Map([['TEST', normal]]), i * 60);
  return guard;
}

test('Kein frischer Kurs sperrt ohne Dauersperre; der nächste frische Tick entscheidet', { tag: '@ENG-31' }, () => {
  const guard = learnedGuard(0.01);
  expect(guard.evaluate(200001, 0.01, 3600)).toBe(true);
  expect(guard.evaluate(200001, null, 3700)).toBe(false);
  expect(guard.status.get(200001)).toMatchObject({ blocked: true, reason: 'invalid_tick' });
  expect(guard.evaluate(200001, 0.01, 3701)).toBe(true);
});

test('Sperre öffnet auf normalem Niveau, auch wenn die Grenze nur 110 % beträgt', { tag: '@ENG-31' }, () => {
  const guard = learnedGuard(0.01);
  expect(guard.evaluate(200001, 0.02, 3600)).toBe(false);
  expect(guard.evaluate(200001, 0.01, 3601)).toBe(false);
  expect(guard.evaluate(200001, 0.0105, 3620)).toBe(false); // über normal: 30 s beginnen neu
  expect(guard.evaluate(200001, 0.01, 3621)).toBe(false);
  expect(guard.evaluate(200001, 0.01, 3650)).toBe(false);
  expect(guard.evaluate(200001, 0.01, 3651)).toBe(true);
});

test('Grenze unter dem normalen Spread bleibt gesperrt', { tag: '@ENG-31' }, () => {
  const guard = learnedGuard(0.01, 0.009);
  for (let t = 3600; t < 7200; t += 3) expect(guard.evaluate(200001, 0.01, t)).toBe(false);
});

test('Grenze unter dem normalen Spread behält die 80 %', { tag: '@ENG-31' }, () => {
  const guard = learnedGuard(0.01, 0.009);
  expect(guard.evaluate(200001, 0.01, 3600)).toBe(false);
  for (let t = 3603; t < 3700; t += 3) expect(guard.evaluate(200001, 0.008, t)).toBe(false); // 89 %
  guard.evaluate(200001, 0.007, 3700);
  expect(guard.evaluate(200001, 0.007, 3730)).toBe(true);
});

test('Lernen ist keine Überschreitung: 30 s unter der Grenze reichen', { tag: '@ENG-31' }, () => {
  const guard = new EngineState(() => 0).spreadGuard;
  guard.configure([{ symbol: 'TEST', magic: 200001, spread_guard: { enabled: true, mode: 'relative', multiplier: 1.2, bootstrap: 'wait' } }], {}, new EngineState(() => 0));
  for (let i = 0; i < 60; i++) {
    guard.evaluate(200001, 0.01, i * 60);
    guard.observe(new Map([['TEST', 0.01]]), i * 60);
  }
  for (let i = 0; i < 10; i++) expect(guard.evaluate(200001, i % 2 ? 0.011 : 0.01, 3600 + i * 3)).toBe(false);
  expect(guard.evaluate(200001, 0.011, 3630)).toBe(true);
});

test('Abgelaufene Messwerte ändern den Median erst mit dem nächsten Messwert (wie der Worker)', { tag: '@ENG-31' }, () => {
  const guard = new EngineState(() => 0).spreadGuard;
  guard.configure([{ symbol: 'TEST', magic: 200001, spread_guard: { enabled: true, mode: 'relative', multiplier: 3, bootstrap: 'wait' } }], {}, new EngineState(() => 0));
  for (let i = 0; i < 160; i++) guard.observe(new Map([['TEST', i < 90 ? 0.01 : 0.02]]), i * 60);
  guard.observe(new Map([['TEST', null]]), 86400 + 60 * 60); // 61 alte Messwerte laufen ab, 99 bleiben
  guard.evaluate(200001, 0.01, 86400 + 60 * 60);
  expect(guard.status.get(200001)).toMatchObject({ samples: 99, reference: 0.01 });
  guard.observe(new Map([['TEST', 0.02]]), 86400 + 61 * 60);
  guard.evaluate(200001, 0.01, 86400 + 61 * 60);
  expect(guard.status.get(200001)).toMatchObject({ reference: 0.02 });
});
