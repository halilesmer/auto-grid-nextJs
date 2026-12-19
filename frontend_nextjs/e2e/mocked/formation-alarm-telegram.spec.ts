/**
 * Telegram-Kanal des Formationsalarms ohne Browser (FRM-82): Maskenbit 9, Feld im „Alle Favoriten“-Wert, Telegram-Text.
 * Alte gespeicherte Werte lesen den Kanal als aus; der Browser ignoriert das Feld.
 */
import { test, expect } from '@playwright/test';
import { ALL_TFS, type AlarmRule } from '../../src/lib/formation/alarm';
import { DEFAULT_PERSONAL, parsePersonal, personalValue } from '../../src/lib/formation/alarmPersonal';
import { parseRows, rowsValue } from '../../src/lib/formation/alarmRows';
import { favoritesRule, parseRule } from '../../src/lib/formation/alarmScope';
import { brokerClock, chartUrl, formatTelegram } from '../../src/lib/formation/alarmTelegram';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-82' }, body);

const rule = (over: Partial<AlarmRule> = {}): AlarmRule => ({ events: { watch: false, valid: true, target: true }, system: false, sound: false, telegram: false, tfs: { ...ALL_TFS }, ...over });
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
