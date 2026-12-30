/**
 * Meldungen für eigene Handel ohne Browser (enteredAlarm.ts, `recheckLive`). Die Kerzen sind von Hand gebaut.
 * FRM-86 TP1, TP2 und Stop der eingegangenen Handel
 */
import { expect, test } from '@playwright/test';
import type { Bar } from '../../src/lib/analysis/candles';
import { ALL_TFS, NO_CHANNELS, NO_EVENTS, type AlarmRule } from '../../src/lib/formation/alarm';
import { DEFAULT_PERSONAL } from '../../src/lib/formation/alarmPersonal';
import { DEFAULT_ROWS, type AlarmRows } from '../../src/lib/formation/alarmRows';
import { candidatesOf, checkEntered, orderAccountsOf, orderStates, reachedOf, settled, type EnteredSeen } from '../../src/lib/formation/enteredAlarm';
import { orderKeyOf, type EnteredMark } from '../../src/lib/formation/enteredTrade';
import { recheckLive, type HistoryRecord } from '../../src/lib/formation/history';
import type { ScanHit } from '../../src/lib/formation/scan';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-86' }, body);
const H1 = 3600;
const T0 = 1_765_255_600 - (1_765_255_600 % H1);

const rec = (over: Partial<HistoryRecord> = {}): HistoryRecord => ({
  key: `LIB|H1|EURUSD|buy|${T0}|1.1`, symbol: 'EURUSD', form: 'LIB', tf: 'H1', side: 'buy', rule_version: 1, points: {}, entry: 1.1, stop: 1.09, tp1: 1.12, tp2: 1.14, tp_big: null,
  run: { entryTime: T0, side: 'buy', entry: 1.1, stop: 1.09, emergencyStop: 1.08, fixed: { tp1: 1.12, tp2: 1.14 } },
  entry_time: T0, valid_at: T0 + H1, status: 'open', big_open: false, reentry_open: false, end_time: null, stop_by: null, result_r: null, partial: false, checked_to: T0 + H1, ...over,
});
const mark = (trade: HistoryRecord, over: Partial<EnteredMark> = {}): EnteredMark => ({
  key: trade.key, kind: 'trade', state: 'entered', source: 'card', marked_at: T0, order_key: null, symbol: trade.symbol, form: trade.form, tf: trade.tf, side: trade.side,
  order_price: null, kept_price: null, trade, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 0, ...over,
});
/** Kerzen ab dem Einstieg: [Hoch, Tief, Schluss] */
const bars = (...rows: [number, number, number][]): Bar[] => [[1.101, 1.099, 1.1] as [number, number, number], ...rows].map(([high, low, close], i) => ({ time: T0 + i * H1, open: 1.1, high, low, close }) as Bar);
const after = (n: number) => T0 + n * H1 + 60; // eine Minute nach dem Schluss der n-ten Kerze
const during = (n: number) => T0 + n * H1 - 600;
const mine: AlarmRule = { ...NO_CHANNELS, telegram: true, events: { ...NO_EVENTS, myTp1: true, myTp2: true, myStop: true }, tfs: { ...ALL_TFS } };
const nothing: EnteredSeen = { events: [], final: false };

frm('Laufende Kerze: Schluss jenseits des Stops zählt erst mit dem Schluss, der Docht am Ziel und am Not-SL sofort', () => {
  const beyond = bars([1.1, 1.085, 1.086]);
  expect(recheckLive(rec(), beyond, during(2))?.status).toBe('open');
  expect(recheckLive(rec(), beyond, after(2))?.status).toBe('stopped');
  expect(recheckLive(rec(), bars([1.121, 1.095, 1.11]), during(2))?.status).toBe('tp1');
  expect(recheckLive(rec(), bars([1.1, 1.079, 1.095]), during(2))).toMatchObject({ status: 'stopped', stop_by: 'wick' });
  // Nach TP1: der Rest am Einstieg endet erst mit dem Schluss
  const back = bars([1.121, 1.1, 1.12], [1.12, 1.09, 1.095]);
  expect(recheckLive(rec(), back, during(3))?.status).toBe('tp1');
  expect(recheckLive(rec(), back, after(3))?.status).toBe('breakeven');
  // Läuft die Einstiegskerze noch, gibt es keinen Stand
  expect(recheckLive(rec(), bars(), during(1))).toBeNull();
});

