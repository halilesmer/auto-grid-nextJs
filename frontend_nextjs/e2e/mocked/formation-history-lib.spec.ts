/**
 * Formationsverlauf aus der Suche (1202-A3, PR 3, FRM-54): `shownTrades` liest die zum Schluss ihrer Einstiegskerze gezeigten Handel aus dem Handelsbuch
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
import { barsBeforeGap, HISTORY_FORMS, historyTrades, isEnded, recheck, shownTrades, toRecord, type HistoryRecord } from '../../src/lib/formation/history';
import { runHistoryScan } from '../../src/lib/formation/historyScanRun';
import { noteIdCheck, tradeLedgerOf } from '../../src/lib/formation/shownTrade';
import { RULE_VERSION } from '../../src/lib/formation/ruleVersion';
import { runOf } from '../../src/lib/formation/tradeStatus';
import type { ContextTimeframe, TrendSettings } from '../../src/lib/formation/params';
import { CDT_IDENTITY } from '../../src/lib/formation/cdtChecks';
import { F2618_IDENTITY } from '../../src/lib/formation/f2618Checks';
import { TDF_IDENTITY } from '../../src/lib/formation/tdfChecks';
import { LIB_IDENTITY } from '../../src/lib/formation/libChecks';
import { OBO_IDENTITY } from '../../src/lib/formation/oboChecks';
import { scanFormations, type ScanFormation } from '../../src/lib/formation/scan';
import { enteredTrade, pointsKey, tradeKey } from '../../src/lib/formation/shownTrade';
import type { FormationBar } from '../../src/lib/formation/types';
import { D1, H4, barsOf, mirror, patched, plain, zig, type Row } from '../fixtures/formation-rows';
import { CHART_TREND_HL2, FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import { EURUSD_H1_0817_0831, EURUSD_H4_0720_0914, type VanishRow } from '../fixtures/formation-vanish-rows';
import { XAUUSD_H1_0928_1008, XAUUSD_H4_0908_1028 } from '../fixtures/formation-vanish-xau-rows';

const history = (title: string, fn: () => void) => test(title, { tag: '@FRM-54' }, fn);

// jede gemerkte Kennung des Handelsbuchs (`noteInto`) wird neu gebaut und verglichen: ein Kandidat, der nach dem Notieren geändert wird, bricht den Test
noteIdCheck.on = true;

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
const IDENTITY: Partial<Record<ScanFormation, readonly string[]>> = { OBO: OBO_IDENTITY, LIB: LIB_IDENTITY, CDT: CDT_IDENTITY, '2618': F2618_IDENTITY, TDF: TDF_IDENTITY };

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
      out.add(`${h.form}|${h.tf}|${tradeKey(h.candidate, bars)}|${pointsKey(h.candidate, IDENTITY[h.form])}|${h.candidate.verdict}`);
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

// Cypher (CYP-01 ☑, valid) aus formation-cyp-lib.spec.ts: X 100, A 130, B 115, C 139, D 108.35 mit D1-Aufwärtstrend; flacher Vorlauf, Fall bis zum Stop
const cypRows = (points: number[], tail: number): Row[] => [...Array.from({ length: 40 }, () => plain(points[0] + 2.2, points[0] + 2.2)), ...zig(points, [10, 4, 14, 8], tail)];
const cypher = (name: string, rows: Row[]): Series => {
  const bars = barsOf(rows, H4);
  const d1 = barsOf(zig([100, 120, 110, 140, 125, 160], 8, 3), D1);
  return { name, symbol: 'TEST', input: { H4: bars, D1: d1 }, trend: FIXTURE_TREND, from: bars[30].time + H4, to: bars[bars.length - 1].time + H4 };
};
const CYP_ROWS = cypRows([100, 130, 115, 139, 108.35], 3);

// OBO (1203-P1 Schritt 3): Verkauf mit Nackenbruch auf Kerze 73, danach Stop (Schluss jenseits der rechten Schulter) oder das eine Ziel (Hals − h);
// Reihen wie formation-ended-trade-drop-lib.spec.ts. Nur gültig bei breiter Bruchkerze (OBO-12), darum die Anpassung auf Kerze 73
const oboRows = (points: number[]): Row[] => {
  const rows: Row[] = [...Array.from({ length: 40 }, () => plain(100, 100)), ...zig(points, 4, 3)];
  return patched(rows, 73, [rows[73][0], rows[73][0] + 0.1, 108, 116.5]);
};
const OBO_STOP = oboRows([100, 120, 108, 135, 120, 150, 121, 136, 110, 140]);
const OBO_TARGET = oboRows([100, 120, 108, 135, 120, 150, 121, 136, 110, 90]);

// LIB (1203-P1 Schritt 4): Verkauf mit Berührung in Kerze 38, danach Stop (Schluss über P2) oder das eine Ziel; Reihen wie formation-ended-trade-drop-lib.spec.ts
const LIB_STOP = zig([100, 130, 112, 140, 105, 131, 120, 145], [8, 8, 8, 4, 8, 6, 8], 3);
const LIB_TARGET = zig([100, 130, 112, 140, 105, 131, 100], [8, 8, 8, 4, 8, 8], 3);

// CDT (1203-P1 Schritt 5): Verkauf mit Berührung in Kerze 34, danach Stop (Kerze 36, volumenstark über H1) oder das eine Ziel; Reihen wie formation-ended-trade-drop-lib.spec.ts
const CDT_STOP: Row[] = [...zig([120, 100, 130, 112, 129.85], 8, 0), plain(129.85, 130.4), [130.4, 131.8, 126.4, 131.6], ...Array.from({ length: 5 }, () => plain(131.6, 131.5))];
const CDT_TARGET = zig([120, 100, 130, 112, 129.85, 100], 8, 3);

// 2618 (1203-P1 Schritt 6): Verkauf mit Berührung in Kerze 50, danach Stop (Schluss über der Zone, Kerze 56) oder das eine Ziel; Reihen wie formation-ended-trade-drop-lib.spec.ts
const F2618_STOP = zig([120, 100, 130, 112, 129.85, 98, 118.5, 136], 8, 3);
const F2618_TARGET = zig([120, 100, 130, 112, 129.85, 98, 118.5, 90], 8, 3);

// TDF (1203-P1 Schritt 7): Flagge und Dreieck mit Bruch in Kerze 77 bzw. 78 (formation-tdf-lib.spec.ts), danach Stop, TP1 mit Rest am Einstieg, TP2 oder das eine Ziel; Pfade wie formation-ended-trade-drop-lib.spec.ts
const TDF_LEAD: Row[] = Array.from({ length: 40 }, () => plain(100, 100));
const tdfLegs = (count: number, slow: Record<number, number> = {}): number[] => Array.from({ length: count }, (_, i) => slow[i] ?? 4);
const tdfWide = (rows: Row[], at: number): Row[] => {
  const [o, , , c] = rows[at];
  return patched(rows, at, [o, Math.max(o, c) + 0.1, Math.min(o, c) - 8, c]);
};
const TDF_FLAG = tdfWide([...TDF_LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 154, 141, 170, 150], tdfLegs(10, { 8: 8 }), 3)], 77).slice(0, 78);
const TDF_TRI = tdfWide([...TDF_LEAD, ...zig([100, 120, 108, 135, 118, 160, 146, 159, 150, 175, 160], tdfLegs(10, { 8: 8 }), 3)], 78).slice(0, 79);
const tail = (from: number, closes: number[]): Row[] => closes.map((c, i): Row => plain(i === 0 ? from : closes[i - 1], c));
// Schale mit Tief, das eine Kerze nach dem Bruch reift (1205-A1.1): Einstieg in Kerze 72 (K + 1); schließt Kerze 72 unter der Kante, kein Einstieg
const TDF_BOWL_LATE_BEYOND: Row[] = patched([...TDF_LEAD, ...zig([100, 120, 108, 135, 118, 160, 147, 175, 160, 150], [4, 4, 4, 4, 4, 8, 1, 4, 4], 3)].slice(0, 78), 71, [147.2, 174.9, 147.1, 174.8]);
const TDF_BOWL_LATE_BACK: Row[] = patched(TDF_BOWL_LATE_BEYOND, 72, [TDF_BOWL_LATE_BEYOND[72][0], TDF_BOWL_LATE_BEYOND[72][1], 150, 158]);
const TDF_ROWS: [string, Row[]][] = [
  ['Schale: Tief reift nach dem Bruch, Einstieg K + 1', TDF_BOWL_LATE_BEYOND],
  ['Schale: Tief reift nach dem Bruch, K + 1 schließt zurück', TDF_BOWL_LATE_BACK],
  ['Flagge: Stop', [...TDF_FLAG, ...tail(151.875, [147, 143, 139.5])]],
  ['Flagge: TP1, Rest am Einstieg', [...TDF_FLAG, ...tail(151.875, [155, 159, 156, 150])]],
  ['Flagge: TP1 und TP2', [...TDF_FLAG, ...tail(151.875, [155, 159, 170, 185])]],
  ['Dreieck: Stop', [...TDF_TRI, ...tail(162.5, [158, 153, 148])]],
  ['Dreieck: das eine Ziel', [...TDF_TRI, ...tail(162.5, [166, 170, 175])]],
];
const TDF_FIXTURES = ['tdf-flag-h4-01', 'tdf-flag-h4-02', 'tdf-tri-h4-01', 'tdf-tri-h4-02', 'tdf-bowl-h4-01', 'tdf-bowl-h4-02', 'tdf-box-h4-01', 'tdf-bad-h4-01', 'tdf-bad-h4-02'];

const SERIES: (() => Series)[] = [
  ...TDF_ROWS.flatMap(([name, rows]) => [() => synthetic(`TDF ${name}`, rows), () => synthetic(`TDF ${name} (Spiegel)`, mirror(rows))]),
  ...TDF_FIXTURES.map((n) => () => fixture(n)),
  () => synthetic('2618 Verkauf: Stop', F2618_STOP),
  () => synthetic('2618 Kauf: Stop (Spiegel)', mirror(F2618_STOP)),
  () => synthetic('2618 Verkauf: Ziel', F2618_TARGET),
  () => synthetic('2618 Kauf: Ziel (Spiegel)', mirror(F2618_TARGET)),
  ...['f2618-buy-h4-01', 'f2618-sell-h4-01', 'f2618-open-h4-01', 'f2618-vol-h4-01'].map((n) => () => fixture(n)),
  () => synthetic('CDT Verkauf: Stop', CDT_STOP),
  () => synthetic('CDT Kauf: Stop (Spiegel)', mirror(CDT_STOP)),
  () => synthetic('CDT Verkauf: Ziel', CDT_TARGET),
  () => synthetic('CDT Kauf: Ziel (Spiegel)', mirror(CDT_TARGET)),
  ...['cdt-top-h4-01', 'cdt-top-h4-02', 'cdt-bottom-h4-01', 'cdt-flat-h4-01'].map((n) => () => fixture(n)),
  () => synthetic('LIB Verkauf: Stop', LIB_STOP),
  () => synthetic('LIB Kauf: Stop (Spiegel)', mirror(LIB_STOP)),
  () => synthetic('LIB Verkauf: Ziel', LIB_TARGET),
  () => synthetic('LIB Kauf: Ziel (Spiegel)', mirror(LIB_TARGET)),
  ...['lib-buy-h4-01', 'lib-sell-h4-01', 'lib-gone-h4-01', 'lib-swing-h4-01', 'lib-docht-h4-01', 'lib-zigzag-h4-01'].map((n) => () => fixture(n)),
  () => synthetic('OBO Verkauf: Stop', OBO_STOP),
  () => synthetic('OBO Kauf: Stop (Spiegel)', mirror(OBO_STOP)),
  () => synthetic('OBO Verkauf: Ziel', OBO_TARGET),
  () => synthetic('OBO Kauf: Ziel (Spiegel)', mirror(OBO_TARGET)),
  ...['obo-buy-h4-01', 'obo-buy-h4-02', 'obo-sell-h4-01', 'obo-gone-h4-01'].map((n) => () => fixture(n)),
  () => cypher('Cypher Kauf', CYP_ROWS),
  () => cypher('Cypher Verkauf (Spiegel)', mirror(CYP_ROWS)),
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

test.describe('Formationsverlauf: gezeigte Handel aus dem Handelsbuch (1202-A3)', () => {
  history('Gleichwertigkeit: Handelsbuch und ein Suchlauf je Verlaufsfenster liefern dieselben Handel wie die Suche zu jedem Schluss', () => {
    test.setTimeout(300_000);
    const counts = { all: 0, valid: 0, cypValid: 0, perForm: {} as Record<string, number> };
    for (const make of SERIES) {
      const s = make();
      const want = oracle(s);
      expect(fast(s), s.name).toEqual(want);
      counts.all += want.length;
      counts.valid += want.filter((k) => k.endsWith('|valid')).length;
      counts.cypValid += want.filter((k) => k.startsWith('CYP|') && k.endsWith('|valid')).length;
      for (const k of want) counts.perForm[k.split('|')[0]] = (counts.perForm[k.split('|')[0]] ?? 0) + 1;
    }
    // Vorbedingung: die Reihen tragen gezeigte Handel, gültige darunter, und jede Formation der Aufzeichnung kommt vor
    expect(counts.valid, 'gültige Handel').toBeGreaterThan(5);
    expect(counts.cypValid, 'gültige Cypher').toBeGreaterThan(0);
    expect(counts.perForm.OBO ?? 0, 'OBO-Handel').toBeGreaterThan(0);
    expect(counts.perForm.LIB ?? 0, 'LIB-Handel').toBeGreaterThan(0);
    expect(counts.perForm.CDT ?? 0, 'CDT-Handel').toBeGreaterThan(0);
    expect(counts.perForm['2618'] ?? 0, '2618-Handel').toBeGreaterThan(0);
    expect(counts.perForm.TDF ?? 0, 'TDF-Handel').toBeGreaterThan(0);
    expect(Object.keys(counts.perForm).sort(), 'Formationen').toEqual([...HISTORY_FORMS].sort());
  });
});

/** Felder, in denen der Stand eines Handels übereinstimmen muss (ohne `checked_to`: das hängt am Prüfzeitpunkt) */
const stateOf = (r: HistoryRecord) => ({ key: r.key, status: r.status, big_open: r.big_open, reentry_open: r.reentry_open, end_time: r.end_time, stop_by: r.stop_by, result_r: r.result_r, valid_at: r.valid_at });

