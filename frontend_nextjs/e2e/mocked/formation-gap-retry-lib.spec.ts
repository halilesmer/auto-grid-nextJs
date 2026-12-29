/**
 * 1229-A1.1: Die Vorwärtssuche (`scanSymbol`, Fenster „Geçmiş“, Favoriten und „Uygula“) sucht eine markierte Lücke am Kursor neu, sobald ihre Kerzen da sind. Fehlen sie noch,
 * wird dieselbe Stelle erst mit der nächsten M15-Kerze wieder versucht: weder Kerzen geladen noch gesucht noch geschrieben.
 * Echte `scanSymbol` mit ersetztem axios-Adapter; die Aufzeichnung ist der Mock-Worker (formation-history-mock.ts). Ohne Browser.
 */
import { expect, test } from '@playwright/test';
import type { InternalAxiosRequestConfig } from 'axios';
import { createJSONStorage } from 'zustand/middleware';
import { scanSymbol } from '../../src/hooks/formationScanSymbol';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { axiosInstance } from '../../src/lib/api';
import { HISTORY_FORMS } from '../../src/lib/formation/history';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import type { ApiCursor } from '../../src/services/formationHistoryApi';
import { useConnectionStore } from '../../src/store/useConnectionStore';
import { handleFormationHistory, type FormationHistoryState } from '../fixtures/formation-history-mock';

const M15 = 900;
const SET = 'gap-test';
/** Mittwoch 12:00 (MT5-Sekunden = UTC in diesem Test) */
const NOON = Date.UTC(2026, 10, 18, 12) / 1000;
/** Kursor: bis 11:00 gesucht, die M15-Kerze danach fehlt */
const CURSOR = NOON - 3600;
const HOLE = { from: CURSOR, to: CURSOR + M15, reason: 'error' };

// Node hat kein `localStorage`: der Speicher der Verbindung liegt im Test im Arbeitsspeicher (ohne `persist`-Feld, Node 22, braucht `setState` keinen)
const memory = new Map<string, string>();
useConnectionStore.persist?.setOptions({
  storage: createJSONStorage(() => ({
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  })),
});

let now = NOON;
let hole = true;
let loads: string[] = [];
let writes = 0;
let state: FormationHistoryState = {};
const realNow = Date.now;
const originalAdapter = axiosInstance.defaults.adapter;

async function adapter(config: InternalAxiosRequestConfig) {
  const url = config.url ?? '';
  const reply = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config });
  if (url.includes('/rates')) {
    const q = config.params as { timeframe: keyof typeof TIMEFRAME_SEC; from: number; to: number };
    loads.push(q.timeframe);
    const sec = TIMEFRAME_SEC[q.timeframe];
    const missing = q.timeframe === 'M15' && hole ? [HOLE] : [];
    const t: number[] = [];
    // die letzten 20 Kerzen reichen: gesucht wird nichts, es geht um Kursor und Marke
    for (let x = Math.floor(now / sec) * sec - 20 * sec; x + sec <= now; x += sec) if (!missing.some((m) => x >= m.from && x < m.to)) t.push(x);
    const flat = t.map(() => 1.1);
    return reply({ t, o: flat, h: flat, l: flat, c: flat, v: flat, s: t.map(() => null), missing, next_from: null, live_from: null, digits: 5, point: 0.00001, db_full: false, server_now: now });
  }
  writes += 1;
  const res = handleFormationHistory(state, () => true, 'POST', url.split('/').filter(Boolean).map(decodeURIComponent), new URLSearchParams(), JSON.parse(config.data as string));
  expect(res.status).toBe(200);
  return reply(res.body);
}

test.beforeEach(() => {
  now = NOON;
  hole = true;
  loads = [];
  writes = 0;
  state = {};
  Date.now = () => now * 1000;
  useConnectionStore.setState({ baseUrl: 'http://fake.invalid', apiKey: '' });
  axiosInstance.defaults.adapter = adapter;
});
test.afterEach(() => {
  Date.now = realNow;
  axiosInstance.defaults.adapter = originalAdapter;
});

const scan = (accountId: string, cursors: ApiCursor[]) => scanSymbol({
  accountId, symbol: 'EURUSD', settings: { trend: DEFAULT_TREND_SETTINGS, entryRule: true }, setKey: SET, cursors, open: [], offsetSec: 0, signal: new AbortController().signal, worker: null, id: 1,
});

/** Kursoren aller Formationen bis `CURSOR`, wie sie die letzte Suche schrieb */
function seed(accountId: string): ApiCursor[] {
  const cursors = HISTORY_FORMS.map((form) => ({ symbol: 'EURUSD', form, rule_version: RULE_VERSION[form], scanned_from: CURSOR - 10 * 86400, scanned_to: CURSOR, partial_from: null }));
  state[accountId] = { [SET]: { settings: {}, created_at: 0, last_used_at: 0, trades: {}, cursors: structuredClone(cursors) } };
  return cursors;
}

test('Lücke am Kursor: in derselben M15-Kerze kein zweiter Versuch, mit der nächsten wieder; sind die Kerzen da, fällt die Marke', { tag: '@FRM-54' }, async () => {
  let cursors = await scan('1', seed('1'));
  expect([loads.length, writes]).toEqual([5, 1]);
  expect(cursors.every((c) => c.scanned_to === CURSOR && c.partial_from === CURSOR)).toBe(true);
  // erneutes Öffnen in derselben Kerze: nichts Neues zu holen
  now = NOON + M15 - 1;
  cursors = await scan('1', cursors);
  expect([loads.length, writes]).toEqual([5, 1]);
  expect(cursors[0].partial_from).toBe(CURSOR);
  // ein anderes Konto hat seinen eigenen Versuch
  await scan('2', seed('2'));
  expect([loads.length, writes]).toEqual([10, 2]);
  // nächste Kerze: neuer Versuch; die Kerzen sind da, die Marke fällt und der Kursor rückt vor
  now = NOON + M15;
  hole = false;
  cursors = await scan('1', cursors);
  expect([loads.length, writes]).toEqual([15, 3]);
  expect(cursors.every((c) => c.scanned_to === NOON + M15 && c.partial_from === null)).toBe(true);
});

test('Eine Suche, die vorankommt, wird sofort fortgesetzt: gemerkt wird nur der Stillstand', { tag: '@FRM-54' }, async () => {
  // Kursor eine Kerze vor der Lücke: die Suche rückt bis zu ihr vor
  const cursors = seed('3').map((c) => ({ ...c, scanned_to: CURSOR - M15 }));
  state['3'][SET].cursors = structuredClone(cursors);
  const next = await scan('3', cursors);
  expect(next.every((c) => c.scanned_to === CURSOR)).toBe(true);
  hole = false;
  const done = await scan('3', next);
  expect(loads).toHaveLength(10);
  expect(done.every((c) => c.scanned_to === NOON && c.partial_from === null)).toBe(true);
});
