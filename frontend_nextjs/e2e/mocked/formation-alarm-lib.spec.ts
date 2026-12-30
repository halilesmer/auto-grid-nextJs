/**
 * Formationsalarm ohne Browser (alarm.ts): aus zwei Suchläufen werden Meldungen. Die Kandidaten sind von Hand gebaut.
 * FRM-27 Alarm bei gültig und Zielpunkt, ohne Doppelmeldung
 */
import { test, expect } from '@playwright/test';
import { ALL_TFS, evaluateAlarm, eventName, hitKey, MEMORY_LIMIT, NO_EVENTS, type AlarmRule, type AlarmSettings } from '../../src/lib/formation/alarm';
import { parsePersonal, personalValue } from '../../src/lib/formation/alarmPersonal';
import { parseRows, rowsValue } from '../../src/lib/formation/alarmRows';
import { allState, effectiveRule, favoritesRule, getField, reportsNothing, setAll, setField } from '../../src/lib/formation/alarmScope';
import { noticeTrade } from '../../src/lib/formation/alarmTelegram';
import { parseLocal } from '../../src/lib/formation/alarmStore';
import type { ScanFormation, ScanHit } from '../../src/lib/formation/scan';
import type { Check, CheckState, Verdict } from '../../src/lib/formation/types';

const frm = (name: string, body: () => void) => test(name, { tag: '@FRM-27' }, body);

const pt = (i: number) => ({ time: 1000 + i * 100, price: 10 + i });
const settings: AlarmSettings = { events: { ...NO_EVENTS, watch: false, valid: true, target: true, stop: false }, forms: ['ABCD', 'GAR', 'BAT', 'BUT', 'CRB', 'CYP', 'CDT'] };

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

