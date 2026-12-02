/**
 * Formationsalarm ohne Browser (alarm.ts): aus zwei Suchläufen werden Meldungen. Die Kandidaten sind von Hand gebaut.
 * FRM-27 Alarm bei gültig und Zielpunkt, ohne Doppelmeldung
 */
import { test, expect } from '@playwright/test';
import { evaluateAlarm, hitKey, MEMORY_LIMIT, type AlarmRule, type AlarmSettings } from '../../src/lib/formation/alarm';
import { parsePersonal } from '../../src/lib/formation/alarmPersonal';
import { allState, effectiveRule, favoritesRule, getField, setAll, setField } from '../../src/lib/formation/alarmScope';
import { parseLocal } from '../../src/lib/formation/alarmStore';
import type { ScanFormation, ScanHit } from '../../src/lib/formation/scan';
import type { Verdict } from '../../src/lib/formation/types';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-27' }, body);

const pt = (i: number) => ({ time: 1000 + i * 100, price: 10 + i });
const settings: AlarmSettings = { events: { watch: false, valid: true, target: true }, forms: ['ABCD', 'GAR', 'BAT', 'BUT', 'CRB', 'CYP', 'CDT'] };

function hit(opts: { form?: ScanFormation; tf?: 'H4' | 'H1'; verdict: Verdict; target: boolean; shift?: number }): ScanHit {
  const s = opts.shift ?? 0;
  const points: Record<string, { time: number; price: number }> = { A: pt(s), B: pt(s + 1), C: pt(s + 2) };
  if (opts.target) points[opts.form === 'CDT' ? 'H2' : 'D'] = pt(s + 3);
  return { form: opts.form ?? 'ABCD', tf: opts.tf ?? 'H4', candidate: { code: opts.form ?? 'ABCD', side: 'buy', tf: opts.tf ?? 'H4', points, checks: [], drawings: [], verdict: opts.verdict } };
}

const run = (hits: ScanHit[], memory = {}, baseline = false, s = settings) => evaluateAlarm('EURUSD', hits, memory, s, baseline);

frm('Erster Lauf ist eine stille Grundlinie', () => {
  const first = run([hit({ verdict: 'valid', target: true })], {}, true);
  expect(first.notices).toEqual([]);
  // Der nächste Lauf mit demselben Treffer meldet nichts
  expect(run([hit({ verdict: 'valid', target: true })], first.memory).notices).toEqual([]);
});

frm('Wechsel von im Aufbau auf gültig mit Zielpunkt meldet beides in einer Meldung', () => {
  const base = run([hit({ verdict: 'forming', target: false })], {}, true);
  const next = run([hit({ verdict: 'valid', target: true })], base.memory);
  expect(next.notices).toHaveLength(1);
  expect(next.notices[0]).toMatchObject({ form: 'ABCD', tf: 'H4', side: 'buy', events: ['valid', 'target'] });
  // derselbe Stand im übernächsten Lauf: keine Doppelmeldung
  expect(run([hit({ verdict: 'valid', target: true })], next.memory).notices).toEqual([]);
});

frm('Zielpunkt ohne Gültigkeit meldet nur den Zielpunkt, die Gültigkeit später einzeln', () => {
  const base = run([hit({ verdict: 'forming', target: false })], {}, true);
  const target = run([hit({ verdict: 'forming', target: true })], base.memory);
  expect(target.notices.map((n) => n.events)).toEqual([['target']]);
  const valid = run([hit({ verdict: 'valid', target: true })], target.memory);
  expect(valid.notices.map((n) => n.events)).toEqual([['valid']]);
});

frm('Ungültig werden und Verschwinden melden nichts', () => {
  const base = run([hit({ verdict: 'valid', target: true })], {}, true);
  expect(run([hit({ verdict: 'invalid', target: true })], base.memory).notices).toEqual([]);
  expect(run([], base.memory).notices).toEqual([]);
});

frm('Ein neuer Treffer nach der Grundlinie wird gemeldet, eine andere Verankerung ist ein neuer Treffer', () => {
  const base = run([hit({ verdict: 'valid', target: true })], {}, true);
  const next = run([hit({ verdict: 'valid', target: true }), hit({ verdict: 'valid', target: true, shift: 5 })], base.memory);
  expect(next.notices).toHaveLength(1);
});

frm('Der Schlüssel bleibt gleich, wenn der Zielpunkt dazukommt', () => {
  expect(hitKey('EURUSD', hit({ verdict: 'forming', target: false }))).toBe(hitKey('EURUSD', hit({ verdict: 'valid', target: true })));
  expect(hitKey('EURUSD', hit({ verdict: 'valid', target: true }))).not.toBe(hitKey('GBPUSD', hit({ verdict: 'valid', target: true })));
});

