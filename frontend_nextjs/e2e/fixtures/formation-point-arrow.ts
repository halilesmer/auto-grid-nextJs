/**
 * Fälle des Abstandspfeils der Formationen ohne D (FRM-49, 1208-A3): je eine echte Fixture-Reihe zu einem Schluss, an dem die Formation im Aufbau auf ihren Einstieg wartet.
 */
import { readFileSync } from 'node:fs';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeCdt } from '../../src/lib/formation/cdtChecks';
import { analyzeLib } from '../../src/lib/formation/libChecks';
import { analyzeObo } from '../../src/lib/formation/oboChecks';
import { analyzeTdf } from '../../src/lib/formation/tdfChecks';
import { analyze2618 } from '../../src/lib/formation/f2618Checks';
import { FormationContext } from '../../src/lib/formation/context';
import { named, trendOf } from './formation-trend';

export const H4 = 14400;
export const ANALYZE = { CDT: analyzeCdt, LIB: analyzeLib, OBO: analyzeObo, TDF: analyzeTdf, '2618': analyze2618 } as const;
export type PointForm = keyof typeof ANALYZE;

export interface PointCase {
  name: string;
  form: PointForm;
  fixture: string;
  iso: string;
}

export const POINT_CASES = {
  f2618: { name: '2618', form: '2618', fixture: 'f2618-open-h4-01', iso: '2025-10-21T04:00' },
  lib: { name: 'Libra', form: 'LIB', fixture: 'lib-buy-h4-01', iso: '2025-10-23T16:00' },
  cdtRsi: { name: 'CDT vor der Berührung, RSI an H1', form: 'CDT', fixture: 'cdt-bottom-h4-01', iso: '2025-10-10T00:00' },
  cdtNoRsi: { name: 'CDT vor der Berührung, ohne RSI', form: 'CDT', fixture: 'cdt-top-h4-02', iso: '2025-10-17T16:00' },
  cdtWait: { name: 'CDT berührt, Einstieg wartet', form: 'CDT', fixture: 'cdt-top-h4-02', iso: '2025-10-22T12:00' },
  obo: { name: 'Kopf-Schulter', form: 'OBO', fixture: 'obo-sell-h4-01', iso: '2025-11-20T00:00' },
  tdf: { name: 'Trendfortsetzung', form: 'TDF', fixture: 'tdf-bad-h4-02', iso: '2025-11-03T04:00' },
  tdfOpen: { name: 'Trendfortsetzung, Form noch offen', form: 'TDF', fixture: 'tdf-bowl-h4-02', iso: '2025-12-18T04:00' },
} as const satisfies Record<string, PointCase>;

export const atIso = (iso: string) => Date.parse(`${iso}:00Z`) / 1000;

export function loadPointCase(c: PointCase) {
  const path = `e2e/fixtures/formation/${c.fixture}.json`;
  const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const t = atIso(c.iso);
  const ctx = new FormationContext(fixture.symbol, { H4: fixture.bars }, { trend: trendOf(fixture.bars) });
  const candidate = ANALYZE[c.form](ctx, t).find((a) => a.tf === 'H4')!.candidate;
  const closed = fixture.bars.filter((b) => b.time + H4 <= t);
  return { fixture, candidate, closed, last: closed[closed.length - 1], now: t };
}