frm('Verkauf: dieselben Regeln gespiegelt', () => {
  const sell = rec({ side: 'sell', stop: 1.11, tp1: 1.08, tp2: 1.06, run: { entryTime: T0, side: 'sell', entry: 1.1, stop: 1.11, emergencyStop: 1.12, fixed: { tp1: 1.08, tp2: 1.06 } } as HistoryRecord['run'] });
  expect(recheckLive(sell, bars([1.115, 1.1, 1.114]), during(2))?.status).toBe('open');
  expect(recheckLive(sell, bars([1.115, 1.1, 1.114]), after(2))?.status).toBe('stopped');
  expect(recheckLive(sell, bars([1.1, 1.079, 1.09]), during(2))?.status).toBe('tp1');
});

frm('Kurz nach dem Ende der Kerze gilt die Antwort noch nicht als fertig', () => {
  const list = bars([1.1, 1.085, 1.086]);
  expect(settled('H1', list, during(2))).toBe(true);
  expect(settled('H1', list, T0 + 2 * H1 + 5)).toBe(false);
  expect(recheckLive(rec(), list, T0 + 2 * H1 + 5)?.status).toBe('open');
  expect(settled('H1', list, after(2))).toBe(true);
});

frm('Jeder Stand kennt seine Ereignisse; Rest am Einstieg und drittes Ziel melden nichts Eigenes', () => {
  expect(reachedOf('open')).toEqual([]);
  expect(reachedOf('breakeven')).toEqual(reachedOf('tp1'));
  expect(reachedOf('tp123')).toEqual(reachedOf('tp12'));
  expect(reachedOf('target')).toEqual(['myTp1']);
  expect(reachedOf('stopped')).toEqual(['myStop']);
});

frm('Erstes Sehen ist still, danach jedes Ereignis einmal mit Preisen; abgewählte werden gemerkt', () => {
  const tp1 = bars([1.121, 1.1, 1.12]);
  expect(checkEntered(mark(rec()), tp1, after(2), null, mine, [])).toEqual({ seen: { events: ['myTp1'], final: false }, notice: null });
  const hit = checkEntered(mark(rec()), tp1, after(2), nothing, mine, [])!;
  expect(hit.notice).toMatchObject({ events: ['myTp1'], trade: { entry: 1.1, target: 1.12 }, channels: { telegram: true } });
  expect(checkEntered(mark(rec()), tp1, after(2), hit.seen, mine, [])!.notice).toBeNull();
  const off = checkEntered(mark(rec()), tp1, after(2), nothing, { ...mine, events: NO_EVENTS }, [])!;
  expect(off).toEqual({ seen: { events: ['myTp1'], final: false }, notice: null });
  const both = checkEntered(mark(rec()), bars([1.141, 1.1, 1.14]), after(2), nothing, mine, [])!;
  expect(both).toMatchObject({ seen: { final: true }, notice: { events: ['myTp1', 'myTp2'], trade: { target: 1.14 } } });
  const wick = checkEntered(mark(rec()), bars([1.1, 1.079, 1.095]), after(2), nothing, mine, [])!;
  expect(wick.notice).toMatchObject({ events: ['myStop'], trade: { entry: 1.1, stop: 1.08 } });
  expect(wick.notice!.trade).toEqual({ entry: 1.1, stop: 1.08, stopState: 'touched' });
  const close = checkEntered(mark(rec()), bars([1.1, 1.085, 1.086]), after(2), nothing, mine, [])!;
  expect(close.notice!.trade).toEqual({ entry: 1.1, stop: 1.09, stopState: 'closedBeyond' });
});

frm('Konto: verbundenes Konto allein, sonst eigene Zeile vor Favorit vor der Zeile „Favoriler“; Zeilen mit „İşlemdekiler“ zuerst', () => {
  const acc = (id: string, favorites: string[] = []) => ({ id, favorites, serverNow: T0, offsetSec: 0 });
  const prefs = { ...DEFAULT_PERSONAL.prefs, events: mine.events };
  const rows: AlarmRows = { enabled: ['A|EURUSD'], rules: { 'A|EURUSD': mine }, favoritesEnabled: ['B', 'C'] };
  const ids = (r: AlarmRows, linked: string | null = null) => candidatesOf(mark(rec()), [acc('C', ['EURUSD']), acc('B'), acc('A'), acc('D')], r, prefs, linked).map((c) => c.accountId);
  expect(ids(rows)).toEqual(['A', 'C', 'B']);
  expect(ids(rows, 'B')).toEqual(['B']);
  expect(ids(rows, 'D')).toEqual([]);
  expect(ids(DEFAULT_ROWS)).toEqual([]);
  expect(ids({ ...rows, rules: { 'A|EURUSD': { ...mine, events: NO_EVENTS } } })).toEqual(['C', 'B', 'A']);
});

