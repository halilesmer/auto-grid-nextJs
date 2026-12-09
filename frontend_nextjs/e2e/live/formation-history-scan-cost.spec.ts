/**
 * Canlı, yalnız okuma (plan 1208-B1 adım 4, ölçüm): formasyon geçmişi taramasının maliyeti. Geriye taramanın nerede ve hangi parça büyüklüğüyle
 * koşacağı bu ölçümle seçilir (docs/journal/2026-12-09-backtest-backward-scan-measurement.md).
 *
 * - Mumlar canlı worker'dan yalnız GET /market/{id}/rates ile okunur; `useFormationHistorySync` ile aynı pencere (`ratesWindow(from − LOAD_DAYS, gün sonu)`)
 *   ve aynı sayfalama (`next_from`). Worker'a yazan istek yok: formasyon geçmişine `sync` gönderilmez.
 * - Tarama Playwright'ın node tarafında `runHistoryScan` ile koşar (tarayıcıdaki Web Worker'ın çağırdığı fonksiyonun aynısı; aynı V8 motoru).
 * - Ölçülenler: istek süresi, sayfa ve bayt (zaman dilimi başına), hesap süresi (ilk koşu = JIT soğuk, ikinci = sıcak), yığın belleği, kayıt sayısı.
 *   Zaman dilimi farkı için tarama girdisi alt kümelerle tekrarlanır (yalnız D1; D1+H4; D1+H4+H1; hepsi).
 * - Sonuç JSON olarak test-results/formation-scan-cost/ altına yazılır (commit edilmez). Hesap no ve adres yazılmaz.
 *
 * Çalıştırma (frontend_nextjs/ içinde; `E2E_LIVE_BASE_URL` webServer'ı kapatır, sayfa açılmaz):
 *   E2E_LIVE=1 E2E_LIVE_BASE_URL=http://localhost:3000 NODE_OPTIONS=--expose-gc \
 *     SCAN_COST_SYMBOLS=EURUSD,XAUUSD SCAN_COST_DAYS=10,30 SCAN_COST_CHUNKS=15,30 npx playwright test e2e/live/formation-history-scan-cost.spec.ts
 * Ayarlar: SCAN_COST_SUBSETS=0 (alt kümeleri atla), SCAN_COST_CHUNKS=15,30 (SCAN_COST_SPAN günü, varsayılan 182, bu büyüklüklerde geriye parçalarla tara;
 *   0 = atla). Tek geçişte 182 gün denenmez: 4 GB yığını aşar.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { barsOf, ratesWindow, TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import type { RatesResponse } from '../../src/services/marketApi';
import type { ContextInput } from '../../src/lib/formation/context';
import { runBackwardScan } from '../../src/lib/formation/backwardScan';
import { HISTORY_FORMS, isEnded, type HistoryRecord } from '../../src/lib/formation/history';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import { runHistoryScan } from '../../src/lib/formation/historyScanRun';
import { CANDLE_TIMEFRAMES, DEFAULT_TREND_SETTINGS, type CandleTimeframe } from '../../src/lib/formation/params';
import { LOAD_DAYS } from '../../src/lib/formation/requests';
import { scanTime } from '../../src/lib/formation/scan';
import { splitDaily } from '../../src/lib/formation/weekly';
import type { FormationBar } from '../../src/lib/formation/types';
import type { APIRequestContext } from '@playwright/test';
import { expect, test, type LiveWorker } from './live';

const DAY = 86400;
const SYMBOLS = (process.env.SCAN_COST_SYMBOLS ?? 'EURUSD').split(',').map((s) => s.trim()).filter(Boolean);
const DAYS = (process.env.SCAN_COST_DAYS ?? '10,30,182').split(',').map(Number).filter((n) => n > 0).sort((a, b) => a - b);
const SUBSETS = process.env.SCAN_COST_SUBSETS !== '0';
/** Geriye parçalar: hangi parça büyüklükleri (gün), hangi toplam aralık (gün). Tek geçişle 182 gün 4 GB yığını aşar (2026-12-09). */
const CHUNK_LIST = (process.env.SCAN_COST_CHUNKS ?? '30').split(',').map(Number).filter((n) => n > 0);
const SPAN_DAYS = Number(process.env.SCAN_COST_SPAN ?? 182);
const OUT_DIR = path.resolve(__dirname, '../../test-results/formation-scan-cost');

