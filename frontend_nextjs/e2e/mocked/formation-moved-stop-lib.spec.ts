/**
 * FRM-87, 0102-A4: stop taşınınca (Hedef 1’den sonra girişe, Bat’te Engulf mumuyla) grafikte yeni stop kırmızı kesikli çizilir,
 * eskisi taşındığı muma kadar soluk bir iz olarak kalır (kırmızı boyama da); eksende yalnız güncel stop durur.
 * AB=CD, Gartley, Bat, Butterfly, Crab, Cypher; gerçek tanıma kodu ve elle kurulu mumlar, tarayıcısız.
 */
import { expect, test } from '@playwright/test';
import { checkAbcdCandidate } from '../../src/lib/formation/abcdChecks';
import { tradeAxisLevels } from '../../src/lib/formation/axisLevels';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { checkButCandidate } from '../../src/lib/formation/butChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { checkCypCandidate } from '../../src/lib/formation/cypChecks';
import { layoutDrawings, type Prim } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS } from '../../src/lib/formation/entrySettings';
import { checkGarCandidate } from '../../src/lib/formation/garChecks';
import type { ScanFormation } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { atOf, harmonic, lowerRows, makeRun, wick } from '../fixtures/formation-harmonic';
import { H4, barsOf, zig, type Row } from '../fixtures/formation-rows';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const GAR_BAT_LEGS = [18, 4, 4, 4];
const GAR_BAT_AT = { x: 2, a: 20, b: 24, c: 28, d: 32 };
/** Butterfly ve Crab: D’de RSI uçta, giriş dokunuşta (formasyonların kendi testlerindeki TOUCH serisi) */
const TOUCH_LEGS = [10, 30, 6, 40];
const CYP_LEGS = [10, 4, 14, 8];

/** AB=CD satış: A 100, B 130, C 114. Bu kısa seride giriş kuralı yok, o yüzden hüküm elle „geçerli“: burada sınanan işlemin çizimi */
const abcd = (rows: Row[]): Candidate => ({
  ...checkAbcdCandidate(new FormationContext('TEST', { H4: barsOf(rows, H4) }, { trend: FIXTURE_TREND }), Number.MAX_SAFE_INTEGER, {
    tf: 'H4', a: wick(rows, 2, false), b: wick(rows, 10, true), c: wick(rows, 18, false),
  }),
  verdict: 'valid',
});

const CASES: { form: ScanFormation; rows: Row[]; run: (rows: Row[]) => Candidate }[] = [
  { form: 'ABCD', rows: zig([100, 130, 114, 150], 8, 0), run: abcd },
  { form: 'GAR', rows: zig([100, 130, 111.46, 122.92, 106.41], GAR_BAT_LEGS, 3), run: (rows) => makeRun(checkGarCandidate, GAR_BAT_AT)({ H4: rows }) },
  { form: 'BAT', rows: zig([100, 130, 115, 120.8, 103.42], GAR_BAT_LEGS, 3), run: (rows) => makeRun(checkBatCandidate, GAR_BAT_AT)({ H4: rows, H1: lowerRows(GAR_BAT_AT, 103.42, true) }) },
  { form: 'BUT', rows: harmonic([100, 130, 106, 120.16, 91.8], TOUCH_LEGS), run: (rows) => makeRun(checkButCandidate, atOf(TOUCH_LEGS))({ H4: rows }) },
  { form: 'CRB', rows: harmonic([100, 130, 112, 123.68, 81.4], TOUCH_LEGS), run: (rows) => makeRun(checkCrbCandidate, atOf(TOUCH_LEGS))({ H4: rows }) },
  { form: 'CYP', rows: harmonic([100, 130, 115, 139, 108.35], CYP_LEGS), run: (rows) => makeRun(checkCypCandidate, atOf(CYP_LEGS))({ H4: rows }) },
];

const Y = (price: number) => 1000 - price * 5;
const WIDTH = 900;
const xOf = (lastTime: number) => (t: number) => 800 - ((lastTime - t) / H4) * 6;

type Line = Extract<Prim, { kind: 'line' }>;
type Rect = Extract<Prim, { kind: 'rect' }>;
type Text = Extract<Prim, { kind: 'text' }>;

