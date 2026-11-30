/**
 * Schalter der Einstiegsregel (1126-A20.2.1.2) für Tests der Handelsblock-Darstellung. `NEXT_PUBLIC_E2E_SWITCHES=1` setzt nur der mocked e2e build
 * (playwright.config.ts, kein Geheimnis); ohne das Flag (Vercel, Produktion) liest der Code den Speicher nie und die Regel gilt immer.
 * Ein Test schaltet sie mit `localStorage['grid-e2e-entry-rule'] = 'off'` aus.
 */
export const ENTRY_RULE_KEY = 'grid-e2e-entry-rule';

export function entryRuleOn(): boolean {
  if (process.env.NEXT_PUBLIC_E2E_SWITCHES !== '1') return true;
  try {
    return localStorage.getItem(ENTRY_RULE_KEY) !== 'off';
  } catch {
    return true;
  }
}
