/**
 * FRM-55 (saf): Ayar kümesi anahtarı, süzgeç sayıları, tarama başlangıcı (imleç ya da 10 gün), bitmiş işlemin kart etiketi.
 */
import { expect, test } from '@playwright/test';
import { HISTORY_FORMS } from '../../src/lib/formation/history';
import { endedLabelOf, endedRows, filterRows, formCounts, isStaleRow, liveRows, openRows, parseSettings, partialSymbols, scanForms, scanFrom, scanPlan, setKeyOf, tfCounts, type HistoryRow } from '../../src/lib/formation/historyView';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import type { Candidate } from '../../src/lib/formation/types';

const row = (over: Partial<HistoryRow>): HistoryRow => ({ key: 'k', symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 1, status: 'stopped', big_open: false, reentry_open: false, end_time: 100, result_r: -1, entry_time: 10, valid_at: 20, partial: false, checked_to: 200, ...over });

test('setKeyOf: Fingerabdruck plus Einstiegsregel; parseSettings säubert', { tag: '@FRM-55' }, () => {
  const on = setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true });
  expect(on.endsWith('|e1')).toBe(true);
  expect(setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: false }).endsWith('|e0')).toBe(true);
  expect(on).toMatch(/^[A-Za-z0-9_.:|/+-]{1,200}$/);
  expect(parseSettings({ trend: { rule: 'kaputt' }, entryRule: false })).toMatchObject({ entryRule: false, trend: { rule: DEFAULT_TREND_SETTINGS.rule } });
  expect(parseSettings(null)).toBeNull();
});

test('Zeilen: nur Beendete, Zähler je Zeiteinheit und Formation, Filter', { tag: '@FRM-55' }, () => {
  const all = [row({ key: 'a', end_time: 5 }), row({ key: 'b', form: 'GAR', tf: 'H1', status: 'tp12', end_time: 9 }), row({ key: 'c', status: 'open', end_time: null }), row({ key: 'd', status: 'tp12', big_open: true, end_time: null })];
  const ended = endedRows(all);
  expect(ended.map((r) => r.key)).toEqual(['b', 'a']);
  expect(tfCounts(ended, null)).toMatchObject({ ALL: 2, H4: 1, H1: 1, M15: 0 });
  expect(tfCounts(ended, 'GAR')).toMatchObject({ ALL: 1, H1: 1, H4: 0 });
  expect(formCounts(ended, 'H4')).toEqual([{ form: 'BUT', count: 1 }]);
  expect(filterRows(ended, { tf: 'H1', form: null }).map((r) => r.key)).toEqual(['b']);
  expect(filterRows(ended, { tf: 'ALL', form: 'BUT' }).map((r) => r.key)).toEqual(['a']);
});

test('scanFrom: ältester Kursor mit gültiger Version, sonst 10 Tage zurück', { tag: '@FRM-55' }, () => {
  const now = 1_760_000_000;
  const cur = (form: (typeof HISTORY_FORMS)[number], to: number, v = RULE_VERSION[form]) => ({ symbol: 'EURUSD', form, rule_version: v, scanned_to: to });
  const all = HISTORY_FORMS.map((f) => cur(f, now - 3600));
  expect(scanFrom(all, 'EURUSD', HISTORY_FORMS, now)).toBe(now - 3600);
  const fallback = Math.floor((now - 10 * 86400) / 900) * 900;
  expect(scanFrom(all, 'GBPUSD', HISTORY_FORMS, now)).toBe(fallback);
  // eine Formation mit alter Version: ihr Kursor zählt nicht
  expect(scanFrom([...all.slice(1), cur('ABCD', now - 60, 0)], 'EURUSD', HISTORY_FORMS, now)).toBe(fallback);
  expect(partialSymbols([{ symbol: 'A', partial_from: 1 }, { symbol: 'A', partial_from: 2 }, { symbol: 'B', partial_from: null }])).toBe(1);
});

// 1206-A2.1: eine höhere Regelversion sucht nur die Formationen mit veraltetem Kursor, wenn die übrigen schon bis `to` gesucht sind
test('scanPlan / scanForms: nur veraltete Formationen, solange die übrigen keine neue Kerze haben', { tag: '@FRM-55' }, () => {
  const now = 1_760_000_000;
  const fallback = Math.floor((now - 10 * 86400) / 900) * 900;
  const cur = (form: (typeof HISTORY_FORMS)[number], to: number, v = RULE_VERSION[form]) => ({ symbol: 'EURUSD', form, rule_version: v, scanned_to: to });
  const last = now - 3600;
  const all = HISTORY_FORMS.map((f) => cur(f, last));
  // alles aktuell: alle Formationen ab dem Kursor
  const fresh = scanPlan(all, 'EURUSD', HISTORY_FORMS, now);
  expect(fresh).toEqual({ from: last, stale: [], freshTo: last });
  expect(scanForms(fresh, HISTORY_FORMS, last + 900)).toEqual([...HISTORY_FORMS]);
  // GAR mit alter Version: 10 Tage zurück; ohne neue Kerze nur GAR, mit neuer Kerze alle in einem Lauf
  const bumped = scanPlan([...all.filter((c) => c.form !== 'GAR'), cur('GAR', last, RULE_VERSION.GAR - 1)], 'EURUSD', HISTORY_FORMS, now);
  expect(bumped).toEqual({ from: fallback, stale: ['GAR'], freshTo: last });
  expect(scanForms(bumped, HISTORY_FORMS, last)).toEqual(['GAR']);
  expect(scanForms(bumped, HISTORY_FORMS, last + 900)).toEqual([...HISTORY_FORMS]);
  // die aktuellen Kursoren sind älter als 10 Tage (Produkt lange nicht gesucht): alle ab ihrem Stand, sonst lehnt der Worker die Lücke ab (409)
  const idle = fallback - 5 * 86400;
  const old = scanPlan([...all.filter((c) => c.form !== 'GAR').map((c) => ({ ...c, scanned_to: idle })), cur('GAR', idle, RULE_VERSION.GAR - 1)], 'EURUSD', HISTORY_FORMS, now);
  expect(old).toEqual({ from: idle, stale: ['GAR'], freshTo: idle });
  // ein Produkt ohne Kursor: alle veraltet
  const none = scanPlan(all, 'GBPUSD', HISTORY_FORMS, now);
  expect(none).toEqual({ from: fallback, stale: [...HISTORY_FORMS], freshTo: null });
  expect(scanForms(none, HISTORY_FORMS, last)).toEqual([...HISTORY_FORMS]);
  // fehlender Kursor einer Formation (neue Formation in HISTORY_FORMS) zählt wie veraltet
  const missing = scanPlan(all.filter((c) => c.form !== 'CDT'), 'EURUSD', HISTORY_FORMS, now);
  expect(missing.stale).toEqual(['CDT']);
  expect(scanForms(missing, HISTORY_FORMS, last)).toEqual(['CDT']);
});