frm('Abgewählte Ereignisse und Formationen melden nichts, werden aber als bekannt gemerkt', () => {
  const base = run([hit({ verdict: 'forming', target: false })], {}, true);
  const off = run([hit({ verdict: 'valid', target: true })], base.memory, false, { ...settings, events: { watch: false, valid: false, target: true } });
  expect(off.notices.map((n) => n.events)).toEqual([['target']]);
  const noForm = run([hit({ form: 'GAR', verdict: 'valid', target: true })], {}, false, { ...settings, forms: ['ABCD'] });
  expect(noForm.notices).toEqual([]);
  // Späteres Einschalten meldet den schon bekannten Stand nicht nachträglich
  expect(run([hit({ form: 'GAR', verdict: 'valid', target: true })], noForm.memory).notices).toEqual([]);
});

frm('Der Speicher hält höchstens MEMORY_LIMIT Schlüssel und behält die jüngsten', () => {
  let memory = {};
  for (let i = 0; i < MEMORY_LIMIT + 20; i++) memory = run([hit({ verdict: 'valid', target: true, shift: i })], memory, true).memory;
  expect(Object.keys(memory)).toHaveLength(MEMORY_LIMIT);
  expect(Object.keys(memory)).toContain(hitKey('EURUSD', hit({ verdict: 'valid', target: true, shift: MEMORY_LIMIT + 19 })));
});

frm('Jede Meldung trägt das Symbol ihres Produkts', () => {
  const base = run([hit({ verdict: 'forming', target: false })], {}, true);
  const next = evaluateAlarm('GBPUSD', [hit({ verdict: 'valid', target: true })], {}, settings, false);
  expect(next.notices[0].symbol).toBe('GBPUSD');
  expect(run([hit({ verdict: 'valid', target: true })], base.memory).notices[0].symbol).toBe('EURUSD');
});

/* ——— Takip (FRM-51, 1202-A3): dritter Übergang, eine Meldung beim Eintritt ——— */

const met = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, kind: 'required' as const, status: 'confirmed' as const, state: 'met' as const, drawings: [] }));
/** Treffer im Aufbau mit C und `met` erfüllten Pflichtregeln; `target` hängt D an */
function watched(metCount: number, opts: { verdict?: Verdict; target?: boolean } = {}): ScanHit {
  const base = hit({ verdict: opts.verdict ?? 'forming', target: opts.target ?? false });
  return { ...base, candidate: { ...base.candidate, checks: met(metCount) } };
}
const watchOn: AlarmSettings = { ...settings, events: { watch: true, valid: true, target: true } };
const frm51 = (name: string, body: () => void) => test(name, { tag: '@FRM-52' }, body);

frm51('Takip: der Eintritt meldet einmal, danach nicht mehr', () => {
  const base = run([watched(1)], {}, true, watchOn);
  const entered = run([watched(3)], base.memory, false, watchOn);
  expect(entered.notices.map((n) => n.events)).toEqual([['watch']]);
  expect(run([watched(3)], entered.memory, false, watchOn).notices).toEqual([]);
  // Aus Takip heraus und wieder hinein: keine zweite Meldung
  const out = run([watched(1)], entered.memory, false, watchOn);
  expect(run([watched(3)], out.memory, false, watchOn).notices).toEqual([]);
});

frm51('Takip: ein Treffer, der gleich beim ersten Sehen in Takip steht, wird gemeldet; die Grundlinie bleibt still', () => {
  expect(run([watched(3)], {}, false, watchOn).notices.map((n) => n.events)).toEqual([['watch']]);
  expect(run([watched(3)], {}, true, watchOn).notices).toEqual([]);
});

frm51('Takip: abgewählt meldet nichts, wird aber gemerkt; gültig löst Takip nicht mehr aus', () => {
  const off = run([watched(3)], {}, false, settings);
  expect(off.notices).toEqual([]);
  expect(run([watched(3)], off.memory, false, watchOn).notices).toEqual([]);
  const valid = run([watched(5, { verdict: 'valid' })], {}, false, watchOn);
  expect(valid.notices.map((n) => n.events)).toEqual([['valid']]);
});

frm51('Alter Speicher ohne watch: kein Meldungsschwall; erst ein späterer Eintritt meldet', () => {
  const key = hitKey('EURUSD', watched(3));
  // Alter Stand: gesehen, aber ohne Feld watch
  const old = { [key]: { valid: false, target: false } };
  const stillWatching = run([watched(3)], old, false, watchOn);
  expect(stillWatching.notices).toEqual([]);
  expect(stillWatching.memory[key].watch).toBe(true);
  // Alter Stand eines Treffers, der gerade nicht in Takip steht: der Eintritt danach meldet
  const notYet = run([watched(1)], old, false, watchOn);
  expect(notYet.notices).toEqual([]);
  expect(notYet.memory[key].watch).toBe(false);
  expect(run([watched(3)], notYet.memory, false, watchOn).notices.map((n) => n.events)).toEqual([['watch']]);
});

