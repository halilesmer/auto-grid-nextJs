/**
 * Uzayan AB=CD (1208-A8, P6): schließt eine Kerze jenseits der Zone am D (das Ereignis von ABCD-22), bevor am Level ein Handel eröffnet ist,
 * rückt das D-Ziel von Level 1 auf AB × 1,382, dann auf AB × 1,618 (1212-A20.1, A20.2). Ohne Zone kein Ereignis, also kein Weiterrücken (1212-A22.1).
 * Von Hand gerechnet: Level 1 = 139, 1,382 → 150,46, 1,618 → 157,54; Stop = Level + 0,382 × (Level − C), TP1 am Einstieg = Level − 0,382 × (Level − C).
 * FRM-69 Uzayan AB=CD
 */
import { SIG38_WAIT } from '../../src/lib/formation/xabcd';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { analyzeAbcd, checkAbcdCandidate } from '../../src/lib/formation/abcdChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { runHistoryScan } from '../../src/lib/formation/historyScanRun';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { ABCD_PARAMS, DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { DEFAULT_FORMATION_RULES, ruleChanged, ruleSettingOf, rulesDiffCount, rulesDiffCountFor, rulesFingerprint, rulesKeySuffix, sanitizeFormationRules, type FormationRules } from '../../src/lib/formation/rules';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { hitState, reasonOf, type ScanHit } from '../../src/lib/formation/scan';
import { checkScore } from '../../src/lib/formation/score';
import { exemptFor, settle } from '../../src/lib/formation/settle';
import { clearShownMemo } from '../../src/lib/formation/shownTrade';
import { buildShotData } from '../../src/lib/formation/shotData';
import type { Candidate } from '../../src/lib/formation/types';
import * as X from '../fixtures/abcd-extended-rows';
import { XAUUSD_M15_1114_1120 } from '../fixtures/formation-abcd-overshoot-rows';
import { END, H4, barsOf, mirror, walk, zig, type Row } from '../fixtures/formation-rows';
import { CHART_TREND_HL2, FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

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

frm('Jenseits von 1,618 ist Schluss: ein Schluss über der Zone dort nimmt das AB=CD aus der Wahl', () => {
  // ohne Handel: Kerze 70 springt über 1,382, Kerze 71 schließt jenseits der Zone bei 157,54 (Docht über 1,618 × AB), ohne sie vorher berührt zu haben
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
  // Index 67: breite Gegenkerze (136 → 141): an Level 1 volumenstark gegen den Trade (ABCD-27, kein Ausschluss mehr, 1216-A14.1.2) und Schluss jenseits der Zone (ABCD-22)
  const rows = X.after([112.5, 116, 119.5, 123, 126.5, 130, 133, 136, 141, 143.5, 147, 149.5]);
  const off = closeOf(rows, 67, D);
  expect(off.verdict).toBe('invalid');
  expect(off.invalidBy).toContain('ABCD-22');
  expect(off.invalidBy).not.toContain('ABCD-27');

  const stepped = closeOf(rows, 67, ON);
  expect(row(stepped)?.value).toBe(1.382);
  expect(stepped.verdict).toBe('forming');
  expect(stepped.invalidBy).toEqual([]);

  const c = closeOf(rows, 70, ON);
  expect(c.verdict).toBe('valid');
  expect(state(c, 'ABCD-27')).toBe('unmet');
  expect(c.trade!.entry).toBeCloseTo(150.46, 6);
});

// ---- 1212-A22.2 als Einstellung (A8-P7): A = auch ausgeschiedene Kandidaten verlängern (Voreinstellung), B = sie bleiben ausgeschieden ----

const B: FormationRules = { ...ON, abcdExtendEliminated: false };
/** Index 67: breite Gegenkerze, an Level 1 ABCD-27 und ABCD-22 auf derselben Kerze */
const SAME_CANDLE = [112.5, 116, 119.5, 123, 126.5, 130, 133, 136, 141, 143.5, 147, 149.5];
/** ABCD-23 (impulsives D-Bein) ab Index 63, der Schluss jenseits der Zone erst bei Index 66: verschiedene Kerzen */
const OTHER_CANDLE = [112.5, 121, 124.5, 133, 136, 138.6, 138, 140.5, 143.5, 147, 149.5];
/** Sauber auf 1,382 (Index 67), ABCD-23 dort ab Index 71, Schluss jenseits der Zone bei 150,46 erst bei Index 72 */
const OUT_AT_1382 = [...X.JUMP, 131, 139.5, 141, 149.5, 152.5, 154.5, 156.8];
/** Wie `TOUCH_1618`, aber jenseits 1,382 mit kleinen Kerzen (keine volumenstarke Gegenkerze): nur ABCD-22 */
const CLEAN_1618 = [...X.JUMP, 143.5, 146, 148.5, 151, 154.5, 156.8];

frm('Unteroption: Voreinstellung A; kaputte Werte fallen auf A; ohne Uzayan AB=CD ohne Wirkung (kein eigener Abdruck, zählt nicht)', () => {
  expect(D.abcdExtendEliminated).toBe(true);
  expect(sanitizeFormationRules({ abcdExtendEliminated: false }).abcdExtendEliminated).toBe(false);
  expect(sanitizeFormationRules({ abcdExtendEliminated: 'no' }).abcdExtendEliminated).toBe(true);
  expect(rulesFingerprint(B)).toBe('ex:1/ee:0');
  expect(rulesDiffCount(B)).toBe(2);
  expect(rulesDiffCountFor('ABCD', B)).toBe(2);
  // Aus-Schalten führt zum Regelbuch-Satz zurück, auch wenn B gewählt blieb
  const off: FormationRules = { ...B, abcdExtended: false };
  expect(rulesFingerprint(off)).toBe('');
  expect(rulesDiffCount(off)).toBe(0);
  expect(rulesDiffCountFor('ABCD', off)).toBe(0);
  expect(ruleChanged('ABCD', 'ABCD-30', B)).toBe(true);
});

// 1216-A14.1.2: SIG-38 (ABCD-27) scheidet nicht aus, der Kandidat wartet auf die Umkehrkerze; ein Schluss jenseits der Zone auf derselben Kerze verlängert ihn darum auch mit B
frm('B, SIG-38 und Schluss auf derselben Kerze: SIG-38 scheidet nicht aus, auch B verlängert wie A', () => {
  const rows = X.after(SAME_CANDLE);
  for (const idx of [67, 70]) expect(closeOf(rows, idx, B)).toEqual(closeOf(rows, idx, ON));
  expect(closeOf(rows, 70, B).verdict).toBe('valid');
  const scan = (r: FormationRules) => {
    const res = runHistoryScan({ id: 1, symbol: 'TEST', input: { H4: barsOf(X.after([...SAME_CANDLE, 147.5, 145]), H4) }, trend: FIXTURE_TREND, entryRule: true, from: 0, to: END, open: [], forms: ['ABCD'], rules: r });
    if (!res.ok) throw new Error('scan failed');
    return res.trades.filter((t) => Math.abs(t.entry - 150.46) < 1e-6);
  };
  expect(scan(ON)).toHaveLength(1);
  expect(scan(B)).toHaveLength(1);
});

frm('B, Ausschluss auf einer früheren Kerze als der Schluss: A verlängert, B bleibt bei Level 1', () => {
  const rows = X.after(OTHER_CANDLE);
  expect(closeOf(rows, 65, B).invalidBy).toContain('ABCD-23');
  expect(row(closeOf(rows, 66, ON))?.value).toBe(1.382);
  for (const idx of [66, 69]) {
    const c = closeOf(rows, idx, B);
    expect(row(c)).toBeUndefined();
    expect(c).toEqual(closeOf(rows, idx, D));
    expect(c.invalidBy).toEqual(expect.arrayContaining(['ABCD-22', 'ABCD-23']));
  }
});

frm('B gilt auf jeder Stufe: bei 1,382 ausgeschieden geht es nicht auf 1,618', () => {
  const rows = X.after(OUT_AT_1382);
  expect(row(closeOf(rows, 71, B))?.value).toBe(1.382);
  expect(row(closeOf(rows, 72, ON))?.value).toBe(1.618);
  for (const idx of [72, 74]) {
    const c = closeOf(rows, idx, B);
    expect(row(c)?.value).toBe(1.382);
    expect(c.verdict).toBe('invalid');
    expect(c.invalidBy).toEqual(expect.arrayContaining(['ABCD-22', 'ABCD-23']));
  }
});

frm('B, saubere Kandidaten verlängern wie bei A', () => {
  for (const closes of [X.JUMP, X.TOUCH_1382, CLEAN_1618]) {
    const rows = X.after(closes);
    expect(at(rows, B)).toEqual(at(rows, ON));
  }
  expect(row(at(X.after(CLEAN_1618), B))?.value).toBe(1.618);
});

frm('B, breite Gegenkerze als Schlusskerze jenseits 1,382 (SIG-38 und ABCD-22 auf ihr): SIG-38 scheidet nicht aus, A und B gehen auf 1,618', () => {
  const rows = X.after(X.BEYOND_1382);
  expect(row(at(rows, ON))?.value).toBe(1.618);
  const c = at(rows, B);
  expect(row(c)?.value).toBe(1.618);
  expect(c.invalidBy ?? []).not.toContain('ABCD-27');
});

frm('B bei eigenen Punkten (ohne Einstiegsregel): SIG-38 scheidet nicht aus, der Kandidat verlängert auch mit B', () => {
  const rows = X.after(SAME_CANDLE);
  const wick = (idx: number, high: boolean) => ({ time: timeAt(idx), price: high ? rows[idx][1] : rows[idx][2] });
  const points = { tf: 'H4' as const, a: wick(X.A_IDX, false), b: wick(X.B_IDX, true), c: wick(X.C_IDX, false) };
  const own = (r: FormationRules) => checkAbcdCandidate(ctxOf(rows, r), END, points);
  expect(row(own(ON))?.value).toBe(1.382);
  expect(row(own(B))?.value).toBe(1.382);
  expect(own(B)).toEqual(own(ON));
});

frm('B schaut nicht voraus: ein Kontext, der zuerst einen späteren Zeitpunkt rechnet, liefert früher denselben Kandidaten (Prüfungen, Urteil, Handel) wie ein neuer', () => {
  for (const closes of [OTHER_CANDLE, OUT_AT_1382, SAME_CANDLE]) {
    const rows = X.after(closes);
    clearShownMemo();
    const shared = ctxOf(rows, B);
    analyzeAbcd(shared, END);
    for (const idx of [65, 66, 67, 71, 72].filter((i) => i < rows.length)) {
      // sonst übernähme der neue Kontext die früheren Schlüsse des ersten (Merkzettel je Reihe, shownTrade.ts)
      clearShownMemo();
      const fresh = closeOf(rows, idx, B);
      expect(analyzeAbcd(shared, timeAt(idx) + H4)[0].candidate, `Kerze ${idx}`).toEqual(fresh);
    }
  }
});

frm('1212-A43.1: B, die Zone bricht erst mit dem Schluss: ihr Ausfall (ABCD-10) auf der Schlusskerze eliminiert nicht', () => {
  // Index 71 (148,5 → 151) bricht die Zone bei 150,5: bei 1,382 gibt es keine zweite Stütze, ABCD-10 fällt mit ihr
  const rows = X.after(CLEAN_1618);
  expect(row(closeOf(rows, 70, B))?.value).toBe(1.382);
  expect(row(closeOf(rows, 71, B))?.value).toBe(1.618);
});

frm('1212-A43.1: B, ABCD-10 auf einer früheren Kerze eliminiert: die später entstandene Zone verlängert nur bei A', () => {
  // ohne Zone bei 150,46: Index 54 berührt das Level (ABCD-10 fällt), danach entsteht dort eine Zone, Index 59 schließt jenseits von ihr
  const rows = X.after([...X.JUMP, 143.5, 147, 149.5, 147, 144.5, 146, 149, 152, 154], X.VORLAUF_NO_1382);
  expect(closeOf(rows, 54, B).invalidBy).toEqual(['ABCD-10']);
  expect(row(closeOf(rows, 59, ON))?.value).toBe(1.618);
  for (const idx of [59, 60]) {
    const c = closeOf(rows, idx, B);
    expect(row(c)?.value).toBe(1.382);
    expect(c.invalidBy).toEqual(expect.arrayContaining(['ABCD-10', 'ABCD-22']));
  }
});

// ---- 1212-A42.1 (1213-A6): am Level 1,618 entscheidet der Schluss. Der Docht allein nimmt nur ein schon ungültiges AB=CD aus der Wahl ----

/** 1,618 × AB ab C: 157,54. Docht-Verhältnis CD / AB eines Kandidaten */
const cdOverAb = (c: Candidate) => (c.points.D!.price - c.points.C!.price) / (c.points.B!.price - c.points.A!.price);
/** Eine Kerze nach `closes`, mit eigenem Docht nach oben und Schluss */
const spike = (closes: readonly number[], high: number, close: number, points: number[] = X.VORLAUF): Row[] => {
  const rows = X.after(closes, points);
  const open = rows[rows.length - 1][3];
  return [...rows, [open, high, Math.min(open, close) - 0.1, close]];
};
/** Nach der letzten Kerze weiter mit diesen Schlüssen */
const then = (rows: Row[], closes: number[]): Row[] => [...rows, ...walk(rows[rows.length - 1][3], closes)];
/** Index 75: Docht 158 über 1,618 × AB, Schluss 146,5; danach fällt der Kurs. Die Zone dort reicht bis 158,6 */
const WICK_AT_1618 = () => then(spike([...X.BEYOND_1382, 153, 152, 153, 152.5], 158, 146.5, X.VORLAUF_HIGH_1618), [145.5, 144.5, 143.5]);
/** Index 67: Docht 158 schon am Level 1, Schluss 132,5 unter der Zone */
const WICK_AT_1 = () => then(spike(X.UP, 158, 132.5), [131.5, 130.5, 129.5]);

frm('P8: auf der Stufe 1,618 nimmt der Docht über 1,618 × AB ein oluşan AB=CD nicht aus der Wahl', () => {
  const rows = WICK_AT_1618();
  for (const idx of [75, 76, 77, 78]) {
    const c = closeOf(rows, idx, ON);
    expect(isOurs(c)).toBe(true);
    expect(row(c)?.value).toBe(1.618);
    expect(c.verdict).toBe('forming');
    expect(c.trade?.entry ?? null).toBeNull();
    expect(cdOverAb(c)).toBeGreaterThan(ABCD_PARAMS.maxCdAb);
  }
  // Spiegel (Kauf)
  const buy = closeOf(mirror(rows), 78, ON);
  expect(row(buy)?.value).toBe(1.618);
  expect(buy.verdict).toBe('forming');
});

frm('P8: auch am Level 1 bleibt ein oluşan AB=CD auf seiner Stufe, wenn nur der Docht über 1,618 × AB läuft; aus: der Docht nimmt es weg wie heute', () => {
  const rows = WICK_AT_1();
  for (const idx of [67, 68, 69, 70]) {
    const c = closeOf(rows, idx, ON);
    expect(isOurs(c)).toBe(true);
    expect(row(c)).toBeUndefined();
    expect(c.verdict).toBe('forming');
    expect(cdOverAb(c)).toBeGreaterThan(ABCD_PARAMS.maxCdAb);
    expect(isOurs(closeOf(rows, idx, D))).toBe(false);
  }
});

frm('P8: auf der Stufe 1,382 nimmt der Docht über 1,618 × AB weder die Stufe noch den nächsten Schritt', () => {
  // Index 67 löst den Schritt aus (Schluss 140 über der Zone am Level 1), sein Docht 158 geht über 1,618 × AB; 150,46 ist danach noch nicht berührt: oluşan
  const rows = then(spike(X.UP, 158, 140), [143.5, 147, 152]);
  const c = closeOf(rows, 68, ON);
  expect(isOurs(c)).toBe(true);
  expect(row(c)?.value).toBe(1.382);
  expect(c.verdict).toBe('forming');
  expect(cdOverAb(c)).toBeGreaterThan(ABCD_PARAMS.maxCdAb);
  // Index 70 schließt mit 152 jenseits der Zone bei 150,46: weiter auf 1,618
  const goes = closeOf(rows, 70, ON);
  expect(isOurs(goes)).toBe(true);
  expect(row(goes)?.value).toBe(1.618);
});

frm('P8: hat die Einstiegsregel das AB=CD ausgeschlossen, nimmt der Docht es weg, auch wenn die letzte Kerze wieder „gültig“ zeigt', () => {
  // Index 68: Docht 158 auf der Stufe 1,382, die Einstiegsregel schließt dort aus (ABCD-10, endgültig); Index 69 allein wäre „gültig“
  const rows = then(spike(X.JUMP, 158, 139.7), [138.7]);
  const wick = (idx: number, high: boolean) => ({ time: timeAt(idx), price: high ? rows[idx][1] : rows[idx][2] });
  const own = checkAbcdCandidate(ctxOf(rows, ON), timeAt(69) + H4, { tf: 'H4', a: wick(X.A_IDX, false), b: wick(X.B_IDX, true), c: wick(X.C_IDX, false) });
  expect(own.verdict).toBe('valid');
  for (const idx of [68, 69]) expect(isOurs(closeOf(rows, idx, ON))).toBe(false);
});

frm('P8: ein Schluss jenseits der Zone bei 1,618 macht ungültig (ABCD-22) und nimmt das AB=CD mit dem Docht aus der Wahl', () => {
  // Index 71 schließt mit 159,5 über der Zone bei 157,54
  const rows = X.after([...X.BEYOND_1382, 159.5]);
  const wick = (idx: number, high: boolean) => ({ time: timeAt(idx), price: high ? rows[idx][1] : rows[idx][2] });
  const own = checkAbcdCandidate(ctxOf(rows, ON), END, { tf: 'H4', a: wick(X.A_IDX, false), b: wick(X.B_IDX, true), c: wick(X.C_IDX, false) });
  expect(row(own)?.value).toBe(1.618);
  expect(own.verdict).toBe('invalid');
  expect(own.invalidBy).toContain('ABCD-22');
  expect(isOurs(closeOf(rows, 70, ON))).toBe(true);
  expect(isOurs(closeOf(rows, 71, ON))).toBe(false);
});

frm('P8: durch eine andere Regel ungültig → der Docht über 1,618 × AB nimmt es wie bisher aus der Wahl', () => {
  // Index 68: Docht 159, Schluss 143,5 unter der Zone bei 150,46: kein ABCD-22; ungültig durch ABCD-10 (SIG-38 ist seit 1216-A14.1.2 kein Ausschluss mehr)
  const rows = spike(X.JUMP, 159, 143.5);
  rows[68] = [140, 159, 139.9, 143.5];
  const wick = (idx: number, high: boolean) => ({ time: timeAt(idx), price: high ? rows[idx][1] : rows[idx][2] });
  const own = checkAbcdCandidate(ctxOf(rows, ON), timeAt(68) + H4, { tf: 'H4', a: wick(X.A_IDX, false), b: wick(X.B_IDX, true), c: wick(X.C_IDX, false) });
  expect(row(own)?.value).toBe(1.382);
  expect(own.invalidBy).toContain('ABCD-10');
  expect(own.invalidBy).not.toContain('ABCD-22');
  expect(isOurs(closeOf(rows, 67, ON))).toBe(true);
  expect(isOurs(closeOf(rows, 68, ON))).toBe(false);
});

frm('P8 schaut nicht voraus: ein Kontext, der zuerst einen späteren Zeitpunkt rechnet, wählt früher dasselbe wie ein neuer', () => {
  // die letzte Reihe: erst ein später Schluss über der Zone bei 1,618 (Index 77); er darf die Wahl am Docht (Index 75) nicht ändern
  const late = then(spike([...X.BEYOND_1382, 153, 152, 153, 152.5], 158, 146.5, X.VORLAUF_HIGH_1618), [155, 159.5, 155]);
  for (const rows of [WICK_AT_1618(), WICK_AT_1(), then(spike(X.JUMP, 158, 139.7), [138.7, 147, 152]), X.after([...X.BEYOND_1382, 159.5, 158, 156]), late]) {
    clearShownMemo();
    const shared = ctxOf(rows, ON);
    analyzeAbcd(shared, rows.length * H4);
    for (let idx = 66; idx < rows.length; idx++) {
      clearShownMemo();
      const fresh = closeOf(rows, idx, ON);
      expect(analyzeAbcd(shared, timeAt(idx) + H4)[0].candidate, `Kerze ${idx}`).toEqual(fresh);
    }
  }
});

frm('P8: ein beendeter Handel verliert die Proportion auch mit Uzayan AB=CD wie bisher (1123-A)', () => {
  // Fall aus formation-abcd-overshoot-lib.spec.ts: Kauf, gestoppt am 11-19 14:30, D läuft danach auf 13,7 × AB
  const bars = XAUUSD_M15_1114_1120.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
  const sec = (iso: string) => Date.parse(`${iso}:00Z`) / 1000;
  const aOf = (iso: string, rules: FormationRules) => {
    const ctx = new FormationContext('XAUUSD', { M15: { bars, missing: [] } }, { trend: { ...CHART_TREND_HL2, rule: 'welle', changeCloses: 2 }, rules });
    return analyzeAbcd(ctx, sec(iso), { entryRule: false }).find((a) => a.tf === 'M15')!.candidate.points.A?.time ?? null;
  };
  const ours = sec('2026-11-19T10:00');
  for (const rules of [D, ON]) {
    expect(aOf('2026-11-19T14:45', rules)).toBe(ours);
    expect(aOf('2026-11-21T00:00', rules)).not.toBe(ours);
  }
});

frm('P8: auch nach TP1+2 (offenes Fenster des Wiedereinstiegs) gilt die Oberlinie mit Uzayan AB=CD: ein Handel ist nie ausgenommen', () => {
  // Echte H4-Fixtures: nach dem Ende (tp12) läuft D über 1,618 × AB; das Fenster des Wiedereinstiegs ist offen, also entscheidet allein die Oberlinie.
  // sig-diverg-h4-02 Kerze 60: das Urteil wäre „gültig“ (nur ein Handel schützt nicht); crb-form-h4-01: Fall aus formation-abcd-overshoot-lib.spec.ts
  const at = (file: string, now: number, rules: FormationRules) => {
    const path = `e2e/fixtures/formation/${file}.json`;
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const ctx = new FormationContext(fx.symbol, { H4: { bars: fx.bars.filter((b) => b.time + H4 <= now), missing: [] } }, { trend: trendOf(fx.bars), rules });
    return analyzeAbcd(ctx, now, { entryRule: false }).find((a) => a.tf === 'H4')!.candidate.points.A?.time ?? null;
  };
  for (const rules of [D, ON]) {
    expect(at('crb-form-h4-01', 1763467200, rules)).toBe(1763136000);
    expect(at('crb-form-h4-01', 1763481600, rules)).not.toBe(1763136000);
    expect(at('sig-diverg-h4-02', 1763524800, rules)).not.toBe(1763136000);
  }
});

frm('P8 (1213-A7): schließt eine Kerze jenseits 1,618 × AB, enden die Stufen: eine danach entstandene Zone rückt nicht mehr auf 1,618', () => {
  // Echte H4-Fixture, Kerze 99: ohne das Ende am Schluss stünde das AB=CD hier auf 1,618, aus einer später gebildeten Zone. Gemessen mit dem Handel an
  // der Berührung (`entryRule: false`): mit der Einstiegsregel nimmt 1213-A10 solche Fälle schon vorher aus der Wahl, das Ende spart dann nur Rechenzeit
  const path = 'e2e/fixtures/formation/but-form-h4-01.json';
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const ctx = new FormationContext(fx.symbol, { H4: { bars: fx.bars, missing: [] } }, { trend: trendOf(fx.bars), entryRule: false, rules: ON });
  const c = analyzeAbcd(ctx, fx.bars[99].time + H4).find((a) => a.tf === 'H4')!.candidate;
  expect(c.points.A?.time).toBe(1760328000);
  expect(row(c)?.value).toBe(1.382);
});

frm('P8: ein am letzten Schluss ungültiges AB=CD fällt mit dem Docht weg, auch wenn die Einstiegsregel noch wartet', () => {
  // Echte H4-Fixture, Kerze 86: ohne die Prüfung des Urteils stünde dort ein ungültiges AB=CD auf 1,618, dessen D längst über 1,618 × AB hinaus ist
  const path = 'e2e/fixtures/formation/bat-buy-h4-01.json';
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const ctx = new FormationContext(fx.symbol, { H4: { bars: fx.bars, missing: [] } }, { trend: trendOf(fx.bars), entryRule: true, rules: ON });
  const c = analyzeAbcd(ctx, fx.bars[86].time + H4).find((a) => a.tf === 'H4')!.candidate;
  expect(c.points.A?.time).toBe(1760688000);
});

frm('P8 (1213-A10): ohne Zone am Level hält die Linie 1,618 × AB ihren Platz: ein Schluss dahinter nimmt das AB=CD weg, das nächste Tripel gilt', () => {
  // Echte Fixtures: oluşan AB=CD ohne Zone an seinem Level (ABCD-22 nicht messbar), Schluss jenseits C ± 1,618 × AB. `next`: A der dann gezeigten Wahl
  for (const [file, now, dropped, next] of [
    ['but-buy-h4-01', 1764964800, 1764547200, 1764748800],
    ['gar-buy-h4-03', 1763035200, 1762905600, 1762848000],
    ['but-bad-h4-02', 1767758400, 1767657600, undefined],
  ] as const) {
    const path = `e2e/fixtures/formation/${file}.json`;
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const tf = fx.timeframe as 'H4' | 'D1';
    const ctx = new FormationContext(fx.symbol, { [tf]: { bars: fx.bars, missing: [] } }, { trend: trendOf(fx.bars), entryRule: true, rules: ON });
    const c = analyzeAbcd(ctx, now).find((x) => x.tf === tf)!.candidate;
    expect(c.points.A?.time, file).not.toBe(dropped);
    expect(c.points.A?.time, file).toBe(next);
  }
});

frm('P8 (1213-A10) und SIG-38: trd-ref-d1-usdjpy hat eine Zone am Level; SIG-38 scheidet nicht aus (1216-A14.1.2), das AB=CD wartet auf die Umkehrkerze und bleibt gewählt', () => {
  // vorher nahm ABCD-27 (Ausschluss) das AB=CD hier aus der Wahl; jetzt bleibt es oluşan mit dem Grund SIG-38 am Handelsblock
  const path = 'e2e/fixtures/formation/trd-ref-d1-usdjpy.json';
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const ctx = new FormationContext(fx.symbol, { D1: { bars: fx.bars, missing: [] } }, { trend: trendOf(fx.bars), entryRule: true, rules: ON });
  const c = analyzeAbcd(ctx, 1763683200).find((x) => x.tf === 'D1')!.candidate;
  expect(c.points.A?.time).toBe(1762473600);
  expect(c.verdict).toBe('forming');
  expect(c.trade?.reason.entry).toBe(SIG38_WAIT);
});

frm('P8 (1213-A10): mit Zone am Level lebt das AB=CD nach einem Schluss jenseits 1,618 × AB weiter, solange er in der Zone bleibt', () => {
  // Index 80 schließt mit 158: über der Linie 157,54, unter dem oberen Zonenrand 158,6
  const rows = then(spike([...X.BEYOND_1382, 153, 152, 153, 152.5], 158, 146.5, X.VORLAUF_HIGH_1618), [148, 151, 154, 156.5, 158, 156.5]);
  expect(rows[80][3]).toBe(158);
  for (const idx of [80, 81]) {
    const c = closeOf(rows, idx, ON);
    expect(isOurs(c)).toBe(true);
    expect(row(c)?.value).toBe(1.618);
    expect(c.verdict).toBe('forming');
    expect(cdOverAb(c)).toBeGreaterThan(ABCD_PARAMS.maxCdAb);
  }
});
