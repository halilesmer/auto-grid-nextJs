/**
 * Ortak çekirdek, tek ve sabit hedef (1203-P1 Adım 2; 1203-P1.1, P1.2, P1.3, P1.7): `tradeStatusOf`'un sabit fiyatlı hedefi ve tek hedef kipi,
 * stop istisnası kancası, `recheck` eşdeğerliği, `withTrade`'in Not-SL ATR mumu, Geçmiş'in `target` sonucu ve kartın tek hedef görünümü.
 *
 * Kurallar (plan §3): tek hedef alınınca durum `target`, işlemin tamamı kapanır, `endIdx` yazılır. Sabit hedefte "yeni uç mumunda hedef sayılmaz"
 * kuralı yoktur. Aynı mumda stop ve hedef = stop; stop kapanışla, Not-SL fitille; iki sabit hedefte TP1'den sonra stop girişe çekilir.
 * Bu PR'da çekirdeği çağıran formasyon yok; testler çekirdeği sentetik mumlarla doğrudan çağırır.
 */
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { isEnded, recheck, resultR, toRecord, type ShownTrade } from '../../src/lib/formation/history';
import { endedLabelOf, resultKindOf } from '../../src/lib/formation/historyView';
import { buildEnv } from '../../src/lib/formation/reasons';
import { singleOutcomesOf } from '../../src/lib/formation/trade';
import { withTrade } from '../../src/lib/formation/tradeApply';
import { singleTargetView } from '../../src/lib/formation/tradeView';
import { defineStopException, rerun, runOf, tradeStatusOf, type TradeStatus } from '../../src/lib/formation/tradeStatus';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';
import { FIXTURE_TREND } from '../fixtures/formation-trend';
import { H4, barsOf, plain, walk, type Row } from '../fixtures/formation-rows';

const core = (title: string, fn: () => void) => test(title, { tag: '@FRM-54' }, fn);

/** Alış: giriş 100 (giriş mumu 0), stop 95 (kapanış), Not-SL 93 (fitil), hedef 110 */
const BUY = { side: 'buy' as const, entry: 100, stop: 95, emergencyStop: 93 };
const bars = (rows: Row[]): FormationBar[] => barsOf(rows);
/** Girişten sonraki mumlar: ilk satır giriş mumu */
const run = (rows: Row[], fixed: { tp1: number; tp2?: number }, extra: Partial<Parameters<typeof tradeStatusOf>[0]> = {}) =>
  tradeStatusOf({ bars: bars(rows), entryIdx: 0, ...BUY, fixed, ...extra } as Parameters<typeof tradeStatusOf>[0]);

core('Tek hedef alınınca durum target olur, endIdx ve tp1Fill yazılır', () => {
  const s = run([plain(100, 100), plain(100, 104), [104, 110.5, 103, 109]], { tp1: 110 });
  expect(s.kind).toBe('target');
  expect(s.endIdx).toBe(2);
  expect(s.tp1Fill).toBe(110);
  // stop girişe çekilmez: tek hedefte kalan pozisyon yok
  expect(s.stopMovedIdx).toBeUndefined();
});

core('Hedef ve stop gelmeden durum open kalır, endIdx yok', () => {
  const s = run([plain(100, 100), plain(100, 104), plain(104, 102)], { tp1: 110 });
  expect(s.kind).toBe('open');
  expect(s.endIdx).toBeUndefined();
  expect(s.stopNow).toBe(95);
});

core('Sabit hedefte yeni uç mumu hedefi saymaz kuralı uygulanmaz (1203-P1.2)', () => {
  // 1. mum fitili 96'ya iner (yeni uç, girişin aleyhine), aynı mum 110'a da değer: sabit hedef sayılır
  const s = run([plain(100, 100), [100, 110.2, 96, 108]], { tp1: 110 });
  expect(s.kind).toBe('target');
  expect(s.endIdx).toBe(1);
});

core('Aynı mumda stop ve hedef: stop sayılır', () => {
  const s = run([plain(100, 100), [100, 111, 94, 94.5]], { tp1: 110 });
  expect(s.kind).toBe('stopped');
  expect(s.stopBy).toBe('close');
  expect(s.endIdx).toBe(1);
});

core('Not-SL fitili hedeften önce gelirse stop (fitil)', () => {
  const s = run([plain(100, 100), [100, 101, 92.5, 97]], { tp1: 110 });
  expect(s.kind).toBe('stopped');
  expect(s.stopBy).toBe('wick');
});

