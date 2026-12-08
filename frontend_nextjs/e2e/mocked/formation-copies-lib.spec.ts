/**
 * Kopyalar tek kaynakta (FRM-61, 1203-P1.16): kural sürümleri yüzünden kopyalanan fonksiyonlar kaldırıldı, her çağrı tek kaynağı okur. Bu test eski kopyaları
 * (aşağıda donmuş hâlleriyle, kaldırılmadan önceki metinleriyle) yeni tek kaynakla her girişte karşılaştırır:
 * - trend yönü: `trendDirAt.ts` ve `oboChecks.ts` içindeki kopya (seri başına bir `TrendRun`) ↔ `formationTrendDir` (şerit, `TrendTape`);
 * - `f2618Base.ts` `startAt` ↔ `f2618.ts` `startOf` (artık ikisi de `startAt`);
 * - `cdtBase.ts` `extremeAfter`, `correctionLow`, `impulseStart` ↔ `cdt.ts`; `pairsAt` (spannen süzgeci) ↔ `pivotsAt` + `pairsOf`;
 * - `f2618Base.ts` `cdtFormStates` (CDT-01…06) ↔ `cdtBase.ts` `cdtFormStates` (CDT'nin `evaluate`'i de onu okur).
 * Girişler: bütün formasyon fixture'ları, iki trend ayarı (sayfa varsayılanı ve fixture ayarı), kural B'nin sırasıyla geriye doğru kapanışlar.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { cdtCore, correctionLow, depthOf, extremeAfter, flag, impulseStart, previousPivotOfSide, shapeOn, type CdtPoint, type CdtShape } from '../../src/lib/formation/cdt';
import { cdtFormStates, pairsAt, pivotsAt } from '../../src/lib/formation/cdtBase';
import { FormationContext, type ContextInput, type TimeframeView } from '../../src/lib/formation/context';
import { startAt, startOf } from '../../src/lib/formation/f2618';
import { parseFixture } from '../../src/lib/formation/fixture';
import { closesBeyond, otherSide, probeFractal, wickEnd, type ZoneSide } from '../../src/lib/formation/frz';
import { CDT_PARAMS, DEFAULT_TREND_SETTINGS, FRZ_PARAMS, type ContextTimeframe, type TrendSettings } from '../../src/lib/formation/params';
import { buildEnvWithoutZones, shareEnv, type Env } from '../../src/lib/formation/reasons';
import { TrendRun, type Pivot, type TrendModel } from '../../src/lib/formation/trd';
import { formationTrendDir } from '../../src/lib/formation/trdFormation';
import type { CheckState, FormationBar } from '../../src/lib/formation/types';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

type Bars = readonly FormationBar[];
type Dir = ReturnType<typeof formationTrendDir>;

// ---- eski kopyalar, kaldırılmadan önceki metin (2bf8ba93) ----

/** `trendDirAt.ts` / `oboChecks.ts` `trendDirAt` */
interface DirRun { run: TrendRun; length: number; dirs: Dir[] }
const oldDirs = new WeakMap<object, WeakMap<FormationBar, DirRun>>();
function oldTrendDirAt(view: TimeframeView, idx: number): Dir {
  const first = view.bars[0];
  if (!first || idx >= view.bars.length) return formationTrendDir(view, idx);
  let byFirst = oldDirs.get(view.trend);
  if (!byFirst) oldDirs.set(view.trend, (byFirst = new WeakMap()));
  let cur = byFirst.get(first);
  if (!cur || (idx >= cur.length && idx >= cur.dirs.length)) {
    const tf = ({ W1: 'D1', M5: 'M15' } as const)[view.tf as 'W1' | 'M5'] ?? (view.tf as 'D1' | 'H4' | 'H1' | 'M15');
    const dirs = cur ? cur.dirs : [];
    byFirst.set(first, (cur = { run: new TrendRun(tf, view.bars, view.wave, view.trend), length: view.bars.length, dirs }));
    cur.dirs = [];
    for (const d of dirs) cur.dirs.push(d);
    cur.run.advanceTo(0);
  }
  while (cur.dirs.length <= idx) {
    const n = cur.dirs.length;
    if (cur.run.position <= n) cur.run.advanceTo(n + 1);
    cur.dirs.push(cur.run.model.dir);
  }
  return cur.dirs[idx];
}

/** `f2618Base.ts` `startAt` */
function oldStartAt(pivots: readonly Pivot[], s: Pick<CdtShape, 'es' | 'cs'>, h2: CdtPoint, i: CdtPoint): CdtPoint {
  const at = pivots.findIndex((p) => p.idx === i.idx && p.side === s.cs);
  const prev = at > 0 ? pivots[at - 1] : undefined;
  return prev && prev.side === s.es && prev.idx >= h2.idx ? { idx: prev.idx, price: prev.price } : h2;
}

