/**
 * Daten des Fensters „Formasyon kuralları nedir?“ (1208-A7, E1): die Tabelle je Formation passt zu den Prüfern. Alle Fixtures werden an mehreren
 * Zeitpunkten geprüft; jede Pflichtzeile eines Kandidaten steht in genau einer Liste, und die Liste sagt richtig, ob „nicht erfüllt“ ungültig macht.
 * FRM-70 Formationsregeln: Erklärfenster
 */
import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { analyze2618 } from '../../src/lib/formation/f2618Checks';
import { analyzeAbcd } from '../../src/lib/formation/abcdChecks';
import { analyzeBat } from '../../src/lib/formation/batChecks';
import { analyzeBut } from '../../src/lib/formation/butChecks';
import { analyzeCdt } from '../../src/lib/formation/cdtChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { analyzeCrb } from '../../src/lib/formation/crbChecks';
import { analyzeCyp } from '../../src/lib/formation/cypChecks';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import { analyzeLib } from '../../src/lib/formation/libChecks';
import { analyzeObo } from '../../src/lib/formation/oboChecks';
import { FORMATION_HELP } from '../../src/lib/formation/rulesHelp';
import { RULE_TEXTS } from '../../src/lib/formation/ruleTexts';
import { SCAN_FORMATIONS, type ScanFormation } from '../../src/lib/formation/scan';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import type { Candidate } from '../../src/lib/formation/types';
import { named, trendOf } from '../fixtures/formation-trend';
import { msg } from '../fixtures/i18n';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-70' }, fn);
const DIR = 'e2e/fixtures/formation';

type Analyze = (ctx: FormationContext, t: number) => readonly { candidate: Candidate }[];
const ANALYZE: Record<ScanFormation, [prefix: string, run: Analyze]> = {
  ABCD: ['abcd', analyzeAbcd],
  GAR: ['gar', analyzeGar],
  BAT: ['bat', analyzeBat],
  BUT: ['but', analyzeBut],
  CRB: ['crb', analyzeCrb],
  CYP: ['cyp', analyzeCyp],
  CDT: ['cdt', analyzeCdt],
  LIB: ['lib', analyzeLib],
  OBO: ['obo', analyzeObo],
  TDF: ['tdf', analyzeTdf],
  '2618': ['f2618', analyze2618],
};

/** Art hängt an der Lage (Fenster: eigener Abschnitt bzw. Sonderfall), deshalb in keiner Liste */
const CONDITIONAL = ['ABCD-19', 'ABCD-20', 'TDF-03'];

function candidatesOf(form: ScanFormation): Candidate[] {
  const [prefix, run] = ANALYZE[form];
  const out: Candidate[] = [];
  for (const file of readdirSync(DIR).filter((f) => f.startsWith(`${prefix}-`))) {
    const path = `${DIR}/${file}`;
    const bars = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8')))).bars;
    const ctx = new FormationContext('TEST', { H4: { bars, missing: [] } }, { trend: trendOf(bars), entryRule: true });
    for (let k = bars.length - 1; k > 20; k -= 3) out.push(...run(ctx, bars[k].time + 14400).map((a) => a.candidate).filter((c) => c.checks.length > 0));
  }
  return out;
}

const listed = (form: ScanFormation) => {
  const h = FORMATION_HELP[form];
  return [...h.structure, ...h.waiting, ...h.later.flatMap((l) => l.ids), ...h.noEffect];
};

