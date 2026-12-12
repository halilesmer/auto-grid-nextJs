/**
 * Uzayan AB=CD (1208-A8, P6): schließt eine Kerze jenseits der Zone am D (das Ereignis von ABCD-22), bevor am Level ein Handel eröffnet ist,
 * rückt das D-Ziel von Level 1 auf AB × 1,382, dann auf AB × 1,618 (1212-A20.1, A20.2). Ohne Zone kein Ereignis, also kein Weiterrücken (1212-A22.1).
 * Von Hand gerechnet: Level 1 = 139, 1,382 → 150,46, 1,618 → 157,54; Stop = Level + 0,382 × (Level − C), TP1 am Einstieg = Level − 0,382 × (Level − C).
 * FRM-69 Uzayan AB=CD
 */
import { expect, test } from '@playwright/test';
import { analyzeAbcd, checkAbcdCandidate } from '../../src/lib/formation/abcdChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { runHistoryScan } from '../../src/lib/formation/historyScanRun';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { DEFAULT_FORMATION_RULES, ruleChanged, ruleSettingOf, rulesDiffCountFor, rulesFingerprint, rulesKeySuffix, sanitizeFormationRules, type FormationRules } from '../../src/lib/formation/rules';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { hitState, reasonOf, type ScanHit } from '../../src/lib/formation/scan';
import { checkScore } from '../../src/lib/formation/score';
import { exemptFor, settle } from '../../src/lib/formation/settle';
import { buildShotData } from '../../src/lib/formation/shotData';
import type { Candidate } from '../../src/lib/formation/types';
import * as X from '../fixtures/abcd-extended-rows';
import { END, H4, barsOf, mirror, walk, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const D = DEFAULT_FORMATION_RULES;
const ON: FormationRules = { ...D, abcdExtended: true };
const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-69' }, fn);

const ctxOf = (rows: Row[], r: FormationRules = D) => new FormationContext('TEST', { H4: barsOf(rows, H4) }, { trend: FIXTURE_TREND, entryRule: true, rules: r });
const at = (rows: Row[], r: FormationRules = D, t = END) => analyzeAbcd(ctxOf(rows, r), t)[0].candidate;
const row = (c: Candidate) => c.checks.find((k) => k.id === 'ABCD-30');
const state = (c: Candidate, id: string) => c.checks.find((k) => k.id === id)?.state;
const drawing = (c: Candidate, id: string) => c.drawings.find((d) => d.id === id);
const price = (c: Candidate, id: string) => drawing(c, id)?.anchors[0].price;
const timeAt = (idx: number) => idx * H4;
/** Die Verkaufsformation A 100, B 130, C 109 der Reihen */
const isOurs = (c: Candidate) => c.points.A?.price === 100 && c.points.B?.price === 130 && c.points.C?.price === 109;

/** Zum Schluss der Kerze `idx` */
const closeOf = (rows: Row[], idx: number, r: FormationRules) => at(rows, r, timeAt(idx) + H4);

frm('Einstellung: Voreinstellung aus; kaputte Werte fallen auf aus; eigener Abdruck, Verlaufssatz und Alarmschlüssel', () => {
  expect(D.abcdExtended).toBe(false);
  expect(sanitizeFormationRules({ abcdExtended: true }).abcdExtended).toBe(true);
  expect(sanitizeFormationRules({ abcdExtended: 'yes' }).abcdExtended).toBe(false);
  expect(rulesFingerprint(D)).toBe('');
  expect(rulesFingerprint(ON)).toBe('ex:1');
  const settings = { trend: DEFAULT_TREND_SETTINGS, entryRule: true };
  expect(setKeyOf({ ...settings, rules: D })).toBe(setKeyOf(settings));
  expect(setKeyOf({ ...settings, rules: ON })).not.toBe(setKeyOf(settings));
  expect(rulesKeySuffix(D)).toBe('');
  expect(rulesKeySuffix(ON)).toBe('|rex:1');
});

frm('Schluss jenseits der Zone am Level 1: aus → ungültig durch ABCD-22 (wie heute); an → uzayan, D-Bereich bei 1,382, noch ohne Handel', () => {
  const rows = X.after(X.JUMP);
  const off = at(rows);
  expect(off.verdict).toBe('invalid');
  expect(off.invalidBy).toContain('ABCD-22');
  expect(row(off)).toBeUndefined();

  const on = at(rows, ON);
  expect(isOurs(on)).toBe(true);
  expect(on.verdict).toBe('forming');
  expect(on.invalidBy).toEqual([]);
  expect(row(on)).toMatchObject({ state: 'met', value: 1.382, status: 'assumption' });
  expect(state(on, 'ABCD-08')).toBe('unmet');
  expect(state(on, 'ABCD-22')).toBe('unmet');
  expect(on.trade?.entry ?? null).toBeNull();
  // Zeichnungen: das Level der Stufe (150,46), die Zone dort, und das überschrittene Level 1 (139) bleibt sichtbar
  expect(price(on, 'Z-ABCD-02')).toBeCloseTo(150.46, 6);
  const zone = drawing(on, 'Z-ABCD-04')!.anchors.map((a) => a.price);
  expect(Math.max(...zone)).toBeCloseTo(150.46, 6);
  expect(price(on, 'Z-ABCD-13')).toBeCloseTo(139, 6);
  expect(drawing(on, 'Z-ABCD-15')).toBeUndefined();
  expect(drawing(on, 'Z-ABCD-06')!.label).toBe('ext1382');
});

frm('Erst mit der Kerze, die jenseits schließt: davor ist es das AB=CD am Level 1 (kein Blick in die Zukunft)', () => {
  const rows = X.after(X.TOUCH_1618);
  expect(row(closeOf(rows, 66, ON))).toBeUndefined();
  expect(row(closeOf(rows, 67, ON))?.value).toBe(1.382);
  expect(row(closeOf(rows, 69, ON))?.value).toBe(1.382);
  expect(row(closeOf(rows, 70, ON))?.value).toBe(1.618);
  expect(row(closeOf(rows, 72, ON))?.value).toBe(1.618);
});

frm('Berührung bei 1,382: Einstieg, Stop und Ziel am neuen Level (150,46 / 166,29772 / 134,62228), Einstieg erst in der Kerze, die es erreicht', () => {
  const rows = X.after(X.TOUCH_1382);
  expect(closeOf(rows, 69, ON).trade?.entry ?? null).toBeNull();
  const c = closeOf(rows, 70, ON);
  expect(c.verdict).toBe('valid');
  expect(c.side).toBe('sell');
  expect(c.trade!.entry).toBeCloseTo(150.46, 6);
  expect(c.trade!.stop).toBeCloseTo(166.29772, 5);
  expect(c.trade!.tp1AtEntry).toBeCloseTo(134.62228, 5);
  expect(c.trade!.entryIdx).toBe(70);
  expect(state(c, 'ABCD-08')).toBe('met');
  expect(at(rows).verdict).toBe('invalid');
});

frm('Spiegel (Kauf): derselbe Ablauf mit gespiegelten Preisen', () => {
  const c = at(mirror(X.after(X.TOUCH_1382)), ON);
  expect(c.side).toBe('buy');
  expect(c.trade!.entry).toBeCloseTo(200 - 150.46, 6);
  expect(c.trade!.stop).toBeCloseTo(200 - 166.29772, 5);
  expect(row(c)?.value).toBe(1.382);
});

frm('Schluss jenseits der Zone bei 1,382: weiter auf 1,618; Berührung dort: Einstieg 157,54, Stop 176,08228, TP1 138,99772', () => {
  const beyond = at(X.after(X.BEYOND_1382), ON);
  expect(beyond.verdict).toBe('forming');
  expect(row(beyond)?.value).toBe(1.618);
  expect(price(beyond, 'Z-ABCD-02')).toBeCloseTo(157.54, 6);
  expect(price(beyond, 'Z-ABCD-13')).toBeCloseTo(139, 6);
  expect(price(beyond, 'Z-ABCD-15')).toBeCloseTo(150.46, 6);
  expect(beyond.trade?.entry ?? null).toBeNull();

  const c = at(X.after(X.TOUCH_1618), ON);
  expect(c.verdict).toBe('valid');
  expect(c.trade!.entry).toBeCloseTo(157.54, 6);
  expect(c.trade!.stop).toBeCloseTo(176.08228, 5);
  expect(c.trade!.tp1AtEntry).toBeCloseTo(138.99772, 5);
  expect(c.trade!.entryIdx).toBe(72);
});

frm('Jenseits von 1,618 ist Schluss: der Docht über 1,618 × AB nimmt das AB=CD aus der Wahl', () => {
  // ohne Handel: Kerze 70 springt über 1,382, Kerze 71 läuft über 1,618 × AB hinaus, ohne 157,54 vorher mit Toleranz berührt zu haben
  const c = at(X.after([...X.BEYOND_1382, 159.5]), ON);
  expect(isOurs(c)).toBe(false);
});

frm('Ein am Level 1 eröffneter Handel verlängert nicht (1212-A20.2): an und aus gleich', () => {
  // D 142 auf gleichmäßigem Schenkel: Einstieg an Level 1 (RSI), erst spätere Kerzen schließen jenseits
  const rows = zig([...X.VORLAUF, 142], 8, 0);
  const off = at(rows);
  expect(off.trade!.entry).toBeCloseTo(139, 6);
  const on = at(rows, ON);
  expect(row(on)).toBeUndefined();
  expect(on).toEqual(off);
});

frm('Ohne Zone kein Ereignis, also kein Weiterrücken (1212-A22.1)', () => {
  const none = X.after(X.BEYOND_1382, X.VORLAUF_NO_1);
  expect(row(at(none, ON))).toBeUndefined();
  // Zone nur am Level 1: auf 1,382 gerückt, aber nicht weiter
  const one = at(X.after(X.BEYOND_1382, X.VORLAUF_NO_1382), ON);
  expect(row(one)?.value).toBe(1.382);
  expect(price(one, 'Z-ABCD-02')).toBeCloseTo(150.46, 6);
});

frm('Die Kerze, die den Schritt auslöst, eröffnet nicht am neuen Level (ihr Docht zählt nicht)', () => {
  // Index 67: Docht bis 149,6, Schluss 140; danach fällt der Kurs, 150,46 wird nie wieder erreicht
  const rows = X.after(X.UP);
  rows.push([136.5, 149.6, 136.4, 140], [140, 140.1, 137.9, 138], [138, 138.1, 135.9, 136]);
  const c = at(rows, ON);
  expect(row(c)?.value).toBe(1.382);
  expect(c.verdict).toBe('forming');
  expect(c.trade?.entry ?? null).toBeNull();
  // erst eine spätere Berührung eröffnet (Kerze 73: Docht 149,1)
  rows.push(...walk(136, [139.5, 143, 146, 149]));
  const later = at(rows, ON);
  expect(later.trade!.entry).toBeCloseTo(150.46, 6);
  expect(later.trade!.entryIdx).toBe(73);
});

frm('Uzayan: weder Erken dönüş noch C-Bein-Handel (1212-A22.3)', () => {
  // nach dem Sprung ein breiter Umschwung zurück unter Level 1: am Level 1 wäre er „erken dönüş“-fähig, beim Uzayan nicht
  const rows = X.after([...X.JUMP, 143.5, 147, 137, 130]);
  const c = at(rows, ON);
  expect(row(c)?.value).toBe(1.382);
  expect(c.trade?.earlyReversal).toBeUndefined();
  expect(c.trade?.cLeg).toBeUndefined();
});

frm('Eigene Punkte: dieselbe Stufe und derselbe Einstieg wie in der Suche', () => {
  const rows = X.after(X.TOUCH_1382);
  const wick = (idx: number, high: boolean) => ({ time: timeAt(idx), price: high ? rows[idx][1] : rows[idx][2] });
  const points = { tf: 'H4' as const, a: wick(X.A_IDX, false), b: wick(X.B_IDX, true), c: wick(X.C_IDX, false) };
  const on = checkAbcdCandidate(ctxOf(rows, ON), END, points);
  expect(row(on)?.value).toBe(1.382);
  expect(on.trade!.entry).toBeCloseTo(150.46, 6);
  expect(row(checkAbcdCandidate(ctxOf(rows), END, points))).toBeUndefined();
});

frm('Verlauf: der Handel am neuen Level wird aufgezeichnet; ohne die Einstellung nicht', () => {
  const rows = X.after([...X.TOUCH_1382, 147.5, 145]);
  const scan = (r: FormationRules) => {
    const res = runHistoryScan({ id: 1, symbol: 'TEST', input: { H4: barsOf(rows, H4) }, trend: FIXTURE_TREND, entryRule: true, from: 0, to: rows.length * H4, open: [], forms: ['ABCD'], rules: r });
    if (!res.ok) throw new Error('scan failed');
    return res.trades.map((t) => t.entry);
  };
  expect(scan(D).filter((e) => Math.abs(e - 150.46) < 1e-6)).toEqual([]);
  expect(scan(ON).filter((e) => Math.abs(e - 150.46) < 1e-6)).toHaveLength(1);
});

frm('Zeile ABCD-30: nur Auskunft, zählt nicht in die Punkte; Marke, Zahnrad, Chip und Text', () => {
  const c = at(X.after(X.JUMP), ON);
  const without = { ...c, checks: c.checks.filter((k) => k.id !== 'ABCD-30') };
  expect(checkScore(c)).toEqual(checkScore(without));
  expect(ruleSettingOf('ABCD-30')).toEqual({ tab: 'abcd', setting: 'abcdExtended' });
  expect(rulesDiffCountFor('ABCD', ON)).toBe(1);
  expect(rulesDiffCountFor('GAR', { ...ON, gartleyC: 'abcd' })).toBe(1);
  expect(ruleChanged('ABCD', 'ABCD-30', ON)).toBe(true);
  expect(ruleChanged('ABCD', 'ABCD-30', D)).toBe(false);
  expect(ruleText('tr', 'ABCD-30')).toContain('Uzayan AB=CD');
  expect(ruleText('en', 'ABCD-30')).toContain('Extended AB=CD');
  expect(ruleText('de', 'ABCD-30')).toContain('Verlängertes AB=CD');
});

frm('Bilgi-Zeile (1212-A26.1): mit und ohne ABCD-30 dieselben Zähler, dasselbe Urteil, derselbe Grund und dasselbe Bild', () => {
  for (const closes of [X.JUMP, X.TOUCH_1382, X.TOUCH_1618]) {
    const c = at(X.after(closes), ON);
    expect(row(c)).toMatchObject({ info: true });
    const without: Candidate = { ...c, checks: c.checks.filter((k) => k.id !== 'ABCD-30') };
    const hit = (candidate: Candidate): ScanHit => ({ form: 'ABCD', tf: 'H4', candidate });
    expect(checkScore(c)).toEqual(checkScore(without));
    expect(settle(c.verdict, c.checks, exemptFor('ABCD', c.checks))).toBe(settle(without.verdict, without.checks, exemptFor('ABCD', without.checks)));
    expect(c.invalidBy).not.toContain('ABCD-30');
    expect(hitState(hit(c))).toBe(hitState(hit(without)));
    expect(reasonOf(hit(c))).toEqual(reasonOf(hit(without)));
    const shot = (candidate: Candidate) => buildShotData({ hit: hit(candidate), symbol: 'TEST', stamp: '', locale: 'tr', t: (k) => k, number: (v) => String(v) });
    expect(shot(c).scores).toEqual(shot(without).scores);
    expect(shot(c).legend).toEqual(shot(without).legend);
    // die Zeile steht im Bild und trägt dort die Marke, die sie von einer gezählten Verstärkung unterscheidet
    const texts = shot(c).groups.flatMap((g) => g.rows.map((r) => r.text));
    expect(texts.filter((x) => x.includes('Uzayan AB=CD'))).toEqual([expect.stringContaining('(formation.mark.info)')]);
  }
});

frm('Zeile ABCD-30 nennt die gemessene Stufe (1212-A29.1): die „Level 1“-Zeilen messen dort', () => {
  expect(ruleText('tr', 'ABCD-30', ON, 1.382)).toContain('„Seviye 1“ satırları 1,382 seviyesini ölçer');
  expect(ruleText('tr', 'ABCD-30', ON, 1.618)).toContain('1,618 seviyesini ölçer');
  expect(ruleText('en', 'ABCD-30', ON, 1.382)).toContain('rows measure level 1.382');
  expect(ruleText('de', 'ABCD-30', ON, 1.618)).toContain('messen die „Level 1“-Zeilen das Level 1,618');
  // das geteilte Bild trägt denselben Text
  const c = at(X.after(X.TOUCH_1618), ON);
  const shot = buildShotData({ hit: { form: 'ABCD', tf: 'H4', candidate: c }, symbol: 'TEST', stamp: '', locale: 'tr', rules: ON, t: (k) => k, number: (v) => String(v) });
  expect(shot.groups.flatMap((g) => g.rows.map((r) => r.text)).filter((x) => x.includes('1,618 seviyesini ölçer'))).toHaveLength(1);
});

frm('Docht der auslösenden Kerze über dem späteren Einstieg: Stand zählt dieselbe TP1, die der Handel zeigt (D = äußerster Docht seit C)', () => {
  // Index 67: Docht 150,4, Schluss 140; Index 70 berührt 150,46 mit 149,6; danach fällt der Kurs auf 134,4
  const rows = X.after(X.UP);
  rows.push([136.5, 150.4, 136.4, 140], ...walk(140, [143.5, 147, 149.5]));
  const open = at(rows, ON);
  expect(open.trade!.entryIdx).toBe(70);
  // Ziel-Fib C 109 → D 150,4: TP1 = 150,4 − 0,382 × 41,4 (ab der Einstiegskerze allein wären es 134,09)
  expect(open.trade!.tp1).toBeCloseTo(134.5852, 4);
  rows.push(...walk(149.5, [145, 141, 134.5]));
  const later = at(rows, ON);
  expect(later.trade!.tp1).toBeCloseTo(134.5852, 4);
  expect(later.trade!.status!.kind).toBe('tp1');
});

frm('1212-A22.2 (A): am Level 1 durch eine andere Regel ausgeschieden und Schluss jenseits der Zone → Uzayan; am neuen Level wird neu gemessen', () => {
  // Index 67: breite Gegenkerze (136 → 141): an Level 1 volumenstark gegen den Trade (ABCD-27) und Schluss jenseits der Zone (ABCD-22)
  const rows = X.after([112.5, 116, 119.5, 123, 126.5, 130, 133, 136, 141, 143.5, 147, 149.5]);
  const off = closeOf(rows, 67, D);
  expect(off.verdict).toBe('invalid');
  expect(off.invalidBy).toEqual(expect.arrayContaining(['ABCD-22', 'ABCD-27']));

  const stepped = closeOf(rows, 67, ON);
  expect(row(stepped)?.value).toBe(1.382);
  expect(stepped.verdict).toBe('forming');
  expect(stepped.invalidBy).toEqual([]);

  const c = closeOf(rows, 70, ON);
  expect(c.verdict).toBe('valid');
  expect(state(c, 'ABCD-27')).toBe('unmet');
  expect(c.trade!.entry).toBeCloseTo(150.46, 6);
});
