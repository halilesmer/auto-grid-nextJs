/**
 * Die schlanke Prüfung am Einstieg (`entryChecksAt`, 1126-A20.2.1.2: frühe Ausstiege, Zonen nur bei Bedarf, Trend aus dem Präfix) entscheidet über „ungültig“
 * wie die volle Messung mit Zonen (`evaluate`, `invalidBy` ohne ABCD-20) zum Schluss derselben Kerze. Geprüft für jedes Tripel der Wahl an den ersten
 * Kerzen ab Level 1, auf allen Formations-Fixtures (zwei Trendeinstellungen) und den langen XAUUSD- und EURUSD-Reihen. Nach dem Ende des Handels der
 * vollen Messung (D friert dort ein, 1124-A2.1) gilt der Vergleich nicht mehr.
 * FRM-18 Suche der Seite /formasyon
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { entryIdxOf, selectOrder, shapeOf } from '../../src/lib/formation/abcd';
import { entryChecksAt, entryEnvOf, evaluate } from '../../src/lib/formation/abcdChecks';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { buildEnv, buildEnvWithoutZones, shareEnv } from '../../src/lib/formation/reasons';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { pipOf } from '../../src/lib/formation/xabcd';
import type { FormationBar } from '../../src/lib/formation/types';

const FX = 'e2e/fixtures/formation';
const load = (name: string): FormationBar[] =>
  (JSON.parse(readFileSync(`e2e/fixtures/long-leg-${name}-h1.json`, 'utf-8')) as number[][]).map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
const cases: { name: string; ctx: FormationContext; bars: FormationBar[]; tf: 'H1' | 'H4' | 'D1' | 'M15'; shares: number[] }[] = [];
for (const file of readdirSync(FX).filter((f) => f.endsWith('.json')).sort()) {
  const fx = parseFixture(JSON.parse(readFileSync(`${FX}/${file}`, 'utf-8')));
  for (const trend of [undefined, DEFAULT_TREND_SETTINGS]) {
    const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: fx.bars } as ContextInput, trend ? { trend } : {});
    cases.push({ name: `${file}${trend ? '#default' : ''}`, ctx, bars: fx.bars, tf: fx.timeframe as never, shares: [1, 0.8, 0.6] });
  }
}
for (const sym of ['xauusd', 'eurusd']) {
  const bars = load(sym);
  cases.push({ name: `long-leg-${sym}`, ctx: new FormationContext(sym.toUpperCase(), { H1: { bars, missing: [] } }, { trend: DEFAULT_TREND_SETTINGS }), bars, tf: 'H1', shares: [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3] });
}
const STEPS = Number(process.env.EQ_STEPS ?? 6);
test('Einstiegsprüfung schlank = voll (invalidBy)', { tag: '@FRM-18' }, () => {
  let compared = 0;
  let invalid = 0;
  const diffs: string[] = [];
  for (const cs of cases) {
    const { ctx, bars, tf } = cs;
    const dur = TIMEFRAME_SEC[tf];
    const pip = pipOf(ctx.symbol);
    const seen = new Set<string>();
    for (const share of cs.shares) {
      const i = Math.floor((bars.length - 1) * share);
      if (i < 60) continue;
      shareEnv(ctx, () => {
        const env = buildEnv(ctx, bars[i].time + dur, tf)!;
        for (const p of selectOrder(env.trends.get(tf)!.pivots)) {
          const s = shapeOf(env.views.get(tf)!.bars, p);
          const k1 = entryIdxOf(env.views.get(tf)!.bars, s);
          if (k1 === null) continue;
          for (let k = k1; k <= Math.min(k1 + STEPS - 1, i); k++) {
            const id = `${bars[p.a.idx].time}|${bars[p.b.idx].time}|${bars[p.c.idx].time}|${k}`;
            if (seen.has(id)) continue;
            seen.add(id);
            const t = bars[k].time + dur;
            const E = buildEnv(ctx, t, tf)!;
            const ref = evaluate(E, p, undefined, pip, entryEnvOf(ctx, tf));
            const endIdx = ref.trade?.status?.endIdx;
            if (endIdx !== undefined && endIdx < k) continue;
            const refInv = (ref.invalidBy ?? []).filter((x) => x !== 'ABCD-20');
            const lean0 = entryChecksAt(buildEnvWithoutZones(ctx, t, tf)!, () => E, p, true);
            // 1216-A14.1.2: SIG-38 (ABCD-27) ist kein Ausschluss mehr, der Kandidat wartet; die übrigen Ausschlüsse dieser Kerze misst die Prüfung ohne die Sperre
            const lean = lean0.invalid === 'ABCD-27' ? { ...entryChecksAt(buildEnvWithoutZones(ctx, t, tf)!, () => E, p, true, undefined, true, true), s17: lean0.s17, s18: lean0.s18, s20: lean0.s20 } : lean0;
            const st = (x: string) => ref.checks.find((c) => c.id === x)!.state;
            const sameInv = refInv.length > 0 === (lean.invalid !== null);
            const same17 = lean.invalid !== null || st('ABCD-17') === lean.s17 && st('ABCD-18') === lean.s18;
            const same20 = lean.s20 === null || refInv.length > 0 || st('ABCD-20') === lean.s20;
            if (!sameInv || !same17 || !same20) diffs.push(`${cs.name}@${share} k=${k} k1=${k1} ref=${refInv.join(',')} lean=${lean.invalid} 17/18 ${st('ABCD-17')}/${st('ABCD-18')} vs ${lean.s17}/${lean.s18} 20 ${st('ABCD-20')} vs ${lean.s20}`);
            compared++;
            if (refInv.length) invalid++;
          }
        }
      });
    }
  }
  expect(compared).toBeGreaterThan(1000);
  expect(invalid).toBeGreaterThan(100);
  expect(diffs.slice(0, 10)).toEqual([]);
});
