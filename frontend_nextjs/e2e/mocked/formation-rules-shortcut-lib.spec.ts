/**
 * Kurzweg von der Formationskarte zu den Formationsregeln (1208-A8, P4): Zuordnung Formation → Tab, Bedingung → Einstellung,
 * Zähler je Formation und die Texte von ABCD-06 und GAR-08 mit eigenen Werten.
 * FRM-67 Formationsregeln: Kurzweg in der Karte
 */
import { expect, test } from '@playwright/test';
import { DEFAULT_FORMATION_RULES, formRulesTab, ruleSettingOf, rulesDiffCountFor, type FormationRules } from '../../src/lib/formation/rules';
import { SCAN_FORMATIONS } from '../../src/lib/formation/scan';
import { ruleText } from '../../src/lib/formation/ruleTexts';

const D = DEFAULT_FORMATION_RULES;
const rules = (patch: Partial<FormationRules>): FormationRules => ({ ...D, ...patch });

test.describe('FRM-67 Zuordnung und Zähler', { tag: '@FRM-67' }, () => {
  test('Tab je Formation; Bat, Cypher, 2618 und CDT haben keine Einstellung', () => {
    expect(Object.fromEntries(SCAN_FORMATIONS.map((f) => [f, formRulesTab(f)]))).toEqual({
      ABCD: 'abcd', GAR: 'gar', BUT: 'but', CRB: 'but', LIB: 'lib', OBO: 'obo', TDF: 'obo', BAT: null, CYP: null, '2618': null, CDT: null,
    });
  });

  test('Bedingung mit Einstellung; alle übrigen ohne', () => {
    const table: [string, string, keyof FormationRules][] = [
      ['ABCD-06', 'abcd', 'abcdDeepestC'],
      ['GAR-08', 'gar', 'gartleyC'],
      ['BUT-13', 'but', 'harmonicEntry'], ['BUT-16', 'but', 'harmonicEntry'],
      ['CRB-13', 'but', 'harmonicEntry'], ['CRB-16', 'but', 'harmonicEntry'],
      ['LIB-16', 'lib', 'libM15'], ['LIB-07', 'lib', 'libM15NeedsH4'],
      ['OBO-14', 'obo', 'oboM15'], ['TDF-08', 'obo', 'tdfM15'],
    ];
    for (const [id, tab, setting] of table) expect(ruleSettingOf(id), id).toEqual({ tab, setting });
    for (const id of ['ABCD-05', 'GAR-16', 'BUT-07', 'LIB-12', 'OBO-13', 'TDF-10', 'BAT-08', 'CYP-10', 'CDT-13', 'x']) expect(ruleSettingOf(id), id).toBeNull();
  });

  test('Zähler: nur die Einstellungen der Formation', () => {
    const all = rules({ abcdDeepestC: 0.886, gartleyC: 'abcd', harmonicEntry: 'touch', libM15: false, libM15NeedsH4: false, oboM15: true, tdfM15: true });
    expect(Object.fromEntries(SCAN_FORMATIONS.map((f) => [f, rulesDiffCountFor(f, all)]))).toEqual({
      ABCD: 1, GAR: 2, BUT: 1, CRB: 1, LIB: 1, OBO: 1, TDF: 1, BAT: 0, CYP: 0, '2618': 0, CDT: 0,
    });
    for (const f of SCAN_FORMATIONS) expect(rulesDiffCountFor(f, D), f).toBe(0);
  });

  test('Gartley zählt die AB=CD-Tiefe nur, wenn er ihr folgt', () => {
    expect(rulesDiffCountFor('GAR', rules({ abcdDeepestC: 0.886 }))).toBe(0);
    expect(rulesDiffCountFor('GAR', rules({ gartleyC: 'abcd' }))).toBe(1);
    expect(rulesDiffCountFor('GAR', rules({ gartleyC: 'abcd', abcdDeepestC: 0.886 }))).toBe(2);
  });

  test('Libra: der H4-Schalter zählt nicht, solange Libra auf M15 aus ist', () => {
    expect(rulesDiffCountFor('LIB', rules({ libM15NeedsH4: false }))).toBe(1);
    expect(rulesDiffCountFor('LIB', rules({ libM15: false, libM15NeedsH4: false }))).toBe(1);
    expect(rulesDiffCountFor('LIB', rules({ libM15: false }))).toBe(1);
  });
});

