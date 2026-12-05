/**
 * Der angehaltene Trendlauf (`TrendRun`, 1124-C1) ändert kein Ergebnis: sein Stand nach n Kerzen ist tief gleich `buildTrend` über die ersten n Kerzen,
 * für jede Fixture, jede Regel des Trendzugs und jede Länge, auch wenn der Lauf danach schon weitergelaufen ist (ein späterer Schritt ändert keinen
 * früheren Stand). Der Lauf über die ganze Reihe gleicht `buildTrend`. `trendOf` (reasons.ts) liefert für eine Ansicht dasselbe wie `formationTrend`.
 * Das Band (`TrendTape`, 1205-A2) gibt für jede Kerzenzahl dasselbe, auch in gemischter Reihenfolge angefragt (FRM-58).
 * FRM-18 Suche der Seite /formasyon
 */
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { wave } from '../../src/lib/formation/indicators';
import { DEFAULT_TREND_SETTINGS, TREND_RULES } from '../../src/lib/formation/params';
import { buildEnv, shareEnv } from '../../src/lib/formation/reasons';
import type { ContextTimeframe } from '../../src/lib/formation/params';
import { buildTrend, TrendRun, TrendTape, type TrendModel } from '../../src/lib/formation/trd';
import { formationTrend } from '../../src/lib/formation/trdFormation';

const FX = 'e2e/fixtures/formation';
/** Reihenfolge der Lebensdauer-Einträge gegen die Wendepunkte: die Einträge zeigen auf dieselben Wendepunkte wie die Liste */
const spanIdent = (m: TrendModel) => m.spans.map((x) => m.pivots.indexOf(x.pivot)).join(',');

for (const file of readdirSync(FX).filter((f) => f.endsWith('.json')).sort()) {
  test(`TrendRun: jeder Stand = buildTrend über die ersten n Kerzen: ${file}`, { tag: '@FRM-18' }, () => {
    const fx = parseFixture(JSON.parse(readFileSync(`${FX}/${file}`, 'utf-8')));
    const { bars } = fx;
    const ftf = fx.timeframe as ContextTimeframe;
    const w = wave(bars);
    for (const rule of TREND_RULES) {
      const opt = { ...DEFAULT_TREND_SETTINGS, rule };
      const run = new TrendRun(ftf, bars, w, opt);
      const snaps: [number, TrendModel][] = [];
      for (let n = 1; n <= bars.length; n += n < bars.length - 3 ? 3 : 1) {
        run.advanceTo(n);
        snaps.push([n, run.snapshot()]);
      }
      // erst nach dem ganzen Lauf vergleichen: ein späterer Schritt darf keinen früheren Stand ändern
      for (const [n, got] of snaps) {
        const want = buildTrend(ftf, bars.slice(0, n), w.slice(0, n), opt);
        expect(isDeepStrictEqual(got, want), `${rule} n=${n}`).toBe(true);
        expect(spanIdent(got), `${rule} n=${n} Einträge`).toBe(spanIdent(want));
      }
      expect(isDeepStrictEqual(run.model, buildTrend(ftf, bars, w, opt)), `${rule} ganze Reihe`).toBe(true);
    }
  });

  test(`TrendTape (1205-A2): jedes Bild = buildTrend über die ersten n Kerzen, in gemischter Reihenfolge angefragt: ${file}`, { tag: ['@FRM-18', '@FRM-58'] }, () => {
    const fx = parseFixture(JSON.parse(readFileSync(`${FX}/${file}`, 'utf-8')));
    const { bars } = fx;
    const ftf = fx.timeframe as ContextTimeframe;
    const w = wave(bars);
    const L = bars.length;
    // gemischt: Mitte, Ende, Anfang, dann rückwärts und vorwärts verschränkt (das Band läuft nur vorwärts, Bilder davor werden gelesen)
    const order = [Math.floor(L / 2), L, 1, ...Array.from({ length: L }, (_, i) => (i % 2 === 0 ? L - i : i))].filter((n) => n >= 1 && n <= L);
    for (const rule of TREND_RULES) {
      const opt = { ...DEFAULT_TREND_SETTINGS, rule };
      const tape = new TrendTape(ftf, bars, w, opt, false);
      const got = new Map<number, { m: TrendModel; dir: TrendModel['dir'] }>();
      for (const n of order) if (!got.has(n)) got.set(n, { m: tape.snapshot(n), dir: tape.dirAt(n) });
      // erst nach allen Anfragen vergleichen: ein späterer Schritt darf kein früheres Bild ändern
      for (const [n, { m, dir }] of got) {
        const want = buildTrend(ftf, bars.slice(0, n), w.slice(0, n), opt);
        expect(isDeepStrictEqual(m, want), `${rule} n=${n}`).toBe(true);
        expect(spanIdent(m), `${rule} n=${n} Einträge`).toBe(spanIdent(want));
        expect(dir, `${rule} n=${n} Richtung`).toBe(want.dir);
      }
      expect(() => tape.snapshot(L + 1)).toThrow(RangeError);
    }
  });

  test(`Trend der Umgebung = formationTrend, auch aus dem Lauf der früheren Kerzen: ${file}`, { tag: '@FRM-18' }, () => {
    const fx = parseFixture(JSON.parse(readFileSync(`${FX}/${file}`, 'utf-8')));
    const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: fx.bars } as ContextInput);
    const dur = TIMEFRAME_SEC[fx.timeframe as keyof typeof TIMEFRAME_SEC];
    const tf = ctx.timeframes()[0];
    shareEnv(ctx, () => {
      // steigend, dann absteigend: der zweite Weg fragt eine Länge vor dem Stand des Laufs an (neuer Lauf), das Ergebnis bleibt gleich
      const idxs = fx.bars.map((_, i) => i).filter((i) => i >= 20 && i % 7 === 0);
      for (const i of [...idxs, ...[...idxs].reverse()]) {
        const t = fx.bars[i].time + dur;
        const env = buildEnv(ctx, t, tf)!;
        const view = ctx.view(tf, t)!;
        expect(isDeepStrictEqual(env.trends.get(tf), formationTrend(view)), `Kerze ${i}`).toBe(true);
      }
    });
  });
}
