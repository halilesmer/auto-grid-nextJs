/**
 * Formationsverlauf aus der Suche (1202-A3, PR 3, FRM-54): `shownTrades` liest die zum Schluss ihrer Einstiegskerze gezeigten Handel aus dem Defter
 * der Suche (`tradeLedgerOf`) und rechnet je `HISTORY_DAYS` nur einen Suchlauf.
 *
 * Gleichwertigkeit (die eigentliche Richtigkeitsprüfung): ein langsamer, aber sicherer Weg ruft `scanFormations` zu JEDEM Schluss im Fenster und nimmt
 * die gezeigten Handel, deren Einstiegskerze die letzte ist, mit dem Urteil dieses Laufs (mit Zonen, so wie der Nutzer ihn sah). Beide Wege müssen dieselbe
 * Menge liefern: Formation, Zeiteinheit, Handel, Punkte und Urteil. Damit ist auch 1202-A3.17 gemessen: das Urteil zum Schluss der Einstiegskerze aus
 * `tradeAt` (Harmoniken: ohne Zonen gerechnet) gleicht dem Urteil der Suche mit Zonen.
 * Reihen: echte EURUSD H1/H4, XAUUSD M15 und XAUUSD H4+H1+M15 in einem Kontext (wie die Favoriten), Formations-Fixtures mit gültigen Handeln und die
 * synthetischen Reihen von 1202-A3.1 (Butterfly, Gartley, AB=CD ohne Einstiegsregel).
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { HISTORY_FORMS, shownTrades } from '../../src/lib/formation/history';
import type { ContextTimeframe, TrendSettings } from '../../src/lib/formation/params';
import { scanFormations, type ScanFormation } from '../../src/lib/formation/scan';
import { enteredTrade, pointsKey, tradeKey } from '../../src/lib/formation/shownTrade';
import type { FormationBar } from '../../src/lib/formation/types';
import { H4, barsOf, mirror, plain, zig } from '../fixtures/formation-rows';
import { CHART_TREND_HL2, FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import { EURUSD_H1_0817_0831, EURUSD_H4_0720_0914, type VanishRow } from '../fixtures/formation-vanish-rows';
import { XAUUSD_H1_0928_1008, XAUUSD_H4_0908_1028 } from '../fixtures/formation-vanish-xau-rows';

const history = (title: string, fn: () => void) => test(title, { tag: '@FRM-54' }, fn);

type Input = Partial<Record<ContextTimeframe, FormationBar[]>>;
interface Series {
  name: string;
  symbol: string;
  input: Input;
  trend: TrendSettings;
  from: number;
  to: number;
  entryRule?: boolean;
}

const contextOf = (s: Series) =>
  new FormationContext(s.symbol, Object.fromEntries(Object.entries(s.input).map(([tf, bars]) => [tf, { bars, missing: [] }])), { trend: s.trend, entryRule: s.entryRule ?? true });

const FORMS: readonly ScanFormation[] = HISTORY_FORMS;

/** Langsamer, sicherer Weg: Suche zu jedem Schluss im Fenster; gezeigte Handel, deren Einstiegskerze die letzte ist, mit dem Urteil dieses Laufs */
function oracle(s: Series): string[] {
  const ctx = contextOf(s);
  const tfs = Object.keys(s.input) as ContextTimeframe[];
  const closes = [...new Set(tfs.flatMap((tf) => s.input[tf]!.map((b) => b.time + TIMEFRAME_SEC[tf])))].filter((c) => c > s.from && c <= s.to).sort((a, b) => a - b);
  const out = new Set<string>();
  for (const c of closes) {
    for (const h of scanFormations(ctx, c)) {
      if (!FORMS.includes(h.form) || !enteredTrade(h.candidate)) continue;
      const bars = s.input[h.tf]!;
      if (bars[h.candidate.trade!.entryIdx!].time + TIMEFRAME_SEC[h.tf] !== c) continue;
      out.add(`${h.form}|${h.tf}|${tradeKey(h.candidate, bars)}|${pointsKey(h.candidate)}|${h.candidate.verdict}`);
    }
  }
  return [...out].sort();
}

const fast = (s: Series): string[] => shownTrades(contextOf(s), s.from, s.to).map((t) => `${t.form}|${t.tf}|${t.key}|${t.points}|${t.verdict}`).sort();

const rowsToBars = (rows: readonly VanishRow[]): FormationBar[] => rows.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));