// Doppeltop/-boden: H2 ist der äußerste Docht seit N und steht schon mit der ersten Kerze nach N; erreicht ist er erst mit CDT-05 ☑ (1218-A7)
frm('Doppelboden meldet den Zielpunkt H2 erst, wenn H2 die Zone erreicht (CDT-05)', () => {
  const cdt = (reached: CheckState) => {
    const h = hit({ form: 'CDT', tf: 'H1', verdict: 'forming', target: true });
    return { ...h, candidate: { ...h.candidate, checks: [{ id: 'CDT-05', kind: 'required', status: 'confirmed', state: reached, drawings: [] } satisfies Check] } };
  };
  const base = run([hit({ form: 'CDT', tf: 'H1', verdict: 'forming', target: false })], {}, true);
  const early = run([cdt('unmet')], base.memory);
  expect(early.notices).toEqual([]);
  const reached = run([cdt('met')], early.memory);
  expect(reached.notices.map((n) => n.events)).toEqual([['target']]);
  expect(run([cdt('met')], reached.memory).notices).toEqual([]);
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
  const off = run([hit({ verdict: 'valid', target: true })], base.memory, false, { ...settings, events: { ...NO_EVENTS, watch: false, valid: false, target: true, stop: false } });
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
const watchOn: AlarmSettings = { ...settings, events: { ...NO_EVENTS, watch: true, valid: true, target: true, stop: false } };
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

/* ——— Libra (1223-A1.2): der Einstieg E steht vor der Berührung an der laufenden Kerze und wandert mit jeder neuen ——— */

function libra(opts: { e: number | null; verdict?: Verdict; required?: number; touched?: boolean; p3?: number }): ScanHit {
  const points: Record<string, { time: number; price: number }> = { P1: pt(0), P2: pt(2), C: pt(1), P3: pt(opts.p3 ?? 3) };
  if (opts.touched) points.K = pt(opts.e ?? 9);
  if (opts.e !== null) points.E = pt(opts.e);
  return { form: 'LIB', tf: 'H1', candidate: { code: 'LIB', side: 'sell', tf: 'H1', points, checks: met(opts.required ?? 3), drawings: [], verdict: opts.verdict ?? 'forming' } };
}
const libraOn: AlarmSettings = { ...settings, events: { ...NO_EVENTS, watch: true, valid: true, target: true }, forms: ['LIB'] };

frm51('Libra: der wandernde Einstieg meldet dieselbe Formation nicht erneut', () => {
  const first = run([libra({ e: 4 })], {}, false, libraOn);
  expect(first.notices.map((n) => n.events)).toEqual([['watch']]);
  const nextCandle = run([libra({ e: 5 })], first.memory, false, libraOn);
  expect(nextCandle.notices).toEqual([]);
  expect(run([libra({ e: null })], nextCandle.memory, false, libraOn).notices).toEqual([]);
  // gültig und berührt: je Übergang eine Meldung, danach Ruhe
  const valid = run([libra({ e: 6, verdict: 'valid' })], nextCandle.memory, false, libraOn);
  expect(valid.notices.map((n) => n.events)).toEqual([['valid']]);
  const touched = run([libra({ e: 7, verdict: 'valid', touched: true })], valid.memory, false, libraOn);
  expect(touched.notices.map((n) => n.events)).toEqual([['target']]);
  // ein anderer P3 ist eine andere Formation
  expect(run([libra({ e: 7, p3: 5 })], touched.memory, false, libraOn).notices.map((n) => n.events)).toEqual([['watch']]);
});

frm51('Libra: ein Speicher mit alten Schlüsseln (mit Einstieg) meldet nach dem Update nichts nach', () => {
  const base = hitKey('EURUSD', libra({ e: null }));
  const old = { [`${base}-${pt(4).time}`]: { valid: false, target: false, watch: true, stop: false }, [`${base}-${pt(5).time}`]: { valid: true, target: false, watch: true, stop: false } };
  const next = run([libra({ e: 6, verdict: 'valid' })], old, false, libraOn);
  expect(next.notices).toEqual([]);
  expect(next.memory).toEqual({ [base]: { valid: true, target: false, watch: true, stop: false } });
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
  const channels = { system: true, sound: false, telegram: false };
  const base = run([watched(1)], {}, true, { ...watchOn, channels });
  const next = run([watched(3)], base.memory, false, { ...watchOn, channels });
  expect(next.notices[0].channels).toEqual(channels);
  expect(run([watched(1)], {}, false, watchOn).notices).toEqual([]);
});

/* ——— Zeilen der Matrix: Hepsi (drei Zustände) und Vorrang der eigenen Zeile ——— */

const rule = (over: Partial<AlarmRule['events']> = {}, system = false, sound = false, telegram = false): AlarmRule => ({ events: { ...NO_EVENTS, watch: false, valid: false, target: false, stop: false, ...over }, system, sound, telegram, tfs: { ...ALL_TFS } });
const all = rule({ watch: true, valid: true, target: true, stop: true, myTp1: true, myTp2: true, myStop: true }, true, true, true);

frm51('Hepsi: alle, keine oder ein Teil; gesperrte Felder zählen nicht', () => {
  expect(allState([all])).toBe('all');
  expect(allState([rule()])).toBe('none');
  expect(allState([rule({ valid: true })])).toBe('mixed');
  expect(allState([all, rule()])).toBe('mixed');
  // Systemmeldung gesperrt: eine Zeile mit allem außer system gilt als „all“
  expect(allState([{ ...all, system: false }], ['system'])).toBe('all');
  expect(setAll(rule(), true, ['system'])).toEqual({ ...all, system: false });
  // Telegram gesperrt (kein verbundener Chat, FRM-83): „Hepsi“ lässt es aus und der gespeicherte Wert bleibt
  expect(allState([{ ...all, telegram: false }], ['telegram'])).toBe('all');
  expect(setAll(rule(), true, ['telegram'])).toEqual({ ...all, telegram: false });
  expect(setAll(all, false, ['telegram'])).toEqual({ ...rule(), telegram: true });
  expect(setAll(all, false)).toEqual(rule());
  expect(setField(rule(), 'target', true).events.target).toBe(true);
  expect(getField(setField(rule(), 'sound', true), 'sound')).toBe(true);
});

frm51('Eigene Zeile hat Vorrang: auch ein Favorit nutzt dann nur seine Zeile', () => {
  const prefs = { events: { ...NO_EVENTS, watch: true, valid: true, target: false, stop: false }, forms: ['ABCD'] as ScanFormation[], system: true, sound: false, telegram: false, tfs: { ...ALL_TFS } };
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
  expect(legacy.prefs.events).toEqual({ ...NO_EVENTS, watch: false, valid: true, target: false, stop: false });
  expect(favoritesRule(legacy.prefs)).toEqual({ events: { ...NO_EVENTS, watch: false, valid: true, target: false, stop: false }, system: true, sound: true, telegram: false, tfs: ALL_TFS });
  expect(parsePersonal({ events: { watch: true } }).prefs.events.watch).toBe(true);
  const local = parseLocal(JSON.stringify({ enabled: ['A|X'], rules: { 'A|X': { events: { watch: true }, system: true }, 'A|Y': 'kaputt' }, memory: { 'A|X': { k1: { valid: true, target: false }, k2: { valid: true, target: false, watch: true }, k3: { valid: 'x', target: false } } } }));
  expect(local.rules).toEqual({ 'A|X': rule({ watch: true }, true, false) });
  // FRM-84: der gemerkte Stand liegt im Worker; ein alter Browser-Eintrag wird nicht mehr gelesen
  expect(local).not.toHaveProperty('memory');
  // Ältere Einträge ohne rules bleiben lesbar
  expect(parseLocal(JSON.stringify({ enabled: ['A|X'] })).rules).toEqual({});
});

/* ——— Zeiteinheiten der Matrix (1215-A1) ——— */

const frm73 = (name: string, body: () => void) => test(name, { tag: '@FRM-74' }, body);

frm73('Maske: alte Werte (0–31) lesen alle vier Zeiteinheiten als an, Bit 5–8 bedeuten aus', () => {
  const rows = parseRows({ A: { rows: { OLD: 31, NONE: 0, H4OFF: 31 | (1 << 7), ALLOFF: 31 | (0b1111 << 5) } } });
  expect(rows.rules['A|OLD'].tfs).toEqual(ALL_TFS);
  expect(rows.rules['A|NONE'].tfs).toEqual(ALL_TFS);
  expect(rows.rules['A|H4OFF'].tfs).toEqual({ M15: true, H1: true, H4: false, D1: true });
  expect(reportsNothing(rows.rules['A|ALLOFF'])).toBe(true);
  expect(reportsNothing(rows.rules['A|OLD'])).toBe(false);
  // Hin und zurück; eine Zeile mit allen vier an behält die alte Zahl (kein Schreiben nach dem Update)
  expect(rowsValue(rows)).toEqual({ A: { rows: { OLD: 31, NONE: 0, H4OFF: 31 | (1 << 7), ALLOFF: 31 | (0b1111 << 5) } } });
});

frm73('Zeile „Alle Favoriten“: fehlt das Feld, sind alle vier an; es wird gespeichert und gelesen', () => {
  expect(parsePersonal({ events: { valid: true } }).prefs.tfs).toEqual(ALL_TFS);
  const prefs = parsePersonal({ tfs: { M15: false, D1: false } }).prefs;
  expect(prefs.tfs).toEqual({ M15: false, H1: true, H4: true, D1: false });
  expect(parsePersonal(personalValue({ active: true, prefs })).prefs.tfs).toEqual(prefs.tfs);
  expect(favoritesRule(prefs).tfs).toEqual(prefs.tfs);
});

frm73('evaluateAlarm: kein Treffer in einer abgewählten Zeiteinheit meldet; der Stand wird trotzdem gemerkt', () => {
  const off: AlarmSettings = { ...settings, tfs: { M15: true, H1: true, H4: false, D1: true } };
  const base = run([hit({ verdict: 'forming', target: false })], {}, true, off);
  const next = run([hit({ verdict: 'valid', target: true })], base.memory, false, off);
  expect(next.notices).toEqual([]);
  // Später eingeschaltet: nichts wird nachgemeldet (der Stand ist gemerkt)
  expect(run([hit({ verdict: 'valid', target: true })], next.memory, false, settings).notices).toEqual([]);
  // Eine andere Zeiteinheit meldet weiter
  const h1 = run([hit({ tf: 'H1', verdict: 'valid', target: true })], {}, false, off);
  expect(h1.notices).toHaveLength(1);
  // Ohne Angabe (alte Aufrufer) sind alle vier an
  expect(run([hit({ verdict: 'valid', target: true })], {}, false, settings).notices).toHaveLength(1);
});

frm73('Hepsi berührt die Zeiteinheiten nicht; ein Zeiteinheit-Feld ändert nur sich', () => {
  const closed = { ...all, tfs: { M15: false, H1: false, H4: false, D1: false } };
  expect(setAll(rule(), true).tfs).toEqual(ALL_TFS);
  expect(setAll(closed, true).tfs).toEqual(closed.tfs);
  expect(setAll(closed, false).tfs).toEqual(closed.tfs);
  expect(allState([closed])).toBe('all');
  expect(allState([{ ...all, tfs: closed.tfs }, all])).toBe('all');
  const one = setField(rule(), 'H1', false);
  expect(one.tfs).toEqual({ M15: true, H1: false, H4: true, D1: true });
  expect(getField(one, 'H1')).toBe(false);
  expect(one.events).toEqual(rule().events);
});

/* ——— Stop (FRM-85, 1222-A1): ein gültiger, eingegangener Handel endet am Stop ——— */

const frm85 = (name: string, body: () => void) => test(name, { tag: '@FRM-85' }, body);
const stopOn: AlarmSettings = { ...settings, events: { ...NO_EVENTS, watch: false, valid: true, target: true, stop: true } };
type Kind = 'open' | 'tp1' | 'stopped' | 'breakeven' | 'target';
/** Treffer mit Handelsblock und Stand; `stopNow` weicht nach einem nachgezogenen Stop vom ersten Stop ab */
const traded = (kind: Kind, over: { verdict?: Verdict; blocked?: boolean; tf?: 'H4' | 'H1' } = {}): ScanHit => {
  const h = hit({ verdict: over.verdict ?? 'valid', target: true, tf: over.tf });
  const trade = { entry: 1.1, stop: 1.09, tp1: 1.12, status: { kind, stopNow: 1.095 }, ...(over.blocked ? { blocked: { by: 'invalid' } } : {}) };
  return { ...h, candidate: { ...h.candidate, trade } } as unknown as ScanHit;
};

frm85('Stop meldet einmal, wenn der offene Handel am Stop endet', () => {
  const base = run([traded('open')], {}, true, stopOn);
  const next = run([traded('stopped')], base.memory, false, stopOn);
  expect(next.notices.map((n) => n.events)).toEqual([['stop']]);
  expect(run([traded('stopped')], next.memory, false, stopOn).notices).toEqual([]);
  // verschwindet und kommt zurück: keine zweite Meldung
  const gone = run([], next.memory, false, stopOn);
  expect(run([traded('stopped')], gone.memory, false, stopOn).notices).toEqual([]);
});

frm85('Kein Stop: Rest am Einstieg, Ziel, offener Handel, nicht gültige Formation, gesperrter Handel', () => {
  const quiet: ScanHit[] = [traded('open'), traded('tp1'), traded('breakeven'), traded('target'), traded('stopped', { verdict: 'forming' }), traded('stopped', { verdict: 'invalid' }), traded('stopped', { blocked: true })];
  for (const h of quiet) {
    const base = run([traded('open')], {}, true, stopOn);
    expect(run([h], base.memory, false, stopOn).notices).toEqual([]);
  }
});

frm85('Abgewählter Stop oder abgewählte Zeiteinheit meldet nichts und wird gemerkt', () => {
  const base = run([traded('open')], {}, true, stopOn);
  const off = run([traded('stopped')], base.memory, false, settings);
  expect(off.notices).toEqual([]);
  expect(run([traded('stopped')], off.memory, false, stopOn).notices).toEqual([]);
  expect(run([traded('stopped')], base.memory, false, { ...stopOn, tfs: { ...ALL_TFS, H4: false } }).notices).toEqual([]);
});

frm85('Ein Stand von vor dem Update meldet einen schon sichtbaren Stop nicht nach, einen späteren schon', () => {
  const key = hitKey('EURUSD', traded('open'));
  const old = { [key]: { valid: true, target: true, watch: false } };
  expect(run([traded('stopped')], old, false, stopOn).notices).toEqual([]);
  const open = run([traded('open')], old, false, stopOn);
  expect(run([traded('stopped')], open.memory, false, stopOn).notices.map((n) => n.events)).toEqual([['stop']]);
});

frm85('Der Stop bestimmt den Namen der Meldung, auch zusammen mit anderen Stufen', () => {
  expect(eventName(['stop'])).toBe('stop');
  expect(eventName(['valid', 'target', 'stop'])).toBe('stop');
  expect(eventName(['valid', 'target'])).toBe('both');
});

frm85('Alte gespeicherte Werte lesen Stop als aus; Zeile und Maske tragen ihn (Bit 10)', () => {
  expect(parsePersonal({ events: { valid: true, target: true } }).prefs.events.stop).toBe(false);
  expect(parsePersonal(undefined).prefs.events.stop).toBe(false);
  const on = parsePersonal({ events: { stop: true } });
  expect(on.prefs.events.stop).toBe(true);
  expect(parsePersonal(personalValue(on))).toEqual(on);
  const rowsOf = (mask: number) => parseRows({ A: { rows: { X: mask } } });
  for (let mask = 0; mask < 1024; mask++) expect(rowsOf(mask).rules['A|X'].events.stop).toBe(false);
  expect(rowsOf(1024).rules['A|X']).toMatchObject({ events: { ...NO_EVENTS, watch: false, valid: false, target: false, stop: true }, telegram: false, tfs: ALL_TFS });
  for (let mask = 0; mask < 2048; mask++) expect(rowsValue(rowsOf(mask))).toEqual({ A: { rows: { X: mask } } });
});

frm85('Die Telegram-Meldung eines Stops nennt den Stop, der auslöste', () => {
  expect(noticeTrade(traded('stopped'))).toEqual({ entry: 1.1, stop: 1.095, target: 1.12 });
  // Docht am Not-SL: der Handel endete dort, nicht am Schluss-Stop
  const wick = traded('stopped');
  Object.assign(wick.candidate.trade!, { emergencyStop: 1.08 });
  Object.assign(wick.candidate.trade!.status!, { stopBy: 'wick' });
  expect(noticeTrade(wick)?.stop).toBe(1.08);
  expect(noticeTrade(traded('open'))).toEqual({ entry: 1.1, stop: 1.09, stopState: 'onClose', target: 1.12 });
});

/* ——— „İşlemdekiler“ (FRM-86, 1222-A2): TP1, TP2 und Stop eigener Handel ——— */

const frm86 = (name: string, body: () => void) => test(name, { tag: '@FRM-86' }, body);

frm86('Alte Werte lesen „İşlemdekiler“ als aus; Zeile und Maske tragen die drei Felder (Bit 11–13)', () => {
  expect(parsePersonal({ events: { valid: true, target: true, stop: true } }).prefs.events).toMatchObject({ myTp1: false, myTp2: false, myStop: false });
  const on = parsePersonal({ events: { myTp1: true, myStop: true } });
  expect(on.prefs.events).toMatchObject({ myTp1: true, myTp2: false, myStop: true });
  expect(parsePersonal(personalValue(on))).toEqual(on);
  const rowsOf = (mask: number) => parseRows({ A: { rows: { X: mask } } });
  for (const old of [0, 1023, 2047]) expect(rowsOf(old).rules['A|X'].events).toMatchObject({ myTp1: false, myTp2: false, myStop: false });
  expect(rowsOf(2048).rules['A|X'].events).toEqual({ ...NO_EVENTS, myTp1: true });
  expect(rowsOf(4096).rules['A|X'].events).toEqual({ ...NO_EVENTS, myTp2: true });
  expect(rowsOf(8192).rules['A|X'].events).toEqual({ ...NO_EVENTS, myStop: true });
  for (let mask = 0; mask < 16384; mask += 7) expect(rowsValue(rowsOf(mask))).toEqual({ A: { rows: { X: mask } } });
});

frm86('Ohne Zeiteinheit meldet eine Zeile mit „İşlemdekiler“ weiter; ohne beides nichts', () => {
  const none = { M15: false, H1: false, H4: false, D1: false };
  expect(reportsNothing({ ...rule({ valid: true }), tfs: none })).toBe(true);
  expect(reportsNothing({ ...rule({ myStop: true }), tfs: none })).toBe(false);
});

frm86('Name der Meldung: Stop vor TP2 vor TP1', () => {
  expect(eventName(['myTp1'])).toBe('myTp1');
  expect(eventName(['myTp1', 'myTp2'])).toBe('myTp2');
  expect(eventName(['myTp1', 'myStop'])).toBe('myStop');
});
