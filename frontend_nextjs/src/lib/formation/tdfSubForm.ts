/**
 * Trendfortsetzung (0102-A4, Variante B): was Prüfliste, Zähler, Formationsbild und Pfeilhinweis über die Unterform wissen müssen.
 * Beides folgt aus der Prüfliste selbst; Urteil, Kandidatenwahl und gespeicherte Stände bleiben unverändert.
 */
import type { MessageKey } from '@/i18n';
import type { Check, Side } from './types';
import type { TdfForm } from './tdfForms';

/** Bedingung, die nur die eigene Unterform misst (bei den anderen ist sie inaktiv) */
const MARKER: readonly (readonly [TdfForm, string])[] = [
  ['flag', 'TDF-10'],
  ['triangle', 'TDF-16'],
  ['bowl', 'TDF-21'],
  ['box', 'TDF-24'],
];

export function tdfSubForm(checks: readonly Check[]): TdfForm | null {
  return MARKER.find(([, id]) => checks.some((c) => c.id === id && !c.inactive))?.[0] ?? null;
}

/** Bei der Schale ist TDF-22 laut Regelbuch „TDF-03 als Pflicht“: dieselbe Messung stünde zweimal in der Liste */
export function isRepeatedRow(check: Check, checks: readonly Check[]): boolean {
  return check.id === 'TDF-03' && checks.some((c) => c.id === 'TDF-22' && !c.inactive);
}

/** Name der Unterform; Dreieck und Schale heißen in Verkaufsrichtung gespiegelt */
export function subFormKey(form: TdfForm, side: Side): MessageKey {
  const mirrored = form === 'triangle' || form === 'bowl';
  return `formation.sub.${form}${mirrored ? `.${side}` : ''}` as MessageKey;
}
