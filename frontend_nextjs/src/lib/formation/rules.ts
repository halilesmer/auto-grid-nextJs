/**
 * Einstellbare Formationsregeln (1208-A8): Zahlen und Schalter, die jeder Nutzer selbst wählen kann. Die Voreinstellung sind die Werte des Regelbuchs,
 * also genau die Konstanten aus params.ts: mit ihr ändert sich keine Ausgabe der Suche (die Regelversion bleibt).
 * Die Kontrollen lesen `env.rules` (reasons.ts), nicht die Konstanten. Speicherung und Oberfläche kommen mit den folgenden PRs.
 */
import { ABCD_PARAMS, ENTRY_PARAMS, FIB_PARAMS, LIB_PARAMS, OBO_PARAMS, TDF_PARAMS } from './params';
import type { ScanFormation } from './scan';

/** AB=CD: wählbare tiefste Korrektur C (72,8 % Regelbuch, 78,6 %, 88,6 %, 100 %); 100 % nimmt die Regel ABCD-06 weg, ABCD-05 bleibt */
export const ABCD_DEEPEST_C: readonly number[] = [ABCD_PARAMS.maxCorrection, FIB_PARAMS.farLevel, FIB_PARAMS.lastLevel, 1];

/**
 * Perfect AB=CD (C bei 0,618 von AB, dann trifft BC × 1,618 das Level 1; ABCD-29): `off` = nicht gezeigt (Regelbuch) | `mark` = Marke und
 * Verstärkungszeile am Perfect AB=CD | `only` = andere AB=CD werden nicht gezeigt, nicht gemeldet und nicht aufgezeichnet
 */
export const ABCD_PERFECT = ['off', 'mark', 'only'] as const;
export type AbcdPerfect = (typeof ABCD_PERFECT)[number];

/** Gartley: Obergrenze von C (GAR-08). `x886` = unter 0,886 (Regelbuch); `abcd` = folgt der AB=CD-Einstellung, nie über 0,886. GAR-16 bleibt in beiden */
export const GARTLEY_C = ['x886', 'abcd'] as const;
export type GartleyC = (typeof GARTLEY_C)[number];

/** Einstieg von Butterfly und Crab: RSI im Extrem an der Berührung, sonst Umkehrkerze (Regelbuch) | nur RSI | nur Umkehrkerze | ohne Bedingung an der Berührung */
export const HARMONIC_ENTRY_MODES = ['rsiOrReversal', 'rsi', 'reversal', 'touch'] as const;
export type HarmonicEntryMode = (typeof HARMONIC_ENTRY_MODES)[number];

export interface FormationRules {
  /** AB=CD: tiefste Korrektur C als Anteil von AB (`ABCD_DEEPEST_C`); auch für das C-Bein und die AB=CD in der tieferen Zeiteinheit */
  abcdDeepestC: number;
  abcdPerfect: AbcdPerfect;
  /** AB=CD: nach einem Schluss jenseits der Zone am D-Ziel rückt D auf 1,382, dann 1,618 (ABCD-30); Voreinstellung aus */
  abcdExtended: boolean;
  /** Nur mit `abcdExtended`: verlängert auch ein AB=CD, das am Level durch eine andere Regel als ABCD-22 ausgeschieden ist (1212-A22.2; A = ja, Voreinstellung) */
  abcdExtendEliminated: boolean;
  gartleyC: GartleyC;
  harmonicEntry: HarmonicEntryMode;
  /** LIB-16: Libra auf M15 suchen */
  libM15: boolean;
  /** LIB-07: auf M15 muss der H4-Trend in Trade-Richtung laufen */
  libM15NeedsH4: boolean;
  /** OBO-14: Kopf-Schulter auch auf M15 */
  oboM15: boolean;
  /** TDF-08: Trendfortsetzung auch auf M15 */
  tdfM15: boolean;
}