core('Stopun berisinde fitil, kapanış stopun berisinde: stop değil', () => {
  const s = run([plain(100, 100), [100, 101, 94, 96], [96, 110.1, 95.5, 109]], { tp1: 110 });
  expect(s.kind).toBe('target');
  expect(s.endIdx).toBe(2);
});

core('İki sabit hedef: TP1 sonra başa baş, TP2 sabit fiyatta (bayrak gibi)', () => {
  const a = run([plain(100, 100), [100, 106, 99, 105], [105, 112.5, 104, 112]], { tp1: 105.5, tp2: 112 });
  expect(a.kind).toBe('tp12');
  expect(a.tp1Fill).toBe(105.5);
  expect(a.tp2Fill).toBe(112);
  expect(a.stopMovedIdx).toBe(1);
  expect(a.endIdx).toBe(2);
  const b = run([plain(100, 100), [100, 106, 99, 105], [105, 106, 98, 99]], { tp1: 105.5, tp2: 112 });
  expect(b.kind).toBe('breakeven');
  expect(b.endIdx).toBe(2);
});

core('Satışta tek hedef aynalı çalışır', () => {
  const rows: Row[] = [plain(100, 100), [100, 101, 89.5, 91]];
  const s = tradeStatusOf({ bars: bars(rows), entryIdx: 0, side: 'sell', entry: 100, stop: 105, emergencyStop: 107, fixed: { tp1: 90 } });
  expect(s.kind).toBe('target');
  expect(s.endIdx).toBe(1);
});

core('Hedef girişin zarar tarafındaysa sayılmaz (1120-A35.1 koruması sabit hedefte de)', () => {
  const s = run([plain(100, 100), [100, 101, 97, 99]], { tp1: 98 });
  expect(s.kind).toBe('open');
});

// Stop istisnası (1203-P1.7, yalnız CDT kullanacak): kanca kayıtla bağlanır, girdisi veridir; `recheck` aynı sonucu verir
defineStopException('test-hold-until', (b, k, params) => k < params.until);

core('Stop istisnası: istisnalı kapanış stop değildir, sonraki kapanış stoptur; Not-SL istisnasız', () => {
  const rows: Row[] = [plain(100, 100), [100, 101, 94.5, 94.8], [94.8, 96, 94, 94.2]];
  const held = run(rows, { tp1: 110 }, { stopException: { kind: 'test-hold-until', params: { until: 2 } } });
  expect(held.kind).toBe('stopped');
  expect(held.endIdx).toBe(2);
  const plainStop = run(rows, { tp1: 110 });
  expect(plainStop.endIdx).toBe(1);
  const wick = run([plain(100, 100), [100, 101, 92, 94.8]], { tp1: 110 }, { stopException: { kind: 'test-hold-until', params: { until: 5 } } });
  expect(wick.kind).toBe('stopped');
  expect(wick.stopBy).toBe('wick');
});

core('Bilinmeyen stop istisnası sessizce yok sayılmaz', () => {
  expect(() => run([plain(100, 100), plain(100, 101)], { tp1: 110 }, { stopException: { kind: 'yok', params: {} } })).toThrow(/yok/);
});

core('rerun: bu istemcinin tanımadığı istisnalı kayıt atlanır (null), tarama bozulmaz', () => {
  const rows: Row[] = [plain(100, 100), plain(100, 101)];
  const s = run(rows, { tp1: 110 }, { stopException: { kind: 'test-hold-until', params: { until: 3 } } });
  const r = { ...runOf(s)!, stopException: { kind: 'yeni-istemcinin-kurali', params: {} } };
  expect(rerun(r, bars(rows))).toBeNull();
  expect(rerun(runOf(s)!, bars(rows))?.kind).toBe('open');
});

core('TradeRun sabit hedefi ve istisnayı taşır; Fib alanları yoktur', () => {
  const s = run([plain(100, 100), plain(100, 101)], { tp1: 110 }, { stopException: { kind: 'test-hold-until', params: { until: 3 } } });
  const r = runOf(s)!;
  expect(r.fixed).toEqual({ tp1: 110 });
  expect(r.stopException).toEqual({ kind: 'test-hold-until', params: { until: 3 } });
  expect(r.from).toBeUndefined();
  expect(r.targets).toBeUndefined();
});

