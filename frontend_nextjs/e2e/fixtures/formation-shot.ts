/** FRM-93: Eingaben der Bildseite `/shot` aus den Formations-Fixtures: je Formation ein Treffer der echten Suche, Kerzen als Antwort von get_rates */
import { readdirSync, readFileSync } from 'node:fs';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { SCAN_FORMATIONS, scanFormations, type ScanFormation, type ScanHit } from '../../src/lib/formation/scan';
import type { ShotInput } from '../../src/lib/formation/shotPage';
import type { FormationBar } from '../../src/lib/formation/types';
import { harmonic, makeRun } from './formation-harmonic';
import { barsOf, H4 } from './formation-rows';

const DIR = 'e2e/fixtures/formation';

const inputOf = (symbol: string, bars: readonly FormationBar[], hit: ScanHit): ShotInput => {
  const col = (k: 'time' | 'open' | 'high' | 'low' | 'close') => bars.map((b) => b[k]);
  return JSON.parse(JSON.stringify({
    symbol, hit, at: bars[bars.length - 1].time + TIMEFRAME_SEC[hit.tf], theme: 'light', locale: 'tr',
    pages: [{ t: col('time'), o: col('open'), h: col('high'), l: col('low'), c: col('close'), missing: [], live_from: null, digits: null, point: null, db_full: false }],
  })) as ShotInput;
};

/** Je Formation der erste Treffer, bevorzugt gültig mit Handelsblock (Einstieg, Stop, Ziel im Bild) */
export function shotInputs(): Map<ScanFormation, ShotInput> {
  const best = new Map<ScanFormation, { score: number; input: ShotInput }>();
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) {
    const fx = parseFixture(JSON.parse(readFileSync(`${DIR}/${file}`, 'utf-8')));
    const tf = fx.timeframe as ScanHit['tf'];
    for (const share of [1, 0.8]) {
      const bars = fx.bars.slice(0, Math.floor((fx.bars.length - 1) * share) + 1);
      if (bars.length < 60) continue;
      const at = bars[bars.length - 1].time + TIMEFRAME_SEC[tf];
      const ctx = new FormationContext(fx.symbol, { [tf]: bars } as ContextInput, { trend: DEFAULT_TREND_SETTINGS });
      for (const hit of scanFormations(ctx, at)) {
        const c = hit.candidate;
        const score = (c.verdict === 'valid' ? 2 : 0) + (c.trade?.entry != null && c.trade.stop != null ? 1 : 0) + (c.verdict === 'invalid' ? -5 : 0);
        if (hit.tf !== tf || score <= (best.get(hit.form)?.score ?? -1)) continue;
        best.set(hit.form, { score, input: inputOf(fx.symbol, bars, hit) });
      }
    }
  }
  // Kein Fixture enthält eine Bat, welche die Suche zeigt: die synthetische Bat der Regeltests
  if (!best.has('BAT')) {
    const rows = harmonic([100, 130, 115, 120.8, 103.42]);
    best.set('BAT', { score: 0, input: inputOf('TEST', barsOf(rows, H4), { form: 'BAT', tf: 'H4', candidate: makeRun(checkBatCandidate)({ H4: rows }) }) });
  }
  return new Map(SCAN_FORMATIONS.flatMap((f) => { const b = best.get(f); return b ? [[f, b.input] as const] : []; }));
}