export const DEFAULT_FORMATION_RULES: Readonly<FormationRules> = Object.freeze({
  abcdDeepestC: ABCD_PARAMS.maxCorrection,
  abcdPerfect: 'off',
  abcdExtended: false,
  abcdExtendEliminated: true,
  gartleyC: 'x886',
  harmonicEntry: ENTRY_PARAMS.butterflyCrab,
  libM15: LIB_PARAMS.allowM15,
  libM15NeedsH4: LIB_PARAMS.needsHigherTrend.includes('M15'),
  oboM15: !OBO_PARAMS.belowH1.includes('M15'),
  tdfM15: !TDF_PARAMS.belowH1.includes('M15'),
});

const bool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

/** Gespeicherte Einstellungen: unbekannte Schlüssel fallen weg, kaputte Werte fallen auf die Voreinstellung */
export function sanitizeFormationRules(raw: unknown): FormationRules {
  const d = DEFAULT_FORMATION_RULES;
  const p = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    abcdDeepestC: ABCD_DEEPEST_C.find((x) => x === p.abcdDeepestC) ?? d.abcdDeepestC,
    abcdPerfect: ABCD_PERFECT.find((x) => x === p.abcdPerfect) ?? d.abcdPerfect,
    abcdExtended: bool(p.abcdExtended, d.abcdExtended),
    abcdExtendEliminated: bool(p.abcdExtendEliminated, d.abcdExtendEliminated),
    gartleyC: GARTLEY_C.find((x) => x === p.gartleyC) ?? d.gartleyC,
    harmonicEntry: HARMONIC_ENTRY_MODES.find((x) => x === p.harmonicEntry) ?? d.harmonicEntry,
    libM15: bool(p.libM15, d.libM15),
    libM15NeedsH4: bool(p.libM15NeedsH4, d.libM15NeedsH4),
    oboM15: bool(p.oboM15, d.oboM15),
    tdfM15: bool(p.tdfM15, d.tdfM15),
  };
}

/**
 * Weicht die Einstellung wirksam ab? „Ausgeschiedene verlängern“ hat ohne Uzayan AB=CD keine Wirkung: gezählt, führte das Ausschalten nicht zum
 * Regelbuch-Satz (eigener Verlauf und Alarmschlüssel bei gleichen Ergebnissen)
 */
const deviates = (rules: FormationRules, k: keyof FormationRules): boolean =>
  rules[k] !== DEFAULT_FORMATION_RULES[k] && (k !== 'abcdExtendEliminated' || rules.abcdExtended);

/** Anhang für Schlüssel (Suche, Satz, Alarm): leer für die Voreinstellung, sonst `|r` + Fingerabdruck. Alle Schlüssel mit Voreinstellung bleiben so wie vor 1208-A8 */
export const rulesKeySuffix = (rules: FormationRules): string => {
  const fp = rulesFingerprint(rules);
  return fp ? `|r${fp}` : '';
};

/** Anzahl der Einstellungen, die von der Regelbuch-Voreinstellung abweichen (Anzeige „Kural kitabından N fark“ in Verlaufssatz, Einstellungen und Backtest) */
export const rulesDiffCount = (rules: FormationRules): number =>
  (Object.keys(DEFAULT_FORMATION_RULES) as (keyof FormationRules)[]).filter((k) => deviates(rules, k)).length;

/** Registerkarten des Bereichs „Formasyon kuralları“ */
export type FormationRulesTab = 'abcd' | 'gar' | 'but' | 'lib' | 'obo';

/** Kurzweg der Karte (P4): Registerkarte je Formation; fehlt die Formation, hat sie keine Einstellung */
const FORM_TAB: Partial<Record<ScanFormation, FormationRulesTab>> = { ABCD: 'abcd', GAR: 'gar', BUT: 'but', CRB: 'but', LIB: 'lib', OBO: 'obo', TDF: 'obo' };
export const formRulesTab = (form: ScanFormation): FormationRulesTab | null => FORM_TAB[form] ?? null;

export interface RuleSetting {
  tab: FormationRulesTab;
  setting: keyof FormationRules;
}

