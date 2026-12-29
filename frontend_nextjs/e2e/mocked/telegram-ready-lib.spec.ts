/**
 * FRM-89 (Entwurf 1228-A7): Zustand der Telegram-Schrittliste ohne Browser. Registerkarte und Bot-Meldung (`format`, kind `linked`) nutzen dieselbe Funktion.
 */
import { expect, test } from '@playwright/test';
import { ALL_TFS, NO_EVENTS, type AlarmRule } from '../../src/lib/formation/alarm';
import { DEFAULT_PERSONAL, type AlarmPersonal } from '../../src/lib/formation/alarmPersonal';
import { DEFAULT_ROWS, parseRows, rowsValue, type AlarmRows } from '../../src/lib/formation/alarmRows';
import { formatTelegram } from '../../src/lib/formation/alarmTelegram';
import { enableTelegram, telegramList, telegramListAccount, telegramSummary, type TelegramListInput } from '../../src/lib/formation/telegramReady';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-89' }, body);

const personal = (patch: Partial<AlarmPersonal['prefs']> = {}, active = true): AlarmPersonal => ({ active, prefs: { ...DEFAULT_PERSONAL.prefs, ...patch } });
const rows = (patch: Partial<AlarmRows> = {}): AlarmRows => ({ ...DEFAULT_ROWS, ...patch });
const rule = (patch: Partial<AlarmRule> = {}): AlarmRule => ({ events: { ...NO_EVENTS, valid: true }, system: false, sound: false, telegram: false, tfs: { ...ALL_TFS }, ...patch });

type Patch = Partial<TelegramListInput> & { favorites?: string[] };
const input = ({ favorites, ...patch }: Patch = {}): TelegramListInput => ({
  readable: true,
  linked: true,
  serverOn: true,
  accountId: '1',
  personal: personal(),
  rows: rows(),
  ...patch,
  accounts: patch.accounts ?? [{ id: '1', favorites: favorites ?? [] }],
});

const two = [
  { id: '1', name: 'Eins', favorites: [] as string[] },
  { id: '2', name: 'Zwei', favorites: [] as string[] },
];

const step = (patch: Patch) => {
  const state = telegramList(input(patch));
  return state.kind === 'todo' ? `${state.step}${state.step === 'product' ? `:${state.reason}` : ''}` : state.kind;
};

frm('Konto: gewählt, sonst gemerkt, sonst das einzige; bei mehreren ohne Wahl keines', () => {
  expect(telegramListAccount('2', '1', ['1', '2'])).toBe('2');
  expect(telegramListAccount(null, '1', ['1', '2'])).toBe('1');
  expect(telegramListAccount(null, 'gone', ['1', '2'])).toBeNull();
  expect(telegramListAccount(null, null, ['1'])).toBe('1');
  expect(telegramListAccount(null, null, ['1', '2'])).toBeNull();
  expect(telegramListAccount(null, null, [])).toBeNull();
});

frm('Unbekannt und Suche aus stehen vor den Schritten; ohne Konto steht der erste Schritt an', () => {
  expect(step({ readable: false })).toBe('unknown');
  expect(step({ serverOn: false })).toBe('serverOff');
  expect(step({ linked: false })).toBe('unlinked');
  expect(step({ accounts: [], accountId: null })).toBe('account');
  expect(step({ accounts: two, accountId: null })).toBe('account');
});

