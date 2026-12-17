/**
 * 1214-A2.8.1 = A: ist das Risiko (Einstieg bis Stop) kleiner als der Spread der Einstiegskerze, öffnet der Handel nicht.
 * Die leichte Messung der Wahl (`tradeOnlyOf`) gibt dafür der Einstiegskerze ihren Spread mit, wie `openEntry` der vollen Messung.
 * Geprüft je Fixture: mit riesigem Spread auf der Einstiegskerze öffnet weder `tradeOnlyOf` noch `evaluate`; mit winzigem Spread öffnen beide wie ohne Spread.
 * FRM-18 Suche der Seite /formasyon
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { selectOrder } from '../../src/lib/formation/abcd';
import { entryEnvOf, evaluate, tradeOnlyOf } from '../../src/lib/formation/abcdChecks';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { buildEnv, shareEnv } from '../../src/lib/formation/reasons';
import { enteredTrade } from '../../src/lib/formation/shownTrade';
import { pipOf } from '../../src/lib/formation/xabcd';
import type { FormationBar } from '../../src/lib/formation/types';

const FX = 'e2e/fixtures/formation';

/** Wählt die Kerzen mit `spread` auf der Kerze `at` */
const withSpread = (bars: FormationBar[], at: number, spread: number): FormationBar[] => bars.map((b, i) => (i === at ? { ...b, spread } : b));

for (const file of readdirSync(FX).filter((f) => f.endsWith('.json')).sort()) {
  test(`Spread-Sperre in der leichten Messung wie in der vollen: ${file}`, { tag: '@FRM-18' }, () => {
    const fx = parseFixture(JSON.parse(readFileSync(`${FX}/${file}`, 'utf-8')));
    const pip = pipOf(fx.symbol);
    const dur = TIMEFRAME_SEC[fx.timeframe];
    const run = (bars: FormationBar[], i: number) => {
      const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: bars } as ContextInput);
      const tf = ctx.timeframes()[0];
      const out: { light: boolean; full: boolean; idx: number | undefined; risk: number }[] = [];
      shareEnv(ctx, () => {
        const env = buildEnv(ctx, fx.bars[i].time + dur, tf)!;
        const atEntry = entryEnvOf(ctx, tf, true);
        for (const p of selectOrder(env.trends.get(tf)!.pivots)) {
          const light = tradeOnlyOf(env, p, pip, atEntry);
          const full = evaluate(env, p, undefined, pip, atEntry);
          const t = light.trade;
          out.push({ light: enteredTrade(light), full: enteredTrade(full), idx: t?.entryIdx, risk: t && t.entry !== null && t.stop !== null ? Math.abs(t.entry - t.stop) : 0 });
        }
      });
      return out;
    };
    for (const share of [1, 0.8, 0.6, 0.4]) {
      const i = Math.floor((fx.bars.length - 1) * share);
      if (i < 60) continue;
      const base = run(fx.bars, i);
      base.forEach((b, k) => {
        if (!b.light || b.idx === undefined) return;
        const big = run(withSpread(fx.bars, b.idx, b.risk * 2), i)[k];
        expect(big.light, `${file}@${share} #${k}: leicht, Spread > Risiko`).toBe(false);
        expect(big.full, `${file}@${share} #${k}: voll, Spread > Risiko`).toBe(false);
        const small = run(withSpread(fx.bars, b.idx, b.risk / 2), i)[k];
        expect(small.light, `${file}@${share} #${k}: leicht, Spread < Risiko`).toBe(true);
        expect(small.full, `${file}@${share} #${k}: voll, Spread < Risiko`).toBe(true);
      });
    }
  });
}