/** `cdtBase.ts` `extremeAfter` */
function oldExtremeAfter(bars: Bars, from: number, es: ZoneSide): CdtPoint | null {
  let best: CdtPoint | null = null;
  for (let k = from + 1; k < bars.length; k++) {
    const price = wickEnd(bars[k], es);
    if (best === null || outwardOf(es, price) > outwardOf(es, best.price)) best = { idx: k, price };
  }
  return best;
}
const outwardOf = (side: ZoneSide, price: number): number => (side === 'resistance' ? price : -price);

/** `cdtBase.ts` `correctionLow` */
function oldCorrectionLow(bars: Bars, first: CdtPoint, h2: CdtPoint | null | undefined, cs: ZoneSide): CdtPoint {
  let n = first;
  if (!h2) return n;
  for (let k = first.idx + 1; k < h2.idx; k++) {
    const price = wickEnd(bars[k], cs);
    if (outwardOf(cs, price) > outwardOf(cs, n.price)) n = { idx: k, price };
  }
  return n;
}

/** `cdtBase.ts` `impulseStart` */
function oldImpulseStart(env: Env, tf: Env['tf'], es: ZoneSide, h1: CdtPoint): number | null {
  const leg = env.fibs.get(tf)?.legs.find((l) => l.end.idx === h1.idx);
  if (leg) return leg.start.price;
  const before = [...(env.trends.get(tf)?.pivots ?? [])].reverse().find((p) => p.idx < h1.idx && p.side !== es);
  return before ? before.price : null;
}

/** `cdtBase.ts` `pairsAt` mit `pairsOf` */
function oldPairsAt(trend: Pick<TrendModel, 'spans'> | undefined, k: number): { h1: CdtPoint; first: CdtPoint; es: ZoneSide }[] {
  const pivots = (trend?.spans ?? [])
    .filter((sp) => sp.from <= k && k < sp.to)
    .map((sp) => sp.pivot)
    .sort((a, b) => a.idx - b.idx);
  const pt = (p: Pivot): CdtPoint => ({ idx: p.idx, price: p.price });
  const out: { h1: CdtPoint; first: CdtPoint; es: ZoneSide }[] = [];
  for (let i = pivots.length - 2; i >= Math.max(0, pivots.length - 1 - CDT_PARAMS.lookbackPivots); i--) out.push({ h1: pt(pivots[i]), first: pt(pivots[i + 1]), es: pivots[i].side });
  return out;
}

/** `f2618Base.ts` `cdtFormStates` */
function oldCdtFormStates(env: Env, tf: Env['tf'], s: CdtShape): CheckState[] {
  const view = env.views.get(tf)!;
  const { bars } = view;
  const N = FRZ_PARAMS.neighbors;
  const { es, cs, h1, n, h2, zone } = s;
  const fractalDone = (idx: number, side: ZoneSide) => {
    const probe = probeFractal(bars, idx, side);
    return probe.leftBars === N && probe.rightBars === N && probe.beyond === 0;
  };
  const out: CheckState[] = [];
  out.push(flag(fractalDone(h1.idx, es) && h1.price === wickEnd(bars[h1.idx], es)));
  const prev = previousPivotOfSide(env, tf, es, h1.idx);
  if (prev === null) out.push('unmeasurable');
  else {
    let closed = false;
    for (let k = prev.idx + 1; k <= h1.idx; k++) if (closesBeyond(bars[k], prev.price, es)) closed = true;
    out.push(flag(closed));
  }
  out.push(flag(fractalDone(n.idx, cs) && n.price === wickEnd(bars[n.idx], cs)));
  const depth = depthOf(env, tf, es, h1, n.price);
  out.push(depth === null ? 'unmeasurable' : flag(depth >= CDT_PARAMS.minCorrection));
  const core = cdtCore(env, tf, es, h1, h2, zone, (idx) => oldTrendDirAt(view, idx));
  out.push(core.c05, core.c06);
  return out;
}

// ---- karşılaştırma ----

const FX = 'e2e/fixtures/formation';
const TRENDS: [string, TrendSettings][] = [
  ['Seite', DEFAULT_TREND_SETTINGS],
  ['Fixture', FIXTURE_TREND],
];
const pt = (p: Pivot | CdtPoint): CdtPoint => ({ idx: p.idx, price: p.price });