frm('Schritt 2: der erste zutreffende Grund gilt', () => {
  const on = rows({ favoritesEnabled: ['1'] });
  expect(step({ personal: personal({}, false), rows: rows({ enabled: ['1|XAUUSD'] }) })).toBe('product:off');
  // Zeile da, meldet aber nichts: keine Zeiteinheit, keine Stufe, keine Formation
  const dead = { enabled: ['1|XAUUSD'], rules: { '1|XAUUSD': rule({ tfs: { M15: false, H1: false, H4: false, D1: false } }) } };
  expect(step({ rows: rows(dead), favorites: ['EURUSD'] })).toBe('product:dead');
  expect(step({ rows: rows({ enabled: ['1|XAUUSD'], rules: { '1|XAUUSD': rule({ events: { ...NO_EVENTS } }) } }) })).toBe('product:dead');
  expect(step({ personal: personal({ forms: [] }) })).toBe('product:dead');
  expect(step({ rows: on })).toBe('product:emptyFavorites');
  expect(step({ favorites: ['EURUSD', 'GBPJPY', 'US500'] })).toBe('product:favoritesOff');
  expect(step({})).toBe('product:noProduct');
  // Zeilen eines anderen Kontos zählen nicht
  expect(step({ rows: rows({ enabled: ['2|XAUUSD'] }) })).toBe('product:noProduct');
});

frm('Schritt 3 und fertig: welche Zeilen an Telegram gehen', () => {
  const favs = rows({ favoritesEnabled: ['1'] });
  const armed = telegramList(input({ rows: favs, favorites: ['EURUSD', 'GBPJPY'] }));
  expect(armed).toMatchObject({ kind: 'todo', step: 'tick', armed: { favorites: 2, symbols: [] } });
  const all = telegramList(input({ personal: personal({ telegram: true }), rows: favs, favorites: ['EURUSD', 'GBPJPY'] }));
  expect(all).toMatchObject({ kind: 'done', sent: [{ name: null, favorites: 2, symbols: [] }], rest: null });
  const part = telegramList(input({ rows: rows({ favoritesEnabled: ['1'], enabled: ['1|XAUUSD'], rules: { '1|XAUUSD': rule({ telegram: true }) } }), favorites: ['XAUUSD', 'EURUSD'] }));
  // XAUUSD ist Favorit mit eigener Zeile: er zählt als eigene Zeile, nicht bei den Favoriten
  expect(part).toMatchObject({ kind: 'done', sent: [{ favorites: 0, symbols: ['XAUUSD'] }], rest: { favorites: 1, symbols: [] } });
});

frm('„Telegram’ı aç“: alle Zeilen des Kontos mit Alarm, gespeicherte Häkchen bleiben, andere Konten unberührt', () => {
  const before = rows({ favoritesEnabled: ['1'], enabled: ['1|XAUUSD', '1|US500', '2|EURUSD'], rules: { '1|XAUUSD': rule(), '2|EURUSD': rule() } });
  const next = enableTelegram(personal(), before, '1');
  expect(next.personal.prefs.telegram).toBe(true);
  expect(next.rows.rules['1|XAUUSD'].telegram).toBe(true);
  expect(next.rows.rules['1|US500'].telegram).toBe(true);
  expect(next.rows.rules['2|EURUSD'].telegram).toBe(false);
  // Ohne Favoriten-Alarm bleibt die Zeile Favoriten, wie sie ist
  expect(enableTelegram(personal(), rows({ enabled: ['1|XAUUSD'] }), '1').personal.prefs.telegram).toBe(false);
  expect(enableTelegram(personal({ telegram: true }), rows(), '1').personal.prefs.telegram).toBe(true);
});

frm('Zwei Konten, nur das zweite sendet: die Liste sagt „an“ und der Bot zählt dieselben Produkte', () => {
  const alarmRows = { '1': { rows: { EURUSD: 6 } }, '2': { rows: { XAUUSD: 6 + 512 } } };
  const stored = parseRows(alarmRows);
  for (const accountId of ['1', null]) {
    const list = telegramList(input({ accounts: two, accountId, rows: stored }));
    expect(list).toMatchObject({ kind: 'done', sent: [{ name: 'Zwei', symbols: ['XAUUSD'] }] });
    expect(list).toMatchObject({ rest: accountId ? { name: 'Eins', symbols: ['EURUSD'] } : null });
  }
  expect(telegramCount(state({ formation_alarm: {}, formation_alarm_rows: alarmRows }, two))).toBe(1);
});

