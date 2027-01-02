import type { FormationRules } from './rules';
import type { Locale, MessageKey } from '@/i18n';
import { APP_NAME } from '@/lib/appName';
import { ruleText } from './ruleTexts';
import type { ScanHit } from './scan';
import type { Check, RuleKind, Verdict } from './types';
import { isRepeatedRow, subFormKey, tdfSubForm } from './tdfSubForm';

export type ShotState = 'met' | 'unmet' | 'excluded' | 'clear' | 'unmeasurable' | 'inactive';

export interface ShotRow {
  state: ShotState;
  text: string;
  stateLabel: string;
  value: string;
}

export interface ShotGroup {
  title: string;
  rows: ShotRow[];
}

/** Alles, was im Bild als Text steht; enthält bewusst weder Konto noch Verbindungsdaten. */
export interface ShotData {
  title: string;
  verdict: Verdict;
  verdictLabel: string;
  stamp: string;
  scores: string[];
  groups: ShotGroup[];
  footer: string;
  legend: { state: ShotState; label: string }[];
}

const GROUPS: RuleKind[] = ['required', 'bonus', 'exclusion'];

/** Wie in der Checkliste: Ausschlüsse sind Ereignisse, „erfüllt“ heißt, das Ereignis liegt vor. */
const rowState = (c: Check): ShotState => {
  if (c.inactive) return 'inactive';
  if (c.state === 'unmeasurable') return 'unmeasurable';
  if (c.kind === 'exclusion') return c.state === 'met' ? 'excluded' : 'clear';
  return c.state;
};

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export function buildShotData(input: {
  hit: ScanHit;
  symbol: string;
  stamp: string;
  locale: Locale;
  /** Angewendete Formationsregeln (Texte von ABCD-06 und GAR-08); ohne Angabe die Voreinstellung */
  rules?: FormationRules;
  t: Translate;
  number: (value: number, opts?: Intl.NumberFormatOptions) => string;
}): ShotData {
  const { hit, symbol, stamp, locale, rules, t, number } = input;
  const { candidate } = hit;
  // Trendfortsetzung (0102-A4): wie die Karte ohne die Zeilen der anderen Unterformen und ohne die doppelte Zeile der Schale
  const subForm = hit.form === 'TDF' ? tdfSubForm(candidate.checks) : null;
  const shown = subForm ? candidate.checks.filter((c) => !c.inactive && !isRepeatedRow(c, candidate.checks)) : candidate.checks;
  const counted = shown.filter((c) => !c.inactive && !c.info);
  const required = counted.filter((c) => c.kind === 'required');
  const bonus = counted.filter((c) => c.kind === 'bonus');
  const unmeasurable = required.filter((c) => c.state === 'unmeasurable').length;
  const name = t(`formation.form.${hit.form}` as MessageKey);
  const form = subForm ? `${name} · ${t(subFormKey(subForm, candidate.side))}` : name;
  const requiredScore = `${t('formation.score.required')} ${required.filter((c) => c.state === 'met').length}/${required.length}`;
  const hasInactive = shown.some((c) => c.inactive);
  const legendStates: ShotState[] = ['met', 'unmet', 'unmeasurable', 'excluded', ...(hasInactive ? ['inactive' as const] : [])];
  return {
    title: `${form} ${t(`formation.side.${candidate.side}` as MessageKey)} · ${symbol} · ${hit.tf}`,
    verdict: candidate.verdict,
    verdictLabel: t(`formation.verdict.${candidate.verdict}` as MessageKey),
    stamp,
    scores: [
      unmeasurable > 0 ? `${requiredScore} (${t('formation.score.unmeasurable', { n: unmeasurable })})` : requiredScore,
      `${t('formation.score.bonus')} ${bonus.filter((c) => c.state === 'met').length}/${bonus.length}`,
    ],
    groups: GROUPS.flatMap((kind) => {
      const rows = shown
        // Die Veto-Zeile (A40.2) bleibt im Bild weg: dort fehlt die Marke, die sie vom Ausschluss unterscheidet
        .filter((c) => c.kind === kind && !c.veto)
        .map((c) => {
          const state = rowState(c);
          return {
            state,
            // Auskunftszeile (1212-A26.1): die Marke steht im Text, sonst sähe sie wie eine gezählte Verstärkung aus
            text: `${ruleText(locale, c.id, rules, c.value) ?? c.id}${c.info ? ` (${t('formation.mark.info')})` : ''}`,
            stateLabel: t(`formation.state.${state}` as MessageKey),
            value: c.value === undefined ? '' : number(c.value, { maximumFractionDigits: 3 }),
          };
        });
      return rows.length === 0 ? [] : [{ title: t(`formation.group.${kind}` as MessageKey), rows }];
    }),
    footer: `${APP_NAME} · ${t('formation.title')}`,
    legend: legendStates.map((state) => ({ state, label: t(`formation.state.${state}` as MessageKey) })),
  };
}

/** Dateiname ohne Kontoangaben: Formation, Symbol, Zeiteinheit und Scan-Zeitpunkt (MT5-Sekunden, wie UTC gerechnet). */
export function shotFileName(hit: ScanHit, symbol: string, scanAt: number): string {
  const [day, time] = new Date(scanAt * 1000).toISOString().slice(0, 16).split('T');
  const safe = symbol.replace(/[^A-Za-z0-9._-]/g, '_');
  return `formation-${hit.form}-${safe}-${hit.tf}-${day}_${time.replace(':', '')}.png`;
}
