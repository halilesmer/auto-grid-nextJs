/**
 * BKT-37 (saf + sahte bağımlılıklarla motor): formasyon geçmişi için geriye tarama (1208-B1 adım 4, 2a). Parça planı, aralık penceresi, yazım paketleri,
 * açık kayıtların yeniden hesabı ve `runBackwardScan`: sıra, bitişiklik, iptal ve devam, boşluk hatası. Worker'ın boşluk denetimi sahte sunucuda aynı
 * kuralla yazılıdır (`worker_python/src/utils/formation_history_db.py::_upsert_cursor`); gerçek denetimin testi worker API testlerindedir (FRM-54).
 */
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import {
  BACKWARD_CHUNK_DAYS, BACKWARD_MAX_DAYS, backwardWindow, chunkPlan, closedBars, recheckOpen, runBackwardScan, syncPackets,
  type BackwardDeps, type BackwardProgress, type LoadedCandles,
} from '../../src/lib/formation/backwardScan';
import { applyPlan, backwardPlan, FRESH_SEC, stripState } from '../../src/lib/formation/backwardStrip';
import { HISTORY_FORMS, type HistoryRecord } from '../../src/lib/formation/history';
import { runHistoryScan } from '../../src/lib/formation/historyScanRun';
import { scanPlan } from '../../src/lib/formation/historyView';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import type { FormationBar } from '../../src/lib/formation/types';
import type { ApiCursor, SyncBody } from '../../src/services/formationHistoryApi';
import { translate } from '../../src/i18n/translate';
import { CYPHER_END, CYPHER_ENTRY, cypherCase } from '../fixtures/formation-cypher';
import { handleFormationHistory, type FormationHistoryState } from '../fixtures/formation-history-mock';

const TAG = { tag: '@BKT-37' };
const DAY = 86400;
const H4 = 14400;
const NOW = Math.floor(1_790_000_000 / DAY) * DAY;
const SETTINGS = { trend: DEFAULT_TREND_SETTINGS, entryRule: true };

const cursorsOf = (symbol: string, from: number, to: number, version?: (f: string) => number): ApiCursor[] =>
  HISTORY_FORMS.map((form) => ({ symbol, form, rule_version: version ? version(form) : RULE_VERSION[form], scanned_from: from, scanned_to: to, partial_from: null }));

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// saf

test('chunkPlan: bitişik, en yeniden en eskiye, M15\'e hizalı, en eski parça kısa', TAG, () => {
  const from = NOW - 95 * DAY;
  const plan = chunkPlan(from, NOW);
  expect(plan.map((c) => (c.to - c.from) / DAY)).toEqual([30, 30, 30, 5]);
  expect(plan[0].to).toBe(NOW);
  expect(plan[plan.length - 1].from).toBe(from);
  plan.forEach((c, i) => {
    expect(c.from % TIMEFRAME_SEC.M15).toBe(0);
    if (i > 0) expect(c.to).toBe(plan[i - 1].from);
  });
  expect(BACKWARD_CHUNK_DAYS).toBe(30);
});

test('chunkPlan: aralık parçadan kısaysa tek parça; boş aralıkta parça yok; hizasız uç noktada sonlanır', TAG, () => {
  expect(chunkPlan(NOW - 10 * DAY, NOW)).toEqual([{ from: NOW - 10 * DAY, to: NOW }]);
  expect(chunkPlan(NOW, NOW)).toEqual([]);
  expect(chunkPlan(NOW + 1, NOW)).toEqual([]);
  // `to` M15'e hizasız: ilk parça `to`'da biter, başı hizalanır, parçalar boşluksuz
  const plan = chunkPlan(NOW - 70 * DAY, NOW - 7);
  expect(plan[0].to).toBe(NOW - 7);
  expect(plan.reduce((n, c) => n + (c.to - c.from), 0)).toBe(70 * DAY - 7);
});

test('backwardWindow: to = güncel formasyonların en geç scanned_from\'u; eski kural sürümü ya da imleçsiz formasyon önce ileri taranır', TAG, () => {
  const rangeStart = NOW - 60 * DAY;
  const base = cursorsOf('EURUSD', NOW - 10 * DAY, NOW);
  expect(backwardWindow(base, 'EURUSD', HISTORY_FORMS, rangeStart, NOW)).toEqual({ kind: 'scan', from: rangeStart, to: NOW - 10 * DAY });
  // bir formasyonun başlangıcı daha yeni: o noktaya kadar taranır, her imleç bitişik kalır
  const mixed = base.map((c) => (c.form === 'GAR' ? { ...c, scanned_from: NOW - 4 * DAY } : c));
  expect(backwardWindow(mixed, 'EURUSD', HISTORY_FORMS, rangeStart, NOW)).toEqual({ kind: 'scan', from: rangeStart, to: NOW - 4 * DAY });
  const stale = base.map((c) => (c.form === 'BAT' ? { ...c, rule_version: RULE_VERSION.BAT - 1 } : c));
  expect(backwardWindow(stale, 'EURUSD', HISTORY_FORMS, rangeStart, NOW)).toEqual({ kind: 'forward-first' });
  expect(backwardWindow(base.filter((c) => c.form !== 'CYP'), 'EURUSD', HISTORY_FORMS, rangeStart, NOW)).toEqual({ kind: 'forward-first' });
  expect(backwardWindow(base, 'GBPUSD', HISTORY_FORMS, rangeStart, NOW)).toEqual({ kind: 'forward-first' });
});

