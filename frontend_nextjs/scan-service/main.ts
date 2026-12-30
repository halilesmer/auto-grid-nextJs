/**
 * Scan service of the worker (FRM-80, plan 1219-A1). The worker starts this file in a Deno child process:
 * one JSON job per line on stdin, one JSON answer per line on stdout (`{id, ok, ...}`); a stack trace goes to stderr only.
 * The service runs the same TypeScript files as the browser (src/lib/formation, src/lib/analysis). It has no permission
 * except read access to the frontend folder (the worker starts it with `--allow-read=<frontend_nextjs>`).
 * When stdin closes (the worker is gone), the service exits.
 *
 * Commands:
 *   ping  -> { version, deno }
 *   plan  { symbol, serverNow, offsetSec } -> { requests: [{ tf, from, to, since }] }  (the windows the worker reads, MT5 seconds, per timeframe; missing candles before `since` do not change the search)
 *   prepare { trend?, rules? } -> { trend, rules, key }  (the raw user settings as the browser reads them: sanitized; key = trend fingerprint + rules suffix, FRM-81)
 *   evaluate { accountId, symbol, prefs: { formation_alarm?, formation_alarm_rows? }, favoriteSymbols, hits, memory } -> { ruled, notices, muted, places, memory }
 *     (FRM-81: the browser's `compareAlarm`; FRM-82: a notice gets `trade` {entry?, stop?, target?} from its hit; memory null = no remembered state = silent baseline; no row applies = ruled false, nothing changes)
 *     `enteredStops` (FRM-86): trade keys the user entered and watches with "İşlemdekiler" Stop; the stage "stop" of such a trade is not reported a second time; `muted` = the full notices that lost their "stop" this way, for the invited persons only (1229-A3.13.11)
 *   enteredPlan { prefs, accounts: [{ id, favorites, serverNow, offsetSec }], links: { [markKey]: accountId }, marks, orders? } -> { marks: [{ key, candidates: [{ accountId, rule, from, to }] }], orders: [{ key, accountIds }] }
 *     (FRM-86: which account, row and candles apply to each entered trade; which accounts watch each marked order, 1222-A6.2)
 *   orderFills { symbol, hits, orders } -> { orders: [{ key, trade | null, filledAt }] }  (1222-A6.2: marked orders in a scan result: filled, or waiting = trade null)
 *   enteredCheck { tf, serverNow, pages, items: [{ mark, seen, rule }] } -> { bars, settled, results: [{ key, seen, notice } | null] }  (FRM-86, `enteredAlarm.ts`)
 *   format { kind, locale, notice?, accountName?, brokerTime?, trade?, appUrl?, entryId?, state? } -> { text, button }  (FRM-82: Telegram text in the language of the user, `alarmTelegram.ts`; FRM-90: `code_invalid` | `not_linked` | `chat_taken` need only `locale`)
 *     FRM-95: `sender` marks the message of an invited person (no account name, button or link); kinds `invite_welcome`, `removed` {sender},
 *     `left` {senders, remaining}, `stop_choice` -> also {own, all} (button labels), `invite_invalid`, `invite_own`, `invite_already`, `guest_help`
 *     `state` (FRM-89, kind `linked`): { prefs, accounts: [{ id, favorites }], limit } = the products that go to the chat (`telegramReady.ts`)
 *   scan  { symbol, to, trend?, rules?, pages: { [tf]: page[] } } -> { hits, gap, ms, at, digits }  (pages = answers of get_rates, in order)
 * Nothing here may import the browser API, `@/store/*`, `@/i18n` (index) or entryRuleSwitch.ts.
 */