const barsTo = (s: Series, tf: ContextTimeframe, t: number) => s.input[tf]!.filter((b) => b.time + TIMEFRAME_SEC[tf] <= t);

test.describe('Formationsverlauf: Aufzeichnung (1202-A3)', () => {
  history('historyTrades: gültige Handel mit Einstiegsschluss im Fenster = die gültigen Handel der Suche zu jedem Schluss', () => {
    test.setTimeout(300_000);
    let valid = 0;
    for (const make of SERIES) {
      const s = make();
      const want = oracle(s).filter((k) => k.endsWith('|valid')).map((k) => k.split('|').slice(0, 5).join('|')).sort();
      const got = historyTrades(contextOf(s), s.from, s.to)
        .filter((r) => r.valid_at > s.from)
        .map((r) => `${r.form}|${r.tf}|${r.key.split('|').slice(3).join('|')}`)
        .sort();
      // Schlüssel des Workers: form|tf|symbol|side|Einstiegszeit|Einstieg; die Suche: form|tf|side|Einstiegszeit|Einstieg
      expect(got, s.name).toEqual(want);
      valid += want.length;
    }
    expect(valid, 'gültige Handel').toBeGreaterThan(5);
  });

  history('artig = einmalig: [a,b] und [b,c] mit recheck der offenen Handel ergeben [a,c]', () => {
    test.setTimeout(300_000);
    let compared = 0;
    for (const make of SERIES) {
      const s = make();
      const mid = s.from + Math.floor((s.to - s.from) / 2 / 900) * 900;
      const whole = historyTrades(contextOf(s), s.from, s.to);
      const first = historyTrades(contextOf(s), s.from, mid);
      const second = historyTrades(contextOf(s), mid, s.to);
      // Zusammenführen wie die Synchronisation: je Schlüssel der jüngere Prüfstand, offene Handel danach mit `recheck` bis `to` nachgerechnet
      const merged = new Map<string, HistoryRecord>();
      for (const r of [...first, ...second]) {
        const known = merged.get(r.key);
        if (!known || r.checked_to >= known.checked_to) merged.set(r.key, r);
      }
      const joined = [...merged.values()]
        .map((r) => (isEnded(r.status, r.big_open, r.reentry_open) ? r : recheck(r, barsTo(s, r.tf, s.to))!))
        .map(stateOf)
        .sort((a, b) => a.key.localeCompare(b.key));
      expect(joined, s.name).toEqual(whole.map(stateOf).sort((a, b) => a.key.localeCompare(b.key)));
      compared += whole.length;
    }
    expect(compared, 'verglichene Handel').toBeGreaterThan(5);
  });

  // 1206-A2.1: nach einer höheren Regelversion sucht der Verlauf nur die Formationen mit veraltetem Kursor; ihr Ergebnis muss dem der vollen Suche gleichen
  history('historyTrades mit einer Formationsliste = volle Suche, auf diese Formationen gefiltert', () => {
    test.setTimeout(300_000);
    let compared = 0;
    const seen = new Set<string>();
    for (const make of SERIES) {
      const s = make();
      const whole = historyTrades(contextOf(s), s.from, s.to);
      const forms = [...new Set(whole.map((r) => r.form))];
      // dazu eine Formation ohne Handel in dieser Reihe und ein Paar (Cypher braucht Gartley und Bat)
      const extra: (typeof HISTORY_FORMS)[number][][] = [['GAR'], ['CYP', 'LIB']];
      for (const subset of [...forms.map((f) => [f]), ...extra]) {
        const got = historyTrades(contextOf(s), s.from, s.to, subset);
        expect(got, `${s.name} ${subset.join('+')}`).toEqual(whole.filter((r) => subset.includes(r.form)));
        compared += got.length;
        for (const f of subset) if (got.some((r) => r.form === f)) seen.add(f);
      }
    }
    expect(compared, 'verglichene Handel').toBeGreaterThan(5);
    expect([...seen].sort(), 'Formationen mit Handeln').toEqual([...HISTORY_FORMS].sort());
  });

  history('recheck: der Stand aus den gespeicherten Eingaben gleicht dem Stand der vollen Analyse (trade.status)', () => {
    test.setTimeout(300_000);
    let compared = 0;
    let withTargets = 0;
    for (const make of SERIES) {
      const s = make();
      const ctx = contextOf(s);
      shownTrades(ctx, s.from, s.to);
      for (const form of HISTORY_FORMS) {
        for (const tr of tradeLedgerOf(ctx, form).trades.values()) {
          const status = tr.candidate.trade!.status!;
          const run = runOf(status);
          expect(run, `${s.name} ${form} ${tr.key}: Eingaben fehlen`).toBeDefined();
          // die Messung reichte bis zur Kerze `measuredTo`: der Stand aus den Eingaben muss auf denselben Kerzen derselbe sein
          const bars = barsTo(s, tr.tf, tr.measuredTo + TIMEFRAME_SEC[tr.tf]);
          const rec = recheck({ run: run!, form, tf: tr.tf, side: tr.candidate.side, points: tr.candidate.points } as HistoryRecord, bars);
          expect(rec, `${s.name} ${form} ${tr.key}`).not.toBeNull();
          expect({ status: rec!.status, end: rec!.end_time, by: rec!.stop_by }, `${s.name} ${form} ${tr.key}`).toEqual({
            status: status.kind,
            end: status.endIdx === undefined ? null : bars[status.endIdx].time,
            by: status.stopBy ?? null,
          });
          compared++;
          if (status.tp1Fill !== undefined) withTargets++;
        }
      }
    }
    expect(compared, 'verglichene Handel').toBeGreaterThan(100);
    expect(withTargets, 'Handel mit erreichtem Ziel').toBeGreaterThan(5);
  });

  history('isEnded: Stop, Rest am Einstieg und alle Ziele enden; TP2 nur ohne offenes großes Ziel und ohne offenes Wiedereinstiegs-Fenster (1202-A3.1)', () => {
    const table: [Parameters<typeof isEnded>[0], boolean, boolean, boolean][] = [
      ['open', false, false, false],
      ['tp1', false, false, false],
      ['tp12', false, false, true],
      ['tp12', true, false, false],
      ['tp12', false, true, false],
      ['tp12', true, true, false],
      ['tp123', false, false, true],
      ['stopped', false, false, true],
      ['breakeven', false, false, true],
    ];
    for (const [status, bigOpen, reentryOpen, ended] of table) expect(isEnded(status, bigOpen, reentryOpen), `${status} big=${bigOpen} reentry=${reentryOpen}`).toBe(ended);
  });
});

