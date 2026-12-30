/**
 * "İşleme girdim" (1216-A9, FRM-77): reine Regeln von `lib/formation/enteredTrade.ts` ohne Browser und ohne Suche.
 * Die Treffer sind von Hand gebaute Kandidaten (nur die Felder, die die Regeln lesen); der Handelsschlüssel muss dem von `toRecord` gleichen.
 */
import { expect, test } from '@playwright/test';
import { baseRecordOf } from '../../src/lib/formation/history';
import {
  countersOf, fillOf, filledAtOf, markPointsKey, markable, movedOf, openTradeMarks, orderKeyOf, pillOf, pipsBetween, recordOfHit, resultKindOfMark,
  resultPipsOf, resultShownOf, rowDistanceOf, sectionsOf, statusUpdateOf, tradeKeyOf, type EnteredMark,
} from '../../src/lib/formation/enteredTrade';
import type { ScanHit } from '../../src/lib/formation/scan';
import { runScan } from '../../src/lib/formation/scanRun';
import { CYPHER_ENTRY, cypherCase } from '../fixtures/formation-cypher';

const T0 = 1_760_000_000;
const H4 = 14_400;
const SYMBOL = 'EURUSD';
const RUN = { entryTime: T0 + 5 * H4, side: 'buy', entry: 1.1, stop: 1.0, emergencyStop: null, from: { tp1: 1.2, tp2: 1.3 } } as never;

/** Gartley-Kauf: Punkte X, A, B, C und (optional) D; `entered` setzt einen Stand ab der Einstiegskerze */
function hit(opts: { verdict?: 'valid' | 'invalid' | 'forming'; entered?: boolean; entry?: number; status?: string; endIdx?: number; withRun?: boolean; blocked?: boolean } = {}): ScanHit {
  const { verdict = 'valid', entered = false, entry = 1.1, status = 'open', endIdx, withRun = true, blocked = false } = opts;
  const points = {
    X: { time: T0, price: 1.0 }, A: { time: T0 + H4, price: 1.3 }, B: { time: T0 + 2 * H4, price: 1.1 }, C: { time: T0 + 3 * H4, price: 1.25 }, D: { time: T0 + 4 * H4, price: 1.1 },
  };
  const trade = {
    entry, stop: 1.0, emergencyStop: null, tp1: 1.2, tp2: 1.3, reason: {},
    ...(blocked ? { blocked: { by: 'crv' } } : {}),
    ...(entered ? { entryIdx: 5, status: { kind: status, stopNow: 1.0, entryTime: T0 + 5 * H4, ...(endIdx === undefined ? {} : { endIdx, endTime: T0 + endIdx * H4 }), ...(withRun ? { run: RUN } : {}) } } : {}),
  };
  return { form: 'GAR', tf: 'H4', candidate: { code: 'GAR', side: 'buy', tf: 'H4', points, checks: [], drawings: [], verdict, trade } } as unknown as ScanHit;
}

const mark = (over: Partial<EnteredMark>): EnteredMark => ({
  key: 'k', kind: 'trade', state: 'entered', source: 'card', marked_at: T0, order_key: null, symbol: SYMBOL, form: 'GAR', tf: 'H4', side: 'buy', order_price: null, kept_price: null,
  trade: null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 0, ...over,
});

