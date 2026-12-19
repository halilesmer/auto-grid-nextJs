/**
 * Scan service of the worker (FRM-80, plan 1219-A1). The worker starts this file in a Deno child process:
 * one JSON job per line on stdin, one JSON answer per line on stdout (`{id, ok, ...}`); a stack trace goes to stderr only.
 * The service runs the same TypeScript files as the browser (src/lib/formation, src/lib/analysis). It has no permission
 * except read access to the frontend folder (the worker starts it with `--allow-read=<frontend_nextjs>`).
 * When stdin closes (the worker is gone), the service exits.
 *
 * Commands:
 *   ping  -> { version, deno }
 *   plan  { symbol, serverNow, offsetSec } -> { requests: [{ tf, from, to }] }  (the windows the worker reads, MT5 seconds, per timeframe)
 *   scan  { symbol, to, trend?, rules?, pages: { [tf]: page[] } } -> { hits, gap, ms, at, digits }  (pages = answers of get_rates, in order)
 * Nothing here may import the browser API, `@/store/*`, `@/i18n` (index) or entryRuleSwitch.ts.
 */
import { ratesWindow, TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { mergePages, type RatesPage } from '@/lib/analysis/rateColumns';
import { CANDLE_TIMEFRAMES, DEFAULT_TREND_SETTINGS, type CandleTimeframe, type TrendSettings } from '@/lib/formation/params';
import type { FormationRules } from '@/lib/formation/rules';
import { formationRequests } from '@/lib/formation/requests';
import { scanFromCandles, type TfCandles } from '@/lib/formation/scanCandles';
import { brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';

/** Protocol version: the worker compares it with its own */
export const SERVICE_VERSION = 1;

type Job = { id?: unknown; cmd?: unknown } & Record<string, unknown>;

function need<T>(ok: boolean, what: string, value: T): T {
  if (!ok) throw new Error(`bad job: ${what}`);
  return value;
}

function plan(job: Job) {
  const symbol = need(typeof job.symbol === 'string', 'symbol', job.symbol as string);
  const serverNow = need(Number.isFinite(job.serverNow), 'serverNow', job.serverNow as number);
  const offsetSec = need(Number.isFinite(job.offsetSec), 'offsetSec', job.offsetSec as number);
  // Like the browser (FormationScanRunner): the end of the running broker day; the broker clock = real time + offset
  const to = dayStart(brokerToday(offsetSec, (serverNow - offsetSec) * 1000)) + DAY_SEC;
  const requests = formationRequests('', symbol, to);
  return {
    to,
    requests: CANDLE_TIMEFRAMES.map((tf) => {
      const r = requests[tf];
      const win = ratesWindow(r.from, r.to, TIMEFRAME_SEC[tf]);
      return { tf, from: win.from, to: win.to };
    }),
  };
}

function scan(job: Job) {
  const symbol = need(typeof job.symbol === 'string', 'symbol', job.symbol as string);
  const to = need(Number.isFinite(job.to), 'to', job.to as number);
  const pages = need(typeof job.pages === 'object' && job.pages !== null, 'pages', job.pages as Record<string, RatesPage[]>);
  const reads = {} as Record<CandleTimeframe, TfCandles>;
  for (const tf of CANDLE_TIMEFRAMES) {
    const list = need(Array.isArray(pages[tf]), `pages.${tf}`, pages[tf]);
    reads[tf] = mergePages(list, TIMEFRAME_SEC[tf]);
  }
  // Without `trend` the chart default (the setting of a user who never changed it)
  const trend = job.trend === undefined ? DEFAULT_TREND_SETTINGS : need(typeof job.trend === 'object' && job.trend !== null, 'trend', job.trend as TrendSettings);
  const started = performance.now();
  // The entry rule is always on for the service (the browser switch is for tests only)
  const out = scanFromCandles(symbol, reads, to, trend, job.rules as FormationRules | undefined, true);
  if (out.kind === 'empty') return { hits: [], gap: out.gap, ms: Math.round(performance.now() - started), at: null, digits: null };
  if (!out.res.ok) throw new Error(`formation scan failed for ${symbol}`);
  return { hits: out.res.hits, gap: out.gap, ms: Math.round(performance.now() - started), at: out.at, digits: out.digits };
}

function handle(job: Job): Record<string, unknown> {
  switch (job.cmd) {
    case 'ping':
      return { version: SERVICE_VERSION, deno: Deno.version.deno };
    case 'plan':
      return plan(job);
    case 'scan':
      return scan(job);
    default:
      throw new Error(`unknown command: ${String(job.cmd)}`);
  }
}

const encoder = new TextEncoder();
async function write(answer: Record<string, unknown>) {
  const bytes = encoder.encode(`${JSON.stringify(answer)}\n`);
  let done = 0;
  while (done < bytes.length) done += await Deno.stdout.write(bytes.subarray(done));
}

async function main() {
  const lines = Deno.stdin.readable.pipeThrough(new TextDecoderStream());
  let buffer = '';
  for await (const chunk of lines) {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let id: unknown = null;
      try {
        const job = JSON.parse(line) as Job;
        if (typeof job !== 'object' || job === null || Array.isArray(job)) throw new Error('bad job: not an object');
        id = job.id ?? null;
        await write({ id, ok: true, ...handle(job) });
      } catch (err) {
        console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
        await write({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
}

if (import.meta.main) await main();
