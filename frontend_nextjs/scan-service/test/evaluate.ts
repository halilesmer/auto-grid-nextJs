/**
 * Test helper (FRM-81): the service command `evaluate` gives the same notices and memory as the browser's `compareAlarm`
 * (FormationScanRunner.tsx: effectiveRule -> evaluateAlarm with the arguments below). Exits with code 1 on the first difference.
 *   deno run --no-prompt --no-lock --config scan-service/test/deno.test.json --allow-read=. scan-service/test/evaluate.ts
 */
import { evaluate } from '../main.ts';
import { evaluateAlarm, type AlarmMemory } from '../../src/lib/formation/alarm.ts';
import { parsePersonal } from '../../src/lib/formation/alarmPersonal.ts';
import { parseRows } from '../../src/lib/formation/alarmRows.ts';
import { effectiveRule } from '../../src/lib/formation/alarmScope.ts';
import type { ScanHit } from '../../src/lib/formation/scan.ts';

const hit = (form: string, tf: string, verdict: string, points: string[], side = 'buy') =>
  ({ form, tf, candidate: { code: 'x', side, tf, verdict, checks: [], drawings: [], points: Object.fromEntries(points.map((p, i) => [p, { time: 1000 + i * 900, price: 1 + i }])) } }) as unknown as ScanHit;

// row mask: watch=1 valid=2 target=4 system=8 sound=16, bit 5..8 = M15,H1,H4,D1 OFF
const prefs = {
  formation_alarm: { active: true, events: { watch: false, valid: true, target: true }, forms: ['ABCD', 'BAT'], system: true, sound: false },
  formation_alarm_rows: { '1001': { fav: true, rows: { GBPUSD: 2 | 8, USDJPY: 4 | (1 << 5) } } },
};
const hitsByStep: ScanHit[][] = [
  [hit('ABCD', 'H1', 'forming', ['A', 'B', 'C'])],
  [hit('ABCD', 'H1', 'valid', ['A', 'B', 'C'])],
  [hit('ABCD', 'H1', 'valid', ['A', 'B', 'C', 'D']), hit('BAT', 'M15', 'valid', ['X', 'A', 'B', 'C'], 'sell'), hit('GAR', 'H4', 'valid', ['X', 'A', 'B', 'C', 'D'])],
  [hit('ABCD', 'H1', 'invalid', ['A', 'B', 'C']), hit('ABCD', 'D1', 'valid', ['A', 'B', 'C', 'D'])],
];

let failed = 0;
for (const [symbol, favorites] of [['EURUSD', ['EURUSD']], ['GBPUSD', ['EURUSD']], ['USDJPY', []], ['AUDUSD', []]] as const) {
  let memory: AlarmMemory | null = null;
  for (const [i, hits] of hitsByStep.entries()) {
    const got = evaluate({ accountId: '1001', symbol, prefs, favoriteSymbols: [...favorites], hits, memory });
    // the browser's path
    const personal = parsePersonal(prefs.formation_alarm);
    const rows = parseRows(prefs.formation_alarm_rows);
    const rule = effectiveRule(symbol, { accountId: '1001', own: rows.enabled, rules: rows.rules, favoritesEnabled: rows.favoritesEnabled.includes('1001'), favoriteSymbols: new Set(favorites), prefs: personal.prefs });
    const want = rule
      ? evaluateAlarm(symbol, hits, memory ?? {}, { events: rule.events, tfs: rule.tfs, forms: personal.prefs.forms, channels: { system: rule.system, sound: rule.sound, telegram: rule.telegram } }, memory === null)
      : null;
    const same = want ? got.ruled && JSON.stringify(got.notices) === JSON.stringify(want.notices) && JSON.stringify(got.memory) === JSON.stringify(want.memory) : !got.ruled && got.notices.length === 0;
    if (!same) {
      failed++;
      console.error(`DIFF ${symbol} step ${i}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
    }
    if (got.ruled) memory = got.memory as AlarmMemory;
    else if (memory === null) memory = null;
  }
}
console.log(JSON.stringify({ failed }));
Deno.exit(failed ? 1 : 0);