import { ratesWindow, TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { mergePages, type RatesPage } from '@/lib/analysis/rateColumns';
import { evaluateAlarm, hitKey, type AlarmMemory, type AlarmRule } from '@/lib/formation/alarm';
import { parsePersonal } from '@/lib/formation/alarmPersonal';
import { parseRows } from '@/lib/formation/alarmRows';
import { effectiveRule } from '@/lib/formation/alarmScope';
import { formatTelegram, withTrades, type TelegramJob } from '@/lib/formation/alarmTelegram';
import { candidatesOf, checkEntered, orderAccountsOf, orderStates, settled, type EnteredAccount, type EnteredSeen } from '@/lib/formation/enteredAlarm';
import { tradeKeyOf, type EnteredMark } from '@/lib/formation/enteredTrade';
import { rulesKeySuffix, sanitizeFormationRules } from '@/lib/formation/rules';
import type { ScanHit } from '@/lib/formation/scan';
import { sanitizeTrendSettings, trendFingerprint } from '@/lib/formation/trdPath';
import { CANDLE_TIMEFRAMES, DEFAULT_TREND_SETTINGS, type CandleTimeframe, type TrendSettings } from '@/lib/formation/params';
import type { FormationRules } from '@/lib/formation/rules';
import { formationRequests, historyStart } from '@/lib/formation/requests';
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
      return { tf, from: win.from, to: win.to, since: historyStart(tf, to) };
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

function prepare(job: Job) {
  const trend = sanitizeTrendSettings(job.trend);
  const rules = sanitizeFormationRules(job.rules);
  return { trend, rules, key: `${trendFingerprint(trend)}${rulesKeySuffix(rules)}` };
}

/** Same rule as `compareAlarm` in FormationScanRunner.tsx: the user's fields -> effective row -> `evaluateAlarm` */
export function evaluate(job: Job) {
  const accountId = need(typeof job.accountId === 'string', 'accountId', job.accountId as string);
  const symbol = need(typeof job.symbol === 'string', 'symbol', job.symbol as string);
  const hits = need(Array.isArray(job.hits), 'hits', job.hits as ScanHit[]);
  const favoriteSymbols = need(Array.isArray(job.favoriteSymbols), 'favoriteSymbols', job.favoriteSymbols as string[]);
  const raw = (typeof job.prefs === 'object' && job.prefs !== null ? job.prefs : {}) as Record<string, unknown>;
  const personal = parsePersonal(raw.formation_alarm);
  const rows = parseRows(raw.formation_alarm_rows);
  const rule = effectiveRule(symbol, {
    accountId,
    own: rows.enabled,
    rules: rows.rules,
    favoritesEnabled: rows.favoritesEnabled.includes(accountId),
    favoriteSymbols: new Set(favoriteSymbols),
    prefs: personal.prefs,
  });
  const known = (typeof job.memory === 'object' && job.memory !== null ? job.memory : undefined) as AlarmMemory | undefined;
  // No row applies for the product: nothing is compared, the remembered state stays
  if (!rule) return { ruled: false, notices: [], muted: [], memory: known ?? {} };
  const result = evaluateAlarm(symbol, hits, known ?? {}, { events: rule.events, tfs: rule.tfs, forms: personal.prefs.forms, channels: { system: rule.system, sound: rule.sound, telegram: rule.telegram } }, known === undefined);
  // FRM-86: the user's own trade reports its stop as "İşlemdekiler"; the stage stays silent for it
  const mine = new Set(Array.isArray(job.enteredStops) ? (job.enteredStops as string[]) : []);
  const own = new Set(hits.filter((hit) => mine.has(tradeKeyOf(hit, symbol) ?? '')).map((hit) => hitKey(symbol, hit)));
  const notices = result.notices.map((n) => (own.has(n.key) ? { ...n, events: n.events.filter((e) => e !== 'stop') } : n)).filter((n) => n.events.length > 0);
  // 1229-A3.13.11: the user's own mark is private; invited persons get the stop of the formation in every case
  const muted = result.notices.filter((n) => own.has(n.key) && n.events.includes('stop'));
  // FRM-82 (A1.5): each notice carries the trade block of its hit (entry, stop, target) when it has one
  // FRM-94: for each notice the place of its hit in `hits`, so that the worker can draw the picture of the message; the notices stay those of the browser
  const place = new Map(hits.map((hit, i) => [hitKey(symbol, hit), i]));
  return { ruled: true, notices: withTrades(symbol, hits, notices), muted: withTrades(symbol, hits, muted), places: notices.map((n) => place.get(n.key) ?? null), memory: result.memory };
}

function enteredPlan(job: Job) {
  const accounts = need(Array.isArray(job.accounts), 'accounts', job.accounts as EnteredAccount[]);
  const marks = need(Array.isArray(job.marks), 'marks', job.marks as EnteredMark[]);
  const orders = need(Array.isArray(job.orders ?? []), 'orders', (job.orders ?? []) as EnteredMark[]);
  const links = (typeof job.links === 'object' && job.links !== null ? job.links : {}) as Record<string, string>;
  const raw = (typeof job.prefs === 'object' && job.prefs !== null ? job.prefs : {}) as Record<string, unknown>;
  const { prefs } = parsePersonal(raw.formation_alarm);
  const rows = parseRows(raw.formation_alarm_rows);
  return {
    marks: marks.map((mark) => ({ key: mark.key, candidates: candidatesOf(mark, accounts, rows, prefs, links[mark.key] ?? null) })),
    orders: orders.map((mark) => ({ key: mark.key, accountIds: orderAccountsOf(mark, accounts, rows, prefs, links[mark.key] ?? null) })),
  };
}

function orderFills(job: Job) {
  const symbol = need(typeof job.symbol === 'string', 'symbol', job.symbol as string);
  const hits = need(Array.isArray(job.hits), 'hits', job.hits as ScanHit[]);
  const orders = need(Array.isArray(job.orders), 'orders', job.orders as EnteredMark[]);
  return { orders: orderStates(symbol, hits, orders) };
}

function enteredCheck(job: Job) {
  const tf = need(typeof job.tf === 'string' && (CANDLE_TIMEFRAMES as readonly string[]).includes(job.tf) && job.tf !== 'M5', 'tf', job.tf as Exclude<CandleTimeframe, 'M5'>);
  const now = need(Number.isFinite(job.serverNow), 'serverNow', job.serverNow as number);
  const pages = need(Array.isArray(job.pages), 'pages', job.pages as RatesPage[]);
  const items = need(Array.isArray(job.items), 'items', job.items as { mark: EnteredMark; seen: EnteredSeen | null; rule: AlarmRule }[]);
  const { bars, missing } = mergePages(pages, TIMEFRAME_SEC[tf]);
  return {
    bars: bars.length,
    settled: settled(tf, bars, now),
    results: items.map(({ mark, seen, rule }) => {
      const result = checkEntered(mark, bars, now, seen, rule, missing);
      return result && { key: mark.key, ...result };
    }),
  };
}

function handle(job: Job): Record<string, unknown> {
  switch (job.cmd) {
    case 'ping':
      return { version: SERVICE_VERSION, deno: Deno.version.deno };
    case 'plan':
      return plan(job);
    case 'scan':
      return scan(job);
    case 'prepare':
      return prepare(job);
    case 'evaluate':
      return evaluate(job);
    case 'enteredPlan':
      return enteredPlan(job);
    case 'orderFills':
      return orderFills(job);
    case 'enteredCheck':
      return enteredCheck(job);
    case 'format':
      return { ...formatTelegram(job as unknown as TelegramJob) };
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