test('Schlüssel: Emir-Schlüssel ohne letzten Punkt, Handelsschlüssel gleicht dem der Aufzeichnung', { tag: '@FRM-77' }, () => {
  const h = hit({ entered: true });
  // der letzte Punkt (D) fehlt im Emir-Schlüssel: er kann vor dem Einstieg fehlen
  expect(markPointsKey(h.candidate, 'GAR')).toBe(`A:${T0 + H4}@1.3|B:${T0 + 2 * H4}@1.1|C:${T0 + 3 * H4}@1.25|X:${T0}@1`);
  expect(orderKeyOf(hit(), SYMBOL)).toBe(orderKeyOf(h, SYMBOL));
  expect(orderKeyOf(h, SYMBOL).startsWith('GAR|H4|EURUSD|buy|')).toBe(true);
  // Handelsschlüssel = `toRecord`: form|tf|symbol|side|Einstiegszeit|Einstieg
  const rec = recordOfHit(h, SYMBOL);
  expect(rec?.key).toBe(tradeKeyOf(h, SYMBOL));
  expect(tradeKeyOf(h, SYMBOL)).toBe(`GAR|H4|EURUSD|buy|${T0 + 5 * H4}|1.1`);
  const via = baseRecordOf({ form: 'GAR', tf: 'H4', key: `buy|${T0 + 5 * H4}|1.1`, points: '', verdict: 'valid', candidate: h.candidate, run: RUN, entryTime: T0 + 5 * H4, validAt: T0 + 6 * H4 }, SYMBOL);
  expect(rec?.key).toBe(via.key);
  // vor dem Einstieg gibt es keinen Handelsschlüssel und keine Kopie
  expect(tradeKeyOf(hit(), SYMBOL)).toBeNull();
  expect(recordOfHit(hit(), SYMBOL)).toBeNull();
  // ohne Eingaben des Stands (alter Treffer) lässt sich keine Kopie schreiben
  expect(recordOfHit(hit({ entered: true, withRun: false }), SYMBOL)).toBeNull();
});

// 1227-A3.40: die Kopie trägt keinen Stand von jenseits fehlender Kerzen
test('Kopie des Handels: mit Kerzen nur bis zum Beginn der Lücke, ohne Kerzen offen, wenn der Stand des Treffers über eine Lücke geht', { tag: '@FRM-77' }, () => {
  const E = T0 + 5 * H4;
  const run = { entryTime: E, side: 'buy', entry: 1.1, stop: 1.0, emergencyStop: null, fixed: { tp1: 1.2, tp2: 1.3 } };
  const h = hit({ entered: true, status: 'tp1' });
  Object.assign(h.candidate.trade!.status!, { run });
  const bar = (i: number, high: number, close: number) => ({ time: E + i * H4, open: 1.1, high, low: 1.09, close });
  const missing = [{ from: E + 2 * H4, to: E + 3 * H4 }];
  // Kerze 2 fehlt, TP1 kommt erst in Kerze 3
  const bars = [bar(0, 1.11, 1.1), bar(1, 1.11, 1.1), bar(3, 1.21, 1.2), bar(4, 1.2, 1.19)];
  expect(recordOfHit(h, SYMBOL, { bars, missing })).toMatchObject({ status: 'open', checked_to: missing[0].from });
  expect(recordOfHit(h, SYMBOL, { bars, missing: [] })?.status).toBe('tp1');
  // ohne Kerzen: der Stand des Treffers gilt, außer die Suche hat über eine Lücke gerechnet (`gapAfterEntry`)
  expect(recordOfHit(h, SYMBOL)?.status).toBe('tp1');
  Object.assign(h.candidate.trade!.status!, { gapAfterEntry: true });
  expect(recordOfHit(h, SYMBOL)).toMatchObject({ status: 'open', big_open: false, end_time: null, checked_to: E + H4 });
  // die Kerzen des Charts nennen Bereiche ohne geprüfte Kurse (`clean_missing`) nicht, die Suche schon: ihr Hinweis gilt auch mit Kerzen
  expect(recordOfHit(h, SYMBOL, { bars, missing: [] })).toMatchObject({ status: 'open', end_time: null, checked_to: E + H4 });
});

test('Suche: `runScan` nennt am Stand eines Treffers die fehlenden Kerzen nach dem Einstieg, sonst nichts', { tag: '@FRM-77' }, () => {
  const { bars, d1, trend } = cypherCase();
  const entry = CYPHER_ENTRY;
  const at = entry + 3 * H4;
  const scan = (missing: { from: number; to: number }[]) => {
    const res = runScan({ id: 1, symbol: SYMBOL, input: { H4: { bars: bars.filter((b) => b.time < at), missing }, D1: { bars: d1, missing: [] } }, at, trend });
    return res.ok ? res.hits.find((x) => x.form === 'CYP' && x.candidate.trade?.status?.entryTime === entry)?.candidate.trade?.status : undefined;
  };
  expect(scan([])).toBeDefined();
  expect('gapAfterEntry' in scan([])!).toBe(false);
  expect(scan([{ from: entry + H4, to: entry + 2 * H4 }])?.gapAfterEntry).toBe(true);
  expect('gapAfterEntry' in scan([{ from: entry - 40 * H4, to: entry - 39 * H4 }])!).toBe(false);
});

