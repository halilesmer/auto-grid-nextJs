/**
 * Gedächtnis der Formationssuche je Tab (1216-A2.3): Chart und Favoritensuche legen ihr Ergebnis ab, der Chart zeigt es beim Wiederöffnen sofort.
 * FRM-48 Formationssuche auf Nachfrage
 */
import { expect, test } from '@playwright/test';
import { clearScanMemory, recallFreshScan, recallScan, rememberScan, SCAN_MEMORY_MAX, SCAN_MEMORY_SLOT, scanMemoFresh, scanMemoryKey, scanTrendKey, subscribeScanMemory, type ScanMemo } from '../../src/lib/formation/scanMemory';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { DEFAULT_FORMATION_RULES } from '../../src/lib/formation/rules';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-48' }, fn);
const memo = (scanAt: number, ms = 1, savedAt = 0): ScanMemo => ({ hits: [], atr: { H4: 0.001 }, scanAt, scanMs: ms, digits: 5, savedAt });

test.beforeEach(() => clearScanMemory());

frm('Schlüssel: Konto, Produkt ohne Groß/klein, live oder Zeitpunkt, Trend-/Regelstand', () => {
  expect(scanMemoryKey('7', 'eurusd', null, 'T1')).toBe(scanMemoryKey('7', 'EURUSD', null, 'T1'));
  expect(scanMemoryKey('7', 'EURUSD', null, 'T1')).not.toBe(scanMemoryKey('7', 'EURUSD', 1_700_000_000, 'T1'));
  expect(scanMemoryKey('7', 'EURUSD', null, 'T1')).not.toBe(scanMemoryKey('7', 'EURUSD', null, 'T2'));
  expect(scanMemoryKey('7', 'EURUSD', null, 'T1')).not.toBe(scanMemoryKey('8', 'EURUSD', null, 'T1'));
});

frm('Ein neueres Ergebnis ersetzt ein älteres, ein älteres kein neueres; dasselbe Objekt, solange nichts geschrieben wird', () => {
  const key = scanMemoryKey('7', 'EURUSD', null, 'T1');
  expect(recallScan(key)).toBeNull();
  const first = memo(100);
  rememberScan(key, first);
  expect(recallScan(key)).toBe(first);
  expect(recallScan(key)).toBe(recallScan(key));
  rememberScan(key, memo(90));
  expect(recallScan(key)).toBe(first);
  const same = memo(100, 5);
  rememberScan(key, same);
  expect(recallScan(key)).toBe(same);
  const newer = memo(200);
  rememberScan(key, newer);
  expect(recallScan(key)).toBe(newer);
});

frm('Trend-/Regelstand: Voreinstellung ohne Regelanhang, eine andere Regel ändert den Schlüssel', () => {
  const base = scanTrendKey(DEFAULT_TREND_SETTINGS, DEFAULT_FORMATION_RULES);
  expect(base).not.toContain('|r');
  expect(scanTrendKey({ ...DEFAULT_TREND_SETTINGS, minSize: DEFAULT_TREND_SETTINGS.minSize + 0.25 }, DEFAULT_FORMATION_RULES)).not.toBe(base);
});

frm('Voll: ein Stand in der Vergangenheit geht vor einem Live-Ergebnis', () => {
  const past = scanMemoryKey('7', 'PAST', 1_700_000_000, 'T1');
  rememberScan(past, memo(1));
  const live = Array.from({ length: SCAN_MEMORY_MAX }, (_, i) => scanMemoryKey('7', `L${i}`, null, 'T1'));
  for (const key of live) rememberScan(key, memo(1));
  expect(recallScan(past)).toBeNull();
  expect(live.every((key) => recallScan(key) !== null)).toBe(true);
});

frm('Höchstens SCAN_MEMORY_MAX Ergebnisse: das am längsten nicht geschriebene geht zuerst', () => {
  const keys = Array.from({ length: SCAN_MEMORY_MAX + 1 }, (_, i) => scanMemoryKey('7', `S${i}`, null, 'T1'));
  rememberScan(keys[0], memo(1));
  rememberScan(keys[1], memo(1));
  // S0 written again: now S1 is the oldest
  rememberScan(keys[0], memo(2));
  for (const key of keys.slice(2)) rememberScan(key, memo(1));
  expect(recallScan(keys[1])).toBeNull();
  expect(recallScan(keys[0])).not.toBeNull();
  expect(recallScan(keys[SCAN_MEMORY_MAX])).not.toBeNull();
});

frm('Jeder Abonnent hört jedes Schreiben, nach dem Abmelden nicht mehr', () => {
  let calls = 0;
  const stop = subscribeScanMemory(() => { calls += 1; });
  rememberScan(scanMemoryKey('7', 'EURUSD', null, 'T1'), memo(1));
  expect(calls).toBe(1);
  // An older result writes nothing and wakes nobody
  rememberScan(scanMemoryKey('7', 'EURUSD', null, 'T1'), memo(0));
  expect(calls).toBe(1);
  stop();
  rememberScan(scanMemoryKey('7', 'GBPUSD', null, 'T1'), memo(1));
  expect(calls).toBe(1);
});

frm('Frisch: gemerkt im laufenden oder vorigen 15-Minuten-Fenster der Tab-Uhr, nicht nach dem Suchzeitpunkt', () => {
  const slot = SCAN_MEMORY_SLOT;
  // Mittwoch 2026-12-16 14:37:20 UTC: laufendes Fenster ab 14:30, voriges ab 14:15
  const now = Date.UTC(2026, 11, 16, 14, 37, 20) / 1000;
  const start = Math.floor(now / slot) * slot;
  expect(scanMemoFresh(memo(0, 1, now), now)).toBe(true);
  expect(scanMemoFresh(memo(0, 1, start), now)).toBe(true);
  expect(scanMemoFresh(memo(0, 1, start - slot), now)).toBe(true);
  expect(scanMemoFresh(memo(0, 1, start - slot - 1), now)).toBe(false);
  // Weekend: the last candle is from Friday, a result saved a minute ago is still fresh
  const saturday = Date.UTC(2026, 11, 19, 10, 0, 0) / 1000;
  const fridayClose = Date.UTC(2026, 11, 18, 21, 45, 0) / 1000;
  expect(scanMemoFresh(memo(fridayClose, 1, saturday - 60), saturday)).toBe(true);
});

frm('Der Chart liest live nur ein frisches Ergebnis, einen Stand in der Vergangenheit immer', () => {
  const now = Date.UTC(2026, 11, 16, 14, 37, 20);
  const live = scanMemoryKey('7', 'EURUSD', null, 'T1');
  const past = scanMemoryKey('7', 'EURUSD', 1_700_000_000, 'T1');
  const old = now / 1000 - 3 * SCAN_MEMORY_SLOT;
  rememberScan(live, memo(1, 1, old));
  rememberScan(past, memo(1, 1, old));
  expect(recallFreshScan(live, now)).toBeNull();
  expect(recallFreshScan(past, now)).toBe(recallScan(past));
  rememberScan(live, memo(2, 1, now / 1000));
  expect(recallFreshScan(live, now)).toBe(recallScan(live));
  expect(recallFreshScan(scanMemoryKey('7', 'GBPUSD', null, 'T1'), now)).toBeNull();
});