/** Bir çizimin stop parçaları: çizgiler, kırmızı boyama, "Stop" yazıları ve çizim sırası */
function stopParts(candidate: Candidate, form: ScanFormation, rows: Row[]) {
  const lastBar = { time: (rows.length - 1) * H4, close: rows[rows.length - 1][3] };
  const x = xOf(lastBar.time);
  const prims = layoutDrawings({
    candidate, form, width: WIDTH, lastBar, barSec: H4, x, y: Y, yRsi: (v) => 100 - v,
    text: (k) => k, fmt: String, opts: DEFAULT_ENTRY_SETTINGS,
  }).flatMap((g) => g.prims);
  const lines = prims.filter((p): p is Line => p.kind === 'line');
  return {
    x,
    stops: lines.filter((p) => p.role === 'stop').sort((a, b) => a.x1 - b.x1),
    fills: prims.filter((p): p is Rect => p.kind === 'rect' && p.fillOnly === true && p.role === 'stop').sort((a, b) => a.x - b.x),
    names: prims.filter((p): p is Text => p.kind === 'text' && p.text === 'formation.draw.stop'),
    entryAt: prims.findIndex((p) => p.kind === 'line' && p.role === 'entry'),
    stopAt: prims.findIndex((p) => p.kind === 'line' && p.role === 'stop' && p.moved === true),
  };
}

for (const c of CASES) {
  test(`${c.form}: Hedef 1’den sonra Stop girişte kesikli, eskisi soluk iz`, { tag: '@FRM-87' }, () => {
    const first = c.run(c.rows);
    const before = first.trade!;
    expect(before.status?.kind, 'açık işlem').toBe('open');
    const entry = before.entry!;
    const stop = before.stop!;
    const side = entry > stop ? 1 : -1;

    // Taşınmadan önce: tek, düz stop çizgisi ve tam boyama
    const open = stopParts(first, c.form, c.rows);
    expect(open.stops.map((p) => [p.faded, p.moved])).toEqual([[undefined, undefined]]);
    expect(open.fills.map((p) => p.faded)).toEqual([undefined]);

    // Hedef 1’e dokunan, girişin kazanç tarafında kapanan ve yeni uç yapmayan mum
    const tp1 = before.tp1!;
    const rows: Row[] = [...c.rows, side > 0
      ? [entry + 0.5, tp1 + 0.4, entry + 0.2, tp1 + 0.2]
      : [entry - 0.5, entry - 0.2, tp1 - 0.4, tp1 - 0.2]];
    const candidate = c.run(rows);
    const status = candidate.trade!.status!;
    expect(status.kind, 'Hedef 1 doldu').toBe('tp1');
    expect(status.stopNow, 'stop girişte').toBeCloseTo(candidate.trade!.entry!, 6);

    expect(tradeAxisLevels(candidate).filter((l) => l.kind === 'stop').map((l) => l.price), 'eksendeki Stop').toEqual([status.stopNow]);

    const parts = stopParts(candidate, c.form, rows);
    const movedX = parts.x((rows.length - 1) * H4);
    expect(parts.stops.map((p) => [p.faded, p.moved]), 'iz + güncel').toEqual([[true, undefined], [undefined, true]]);
    const [past, now] = parts.stops;
    expect(past.y1, 'iz ilk stopta').toBeCloseTo(Y(stop), 6);
    expect(past.x2, 'iz Hedef 1 mumunda biter').toBeCloseTo(movedX, 6);
    expect(now.y1, 'güncel stop').toBeCloseTo(Y(status.stopNow), 6);
    expect([now.x1, now.x2]).toEqual([movedX, WIDTH - 6]);

    expect(parts.fills.map((p) => p.faded), 'yalnız soluk boyama').toEqual([true]);
    const [fill] = parts.fills;
    expect(fill.x + fill.w).toBeCloseTo(movedX, 6);
    expect([fill.y, fill.y + fill.h].sort((a, b) => a - b)).toEqual([Y(entry), Y(stop)].sort((a, b) => a - b).map((v) => expect.closeTo(v, 6)));

    expect(parts.names.map((p) => p.tag), 'tek "Stop" yazısı, güncel fiyatta').toEqual([status.stopNow]);
    expect(parts.stopAt, 'kesikli stop mavi giriş çizgisinin üstünde').toBeGreaterThan(parts.entryAt);
  });
}