test('markable: gültig, nicht beendet, mit Einstieg, ohne Sperre', { tag: '@FRM-77' }, () => {
  expect(markable(hit())).toBe(true);
  expect(markable(hit({ entered: true }))).toBe(true);
  expect(markable(hit({ verdict: 'invalid' }))).toBe(false);
  expect(markable(hit({ verdict: 'forming' }))).toBe(false);
  expect(markable(hit({ blocked: true }))).toBe(false);
  expect(markable(hit({ entered: true, status: 'stopped', endIdx: 7 }))).toBe(false);
});

test('Welcher Ballon: Frage vor dem Einstieg, Frage danach, nichts bei ungültig, forming und beendet', { tag: '@FRM-77' }, () => {
  expect(pillOf(hit(), SYMBOL, [])).toMatchObject({ state: 'ask', phase: 'before' });
  expect(pillOf(hit({ entered: true }), SYMBOL, [])).toMatchObject({ state: 'ask', phase: 'after' });
  expect(pillOf(hit({ verdict: 'invalid' }), SYMBOL, [])).toBeNull();
  expect(pillOf(hit({ verdict: 'forming' }), SYMBOL, [])).toBeNull();
  expect(pillOf(hit({ entered: true, status: 'stopped', endIdx: 7 }), SYMBOL, [])).toBeNull();
  // „Hayır“ fragt wieder (die Antwort lässt sich ändern), ist aber kein Zustand „işlemdesiniz“
  const declined = mark({ key: tradeKeyOf(hit({ entered: true }), SYMBOL)!, state: 'declined' });
  expect(pillOf(hit({ entered: true }), SYMBOL, [declined])?.state).toBe('ask');
});

test('Kennzeichen: Emir, Handel, gekennzeichnet bleibt auch ungültig', { tag: '@FRM-77' }, () => {
  const order = mark({ key: orderKeyOf(hit(), SYMBOL), kind: 'order', order_price: 1.1 });
  expect(pillOf(hit(), SYMBOL, [order])).toMatchObject({ state: 'order', phase: 'before' });
  // das Kennzeichen bleibt, wenn der Kandidat nicht mehr gültig ist
  expect(pillOf(hit({ verdict: 'invalid' }), SYMBOL, [order])?.state).toBe('order');
  const trade = mark({ key: tradeKeyOf(hit({ entered: true }), SYMBOL)! });
  expect(pillOf(hit({ entered: true }), SYMBOL, [trade])?.state).toBe('in');
  expect(pillOf(hit({ entered: true, verdict: 'invalid' }), SYMBOL, [trade])?.state).toBe('in');
  // ausgestiegen (`exit`): „çıktınız“; vom Nachrechnen beendet ohne Ausstieg (Stop oder Ziel in der laufenden Kerze): „bitti“, nie „işlemdesiniz“
  const exited = { ...trade, ended: true, exit: { price: 1.2, time: T0 } };
  expect(pillOf(hit({ entered: true }), SYMBOL, [exited])?.state).toBe('out');
  expect(pillOf(hit({ entered: true }), SYMBOL, [{ ...trade, ended: true }])?.state).toBe('done');
  // anderes Produkt oder andere Seite: kein Kennzeichen
  expect(pillOf(hit(), 'GBPUSD', [order])?.state).toBe('ask');
});

test('Füllung: gleiche Punkte und Einstieg = Emir-Preis; sonst keine', { tag: '@FRM-77' }, () => {
  const order = mark({ key: orderKeyOf(hit(), SYMBOL), kind: 'order', order_price: 1.1, marked_at: T0 + 100 });
  expect(fillOf(hit({ entered: true }), SYMBOL, [order])?.key).toBe(order.key);
  expect(fillOf(hit(), SYMBOL, [order])).toBeNull(); // noch kein Einstieg
  expect(fillOf(hit({ entered: true, entry: 1.12 }), SYMBOL, [order])).toBeNull(); // Einstieg ≠ Emir-Preis
  expect(fillOf(hit({ entered: true }), SYMBOL, [{ ...order, state: 'declined' }])).toBeNull();
  // die Füllzeit ist der Schluss der Einstiegskerze, nicht der Zeitpunkt der Suche
  expect(filledAtOf(hit({ entered: true }))).toBe(T0 + 6 * H4);
  // mit Füllung zeigt die Karte schon „işlemdesiniz“
  expect(pillOf(hit({ entered: true }), SYMBOL, [order])?.state).toBe('in');
});

