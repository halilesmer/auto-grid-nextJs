/**
 * Gerçek mumlarda geçerli ve girilmiş tek Cypher örneği (`cyp-buy-h4-01`, EURUSD H4): giriş mumu 1765915200, stop ile bitiş 1765958400.
 * Günlük mumlar olmadan CYP-02 ölçülemez, işlem hiç geçerli olmaz; bu yüzden D1 aynı H4 mumlarından kurulur (gerçek bir D1 serisi yok).
 */
import { readFileSync } from 'node:fs';
import { parseFixture } from '../../src/lib/formation/fixture';
import type { TrendSettings } from '../../src/lib/formation/params';
import type { FormationBar } from '../../src/lib/formation/types';
import { named, trendOf } from './formation-trend';

/** UTC günlerine toplanmış mumlar; yarım kalan son gün atılır */
export const dailyOf = (bars: readonly FormationBar[]): FormationBar[] => {
  const out: FormationBar[] = [];
  for (const b of bars) {
    const day = Math.floor(b.time / 86400) * 86400;
    const last = out[out.length - 1];
    if (last && last.time === day) Object.assign(last, { high: Math.max(last.high, b.high), low: Math.min(last.low, b.low), close: b.close });
    else out.push({ time: day, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out.slice(0, -1);
};

export const CYPHER_ENTRY = 1_765_915_200;
export const CYPHER_END = 1_765_958_400;

export function cypherCase(): { symbol: string; bars: FormationBar[]; d1: FormationBar[]; trend: TrendSettings } {
  const path = 'e2e/fixtures/formation/cyp-buy-h4-01.json';
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const bars = fx.bars as FormationBar[];
  return { symbol: fx.symbol, bars, d1: dailyOf(bars), trend: trendOf(bars) };
}
