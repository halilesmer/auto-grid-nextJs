/**
 * Perfect AB=CD (1208-A8, P5): C liegt bei 0,618 von AB, dann trifft BC × 1,618 das Level 1. Gemessen wird am D-Ziel (Level 1 gegen C ± 1,618 × BC,
 * Nähe wie ABCD-28: 0,5 × ATR(14)), nicht am erreichten D (1212-A16.1). Dazu die Zeile ABCD-29, der Filter „Yalnız Perfect“ und die Marke „senin ayarın“.
 * FRM-68 Perfect AB=CD
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { analyzeAbcd, checkAbcdCandidate } from '../../src/lib/formation/abcdChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { runHistoryScan } from '../../src/lib/formation/historyScanRun';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { atrSeries } from '../../src/lib/formation/indicators';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import {
  ABCD_PERFECT,
  DEFAULT_FORMATION_RULES,
  ruleChanged,
  ruleSettingOf,
  rulesDiffCountFor,
  rulesFingerprint,
  sanitizeFormationRules,
  type FormationRules,
} from '../../src/lib/formation/rules';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import type { Anchor, Candidate } from '../../src/lib/formation/types';
import { END, H4, barsOf, mirror, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const D = DEFAULT_FORMATION_RULES;
const rules = (patch: Partial<FormationRules>): FormationRules => ({ ...D, ...patch });
const MARK = rules({ abcdPerfect: 'mark' });
const ONLY = rules({ abcdPerfect: 'only' });
const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-68' }, fn);

const ctxOf = (rows: Row[], r?: FormationRules) => new FormationContext('TEST', { H4: barsOf(rows, H4) }, { trend: FIXTURE_TREND, ...(r ? { rules: r } : {}) });
const wick = (rows: Row[], idx: number, high: boolean): Anchor => ({ time: idx * H4, price: high ? rows[idx][1] : rows[idx][2] });

/** A, B, C auf den Indizes 2, 10, 18; `sell = false`: gespiegelte Kauf-Formation */
function check(rows: Row[], r?: FormationRules, sell = true): Candidate {
  return checkAbcdCandidate(ctxOf(rows, r), END, { tf: 'H4', a: wick(rows, 2, !sell), b: wick(rows, 10, sell), c: wick(rows, 18, !sell) });
}
const row = (c: Candidate) => c.checks.find((k) => k.id === 'ABCD-29');
const shown = (rows: Row[], r: FormationRules) => analyzeAbcd(ctxOf(rows, r), END)[0].candidate;

// A 100, B 130: AB = 30. C = 111.46 → Tiefe 0,618; Level 1 = 141.46; C + 1,618 × BC = 111.46 + 1,618 × 18.54 = 141.458
const PERFECT = zig([100, 130, 111.46, 141.46], 8, 0);
// C = 109 → Tiefe 0,70; Level 1 = 139; C + 1,618 × 21 = 142.978: 3.978 daneben (nahe ist hier rund 2)
const DEEP = zig([100, 130, 109, 139], 8, 0);

/** C so, dass Level 1 um `off` × nahe neben C ± 1,618 × BC liegt (`below`: C flacher) */
function edgeRows(off: number, below = false): { rows: Row[]; near: number; gap: number } {
  const build = (near: number) => {
    const bc = (30 + (below ? -1 : 1) * off * near) / 1.618;
    return { c: 130 - bc, rows: zig([100, 130, 130 - bc, 160 - bc], 8, 0) };
  };
  const nearOf = (rows: Row[]) => 0.5 * atrSeries(barsOf(rows, H4))[rows.length - 1]!;
  let near = 0;
  let built = build(near);
  for (let i = 0; i < 8; i++) {
    near = nearOf(built.rows);
    built = build(near);
  }
  near = nearOf(built.rows);
  return { rows: built.rows, near, gap: Math.abs(30 - 1.618 * (130 - built.c)) };
}

frm('Einstellung: Voreinstellung Kapalı, drei Werte; kaputte Werte fallen auf Kapalı; eigener Abdruck und eigener Verlaufssatz', () => {
  expect(D.abcdPerfect).toBe('off');
  expect(ABCD_PERFECT).toEqual(['off', 'mark', 'only']);
  expect(sanitizeFormationRules({ abcdPerfect: 'only' }).abcdPerfect).toBe('only');
  expect(sanitizeFormationRules({ abcdPerfect: true }).abcdPerfect).toBe('off');
  expect(rulesFingerprint(D)).toBe('');
  expect(rulesFingerprint(MARK)).toBe('ap:mark');
  expect(rulesFingerprint(ONLY)).toBe('ap:only');
  const settings = { trend: DEFAULT_TREND_SETTINGS, entryRule: true };
  const keys = [setKeyOf(settings), setKeyOf({ ...settings, rules: MARK }), setKeyOf({ ...settings, rules: ONLY })];
  expect(new Set(keys).size).toBe(3);
  expect(setKeyOf({ ...settings, rules: D })).toBe(keys[0]);
});

