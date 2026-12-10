/**
 * Laufender harmonischer Handel, dessen X das Verlaufsfenster verlässt (FRM-07, FRM-39, 1114-A4 Schritt 2b): das Fenster gilt für einen laufenden
 * Handel ab seinem Einstieg (1122-A1.4 a). Der Handel bleibt, bis er endet; sein Ende zeigt sich einmal.
 *
 * Bat Kauf (echte XAUUSD-Kerzen, nur M15, Chart-Standard-Trendzug, Fenster wie die Suche es lädt): X 2026-09-16 22:00, Einstieg 4253.95 (09-24).
 * Das M15-Fenster (10 Tage) beginnt ab 09-28 nach X; der Handel bleibt und endet zum Schluss 09-28 03:30 (Breakeven).
 * Crab Kauf (von Hand gerechnet, H4): Einstieg an der Umkehrkerze, D liegt vor dem Fenster, der Einstieg darin (`entryAfterD`, 1209-A20.2): nach dem
 * Einstieg 130 Tage Lücke, dann viele neue Wendepunkte, bis der Handel am Stop endet.
 * Butterfly und Crab Verkauf (echte XAUUSD-Kerzen M15): auf dieser Basis kein Handel (1201-A2.1; ohne Umkehrkerze kein Einstieg, 1209-A16.1).
 */
import { expect, test } from '@playwright/test';
import { ratesWindow, TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { pastRequestEnd } from '../../src/lib/formation/asOf';
import { analyzeBat } from '../../src/lib/formation/batChecks';
import { analyzeBut } from '../../src/lib/formation/butChecks';
import { analyzeCrb } from '../../src/lib/formation/crbChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { DEFAULT_TREND_SETTINGS, HISTORY_DAYS } from '../../src/lib/formation/params';
import { formationRequests } from '../../src/lib/formation/requests';
import type { Candidate, FormationBar } from '../../src/lib/formation/types';
import { XAUUSD_M15_1019_1109 } from '../fixtures/formation-harmonic-x-window-xau-rows';
import { XAUUSD_M15_0907_0928 } from '../fixtures/formation-window-start-xau-rows';
import { XAUUSD_M15_0925_1008 } from '../fixtures/formation-ghost-xau-rows';
import { barsOf, plain, walk, D1, H4, type Row } from '../fixtures/formation-rows';
import { atOf, chop, harmonic } from '../fixtures/formation-harmonic';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const frm = (title: string, fn: () => void) => test(title, { tag: ['@FRM-07', '@FRM-39'] }, fn);

const M15 = TIMEFRAME_SEC.M15;
const DAY = 86400;
const at = (iso: string) => Date.parse(`${iso}:00Z`) / 1000;
const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 16);
const bars: FormationBar[] = XAUUSD_M15_1019_1109.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
const opts = { trend: DEFAULT_TREND_SETTINGS };

/** Kontext wie die Suche ihn zu `t` lädt: M15-Anfrage aus `formationRequests` (Fenster plus Vorlauf), hizalt mit `ratesWindow` */
const chartCtx = (t: number) => {
  const r = formationRequests('', 'XAUUSD', pastRequestEnd(t)).M15;
  const win = ratesWindow(r.from, r.to, M15);
  return new FormationContext('XAUUSD', { M15: { bars: bars.filter((b) => b.time >= win.from && b.time < win.to), missing: [] } }, opts);
};

const X = at('2026-10-29T23:00');
const C = at('2026-11-03T11:00');
/** Stand des Handels auf der Basis des Falls, null wenn die Suche einen anderen Kandidaten zeigt */
const tradeOf = (c: Candidate) =>
  c.side === 'sell' && c.points.X?.time === X && c.points.C?.time === C && c.trade?.entry != null && c.trade.status !== undefined
    ? { entry: c.trade.entry, status: c.trade.status.kind, ended: c.trade.status.endIdx !== undefined }
    : null;

const CASES = [
  // Butterfly: B verfehlt 0.786 auf dieser Basis, die Suche zeigt sie seit 1201-A2.1 nie; der Fall der gleichen Basis läuft mit der Crab weiter
  { form: 'BUT', analyze: analyzeBut, entry: 4080.33, why: 'wird nie gezeigt (B verfehlt 0.786, 1201-A2.1)' },
  { form: 'CRB', analyze: analyzeCrb, entry: 4135.07, why: 'ohne Umkehrkerze kein Einstieg (1209-A16.1 giriş kuralı)' },
] as const;

const FROM = at('2026-11-06T20:00');
const TO = at('2026-11-09T23:00');

test.describe('Laufender Harmonischer: X verlässt das Verlaufsfenster, der Einstieg nicht (1114-A4, 1122-A1.4 a)', () => {
  for (const { form, analyze, entry, why } of CASES) {
    frm(`${form} Verkauf XAUUSD M15 (früher Einstieg ${entry}): ${why}`, () => {
      test.setTimeout(300_000);
      const wrong: string[] = [];
      let outsideX = 0;
      for (let t = FROM; t <= TO; t += M15) {
        // Wochenende: keine neue Kerze, gleiche Lage
        if (!bars.some((b) => b.time + M15 === t)) continue;
        if (X < t - HISTORY_DAYS.M15 * DAY) outsideX++;
        if (tradeOf(analyze(chartCtx(t), t).find((a) => a.tf === 'M15')!.candidate)) wrong.push(`${iso(t)} gezeigt`);
      }
      // Abdeckung: der Lauf prüft Zeitpunkte mit X vor dem Fenster
      expect(outsideX, 'Zeitpunkte mit X vor dem Verlaufsfenster').toBeGreaterThan(0);
      expect(wrong, 'Zeitpunkte mit Handel').toEqual([]);
    });
  }
});

