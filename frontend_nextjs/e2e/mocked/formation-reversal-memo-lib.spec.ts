/**
 * Umkehrkerzen je Reihe einmal gelesen (FRM-62, 1203-P1.16): CDT (CDT-13, Bestätigungskerze) und die Harmoniken suchen für jede Basis und jeden früheren Schluss
 * der Regel B die Umkehrkerzen ab dem Punkt (`reversalAt`, `reversalCandlesAt`). Vorher ging jeder Aufruf die Kerzen der Reihe ab Kerze 0 durch und prüfte ab dem Punkt jede
 * Kerze auf einen Engulf. Ein Engulf hängt nicht vom Punkt ab: jetzt merkt sich `reversal.ts` die Engulf-Kerzen je Reihe des Kontexts und Seite (eine kürzere Ansicht derselben
 * Reihe liest die Einträge vor ihrer Länge, eine längere prüft nur die neuen Kerzen); je Punkt bleiben Ort und Volumenstärke.
 * Gemessen wird Arbeit, nicht Zeit (`reversalWork.read`: geprüfte Kerzen), auf der M15-Seite des Mock-Workers mit dem Standard-Trend der Seite. Das Ergebnis
 * ändert sich nicht: dieselbe Suche ohne Merkzettel (`reversalMemo.on = false`) gibt dieselben Treffer und dasselbe Handelsbuch.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { LOAD_DAYS } from '../../src/lib/formation/requests';
import { reversalMemo, reversalWork } from '../../src/lib/formation/reversal';
import { scanFormations } from '../../src/lib/formation/scan';
import { clearShownMemo } from '../../src/lib/formation/shownTrade';
import type { FormationBar } from '../../src/lib/formation/types';
import { splitDaily } from '../../src/lib/formation/weekly';
import { DAY_SEC } from '../../src/lib/serverTime';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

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

/** Treffer einer kalten Suche in einem neuen Kontext, mit oder ohne Merkzettel */
function coldScan(make: () => { ctx: FormationContext; at: number }, memo: boolean): string {
  const before = reversalMemo.on;
  reversalMemo.on = memo;
  try {
    clearShownMemo();
    const { ctx, at } = make();
    return JSON.stringify(scanFormations(ctx, at));
  } finally {
    reversalMemo.on = before;
  }
}

test('FRM-62: kalte Suche liest die Umkehrkerzen je Reihe einmal (M15-Seite, Standard-Trend)', { tag: '@FRM-62' }, () => {
  const { ctx, at, loaded } = m15Page(PAGE);
  clearShownMemo();
  reversalWork.read = 0;
  scanFormations(ctx, at);
  // Vorher (2bf8ba93): jeder Aufruf prüfte jede Kerze ab dem Punkt, 2 514 873 Kerzen (≈ 497 × geladene Kerzen). Jetzt je Reihe und Seite jede Kerze einmal: 9 802 (≈ 1,9 ×)
  expect(reversalWork.read, `gelesen ${reversalWork.read}, geladene Kerzen ${loaded}`).toBeLessThanOrEqual(3 * loaded);
});

test('FRM-62: Treffer und Handelsbuch der kalten Suche gleich dem Weg ohne Merkzettel (M15-Seite)', { tag: '@FRM-62' }, () => {
  test.setTimeout(240_000);
  const make = () => m15Page(PAGE);
  expect(coldScan(make, true)).toBe(coldScan(make, false));
});

const FX = 'e2e/fixtures/formation';
for (const file of readdirSync(FX).filter((f) => /^(cdt|f2618|abcd|lib)-/.test(f) && f.endsWith('.json')).sort()) {
  test(`FRM-62: Treffer zu jedem vierten Schluss gleich dem Weg ohne Merkzettel: ${file}`, { tag: '@FRM-62' }, () => {
    const fx = parseFixture(JSON.parse(readFileSync(`${FX}/${file}`, 'utf-8')));
    const dur = TIMEFRAME_SEC[fx.timeframe as keyof typeof TIMEFRAME_SEC];
    const ends = fx.bars.map((_, i) => i).filter((i) => i >= 20 && (i % 4 === 0 || i === fx.bars.length - 1));
    // ein Kontext je Weg, Schlüsse aufsteigend und absteigend: der Merkzettel wächst und wird von kürzeren Ansichten gelesen
    const run = (memo: boolean) => {
      const before = reversalMemo.on;
      reversalMemo.on = memo;
      try {
        clearShownMemo();
        const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: fx.bars } as ContextInput, { trend: FIXTURE_TREND });
        return [...ends, ...[...ends].reverse()].map((i) => JSON.stringify(scanFormations(ctx, fx.bars[i].time + dur)));
      } finally {
        reversalMemo.on = before;
      }
    };
    expect(run(true)).toEqual(run(false));
  });
}
