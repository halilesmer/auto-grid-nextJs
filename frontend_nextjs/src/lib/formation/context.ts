/**
 * Kontext mehrerer Zeiteinheiten (FRZ-27) für die Prüfung einer Formation.
 * Die Indikatoren werden je Zeiteinheit einmal über die ganze Reihe gerechnet. Sie sind kausal,
 * deshalb gibt `view(tf, t)` nur geschlossene Kerzen bis t frei: kein Blick in die Zukunft
 * (docs/analyse-regeln.md, BKT-09). So taugt dieselbe Erkennung später für Backtest und Alarm.
 */
import { TIMEFRAME_SEC, type MissingRange } from '@/lib/analysis/candles';
import { gapBetween } from '@/lib/analysis/fractals';
import { atrSeries, narrowRange, rsi, wave, wideRange, type Series } from './indicators';
import { CONTEXT_TIMEFRAMES, DEFAULT_TREND_SETTINGS, LOWER_ONLY_TF, WAVE_PARAMS, type ContextTimeframe, type TrendSettings, type TrendTimeframe } from './params';
import { DEFAULT_FORMATION_RULES, rulesFingerprint, sanitizeFormationRules, type FormationRules } from './rules';
import { notePrefix } from './trdFormation';
import { usableTrendSettings } from './trdPath';
import { W1_SEC } from './weekly';
import type { FormationBar } from './types';

export interface TimeframeView {
  tf: TrendTimeframe;
  /** Trend-Einstellungen des Nutzers: Formationen und Linie rechnen damit (Halil 2026-11-05) */
  trend: TrendSettings;
  bars: FormationBar[];
  /** Fehlende Datenbereiche der Reihe (für die Fläche „Datenlücke“ im Chart, UI-13); `bars` tragen sie als `gapBefore` */
  missing: GapRange[];
  rsi: Series;
  wave: Series;
  atr: Series;
  wide: (boolean | null)[];
  narrow: (boolean | null)[];
}

type GapRange = Pick<MissingRange, 'from' | 'to'>;

/** Kerzen einer Zeiteinheit, optional mit den fehlenden Datenbereichen (wie im Chart: sie trennen Fraktal-Nachbarn) */
export type TimeframeInput = readonly FormationBar[] | { bars: readonly FormationBar[]; missing: readonly GapRange[] };

/**
 * W1 (aus D1 gebildet, weekly.ts) dient nur Trend, RSI und Divergenz, M5 nur als tiefere Zeiteinheit von M15 (1208-A6.3.3); beide sind nicht Teil von
 * `timeframes()`: keine Zonen, keine Fib, keine Suche
 */
export type ContextInput = Partial<Record<TrendTimeframe, TimeframeInput>>;

const durationOf = (tf: TrendTimeframe): number => (tf === 'W1' ? W1_SEC : TIMEFRAME_SEC[tf]);

/** Kopie der Kerzen; wo ein fehlender Bereich zwischen zwei Kerzen liegt, trägt die spätere `gapBefore` */
function markGaps(bars: readonly FormationBar[], missing: readonly GapRange[]): FormationBar[] {
  if (missing.length === 0) return [...bars];
  return bars.map((b, i) => (i > 0 && gapBetween(missing, bars[i - 1].time, b.time) ? { ...b, gapBefore: true } : b));
}

export class FormationContext {
  readonly symbol: string;
  /** Einstiegsregel der AB=CD-Suche (1126-A20.2.1.2); nur der mocked e2e build schaltet sie für Tests der Handelsblock-Darstellung aus (`entryRuleOn`) */
  readonly entryRule: boolean;
  /** Einstellbare Formationsregeln des Nutzers (1208-A8); ohne Angabe die des Regelbuchs */
  readonly rules: Readonly<FormationRules>;
  /**
   * Alle Einstellungen der Suche außer den Kerzen (Symbol und jede Option des Konstruktors, mit den tatsächlich benutzten Werten), als Zeichenkette: zwei Kontexte mit
   * gleichem Schlüssel und gleichen Kerzen bis zu einem Schluss zeigen dort denselben Handel (Merkzettel der früheren Schlüsse, shownTrade.ts, 1204-A3.2). Eine neue Option
   * des Konstruktors kommt von selbst dazu. `rules` steht nur darin, wenn sie von der Voreinstellung abweichen (sonst bliebe der Schlüssel nicht der bisherige).
   */
  readonly settingsKey: string;
  private readonly full = new Map<TrendTimeframe, TimeframeView>();