test('BAT: Engulf stopu taşıyınca da aynı görünüm; ardından Hedef 1 iki iz bırakır', { tag: '@FRM-87' }, () => {
  /** C → D 5 mum: D'ye dokunuşta doğrudan giriş (SIG-38 beklemesi yok) */
  const at = { x: 2, a: 20, b: 24, c: 28, d: 33 };
  const upToD = zig([100, 130, 115, 120.8, 103.42], [18, 4, 4, 5], 3).slice(0, at.d + 1);
  const run = (rows: Row[]) => makeRun(checkBatCandidate, at)({ H4: rows });
  /** D’de hacimli alış Engulf’u: bölge 103–104 */
  const moved: Row[] = [...upToD, [104, 104.2, 103.5, 103.7], [103.7, 112, 103, 111]];
  const engulfTime = (moved.length - 1) * H4;

  const engulfed = run(moved);
  const trade = engulfed.trade!;
  expect(trade.status).toMatchObject({ kind: 'open', stopNow: 103, stopMovedBy: 'engulf' });
  expect(tradeAxisLevels(engulfed).find((l) => l.kind === 'stop')!.price).toBe(103);
  const one = stopParts(engulfed, 'BAT', moved);
  expect(one.stops.map((p) => [p.faded, p.moved, p.y1])).toEqual([[true, undefined, Y(trade.stop!)], [undefined, true, Y(103)]]);
  expect(one.stops[0].x2).toBeCloseTo(one.x(engulfTime), 6);
  expect(one.stops[1].noHit, 'Engulf stopu girişte değil: kendi menüsü durur').toBeUndefined();
  // Risk sürüyor (103 girişin altında): eski boyama soluk, güncel boyama tam
  expect(one.fills.map((p) => p.faded)).toEqual([true, undefined]);
  expect(one.fills[1].x).toBeCloseTo(one.x(engulfTime), 6);
  expect(one.names.map((p) => p.tag)).toEqual([103]);

  const rows: Row[] = [...moved, [111, 115, 110.9, 114]];
  const done = run(rows);
  expect(done.trade!.status).toMatchObject({ kind: 'tp1', stopNow: done.trade!.entry });
  const two = stopParts(done, 'BAT', rows);
  expect(two.stops.map((p) => [p.faded, p.moved, p.y1])).toEqual([
    [true, undefined, Y(trade.stop!)], [true, undefined, Y(103)], [undefined, true, Y(done.trade!.entry!)],
  ]);
  expect(two.stops[1].x1).toBeCloseTo(two.x(engulfTime), 6);
  expect(two.stops[1].x2).toBeCloseTo(two.x((rows.length - 1) * H4), 6);
  expect(two.fills.map((p) => p.faded)).toEqual([true, true]);
  expect(two.names.map((p) => p.tag)).toEqual([done.trade!.entry]);
});

test('engelli işlem („İşlem yok“): stop taşınmış çizilmez, kart gibi ilk stopta kalır', { tag: '@FRM-87' }, () => {
  const c = CASES.find((k) => k.form === 'GAR')!;
  const before = c.run(c.rows).trade!;
  const rows: Row[] = [...c.rows, [before.entry! + 0.5, before.tp1! + 0.4, before.entry! + 0.2, before.tp1! + 0.2]];
  const moved = c.run(rows);
  expect(moved.trade!.status!.kind).toBe('tp1');
  // 1214-A2.5.1: girişte geçersiz formasyon; durum nesnede kalır, kart onu yok sayar
  const blocked: Candidate = { ...moved, verdict: 'invalid', trade: { ...moved.trade!, blocked: { by: 'invalid' } } };
  const parts = stopParts(blocked, 'GAR', rows);
  expect(parts.stops.map((p) => [p.faded, p.moved, p.y1])).toEqual([[undefined, undefined, Y(before.stop!)]]);
  expect(parts.fills.map((p) => p.faded)).toEqual([undefined]);
});

test('girişe taşınan stop Giriş çizgisinin tıklama alanını kapatmaz; başka fiyattaki stopunki durur', { tag: '@FRM-87' }, () => {
  const c = CASES.find((k) => k.form === 'GAR')!;
  const before = c.run(c.rows).trade!;
  const rows: Row[] = [...c.rows, [before.entry! + 0.5, before.tp1! + 0.4, before.entry! + 0.2, before.tp1! + 0.2]];
  expect(stopParts(c.run(rows), 'GAR', rows).stops.map((p) => p.noHit)).toEqual([undefined, true]);
  const open = stopParts(c.run(c.rows), 'GAR', c.rows);
  expect(open.stops.map((p) => p.noHit)).toEqual([undefined]);
});