test('backwardWindow: aralık başına ulaşılmışsa done; en çok 12 ay geri; M15\'e hizalı', TAG, () => {
  const reached = cursorsOf('EURUSD', NOW - 60 * DAY, NOW);
  expect(backwardWindow(reached, 'EURUSD', HISTORY_FORMS, NOW - 60 * DAY, NOW)).toEqual({ kind: 'done' });
  expect(backwardWindow(reached, 'EURUSD', HISTORY_FORMS, NOW - 30 * DAY, NOW)).toEqual({ kind: 'done' });
  const far = backwardWindow(cursorsOf('EURUSD', NOW - 10 * DAY, NOW), 'EURUSD', HISTORY_FORMS, NOW - 900 * DAY, NOW);
  expect(far).toEqual({ kind: 'scan', from: NOW - BACKWARD_MAX_DAYS * DAY, to: NOW - 10 * DAY });
  const odd = backwardWindow(cursorsOf('EURUSD', NOW - 10 * DAY, NOW), 'EURUSD', HISTORY_FORMS, NOW - 40 * DAY + 123, NOW);
  expect(odd.kind === 'scan' && odd.from % TIMEFRAME_SEC.M15).toBe(0);
});

const rec = (key: string, over: Partial<HistoryRecord> = {}): HistoryRecord =>
  ({
    key, symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', rule_version: 1, points: {}, entry: 100, stop: 95, tp1: 110, tp2: null, tp_big: null,
    run: { entryTime: NOW - 6 * DAY, side: 'buy', entry: 100, stop: 95, emergencyStop: 93, fixed: { tp1: 110 } }, entry_time: NOW - 6 * DAY, valid_at: NOW - 6 * DAY + H4,
    status: 'open', big_open: false, reentry_open: false, end_time: null, stop_by: null, result_r: null, partial: false, checked_to: NOW - 5 * DAY, ...over,
  }) as HistoryRecord;

test('syncPackets: öndeki paketler boş ve parça sonunda, son paket aralığı taşır; kayıt yoksa tek boş paket', TAG, () => {
  const chunk = { from: NOW - 60 * DAY, to: NOW - 30 * DAY };
  const trades = Array.from({ length: 1201 }, (_, i) => rec(`k${i}`));
  const packets = syncPackets(trades, chunk, chunk.from + 5);
  expect(packets.map((p) => p.trades.length)).toEqual([500, 500, 201]);
  for (const lead of packets.slice(0, 2)) expect([lead.scanned_from, lead.scanned_to, lead.complete_to]).toEqual([chunk.to, chunk.to, chunk.to]);
  const last = packets[2];
  expect([last.scanned_from, last.scanned_to, last.complete_to]).toEqual([chunk.from, chunk.to, chunk.from + 5]);
  expect(syncPackets([], chunk, chunk.to)).toEqual([{ scanned_from: chunk.from, scanned_to: chunk.to, complete_to: chunk.to, trades: [] }]);
  expect(syncPackets(trades.slice(0, 500), chunk, chunk.to)).toHaveLength(1);
});

const flatBars = (step: number, from: number, to: number, spikeAt?: number): FormationBar[] => {
  const out: FormationBar[] = [];
  for (let t = Math.floor(from / step) * step; t < to; t += step) out.push(t === spikeAt ? { time: t, open: 100, high: 111, low: 99.9, close: 100.5 } : { time: t, open: 100, high: 100.1, low: 99.9, close: 100 });
  return out;
};

