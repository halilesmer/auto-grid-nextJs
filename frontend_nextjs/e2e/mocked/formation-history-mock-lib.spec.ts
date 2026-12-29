import { expect, test } from '@playwright/test';
import { handleFormationHistory, isEnded, type FormationHistoryState } from '../fixtures/formation-history-mock';

/**
 * FRM-54: Der Mock-Worker spielt formation_history.py nach (Upsert, Cursor, Lücke, Kümelimit), damit die Oberfläche (PR 4) gegen dasselbe Verhalten testet.
 * Reine Funktionen, ohne Browser.
 */
const SET = 'welle382/1|e1';
const T0 = 1_760_000_000;
const exists = (id: string) => id === '1001';
const trade = (over: Record<string, unknown> = {}) => ({
  key: 'k1', symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 1, points: {}, entry: 1.1, stop: 1, entry_time: T0 + 100, valid_at: T0 + 200,
  status: 'stopped', end_time: T0 + 500, checked_to: T0 + 500, ...over,
});
const body = (over: Record<string, unknown> = {}) => ({
  set_key: SET, settings: { rule: 'welle382' }, symbol: 'EURUSD', versions: { BUT: 1 }, scanned_from: T0, scanned_to: T0 + 1000, complete_to: T0 + 1000, trades: [trade()], ...over,
});
const post = (st: FormationHistoryState, b: Record<string, unknown>, acc = '1001') => handleFormationHistory(st, exists, 'POST', ['formation-history', acc, 'sync'], new URLSearchParams(), b);
const get = (st: FormationHistoryState, q = `set=${SET}`) => handleFormationHistory(st, exists, 'GET', ['formation-history', '1001'], new URLSearchParams(q), null);

test('Beendet- Tabelle (1202-A3.1)', { tag: '@FRM-54' }, () => {
  expect(isEnded('stopped', false)).toBe(true);
  expect(isEnded('breakeven', false)).toBe(true);
  expect(isEnded('tp123', false)).toBe(true);
  expect(isEnded('tp12', false)).toBe(true);
  expect(isEnded('tp12', true)).toBe(false);
  expect(isEnded('tp1', false)).toBe(false);
  expect(isEnded('open', false)).toBe(false);
  // tek hedef alındı (1203-P1.1): bitmiş, worker'daki tablo gibi
  expect(isEnded('target', false)).toBe(true);
});

test('Gleiche Anfrage zweimal ist ein Eintrag; Status geht nur vor; Konto fehlt: 404', { tag: '@FRM-54' }, () => {
  const st: FormationHistoryState = {};
  expect(post(st, body()).status).toBe(200);
  expect(post(st, body()).status).toBe(200);
  expect((get(st).body as { total: number }).total).toBe(1);
  post(st, body({ trades: [trade({ status: 'open', end_time: null, checked_to: T0 + 900 })] }));
  expect((get(st).body as { trades: { status: string }[] }).trades[0].status).toBe('stopped');
  expect(post({}, body(), '9999').status).toBe(404);
  // tek hedef: bitmiş yazılır, bitiş zamanı ister
  const single = {};
  expect(post(single, body({ trades: [trade({ status: 'target', tp2: null, stop_by: null, result_r: 2 })] })).status).toBe(200);
  expect((get(single).body as { trades: { status: string; ended: boolean }[] }).trades[0]).toMatchObject({ status: 'target', ended: true });
  expect(post({}, body({ trades: [trade({ status: 'target', end_time: null })] })).status).toBe(422);
});

test('Lücke ist 409 und schreibt nichts; Cursor rückt nur bis complete_to; 422 bei falschem Inhalt', { tag: '@FRM-54' }, () => {
  const st: FormationHistoryState = {};
  post(st, body({ trades: [], complete_to: T0 + 600 }));
  const cursor = () => (get(st).body as { cursors: { scanned_to: number; partial_from: number | null }[] }).cursors[0];
  expect(cursor()).toMatchObject({ scanned_to: T0 + 600, partial_from: T0 + 600 });
  const gap = post(st, body({ scanned_from: T0 + 5000, scanned_to: T0 + 6000, complete_to: T0 + 6000, trades: [trade({ key: 'late' })] }));
  expect(gap.status).toBe(409);
  expect((get(st).body as { total: number }).total).toBe(0);
  post(st, body({ trades: [], scanned_from: T0 + 600, scanned_to: T0 + 2000, complete_to: T0 + 2000 }));
  expect(cursor()).toMatchObject({ scanned_to: T0 + 2000, partial_from: null });
  expect(post(st, body({ set_key: 'bad key' })).status).toBe(422);
  expect(post(st, body({ complete_to: T0 - 1 })).status).toBe(422);
  expect(post(st, body({ trades: [trade({ end_time: null })] })).status).toBe(422);
  expect(get(st, 'set=bad key').status).toBe(422);
});

// dieselben Fälle wie test_formation_history_db.py (1227-A3.21): die Marke hat kein Ende, sie fällt nur mit EINER lückenlosen Schreibung von ihr bis zum gespeicherten Ende
test('Marke partial_from: eine Vorwärtssuche hinter der Lücke, ein Teil oder die Stücke einzeln lassen sie stehen; erst eine Schreibung über alles entfernt sie', { tag: '@FRM-54' }, () => {
  const st: FormationHistoryState = {};
  const range = (from: number, to: number, complete = to) => post(st, body({ trades: [], scanned_from: T0 + from, scanned_to: T0 + to, complete_to: T0 + complete }));
  const cursor = () => (get(st).body as { cursors: { scanned_from: number; scanned_to: number; partial_from: number | null }[] }).cursors[0];
  range(0, 1000);
  // Rückwärts-Stück mit Lücke ab −400
  range(-600, 0, -400);
  expect(cursor()).toMatchObject({ scanned_from: T0 - 600, scanned_to: T0 + 1000, partial_from: T0 - 400 });
  range(1000, 2000);
  expect(cursor()).toMatchObject({ scanned_to: T0 + 2000, partial_from: T0 - 400 });
  range(0, 2000);
  range(-600, 0);
  expect(cursor().partial_from).toBe(T0 - 400);
  range(-400, 2000);
  expect(cursor()).toMatchObject({ scanned_from: T0 - 600, scanned_to: T0 + 2000, partial_from: null });
});

test('Sets: Liste, Trennung der Mengen, Grenze 100', { tag: '@FRM-54' }, () => {
  const st: FormationHistoryState = {};
  post(st, body());
  post(st, body({ set_key: `${SET}x`, trades: [trade(), trade({ key: 'k2' })] }));
  const sets = (handleFormationHistory(st, exists, 'GET', ['formation-history', '1001', 'sets'], new URLSearchParams(), null).body as { sets: { set_key: string; trade_count: number }[] }).sets;
  expect(Object.fromEntries(sets.map((s) => [s.set_key, s.trade_count]))).toEqual({ [SET]: 1, [`${SET}x`]: 2 });
  for (let i = 0; i < 98; i++) expect(post(st, body({ set_key: `s${i}`, trades: [] })).status).toBe(200);
  expect(post(st, body({ set_key: 'one-too-many', trades: [] })).status).toBe(409);
  expect(post(st, body({ set_key: 's0', trades: [] })).status).toBe(200);
});