/** Kaydedilecek işlem: aday + run (form yalnız kayıt anahtarı için; çekirdekte formasyon yok) */
function shownOf(status: TradeStatus, rows: Row[], over: Partial<Candidate['trade']> = {}): ShownTrade {
  const b = bars(rows);
  const candidate: Candidate = {
    code: 'GAR', side: 'buy', tf: 'H4', points: { A: { time: b[0].time, price: 100 } }, checks: [], drawings: [], verdict: 'valid',
    trade: { entry: 100, stop: 95, emergencyStop: 93, tp1: 110, reason: {}, status, entryIdx: 0, single: true, ...over },
  };
  return { form: 'GAR', tf: 'H4', key: `buy|${b[0].time}|100`, points: 'A', verdict: 'valid', candidate, run: runOf(status)!, entryTime: b[0].time, validAt: b[0].time + H4 };
}

core('Geçmiş: target bitmiştir, R = (hedef − giriş) / risk, tp2 = null; recheck aynı sonucu verir', () => {
  expect(isEnded('target', false, false)).toBe(true);
  const rows: Row[] = [plain(100, 100), plain(100, 104), [104, 110.5, 103, 109], plain(109, 112)];
  const status = run(rows, { tp1: 110 });
  const rec = toRecord(shownOf(status, rows), 'EURUSD', bars(rows))!;
  expect(rec.status).toBe('target');
  expect(rec.tp1).toBe(110);
  expect(rec.tp2).toBeNull();
  expect(rec.end_time).toBe(bars(rows)[2].time);
  expect(rec.result_r).toBeCloseTo(2, 10);
  // kayıttaki run ile yeniden: aynı durum, aynı bitiş
  const again = recheck(rec, bars(rows))!;
  expect(again.status).toBe('target');
  expect(again.end_time).toBe(rec.end_time);
  // kısmi mumlarla önce açık, sonra hedef
  const early = recheck(rec, bars(rows.slice(0, 2)))!;
  expect(early.status).toBe('open');
  expect(early.result_r).toBeNull();
});

core('Geçmiş: tek hedefte stop −1, istisnalı stop recheck ile aynı mumda', () => {
  const rows: Row[] = [plain(100, 100), [100, 101, 94.5, 94.8], [94.8, 96, 94, 94.2]];
  const status = run(rows, { tp1: 110 }, { stopException: { kind: 'test-hold-until', params: { until: 2 } } });
  const rec = toRecord(shownOf(status, rows), 'EURUSD', bars(rows))!;
  expect(rec.status).toBe('stopped');
  expect(rec.end_time).toBe(bars(rows)[2].time);
  expect(rec.result_r).toBe(-1);
  expect(resultR(rec, status)).toBe(-1);
});

core('Geçmiş görünümü: target sonucu "target", kart etiketi R ile', () => {
  expect(resultKindOf('target')).toBe('target');
  const rows: Row[] = [plain(100, 100), [100, 110.5, 99, 110]];
  const hit = run(rows, { tp1: 110 });
  const label = endedLabelOf(shownOf(hit, rows).candidate);
  expect(label?.kind).toBe('target');
  expect(label?.r).toBeCloseTo(2, 10);
  const stopRows: Row[] = [plain(100, 100), [100, 101, 94, 94.5]];
  const stop = endedLabelOf(shownOf(run(stopRows, { tp1: 110 }), stopRows).candidate);
  expect(stop).toEqual({ kind: 'stop', r: -1 });
  expect(endedLabelOf(shownOf(run([plain(100, 100)], { tp1: 110 }), [plain(100, 100)]).candidate)).toBeNull();
});

core('Tek hedef sonuçları: stop −1, hedef = kâr/zarar oranı', () => {
  expect(singleOutcomesOf({ entry: 100, stop: 95, tp1: 110 }, 'buy')).toEqual({ stop: -1, target: 2 });
  expect(singleOutcomesOf({ entry: 100, stop: 105, tp1: 90 }, 'sell')).toEqual({ stop: -1, target: 2 });
  expect(singleOutcomesOf({ entry: 100, stop: 95, tp1: null }, 'buy')).toBeNull();
});

