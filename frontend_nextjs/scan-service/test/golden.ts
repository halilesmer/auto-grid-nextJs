/**
 * Test helper (FRM-80): the same scans as e2e/mocked/formation-scan-golden-lib.spec.ts (`scansOf`), run in Deno.
 * Prints one JSON object { "<fixture>@<share>[#default]": "<hash>" }; worker_python/tests/test_scan_service_golden.py
 * compares it with e2e/fixtures/formation-scan-golden.json. Run with:
 *   deno run --no-prompt --no-lock --config scan-service/test/deno.test.json --allow-read=. scan-service/test/golden.ts
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles.ts';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context.ts';
import { parseFixture } from '../../src/lib/formation/fixture.ts';
import { scanFormations } from '../../src/lib/formation/scan.ts';
import { noteIdCheck } from '../../src/lib/formation/shownTrade.ts';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params.ts';
import { named, trendOf } from '../../e2e/fixtures/formation-trend.ts';

noteIdCheck.on = true;
const DIR = 'e2e/fixtures/formation';
const hashOf = (hits: unknown) => createHash('sha256').update(JSON.stringify(hits)).digest('hex').slice(0, 16);

const only = Deno.args[0];
const names = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort().filter((n) => !only || n.startsWith(only));
const out: Record<string, string> = {};
for (const name of names) {
  const fx = named(`${DIR}/${name}.json`, parseFixture(JSON.parse(readFileSync(`${DIR}/${name}.json`, 'utf-8'))));
  const tf = fx.timeframe as keyof typeof TIMEFRAME_SEC;
  for (const share of [1, 0.8, 0.6, 0.4]) {
    const i = Math.floor((fx.bars.length - 1) * share);
    if (i < 60) continue;
    const t = fx.bars[i].time + TIMEFRAME_SEC[tf];
    const bars = fx.bars.slice(0, i + 1);
    const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: bars } as ContextInput, { trend: trendOf(fx.bars) });
    out[`${name}@${share}`] = hashOf(scanFormations(ctx, t));
    const dctx = new FormationContext(fx.symbol, { [fx.timeframe]: bars } as ContextInput, { trend: DEFAULT_TREND_SETTINGS });
    out[`${name}@${share}#default`] = hashOf(scanFormations(dctx, t));
  }
}
console.log(JSON.stringify(out));