test('Verschobener Einstieg: fragt nur vor dem Einstieg und nicht, wenn „Eski yerde kalsın“ für diesen Einstieg gilt (beim Worker)', { tag: '@FRM-77' }, () => {
  const order = mark({ key: orderKeyOf(hit(), SYMBOL), kind: 'order', order_price: 1.1 });
  expect(movedOf(hit({ entry: 1.1 }), order)).toBeNull();
  expect(movedOf(hit({ entry: 1.12 }), order)).toEqual({ from: 1.1, to: 1.12 });
  expect(movedOf(hit({ entry: 1.12 }), { ...order, kept_price: 1.12 })).toBeNull();
  // eine weitere Verschiebung fragt wieder
  expect(movedOf(hit({ entry: 1.13 }), { ...order, kept_price: 1.12 })).toEqual({ from: 1.1, to: 1.13 });
  expect(movedOf(hit({ entered: true, entry: 1.12 }), order)).toBeNull();
  expect(pillOf(hit({ entry: 1.12 }), SYMBOL, [order])).toMatchObject({ state: 'moved', moved: { from: 1.1, to: 1.12 } });
  expect(pillOf(hit({ entry: 1.12 }), SYMBOL, [{ ...order, kept_price: 1.12 }])?.state).toBe('order');
  expect(movedOf(hit({ entry: 1.12 }), undefined)).toBeNull();
});

test('Pip: 5 und 3 Nachkommastellen; Ergebnis aus R und Risiko', { tag: '@FRM-77' }, () => {
  // Kauf: Gewinn positiv
  expect(pipsBetween(1.1, 1.1018, 'buy', 5)).toBe(18);
  expect(pipsBetween(1.1, 1.0976, 'buy', 5)).toBe(-24);
  expect(pipsBetween(1.1, 1.0982, 'sell', 5)).toBe(18);
  expect(pipsBetween(151.82, 151.5, 'sell', 3)).toBe(32);
  expect(pipsBetween(1, 2, 'buy', null)).toBeNull();
  // 2 Nachkommastellen (z. B. XAUUSD) und 4 (z. B. alte Paare): keine Pip-Größe wie im Handelsblock, die Anzeige rechnet den Preisabstand
  expect(pipsBetween(2648.5, 2640.1, 'sell', 2)).toBeNull();
  expect(pipsBetween(1.1, 1.1018, 'buy', 4)).toBeNull();
  // Stop −1 R bei Risiko 100 Pips; TP1-Rest am Einstieg (+0.5 R)
  expect(resultPipsOf({ entry: 1.1, stop: 1.09, result_r: -1 }, 5)).toBe(-100);
  expect(resultPipsOf({ entry: 1.1, stop: 1.09, result_r: 0.5 }, 5)).toBe(50);
  expect(resultPipsOf({ entry: 1.1, stop: 1.09, result_r: null }, 5)).toBeNull();
  expect(resultPipsOf({ entry: 2648.5, stop: 2655, result_r: -1 }, 2)).toBeNull();
  // Anzeige: ohne Pip-Größe der Preisabstand (R × Risiko, bzw. der Ausstiegspreis), mit Pip die gespeicherten Pip
  const gold = mark({ symbol: 'XAUUSD', side: 'sell', trade: { entry: 2648.5, stop: 2655, result_r: -1 } as never, ended: true });
  expect(resultShownOf(gold)).toEqual({ unit: 'price', value: -6.5 });
  expect(resultShownOf({ ...gold, exit: { price: 2640.1, time: T0 } })).toEqual({ unit: 'price', value: 2648.5 - 2640.1 });
  expect(resultShownOf({ ...gold, result_pips: -65 })).toEqual({ unit: 'pips', value: -65 });
  expect(resultShownOf({ ...gold, trade: { entry: 2648.5, stop: 2655, result_r: null } as never })).toBeNull();
});