frm('Ungelesene Favoriten eines anderen Kontos: „unbekannt“ nur, wenn sie das Ergebnis ändern könnten', () => {
  const unread = [two[0], { id: '2', name: 'Zwei', favorites: null }];
  const favs = rows({ favoritesEnabled: ['2'] });
  expect(step({ accounts: unread, rows: favs, personal: personal({ telegram: true }) })).toBe('unknown');
  expect(step({ accounts: unread, rows: favs })).toBe('product:noProduct');
  expect(step({ accounts: unread, rows: rows(), personal: personal({ telegram: true }) })).toBe('product:noProduct');
  const sends = rows({ favoritesEnabled: ['2'], enabled: ['1|XAUUSD'], rules: { '1|XAUUSD': rule({ telegram: true }) } });
  expect(step({ accounts: unread, rows: sends, personal: personal({ telegram: true }) })).toBe('done');
});

const telegramCount = (s: Parameters<typeof telegramSummary>[0]) => telegramSummary(s).count;
const state = (prefs: Record<string, unknown>, accounts: { id: string; favorites: string[] }[], limit?: number) => ({ prefs, accounts, limit });

frm('Bot: Zahl der Produkte über alle Konten, ohne Doppelte; ohne Telegram oder mit Hauptschalter aus null', () => {
  const alarmRows = { '1': { fav: true, rows: {} }, '2': { fav: true, rows: {} } };
  const accounts = [
    { id: '1', favorites: ['EURUSD', 'XAUUSD'] },
    { id: '2', favorites: ['XAUUSD', 'US500'] },
  ];
  const prefs = { formation_alarm: { telegram: true }, formation_alarm_rows: alarmRows };
  expect(telegramCount(state(prefs, accounts))).toBe(3);
  expect(telegramCount(state(prefs, accounts, 2))).toBe(2);
  expect(telegramCount(state({ formation_alarm: {}, formation_alarm_rows: alarmRows }, accounts))).toBe(0);
  expect(telegramCount(state({ formation_alarm: { telegram: true, active: false }, formation_alarm_rows: alarmRows }, accounts))).toBe(0);
  expect(telegramCount(state({}, accounts))).toBe(0);
});

frm('Bot-Meldung: ohne Stand verspricht sie nichts, sonst „kein Produkt“ oder die Zahl', () => {
  const text = (job: Record<string, unknown>) => formatTelegram({ kind: 'linked', locale: 'tr', ...job }).text;
  expect(text({})).toBe('Telegram bağlandı. Bağlantıyı kaldırmak için /stop yaz.');
  expect(text({ state: state({}, []) })).toContain('Henüz bu sohbete giden ürün yok.');
  const prefs = { formation_alarm: { telegram: true }, formation_alarm_rows: { '1': { fav: true, rows: {} } } };
  expect(text({ state: state(prefs, [{ id: '1', favorites: ['A', 'B', 'C'] }]) })).toContain('3 ürünün alarmı bu sohbete gelecek.');
});

frm('Produktgrenze des Workers: dieselbe Reihenfolge (Konto, eigene Zeilen, Favoriten); was dahinter liegt, geht nicht in den Chat', () => {
  const stored = rows({ enabled: ['2|AAA', '1|ZZZ'], rules: { '2|AAA': rule({ telegram: true }), '1|ZZZ': rule({ telegram: true }) }, favoritesEnabled: ['1'] });
  const accounts = [
    { id: '2', name: 'Zwei', favorites: [] },
    { id: '1', name: 'Eins', favorites: ['BBB', 'AAA', 'ZZZ'] },
  ];
  // Reihenfolge: 1|ZZZ, 1|AAA, 1|BBB, 2|AAA
  expect(telegramList(input({ accounts, rows: stored, personal: personal({ telegram: true }), limit: 2 }))).toMatchObject({
    kind: 'done',
    sent: [{ name: 'Eins', favorites: 1, symbols: ['ZZZ'] }],
  });
  const second = rows({ enabled: ['1|ZZZ', '2|AAA'], rules: { '1|ZZZ': rule(), '2|AAA': rule({ telegram: true }) } });
  expect(step({ accounts: two, accountId: '2', rows: second, limit: 1 })).toBe('tick');
  const prefs = { formation_alarm: { telegram: true }, formation_alarm_rows: { '1': { fav: true, rows: { ZZZ: 6 + 512 } } } };
  expect(telegramSummary(state(prefs, [{ id: '1', favorites: ['AAA', 'BBB'] }], 2)).count).toBe(2);
});

