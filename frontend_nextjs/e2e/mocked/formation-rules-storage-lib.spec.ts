/**
 * Einstellbare Formationsregeln (1208-A8, P2): Schlüssel, Länge und Lesen alter Sätze. Reine Rechnung, kein Browser.
 * FRM-65 Formationsregeln: Speicherung und Schlüssel
 */
import { expect, test } from '@playwright/test';
import { parseSettings, setKeyOf, storedSettings, type HistorySettings } from '../../src/lib/formation/historyView';
import { DEFAULT_TREND_SETTINGS, EWO_SOURCES, LEG_MEASURES, TREND_LIMITS, TREND_RULES, type TrendSettings } from '../../src/lib/formation/params';
import {
  ABCD_DEEPEST_C,
  ABCD_PERFECT,
  DEFAULT_FORMATION_RULES,
  GARTLEY_C,
  HARMONIC_ENTRY_MODES,
  rulesDiffCount,
  rulesFingerprint,
  rulesKeySuffix,
  type FormationRules,
} from '../../src/lib/formation/rules';
import { sanitizeTrendSettings, trendFingerprint } from '../../src/lib/formation/trdPath';
import { CHART_PREF_KEYS, MAX_PREF_BYTES, prefBytes } from '../../src/lib/chart-workspace/chartPrefs';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const storageTest = (title: string, fn: () => void) => test(title, { tag: '@FRM-65' }, fn);
/** Worker: `HISTORY_SET_KEY` (worker_python/src/api/models.py) */
const WORKER_SET_KEY = /^[A-Za-z0-9_.:|/+-]{1,200}$/;
const OTHER_RULES: FormationRules = { abcdDeepestC: 0.886, abcdPerfect: 'only', abcdExtended: true, abcdExtendEliminated: false, gartleyC: 'abcd', harmonicEntry: 'touch', libM15: false, libM15NeedsH4: false, oboM15: true, tdfM15: true };

storageTest('Mit der Voreinstellung bleibt der Satzschlüssel Byte für Byte der von vor 1208-A8', () => {
  for (const trend of [DEFAULT_TREND_SETTINGS, FIXTURE_TREND, { ...DEFAULT_TREND_SETTINGS, rule: 'welle382' as const, legMeasure: 'bars' as const }]) {
    for (const entryRule of [true, false]) {
      const legacy = `${trendFingerprint(trend)}|e${entryRule ? 1 : 0}`;
      expect(setKeyOf({ trend, entryRule })).toBe(legacy);
      expect(setKeyOf({ trend, entryRule, rules: DEFAULT_FORMATION_RULES })).toBe(legacy);
      expect(setKeyOf({ trend, entryRule, rules: { ...DEFAULT_FORMATION_RULES } })).toBe(legacy);
    }
  }
  expect(rulesKeySuffix(DEFAULT_FORMATION_RULES)).toBe('');
});

storageTest('Abweichende Regeln geben einen eigenen Satzschlüssel; jede einzelne Abweichung einen anderen', () => {
  const base: HistorySettings = { trend: FIXTURE_TREND, entryRule: true };
  const keys = new Set([setKeyOf(base)]);
  const changes: Partial<FormationRules>[] = [{ abcdDeepestC: 1 }, { abcdPerfect: 'mark' }, { abcdPerfect: 'only' }, { abcdExtended: true }, { abcdExtended: true, abcdExtendEliminated: false }, { gartleyC: 'abcd' }, { harmonicEntry: 'rsi' }, { libM15: false }, { libM15NeedsH4: false }, { oboM15: true }, { tdfM15: true }];
  for (const change of changes) {
    const key = setKeyOf({ ...base, rules: { ...DEFAULT_FORMATION_RULES, ...change } });
    expect(key.startsWith(`${setKeyOf(base)}|r`), JSON.stringify(change)).toBe(true);
    expect(keys.has(key), JSON.stringify(change)).toBe(false);
    keys.add(key);
  }
  expect(keys.size).toBe(changes.length + 1);
});

storageTest('Länge: der längste Trend-Abdruck mit dem längsten Regel-Abdruck bleibt im Muster des Workers (höchstens 200 Zeichen)', () => {
  // Alle 4 × 3 × 2 × 4 × 2^5 Wahlmöglichkeiten der Regeln
  let longestRules = '';
  let combos = 0;
  for (const abcdDeepestC of ABCD_DEEPEST_C) for (const abcdPerfect of ABCD_PERFECT) for (const gartleyC of GARTLEY_C) for (const harmonicEntry of HARMONIC_ENTRY_MODES) {
    for (let bits = 0; bits < 32; bits++) {
      const rules: FormationRules = { abcdDeepestC, abcdPerfect, gartleyC, harmonicEntry, libM15: !!(bits & 1), libM15NeedsH4: !!(bits & 2), oboM15: !!(bits & 4), tdfM15: !!(bits & 8), abcdExtended: !!(bits & 16), abcdExtendEliminated: false };
      const fp = rulesFingerprint(rules);
      combos++;
      expect(fp).toMatch(/^[A-Za-z0-9_.:/+-]*$/);
      if (fp.length > longestRules.length) longestRules = fp;
    }
  }
  expect(combos).toBe(4 * 3 * 2 * 4 * 32);
  // Trend: jede Regel × Quelle × Maß, Zahlen an der oberen Grenze und mit der längsten Dezimalschreibweise, die eine Zahl hat (17 Stellen)
  const longDecimal = 0.30000000000000004;
  let longestTrend = '';
  for (const rule of TREND_RULES) for (const ewoSource of EWO_SOURCES) for (const legMeasure of LEG_MEASURES) {
    for (const numbers of [
      { minSize: TREND_LIMITS.minSize.max, ewoRetreat: TREND_LIMITS.ewoRetreat.max, legMult: 4.236 },
      { minSize: longDecimal + 1, ewoRetreat: longDecimal, legMult: longDecimal + 3 },
    ]) {
      const trend: TrendSettings = {
        ...DEFAULT_TREND_SETTINGS, rule, ewoSource, legMeasure, ...numbers, changeCloses: 2,
        ewoFast: TREND_LIMITS.ewoFast.max, ewoSlow: TREND_LIMITS.ewoSlow.max, atrPeriod: TREND_LIMITS.atrPeriod.max,
        legAtr: TREND_LIMITS.legAtr.max, legBars: TREND_LIMITS.legBars.max,
      };
      const fp = trendFingerprint(trend);
      if (fp.length > longestTrend.length) longestTrend = fp;
    }
  }
  const key = `${longestTrend}|e1|r${longestRules}`;
  console.log(`FRM-65 längste Satzschlüssel: Trend ${longestTrend.length} + Regeln ${longestRules.length} = ${key.length} Zeichen`);
  expect(key).toMatch(WORKER_SET_KEY);
  expect(key.length).toBeLessThanOrEqual(200);
  // und über die echte Funktion mit denselben Eingaben (Trend-Abdruck wird beim Lesen auf die Grenzen gebracht)
  const real = setKeyOf({ trend: sanitizeTrendSettings({ ...DEFAULT_TREND_SETTINGS, rule: 'welle382', legMeasure: 'bars', legBars: 500 }), entryRule: true, rules: OTHER_RULES });
  expect(real).toMatch(WORKER_SET_KEY);
});