type Loaded = { bars: FormationBar[]; missing: { from: number; to: number }[]; liveFrom: number | null };
interface FetchStat { tf: CandleTimeframe; ms: number; pages: number; bytes: number; bars: number }

function barCount(x: ContextInput[CandleTimeframe]): number {
  if (!x) return 0;
  return Array.isArray(x) ? x.length : (x as { bars: readonly FormationBar[] }).bars.length;
}
/** Mac yükü (1 dk ortalama): her satır yükle birlikte yazılır; ölçüm ağır koşu kilidi altında koşar (scripts/features/heavy_lock.sh) */
const load = (): string => {
  try {
    return execFileSync('sysctl', ['-n', 'vm.loadavg'], { encoding: 'utf-8' }).trim().replace(/[{}]/g, '').trim().split(/\s+/)[0];
  } catch {
    return '?';
  }
};
const gc = (): void => (globalThis as { gc?: () => void }).gc?.();
const heapMb = (): number => Math.round((process.memoryUsage().heapUsed / 1048576) * 10) / 10;

/** Wie `loadAll` (useMarketRates.ts): eine Anfrage, weitere Seiten über `next_from`; misst Zeit und Bytes */
async function loadTf(request: APIRequestContext, api: LiveWorker, accountId: string, symbol: string, tf: CandleTimeframe, from: number, to: number): Promise<{ data: Loaded; stat: FetchStat }> {
  const started = performance.now();
  const win = ratesWindow(from, to, TIMEFRAME_SEC[tf]);
  const bars: FormationBar[] = [];
  const missing: Loaded['missing'] = [];
  let cursor = win.from;
  let pages = 0;
  let bytes = 0;
  let liveFrom: number | null = null;
  while (cursor < win.to) {
    const q = new URLSearchParams({ symbol, timeframe: tf, from: String(cursor), to: String(win.to) });
    const res = await request.get(`${api.base}/api/market/${encodeURIComponent(accountId)}/rates?${q}`, { headers: api.headers(), timeout: 300_000 });
    expect(res.status(), `rates ${symbol} ${tf}`).toBe(200);
    const text = await res.text();
    bytes += text.length;
    pages += 1;
    const page = JSON.parse(text) as RatesResponse;
    const parsed = barsOf(page, TIMEFRAME_SEC[tf]);
    bars.push(...(parsed.bars as FormationBar[]));
    missing.push(...page.missing, ...parsed.invalid);
    liveFrom = page.live_from;
    if (page.next_from === null || page.next_from <= cursor) break;
    cursor = page.next_from;
  }
  return { data: { bars, missing, liveFrom }, stat: { tf, ms: Math.round(performance.now() - started), pages, bytes, bars: bars.length } };
}

/** Scan-Eingabe wie `scanSymbol`: D1 wird in D1 und W1 geteilt; nur die Zeiteinheiten aus `tfs` */
function inputOf(loaded: Map<CandleTimeframe, Loaded>, tfs: readonly CandleTimeframe[], from: number): ContextInput {
  const input: ContextInput = {};
  for (const tf of tfs) {
    const res = loaded.get(tf)!;
    const lo = from - LOAD_DAYS[tf] * DAY;
    const bars = res.bars.filter((b) => b.time >= lo);
    const missing = res.missing.filter((m) => m.to > lo);
    if (tf === 'D1') {
      const { d1, w1 } = splitDaily(bars, missing);
      input.D1 = d1;
      input.W1 = w1;
    } else input[tf] = { bars, missing };
  }
  return input;
}

/** CPU-Zeit des Haupt-Threads (ms): von der Last anderer Prozesse weitgehend unabhängig, anders als `ms` (Wanduhr) */
const threadCpuMs = (): number => {
  const u = (process as unknown as { threadCpuUsage?: () => { user: number; system: number } }).threadCpuUsage?.() ?? process.cpuUsage();
  return (u.user + u.system) / 1000;
};

