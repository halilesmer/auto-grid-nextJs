/**
 * Telegram-Kanal des Formationsalarms ohne Browser (FRM-82): Maskenbit 9, Feld im „Alle Favoriten“-Wert, Telegram-Text.
 * Alte gespeicherte Werte lesen den Kanal als aus; der Browser ignoriert das Feld.
 */
import { test, expect } from '@playwright/test';
import { ALL_TFS, hitKey, NO_EVENTS, type AlarmNotice, type AlarmRule } from '../../src/lib/formation/alarm';
import { DEFAULT_PERSONAL, parsePersonal, personalValue } from '../../src/lib/formation/alarmPersonal';
import { parseRows, rowsValue } from '../../src/lib/formation/alarmRows';
import { favoritesRule, parseRule } from '../../src/lib/formation/alarmScope';
import { brokerClock, chartUrl, formatTelegram, noticeTrade, withTrades } from '../../src/lib/formation/alarmTelegram';
import type { ScanHit } from '../../src/lib/formation/scan';
import type { Trade } from '../../src/lib/formation/types';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-82' }, body);

const rule = (over: Partial<AlarmRule> = {}): AlarmRule => ({ events: { ...NO_EVENTS, valid: true, target: true }, system: false, sound: false, telegram: false, tfs: { ...ALL_TFS }, ...over });
const rowsOf = (mask: number) => parseRows({ A: { rows: { EURUSD: mask } } }).rules['A|EURUSD'];

frm('Maske: Bit 9 ist Telegram, gesetzt = an; alte Werte (unter 512) lesen den Kanal als aus', () => {
  // Alte Masken: Stufen und Kanäle in Bit 0–4, Zeiteinheiten in Bit 5–8 (gesetzt = aus): Telegram bleibt aus, nichts anderes ändert sich
  for (const old of [0, 2 | 4, 31, 2 | 8 | 16 | 32, 480]) {
    expect(rowsOf(old).telegram).toBe(false);
    expect(rowsOf(old).system).toBe((old & 8) !== 0);
  }
  expect(rowsOf(512).telegram).toBe(true);
  expect(rowsOf(2 | 4 | 512)).toMatchObject({ telegram: true, events: { valid: true, target: true } });
  // Gleiche Zeile mit und ohne Telegram unterscheidet sich nur um Bit 9; Zeiteinheiten bleiben unberührt
  const base = rule({ system: true });
  const mask = (r: AlarmRule) => rowsValue({ enabled: ['A|EURUSD'], rules: { 'A|EURUSD': r }, favoritesEnabled: [] }).A as { rows: Record<string, number> };
  expect(mask({ ...base, telegram: true }).rows.EURUSD - mask(base).rows.EURUSD).toBe(512);
  expect(mask(rule({ tfs: { ...ALL_TFS, H1: false }, telegram: true })).rows.EURUSD).toBe(2 | 4 | 64 | 512);
});

frm('Maske: Hin- und Rückweg erhält jede Mischung der Kanäle und Zeiteinheiten', () => {
  for (let mask = 0; mask < 1024; mask += 1) {
    const back = rowsValue({ enabled: ['A|EURUSD'], rules: { 'A|EURUSD': rowsOf(mask) }, favoritesEnabled: [] }) as { A: { rows: Record<string, number> } };
    expect(back.A.rows.EURUSD).toBe(mask);
  }
});

frm('Zeile „Alle Favoriten“: das Feld wird gespeichert, gelesen und von der Favoritenregel weitergegeben; Fehlendes ist aus', () => {
  const on = parsePersonal({ ...personalValue(DEFAULT_PERSONAL), telegram: true });
  expect(on.prefs.telegram).toBe(true);
  expect(personalValue(on).telegram).toBe(true);
  expect(favoritesRule(on.prefs).telegram).toBe(true);
  // Wert von vor FRM-82 (ohne Feld), leere und falsche Werte: aus
  const { telegram: _gone, ...old } = personalValue(DEFAULT_PERSONAL);
  void _gone;
  expect(parsePersonal(old).prefs.telegram).toBe(false);
  expect(parsePersonal(undefined).prefs.telegram).toBe(false);
  expect(parsePersonal({ telegram: 'yes' }).prefs.telegram).toBe(false);
  expect(personalValue(parsePersonal(old))).toEqual({ ...old, telegram: false });
  // Alter Browser-Eintrag einer Produktzeile: Telegram aus
  expect(parseRule({ events: { valid: true }, system: true })?.telegram).toBe(false);
});

const notice = { symbol: 'EURUSD', form: 'ABCD' as const, tf: 'H1', side: 'buy' as const, events: ['valid' as const] };