frm('Kapalı: keine Zeile ABCD-29, auch nicht am Perfect AB=CD', () => {
  expect(row(check(PERFECT))).toBeUndefined();
  expect(row(check(PERFECT, D))).toBeUndefined();
});

frm('İşaretle: C bei 0,618 → Zeile ABCD-29 ☑ als Bonus (Annahme); C bei 0,70 → keine Zeile; sonst alles gleich', () => {
  expect(row(check(PERFECT, MARK))).toMatchObject({ kind: 'bonus', status: 'assumption', state: 'met' });
  expect(row(check(DEEP, MARK))).toBeUndefined();
  for (const rows of [PERFECT, DEEP]) {
    const off = check(rows);
    const on = check(rows, MARK);
    expect(on.verdict).toBe(off.verdict);
    expect(on.invalidBy).toEqual(off.invalidBy);
    expect(on.checks.filter((c) => c.id !== 'ABCD-29')).toEqual(off.checks);
  }
  // Kauf-Formation (gespiegelt) wie Verkauf
  expect(row(check(mirror(PERFECT), MARK, false))?.state).toBe('met');
  expect(row(check(mirror(DEEP), MARK, false))).toBeUndefined();
});

frm('Grenze: Level 1 knapp innerhalb 0,5 ATR neben C ± 1,618 × BC ist Perfect, knapp außerhalb nicht', () => {
  for (const below of [false, true]) {
    const inside = edgeRows(0.9, below);
    const outside = edgeRows(1.15, below);
    expect(inside.gap).toBeLessThanOrEqual(inside.near);
    expect(outside.gap).toBeGreaterThan(outside.near);
    expect(row(check(inside.rows, MARK))?.state).toBe('met');
    expect(row(check(outside.rows, MARK))).toBeUndefined();
  }
});

frm('Gleiches Level 1: ob D das Ziel erreicht oder nicht, ändert nichts (das erreichte D zählt nicht)', () => {
  // D 138: Level 1 nicht erreicht (mehr als 5 % von AB davor); D 150: weit darüber hinaus
  for (const d of [138, 141.46, 150]) expect(row(check(zig([100, 130, 111.46, d], 8, 0), MARK))?.state, `D ${d}`).toBe('met');
  // C 0,70 und D genau auf C + 1,618 × BC: trotzdem nicht Perfect, das Level 1 liegt daneben
  expect(row(check(zig([100, 130, 109, 142.98], 8, 0), MARK))).toBeUndefined();
});

/**
 * Mit Vorlauf, damit die Suche A, B, C aus den Wendepunkten nimmt; der Vorlauf-Hochpunkt auf Level 1 ist die Zone am D (ABCD-10), sonst zeichnet der
 * Verlauf den Handel nicht auf
 */
const HIT = zig([141.46, 100, 130, 111.46, 141.46], 8, 0);
const HIT_DEEP = zig([139, 100, 130, 109, 139], 8, 0);
const FORMING = zig([125, 100, 130, 111.46, 122], 8, 3);
// D bleibt unter 115: sonst wäre B, C, D selbst ein Perfect AB=CD (13 / 21 = 0,619) und unter „Yalnız Perfect“ die Wahl
const FORMING_DEEP = zig([125, 100, 130, 109, 115], 8, 3);

frm('Yalnız Perfect: die Suche zeigt das Perfect AB=CD, auch im Aufbau; andere AB=CD zeigt sie nicht', () => {
  for (const [name, rows, perfect] of [['erreicht', HIT, true], ['C 0,70', HIT_DEEP, false], ['im Aufbau', FORMING, true], ['im Aufbau C 0,70', FORMING_DEEP, false]] as const) {
    expect(Object.keys(shown(rows, D).points), `${name}: Kapalı`).not.toEqual([]);
    expect(Object.keys(shown(rows, MARK).points), `${name}: İşaretle`).toEqual(Object.keys(shown(rows, D).points));
    expect(Object.keys(shown(rows, ONLY).points), `${name}: Yalnız Perfect`).toEqual(perfect ? Object.keys(shown(rows, D).points) : []);
    expect(row(shown(rows, ONLY))?.state, `${name}: Zeile`).toBe(perfect ? 'met' : undefined);
  }
});

