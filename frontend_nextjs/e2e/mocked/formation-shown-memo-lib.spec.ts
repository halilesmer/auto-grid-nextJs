/**
 * Kural B'nin geçmiş aramaları seri başına bir kez (FRM-57, 1204-A3.2): bir kapanışta gösterilen işlem yalnız o kapanışa kadarki mumlara bağlıdır, bu yüzden
 * yeni bir bağlam (sayfa her yeni mumda yeni bir `FormationContext` kurar) önceki bağlamın hesapladığı geçmiş kapanışları yeniden hesaplamaz; yeni mum yalnız kuyruğu ekler.
 * Süre yerine iş sayacı ölçülür (duvar saati Mac'te ve CI'da gürültülü). Seri, mock worker'ın M15 sayfasıdır (sinüs mumları, sabit saat), trend ayarı sayfanın varsayılanı.
 *
 * Kök neden: önbellekler bağlama bağlıydı (`WeakMap<FormationContext>`); her tarama kural B'nin bütün geçmiş aramalarını baştan koşturdu.
 */
import { expect, test } from '@playwright/test';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { DEFAULT_TREND_SETTINGS, type TrendSettings } from '../../src/lib/formation/params';
import { LOAD_DAYS } from '../../src/lib/formation/requests';
import { scanFormations } from '../../src/lib/formation/scan';
import { clearShownMemo, shownWork } from '../../src/lib/formation/shownTrade';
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

/** M15 sayfasının bağlamı (dört zaman dilimi, sayfanın yükleme günleri) ve tarama zamanı; `dayEnd` sabit, böylece iki sayfanın serileri aynı mumla başlar */
interface PageOptions {
  symbol?: string;
  trend?: TrendSettings;
  entryRule?: boolean;
  /** Eingabe ändern (z. B. eine Zeiteinheit weglassen oder eine Kerze ändern) */
  edit?: (input: ContextInput) => void;
}

function m15Page(nowIso: string, dayIso = nowIso, o: PageOptions = {}): { ctx: FormationContext; at: number } {
  const now = Date.parse(nowIso) / 1000;
  const dayEnd = Math.floor(Date.parse(dayIso) / 1000 / DAY_SEC) * DAY_SEC + DAY_SEC;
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
  o.edit?.(input);
  return { ctx: new FormationContext(o.symbol ?? 'USOUSD', input, { trend: o.trend ?? DEFAULT_TREND_SETTINGS, entryRule: o.entryRule }), at: m15[m15.length - 1].time };
}

const resetWork = () => {
  for (const k of Object.keys(tradeSelectWork) as (keyof typeof tradeSelectWork)[]) tradeSelectWork[k] = 0;
  shownWork.computed = 0;
  shownWork.reused = 0;
};

const scanWork = (nowIso: string, o: PageOptions = {}) => {
  const { ctx, at } = m15Page(nowIso, '2026-12-04T12:00:00Z', o);
  resetWork();
  const hits = scanFormations(ctx, at);
  return { hits, tradeAt: tradeSelectWork.tradeAt, computed: shownWork.computed, reused: shownWork.reused };
};

test('FRM-57: yeni bir M15 mumu geçmiş kapanışları yeniden hesaplatmaz (M15 mock sayfası, varsayılan trend)', { tag: '@FRM-57' }, () => {
  // andere Tests im selben Prozess können dieselbe Reihe schon gesucht haben
  clearShownMemo();
  const first = scanWork('2026-12-04T12:21:00Z');
  const next = scanWork('2026-12-04T12:36:00Z');
  // ilk taramada kural B'nin geçmiş aramaları gerçekten koştu (sayaç boş bir taramayı ölçmüyor)
  expect(first.tradeAt).toBeGreaterThan(100);
  // bir mum sonra yalnız kuyruk: önceki bağlamın hesapladığı geçmiş kapanışlar yeniden aranmaz (öncesi: ilk taramayla aynı sayı)
  expect(next.tradeAt, `ilk ${first.tradeAt}, sonraki ${next.tradeAt}`).toBeLessThanOrEqual(Math.max(10, first.tradeAt / 20));
  // bütün formasyonlar (harmonikler ve AB=CD de) aynı yoldan: önceki kapanışlar önbellekten gelir, yalnız kuyruk hesaplanır
  expect(next.reused).toBeGreaterThan(100);
  expect(next.computed, `ilk ${first.computed}, sonraki ${next.computed}`).toBeLessThanOrEqual(first.computed / 10);
});

test('FRM-57: önbellekten okunan geçmiş kapanışlar sonucu değiştirmez (önbellekli = önbelleksiz)', { tag: '@FRM-57' }, () => {
  clearShownMemo();
  scanWork('2026-12-04T12:21:00Z');
  const cached = scanWork('2026-12-04T12:36:00Z');
  clearShownMemo();
  const fresh = scanWork('2026-12-04T12:36:00Z');
  expect(fresh.tradeAt).toBeGreaterThan(100);
  expect(JSON.stringify(cached.hits)).toBe(JSON.stringify(fresh.hits));
});

/**
 * Ein Kontext mit anderen Einstellungen oder anderen Kerzen liest keinen Schlüssel einer anderen Reihe (Bedingung des Koordinators 1204-A3.2: kein veraltetes Ergebnis).
 * Je Fall: erst die Seite mit den Standard-Einstellungen (füllt den Merkzettel), dann der geänderte Kontext; sein Ergebnis gleicht dem desselben Kontexts ohne Merkzettel.
 */
const H1_CHANGED = 300;
const CASES: { name: string; o: PageOptions; reuses: 'none' | 'before' }[] = [
  { name: 'Trend-Einstellung der Formationen (EWO aus High/Low statt Schluss)', o: { trend: { ...DEFAULT_TREND_SETTINGS, ewoSource: 'hl2' } }, reuses: 'none' },
  { name: 'Einstiegsregel aus (Regel ausgeschaltet)', o: { entryRule: false }, reuses: 'none' },
  { name: 'anderes Symbol mit denselben Kerzen', o: { symbol: 'EURUSD' }, reuses: 'none' },
  { name: 'andere Zeiteinheiten (ohne M15)', o: { edit: (input) => delete input.M15 }, reuses: 'none' },
  {
    name: 'andere Kerze mitten in der H1-Reihe (anderes Produkt ab dort)',
    o: {
      edit: (input) => {
        const h1 = input.H1 as { bars: readonly FormationBar[] };
        input.H1 = { bars: h1.bars.map((b, i) => (i === H1_CHANGED ? { ...b, high: b.high + 0.5 } : b)), missing: [] };
      },
    },
    reuses: 'before',
  },
];

for (const c of CASES) {
  test(`FRM-57: ${c.name}: kein Schlüssel einer anderen Reihe, Ergebnis wie ohne Merkzettel`, { tag: '@FRM-57' }, () => {
    clearShownMemo();
    scanWork('2026-12-04T12:21:00Z');
    const cached = scanWork('2026-12-04T12:21:00Z', c.o);
    clearShownMemo();
    const fresh = scanWork('2026-12-04T12:21:00Z', c.o);
    expect(fresh.computed).toBeGreaterThan(50);
    if (c.reuses === 'none') expect(cached.reused).toBe(0);
    // ab der geänderten Kerze rechnet die Suche neu; davor darf sie übernehmen
    else {
      expect(cached.reused).toBeGreaterThan(0);
      expect(cached.computed).toBeGreaterThan(0);
    }
    expect(JSON.stringify(cached.hits)).toBe(JSON.stringify(fresh.hits));
  });
}
