/**
 * Formasyon taramasının iş yükü (FRM-56, 1204-A2.5): ortak işlem çekirdeği eski taban adaylarını sınırlı işle bulur.
 * Süre yerine iş sayacı ölçülür (duvar saati Mac'te ve CI'da gürültülü). Seri, mock worker'ın M15 sayfasıdır (sinüs mumları, sabit saat), trend ayarı sayfanın
 * varsayılanı (`DEFAULT_TREND_SETTINGS`): golden'daki `fixtureTrend` bu yükü göstermiyordu (2,06× yerine 1,7× ölçülmüştü).
 *
 * Kök neden: kural B her giriş kapanışında önceki bir taramayı yeniden koşturur; her tarama `earlierIndexOf` ile eski tabanları sorar. Dizin bugüne kadar
 * gördüğü bütün tabanları her sorguda baştan gezdi; 4 sayfada 1,17 M girdi gezilip 88 k taban döndü (13×).
 */
import { expect, test } from '@playwright/test';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { LOAD_DAYS } from '../../src/lib/formation/requests';
import { scanFormations } from '../../src/lib/formation/scan';
import { tradeSelectWork } from '../../src/lib/formation/tradeSelect';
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

/** M15 sayfasının bağlamı (dört zaman dilimi, sayfanın yükleme günleri) ve tarama zamanı */
function m15Page(nowIso: string): { ctx: FormationContext; at: number } {
  const now = Date.parse(nowIso) / 1000;
  const dayEnd = Math.floor(now / DAY_SEC) * DAY_SEC + DAY_SEC;
  const from = (days: number) => dayEnd - days * DAY_SEC;
  const upTo = (bars: FormationBar[], tf: number) => bars.filter((b) => b.time <= Math.floor(now / tf) * tf);
  const d1 = mockBars(86400, from(LOAD_DAYS.D1), dayEnd).filter((b) => b.time <= now);
  const m15 = upTo(mockBars(900, from(LOAD_DAYS.M15), dayEnd), 900);
  const daily = splitDaily(d1, []);
  const input = {
    D1: daily.d1,
    W1: daily.w1,
    H4: { bars: upTo(mockBars(14400, from(LOAD_DAYS.H4), dayEnd), 14400), missing: [] },
    H1: { bars: upTo(mockBars(3600, from(LOAD_DAYS.H1), dayEnd), 3600), missing: [] },
    M15: { bars: m15, missing: [] },
  } as ContextInput;
  return { ctx: new FormationContext('USOUSD', input, { trend: DEFAULT_TREND_SETTINGS }), at: m15[m15.length - 1].time };
}

test('FRM-56: eski taban dizini sorguda yalnız dönebilecek tabanlara bakar (M15 mock sayfası, varsayılan trend)', { tag: '@FRM-56' }, () => {
  const { ctx, at } = m15Page('2026-12-04T12:21:00Z');
  for (const k of Object.keys(tradeSelectWork) as (keyof typeof tradeSelectWork)[]) tradeSelectWork[k] = 0;
  scanFormations(ctx, at);
  const { searches, listed, indexed } = tradeSelectWork;
  // Kural B'nin önceki taramaları gerçekten koştu ve eski tabanlar döndü (sayaç boş bir taramayı ölçmüyor)
  expect(searches).toBeGreaterThan(100);
  expect(listed).toBeGreaterThan(5000);
  // Sorgu başına gezilen girdi, dönen tabanların en çok iki katı (öncesi: ~13×). Fazlası, dönmeyecek eski tabanları her sorguda yeniden gezmek demektir.
  expect(indexed, `indexed ${indexed}, listed ${listed}, searches ${searches}`).toBeLessThanOrEqual(2 * listed);
});