test('Abschnitte und Zähler: TP1 und TP2 bleiben offen, Beendete unten, geleerte fehlen, „Hayır“ steht nicht in der Liste', { tag: '@FRM-77' }, () => {
  const trade = (key: string, status: string, ended = false, over: Partial<EnteredMark> = {}) => mark({ key, trade: { status, end_time: ended ? T0 + 9 : null } as never, ended, marked_at: T0 + key.length, ...over });
  const marks = [
    mark({ key: 'o1', kind: 'order', order_price: 1.1 }),
    trade('open', 'open'),
    trade('tp1', 'tp1'),
    trade('tp12', 'tp12'),
    trade('stop', 'stopped', true),
    trade('exit', 'open', true, { exit: { price: 1.1, time: T0 + 5 } }),
    trade('gone', 'stopped', true, { cleared: true }),
    trade('no', 'open', false, { state: 'declined' }),
  ];
  const s = sectionsOf(marks);
  expect(s.orders.map((m) => m.key)).toEqual(['o1']);
  expect(s.open.map((m) => m.key).sort()).toEqual(['open', 'tp1', 'tp12']);
  expect(s.ended.map((m) => m.key).sort()).toEqual(['exit', 'stop']);
  expect(countersOf(marks)).toEqual({ orders: 1, open: 3, ended: 2 });
  expect(openTradeMarks(marks).map((m) => m.key).sort()).toEqual(['no'.replace('no', 'open'), 'tp1', 'tp12'].sort());
  expect(resultKindOfMark(marks[5])).toBe('exit');
  expect(resultKindOfMark(marks[4])).toBe('stop');
});

test('Stand-Schreiben: nur bei Änderung des Standes oder des Prüfzeitpunkts; Ergebnis in Pip aus R', { tag: '@FRM-77' }, () => {
  const rec = { ...recordOfHit(hit({ entered: true }), SYMBOL)!, checked_to: T0 + 6 * H4 };
  const m = mark({ key: rec.key, trade: rec });
  expect(statusUpdateOf(m, { ...rec }, 5)).toBeNull();
  // gleicher Stand, späterer Prüfzeitpunkt: wird geschrieben (checked_to bleibt frisch), ohne dass sich der Stand ändert
  expect(statusUpdateOf(m, { ...rec, checked_to: rec.checked_to + H4 }, 5)).toMatchObject({ status: 'open', checked_to: rec.checked_to + H4, result_pips: null })
  const stopped = { ...rec, status: 'stopped' as const, end_time: T0 + 8 * H4, stop_by: 'close' as const, result_r: -1, checked_to: T0 + 9 * H4 };
  expect(statusUpdateOf(m, stopped, 5)).toMatchObject({ key: rec.key, status: 'stopped', result_r: -1, result_pips: -1000, end_time: T0 + 8 * H4 });
});

test('Zeile der Liste: Abstand zum nächsten Niveau (Stop, TP1, TP2, Einstieg); Pip nur bei 3/5 Stellen, sonst Preisabstand; ohne Preis nichts', { tag: '@FRM-77' }, () => {
  const trade = (status: string) => mark({ trade: { entry: 1.1, stop: 1.0, tp1: 1.2, tp2: 1.3, status } as never });
  expect(rowDistanceOf(trade('open'), 1.12, 5)).toEqual({ target: 'tp1', unit: 'pips', value: 800 });
  expect(rowDistanceOf(trade('open'), 1.02, 5)).toEqual({ target: 'stop', unit: 'pips', value: 200 });
  // 2 Nachkommastellen (XAUUSD): keine Pip-Größe, Preisabstand
  const gold = rowDistanceOf(trade('open'), 1.12, 2)!;
  expect(gold).toMatchObject({ target: 'tp1', unit: 'price' });
  expect(gold.value).toBeCloseTo(0.08, 9);
  // nach TP1 steht der Stop auf dem Einstieg
  expect(rowDistanceOf(trade('tp1'), 1.12, 5)).toEqual({ target: 'stop', unit: 'pips', value: 200 });
  expect(rowDistanceOf(trade('tp12'), 1.12, 5)).toBeNull();
  expect(rowDistanceOf(trade('open'), null, 5)).toBeNull();
  expect(rowDistanceOf(mark({ kind: 'order', order_price: 1.1 }), 1.114, 5)).toEqual({ target: 'entry', unit: 'pips', value: 140 });
  expect(rowDistanceOf({ ...trade('open'), ended: true }, 1.12, 5)).toBeNull();
});