test.describe('FRM-67 Texte von ABCD-06 und GAR-08', { tag: '@FRM-67' }, () => {
  test('Mit der Voreinstellung wortgleich wie vorher', () => {
    expect(ruleText('tr', 'ABCD-06', D)).toBe('Seviye 1, AB’nin Fib −0,272 uzantısına ulaşır');
    expect(ruleText('en', 'ABCD-06', D)).toBe('Level 1 reaches the Fib −0.272 extension of AB');
    expect(ruleText('de', 'ABCD-06', D)).toBe('Level 1 erreicht die Verlängerung Fib −0,272 von AB');
    expect(ruleText('tr', 'GAR-08', D)).toBe('C düzeltme derinliği en az Fib 0,382 (üst sınırı GAR-16 belirler)');
    expect(ruleText('en', 'GAR-08', D)).toBe('The correction depth of C is at least Fib 0.382 (GAR-16 sets the upper limit)');
    expect(ruleText('de', 'GAR-08', D)).toBe('Korrekturtiefe von C mindestens Fib 0,382 (die Obergrenze setzt GAR-16)');
    // Ohne Angabe: Voreinstellung
    expect(ruleText('tr', 'ABCD-06')).toBe(ruleText('tr', 'ABCD-06', D));
    // Eine Einstellung, die diesen Text nicht betrifft
    expect(ruleText('tr', 'GAR-08', rules({ abcdDeepestC: 0.886 }))).toBe(ruleText('tr', 'GAR-08', D));
  });

  test('ABCD-06 nennt die eingestellte tiefste C', () => {
    const r = rules({ abcdDeepestC: 0.786 });
    expect(ruleText('tr', 'ABCD-06', r)).toBe('Seviye 1, AB’nin Fib −0,214 uzantısına ulaşır (C en fazla %78,6)');
    expect(ruleText('en', 'ABCD-06', r)).toBe('Level 1 reaches the Fib −0.214 extension of AB (C at most 78.6%)');
    expect(ruleText('de', 'ABCD-06', r)).toBe('Level 1 erreicht die Verlängerung Fib −0,214 von AB (C höchstens 78,6 %)');
    expect(ruleText('tr', 'ABCD-06', rules({ abcdDeepestC: 0.886 }))).toBe('Seviye 1, AB’nin Fib −0,114 uzantısına ulaşır (C en fazla %88,6)');
  });

  test('GAR-08 nennt die Obergrenze, wenn der Gartley der AB=CD folgt', () => {
    expect(ruleText('tr', 'GAR-08', rules({ gartleyC: 'abcd' }))).toBe('C düzeltme derinliği en az Fib 0,382, en fazla Fib 0,728');
    expect(ruleText('en', 'GAR-08', rules({ gartleyC: 'abcd', abcdDeepestC: 0.786 }))).toBe('The correction depth of C is at least Fib 0.382 and at most Fib 0.786');
    expect(ruleText('de', 'GAR-08', rules({ gartleyC: 'abcd', abcdDeepestC: 0.786 }))).toBe('Korrekturtiefe von C mindestens Fib 0,382 und höchstens Fib 0,786');
    // Ab 0,886 schließt GAR-16 aus: die Grenze heißt „unter 0,886“
    for (const abcdDeepestC of [0.886, 1]) {
      expect(ruleText('tr', 'GAR-08', rules({ gartleyC: 'abcd', abcdDeepestC }))).toBe('C düzeltme derinliği en az Fib 0,382, Fib 0,886’nın altında');
      expect(ruleText('en', 'GAR-08', rules({ gartleyC: 'abcd', abcdDeepestC }))).toBe('The correction depth of C is at least Fib 0.382 and below Fib 0.886');
      expect(ruleText('de', 'GAR-08', rules({ gartleyC: 'abcd', abcdDeepestC }))).toBe('Korrekturtiefe von C mindestens Fib 0,382 und unter Fib 0,886');
    }
  });
});