frm('Telegram-Text: Titel der Systemmeldung, Zeile mit Form und Richtung, Konto, Brokerzeit, Knopf mit Verlaufsnummer', () => {
  const out = formatTelegram({ kind: 'notice', locale: 'tr', notice, accountName: 'Demo', brokerTime: 1_765_259_200, appUrl: 'https://app.example.test/', entryId: 7 });
  expect(out.text.split('\n')).toEqual(['Formasyon geçerli: EURUSD', 'ABCD Alış · H1', 'Hesap: Demo', 'Broker saati: 2025-12-09 05:46']);
  expect(out.button).toEqual({ text: 'Grafikte aç', url: 'https://app.example.test/chart?alarm=7' });
  // Ohne Kontoname, Zeit und Adresse: nur Titel und Zeile, kein Knopf
  expect(formatTelegram({ kind: 'notice', locale: 'en', notice }).text.split('\n')).toEqual(['Formation valid: EURUSD', 'ABCD Buy · H1']);
  expect(formatTelegram({ kind: 'notice', locale: 'en', notice }).button).toBeNull();
});

frm('Telegram-Text: Adresse nur http(s) mit ganzer Verlaufsnummer; Uhrzeit ist die Broker-Wanduhr', () => {
  expect(chartUrl('https://a.test', 3)).toBe('https://a.test/chart?alarm=3');
  expect(chartUrl('http://localhost:3000///', 3)).toBe('http://localhost:3000/chart?alarm=3');
  for (const bad of ['', undefined, 'ftp://a.test', 'javascript:alert(1)', 'a.test', 'https://a b.test']) expect(chartUrl(bad, 3)).toBeNull();
  expect(chartUrl('https://a.test', undefined)).toBeNull();
  expect(chartUrl('https://a.test', 1.5)).toBeNull();
  expect(brokerClock(0)).toBe('1970-01-01 00:00');
});

frm('Telegram-Text: Handelsblock nur mit vorhandenen Werten; unbekannte Sprache nimmt den Standard; fremde Art ist ein Fehler', () => {
  const lines = formatTelegram({ kind: 'notice', locale: 'de', notice, trade: { entry: 1.1, target: 1.2 } }).text.split('\n');
  expect(lines.slice(-2)).toEqual(['Einstieg: 1.1', 'Ziel: 1.2']);
  expect(formatTelegram({ kind: 'test', locale: 'zz' }).text).toContain('Telegram');
  expect(() => formatTelegram({ kind: 'nope' as never })).toThrow();
  expect(() => formatTelegram({ kind: 'notice' })).toThrow();
});

const scanHit = (trade?: Partial<Trade>): ScanHit =>
  ({ form: 'ABCD', tf: 'H1', candidate: { code: 'x', side: 'buy', tf: 'H1', verdict: 'valid', checks: [], drawings: [], points: { A: { time: 1, price: 1 }, B: { time: 2, price: 2 }, C: { time: 3, price: 1.5 } }, trade: trade as Trade | undefined } }) as unknown as ScanHit;

frm('Handelsblock: Einstieg, Stop und Ziel (TP1) des Treffers, nur vorhandene Werte; ohne Einstieg (blocked) oder ohne Handel keiner', () => {
  const base = { entry: 1.1, stop: 1.0, emergencyStop: 0.9, tp1: 1.3, reason: {} };
  expect(noticeTrade(scanHit(base))).toEqual({ entry: 1.1, stop: 1.0, stopState: 'onClose', emergency: 0.9, target: 1.3 });
  expect(noticeTrade(scanHit({ ...base, entry: null }))).toEqual({ stop: 1.0, stopState: 'onClose', emergency: 0.9, target: 1.3 });
  expect(noticeTrade(scanHit({ ...base, blocked: { by: 'crv' } }))).toBeNull();
  expect(noticeTrade(scanHit({ entry: null, stop: null, tp1: null, emergencyStop: null, reason: {} }))).toBeNull();
  expect(noticeTrade(scanHit())).toBeNull();
  // withTrades: über den Schlüssel des Treffers; eine Meldung ohne Treffer bleibt, wie sie ist
  const hit = scanHit(base);
  const n: AlarmNotice = { key: hitKey('EURUSD', hit), symbol: 'EURUSD', form: 'ABCD', tf: 'H1', side: 'buy', events: ['valid'], channels: { system: false, sound: false, telegram: true } };
  const other = { ...n, key: 'other' };
  expect(withTrades('EURUSD', [hit], [n, other])).toEqual([{ ...n, trade: { entry: 1.1, stop: 1.0, stopState: 'onClose', emergency: 0.9, target: 1.3 } }, other]);
});

const levels = { entry: 1.1, stop: 1.0, emergencyStop: 0.9, tp1: 1.3, reason: {} };
const withStatus = (status: object, over: object = {}) => noticeTrade(scanHit({ ...levels, ...over, status } as unknown as Partial<Trade>));

