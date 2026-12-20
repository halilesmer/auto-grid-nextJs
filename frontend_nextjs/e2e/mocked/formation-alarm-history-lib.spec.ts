/**
 * Meldungsverlauf des Formationsalarms ohne Browser (alarmHistory.ts, alarmStore.ts, alarmFeed.ts).
 * FRM-32 Meldungsverlauf im Glocken-Menü, FRM-84 Meldungen vom Worker
 */
import { test, expect } from '@playwright/test';
import { HISTORY_LIMIT, mergeHistory, noticeOf, parseEntries, parseEntry } from '../../src/lib/formation/alarmHistory';
import { parseLocal, parseStored } from '../../src/lib/formation/alarmStore';

const frm = (name: string, body: () => void) => test(name, { tag: ['@FRM-32', '@FRM-84'] }, body);

const raw = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  account_id: '1001',
  key: `EURUSD|GAR|H4|buy|${id}`,
  symbol: 'EURUSD',
  form: 'GAR',
  tf: 'H4',
  side: 'buy',
  events: ['valid'],
  channels: { card: true, system: true, sound: false, telegram: true },
  at: 1_800_000_000_000 + id,
  batch: 'single',
  trade: null,
  ...over,
});

frm('Ein Eintrag des Workers wird gelesen: Nummer, Konto und Kanäle der Zeile', () => {
  const parsed = parseEntry(raw(7));
  expect(parsed?.accountId).toBe('1001');
  expect(parsed?.entry).toMatchObject({ id: '7', serial: 7, symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', events: ['valid'], batch: 'single', channels: { system: true, sound: false, telegram: true } });
  // Als Meldung für Karte, Systemmeldung und Ton
  expect(noticeOf(parsed!.entry)).toMatchObject({ key: 'EURUSD|GAR|H4|buy|7', channels: { system: true, sound: false, telegram: true } });
  // Fehlende Kanäle gelten als aus
  expect(parseEntry(raw(8, { channels: null }))?.entry.channels).toEqual({ system: false, sound: false, telegram: false });
});

frm('Ungültige Einträge des Workers fallen weg, gültige bleiben, neueste zuerst', () => {
  const list = parseEntries([raw(1), { id: 5 }, null, raw(2, { events: ['kaputt'] }), raw(3, { side: 'sideways' }), raw(4, { id: 1.5 }), raw(9), raw(6, { form: 'XYZ' })]);
  expect(list.map((x) => x.entry.serial)).toEqual([9, 1]);
  expect(parseEntries('kein Array')).toEqual([]);
});

frm('Neue Einträge stehen oben, bekannte Nummern kommen nicht doppelt, über der Grenze fallen die ältesten heraus', () => {
  let history = parseEntries([raw(1)]).map((x) => x.entry);
  history = mergeHistory(history, parseEntries([raw(1), raw(2)]).map((x) => x.entry));
  expect(history.map((x) => x.serial)).toEqual([2, 1]);
  for (let i = 3; i <= HISTORY_LIMIT + 5; i++) history = mergeHistory(history, parseEntries([raw(i)]).map((x) => x.entry));
  expect(history).toHaveLength(HISTORY_LIMIT);
  expect(history[0].serial).toBe(HISTORY_LIMIT + 5);
  expect(history.some((x) => x.serial === 1)).toBe(false);
});

frm('Alte gespeicherte Daten bleiben lesbar; gemerkter Stand und Verlauf des Browsers werden nicht mehr gelesen', () => {
  const old = JSON.stringify({
    prefs: { events: { valid: true, target: false }, forms: ['GAR'], system: true, sound: false },
    enabled: ['a|EURUSD'],
    favoritesEnabled: ['a'],
    account: 'a',
    memory: { 'a|EURUSD': { k: { valid: true, target: false } } },
    history: { a: [{ id: 'x', at: 1, key: 'k', symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', events: ['valid'], batch: 'single' }] },
  });
  const stored = parseStored(old);
  expect(stored.enabled).toEqual(['a|EURUSD']);
  expect(stored.account).toBe('a');
  expect(stored).not.toHaveProperty('memory');
  expect(stored).not.toHaveProperty('history');
  expect(parseLocal(old)).not.toHaveProperty('history');
});