frm('Nur „İşlemdekiler“: die Liste und der Bot versprechen nur TP- und Stop-Meldungen', () => {
  const mine = rule({ events: { ...NO_EVENTS, myTp1: true }, telegram: true });
  const only = rows({ enabled: ['1|XAUUSD'], rules: { '1|XAUUSD': mine } });
  expect(telegramList(input({ rows: only }))).toMatchObject({ kind: 'done', mineOnly: true });
  const mixed = rows({ enabled: ['1|XAUUSD', '1|US500'], rules: { '1|XAUUSD': mine, '1|US500': rule({ telegram: true }) } });
  expect(telegramList(input({ rows: mixed }))).toMatchObject({ kind: 'done', mineOnly: false });
  const prefs = { formation_alarm_rows: rowsValue(only) };
  const text = formatTelegram({ kind: 'linked', locale: 'tr', state: state(prefs, [{ id: '1', favorites: [] }]) }).text;
  expect(text).toContain('yalnız girdiğin işlemlerin TP ve Stop mesajları');
});

frm('„Telegram’ı aç“ lässt Zeilen ohne Meldung, wie sie sind', () => {
  const silent = rule({ events: { ...NO_EVENTS } });
  const before = rows({ favoritesEnabled: ['1'], enabled: ['1|XAUUSD', '1|US500'], rules: { '1|US500': silent } });
  const next = enableTelegram(personal(), before, '1');
  expect(next.rows.rules['1|XAUUSD'].telegram).toBe(true);
  expect(next.rows.rules['1|US500'].telegram).toBe(false);
  const off = enableTelegram(personal({ forms: [] }), rows({ favoritesEnabled: ['1'] }), '1');
  expect(off.personal.prefs.telegram).toBe(false);
});

frm('Ungelesene Favoriten vor einem sendenden Konto: sie könnten die Produktgrenze füllen, also „unbekannt“', () => {
  const accounts = [
    { id: '1', name: 'Eins', favorites: null },
    { id: '2', name: 'Zwei', favorites: [] },
  ];
  const stored = rows({ favoritesEnabled: ['1'], enabled: ['2|XAUUSD'], rules: { '2|XAUUSD': rule({ telegram: true }) } });
  expect(step({ accounts, accountId: '2', rows: stored })).toBe('unknown');
});

frm('Angehakt, aber hinter der Produktgrenze: Schritt 3 nennt die Grenze statt eines wirkungslosen Knopfs', () => {
  const stored = rows({ enabled: ['1|AAA', '2|BBB'], rules: { '1|AAA': rule(), '2|BBB': rule({ telegram: true }) } });
  expect(telegramList(input({ accounts: two, accountId: '2', rows: stored, limit: 1 }))).toMatchObject({ kind: 'todo', step: 'tick', limited: true });
  expect(telegramList(input({ accounts: two, accountId: '2', rows: stored }))).toMatchObject({ kind: 'done' });
  expect(telegramList(input({ rows: rows({ enabled: ['1|AAA'] }) }))).toMatchObject({ kind: 'todo', step: 'tick', limited: false });
});

frm('Fertig: die Liste nennt das erste sendende Konto (für „Alarm tablosunu aç“ ohne Wahl, 1228-A7.1.9)', () => {
  const stored = rows({ enabled: ['2|XAUUSD'], rules: { '2|XAUUSD': rule({ telegram: true }) } });
  expect(telegramList(input({ accounts: two, accountId: null, rows: stored }))).toMatchObject({ kind: 'done', account: '2' });
});