frm('Wandernde Fib-Ziele: die Meldung nennt den Preis, an dem gefüllt wurde', () => {
  const run = { entryTime: T0, side: 'buy', entry: 1.1, stop: 1.05, emergencyStop: 1.04, from: 1.2, targets: { tp1: 0.382, tp2: 0.618 } } as HistoryRecord['run'];
  const fib = rec({ run, stop: 1.05, tp1: 1.13758, tp2: 1.16142 });
  // Kerze 1 macht ein tieferes Extrem (1.06): TP1 wandert auf 1.06 + 0.382 × 0.14; Kerze 2 erreicht es, das alte TP1 nicht
  const hit = checkEntered(mark(fib), bars([1.1, 1.06, 1.09], [1.13, 1.09, 1.12]), after(3), nothing, mine, [])!;
  expect(hit.notice?.events).toEqual(['myTp1']);
  expect(hit.notice!.trade.target).toBeCloseTo(1.11348, 5);
});

frm('MT5-Position geschlossen: der Preis der Schließung sagt Stop oder Ziel; Kerzen danach zählen nicht', () => {
  const closed = (price: number, seen = nothing) => checkEntered(mark(rec(), { exit: { price, time: T0 + 2 * H1 + 60 }, ended: true }), bars([1.1, 1.095, 1.1], [1.15, 1.07, 1.075]), after(3), seen, mine, [])!;
  expect(closed(1.09).notice).toMatchObject({ events: ['myStop'], trade: { stop: 1.09 } });
  // von MT5 geschlossen (1229-A3.13.7): weder Schluss noch Berührung behaupten
  expect(closed(1.09).notice!.trade).toEqual({ entry: 1.1, stop: 1.09 });
  expect(closed(1.12).notice?.events).toEqual(['myTp1']);
  expect(closed(1.105)).toEqual({ seen: { events: [], final: true }, notice: null });
  // Nach TP1 ist ein Schließen am alten Stop der Rest, kein Stop
  expect(closed(1.09, { events: ['myTp1'], final: false }).notice).toBeNull();
});

// 1227-A3.40: jenseits eines fehlenden Bereichs ist der Ausgang unbekannt (dieselbe Regel wie im Verlauf, `barsBeforeGap`)
for (const reason of ['unavailable', 'syncing', 'busy'] as const) {
  frm(`Fehlende Kerzen (${reason}): kein Ziel und kein Stop von jenseits der Lücke; sind die Kerzen da, kommt das wahre Ereignis einmal`, () => {
    const all = bars([1.1, 1.085, 1.086], [1.121, 1.1, 1.12]); // Kerze 1 schließt jenseits des Stops, Kerze 2 erreicht TP1
    const holed = all.filter((b) => b.time !== T0 + H1);
    const hole = [{ from: T0 + H1, to: T0 + 2 * H1, reason, checked_at: null }];
    const waiting = checkEntered(mark(rec()), holed, after(3), nothing, mine, hole)!;
    expect(waiting).toEqual({ seen: { events: [], final: false }, notice: null });
    const filled = checkEntered(mark(rec()), all, after(3), waiting.seen, mine, [])!;
    expect(filled).toMatchObject({ seen: { events: ['myStop'], final: true }, notice: { events: ['myStop'], trade: { stop: 1.09 } } });
    // Umgekehrt: das Ziel lag in der Lücke, der Stop danach ist nur der Rest am Einstieg
    const other = bars([1.121, 1.1, 1.12], [1.1, 1.085, 1.086]);
    const still = checkEntered(mark(rec()), other.filter((b) => b.time !== T0 + H1), after(3), nothing, mine, hole)!;
    expect(still.notice).toBeNull();
    expect(checkEntered(mark(rec()), other, after(3), still.seen, mine, [])!.notice?.events).toEqual(['myTp1']);
  });
}