/**
 * Cypher auf echten Kerzen (1202-A3, offen aus PR 726): `cyp-buy-h4-01` (EURUSD H4) trägt als einzige Formations-Fixture einen gültigen, eingegangenen
 * Cypher. Alle 110 Fixtures wurden gesucht, mit Fixture-Trend und mit `DEFAULT_TREND_SETTINGS`; ohne D1 ist CYP-02 nicht messbar, also nie gültig.
 * Das D1 hier ist aus den echten H4-Kerzen des Fixtures zu UTC-Tagen zusammengesetzt (der letzte, unvollständige Tag entfällt); es gibt keine echte D1-Reihe zu diesem Zeitraum.
 */
const dailyOf = (bars: readonly FormationBar[]): FormationBar[] => {
  const out: FormationBar[] = [];
  for (const b of bars) {
    const day = Math.floor(b.time / 86400) * 86400;
    const last = out[out.length - 1];
    if (last && last.time === day) Object.assign(last, { high: Math.max(last.high, b.high), low: Math.min(last.low, b.low), close: b.close });
    else out.push({ time: day, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out.slice(0, -1);
};

test.describe('Formationsverlauf: Cypher auf echten Kerzen (1202-A3)', () => {
  history('cyp-buy-h4-01: Handelsbuch → historyTrades → toRecord liefert den gültigen, beendeten Kauf-Cypher mit den erwarteten Feldern', () => {
    const path = 'e2e/fixtures/formation/cyp-buy-h4-01.json';
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    const bars = fx.bars as FormationBar[];
    const mk = () => new FormationContext(fx.symbol, { H4: { bars, missing: [] }, D1: { bars: dailyOf(bars), missing: [] } }, { trend: trendOf(bars), entryRule: true });
    const from = bars[10].time;
    const to = bars[bars.length - 1].time + H4;
    const KEY = 'CYP|H4|EURUSD|buy|1765915200|1.17405376';

    // Handelsbuch: der Cypher steht darin, gültig zum Schluss der Einstiegskerze (kein leeres Ergebnis)
    const ctx = mk();
    const shown = shownTrades(ctx, from, to).filter((t) => t.form === 'CYP');
    expect(shown.map((t) => `${t.verdict}|${t.key}`)).toContain('valid|buy|1765915200|1.17405376');
    expect(tradeLedgerOf(ctx, 'CYP').trades.size, 'Cypher im Handelsbuch').toBeGreaterThan(0);

    const recs = historyTrades(mk(), from, to).filter((r) => r.form === 'CYP');
    expect(recs.map((r) => r.key)).toEqual([KEY]);
    const rec = recs[0];
    expect(rec).toMatchObject({
      symbol: 'EURUSD',
      tf: 'H4',
      side: 'buy',
      rule_version: RULE_VERSION.CYP,
      entry_time: 1765915200,
      valid_at: 1765929600,
      status: 'stopped',
      big_open: false,
      reentry_open: false,
      end_time: 1765958400,
      stop_by: 'close',
      result_r: -1,
      partial: false,
    });
    expect(rec.entry).toBeCloseTo(1.17405376, 8);
    expect(rec.stop).toBeCloseTo(1.17200003632, 8);
    expect(rec.tp1).toBeCloseTo(1.17483828244576, 8);
    expect(rec.tp2).toBeCloseTo(1.17659175387424, 8);
    expect(rec.tp_big).toBeNull();
    expect(Object.fromEntries(Object.entries(rec.points).filter(([k]) => k !== 'D').map(([k, v]) => [k, v.time]))).toEqual({ X: 1765785600, A: 1765814400, B: 1765828800, C: 1765886400 });
    expect(isEnded(rec.status, rec.big_open, rec.reentry_open)).toBe(true);

    // toRecord auf denselben Kerzen gleicht dem Eintrag von historyTrades
    const hBars = ctx.view('H4', to)!.bars;
    const sh = shown.find((t) => t.key === 'buy|1765915200|1.17405376')!;
    expect(stateOf(toRecord(sh, fx.symbol, hBars)!)).toEqual(stateOf(rec));

    // recheck: bis zum Schluss der Einstiegskerze (Kerzen bis `valid_at`) offen und nicht beendet; auf allen Kerzen wieder der Stand des Eintrags
    const early = recheck(rec, bars.filter((b) => b.time + H4 <= rec.valid_at))!;
    expect(isEnded(early.status, early.big_open, early.reentry_open)).toBe(false);
    expect(early.result_r).toBeNull();
    expect(stateOf(recheck(rec, bars)!)).toEqual(stateOf(rec));

    // Fenster nach dem Ende: weder Einstieg noch Ende liegen darin, also keine Aufzeichnung
    expect(historyTrades(mk(), rec.end_time! + H4, to).filter((r) => r.form === 'CYP')).toEqual([]);
  });
});

test.describe('Eksik mumlar: ileri tarama (1227-A3.40)', () => {
  // Aynı gerçek alış Cypher'i: giriş mumu 1765915200, stop ile bitiş mumu 1765958400; aradaki tek mum (1765944000) eksik
  const path = 'e2e/fixtures/formation/cyp-buy-h4-01.json';
  const load = () => {
    const fx = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
    return { symbol: fx.symbol, bars: fx.bars as FormationBar[], trend: trendOf(fx.bars as FormationBar[]) };
  };
  const GAP = { from: 1765944000, to: 1765944000 + H4 };
  const scan = (gap: boolean, open: HistoryRecord[], from?: number) => {
    const { symbol, bars, trend } = load();
    const h4 = gap ? bars.filter((b) => b.time < GAP.from || b.time >= GAP.to) : bars;
    const res = runHistoryScan({
      id: 1, symbol, trend, entryRule: true, from: from ?? bars[10].time, to: bars[bars.length - 1].time + H4, open, forms: ['CYP'],
      input: { H4: { bars: h4, missing: gap ? [GAP] : [] }, D1: { bars: dailyOf(bars), missing: [] } },
    });
    if (!res.ok) throw new Error('scan failed');
    return res.trades;
  };

  history('yeni bulunan işlem: boşluğun ötesindeki stop yazılmaz, kayıt boşluğun başına kadar açık; boşluk dolunca sonuç yazılır', () => {
    expect(scan(false, []).map((r) => [r.status, r.end_time])).toEqual([['stopped', 1765958400]]);
    const [rec] = scan(true, []);
    expect(rec).toMatchObject({ entry_time: 1765915200, status: 'open', end_time: null, result_r: null, checked_to: GAP.from });
    expect(scan(false, [rec]).map((r) => [r.status, r.end_time])).toEqual([['stopped', 1765958400]]);
  });

  history('kayıtlı açık işlem: yeniden hesap da boşlukta durur; boşluk dolunca sonucu yazar', () => {
    const [rec] = scan(true, []);
    // tarama penceresi girişten sonra başlar: kayıt yalnız `open` listesinden ilerler
    const later = GAP.from;
    expect(scan(true, [rec], later).map((r) => [r.key, r.status, r.checked_to])).toEqual([[rec.key, 'open', GAP.from]]);
    expect(scan(false, [rec], later).map((r) => [r.key, r.status, r.end_time])).toEqual([[rec.key, 'stopped', 1765958400]]);
  });

  history('girişten önceki boşluk sonucu değiştirmez', () => {
    const { symbol, bars } = load();
    const [rec] = scan(false, []);
    expect(rec.symbol).toBe(symbol);
    const early = { from: rec.entry_time - H4, to: rec.entry_time };
    expect(barsBeforeGap(bars, [early], rec.entry_time)).toHaveLength(bars.length);
    expect(barsBeforeGap(bars, [], rec.entry_time)).toBe(bars);
    // boşluk giriş mumunun içine uzanıyorsa giriş mumu yine kalır
    expect(barsBeforeGap(bars, [{ from: rec.entry_time - H4, to: rec.entry_time + 60 }], rec.entry_time).at(-1)!.time).toBe(rec.entry_time);
  });
});