function scanOnce(symbol: string, input: ContextInput, from: number, to: number): { ms: number; cpu: number; trades: HistoryRecord[] } {
  const cpu0 = threadCpuMs();
  const res = runHistoryScan({ id: 1, symbol, input, from, to, trend: DEFAULT_TREND_SETTINGS, entryRule: true, open: [], forms: [...HISTORY_FORMS] });
  if (!res.ok) throw new Error(`scan failed ${symbol}`);
  return { ms: res.ms, cpu: Math.round(threadCpuMs() - cpu0), trades: res.trades };
}

const SUBSET_LIST: { name: string; tfs: CandleTimeframe[] }[] = [
  { name: 'D1', tfs: ['D1'] },
  { name: 'D1+H4', tfs: ['D1', 'H4'] },
  { name: 'D1+H4+H1', tfs: ['D1', 'H4', 'H1'] },
  { name: 'all', tfs: [...CANDLE_TIMEFRAMES] },
];

// SCAN_COST_TRACE_GC=1: V8 yazar her Mark-Compact'tan sonraki canlı yığını (NODE_OPTIONS --trace-gc'ye izin vermez); en büyüğü = taramanın canlı tepe belleği
if (process.env.SCAN_COST_TRACE_GC === '1') v8.setFlagsFromString('--trace-gc');

test.describe.configure({ mode: 'serial' });
test.setTimeout(60 * 60_000);

