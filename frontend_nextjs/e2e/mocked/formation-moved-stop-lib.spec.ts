/**
 * FRM-87: Hedef 1’den sonra stop girişe taşınır; grafikteki Stop çizgisi ve eksendeki Stop fiyatı da taşınan stopta olmalı.
 * Gartley, Bat, Butterfly, Crab, Cypher; gerçek tanıma kodu ve elle kurulu mumlar (formasyonların kendi test serileri), tarayıcısız.
 */
import { expect, test } from '@playwright/test';
import { tradeAxisLevels } from '../../src/lib/formation/axisLevels';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { checkButCandidate } from '../../src/lib/formation/butChecks';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { checkCypCandidate } from '../../src/lib/formation/cypChecks';
import { layoutDrawings } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS } from '../../src/lib/formation/entrySettings';
import { checkGarCandidate } from '../../src/lib/formation/garChecks';
import type { ScanFormation } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { atOf, harmonic, lowerRows, makeRun } from '../fixtures/formation-harmonic';
import { zig, type Row } from '../fixtures/formation-rows';

const GAR_BAT_LEGS = [18, 4, 4, 4];
const GAR_BAT_AT = { x: 2, a: 20, b: 24, c: 28, d: 32 };
/** Butterfly ve Crab: D’de RSI uçta, giriş dokunuşta (formasyonların kendi testlerindeki TOUCH serisi) */
const TOUCH_LEGS = [10, 30, 6, 40];
const CYP_LEGS = [10, 4, 14, 8];

const CASES: { form: ScanFormation; rows: Row[]; run: (rows: Row[]) => Candidate }[] = [
  { form: 'GAR', rows: zig([100, 130, 111.46, 122.92, 106.41], GAR_BAT_LEGS, 3), run: (rows) => makeRun(checkGarCandidate, GAR_BAT_AT)({ H4: rows }) },
  { form: 'BAT', rows: zig([100, 130, 115, 120.8, 103.42], GAR_BAT_LEGS, 3), run: (rows) => makeRun(checkBatCandidate, GAR_BAT_AT)({ H4: rows, H1: lowerRows(GAR_BAT_AT, 103.42, true) }) },
  { form: 'BUT', rows: harmonic([100, 130, 106, 120.16, 91.8], TOUCH_LEGS), run: (rows) => makeRun(checkButCandidate, atOf(TOUCH_LEGS))({ H4: rows }) },
  { form: 'CRB', rows: harmonic([100, 130, 112, 123.68, 81.4], TOUCH_LEGS), run: (rows) => makeRun(checkCrbCandidate, atOf(TOUCH_LEGS))({ H4: rows }) },
  { form: 'CYP', rows: harmonic([100, 130, 115, 139, 108.35], CYP_LEGS), run: (rows) => makeRun(checkCypCandidate, atOf(CYP_LEGS))({ H4: rows }) },
];

const Y = (price: number) => 1000 - price * 5;

for (const c of CASES) {
  test(`${c.form}: Hedef 1’den sonra Stop çizgisi ve eksendeki fiyat taşınan stopta`, { tag: '@FRM-87' }, () => {
    const before = c.run(c.rows).trade!;
    expect(before.status?.kind, 'açık işlem').toBe('open');
    const entry = before.entry!;
    const tp1 = before.tp1!;
    // Hedef 1’e dokunan, girişin üstünde kapanan ve yeni dip yapmayan mum
    const rows: Row[] = [...c.rows, [entry + 0.5, tp1 + 0.4, entry + 0.2, tp1 + 0.2]];
    const candidate = c.run(rows);
    const status = candidate.trade!.status!;
    expect(status.kind, 'Hedef 1 doldu').toBe('tp1');
    expect(status.stopNow, 'stop girişte').toBeCloseTo(candidate.trade!.entry!, 6);

    const axis = tradeAxisLevels(candidate).find((l) => l.kind === 'stop')?.price;
    expect.soft(axis, 'eksendeki Stop').toBeCloseTo(status.stopNow, 6);

    const lastBar = { time: (rows.length - 1) * 14400, close: rows[rows.length - 1][3] };
    const prims = layoutDrawings({
      candidate, form: c.form, width: 900, lastBar, barSec: 14400,
      x: (t) => 800 - ((lastBar.time - t) / 14400) * 6, y: Y, yRsi: (v) => 100 - v,
      text: (k) => k, fmt: String, opts: DEFAULT_ENTRY_SETTINGS,
    }).flatMap((g) => g.prims);
    const stopLines = prims.flatMap((p) => (p.kind === 'line' && p.role === 'stop' ? [p.y1] : []));
    expect.soft(stopLines.length, 'Stop çizgisi var').toBeGreaterThan(0);
    for (const y of stopLines) expect.soft(y, 'Stop çizgisi').toBeCloseTo(Y(status.stopNow), 6);
  });
}
