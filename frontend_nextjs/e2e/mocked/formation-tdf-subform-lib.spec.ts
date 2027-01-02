/**
 * Trendfortsetzung (0102-A4, Variante B): Unterform aus der Prüfliste und die doppelte Zeile der Schale.
 * TDF-22 ist laut Regelbuch „TDF-03 als Pflicht“: bei der Schale zählt und zeigt die Liste nur TDF-22.
 * FRM-11 Formationserkennung: Trendfortsetzung
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { reasonOf } from '../../src/lib/formation/scan';
import { checkScore } from '../../src/lib/formation/score';
import { buildShotData } from '../../src/lib/formation/shotData';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import type { TdfForm } from '../../src/lib/formation/tdfForms';
import { isRepeatedRow, tdfSubForm } from '../../src/lib/formation/tdfSubForm';
import type { Candidate, Check } from '../../src/lib/formation/types';
import { H4 } from '../fixtures/formation-rows';
import { named, trendOf } from '../fixtures/formation-trend';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-11' }, fn);

function real(file: string, t: number, form: TdfForm): Candidate {
  const path = `e2e/fixtures/formation/${file}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const known = fx.bars.filter((b) => b.time + H4 <= t);
  const ctx = new FormationContext(fx.symbol, { H4: known }, { trend: trendOf(known) });
  return analyzeTdf(ctx, t)[0].forms.find((f) => f.form === form)!.candidate;
}
const bowl = () => real('tdf-bowl-h4-01', 1768910400, 'bowl');
const triangle = () => real('tdf-tri-h4-01', 1769644800, 'triangle');
const shot = (candidate: Candidate) =>
  buildShotData({ hit: { form: 'TDF', tf: 'H4', candidate }, symbol: 'TEST', stamp: '', locale: 'tr', t: (k) => k, number: (v) => String(v) });

frm('Unterform: sie folgt aus der eigenen Bedingung der Prüfliste', () => {
  expect(tdfSubForm(bowl().checks)).toBe('bowl');
  expect(tdfSubForm(triangle().checks)).toBe('triangle');
  expect(tdfSubForm([])).toBeNull();
});

frm('Schale: TDF-03 ist die zweite Zeile derselben Messung wie TDF-22 und zählt nicht', () => {
  const c = bowl();
  expect(c.checks.filter((k) => isRepeatedRow(k, c.checks)).map((k: Check) => k.id)).toEqual(['TDF-03']);
  expect(checkScore(c)).toMatchObject({ requiredTotal: 6, requiredMet: 6 });
  const tri = triangle();
  expect(tri.checks.filter((k) => isRepeatedRow(k, tri.checks))).toEqual([]);
});

frm('Formationsbild: nur die Zeilen der Unterform, ohne die doppelte; der Titel nennt die Unterform', () => {
  const data = shot(bowl());
  const rows = data.groups.flatMap((g) => g.rows);
  expect(rows.filter((r) => r.state === 'inactive')).toEqual([]);
  expect(rows).toHaveLength(bowl().checks.filter((k) => !k.inactive && !k.veto).length - 1);
  expect(data.legend.map((item) => item.state)).not.toContain('inactive');
  expect(data.title).toContain('formation.sub.bowl.sell');
});

frm('Menügrund: bei der Schale nennt er TDF-22, nicht die versteckte Zeile TDF-03', () => {
  const c = bowl();
  const checks = c.checks.map((k) => (k.id === 'TDF-03' || k.id === 'TDF-22' ? { ...k, state: 'unmet' as const } : k));
  expect(reasonOf({ form: 'TDF', tf: 'H4', candidate: { ...c, checks } })).toEqual({ kind: 'missing', id: 'TDF-22' });
});