/** Bedingungen, deren Ergebnis an genau einer Einstellung hängt (Zahnrad an der Zeile) */
const ROW_SETTINGS: Record<string, RuleSetting> = {
  'ABCD-06': { tab: 'abcd', setting: 'abcdDeepestC' },
  'ABCD-29': { tab: 'abcd', setting: 'abcdPerfect' },
  'ABCD-30': { tab: 'abcd', setting: 'abcdExtended' },
  'GAR-08': { tab: 'gar', setting: 'gartleyC' },
  'BUT-13': { tab: 'but', setting: 'harmonicEntry' },
  'BUT-16': { tab: 'but', setting: 'harmonicEntry' },
  'CRB-13': { tab: 'but', setting: 'harmonicEntry' },
  'CRB-16': { tab: 'but', setting: 'harmonicEntry' },
  'LIB-16': { tab: 'lib', setting: 'libM15' },
  'LIB-07': { tab: 'lib', setting: 'libM15NeedsH4' },
  'OBO-14': { tab: 'obo', setting: 'oboM15' },
  'TDF-08': { tab: 'obo', setting: 'tdfM15' },
};
export const ruleSettingOf = (id: string): RuleSetting | null => ROW_SETTINGS[id] ?? null;

/** Einstellungen, die eine Formation selbst liest (ohne Wirkungen über fremde Bedingungen wie ABCD-16, LIB-10, CYP-10) */
const FORM_SETTINGS: Partial<Record<ScanFormation, (rules: FormationRules) => (keyof FormationRules)[]>> = {
  ABCD: () => ['abcdDeepestC', 'abcdPerfect', 'abcdExtended', 'abcdExtendEliminated'],
  // Die AB=CD-Tiefe wirkt auf den Gartley nur, wenn er ihr folgt
  GAR: (r) => (r.gartleyC === 'abcd' ? ['gartleyC', 'abcdDeepestC'] : ['gartleyC']),
  BUT: () => ['harmonicEntry'],
  CRB: () => ['harmonicEntry'],
  // Ohne Libra auf M15 hat der H4-Schalter keine Wirkung
  LIB: (r) => (r.libM15 ? ['libM15', 'libM15NeedsH4'] : ['libM15']),
  OBO: () => ['oboM15'],
  TDF: () => ['tdfM15'],
};

/** Vom Regelbuch abweichende Einstellungen, die die Formation liest */
const changedSettings = (form: ScanFormation, rules: FormationRules): (keyof FormationRules)[] =>
  (FORM_SETTINGS[form]?.(rules) ?? []).filter((k) => deviates(rules, k));

/** Wie `rulesDiffCount`, aber nur über die Einstellungen der Formation (Marke in der Formationskarte) */
export const rulesDiffCountFor = (form: ScanFormation, rules: FormationRules): number => changedSettings(form, rules).length;

/** Marke „senin ayarın“ an der Bedingungszeile (1212-A12.1): ihre Einstellung zählt für die Formation und weicht vom Regelbuch ab */
export function ruleChanged(form: ScanFormation, id: string, rules: FormationRules): boolean {
  const target = ruleSettingOf(id);
  return target !== null && changedSettings(form, rules).includes(target.setting);
}

/** Kürzel je Einstellung im Fingerabdruck (Reihenfolge fest) */
const KEYS: Record<keyof FormationRules, string> = {
  abcdDeepestC: 'ac',
  abcdPerfect: 'ap',
  abcdExtended: 'ex',
  abcdExtendEliminated: 'ee',
  gartleyC: 'gc',
  harmonicEntry: 'he',
  libM15: 'lm',
  libM15NeedsH4: 'lh',
  oboM15: 'om',
  tdfM15: 'tm',
};

/**
 * Für den Schlüssel von Suche, Verlaufssatz und Alarm (Anschluss mit dem Speichern, P2): nur die Einstellungen, die von der Voreinstellung abweichen; leer für die Voreinstellung.
 * Nur Zeichen, die der Worker im Satzschlüssel annimmt, und nie `|` (Trenner des Satzschlüssels).
 */
export function rulesFingerprint(rules: FormationRules): string {
  return (Object.keys(KEYS) as (keyof FormationRules)[])
    .filter((k) => deviates(rules, k))
    .map((k) => `${KEYS[k]}:${typeof rules[k] === 'boolean' ? Number(rules[k]) : rules[k]}`)
    .join('/');
}