for (const file of readdirSync(FX).filter((f) => f.endsWith('.json')).sort()) {
  test(`Kopyalar = tek kaynak, her girişte: ${file}`, { tag: '@FRM-61' }, () => {
    const fx = parseFixture(JSON.parse(readFileSync(`${FX}/${file}`, 'utf-8')));
    const tf = fx.timeframe as ContextTimeframe;
    const dur = TIMEFRAME_SEC[tf];
    let compared = 0;
    /** Abweichungen (Eingabe, neu, alt); Vergleich ohne `expect` je Eingabe (zehntausende Eingaben) */
    const diffs: string[] = [];
    const same = (got: unknown, want: unknown, label: string) => {
      if (!isDeepStrictEqual(got, want) && diffs.length < 20) diffs.push(`${label}: neu ${JSON.stringify(got)} alt ${JSON.stringify(want)}`);
    };
    for (const [trendName, trend] of TRENDS) {
      const ctx = new FormationContext(fx.symbol, { [tf]: fx.bars } as ContextInput, { trend });
      const full = ctx.series(tf)!;
      const n = full.bars.length;
      // kural B'nin sırası: son kapanıştan geriye, ~60 kapanış (trend yönü: her görünümün her mumu)
      const step = Math.max(2, Math.floor(n / 60));
      const ends = full.bars.map((_, i) => i).filter((i) => i >= 12 && ((n - 1 - i) % step === 0)).reverse();
      shareEnv(ctx, () => {
        for (const e of ends) {
          const t = full.bars[e].time + dur;
          const view = ctx.view(tf, t)!;
          const at = `${trendName} Kerze ${e}`;
          // trend yönü: görünümün her mumu ve uzunluğu (uzunluk: eski kopyanın yedek yolu)
          for (let idx = 0; idx <= view.bars.length; idx++) same(formationTrendDir(view, idx), oldTrendDirAt(view, idx), `${at} Richtung ${idx}`);
          compared += view.bars.length + 1;
          const env = buildEnvWithoutZones(ctx, t, tf);
          if (!env) continue;
          const bars = env.views.get(tf)!.bars;
          const trendModel = env.trends.get(tf)!;
          const pivots = trendModel.pivots;
          // cdtBase kopyaları: her pivottan ve her üçüncü mumdan, iki yön
          const froms = [...new Set([...pivots.map((p) => p.idx), ...bars.map((_, k) => k).filter((k) => k % 3 === 0)])];
          for (const es of ['resistance', 'support'] as const) {
            for (const from of froms) same(extremeAfter(bars, from, es), oldExtremeAfter(bars, from, es), `${at} extremeAfter ${from} ${es}`);
            for (const p of pivots) {
              same(impulseStart(env, tf, es, pt(p)), oldImpulseStart(env, tf, es, pt(p)), `${at} impulseStart ${p.idx} ${es}`);
              for (const h2 of [null, oldExtremeAfter(bars, p.idx, otherSide(es)), ...pivots.filter((q) => q.idx > p.idx).slice(0, 4).map(pt)]) {
                same(correctionLow(bars, pt(p), h2, es), oldCorrectionLow(bars, pt(p), h2, es), `${at} correctionLow ${p.idx} ${h2?.idx} ${es}`);
              }
            }
            compared += 2 * froms.length + 6 * pivots.length;
          }
          // Paare zu früheren Kerzen aus den Spannen
          for (let k = 0; k < bars.length; k++) {
            same(pairsAt(trendModel, k), oldPairsAt(trendModel, k), `${at} pairsAt ${k}`);
            compared++;
          }
          const pivAt = new Map<number, Pivot[]>();
          // Formen der heutigen Paare: CDT-01…06 und der Beginn des Impulses zu jedem späteren Extrem
          for (let i = pivots.length - 2; i >= Math.max(0, pivots.length - 1 - CDT_PARAMS.lookbackPivots); i--) {
            const es = pivots[i].side;
            const shape = shapeOn(bars, tf, { h1: pt(pivots[i]), n: oldCorrectionLow(bars, pt(pivots[i + 1]), oldExtremeAfter(bars, pivots[i + 1].idx, es), otherSide(es)) }, es);
            const got = cdtFormStates(env, tf, shape);
            same(got.states, oldCdtFormStates(env, tf, shape), `${at} cdtFormStates H1 ${pivots[i].idx}`);
            same(got.depth, depthOf(env, tf, es, shape.h1, shape.n.price), `${at} Tiefe H1 ${pivots[i].idx}`);
            const h2 = shape.h2;
            if (!h2) continue;
            const ends2 = [...pivots.filter((q) => q.idx > h2.idx && q.side === shape.cs).map(pt), ...bars.map((b, k) => ({ idx: k, price: wickEnd(b, shape.cs) })).filter((q) => q.idx > h2.idx)];
            for (const iPt of ends2) {
              same(startOf(env, tf, shape, h2, iPt), oldStartAt(pivots, shape, h2, iPt), `${at} startOf I ${iPt.idx}`);
              for (const k of [h2.idx, iPt.idx, bars.length - 1]) {
                let piv = pivAt.get(k);
                if (!piv) pivAt.set(k, (piv = pivotsAt(trendModel, k)));
                same(startAt(piv, shape, h2, iPt), oldStartAt(piv, shape, h2, iPt), `${at} startAt k ${k}`);
              }
            }
            compared += 2 + 4 * ends2.length;
          }
        }
      });
    }
    expect(diffs, 'Abweichungen neu ↔ alt').toEqual([]);
    expect(compared, 'verglichene Eingaben').toBeGreaterThan(100);
  });
}