test('endedLabelOf: Stop −1, TP1+TP2, offene Stände sind nicht beendet', { tag: '@FRM-55' }, () => {
  const make = (status: Record<string, unknown>) => ({ side: 'buy', trade: { entry: 1, stop: 0.9, tp1: 1.1, tp2: 1.2, status } }) as unknown as Candidate;
  expect(endedLabelOf(make({ kind: 'stopped', endIdx: 5 }))).toEqual({ kind: 'stop', r: -1 });
  const tp = endedLabelOf(make({ kind: 'tp12', endIdx: 7, tp1Fill: 1.1, tp2Fill: 1.2 }));
  expect(tp?.kind).toBe('tp12');
  expect(tp?.r).toBeCloseTo(0.5 * (1 + 2), 6);
  expect(endedLabelOf(make({ kind: 'breakeven', endIdx: 7, tp1Fill: 1.1 }))).toMatchObject({ kind: 'breakeven' });
  expect(endedLabelOf(make({ kind: 'tp12' }))).toBeNull();
  expect(endedLabelOf(make({ kind: 'open' }))).toBeNull();
  expect(endedLabelOf(make({ kind: 'tp1' }))).toBeNull();
});

// 1214-A2.2.2 = A: yeni kuralın açmadığı eski işlem (bayat kayıt) sayılmaz
const cur = (over: Partial<{ symbol: string; form: string; rule_version: number; scanned_from: number; scanned_to: number; partial_from: number | null }> = {}) =>
  ({ symbol: 'EURUSD', form: 'BUT', rule_version: RULE_VERSION.BUT, scanned_from: 10, scanned_to: 100, partial_from: null, ...over });
const oldRow = (over: Partial<HistoryRow> = {}) => row({ rule_version: RULE_VERSION.BUT - 1, valid_at: 50, ...over });

test('Bayat kayıt: eski sürüm, güncel imlecin aralığında → bayat (a)', { tag: '@FRM-55' }, () => {
  expect(isStaleRow(oldRow(), [cur()])).toBe(true);
  expect(liveRows([oldRow({ key: 'a' }), oldRow({ key: 'b', valid_at: 5 })], [cur()]).map((r) => r.key)).toEqual(['b']);
  // aralık (scanned_from, scanned_to]: alt sınır hariç, üst sınır dahil
  expect(isStaleRow(oldRow({ valid_at: 10 }), [cur()])).toBe(false);
  expect(isStaleRow(oldRow({ valid_at: 100 }), [cur()])).toBe(true);
});

test('Bayat kayıt: eski sürüm, aralık dışında ya da kısmi bölgede → sayılır (b)', { tag: '@FRM-55' }, () => {
  expect(isStaleRow(oldRow({ valid_at: 101 }), [cur()])).toBe(false);
  expect(isStaleRow(oldRow({ valid_at: 5 }), [cur()])).toBe(false);
  expect(isStaleRow(oldRow({ valid_at: 80 }), [cur({ partial_from: 60 })])).toBe(false);
  expect(isStaleRow(oldRow({ valid_at: 40 }), [cur({ partial_from: 60 })])).toBe(true);
});

test('Bayat kayıt: güncel sürümlü kayıt sayılır (c)', { tag: '@FRM-55' }, () => {
  expect(isStaleRow(row({ rule_version: RULE_VERSION.BUT, valid_at: 50 }), [cur()])).toBe(false);
});

test('Bayat kayıt: güncel sürümlü imleç yok → sayılır (d)', { tag: '@FRM-55' }, () => {
  expect(isStaleRow(oldRow(), [])).toBe(false);
  expect(isStaleRow(oldRow(), [cur({ rule_version: RULE_VERSION.BUT - 1 })])).toBe(false);
  // başka sembol ya da başka formasyonun imleci sayılmaz
  expect(isStaleRow(oldRow(), [cur({ symbol: 'GBPUSD' }), cur({ form: 'GAR' })])).toBe(false);
});

test('Açık eski kayıt: bugünkü gibi gizli (e)', { tag: '@FRM-55' }, () => {
  expect(openRows([oldRow({ status: 'open', end_time: null })])).toEqual([]);
});
