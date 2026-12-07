/**
 * Trend durumu seri başına bir kez (FRM-58, 1205-A2): bağlamın her serisi için tek bir trend koşusu (`TrendTape`) her mumdan sonraki durumu tutar.
 * Ortamın trendi (`prefixTrend`) ve formasyonların "idx mumuna kadar trend yönü" (`formationTrendDir`) bu şeritten okunur. Önceden her erken kapanış
 * trendi 0'dan yeniden kurdu: kural B her giriş kapanışında bir önceki taramayı koşturur ve kapanışlar geriye doğru istenir.
 * Süre yerine iş sayacı ölçülür (`trendWork.steps`: bütün koşuların mum adımları). Seri, mock worker'ın M15 sayfasıdır (sinüs mumları, sabit saat), trend
 * ayarı sayfanın varsayılanı (`DEFAULT_TREND_SETTINGS`). Değerler birebir aynı kalır: yön ve trend modeli sıfırdan kurulanla karşılaştırılır.
 */
import { isDeepStrictEqual } from 'node:util';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { DEFAULT_TREND_SETTINGS, type ContextTimeframe } from '../../src/lib/formation/params';
import { buildEnvWithoutZones, shareEnv } from '../../src/lib/formation/reasons';
import { LOAD_DAYS } from '../../src/lib/formation/requests';
import { scanFormations } from '../../src/lib/formation/scan';
import { clearShownMemo } from '../../src/lib/formation/shownTrade';
import { trendWork } from '../../src/lib/formation/trd';
import { formationTrend, formationTrendDir } from '../../src/lib/formation/trdFormation';
import type { FormationBar } from '../../src/lib/formation/types';
import { splitDaily } from '../../src/lib/formation/weekly';
import { DAY_SEC } from '../../src/lib/serverTime';

/** Mock worker'ın mumları (e2e/fixtures/mock-worker.ts, formasyon serisi): sinüs, D1 dışında hafta sonu yok */
const mid = (t: number) => 97 + 2 * Math.sin(t / 43200) + 0.3 * Math.sin(t / 2700);
function mockBars(tf: number, from: number, to: number): FormationBar[] {
  const out: FormationBar[] = [];
  for (let t = Math.ceil(from / tf) * tf; t < to; t += tf) {
    const wd = new Date(t * 1000).getUTCDay();
    if (tf < 86400 && (wd === 0 || wd === 6)) continue;
    const open = mid(t);
    const close = mid(t + tf);
    out.push({ time: t, open: Number(open.toFixed(3)), high: Number((Math.max(open, close) + 0.05).toFixed(3)), low: Number((Math.min(open, close) - 0.05).toFixed(3)), close: Number(close.toFixed(3)) });
  }
  return out;
}

/** M15 sayfasının bağlamı (dört zaman dilimi ve W1, sayfanın yükleme günleri), tarama zamanı ve yüklenen mum sayısı */
function m15Page(nowIso: string): { ctx: FormationContext; at: number; loaded: number } {
  const now = Date.parse(nowIso) / 1000;
  const dayEnd = Math.floor(now / DAY_SEC) * DAY_SEC + DAY_SEC;
  const from = (days: number) => dayEnd - days * DAY_SEC;
  const upTo = (bars: FormationBar[], tf: number) => bars.filter((b) => b.time <= Math.floor(now / tf) * tf);
  const d1 = mockBars(86400, from(LOAD_DAYS.D1), dayEnd).filter((b) => b.time <= now);
  const h4 = upTo(mockBars(14400, from(LOAD_DAYS.H4), dayEnd), 14400);
  const h1 = upTo(mockBars(3600, from(LOAD_DAYS.H1), dayEnd), 3600);
  const m15 = upTo(mockBars(900, from(LOAD_DAYS.M15), dayEnd), 900);
  const daily = splitDaily(d1, []);
  const input = { D1: daily.d1, W1: daily.w1, H4: { bars: h4, missing: [] }, H1: { bars: h1, missing: [] }, M15: { bars: m15, missing: [] } } as ContextInput;
  const loaded = daily.d1.bars.length + daily.w1.bars.length + h4.length + h1.length + m15.length;
  return { ctx: new FormationContext('USOUSD', input, { trend: DEFAULT_TREND_SETTINGS }), at: m15[m15.length - 1].time, loaded };
}

