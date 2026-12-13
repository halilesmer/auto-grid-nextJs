/**
 * Giriş seviyesi, tek kaynak (D oku 1201-A1.6 / A1.7): beklenen D, D okunun seviyesi ve girişin fiyatı,
 * `*Checks.ts` içindeki `dTarget` / `dLevel` / `entry` ile birebir aynıdır. Gartley ve Bat'ta eski kod AB=CD 1'i alıyordu,
 * Crab'ta D oku hiç çizilmiyordu, Cypher'da D okunun seviyesi yoktu.
 * FRM-49 D-Pfeil vor dem D
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import { analyzeBat } from '../../src/lib/formation/batChecks';
import { analyzeBut } from '../../src/lib/formation/butChecks';
import { analyzeCrb } from '../../src/lib/formation/crbChecks';
import { analyzeCyp } from '../../src/lib/formation/cypChecks';
import { layoutDArrow } from '../../src/lib/formation/dArrow';
import { expectedD } from '../../src/lib/formation/drawingLayout';
import { entryLevelOf } from '../../src/lib/formation/entryLevel';
import { BAT_PARAMS, CRB_PARAMS, CYP_PARAMS, GAR_PARAMS } from '../../src/lib/formation/params';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { pipOf } from '../../src/lib/formation/xabcd';
import type { ScanFormation } from '../../src/lib/formation/scan';
import { translate } from '../../src/i18n/translate';
import { named, trendOf } from '../fixtures/formation-trend';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-49' }, fn);
const H4 = 14400;
const at = (iso: string) => Date.parse(`${iso}:00Z`) / 1000;
const ANALYZE = { BUT: analyzeBut, GAR: analyzeGar, BAT: analyzeBat, CRB: analyzeCrb, CYP: analyzeCyp } as const;

function candidateAt(form: keyof typeof ANALYZE, name: string, iso: string) {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const ctx = new FormationContext(fixture.symbol, { H4: fixture.bars }, { trend: trendOf(fixture.bars) });
  const t = at(iso);
  const candidate = ANALYZE[form](ctx, t).find((a) => a.tf === 'H4')!.candidate;
  const last = fixture.bars.filter((b) => b.time + H4 <= t).slice(-1)[0];
  return { candidate, last, symbol: fixture.symbol };
}

// Fixture, Zeit: Formation im Aufbau (D fehlt). Erwartung = Formel der Checks-Datei, hier unabhängig aus den Punkten gerechnet.
const CASES: { form: ScanFormation; fixture: string; iso: string; leg: string; ratio: number; price: (p: Record<string, { price: number }>) => number }[] = [
  { form: 'GAR', fixture: 'gar-buy-h4-01', iso: '2025-11-17T04:00', leg: 'AB', ratio: -GAR_PARAMS.dExtension, price: ({ A, B }) => B.price - GAR_PARAMS.dExtension * (A.price - B.price) },
  // BAT 2025-10-21T08:00 war nur „im Aufbau“, weil der Schluss über C (BAT-20, 1213-A3) den Trend drehte; jetzt ein späterer Aufbau ohne Bruch von C
  { form: 'BAT', fixture: 'bat-buy-h4-01', iso: '2025-12-11T20:00', leg: 'XA', ratio: BAT_PARAMS.dLevel, price: ({ X, A }) => A.price + BAT_PARAMS.dLevel * (X.price - A.price) },
  { form: 'CRB', fixture: 'crb-buy-h4-01', iso: '2025-11-13T04:00', leg: 'XA', ratio: 1 + CRB_PARAMS.dExtension, price: ({ X, A }) => A.price + (1 + CRB_PARAMS.dExtension) * (X.price - A.price) },
  { form: 'CYP', fixture: 'cyp-bad-h4-01', iso: '2025-11-26T00:00', leg: 'XC', ratio: CYP_PARAMS.dLevel, price: ({ X, C }) => C.price + CYP_PARAMS.dLevel * (X.price - C.price) },
];

test.describe('FRM-49 Giriş seviyesi tek kaynak (D oku 1201-A1)', () => {
  for (const k of CASES) {
    frm(`${k.form}: beklenen D ve giriş seviyesi = ${k.leg} ${k.ratio}`, () => {
      const { candidate, last, symbol } = candidateAt(k.form as keyof typeof ANALYZE, k.fixture, k.iso);
      expect(candidate.verdict).toBe('forming');
      const want = k.price(candidate.points as never);
      expect(entryLevelOf(candidate, k.form)?.price).toBeCloseTo(want, 6);
      expect(expectedD(candidate, k.form, { time: last.time, step: H4 })?.price).toBeCloseTo(want, 6);
      // D oku modeli: seviye çizgisi ve etiket aynı fiyatta (Crab'ta bugün model null)
      const pip = pipOf(symbol);
      const model = layoutDArrow({
        candidate, form: k.form, width: 2000, lastBar: { time: last.time, close: last.close }, barSec: H4, pip,
        x: (t) => ((t - last.time) / H4) * 8, y: (p) => 300 - (p - last.close) * (50 / pip),
        text: (key, params) => translate('tr', key as never, params), fmt: (n) => String(Number(n.toFixed(5))),
        ratio: (n) => n.toFixed(3), pips: (n) => n.toFixed(1), ruleName: (id) => ruleText('tr', id) ?? id,
      });
      expect(model).not.toBeNull();
      expect(model!.level!.y).toBeCloseTo(300 - (want - last.close) * (50 / pip), 4);
      expect(model!.level!.label).toContain(`${k.leg} ${Number(k.ratio.toFixed(3))}`);
    });
  }
});
