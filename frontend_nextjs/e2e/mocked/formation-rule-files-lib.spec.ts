/**
 * Regelsatz-Dateien je Formation (1202-A3.6.3, SYS-19): `RULE_FILES` in ruleVersion.ts nennt je Formation alle Dateien, die ihre Erkennung ändern können.
 * Der Test rechnet den Import-Abschluss jedes Rechners (ohne reine Typ-Importe) und verlangt, dass jede Datei darin in der Liste der Formation steht.
 * Ein neuer Import, den keine Liste kennt, bricht den Test; so bleibt der Hook (rule-version-check.mjs) vollständig.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { expect, test } from '@playwright/test';
import { RULE_FILES, RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import { SCAN_FORMATIONS, type ScanFormation } from '../../src/lib/formation/scan';

const FORM_DIR = 'src/lib/formation';
const REPO = (file: string) => `frontend_nextjs/${file}`;
/** Rechner-Datei je Formation (Quelle: ANALYZERS in scan.ts) */
const ANALYZER_FILE: Record<ScanFormation, string> = {
  ABCD: 'abcdChecks', GAR: 'garChecks', BAT: 'batChecks', BUT: 'butChecks', CRB: 'crbChecks', CYP: 'cypChecks',
  CDT: 'cdtChecks', LIB: 'libChecks', OBO: 'oboChecks', TDF: 'tdfChecks', '2618': 'f2618Checks',
};

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join('src', spec.slice(2));
  else if (spec.startsWith('.')) base = normalize(join(dirname(from), spec));
  else return null;
  for (const c of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) if (existsSync(c)) return c;
  return null;
}

function importsOf(file: string): string[] {
  const out = new Set<string>();
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm)) {
    if (m[1]) continue;
    const r = resolveImport(file, m[2]);
    if (r) out.add(r);
  }
  return [...out];
}

function closureOf(entry: string): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const f = stack.pop() as string;
    if (seen.has(f)) continue;
    seen.add(f);
    stack.push(...importsOf(f));
  }
  return [...seen].sort();
}

test.describe('RULE_FILES / RULE_VERSION', () => {
  test('beide Tabellen haben genau die Scan-Formationen, Versionen sind ganze Zahlen ≥ 1', { tag: '@SYS-19' }, () => {
    expect(Object.keys(RULE_VERSION).sort()).toEqual([...SCAN_FORMATIONS].sort());
    expect(Object.keys(RULE_FILES).sort()).toEqual([...SCAN_FORMATIONS].sort());
    for (const form of SCAN_FORMATIONS) expect(Number.isInteger(RULE_VERSION[form]) && RULE_VERSION[form] >= 1).toBe(true);
  });

  for (const form of SCAN_FORMATIONS) {
    test(`${form}: jede importierte Datei des Rechners steht in RULE_FILES`, { tag: '@SYS-19' }, () => {
      const listed = new Set(RULE_FILES[form]);
      const missing = closureOf(`${FORM_DIR}/${ANALYZER_FILE[form]}.ts`).map(REPO).filter((f) => !listed.has(f));
      expect(missing, `${form}: Datei(en) fehlen in RULE_FILES (ruleVersion.ts)`).toEqual([]);
    });
  }

  test('scan.ts steht in der Liste jeder Formation (ANALYZERS bestimmt, welche Ergebnisse ein Rechner bekommt)', { tag: '@SYS-19' }, () => {
    for (const form of SCAN_FORMATIONS) expect(RULE_FILES[form], form).toContain(REPO(`${FORM_DIR}/scan.ts`));
  });

  test('jede Datei der Listen gibt es, und ruleVersion.ts zählt nicht als Erkennungsdatei', { tag: '@SYS-19' }, () => {
    for (const form of SCAN_FORMATIONS) {
      for (const f of RULE_FILES[form]) expect(existsSync(join('..', f)), `${form}: ${f} fehlt`).toBe(true);
      expect(RULE_FILES[form]).not.toContain(REPO(`${FORM_DIR}/ruleVersion.ts`));
    }
  });

  test('Selbstprüfung: fehlt eine importierte Datei in der Liste, schlägt die Prüfung an', { tag: '@SYS-19' }, () => {
    const closure = closureOf(`${FORM_DIR}/${ANALYZER_FILE.GAR}.ts`).map(REPO);
    const without = new Set(RULE_FILES.GAR.filter((f) => f !== REPO(`${FORM_DIR}/xabcd.ts`)));
    expect(closure.filter((f) => !without.has(f))).toEqual([REPO(`${FORM_DIR}/xabcd.ts`)]);
  });
});