storageTest('Ein alter Satz ohne `rules` wird mit den Voreinstellungs-Regeln gelesen; gespeicherte Regeln werden gesäubert', () => {
  const old = parseSettings({ trend: DEFAULT_TREND_SETTINGS, entryRule: true });
  expect(old).not.toBeNull();
  expect(old!.rules).toEqual(DEFAULT_FORMATION_RULES);
  // der gelesene Satz gibt den Schlüssel, unter dem er gespeichert wurde
  expect(setKeyOf(old!)).toBe(setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true }));
  expect(parseSettings({ trend: DEFAULT_TREND_SETTINGS, entryRule: true, rules: OTHER_RULES })!.rules).toEqual(OTHER_RULES);
  expect(parseSettings({ trend: DEFAULT_TREND_SETTINGS, entryRule: true, rules: { ...OTHER_RULES, gartleyC: 'kaputt', extra: 1 } })!.rules).toEqual({ ...OTHER_RULES, gartleyC: 'x886' });
  expect(parseSettings({ trend: DEFAULT_TREND_SETTINGS, entryRule: true, rules: 'kaputt' })!.rules).toEqual(DEFAULT_FORMATION_RULES);
  expect(parseSettings(null)).toBeNull();
});

storageTest('Zum Worker geht `rules` nur bei Abweichung; ein Satz mit Regeln liest sich wieder gleich', () => {
  const plain: HistorySettings = { trend: FIXTURE_TREND, entryRule: true, rules: DEFAULT_FORMATION_RULES };
  expect(Object.keys(storedSettings(plain))).toEqual(['trend', 'entryRule']);
  expect(Object.keys(storedSettings({ trend: FIXTURE_TREND, entryRule: true }))).toEqual(['trend', 'entryRule']);
  const custom: HistorySettings = { ...plain, rules: OTHER_RULES };
  const sent = JSON.parse(JSON.stringify(storedSettings(custom)));
  expect(sent.rules).toEqual(OTHER_RULES);
  expect(parseSettings(sent)!.rules).toEqual(OTHER_RULES);
  expect(setKeyOf(parseSettings(sent)!)).toBe(setKeyOf(custom));
  // Der Worker nimmt `settings` bis 4000 Byte (HISTORY_JSON_MAX): die größte Trend-Einstellung mit den größten Regeln passt weit
  expect(JSON.stringify(sent).length).toBeLessThan(1000);
});

storageTest('rulesDiffCount zählt die Einstellungen, die von der Voreinstellung abweichen', () => {
  expect(rulesDiffCount(DEFAULT_FORMATION_RULES)).toBe(0);
  expect(rulesDiffCount({ ...DEFAULT_FORMATION_RULES, libM15: !DEFAULT_FORMATION_RULES.libM15 })).toBe(1);
  expect(rulesDiffCount(OTHER_RULES)).toBe(Object.keys(OTHER_RULES).filter((k) => OTHER_RULES[k as keyof FormationRules] !== DEFAULT_FORMATION_RULES[k as keyof FormationRules]).length);
  // Anzahl der Abdruck-Teile = Anzahl der Abweichungen
  expect(rulesFingerprint(OTHER_RULES).split('/').length).toBe(rulesDiffCount(OTHER_RULES));
});

storageTest('Tercih `formation_rules`: ein Schlüssel mehr, Wert weit unter 8 KB, Worker-Grenze von 40 Schlüsseln bleibt', () => {
  expect(CHART_PREF_KEYS).toContain('formation_rules');
  expect(new Set(CHART_PREF_KEYS).size).toBe(CHART_PREF_KEYS.length);
  const bytes = prefBytes({ rules: OTHER_RULES });
  console.log(`FRM-65 formation_rules: ${bytes} Byte; Grafik-Schlüssel ${CHART_PREF_KEYS.length}`);
  expect(bytes).toBeLessThan(MAX_PREF_BYTES / 20);
  // 12 Schlüssel außerhalb der Grafik-Liste (useUserPrefsStore.PrefKey) + die Grafik-Schlüssel: höchstens 40 (worker user_prefs.MAX_KEYS)
  expect(12 + CHART_PREF_KEYS.length).toBeLessThanOrEqual(40);
});