  constructor(symbol: string, input: ContextInput, options: { trend?: TrendSettings; entryRule?: boolean; rules?: FormationRules } = {}) {
    this.symbol = symbol;
    this.entryRule = options.entryRule ?? true;
    const trend = usableTrendSettings(options.trend ?? DEFAULT_TREND_SETTINGS);
    this.rules = options.rules ? sanitizeFormationRules(options.rules) : DEFAULT_FORMATION_RULES;
    const { rules: _rules, ...rest } = options;
    void _rules;
    this.settingsKey = JSON.stringify({ symbol, ...rest, trend, entryRule: this.entryRule, ...(rulesFingerprint(this.rules) ? { rules: this.rules } : {}) });
    for (const tf of [...CONTEXT_TIMEFRAMES, 'W1', LOWER_ONLY_TF] as const) {
      const given = input[tf];
      if (!given) continue;
      const missing = 'bars' in given ? given.missing : [];
      const bars = 'bars' in given ? given.bars : given;
      // M5 ohne Kerzen gilt als nicht geladen: die Regeln der tieferen Zeiteinheit bleiben dann wie ohne M5 (nicht messbar statt ☐)
      if (tf === LOWER_ONLY_TF && bars.length === 0) continue;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (![b.time, b.open, b.high, b.low, b.close].every(Number.isFinite)) {
          throw new Error(`Kerzen ${tf}: keine endliche Zahl bei Index ${i}`);
        }
      }
      for (let i = 1; i < bars.length; i++) {
        if (!(bars[i].time > bars[i - 1].time)) {
          throw new Error(`Kerzen ${tf}: Zeit nicht streng steigend bei Index ${i}`);
        }
      }
      const full: TimeframeView = {
        tf,
        trend,
        bars: markGaps(bars, missing),
        missing: [...missing],
        rsi: rsi(bars),
        wave: wave(bars, WAVE_PARAMS.fast, WAVE_PARAMS.slow, WAVE_PARAMS.source),
        atr: atrSeries(bars),
        wide: wideRange(bars),
        narrow: narrowRange(bars),
      };
      this.full.set(tf, full);
      notePrefix(full, full);
    }
  }

  /** Ganze Reihe der Zeiteinheit (alle Kerzen); jede Ansicht `view(tf, t)` ist ihr vorderer Teil */
  series(tf: TrendTimeframe): TimeframeView | null {
    return this.full.get(tf) ?? null;
  }

  /** Zeiteinheiten, für die Kerzen geladen sind (hoch → tief) */
  timeframes(): ContextTimeframe[] {
    return CONTEXT_TIMEFRAMES.filter((tf) => this.full.has(tf));
  }

  /** Anzahl Kerzen von `tf`, die zum Zeitpunkt t (MT5-Sekunden) geschlossen sind: time + Dauer ≤ t */
  closedCount(tf: TrendTimeframe, t: number): number {
    const view = this.full.get(tf);
    if (!view) return 0;
    const dur = durationOf(tf);
    let lo = 0;
    let hi = view.bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (view.bars[mid].time + dur <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Geschlossene Kerzen und Indikatoren von `tf` zum Zeitpunkt t; null, wenn `tf` nicht geladen ist */
  view(tf: TrendTimeframe, t: number): TimeframeView | null {
    const view = this.full.get(tf);
    if (!view) return null;
    const n = this.closedCount(tf, t);
    const out: TimeframeView = {
      tf,
      trend: view.trend,
      bars: view.bars.slice(0, n),
      missing: view.missing,
      rsi: view.rsi.slice(0, n),
      wave: view.wave.slice(0, n),
      atr: view.atr.slice(0, n),
      wide: view.wide.slice(0, n),
      narrow: view.narrow.slice(0, n),
    };
    // vorderer Teil der Reihe: Trendrichtung und Trend aus einem Lauf je Reihe (`seriesTape`, 1205-A2)
    notePrefix(out, view);
    return out;
  }
}