/** Fenster: die Kerzen ab `share` der Reihe (davor Vorlauf für Trend und Verlaufsfenster) */
function single(name: string, symbol: string, tf: ContextTimeframe, bars: FormationBar[], trend: TrendSettings, share = 0.4, entryRule = true): Series {
  const i0 = Math.max(60, Math.floor(bars.length * share));
  const dur = TIMEFRAME_SEC[tf];
  return { name, symbol, input: { [tf]: bars }, trend, from: bars[i0].time + dur, to: bars[bars.length - 1].time + dur, entryRule };
}

function xauMulti(): Series {
  const m15 = rowsToBars(XAUUSD_M15_0925_1008);
  const to = m15[m15.length - 1].time + 900;
  const h1 = rowsToBars(XAUUSD_H1_0928_1008).filter((b) => b.time + 3600 <= to);
  const h4 = rowsToBars(XAUUSD_H4_0908_1028).filter((b) => b.time + H4 <= to);
  return { name: 'XAUUSD H4+H1+M15', symbol: 'XAUUSD', input: { H4: h4, H1: h1, M15: m15 }, trend: CHART_TREND_HL2, from: to - 3 * 86400, to };
}

const fixture = (name: string): Series => {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  return single(name, fx.symbol, fx.timeframe as ContextTimeframe, fx.bars as FormationBar[], trendOf(fx.bars));
};

// Reihen aus formation-ended-trade-drop-lib.spec.ts (1202-A3.1): Einstieg, danach Stop ohne neuen Wendepunkt
const BUT_ROWS = zig([100, 130, 106.42, 120.99, 66], [18, 4, 4, 16], 0);
const GAR_ROWS = zig([100, 130, 111.46, 122.92, 95], [18, 4, 4, 16], 0);
const ABCD_ROWS = [...zig([100, 130, 114, 160], [8, 8, 14], 0), ...Array.from({ length: 6 }, () => plain(159.5, 159.6))];
const synthetic = (name: string, rows: Parameters<typeof barsOf>[0], entryRule = true): Series => {
  const bars = barsOf(rows, H4);
  return { name, symbol: 'TEST', input: { H4: bars }, trend: FIXTURE_TREND, from: bars[20].time + H4, to: bars[bars.length - 1].time + H4, entryRule };
};

const SERIES: (() => Series)[] = [
  () => single('EURUSD H1', 'EURUSD', 'H1', rowsToBars(EURUSD_H1_0817_0831), CHART_TREND_HL2, 0.35),
  () => single('EURUSD H4', 'EURUSD', 'H4', rowsToBars(EURUSD_H4_0720_0914), CHART_TREND_HL2, 0.35),
  () => single('XAUUSD M15', 'XAUUSD', 'M15', rowsToBars(XAUUSD_M15_0925_1008), CHART_TREND_HL2, 0.35),
  xauMulti,
  () => synthetic('Butterfly Kauf', BUT_ROWS),
  () => synthetic('Butterfly Verkauf', mirror(BUT_ROWS)),
  () => synthetic('Gartley Kauf', GAR_ROWS),
  () => synthetic('AB=CD Verkauf ohne Einstiegsregel', ABCD_ROWS, false),
  ...['crb-deep-h4-02', 'but-buy-h4-01', 'crb-buy-h4-01', 'but-sell-h4-01', 'but-bad-h4-02', 'bat-sell-h4-01', 'abcd-neg-h4-01', 'abcd-buy-h4-02', 'gar-sell-h4-01'].map((n) => () => fixture(n)),
];

test.describe('Formationsverlauf: gezeigte Handel aus dem Defter (1202-A3)', () => {
  history('Gleichwertigkeit: Defter und ein Suchlauf je Verlaufsfenster liefern dieselben Handel wie die Suche zu jedem Schluss', () => {
    test.setTimeout(300_000);
    const counts = { all: 0, valid: 0, perForm: {} as Record<string, number> };
    for (const make of SERIES) {
      const s = make();
      const want = oracle(s);
      expect(fast(s), s.name).toEqual(want);
      counts.all += want.length;
      counts.valid += want.filter((k) => k.endsWith('|valid')).length;
      for (const k of want) counts.perForm[k.split('|')[0]] = (counts.perForm[k.split('|')[0]] ?? 0) + 1;
    }
    // Vorbedingung: die Reihen tragen gezeigte Handel, gültige darunter, und jede Formation der Aufzeichnung kommt vor
    expect(counts.valid, 'gültige Handel').toBeGreaterThan(5);
    expect(Object.keys(counts.perForm).sort(), 'Formationen').toEqual([...HISTORY_FORMS].sort());
  });
});
