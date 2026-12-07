/**
 * TDF nimmt eine frühere Basis, die nie zählt, aus dem Index (`retire`, 1205-A2): zum Schluss ihrer Einstiegskerze nicht unter den Basen, oder ohne vollständigen Handel.
 * Die Suchen kommen nicht in zeitlicher Reihenfolge (die Regel B fragt nach einem späten Schluss frühere Schlüsse). Darum: dieselbe Reihe, die Schlüsse gemischt und zufällig
 * angefragt; mit und ohne `retire` gleiche Ergebnisse je Anfrage, gleiche Zahl früherer Kandidaten (`earlier`), Suchen und früherer Schlüsse, gleiche Aufzeichnung.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { historyTrades } from '../../src/lib/formation/history';
import type { ContextTimeframe, TrendSettings } from '../../src/lib/formation/params';
import { clearShownMemo } from '../../src/lib/formation/shownTrade';
import { analyzeTdf, tdfRetire } from '../../src/lib/formation/tdfChecks';
import { tradeSelectWork } from '../../src/lib/formation/tradeSelect';
import { CHART_TREND_HL2, named, trendOf } from '../fixtures/formation-trend';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import type { FormationBar } from '../../src/lib/formation/types';

const frm = (name: string, fn: () => void) => test(name, { tag: ['@FRM-11', '@FRM-54'] }, fn);

/** Kleiner deterministischer Zufall (mulberry32) */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Series {
  symbol: string;
  tf: ContextTimeframe;
  bars: FormationBar[];
  trend: TrendSettings;
}
/** Fixture-Reihe (H4, das Verlaufsfenster deckt die ganze Reihe) oder die echte XAUUSD-M15-Reihe (13 Tage, das Fenster von 10 Tagen schneidet frühe Basen ab) */
function seriesOf(file: string): Series {
  if (file === 'XAUUSD_M15') return { symbol: 'XAUUSD', tf: 'M15', bars: XAUUSD_M15_0925_1008.map(([time, open, high, low, close]) => ({ time, open, high, low, close })), trend: CHART_TREND_HL2 };
  const path = `e2e/fixtures/formation/${file}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  return { symbol: fx.symbol, tf: fx.timeframe as ContextTimeframe, bars: fx.bars, trend: trendOf(fx.bars) };
}

/** Eine Anfragefolge auf einem Kontext: Ergebnis und Zähler je Anfrage, dann die Aufzeichnung */
function run(fx: Series, order: number[], retire: boolean) {
  const { tf } = fx;
  const dur = TIMEFRAME_SEC[tf];
  clearShownMemo();
  const was = tdfRetire.on;
  tdfRetire.on = retire;
  try {
    const ctx = new FormationContext(fx.symbol, { [tf]: { bars: fx.bars, missing: [] } }, { trend: fx.trend });
    for (const k of Object.keys(tradeSelectWork) as (keyof typeof tradeSelectWork)[]) tradeSelectWork[k] = 0;
    const steps = order.map((k) => {
      const before = { ...tradeSelectWork };
      const result = JSON.stringify(analyzeTdf(ctx, fx.bars[k].time + dur));
      return { k, result, earlier: tradeSelectWork.earlier - before.earlier, searches: tradeSelectWork.searches - before.searches, tradeAt: tradeSelectWork.tradeAt - before.tradeAt };
    });
    const record = JSON.stringify(historyTrades(ctx, fx.bars[60].time + dur, fx.bars[fx.bars.length - 1].time + dur).filter((r) => r.form === 'TDF'));
    return { steps, record, listed: tradeSelectWork.listed };
  } finally {
    tdfRetire.on = was;
    clearShownMemo();
  }
}

for (const file of ['tdf-tri-h4-01', 'tdf-bad-h4-02', 'tdf-box-h4-01', 'XAUUSD_M15']) {
  frm(`TDF retire: gemischte und zufällige Schlüsse geben mit und ohne retire dasselbe (${file})`, () => {
    test.setTimeout(600_000);
    const fx = seriesOf(file);
    const L = fx.bars.length - 1;
    const from = 60;
    const span = Array.from({ length: L - from + 1 }, (_, i) => from + i);
    // gemischt: Ende, Mitte, Anfang, dann rückwärts und vorwärts verschränkt; dazu eine zufällige Folge (Fisher-Yates mit festem Startwert)
    const mixed = [L, Math.floor((from + L) / 2), from, ...span.map((_, i) => (i % 2 === 0 ? L - i : from + i))].filter((k) => k >= from && k <= L);
    const next = rng(1205);
    const shuffled = [...span];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    for (const order of [mixed, shuffled]) {
      const off = run(fx, order, false);
      const on = run(fx, order, true);
      // retire nimmt wirklich Basen heraus (sonst prüft der Vergleich nichts)
      expect(on.listed, 'retire liefert weniger frühere Basen aus dem Index').toBeLessThan(off.listed);
      for (let i = 0; i < order.length; i++) {
        const a = off.steps[i];
        const b = on.steps[i];
        expect(b.result, `Schluss ${a.k} (Anfrage ${i})`).toBe(a.result);
        expect([b.earlier, b.searches, b.tradeAt], `Schluss ${a.k}: earlier, searches, tradeAt`).toEqual([a.earlier, a.searches, a.tradeAt]);
      }
      expect(on.record, 'Aufzeichnung').toBe(off.record);
    }
  });
}