test('closedBars: yalnız kapanmış mumlar; recheckOpen bitmemiş kaydı şimdiye kadarki mumlarla ilerletir, bitmişe ve giriş mumsuz kayda dokunmaz', TAG, () => {
  const spike = NOW - 2 * DAY;
  const h4 = flatBars(H4, NOW - 30 * DAY, NOW, spike);
  expect(closedBars(h4, 'H4', NOW)).toHaveLength(h4.length);
  expect(closedBars(h4, 'H4', NOW - 1)).toHaveLength(h4.length - 1);
  expect(closedBars(h4, 'H4', NOW - 3 * DAY).every((b) => b.time + H4 <= NOW - 3 * DAY)).toBe(true);
  const bars = { D1: [], H4: h4, H1: [], M15: [] };
  const open = rec('open');
  const [next] = recheckOpen([open], bars, NOW);
  expect(next.status).toBe('target');
  expect(next.end_time).toBe(spike);
  expect(next.result_r).toBeCloseTo(2, 10);
  expect(next.checked_to).toBeGreaterThan(open.checked_to);
  // spike henüz kapanmamışken açık kalır
  expect(recheckOpen([open], bars, spike)[0].status).toBe('open');
  // bitmiş kayıt aynen kalır (aynı nesne), giriş mumu verilen mumlarda yoksa da
  const ended = rec('ended', { status: 'stopped', end_time: NOW - 20 * DAY, result_r: -1 });
  const noEntry = rec('noEntry', { run: { ...open.run, entryTime: NOW - 99 * DAY } as HistoryRecord['run'] });
  const out = recheckOpen([ended, noEntry], bars, NOW);
  expect(out[0]).toBe(ended);
  expect(out[1]).toBe(noEntry);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// motor, sahte bağımlılıklarla

class FakeServer {
  readonly cursors = new Map<string, { from: number; to: number; partial: number | null }>();
  readonly syncs: SyncBody[] = [];
  readonly stored = new Map<string, HistoryRecord>();

  constructor(initial: ApiCursor[]) {
    for (const c of initial) this.cursors.set(`${c.symbol}|${c.form}`, { from: c.scanned_from, to: c.scanned_to, partial: c.partial_from });
  }

  list(): ApiCursor[] {
    return [...this.cursors].map(([k, v]) => {
      const [symbol, form] = k.split('|');
      return { symbol, form, rule_version: RULE_VERSION[form as keyof typeof RULE_VERSION], scanned_from: v.from, scanned_to: v.to, partial_from: v.partial };
    });
  }

  /** `_upsert_cursor` ve `sync`: kayıtlar ve imleçler tek işlemde; boşlukta hiçbir şey yazılmaz */
  async sync(body: SyncBody): Promise<ApiCursor[]> {
    const next = new Map(this.cursors);
    for (const form of Object.keys(body.versions)) {
      const key = `${body.symbol}|${form}`;
      const c = next.get(key);
      const partial = body.complete_to < body.scanned_to ? body.complete_to : null;
      if (!c) {
        next.set(key, { from: body.scanned_from, to: body.complete_to, partial });
        continue;
      }
      const gap = body.scanned_from > c.to || (body.scanned_from < c.from && body.scanned_to < c.from);
      if (gap) throw { response: { status: 409, data: { detail: { code: 'gap', symbol: body.symbol, form, scanned_to: c.to, scanned_from: c.from } } } };
      // İşaret yalnız onu ve kayıtlı sonu tek yazımda eksiksiz kapsayan bir yazımla kalkar (1229-A1.1)
      const closes = c.partial !== null && body.scanned_from <= c.partial && c.partial < body.complete_to && body.complete_to >= c.to;
      const marks = [closes ? null : c.partial, partial].filter((m): m is number => m !== null);
      next.set(key, { from: Math.min(c.from, body.scanned_from), to: Math.max(c.to, body.complete_to), partial: marks.length > 0 ? Math.min(...marks) : null });
    }
    this.syncs.push(body);
    for (const [k, v] of next) this.cursors.set(k, v);
    for (const t of body.trades) this.stored.set(t.key, t);
    return this.list();
  }
}

interface Rig {
  server: FakeServer;
  deps: BackwardDeps;
  calls: string[];
  scans: { symbol: string; from: number; to: number }[];
  loads: { symbol: string; tf: string }[];
}

/** Sahte bağımlılıklar: düz mumlar, H4'te `NOW − 2 gün`'de hedefe değen bir mum; parça başına bir açık (ilk parçada giriş mumu parçadan önce) ve bir bitmiş kayıt */
function rig(server: FakeServer, opts: { forward?: (symbol: string, cursors: ApiCursor[]) => ApiCursor[] } = {}): Rig {
  const calls: string[] = [];
  const scans: Rig['scans'] = [];
  const loads: Rig['loads'] = [];
  const spike = NOW - 2 * DAY;
  const deps: BackwardDeps = {
    forward: async (symbol, cursors) => {
      calls.push(`forward:${symbol}`);
      return opts.forward ? opts.forward(symbol, cursors) : cursors;
    },
    loadCandles: async (symbol, tf, from, to): Promise<LoadedCandles> => {
      loads.push({ symbol, tf });
      return { bars: flatBars(TIMEFRAME_SEC[tf], from, Math.min(to, NOW), tf === 'H4' ? spike : undefined), missing: [], liveFrom: null };
    },
    scan: async (request) => {
      calls.push(`scan:${request.symbol}`);
      scans.push({ symbol: request.symbol, from: request.from, to: request.to });
      const first = request.to === NOW - 5 * DAY;
      // en yeni parçada bir açık kayıt (giriş mumu parçada, hedefe değen mum parçadan sonra); her parçada bir bitmiş kayıt
      const open = first ? [rec(`open|${request.symbol}`, { symbol: request.symbol })] : [];
      const ended = rec(`ended|${request.symbol}|${request.from}`, { symbol: request.symbol, status: 'stopped', end_time: request.to - H4, result_r: -1, entry_time: request.to - 2 * H4, valid_at: request.to - H4 });
      return { id: request.id, ok: true, ms: 1, trades: [...open, ended] };
    },
    sync: async (body) => {
      calls.push(`sync:${body.symbol}:${body.scanned_from === body.scanned_to ? 'lead' : 'range'}`);
      return server.sync(body);
    },
  };
  return { server, deps, calls, scans, loads };
}

const run = (r: Rig, over: Partial<Parameters<typeof runBackwardScan>[0]> = {}, symbols = ['EURUSD'], rangeStart = NOW - 100 * DAY) =>
  runBackwardScan({
    symbols, settings: SETTINGS, setKey: 'k', cursors: r.server.list(), rangeStart, now: NOW, end: NOW + DAY, signal: new AbortController().signal, deps: r.deps, ...over,
  });

test('motor: önce ileri tarama, sonra parçalar en yeniden en eskiye; her parça bir sync, bitişik; imleç aralık başına iner; açık kayıt şimdiye kadar ilerler', TAG, async () => {
  const server = new FakeServer(cursorsOf('EURUSD', NOW - 5 * DAY, NOW));
  const r = rig(server);
  const progress: BackwardProgress[] = [];
  const res = await run(r, { onProgress: (p) => progress.push(p) });
  expect(res.failed).toEqual([]);
  expect(res.cancelled).toBe(false);
  expect(res.chunksDone).toBe(4);
  expect(r.calls[0]).toBe('forward:EURUSD');
  // mumlar ürün başına bir kez (5 zaman dilimi), parçalar için yeniden yüklenmez
  expect(r.loads).toHaveLength(5);
  // 95 gün = 30 + 30 + 30 + 5, en yeniden en eskiye, bitişik
  expect(r.scans.map((s) => (s.to - s.from) / DAY)).toEqual([30, 30, 30, 5]);
  expect(r.scans[0].to).toBe(NOW - 5 * DAY);
  r.scans.forEach((s, i) => i > 0 && expect(s.to).toBe(r.scans[i - 1].from));
  // hiçbir paket worker'ın boşluk denetimine takılmadı; imleç tüm formasyonlar için aralık başına indi
  for (const c of server.list()) expect([c.scanned_from, c.scanned_to]).toEqual([NOW - 100 * DAY, NOW]);
  // öndeki boş paket yok (parça başına 2 kayıt): her sync tek aralıklı
  expect(r.calls.filter((c) => c.startsWith('sync')).every((c) => c === 'sync:EURUSD:range')).toBe(true);
  // açık kayıt: giriş mumu parçada, hedefe değen mum parçadan sonra; yazılan kayıt hedefi görmüş
  const written = server.stored.get('open|EURUSD')!;
  expect(written.status).toBe('target');
  expect(written.end_time).toBe(NOW - 2 * DAY);
  // ilerleme: ürün 1/1, parça j/4, parça süresi
  const chunks = progress.filter((p) => p.phase === 'chunk');
  expect(chunks.map((p) => [p.symbolIndex, p.symbolCount, p.chunkIndex, p.chunkCount])).toEqual([[1, 1, 1, 4], [1, 1, 2, 4], [1, 1, 3, 4], [1, 1, 4, 4]]);
  expect(chunks.every((p) => typeof p.chunkMs === 'number')).toBe(true);
  expect(progress.map((p) => p.phase)).toEqual(['forward', 'load', 'chunk', 'chunk', 'chunk', 'chunk', 'symbol-done']);
});

test('motor: iptal parça sınırında durur, yazılanlar kalır, yeni başlatma kayıtlı scanned_from\'dan sürer', TAG, async () => {
  const server = new FakeServer(cursorsOf('EURUSD', NOW - 5 * DAY, NOW));
  const first = rig(server);
  const ctl = new AbortController();
  const res1 = await run(first, { signal: ctl.signal, onProgress: (p) => p.phase === 'chunk' && p.chunkIndex === 2 && ctl.abort() });
  expect(res1.cancelled).toBe(true);
  expect(res1.chunksDone).toBe(2);
  expect(first.scans).toHaveLength(2);
  const reached = NOW - 5 * DAY - 60 * DAY;
  for (const c of server.list()) expect(c.scanned_from).toBe(reached);
  // devam: ilk parça kayıtlı başlangıçta biter, eskiden taranan bölge yeniden taranmaz
  const second = rig(server);
  const res2 = await run(second);
  expect(res2.cancelled).toBe(false);
  expect(second.scans[0].to).toBe(reached);
  expect(second.scans.map((s) => (s.to - s.from) / DAY)).toEqual([30, 5]);
  for (const c of server.list()) expect(c.scanned_from).toBe(NOW - 100 * DAY);
  // tamamlanmış aralık: yalnız ileri tarama, mum yüklemesi ve parça yok
  const third = rig(server);
  const res3 = await run(third);
  expect(res3.chunksDone).toBe(0);
  expect(third.scans).toHaveLength(0);
  expect(third.loads).toHaveLength(0);
});

test('motor: worker boşluk (409) verirse ürün başarısız sayılır, öteki ürünler sürer; imleçsiz ürün no-cursor', TAG, async () => {
  // sunucudaki EURUSD başlangıcı istemcinin bildiğinden yeni (kural sürümü yeniden başladı gibi): parça sonu kayıtlı başlangıçtan önce kalır
  const server = new FakeServer([...cursorsOf('EURUSD', NOW - 1 * DAY, NOW), ...cursorsOf('GBPUSD', NOW - 5 * DAY, NOW)]);
  const known = [...cursorsOf('EURUSD', NOW - 5 * DAY, NOW), ...cursorsOf('GBPUSD', NOW - 5 * DAY, NOW)];
  const r = rig(server);
  const res = await run(r, { cursors: known, deps: { ...r.deps, forward: async (_s, c) => c } }, ['EURUSD', 'GBPUSD', 'XAUUSD']);
  expect(res.failed).toEqual([
    { symbol: 'EURUSD', reason: 'gap' },
    { symbol: 'XAUUSD', reason: 'no-cursor' },
  ]);
  expect(server.stored.has('open|EURUSD')).toBe(false);
  expect(server.stored.has('open|GBPUSD')).toBe(true);
  expect(res.cancelled).toBe(false);
});

test('motor: durdurma çalışan parçanın taraması sırasında gelirse parça yine yazılır, sonrakine geçilmez', TAG, async () => {
  const server = new FakeServer(cursorsOf('EURUSD', NOW - 5 * DAY, NOW));
  const r = rig(server);
  const ctl = new AbortController();
  const inner = r.deps.scan;
  const deps: BackwardDeps = { ...r.deps, scan: async (req) => (ctl.abort(), inner(req)) };
  const res = await run(r, { signal: ctl.signal, deps });
  expect(res.cancelled).toBe(true);
  expect(res.chunksDone).toBe(1);
  expect(server.syncs).toHaveLength(1);
  expect(server.list().every((c) => c.scanned_from === NOW - 35 * DAY)).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// eksik mumlar

/** `[a, b)` mumları eksik: yüklenen mumlardan çıkar, `missing` olarak bildirilir */
const withGap = (inner: BackwardDeps['loadCandles'], a: number, b: number, reason = 'error'): BackwardDeps['loadCandles'] => async (...args) => {
  const c = await inner(...args);
  return { ...c, bars: c.bars.filter((x) => x.time < a || x.time >= b), missing: [{ from: a, to: b, reason }] };
};

for (const reason of ['error', 'unavailable']) {
  test(`motor: eksik mumların (${reason}) ötesindeki hedef yazılmaz: işlem boşluğun başına kadar hesaplanır ve açık kalır (1227-A3.40)`, TAG, async () => {
    const server = new FakeServer(cursorsOf('EURUSD', NOW - 5 * DAY, NOW));
    const r = rig(server);
    // boşluk girişten (NOW − 6 gün) sonra, hedefe değen mumdan (NOW − 2 gün) önce: arada bir stop olmuş olabilir
    const a = NOW - 4 * DAY;
    await run(r, { deps: { ...r.deps, loadCandles: withGap(r.deps.loadCandles, a, NOW - 3 * DAY, reason) } });
    expect(server.stored.get('open|EURUSD')).toMatchObject({ status: 'open', result_r: null, end_time: null, checked_to: a });
    // boşluk dolunca yeniden hesaplanan kayıt hedefi görür
    const again = await run(rig(server), { cursors: cursorsOf('EURUSD', NOW - 5 * DAY, NOW) });
    expect(again.failed).toEqual([]);
    expect(server.stored.get('open|EURUSD')!.status).toBe('target');
  });
}

test('recheckOpen: girişten önceki boşluk sonucu etkilemez; giriş mumunun içindeki boşlukta kayıt giriş mumuna kadar hesaplanır (1227-A3.40)', TAG, () => {
  const bars = { D1: [], H4: flatBars(H4, NOW - 30 * DAY, NOW, NOW - 2 * DAY), H1: [], M15: [] };
  const missing = (from: number, to: number) => ({ D1: [], H4: [{ from, to }], H1: [], M15: [] });
  const entry = NOW - 6 * DAY;
  expect(recheckOpen([rec('open')], bars, NOW, missing(entry - DAY, entry))[0].status).toBe('target');
  expect(recheckOpen([rec('open')], bars, NOW, missing(entry - DAY, entry + 60))[0]).toMatchObject({ status: 'open', checked_to: entry + H4 });
  // öteki zaman diliminin boşluğu bu kaydın mumlarına dokunmaz
  expect(recheckOpen([rec('open')], bars, NOW, { D1: [], H4: [], H1: [{ from: entry, to: NOW }], M15: [] })[0].status).toBe('target');
});

/** Geriye taramanın bıraktığı işaret: kayıtlı aralık [NOW − 100 gün, NOW], işaret NOW − 70 günde */
const MARK = NOW - 70 * DAY;
const marked = (): ApiCursor[] => cursorsOf('EURUSD', NOW - 100 * DAY, NOW).map((c) => ({ ...c, partial_from: MARK }));

test('motor: işaretli boşluk dolduysa işaretten kayıtlı sona kadar yeniden taranır ve işaret kalkar; ikinci çalışmada tarama yok (1229-A1.1)', { tag: '@BKT-39' }, async () => {
  const server = new FakeServer(marked());
  const r = rig(server);
  const res = await run(r);
  expect(res.failed).toEqual([]);
  // 70 gün: 30 günlük parçalar, en yeniden en eskiye, bitişik
  expect(r.scans.map((s) => [s.from, s.to])).toEqual([[NOW - 30 * DAY, NOW], [NOW - 60 * DAY, NOW - 30 * DAY], [MARK, NOW - 60 * DAY]]);
  expect(r.loads).toHaveLength(5);
  for (const c of server.list()) expect([c.scanned_from, c.scanned_to, c.partial_from]).toEqual([NOW - 100 * DAY, NOW, null]);
  const again = rig(server);
  await run(again);
  expect([again.scans.length, again.loads.length]).toEqual([0, 0]);
});

test('motor: işaretli boşluğun bir kısmı hâlâ eksikse taranmaz, işaret kalır; bir sonraki M15 mumuna kadar mum da yüklenmez (1229-A1.1)', { tag: '@BKT-39' }, async () => {
  const server = new FakeServer(marked());
  const r = rig(server);
  const seen = new Map<string, number>();
  const gaps = { waits: (symbol: string, from: number) => seen.get(symbol) === from, note: (symbol: string, from: number) => void seen.set(symbol, from) };
  const deps = { ...r.deps, loadCandles: withGap(r.deps.loadCandles, NOW - 65 * DAY, NOW - 64 * DAY) };
  await run(r, { deps, gaps });
  expect([r.scans.length, r.loads.length, server.syncs.length]).toEqual([0, 5, 0]);
  expect(server.list().every((c) => c.partial_from === MARK)).toBe(true);
  await run(r, { deps, gaps });
  expect(r.loads).toHaveLength(5);
  // yeni mum: yeniden denenir; boşluk dolmuşsa işaret kalkar
  seen.clear();
  await run(r, { gaps });
  expect(server.list().every((c) => c.partial_from === null)).toBe(true);
});

test('motor: işaret aralık başından eskiyse o aralık için yeniden tarama yok; geriye parçanın yeni işareti aynı çalışmada denenmez (1229-A1.1)', { tag: '@BKT-39' }, async () => {
  const old = new FakeServer(marked());
  const a = rig(old);
  await run(a, {}, ['EURUSD'], NOW - 60 * DAY);
  expect([a.scans.length, a.loads.length]).toEqual([0, 0]);
  // yeni işaret: parça taraması boşluğun başını yazar; aynı mumlarla ikinci kez taranmaz, mumlar yeniden yüklenmez
  const server = new FakeServer(cursorsOf('EURUSD', NOW - 5 * DAY, NOW));
  const r = rig(server);
  await run(r, { deps: { ...r.deps, loadCandles: withGap(r.deps.loadCandles, NOW - 50 * DAY, NOW - 49 * DAY) } });
  expect([r.scans.length, r.loads.length]).toEqual([4, 5]);
  expect(server.list().every((c) => c.partial_from === NOW - 50 * DAY)).toBe(true);
});

test('motor: seçilen aralığın sonundan yeni, 12 aydan eski ya da aynı M15 mumunun içinde biten işaretli boşluk taranmaz (1229-A1.1)', { tag: '@BKT-39' }, async () => {
  // geçmiş aralık: işaret (NOW − 70 gün) aralık sonundan yeni
  const past = rig(new FakeServer(marked()));
  await run(past, { rangeEnd: NOW - 80 * DAY }, ['EURUSD'], NOW - 90 * DAY);
  expect([past.scans.length, past.loads.length]).toEqual([0, 0]);
  // 12 aydan eski işaret: mumlar o kadar geriye yüklenmez, boşluk "dolu" görünmemeli
  const old = cursorsOf('EURUSD', NOW - 400 * DAY, NOW).map((c) => ({ ...c, partial_from: NOW - 380 * DAY }));
  const far = rig(new FakeServer(old));
  await run(far, {}, ['EURUSD'], NOW - 500 * DAY);
  expect(far.scans).toHaveLength(0);
  expect(applyPlan(old, ['EURUSD'], HISTORY_FORMS, NOW - 500 * DAY, NOW, NOW)).toMatchObject({ needed: [], chunks: 0 });
  // M5 boşluğu 5 dakikada başlar: işaret = kayıtlı son, bunu ileri tarama sürdürür
  const cut = NOW - 1800 + 300;
  const edge = cursorsOf('EURUSD', NOW - 100 * DAY, cut).map((c) => ({ ...c, partial_from: cut }));
  expect(applyPlan(edge, ['EURUSD'], HISTORY_FORMS, NOW - 90 * DAY, NOW, NOW)).toMatchObject({ needed: [], chunks: 0 });
});

test('applyPlan: işaretli ürün "Uygula" ile yeniden taranır (parçalar sayılır); boşluk az önce denendiyse ya da aralığın dışındaysa taranmaz (1229-A1.1)', { tag: '@BKT-39' }, () => {
  const plan = (start: number, end: number, waits?: (s: string, from: number) => boolean) => applyPlan(marked(), ['EURUSD'], HISTORY_FORMS, start, end, NOW, undefined, waits);
  expect(plan(NOW - 90 * DAY, NOW)).toMatchObject({ needed: ['EURUSD'], done: 0, chunks: 3 });
  expect(plan(NOW - 90 * DAY, NOW, (s, from) => s === 'EURUSD' && from === MARK)).toMatchObject({ needed: [], done: 1, chunks: 0 });
  expect(plan(NOW - 60 * DAY, NOW)).toMatchObject({ needed: [], done: 1, chunks: 0 });
  expect(plan(NOW - 90 * DAY, NOW - 80 * DAY)).toMatchObject({ needed: [], done: 1, chunks: 0 });
  // geriye eksiği de olan ürün bir kez sayılır, parçalar toplanır
  const both = cursorsOf('EURUSD', NOW - 80 * DAY, NOW).map((c) => ({ ...c, partial_from: MARK }));
  expect(applyPlan(both, ['EURUSD'], HISTORY_FORMS, NOW - 100 * DAY, NOW, NOW)).toMatchObject({ needed: ['EURUSD'], done: 0, chunks: 4 });
});

test('şerit metni: tekil ve çoğul (en, de; 1209-B16.2)', { tag: '@BKT-37' }, () => {
  expect(translate('en', 'btf.back.products', { count: 1 })).toBe('1 product');
  expect(translate('en', 'btf.back.products', { count: 2 })).toBe('2 products');
  expect(translate('de', 'btf.back.products', { count: 1 })).toBe('1 Produkt');
  expect(translate('de', 'btf.back.products', { count: 2 })).toBe('2 Produkte');
  expect(translate('en', 'btf.back.trades', { count: 1, n: '1' })).toBe('1 trade');
  expect(translate('tr', 'btf.back.products', { count: 2 })).toBe('2 ürün');
});


test('1213-A1.4.3: tamamı taranmış ürün bir daha planlanmaz (backwardPlan done sayar)', { tag: '@BKT-39' }, () => {
  const cursors = cursorsOf('EURUSD', NOW - 100 * DAY, NOW);
  const plan = backwardPlan(cursors, ['EURUSD'], HISTORY_FORMS, NOW - 90 * DAY, NOW);
  expect(plan).toMatchObject({ needed: [], done: 1, chunks: 0 });
  expect(applyPlan(cursors, ['EURUSD'], HISTORY_FORMS, NOW - 90 * DAY, NOW, NOW)).toMatchObject({ needed: [], done: 1 });
});

test('applyPlan: imleç aralık sonunun gerisindeyse ileri kısım taranır; az önce denetlenen, bir saat içindeki ve geçmişte biten aralık taranmaz', { tag: '@BKT-39' }, () => {
  const old = cursorsOf('EURUSD', NOW - 100 * DAY, NOW - 3 * DAY);
  const start = NOW - 90 * DAY;
  expect(backwardPlan(old, ['EURUSD'], HISTORY_FORMS, start, NOW).needed).toEqual([]);
  expect(applyPlan(old, ['EURUSD'], HISTORY_FORMS, start, NOW + DAY, NOW)).toMatchObject({ needed: ['EURUSD'], done: 0 });
  expect(applyPlan(old, ['EURUSD'], HISTORY_FORMS, start, NOW + DAY, NOW, () => true).needed).toEqual([]);
  // Aralık imlecin gerisinde bitiyor: yeni mum gerekmez
  expect(applyPlan(old, ['EURUSD'], HISTORY_FORMS, start, NOW - 10 * DAY, NOW).needed).toEqual([]);
  expect(applyPlan(cursorsOf('EURUSD', NOW - 100 * DAY, NOW - FRESH_SEC), ['EURUSD'], HISTORY_FORMS, start, NOW + DAY, NOW).needed).toEqual([]);
});

test('applyPlan: aralığın son gününde açılan işlem de kayda girsin: imleç aralık sonundan bir gün ileri gitmeden güncel sayılmaz (1213-A1.4.4.1)', { tag: '@BKT-39' }, () => {
  // Giriş mumu (en uzun: D1) aralık sonundan sonra kapanabilir; ileri tarama işlemi ancak mum kapanınca kaydeder
  const start = NOW - 90 * DAY;
  const end = NOW - 10 * DAY;
  expect(applyPlan(cursorsOf('EURUSD', NOW - 100 * DAY, end), ['EURUSD'], HISTORY_FORMS, start, end, NOW).needed).toEqual(['EURUSD']);
  expect(applyPlan(cursorsOf('EURUSD', NOW - 100 * DAY, end + DAY), ['EURUSD'], HISTORY_FORMS, start, end, NOW).needed).toEqual([]);
});

test('stripState: "henüz taranmadı" durumu yok; taranıyor > bitti > durduruldu > zaten taranmış', { tag: '@BKT-39' }, () => {
  const none = { running: false, cancelled: false, justDone: false, cached: false };
  expect(stripState(none)).toBe('none');
  expect(stripState({ ...none, cached: true })).toBe('cached');
  expect(stripState({ ...none, cancelled: true, cached: true })).toBe('stopped');
  expect(stripState({ ...none, justDone: true, cancelled: true })).toBe('done');
  expect(stripState({ ...none, running: true, justDone: true })).toBe('running');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Kural sürümü artınca eski yanlış kayıt onarılır (1227-A3.40)

for (const raised of [true, false]) {
  test(`kural sürümü ${raised ? 'arttı: eski sürümle yanlış yazılmış bitmiş kayıt 10 günden eskiyse bile "Uygula" ile gerçek sonuca döner' : 'artmadı: aynı kayıt yanlış kalır (denetim)'}`, TAG, async () => {
    // Gerçek alış Cypher'i: giriş 1765915200, stop ile bitiş 1765958400; eski tarama eksik mumun ötesinde TP1 + TP2 yazmıştı
    const fx = cypherCase();
    const { bars } = fx;
    const settings = { trend: fx.trend, entryRule: true };
    const now = bars[bars.length - 1].time + H4;
    const entry = CYPHER_ENTRY;
    expect(now - entry).toBeGreaterThan(10 * DAY);
    const version = RULE_VERSION.CYP;
    const old = raised ? version - 1 : version;
    const input = { H4: { bars, missing: [] }, D1: { bars: fx.d1, missing: [] } };
    const scan = (from: number, to: number) => {
      const res = runHistoryScan({ id: 1, symbol: fx.symbol, input, from, to, trend: settings.trend, entryRule: true, open: [], forms: ['CYP'] });
      if (!res.ok) throw new Error('scan failed');
      return res.trades;
    };
    const truth = scan(entry - DAY, now).find((t) => t.entry_time === entry)!;
    expect(truth).toMatchObject({ status: 'stopped', end_time: CYPHER_END });

    // Worker'ın yazım kuralları: `formation_history_db` taklidi (gerçeği: test_formation_history_db.py)
    const state: FormationHistoryState = {};
    const sync = (over: Record<string, unknown>): ApiCursor[] => {
      const res = handleFormationHistory(state, () => true, 'POST', ['formation-history', '1', 'sync'], new URLSearchParams(), { set_key: 'k', settings: {}, symbol: fx.symbol, ...over });
      expect(res.status).toBe(200);
      return (res.body as { cursors: ApiCursor[] }).cursors.map((c) => ({ ...c }));
    };
    const wrong = { ...truth, rule_version: old, status: 'tp12', stop_by: null, result_r: 2, end_time: entry + 20 * H4, checked_to: now };
    const cursors = sync({ versions: { CYP: old }, scanned_from: now - 60 * DAY, scanned_to: now, complete_to: now, trades: [wrong] });

    const candles: Partial<Record<string, FormationBar[]>> = { D1: fx.d1, H4: bars, M15: [{ ...bars[bars.length - 1], time: now - 900 }] };
    const res = await runBackwardScan({
      symbols: [fx.symbol], settings, setKey: 'k', cursors, rangeStart: now - 20 * DAY, now, end: now, signal: new AbortController().signal, forms: ['CYP'],
      deps: {
        // ileri tarama (`scanSymbol`): imleç eskiyse son 10 gün yeni sürümle
        forward: async (symbol, known) => {
          const plan = scanPlan(known, symbol, ['CYP'], now);
          return plan.stale.length === 0 ? known : sync({ versions: { CYP: version }, scanned_from: plan.from, scanned_to: now, complete_to: now, trades: scan(plan.from, now) });
        },
        loadCandles: async (_symbol, tf) => ({ bars: candles[tf] ?? [], missing: [], liveFrom: null }),
        scan: async (request) => ({ id: request.id, ok: true, ms: 1, trades: scan(request.from, request.to) }),
        sync: async (body) => sync(body as unknown as Record<string, unknown>),
      },
    });
    expect(res.failed).toEqual([]);
    const stored = state['1'].k.trades[truth.key];
    expect(Object.keys(state['1'].k.trades)).toContain(truth.key);
    if (raised) expect(stored).toMatchObject({ rule_version: version, status: 'stopped', end_time: truth.end_time, result_r: truth.result_r });
    else expect(stored).toMatchObject({ rule_version: version, status: 'tp12', result_r: 2 });
  });
}