test('Kart görünümü (tek hedef): etiket Hedef, ✓ ve gelmedi; iki hedef metinleri yok', { tag: ['@FRM-54', '@FRM-39'] }, () => {
  const view = (rows: Row[]) => singleTargetView(shownOf(run(rows, { tp1: 110 }), rows).candidate.trade!, 'buy');
  const open = view([plain(100, 100), plain(100, 104)]);
  expect(open).toMatchObject({ label: 'formation.trade.target', state: undefined, status: 'formation.trade.status.open', sub: 'formation.trade.status.open.sub.single', crvLabel: 'formation.trade.crv.single', crvMissing: 'formation.trade.crv.missing.single', hdl02: 'formation.trade.hdl02.single' });
  expect(open.outcomes.map((o) => [o.key, o.r, o.active, o.dim])).toEqual([['stop', -1, false, false], ['target', 2, false, false]]);
  const hit = view([plain(100, 100), [100, 110.5, 99, 110]]);
  expect(hit).toMatchObject({ state: 'taken', status: 'formation.trade.status.target', sub: 'formation.trade.status.target.sub' });
  expect(hit.outcomes.map((o) => [o.key, o.label, o.active, o.dim])).toEqual([['stop', 'formation.trade.outcome.stop', false, true], ['target', 'formation.trade.outcome.target.done', true, false]]);
  const stop = view([plain(100, 100), [100, 101, 94, 94.5]]);
  expect(stop).toMatchObject({ state: 'missed', status: 'formation.trade.status.stopped', sub: 'formation.trade.status.stopped.close' });
  expect(stop.outcomes.map((o) => [o.key, o.active, o.dim])).toEqual([['stop', true, false], ['target', false, true]]);
  for (const v of [open, hit, stop]) expect(JSON.stringify(v)).not.toMatch(/tp2|tp12|breakeven|share/);
});

// Not-SL ATR mumu (1203-P1.3): kapanışla girişte giriş mumunun ATR'si (kapanışta bilinir), dokunuşla girişte önceki mumun ATR'si
core('withTrade: sabit hedefli run, Not-SL ATR mumu giriş türüne göre', () => {
  const rows: Row[] = [...walk(100, Array.from({ length: 40 }, (_, i) => 100 + (i % 2 === 0 ? 1.5 : -1.5) * (1 + i / 20)))];
  const b = bars(rows);
  const ctx = new FormationContext('TEST', { H4: { bars: b, missing: [] } }, { trend: FIXTURE_TREND });
  const t = b[b.length - 1].time + H4;
  const env = buildEnv(ctx, t, 'H4')!;
  const atr = env.views.get('H4')!.atr;
  const entryIdx = 30;
  expect(atr[entryIdx]).not.toBe(atr[entryIdx - 1]);
  const cand: Candidate = { code: 'OBO', side: 'buy', tf: 'H4', points: {}, checks: [], drawings: [], verdict: 'valid' };
  const input = { entry: b[entryIdx].close, stop: b[entryIdx].close - 20, tp1: b[entryIdx].close + 50, reason: {} };
  const byClose = withTrade(cand, env, 'H4', input, false, { entryIdx, fixed: true, entryBy: 'close' }).trade!;
  expect(byClose.emergencyStop).toBeCloseTo(input.stop - atr[entryIdx]!, 10);
  expect(byClose.entryIdx).toBe(entryIdx);
  expect(byClose.single).toBe(true);
  expect(byClose.status?.kind).toBe('open');
  expect(runOf(byClose.status!)?.fixed).toEqual({ tp1: input.tp1 });
  const byTouch = withTrade(cand, env, 'H4', input, false, { entryIdx, fixed: true, entryBy: 'touch' }).trade!;
  expect(byTouch.emergencyStop).toBeCloseTo(input.stop - atr[entryIdx - 1]!, 10);
  // iki sabit hedef: tek değil, run TP2'yi taşır
  const two = withTrade(cand, env, 'H4', { ...input, tp2: input.tp1 + 10 }, false, { entryIdx, fixed: true, entryBy: 'close' }).trade!;
  expect(two.single).toBeUndefined();
  expect(runOf(two.status!)?.fixed).toEqual({ tp1: input.tp1, tp2: input.tp1 + 10 });
  // girişten önce: formasyon tek hedefi bildirir (TradeInput.single), kart "Hedef" der
  const before = withTrade(cand, env, 'H4', { entry: null, stop: null, tp1: null, reason: {}, single: true }, false).trade!;
  expect(before.single).toBe(true);
  // hedefsiz girişte durum yok (kayda girmez)
  const none = withTrade(cand, env, 'H4', { ...input, tp1: null }, false, { entryIdx, fixed: true, entryBy: 'close' }).trade!;
  expect(none.status).toBeUndefined();
  expect(none.entryIdx).toBeUndefined();
});