const PAGE = '2026-12-04T12:21:00Z';

test('FRM-58: soğuk taramada trend her seri için bir kez koşar (M15 mock sayfası, varsayılan trend)', { tag: '@FRM-58' }, () => {
  const { ctx, at, loaded } = m15Page(PAGE);
  clearShownMemo();
  trendWork.steps = 0;
  scanFormations(ctx, at);
  // Şerit (seri başına bir koşu ve uzun bacak kuralının iç koşusu): yüklenen mumların ~1,07 katı (5 398). Önceden: her erken kapanış için yeni koşu (~196 000 adım,
  // yüklenen mumların ~39 katı); 1203-P1.16'ya kadar LIB, CDT, 2618 ve OBO'nun kendi yön koşuları da (`trendDirAt`, 15 846 adım ≈ 3,1 kat).
  expect(trendWork.steps, `adım ${trendWork.steps}, yüklenen mum ${loaded}`).toBeLessThanOrEqual(2 * loaded);
});

test('FRM-58: bağlam önekindeki trend yönü şeritten okunur ve sıfırdan kurulanla aynıdır', { tag: '@FRM-58' }, () => {
  const { ctx } = m15Page(PAGE);
  for (const tf of ['H1', 'M15'] as ContextTimeframe[]) {
    const full = ctx.series(tf)!;
    const dur = TIMEFRAME_SEC[tf];
    const n = full.bars.length;
    // erken kapanışlar geriye doğru (kural B'nin sırası), her görünümde birkaç idx
    const ends = Array.from({ length: 24 }, (_, j) => n - 1 - j * Math.floor(n / 30)).filter((e) => e > 40);
    const asked: { view: NonNullable<ReturnType<FormationContext['view']>>; idx: number; dir: ReturnType<typeof formationTrendDir> }[] = [];
    trendWork.steps = 0;
    for (const e of ends) {
      const view = ctx.view(tf, full.bars[e].time + dur)!;
      for (const idx of [e, e - 1, e - 7, Math.floor(e / 2), 3]) asked.push({ view, idx, dir: formationTrendDir(view, idx) });
    }
    // bir koşu ve iç koşusu: serinin en çok iki katı adım (önceden her çağrı 0'dan kurdu: ~120 çağrı × ortalama yarım seri × 2)
    expect(trendWork.steps, `${tf}: adım ${trendWork.steps}, seri ${n}`).toBeLessThanOrEqual(2 * n);
    // kâhin: aynı görünüm ve idx için sıfırdan kurulan trendin yönü
    for (const a of asked) expect(a.dir, `${tf} görünüm ${a.view.bars.length} idx ${a.idx}`).toBe(formationTrend(a.view, a.idx).dir);
  }
});

test('FRM-58: ortamın trendi geriye doğru istenen kapanışlarda yeniden koşmaz ve sıfırdan kurulanla aynıdır', { tag: '@FRM-58' }, () => {
  const { ctx } = m15Page(PAGE);
  const tf: ContextTimeframe = 'M15';
  const full = ctx.series(tf)!;
  const dur = TIMEFRAME_SEC[tf];
  const n = full.bars.length;
  const ends = Array.from({ length: 40 }, (_, j) => n - 1 - j * Math.floor(n / 45)).filter((e) => e > 40);
  shareEnv(ctx, () => {
    trendWork.steps = 0;
    const got = ends.map((e) => buildEnvWithoutZones(ctx, full.bars[e].time + dur, tf)!.trends.get(tf)!);
    // önceden her erken kapanış yeni bir koşu açtı (en çok 4 koşu saklanır): ~40 koşu × ortalama yarım seri × 2
    expect(trendWork.steps, `adım ${trendWork.steps}, seri ${n}`).toBeLessThanOrEqual(2 * n);
    ends.forEach((e, j) => expect(isDeepStrictEqual(got[j], formationTrend(ctx.view(tf, full.bars[e].time + dur)!)), `kapanış ${e}`).toBe(true));
  });
});