frm('Stop im Handelsblock (1229-A3.12): laufender Handel nennt den geltenden Stop, ein beendeter den, der auslöste', () => {
  const running = { entry: 1.1, stop: 1.0, stopState: 'onClose', emergency: 0.9, target: 1.3 };
  expect(withStatus({ kind: 'open', stopNow: 1.0 })).toEqual(running);
  // Bat: nachgezogen vor TP1, der Not-SL gilt weiter
  expect(withStatus({ kind: 'open', stopNow: 1.05, stopMovedIdx: 4, stopMovedBy: 'engulf' })).toEqual({ ...running, stop: 1.05 });
  // nach TP1 (und TP2 mit großem Ziel): Stop am Einstieg, kein Not-SL
  for (const kind of ['tp1', 'tp12']) expect(withStatus({ kind, stopNow: 1.1, stopMovedIdx: 6 })).toEqual({ entry: 1.1, stop: 1.1, stopState: 'onClose', target: 1.3 });
  expect(withStatus({ kind: 'stopped', stopBy: 'close', stopNow: 1.0, endIdx: 7 })).toEqual({ entry: 1.1, stop: 1.0, stopState: 'closedBeyond', target: 1.3 });
  expect(withStatus({ kind: 'stopped', stopBy: 'close', stopNow: 1.05, stopMovedIdx: 4, endIdx: 7 })).toEqual({ entry: 1.1, stop: 1.05, stopState: 'closedBeyond', target: 1.3 });
  expect(withStatus({ kind: 'stopped', stopBy: 'wick', stopNow: 1.0, endIdx: 7 })).toEqual({ entry: 1.1, stop: 0.9, stopState: 'touched', target: 1.3 });
  // anders beendet: der bisherige Preis, ohne Aussage
  for (const kind of ['breakeven', 'target', 'tp12', 'tp123']) expect(withStatus({ kind, stopNow: 1.1, stopMovedIdx: 6, endIdx: 8 })).toEqual({ entry: 1.1, stop: 1.0, target: 1.3 });
  // ohne Not-SL keine zweite Zeile
  expect(withStatus({ kind: 'open', stopNow: 1.0 }, { emergencyStop: null })).toEqual({ entry: 1.1, stop: 1.0, stopState: 'onClose', target: 1.3 });
});

const stopLines = (locale: string, trade: object) => formatTelegram({ kind: 'notice', locale, notice, trade }).text.split('\n').slice(2);

frm('Stop-Zeilen der Meldung in drei Sprachen (1229-A3.12); alte Einträge ohne die neuen Felder behaupten nichts', () => {
  const running = { stop: 1.0815, stopState: 'onClose', emergency: 1.0803 };
  expect(stopLines('tr', running)).toEqual(['Stop: 1.0815 (H1 mum kapanışıyla)', 'Acil stop: 1.0803 (fiyat değince)']);
  expect(stopLines('en', running)).toEqual(['Stop: 1.0815 (on H1 candle close)', 'Emergency stop: 1.0803 (on price touch)']);
  expect(stopLines('de', running)).toEqual(['Stop: 1.0815 (bei Schluss der H1-Kerze)', 'Not-Stop: 1.0803 (bei Berührung)']);
  const closed = { stop: 1.0815, stopState: 'closedBeyond' };
  expect(stopLines('tr', closed)).toEqual(['Stop: 1.0815 (H1 mumu ötesinde kapandı)']);
  expect(stopLines('en', closed)).toEqual(['Stop: 1.0815 (H1 candle closed beyond it)']);
  expect(stopLines('de', closed)).toEqual(['Stop: 1.0815 (H1-Kerze schloss jenseits davon)']);
  const touched = { stop: 1.0803, stopState: 'touched' };
  expect(stopLines('tr', touched)).toEqual(['Acil stop: 1.0803 (fiyat değdi)']);
  expect(stopLines('en', touched)).toEqual(['Emergency stop: 1.0803 (price touched it)']);
  expect(stopLines('de', touched)).toEqual(['Not-Stop: 1.0803 (vom Kurs berührt)']);
  for (const locale of ['tr', 'en', 'de']) expect(stopLines(locale, { stop: 1.0815 })).toEqual(['Stop: 1.0815']);
});

frm('Sammelmeldung: Zahl, die ersten drei Produkte und „und weitere“ wie im Browser; Knopf zur Chartseite', () => {
  const out = formatTelegram({ kind: 'many', locale: 'en', count: 6, symbols: ['A1', 'B1', 'B1', 'C1', 'D1'], appUrl: 'https://a.test' });
  expect(out.text.split('\n')).toEqual(['6 new formations', 'A1, B1, C1 and more']);
  expect(out.button).toEqual({ text: 'Open in chart', url: 'https://a.test/chart' });
  expect(formatTelegram({ kind: 'many', locale: 'de', count: 4, symbols: ['A1', 'B1'] })).toEqual({ text: '4 neue Formationen\nA1, B1', button: null });
});