test.describe('FRM-70 Tabelle der Erklärung', () => {
  frm('jede der 11 Formationen hat einen Eintrag; jede ID hat einen Text und gehört zur Formation, keine steht doppelt', () => {
    expect(Object.keys(FORMATION_HELP).sort()).toEqual([...SCAN_FORMATIONS].sort());
    for (const form of SCAN_FORMATIONS) {
      const h = FORMATION_HELP[form];
      const ids = listed(form);
      expect(new Set(ids).size, form).toBe(ids.length);
      for (const id of [...ids, ...h.veto, ...h.notes.flatMap((n) => n.rules ?? [])]) expect(RULE_TEXTS[id], `${form} ${id}`).toBeDefined();
      for (const id of ids) expect(h.checkIds, `${form} ${id}`).toContain(id);
    }
  });

  for (const form of SCAN_FORMATIONS) {
    frm(`${form}: die Listen stimmen mit den Kandidaten des Prüfers überein`, () => {
      const h = FORMATION_HELP[form];
      const all = candidatesOf(form);
      expect(all.length).toBeGreaterThan(0);
      const required = new Set(all.flatMap((c) => c.checks.filter((k) => k.kind === 'required').map((k) => k.id)));
      // jede Pflichtzeile ist erklärt, und jede erklärte ist eine Pflicht (oder kann eine sein)
      expect([...required].filter((id) => !CONDITIONAL.includes(id) && !listed(form).includes(id))).toEqual([]);
      expect(listed(form).filter((id) => !required.has(id))).toEqual([]);
      const veto = new Set(all.flatMap((c) => c.checks.filter((k) => k.veto).map((k) => k.id)));
      for (const id of veto) expect(h.veto).toContain(id);
      expect(veto.size > 0, 'Veto-Zeilen').toBe(h.veto.length > 0);

      for (const c of all) {
        const state = (id: string) => c.checks.find((k) => k.id === id)?.state;
        const invalidBy = c.invalidBy ?? [];
        for (const k of c.checks) {
          if (k.kind !== 'required' || k.state !== 'unmet' || k.inactive) continue;
          if (h.structure.includes(k.id) && !(k.id === 'BAT-01' && state('BAT-02') === 'met')) expect(invalidBy, `${form} Struktur ${k.id}`).toContain(k.id);
          if (h.waiting.includes(k.id)) {
            expect(invalidBy, `${form} wartet ${k.id}`).not.toContain(k.id);
            // CDT-12/13: eine von beiden genügt
            if (!(k.id === 'CDT-12' && state('CDT-13') === 'met')) expect(c.verdict, `${form} wartet ${k.id}`).not.toBe('valid');
          }
          if (h.noEffect.includes(k.id)) expect(invalidBy).not.toContain(k.id);
        }
      }
    });
  }

  frm('„später“: nach dem Ereignis macht die nicht erfüllte Regel ungültig', () => {
    const after: Record<string, (s: (id: string) => string | undefined) => boolean> = {
      'ABCD-10': (s) => s('ABCD-03') === 'met' && s('ABCD-08') === 'met',
      'LIB-02': (s) => s('LIB-04') === 'met',
      'LIB-03': (s) => s('LIB-04') === 'met',
      'TDF-05': (s) => s('TDF-04') === 'met',
      '2618-06': (s) => s('2618-05') === 'met',
    };
    let seen = 0;
    for (const form of ['ABCD', 'LIB', 'TDF', '2618'] as const) {
      for (const c of candidatesOf(form)) {
        const state = (id: string) => c.checks.find((k) => k.id === id)?.state;
        for (const id of FORMATION_HELP[form].later.flatMap((l) => l.ids)) {
          if (state(id) !== 'unmet' || !after[id]?.(state)) continue;
          seen++;
          expect(c.invalidBy ?? [], `${form} ${id}`).toContain(id);
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

/** E2: die Legende (i) schreibt die Wörter aus, keine Kürzel wie „YK = …“, „V = …“, „TK = …“ */
frm('Legende ohne Kürzel in tr, en und de', () => {
  for (const lang of ['tr', 'en', 'de'] as const) {
    for (const key of ['formation.legend.secondary', 'formation.legend.assumption'] as const) {
      expect(msg(key, undefined, lang), `${lang} ${key}`).not.toContain('=');
      expect(msg(key, undefined, lang).length, `${lang} ${key}`).toBeGreaterThan(3);
    }
  }
});