frm('Fehlende Kerzen: was vor der Lücke liegt, wird gemeldet; eine Lücke vor dem Einstieg ändert nichts', () => {
  const list = bars([1.121, 1.1, 1.12], [1.12, 1.1, 1.11], [1.141, 1.12, 1.14]);
  const hole = [{ from: T0 + 2 * H1, to: T0 + 3 * H1, reason: 'unavailable' as const, checked_at: null }];
  const holed = list.filter((b) => b.time !== T0 + 2 * H1);
  expect(checkEntered(mark(rec()), holed, after(4), nothing, mine, hole)).toMatchObject({ seen: { events: ['myTp1'], final: false }, notice: { events: ['myTp1'], trade: { target: 1.12 } } });
  const before = [{ from: T0 - 9 * H1, to: T0 - 8 * H1, reason: 'unavailable' as const, checked_at: null }];
  expect(checkEntered(mark(rec()), list, after(4), nothing, mine, before)!.notice?.events).toEqual(['myTp1', 'myTp2']);
});

frm('Fehlende Kerzen: der Preis der Schließung in MT5 hängt nicht an den Kerzen und meldet weiter', () => {
  const hole = [{ from: T0 + H1, to: T0 + 2 * H1, reason: 'unavailable' as const, checked_at: null }];
  const closed = (price: number) => checkEntered(mark(rec(), { exit: { price, time: T0 + 3 * H1 + 60 }, ended: true }), bars([1.1, 1.095, 1.1], [1.101, 1.099, 1.1]).filter((b) => b.time !== T0 + H1), after(3), nothing, mine, hole)!;
  expect(closed(1.09)).toMatchObject({ seen: { final: true }, notice: { events: ['myStop'], trade: { stop: 1.09 } } });
  expect(closed(1.12).notice?.events).toEqual(['myTp1']);
  expect(closed(1.105).notice).toBeNull();
});

// 1222-A6.2: markierter Emir, der sich ohne Browser füllt
const libHit = (kind: 'waiting' | 'open' | 'tp1', entry = 1.1): ScanHit => ({
  form: 'LIB', tf: 'H1',
  candidate: {
    code: 'LIB', side: 'buy', tf: 'H1', verdict: 'valid', checks: [], drawings: [], points: { A: { time: T0 - 9 * H1, price: 1.13 }, K: { time: T0, price: 1.1 } },
    trade: { entry, stop: 1.09, tp1: 1.12, tp2: 1.14, ...(kind === 'waiting' ? {} : { entryIdx: 5, status: { kind, stopNow: 1.09, entryTime: T0, run: { ...rec().run, entry } } }) },
  },
} as unknown as ScanHit);
const orderMark = (price: number | null = 1.1): EnteredMark => ({ ...mark(rec()), key: orderKeyOf(libHit('waiting'), 'EURUSD'), kind: 'order', order_price: price, trade: null });

frm('Markierter Emir: wartend, gefüllt mit offenem Handel, anderer Einstieg oder fremde Formation zählt nicht', () => {
  const o = orderMark();
  expect(orderStates('EURUSD', [libHit('waiting')], [o])).toEqual([{ key: o.key, trade: null, filledAt: null }]);
  const [filled] = orderStates('EURUSD', [libHit('tp1')], [o]);
  // Das Ziel meldet `checkEntered` aus den Kerzen: die Kopie beginnt offen
  expect(filled).toMatchObject({ key: o.key, filledAt: T0 + H1, trade: { key: rec().key, status: 'open', end_time: null, entry: 1.1, stop: 1.09, checked_to: T0 + H1 } });
  expect(orderStates('EURUSD', [libHit('open', 1.105)], [o])).toEqual([]);
  expect(orderStates('EURUSD', [libHit('open')], [orderMark(null)])).toEqual([]);
  expect(orderStates('GBPUSD', [libHit('open')], [o])).toEqual([]);
});

frm('Emir: nur Konten mit gewähltem „İşlemdekiler“ suchen ihn, die verbundene Order bestimmt ihr Konto', () => {
  const accounts = ['1', '2'].map((id) => ({ id, favorites: [], serverNow: T0, offsetSec: 0 }));
  const rows: AlarmRows = { ...DEFAULT_ROWS, enabled: ['1|EURUSD', '2|EURUSD'], rules: { '1|EURUSD': { ...mine, events: NO_EVENTS }, '2|EURUSD': mine } };
  expect(orderAccountsOf(orderMark(), accounts, rows, DEFAULT_PERSONAL.prefs, null)).toEqual(['2']);
  expect(orderAccountsOf(orderMark(), accounts, rows, DEFAULT_PERSONAL.prefs, '1')).toEqual([]);
});