frm('Yalnız Perfect: andere AB=CD kommen nicht in den Verlauf', () => {
  const count = (rows: Row[], r: FormationRules) => {
    const res = runHistoryScan({ id: 1, symbol: 'TEST', input: { H4: barsOf(rows, H4) }, trend: FIXTURE_TREND, entryRule: false, from: 0, to: rows.length * H4, open: [], forms: ['ABCD'], rules: r });
    return res.ok ? res.trades.length : -1;
  };
  expect(count(HIT_DEEP, D)).toBeGreaterThan(0);
  expect(count(HIT_DEEP, MARK)).toBe(count(HIT_DEEP, D));
  expect(count(HIT_DEEP, ONLY)).toBe(0);
  expect(count(HIT, ONLY)).toBeGreaterThan(0);
});

frm('Yalnız Perfect über die Fixtures: jeder gezeigte Kandidat ist Perfect; İşaretle zeigt dieselben Kandidaten wie Kapalı', () => {
  let perfect = 0;
  for (const name of ['abcd-breakc-h4-01', 'abcd-buy-h4-02', 'abcd-double-h4-01', 'abcd-neg-h4-01', 'abcd-small-h4-01']) {
    const path = `e2e/fixtures/formation/${name}.json`;
    const bars = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8')))).bars;
    const of = (r: FormationRules) => new FormationContext('TEST', { H4: bars }, { trend: trendOf(bars), entryRule: true, rules: r });
    const [off, mark, only] = [of(D), of(MARK), of(ONLY)];
    for (let i = Math.max(60, bars.length - 120); i <= bars.length; i += 4) {
      const t = bars[i - 1].time + H4;
      const a = analyzeAbcd(off, t)[0].candidate;
      const b = analyzeAbcd(mark, t)[0].candidate;
      const c = analyzeAbcd(only, t)[0].candidate;
      expect(b.points, `${name}@${i}`).toEqual(a.points);
      if (Object.keys(c.points).length > 0) {
        perfect++;
        expect(row(c)?.state, `${name}@${i}`).toBe('met');
      }
    }
  }
  console.log(`FRM-68: ${perfect} Perfect-Kandidaten in den Fixtures`);
});

frm('Marke, Zahnrad und Text: die Einstellung zählt für die AB=CD und gehört zur Zeile ABCD-29', () => {
  expect(rulesDiffCountFor('ABCD', MARK)).toBe(1);
  expect(rulesDiffCountFor('ABCD', rules({ abcdPerfect: 'only', abcdDeepestC: 0.886 }))).toBe(2);
  expect(rulesDiffCountFor('GAR', rules({ abcdPerfect: 'only', gartleyC: 'abcd' }))).toBe(1);
  expect(ruleSettingOf('ABCD-29')).toEqual({ tab: 'abcd', setting: 'abcdPerfect' });
  expect(ruleText('tr', 'ABCD-29')).toContain('61,8');
  expect(ruleText('en', 'ABCD-29')).toContain('61.8');
  expect(ruleText('de', 'ABCD-29')).toContain('1,618');
});

frm('„senin ayarın“: nur an der Zeile, deren Einstellung vom Regelbuch abweicht', () => {
  const ROWS = ['ABCD-05', 'ABCD-06', 'ABCD-29', 'GAR-08', 'GAR-16', 'BUT-13', 'CRB-16', 'LIB-16', 'LIB-07', 'OBO-14', 'TDF-08'];
  const changed = (form: Parameters<typeof ruleChanged>[0], r: FormationRules) => ROWS.filter((id) => ruleChanged(form, id, r));
  for (const form of ['ABCD', 'GAR', 'BUT', 'LIB', 'OBO', 'TDF', 'CYP'] as const) expect(changed(form, D), form).toEqual([]);
  expect(changed('ABCD', rules({ abcdDeepestC: 0.886 }))).toEqual(['ABCD-06']);
  expect(changed('ABCD', MARK)).toEqual(['ABCD-29']);
  // Gartley-08 folgt der eigenen Einstellung, nicht der AB=CD-Tiefe allein
  expect(changed('GAR', rules({ abcdDeepestC: 0.886 }))).toEqual([]);
  expect(changed('GAR', rules({ gartleyC: 'abcd' }))).toEqual(['GAR-08']);
  // BUT und CRB teilen die Einstellung; die Karte zeigt ohnehin nur die Zeilen der eigenen Formation
  expect(changed('BUT', rules({ harmonicEntry: 'touch' }))).toEqual(['BUT-13', 'CRB-16']);
  expect(changed('CRB', rules({ harmonicEntry: 'touch' }))).toEqual(['BUT-13', 'CRB-16']);
  expect(changed('LIB', rules({ libM15NeedsH4: false }))).toEqual(['LIB-07']);
  // Libra auf M15 aus: der H4-Schalter hat keine Wirkung
  expect(changed('LIB', rules({ libM15: false, libM15NeedsH4: false }))).toEqual(['LIB-16']);
});