test.describe('Laufender Harmonischer läuft weiter, nachdem X (und D) das Verlaufsfenster verließ (1122-A1.4 a)', () => {
  frm('Bat Kauf XAUUSD M15: X vor dem Fenster, der Handel bleibt und zeigt sein Ende einmal', () => {
    test.setTimeout(300_000);
    // die beiden Reihen überschneiden sich und stimmen dort überein
    const byTime = new Map([...XAUUSD_M15_0907_0928, ...XAUUSD_M15_0925_1008].map((r) => [r[0], r]));
    const joined: FormationBar[] = [...byTime.values()].sort((a, b) => a[0] - b[0]).map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
    const seen: string[] = [];
    let outsideX = 0;
    for (let t = at('2026-09-24T12:45'); t <= at('2026-09-28T06:00'); t += M15) {
      if (!joined.some((b) => b.time + M15 === t)) continue;
      const r = formationRequests('', 'XAUUSD', pastRequestEnd(t)).M15;
      const win = ratesWindow(r.from, r.to, M15);
      const ctx = new FormationContext('XAUUSD', { M15: { bars: joined.filter((b) => b.time >= win.from && b.time < win.to), missing: [] } }, opts);
      const c = analyzeBat(ctx, t).find((a) => a.tf === 'M15')!.candidate;
      const same = c.side === 'buy' && c.points.X?.time === at('2026-09-16T22:00') && c.trade?.status !== undefined;
      seen.push(same ? `${c.trade!.entry!.toFixed(2)} ${c.trade!.status!.endIdx === undefined ? 'läuft' : `Ende ${c.trade!.status!.kind}`}` : '-');
      if (same && c.points.X!.time < t - HISTORY_DAYS.M15 * DAY) outsideX++;
    }
    expect(outsideX, 'Schlüsse mit X vor dem Verlaufsfenster').toBeGreaterThan(0);
    const end = seen.indexOf('4253.95 Ende breakeven');
    expect(end, 'Ende gezeigt').toBeGreaterThan(0);
    // bis zum Ende ohne Lücke derselbe laufende Handel, danach nie wieder
    expect(seen.slice(0, end).filter((x) => x !== '4253.95 läuft')).toEqual([]);
    expect(seen.slice(end + 1).filter((x) => x !== '-')).toEqual([]);
    expect(seen.length).toBeGreaterThan(end + 1);
  });

  frm('Crab Kauf H4, Einstieg an der Umkehrkerze: D vor dem Fenster, der Einstieg darin (`entryAfterD`)', () => {
    const SHORT = atOf();
    const d = SHORT.d!;
    const D = 81.4;
    const rows: Row[] = chop(harmonic([100, 130, 112, 123.68, D]), d - 5, d - 1).slice(0, d + 1);
    // Umkehrkerze (Engulf der Formations-Zeiteinheit): Einstieg an Kerze d + 2
    rows.push([D + 9, D + 9.1, D + 0.05, D + 0.1], [D + 0.1, D + 10, D + 0.05, D + 9.9]);
    // 14 Züge zwischen 87 und 96 (neue Wendepunkte, weder Ziel noch Stop), dann Schluss unter dem Stop
    const closes: number[] = [];
    let p = D + 9.9;
    for (let leg = 0; leg < 14; leg++) {
      const to = leg % 2 === 0 ? 96 : 87;
      for (let j = 1; j <= 5; j++) closes.push(p + ((to - p) * j) / 5);
      p = to;
    }
    rows.push(...walk(D + 9.9, closes));
    const stopped = rows.length;
    rows.push(plain(p, 80), plain(80, 80), plain(80, 80));
    const series = barsOf(rows, H4).map((b, i) => (i > d ? { ...b, time: b.time + 130 * D1 } : b));
    for (let i = d + 2; i < series.length; i++) {
      const t = series[i].time + H4;
      expect(series[d].time, 'D liegt vor dem Fenster').toBeLessThan(t - HISTORY_DAYS.H4 * DAY);
      expect(series[d + 2].time, 'der Einstieg liegt darin').toBeGreaterThanOrEqual(t - HISTORY_DAYS.H4 * DAY);
      const ctx = new FormationContext('TEST', { H4: { bars: series.slice(0, i + 1), missing: [] } }, { trend: FIXTURE_TREND });
      const c = analyzeCrb(ctx, t).find((a) => a.tf === 'H4')!.candidate;
      const got = [c.trade?.entryIdx, c.trade?.status?.endIdx];
      if (i < stopped) expect(got, `Kerze ${i}: läuft`).toEqual([d + 2, undefined]);
      else if (i === stopped) expect(got, `Kerze ${i}: Ende`).toEqual([d + 2, stopped]);
      else expect(got, `Kerze ${i}: nach dem Ende`).toEqual([undefined, undefined]);
    }
  });
});