test('formation history scan cost (read only)', async ({ api, account, request }) => {
  test.skip(process.env.SCAN_COST_SCAN === '0', 'SCAN_COST_SCAN=0');
  const report: Record<string, unknown> = { at: new Date().toISOString(), days: DAYS, chunkDays: CHUNK_LIST, spanDays: SPAN_DAYS, forms: HISTORY_FORMS, loadDays: LOAD_DAYS, symbols: {} };
  for (const symbol of SYMBOLS) {
    const sym: Record<string, unknown> = {};
    (report.symbols as Record<string, unknown>)[symbol] = sym;
    // Ende wie der Hook: Ende des laufenden Brokertags; ohne Uhr reicht ein Tag Puffer (der Worker liefert keine Zukunft)
    const end = Math.ceil(Date.now() / 1000 / DAY) * DAY + DAY;
    const fetches: Record<string, unknown> = {};
    sym.fetch = fetches;
    let loaded = new Map<CandleTimeframe, Loaded>();
    let now = 0;
    let to = 0;
    // 1) Mumlar: her pencere için ayrı istekler, hook gibi beş zaman dilimi aynı anda (genişleyen aralık: yeni geri kısım soğuk olabilir)
    const fetchDays = [...new Set([...DAYS, ...(CHUNK_LIST.length ? [SPAN_DAYS] : [])])].sort((a, b) => a - b);
    for (const days of [...fetchDays, fetchDays[fetchDays.length - 1]]) {
      const key = fetches[`${days}d`] ? `${days}d-repeat` : `${days}d`;
      const probeFrom = (now || Math.floor(Date.now() / 1000)) - days * DAY;
      const started = performance.now();
      const results = await Promise.all(CANDLE_TIMEFRAMES.map((tf) => loadTf(request, api, account.id, symbol, tf, probeFrom - LOAD_DAYS[tf] * DAY, end)));
      const wall = Math.round(performance.now() - started);
      fetches[key] = { wallMs: wall, perTf: results.map((r) => r.stat), requests: results.reduce((n, r) => n + r.stat.pages, 0), bytes: results.reduce((n, r) => n + r.stat.bytes, 0) };
      loaded = new Map(results.map((r, i) => [CANDLE_TIMEFRAMES[i], r.data]));
      const m15 = loaded.get('M15')!;
      const last = m15.bars[m15.bars.length - 1];
      to = scanTime(last.time, m15.liveFrom === last.time);
      now = to;
      console.log(`[load ${load()}] ${symbol} fetch ${key}: ${wall} ms, ${JSON.stringify(results.map((r) => [r.stat.tf, r.stat.ms, r.stat.pages, r.stat.bars, Math.round(r.stat.bytes / 1024)]))}`);
    }
    // Sıralı (sıcak) istek: zaman dilimi başına süre, paralellik olmadan
    const maxDays = fetchDays[fetchDays.length - 1];
    const seqFrom = to - maxDays * DAY;
    const seq: FetchStat[] = [];
    for (const tf of CANDLE_TIMEFRAMES) seq.push((await loadTf(request, api, account.id, symbol, tf, seqFrom - LOAD_DAYS[tf] * DAY, end)).stat);
    fetches[`${maxDays}d-sequential`] = seq;
    console.log(`[load ${load()}] ${symbol} fetch sequential ${maxDays}d: ${JSON.stringify(seq.map((s) => [s.tf, s.ms]))}`);

    // 2) Hesap: her pencere, ilk (soğuk JIT) ve ikinci koşu; bellek
    const compute: Record<string, unknown> = {};
    sym.compute = compute;
    for (const days of DAYS) {
      const from = Math.floor((to - days * DAY) / 900) * 900;
      gc();
      const heap0 = heapMb();
      const input = inputOf(loaded, CANDLE_TIMEFRAMES, from);
      const heapInput = heapMb();
      const first = scanOnce(symbol, input, from, to);
      // ohne GC: im Lauf belegter Speicher (Müll eingeschlossen); mit GC: was nach der Suche bleibt (Eingabe + Ergebnis)
      const heapAfter = heapMb();
      gc();
      const heapRetained = heapMb();
      const second = scanOnce(symbol, input, from, to);
      const byTf: Record<string, number> = {};
      const byForm: Record<string, number> = {};
      for (const t of second.trades) {
        byTf[t.tf] = (byTf[t.tf] ?? 0) + 1;
        byForm[t.form] = (byForm[t.form] ?? 0) + 1;
      }
      const ended = second.trades.filter((t) => t.result_r !== null).length;
      const bars = Object.fromEntries(CANDLE_TIMEFRAMES.map((tf) => [tf, barCount(input[tf])]));
      const tradeBytes = JSON.stringify(second.trades).length;
      compute[`${days}d`] = { firstMs: first.ms, secondMs: second.ms, firstCpuMs: first.cpu, secondCpuMs: second.cpu, trades: second.trades.length, ended, byTf, byForm, bars, heapMb: { base: heap0, input: heapInput, afterScanNoGc: heapAfter, retained: heapRetained }, maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024), tradeBytes };
      console.log(`[load ${load()}] ${symbol} scan ${days}d: first ${first.ms} ms (cpu ${first.cpu}), second ${second.ms} ms (cpu ${second.cpu}), trades ${second.trades.length} (${JSON.stringify(byTf)}), heap ${heap0}→${heapInput}→${heapAfter} (gc ${heapRetained}) MB, maxRSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MB, trade JSON ${Math.round(tradeBytes / 1024)} KB`);

      // Zeit-Einheiten-Anteil: gleiche Suche mit weniger Zeiteinheiten
      if (SUBSETS) {
        const subs: Record<string, unknown> = {};
        for (const s of SUBSET_LIST.slice(0, -1)) {
          const r = scanOnce(symbol, inputOf(loaded, s.tfs, from), from, to);
          const tfCount: Record<string, number> = {};
          for (const t of r.trades) tfCount[t.tf] = (tfCount[t.tf] ?? 0) + 1;
          subs[s.name] = { ms: r.ms, cpuMs: r.cpu, trades: r.trades.length, byTf: tfCount };
          console.log(`[load ${load()}] ${symbol} scan ${days}d subset ${s.name}: ${r.ms} ms (cpu ${r.cpu}), trades ${r.trades.length}`);
        }
        subs.all = { ms: second.ms, cpuMs: second.cpu, trades: second.trades.length, byTf };
        (compute[`${days}d`] as Record<string, unknown>).subsets = subs;
      }
    }

    // 3) Geriye parçalar: SPAN_DAYS, her büyüklükte yeniden eskiye; her parça kendi bağlamı ve Vorlauf'uyla, `to` = parça sonu
    const chunkRuns: Record<string, unknown> = {};
    sym.chunks = chunkRuns;
    for (const chunkDays of CHUNK_LIST) {
      const chunks: unknown[] = [];
      let chunkTo = to;
      const stop = Math.floor((to - SPAN_DAYS * DAY) / 900) * 900;
      let total = 0;
      let totalCpu = 0;
      let maxHeap = 0;
      while (chunkTo > stop) {
        const chunkFrom = Math.max(stop, Math.floor((chunkTo - chunkDays * DAY) / 900) * 900);
        const input: ContextInput = {};
        for (const tf of CANDLE_TIMEFRAMES) {
          const res = loaded.get(tf)!;
          const lo = chunkFrom - LOAD_DAYS[tf] * DAY;
          // parça sonu: hook gibi `to`'ya kadar mum
          const bars = res.bars.filter((b) => b.time >= lo && b.time < chunkTo);
          const missing = res.missing.filter((m) => m.to > lo && m.from < chunkTo);
          if (tf === 'D1') {
            const { d1, w1 } = splitDaily(bars, missing);
            input.D1 = d1;
            input.W1 = w1;
          } else input[tf] = { bars, missing };
        }
        gc();
        const r = scanOnce(symbol, input, chunkFrom, chunkTo);
        const heap = heapMb();
        maxHeap = Math.max(maxHeap, heap);
        const openAtEnd = r.trades.filter((t) => t.result_r === null).length;
        total += r.ms;
        totalCpu += r.cpu;
        chunks.push({ from: chunkFrom, to: chunkTo, ms: r.ms, cpuMs: r.cpu, trades: r.trades.length, openAtEnd, heapNoGcMb: heap });
        console.log(`[load ${load()}] ${symbol} chunk${chunkDays} ${new Date(chunkFrom * 1000).toISOString().slice(0, 10)}..${new Date(chunkTo * 1000).toISOString().slice(0, 10)}: ${r.ms} ms (cpu ${r.cpu}), trades ${r.trades.length}, open at chunk end ${openAtEnd}, heap ${heap} MB`);
        chunkTo = chunkFrom;
      }
      chunkRuns[`${chunkDays}d`] = { totalMs: total, totalCpuMs: totalCpu, maxHeapNoGcMb: maxHeap, maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024), list: chunks };
      console.log(`[load ${load()}] ${symbol} chunk${chunkDays} total ${total} ms (cpu ${totalCpu}) over ${SPAN_DAYS} d, max heap ${maxHeap} MB`);
    }
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, `scan-cost-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`report: ${file}`);
});

/** Chromium'un sayfa yığını sınırı (`performance.memory`, yalnız Chromium): tarayıcıdaki taramanın tavanı. SCAN_COST_HEAP=1 ile koşar. */
test('browser heap limit (read only)', async ({ page }) => {
  test.skip(process.env.SCAN_COST_HEAP !== '1', 'SCAN_COST_HEAP=1');
  await page.goto('about:blank');
  const mem = await page.evaluate(() => (performance as unknown as { memory?: { jsHeapSizeLimit: number } }).memory?.jsHeapSizeLimit ?? null);
  console.log(`[load ${load()}] chromium jsHeapSizeLimit ${mem === null ? 'n/a' : Math.round(mem / 1048576)} MB`);
});


/**
 * B11.1 (1209): parçalı geriye tarama (`runBackwardScan`, 30 günlük parçalar) ile aynı aralığın tek geçişi gerçek mumlarda aynı kayıtları verir mi?
 * SCAN_COST_COMPARE=<gün> (ör. 60) ve SCAN_COST_SYMBOLS ile koşar. Yazım sahte: kayıtlar bellekte toplanır (worker'ın yükseltme kuralı: bitmiş ve en yeni `checked_to`).
 * Karşılaştırma `to` anında yapılır: tek geçiş ve parçalar aynı `to`'ya kadar.
 */
test('chunked backward scan equals one pass (read only)', async ({ api, account, request }) => {
  const days = Number(process.env.SCAN_COST_COMPARE ?? 0);
  test.skip(!(days > 0), 'SCAN_COST_COMPARE=<days>');
  const chunkDays = Number(process.env.SCAN_COST_COMPARE_CHUNK ?? 30);
  const out: Record<string, unknown> = { at: new Date().toISOString(), days, chunkDays, symbols: {} };
  for (const symbol of SYMBOLS) {
    const end = Math.ceil(Date.now() / 1000 / DAY) * DAY + DAY;
    const probe = Math.floor(Date.now() / 1000);
    const results = await Promise.all(CANDLE_TIMEFRAMES.map((tf) => loadTf(request, api, account.id, symbol, tf, probe - days * DAY - LOAD_DAYS[tf] * DAY - DAY, end)));
    const loaded = new Map<CandleTimeframe, Loaded>(results.map((r, i) => [CANDLE_TIMEFRAMES[i], r.data]));
    const m15 = loaded.get('M15')!;
    const last = m15.bars[m15.bars.length - 1];
    const to = scanTime(last.time, m15.liveFrom === last.time);
    const from = Math.floor((to - days * DAY) / 900) * 900;

    // tek geçiş
    const one = scanOnce(symbol, inputOf(loaded, CANDLE_TIMEFRAMES, from), from, to);
    gc();

    // parçalı: motor, sahte bağımlılıklarla; imleç = `to`'da (bugünkü ileri tarama bitmiş gibi)
    const stored = new Map<string, HistoryRecord>();
    const cursors = HISTORY_FORMS.map((form) => ({ symbol, form, rule_version: RULE_VERSION[form], scanned_from: to, scanned_to: to, partial_from: null }));
    const chunkRuns: { from: number; to: number }[] = [];
    const res = await runBackwardScan({
      symbols: [symbol], settings: { trend: DEFAULT_TREND_SETTINGS, entryRule: true }, setKey: 'compare', cursors, rangeStart: from, now: to, end, chunkDays, signal: new AbortController().signal,
      deps: {
        forward: async (_s, c) => c,
        loadCandles: async (_s, tf, f, t) => {
          const d = loaded.get(tf)!;
        return { bars: d.bars.filter((b) => b.time >= f && b.time < t), missing: d.missing.filter((m) => m.to > f && m.from < t), liveFrom: d.liveFrom };
        },
        scan: async (r) => {
          chunkRuns.push({ from: r.from, to: r.to });
          return runHistoryScan(r);
        },
        sync: async (body) => {
          for (const t of body.trades) {
            const old = stored.get(t.key);
            const better = !old || (isEnded(t.status, t.big_open, t.reentry_open) && !isEnded(old.status, old.big_open, old.reentry_open)) || t.checked_to > old.checked_to;
            if (better) stored.set(t.key, t);
          }
          return cursors;
        },
      },
    });
    expect(res.failed).toEqual([]);

    const oneBy = new Map(one.trades.map((t) => [t.key, t]));
    const onlyOne = [...oneBy.keys()].filter((k) => !stored.has(k));
    const onlyChunked = [...stored.keys()].filter((k) => !oneBy.has(k));
    const sig = (t: HistoryRecord) => `${t.status}|${t.end_time}|${t.result_r}|${t.big_open}|${t.reentry_open}`;
    const diff = [...oneBy.keys()].filter((k) => stored.has(k) && sig(oneBy.get(k)!) !== sig(stored.get(k)!));
    const sample = (keys: string[], m: Map<string, HistoryRecord>) => keys.slice(0, 8).map((k) => ({ key: k.split('|').slice(0, 2).join('|'), entry: m.get(k)?.entry_time, valid: m.get(k)?.valid_at, sig: m.get(k) ? sig(m.get(k)!) : null }));
    const summary = {
      onePass: one.trades.length, chunked: stored.size, chunks: chunkRuns.length, same: [...oneBy.keys()].filter((k) => stored.has(k) && !diff.includes(k)).length,
      onlyOnePass: onlyOne.length, onlyChunked: onlyChunked.length, differentState: diff.length,
      sampleOnlyOnePass: sample(onlyOne, oneBy), sampleOnlyChunked: sample(onlyChunked, stored),
      sampleDifferent: diff.slice(0, 8).map((k) => ({ key: k.split('|').slice(0, 2).join('|'), one: sig(oneBy.get(k)!), chunked: sig(stored.get(k)!) })),
    };
    (out.symbols as Record<string, unknown>)[symbol] = summary;
    console.log(`[load ${load()}] ${symbol} compare ${days}d chunk ${chunkDays}d: ${JSON.stringify(summary)}`);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(path.join(OUT_DIR, `compare-${Date.now()}.json`), JSON.stringify(out, null, 2));
});