frm51('Meldung trägt die Kanäle der Zeile', () => {
  const channels = { system: true, sound: false };
  const base = run([watched(1)], {}, true, { ...watchOn, channels });
  const next = run([watched(3)], base.memory, false, { ...watchOn, channels });
  expect(next.notices[0].channels).toEqual(channels);
  expect(run([watched(1)], {}, false, watchOn).notices).toEqual([]);
});

/* ——— Zeilen der Matrix: Hepsi (drei Zustände) und Vorrang der eigenen Zeile ——— */

const rule = (over: Partial<AlarmRule['events']> = {}, system = false, sound = false): AlarmRule => ({ events: { watch: false, valid: false, target: false, ...over }, system, sound });
const all = rule({ watch: true, valid: true, target: true }, true, true);

frm51('Hepsi: alle, keine oder ein Teil; gesperrte Felder zählen nicht', () => {
  expect(allState([all])).toBe('all');
  expect(allState([rule()])).toBe('none');
  expect(allState([rule({ valid: true })])).toBe('mixed');
  expect(allState([all, rule()])).toBe('mixed');
  // Systemmeldung gesperrt: eine Zeile mit allem außer system gilt als „all“
  expect(allState([{ ...all, system: false }], ['system'])).toBe('all');
  expect(setAll(rule(), true, ['system'])).toEqual({ ...all, system: false });
  expect(setAll(all, false)).toEqual(rule());
  expect(setField(rule(), 'target', true).events.target).toBe(true);
  expect(getField(setField(rule(), 'sound', true), 'sound')).toBe(true);
});

frm51('Eigene Zeile hat Vorrang: auch ein Favorit nutzt dann nur seine Zeile', () => {
  const prefs = { events: { watch: true, valid: true, target: false }, forms: ['ABCD'] as ScanFormation[], system: true, sound: false };
  const src = { accountId: 'A', own: ['A|GBPJPY'], rules: { 'A|GBPJPY': rule({ target: true }) }, favoritesEnabled: true, favoriteSymbols: new Set(['GBPJPY', 'EURUSD']), prefs };
  // Favorit mit eigener Zeile: nur die eigene
  expect(effectiveRule('GBPJPY', src)).toEqual(rule({ target: true }));
  // Favorit ohne eigene Zeile: die Zeile der Favoriten
  expect(effectiveRule('EURUSD', src)).toEqual(favoritesRule(prefs));
  // Kein Favorit, keine eigene Zeile: keine Regel
  expect(effectiveRule('US30', src)).toBeNull();
  // „Alle Favoriten“ aus: nur die eigene Zeile gilt, der Favorit ohne Zeile schweigt
  expect(effectiveRule('EURUSD', { ...src, favoritesEnabled: false })).toBeNull();
  expect(effectiveRule('GBPJPY', { ...src, favoritesEnabled: false })).toEqual(rule({ target: true }));
  // Eigenes Produkt ohne Eintrag erbt die Zeile der Favoriten (Übernahme)
  expect(effectiveRule('US30', { ...src, own: ['A|US30'] })).toEqual(favoritesRule(prefs));
});

frm51('Der Speicher nimmt alte und neue Formen: Takip fehlt = aus, Produktzeilen werden geprüft', () => {
  const legacy = parsePersonal({ active: true, events: { valid: true, target: false }, forms: ['GAR'], system: true, sound: true });
  expect(legacy.prefs.events).toEqual({ watch: false, valid: true, target: false });
  expect(favoritesRule(legacy.prefs)).toEqual({ events: { watch: false, valid: true, target: false }, system: true, sound: true });
  expect(parsePersonal({ events: { watch: true } }).prefs.events.watch).toBe(true);
  const local = parseLocal(JSON.stringify({ enabled: ['A|X'], rules: { 'A|X': { events: { watch: true }, system: true }, 'A|Y': 'kaputt' }, memory: { 'A|X': { k1: { valid: true, target: false }, k2: { valid: true, target: false, watch: true }, k3: { valid: 'x', target: false } } } }));
  expect(local.rules).toEqual({ 'A|X': rule({ watch: true }, true, false) });
  expect(Object.keys(local.memory['A|X'])).toEqual(['k1', 'k2']);
  // Ältere Einträge ohne rules bleiben lesbar
  expect(parseLocal(JSON.stringify({ enabled: ['A|X'] })).rules).toEqual({});
});
