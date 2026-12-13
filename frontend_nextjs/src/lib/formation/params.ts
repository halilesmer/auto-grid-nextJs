/**
 * Zahlen der Formationserkennung an einer Stelle. Schlüssel = Bedingungs-ID.
 * Wer eine Annahme ändern will, ändert sie hier und nirgends sonst.
 */
import type { Timeframe } from '@/lib/analysis/candles';

/** RSI-Einstellung (SIG-01): Periode, Schlusskurs, Linien */
export const RSI_PARAMS = { period: 7, overbought: 80, oversold: 20 } as const;

/** Wave = SMA(schnell) − SMA(langsam) des Schlusskurses (SIG-10; Quelle: Halil, 1208-A6.2.3.1, wie Chart-EWO und Trendlinie) */
export const WAVE_PARAMS = { fast: 5, slow: 35, source: 'close' } as const;

/** Volumenstarke Kerze (SIG-34, Annahme): Spanne ≥ factor × mittlere Spanne der letzten `lookback` Kerzen */
export const WIDE_RANGE_PARAMS = { factor: 1.5, lookback: 20 } as const;

/** Hilfsmaß ohne Bedingungs-ID: Toleranz und Abstände */
export const ATR_PERIOD = 14;

/** Zeiteinheiten des Kontexts (FRZ-27), von hoch nach tief */
export const CONTEXT_TIMEFRAMES = ['D1', 'H4', 'H1', 'M15'] as const satisfies readonly Timeframe[];
export type ContextTimeframe = (typeof CONTEXT_TIMEFRAMES)[number];
/**
 * Nur tiefere Zeiteinheit (1208-A6.3.3, Halil: B): M5 ist die nächsttiefere Zeiteinheit von M15, wie M15 die von H1. M5 liefert Kerzen, RSI, Wave, ATR,
 * Volumenstärke und Trend für die Regeln, die die tiefere Zeiteinheit lesen (Umkehrkerze, Engulf); keine Zonen, keine Fib, keine Suche (ABCD-25).
 * Das Gegenstück zu W1 (nur höhere Zeiteinheit von D1).
 */
export const LOWER_ONLY_TF = 'M5' as const satisfies Timeframe;
/** Zeiteinheiten mit geladenen Kerzen aus dem Worker: der Kontext plus M5 (von hoch nach tief) */
export const CANDLE_TIMEFRAMES = [...CONTEXT_TIMEFRAMES, LOWER_ONLY_TF] as const;
export type CandleTimeframe = (typeof CANDLE_TIMEFRAMES)[number];
/** Zeiteinheiten einer Umgebung (Ansicht, Trend, RSI, Divergenz): der Kontext, W1 (aus D1 gebildet, nur höhere Zeiteinheit von D1) und M5 (nur tiefere von M15) */
export type TrendTimeframe = 'W1' | CandleTimeframe;

/** Fraktal-Zone (FRZ). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const FRZ_PARAMS = {
  /** FRZ-02/03: geschlossene Nachbarkerzen je Seite */
  neighbors: 2,
  /** FRZ-13 (Annahme): Zone zu dünn, wenn Höhe < Anteil der Spanne der rechten Nachbarkerze */
  thinRatio: 0.25,
  /** FRZ-14: dünne Zone wird auf diesen Anteil der Spanne der rechten Nachbarkerze erweitert */
  thinWiden: 0.5,
  /** FRZ-15: ohne Docht gilt dieser Anteil der Spanne der linken Nachbarkerze */
  wicklessDepth: 0.5,
  /** FRZ-16 (Verhältnis: Annahme): Manipulationsdocht = Docht ≥ ratio × Körper; in jeder Zeiteinheit, gemessen an der Kerze der Zeiteinheit der Zone (Halil, 1208-A6.3.4.2) */
  manipulation: { ratio: 2 },
  /** FRZ-20: Zonen je Seite. M15 = 1 hat Halil entschieden (1208-A6.3.4.1; keine Zahl im Regelwerk) */
  zonesPerSide: { D1: 2, H4: 2, H1: 1, M15: 1 },
  /** FRZ-21 (Annahme, 2025-11-04 von 1 auf 2: die D1-Zone des DAX-Beispiels liegt 1,9 × ATR entfernt): „nahe am Kurs“ = Abstand ≤ dieses Vielfache der ATR(14) der höheren Zeiteinheit; gilt auch für FRZ-28 (D1-Zone zusätzlich in H1 zeigen) */
  nearAtr: 2,
  /** FRZ-22 (Annahme): zusammenlegen, wenn die Lücke ≤ Faktor × Höhe der kleineren Zone ist */
  mergeGap: 1,
  /** FRZ-31 (Annahme): Test = Kerze kommt bis auf Faktor × Zonenhöhe an die Zone */
  testReach: 1,
  /** FRZ-32: starke Zone ab so vielen gescheiterten Tests (oder Zonen ineinander, FRZ-29) */
  strongTests: 2,
  /** FRZ-34: sehr starke Zone ab so vielen Tests bzw. Zonen ineinander */
  veryStrongTests: 3,
  veryStrongNest: 3,
  /** FRZ-29: Zonen ineinander, ab denen die Zone stark ist */
  strongNest: 2,
  /** FRZ-39 (Annahme): frische Umkehrzone = höchstens so viele Rücktests, Bruch höchstens so viele Kerzen zurück */
  fresh: { maxRetests: 1, maxBars: 30 },
} as const;

/** Fibonacci (FIB). Level in Notation Start = 1, Ende = 0; Ausdehnungen als Anteil des Impulses jenseits des Endes (−0.272 = 0.272). */
export const FIB_PARAMS = {
  /** FIB-10: Level der Korrekturzone */
  retrace: [0.382, 0.5, 0.618],
  /** FIB-09 (Z-FIB-04, Z-FIB-05): voller Satz inklusive 0.236, 0.786, 0.886 */
  levels: [0.236, 0.382, 0.5, 0.618, 0.786, 0.886],
  /** FIB-18: Ausdehnungen (−0.272, −0.414, −0.618) */
  extensions: [0.272, 0.414, 0.618],
  /** FIB-13: Schale = Wende ab diesem Level, ohne 0.382 zu berühren */
  bowl: 0.236,
  /** FIB-16 (Annahme): Wende vor diesem Level gilt als stark */
  strongTurn: 0.5,
  /** FIB-17 (Annahme): Wenden ab diesem Level gehören nicht zur Korrekturzone */
  farLevel: 0.786,
  /** FIB-28: größtes Level des Satzes; tiefer ist „alle Level überschritten“ */
  lastLevel: 0.886,
  /** FIB-15: aufeinanderfolgende Schlüsse jenseits des Starts beenden die Messung */
  endCloses: 2,
  /** FIB-25 (Annahme): „zusammenfallen“ = Abstand Level–Zonenkante ≤ dieser Anteil der Zonenhöhe */
  nearZone: 0.5,
} as const;

/** Signale (SIG). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const SIG_PARAMS = {
  /** SIG-35 (Annahme): volumenarm = Spanne ≤ factor × Mittel der letzten `lookback` Kerzen, „viele“ = `run` Kerzen in Folge */
  narrow: { factor: 0.5, lookback: 20, run: 3 },
  /** SIG-44 (Annahme): Gegendocht der Testere-Kerze höchstens dieser Anteil ihrer Spanne */
  sawWick: 0.1,
  /** SIG-46: Kerzen je Zusammenfassung (M15 → H1, H1 → H4) */
  mergeBars: 4,
} as const;

export const TREND_RULES = ['groesse', 'welle', 'geruest', 'filter', 'welle382'] as const;
export type TrendRule = (typeof TREND_RULES)[number];

/** Preis, aus dem der EWO des Trendzugs rechnet: Mitte der Kerze (high + low) / 2 oder Schluss (Halil 2026-11-25, 1125-A1) */
export const EWO_SOURCES = ['hl2', 'close'] as const;
export type EwoSource = (typeof EWO_SOURCES)[number];

/** Regeln ohne Mindestgröße in ATR: `welle` und `welle382` (EWO + Fibo 382) messen die Korrekturen nicht gegen ein ATR-Maß */
export const ruleHasNoSize = (rule: TrendRule): boolean => rule === 'welle' || rule === 'welle382';

/** Maß für „Schenkel zu lang“ (Halil 2026-11-26, 1125-A2.1): Vielfaches des vorigen Schenkels, ATR-Vielfaches, Kerzenzahl oder aus */
export const LEG_MEASURES = ['mult', 'atr', 'bars', 'off'] as const;
export type LegMeasure = (typeof LEG_MEASURES)[number];
export const LEG_MULTS = [1.618, 2.618, 4.236] as const;

/** Einstellungen des Trendzugs (`buildTrend`); Standard in TRD_PARAMS */
export interface TrendOptions {
  rule: TrendRule;
  minSize: number;
  atrPeriod: number;
  ewoFast: number;
  ewoSlow: number;
  ewoSource: EwoSource;
  ewoRetreat: number;
  changeCloses: number;
  /** Langer Schenkel (nur Regel `welle382`): Maß, Vielfaches des vorigen Schenkels, ATR-Vielfaches, Kerzenzahl */
  legMeasure: LegMeasure;
  legMult: number;
  legAtr: number;
  legBars: number;
}

/** Tage Verlauf je Zeiteinheit: genug Wendepunkte für die Suche, wenig genug für eine schnelle Antwort (Annahme) */
export const D1_VIEW_DAYS = 400;
export const HISTORY_DAYS = { D1: D1_VIEW_DAYS, H4: 120, H1: 40, M15: 10 } as const satisfies Record<ContextTimeframe, number>;
/**
 * Vorlauf vor dem Verlaufsfenster (1114-A4): der Trendzug beginnt an der ersten geladenen Kerze; ohne Vorlauf zeichnet er die Wendepunkte im
 * Fenster neu, sobald der Anfang weiterrückt, und ein laufender Handel verschwindet. Ein Fenster Vorlauf: gemessen (XAUUSD, 2026-11-24) sind die
 * Wendepunkte im Fenster dann dieselben wie mit einem Jahr Kerzen (H4 1063, H1 709, M15 449 Zeitpunkte); „beim Einstieg gezeigt“ rechnet den
 * Einstiegsschluss eines laufenden Handels, dessen Fenster bis zu einem Fenster vor dem jetzigen beginnt. D1 hat keinen eigenen Vorlauf: die D1-Ansicht
 * ist der ganze D1-Verlauf für W1 (`W1_HISTORY_DAYS`, splitDaily).
 */
export const TREND_LEAD_DAYS = { H4: HISTORY_DAYS.H4, H1: HISTORY_DAYS.H1, M15: HISTORY_DAYS.M15 } as const;

/** Trend (TRD). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const TRD_PARAMS = {
  /**
   * Trendzug (Halil 2026-10-31, gemessen an Referenzcharts). Annahmen: Die ATR steht nicht im Referenzmaterial,
   * EWO 5/35 ist nicht belegt. `rule`: reine Mindestgröße, ein Punkt je EWO-Welle, EWO-Gerüst oder Mindestgröße mit EWO-Filter.
   */
  trend: {
    rule: 'groesse' as TrendRule,
    /** ein Schenkel gilt ab diesem Vielfachen der ATR an seiner Endkerze */
    minSize: 2.5,
    atrPeriod: ATR_PERIOD,
    ewoFast: WAVE_PARAMS.fast,
    ewoSlow: WAVE_PARAMS.slow,
    /** Rechenbasis der Bibliothek ohne Einstellung (der Chart-Standard `DEFAULT_TREND_SETTINGS` nimmt den Schluss) */
    ewoSource: 'hl2' as EwoSource,
    /** Regel `filter`: Eine Korrektur fällt weg, wenn der EWO in ihr weniger als diesen Anteil zurückkam */
    ewoRetreat: 0.2,
    /** Bibliothek ohne Teilung; der Chart-Standard (`DEFAULT_TREND_SETTINGS`) teilt */
    legMeasure: 'off' as LegMeasure,
    legMult: 2.618,
    legAtr: 15,
    legBars: 80,
  },
  /** Regel `welle382` (EWO + Fibo 382, Halil 2026-11-10): eine Gegenbewegung unter diesem Anteil des vorigen Schenkels (Docht zu Docht) wird nicht gezeichnet; Zahl aus FIB_PARAMS */
  fiboMinCorrection: FIB_PARAMS.retrace[0],
  /** TRD-08 (Annahme): Zwischenbereich beginnt bei diesem Anteil der Mindestgröße */
  gapLow: 0.5,
  /** TRD-17 (Halil 2026-10-31): aufeinanderfolgende Schlüsse jenseits der Bezugszone für den Wechsel */
  changeCloses: 1,
  /** TRD-22 (Annahme): „ähnlich“ = Anteil der vorigen Korrektur von … bis … */
  regular: { min: 0.75, max: 1.33 },
  /** TRD-23, TRD-24 (Annahme): so viele Korrekturen bzw. Impulse in Folge, jede kürzer als die vorige */
  shrinkCount: 2,
  /** TRD-30 (Annahme): Kerzen ohne neuen Impuls und ohne Wechsel */
  sidewaysBars: 50,
  /** TRD-38 (Annahme): „fast gleich“ = Abweichung am rechten Rand unter diesem Anteil der letzten Korrekturlänge */
  lineKeep: 0.1,
  /** TRD-21: Mindestkorrektur und Mindestausdehnung als Anteil des Impulses (Zahlen aus FIB_PARAMS) */
  healthy: { minCorrection: FIB_PARAMS.retrace[0], minExtension: FIB_PARAMS.extensions[0] },
  /** TRD-32, TRD-33: Mindestzahl Gründe gegen bzw. mit dem Trend */
  reasons: { counter: 3, with: 2 },
  /** TRD-48: Kerzen der tieferen Zeiteinheit, ab denen die Struktur auch in der höheren zählt, bzw. nicht mehr */
  lowerTfBars: { counts: 8, notCounts: 3 },
} as const;

/** Einstellungen des Trendzugs im Chart (ANA-21); Linie und Formationen rechnen damit (Halil 2026-11-05); im Browser gespeichert */
export type TrendSettings = TrendOptions;

export const DEFAULT_TREND_SETTINGS: TrendSettings = {
  ...TRD_PARAMS.trend,
  /** Chart-Standard (Halil 2026-11-12): EWO + Fibo 382; `TRD_PARAMS.trend.rule` bleibt die Rechenbasis der Bibliothek */
  rule: 'welle382',
  /**
   * Chart-Standard (Halil 2026-11-25, 1125-A1.4): EWO aus dem Schluss. Mit (high + low) / 2 setzte der Zug am 2026-09-10 20:00 (EURUSD H4) ein
   * Hoch, wo Halils EWO-Fenster (Quelle Schluss) den EWO schon rot zeigte.
   */
  ewoSource: 'close',
  changeCloses: TRD_PARAMS.changeCloses,
  /** Halil 2026-11-26, 1125-A2.1: Schenkel über dem 2,618-fachen des vorigen wird geteilt */
  legMeasure: 'mult',
};

/** Grenzen der Regler im Chart (Annahme, gewählt damit die Rechnung stabil bleibt) */
export const TREND_LIMITS = {
  minSize: { min: 0.5, max: 3.5, step: 0.25 },
  ewoRetreat: { min: 0.1, max: 0.8, step: 0.1 },
  ewoFast: { min: 2, max: 50 },
  ewoSlow: { min: 3, max: 200 },
  atrPeriod: { min: 2, max: 100 },
  legAtr: { min: 6, max: 30, step: 1 },
  legBars: { min: 20, max: 500, step: 1 },
} as const;

/** AB=CD (ABCD). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. Ausdehnungen als Anteil von AB. */
export const ABCD_PARAMS = {
  /** ABCD-04: Mindestkorrektur B → C (Zahl aus FIB_PARAMS) */
  minCorrection: FIB_PARAMS.retrace[0],
  /** ABCD-06: Mindest-Extension der Fib A → B (Zahl aus FIB_PARAMS); Level 1 muss mindestens dort liegen */
  minExtension: FIB_PARAMS.extensions[0],
  /** ABCD-06: größte Korrekturtiefe, bei der Level 1 noch die Mindest-Extension erreicht (1 − 0.272) */
  maxCorrection: 1 - FIB_PARAMS.extensions[0],
  /** Auswahl der Punkte (Annahme): C wird unter den letzten so vielen Wendepunkten gesucht */
  lookbackPivots: 6,
  /** ABCD-08 (Annahme): D gilt als erreicht, wenn der Kurs höchstens diesen Anteil von AB vor Level 1 endet */
  tolerance: 0.05,
  /** Verlängertes AB=CD (1208-A8, ABCD-30, nur mit der Einstellung): Stufen des D-Ziels nach Level 1, als Vielfache von AB ab C */
  extendTo: [1.382, 1.618],
  /**
   * 1123-A (Annahme, Halil kann die Zahl ändern): Proportion des D-Beins. Ist der Handel beendet und liegt D weiter als dieses Vielfache von AB
   * jenseits von C (CD/AB), ist die Proportion verloren: das AB=CD wird nicht mehr gewählt, die Suche geht mit dem nächsten Tripel weiter.
   * 1.618 ist die äußerste Länge des verlängerten AB=CD im Regelbuch (nur Nebenquelle; gehandelt wird nur Level 1).
   * Mit „Uzayan AB=CD“ (1212-A42.1) nimmt der Docht darüber ein AB=CD ohne Handel erst weg, wenn es ungültig ist; am Level 1,618 entscheidet der Schluss.
   */
  maxCdAb: 1.618,
  /** ABCD-11 (Annahme): „nahe“ = Abstand höchstens dieses Vielfache der ATR(14) der Formations-Zeiteinheit */
  nearAtr: 0.5,
  /**
   * ABCD-28 (Annahme, Halil 1208-A6.2.6): Faktoren der BC-Inversion, D = C + k × |C − B| in Richtung B (CD/BC = k). Bei reinem AB=CD liegt D bei BC-Inversion 1/r.
   * „Nahe“ wie ABCD-11 (`nearAtr`).
   */
  bcInversion: [1.618, 2, 2.618],
  /** ABCD-18 (Annahme): RSI(7) kurz vor dem Extrem */
  rsiNear: { sell: 75, buy: 25 },
  /** ABCD-23 (Annahme): Untergrenze, so viele volumenstarke Kerzen in Richtung C → D schließen aus; zusätzlich müssen sie die schmalen Kerzen im D-Bein übertreffen (Impuls-Vergleich wie SIG-37, 1126-A20.2.1.1) */
  wideBars: 2,
  /** ABCD-25: Zeiteinheiten, in denen AB=CD nicht gilt */
  excludedTimeframes: ['M1', 'M5'] as readonly string[],
  /** ABCD-15: Retracement-Level der größeren Gegenbewegung, das als zweites Level zählt */
  confluenceLevel: 0.618,
  /** Z-ABCD-05: Ziele der Ziel-Fib; `stop` ist der 1:1-Stop, den Z-ABCD-07 eingefroren zeigt (Level in Notation Start = 1, Ende = 0) */
  targets: { tp1: 0.382, tp2: 0.618, stop: 0.382, divergence: 0.786 },
} as const;

/** Doppeltop / Doppelboden (CDT). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const CDT_PARAMS = {
  /** CDT-04: Mindesttiefe der Korrektur H1 → N als Anteil der Fib Impulsbeginn → H1 (Zahl aus FIB_PARAMS) */
  minCorrection: FIB_PARAMS.retrace[0],
  /** CDT-15: ein Schluss jenseits von H1 verletzt nur mit einer volumenstarken Kerze oder dieser Ausdehnung der Fib Impulsbeginn → H1 (FIB-21) */
  violationExtension: FIB_PARAMS.extensions[0],
  /** Auswahl der Punkte (Annahme): N wird unter den letzten so vielen Wendepunkten gesucht, H1 ist der Wendepunkt davor */
  lookbackPivots: 6,
  /** CDT-08 (Annahme): mittlere Spanne der letzten `bars` Kerzen vor H2 höchstens `ratio` × die vor H1 */
  approach: { bars: 5, ratio: 0.8 },
  /** CDT-10: „nahe“ = Abstand zur Zone höchstens dieses Vielfache der ATR(14) (wie ABCD-11) */
  nearAtr: ABCD_PARAMS.nearAtr,
  /** CDT-11: Zeiteinheiten der Formation */
  timeframes: ['H1', 'H4', 'D1'] as readonly string[],
} as const;

/** XABCD-Formationen (GAR, BAT). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const HARMONIC_PARAMS = {
  /** Auswahl der Punkte (Annahme): C wird unter den letzten so vielen Wendepunkten gesucht, X, A, B sind die drei davor */
  lookbackPivots: ABCD_PARAMS.lookbackPivots,
  /** Berührung der Pflicht-Level: bis so viele Pips davor gilt als Berührung */
  touchPips: 1,
  /** Größe eines Pips je Symbolart (Annahme für Gold, Silber und die übrigen Symbole) */
  pip: { default: 0.0001, jpy: 0.01, gold: 0.1, silver: 0.01, other: 0.01 },
  /** GAR-09, BAT-09 (Annahme): Abstand AB=CD-D ↔ Harmonik-D höchstens dieses Vielfache der ATR(14) */
  nearAtr: 1,
  /** GAR-11, BAT-10 (Annahme): Dauer X → D in Kerzen und Höhe X → A als Vielfaches der ATR(14) */
  space: { bars: 30, atr: 4 },
  /** GAR-12, BAT-12: Zeiteinheiten ab H4 */
  highTimeframes: ['H4', 'D1'] as readonly string[],
  /** GAR-19 (Annahme): „lange im Extrem“ = so viele Schlüsse in Folge in der nächsthöheren Zeiteinheit */
  longRun: 6,
  /** BAT-02 (Annahme): Anteil volumenstarker Kerzen von X → A */
  wideShare: 0.5,
  /** Z-GAR-06, Z-BAT-06: Ziele und 1:1-Stop der Ziel-Fib A → D (Zahlen aus ABCD_PARAMS) */
  targets: ABCD_PARAMS.targets,
} as const;

/** Gartley (GAR). Level als Anteil der Strecke, Notation Start = 1, Ende = 0. */
export const GAR_PARAMS = {
  /** GAR-03: B berührt dieses Level der Fib X → A (Zahl aus FIB_PARAMS) */
  bLevel: FIB_PARAMS.retrace[2],
  /** GAR-04: C berührt dieses Level der Fib A → B */
  cLevel: FIB_PARAMS.retrace[2],
  /** GAR-05: Ausdehnung der Fib A → B, an der D fertig ist (Zahl aus FIB_PARAMS) */
  dExtension: FIB_PARAMS.extensions[0],
  /** GAR-06: sauberste Form, wenn C dieses Level der Fib A → B nicht berührt (Zahl aus FIB_PARAMS) */
  cClean: FIB_PARAMS.farLevel,
  /** GAR-07: D liegt an diesem Level der Fib X → A; Abstand höchstens dieser Anteil von X → A (Annahme) */
  dAtX: { level: FIB_PARAMS.farLevel, tolerance: 0.05 },
  /** GAR-15: B berührt dieses Level der Fib X → A (Ausschluss, keine Toleranz) */
  bExclude: FIB_PARAMS.farLevel,
  /** GAR-16: C berührt dieses Level der Fib A → B (Ausschluss, keine Toleranz; Zahl aus FIB_PARAMS) */
  cExclude: FIB_PARAMS.lastLevel,
} as const;

/** Bat (BAT). Level als Anteil der Strecke, Notation Start = 1, Ende = 0. */
export const BAT_PARAMS = {
  /** BAT-05: B berührt dieses Level der Fib X → A (Zahl aus FIB_PARAMS) */
  bLevel: FIB_PARAMS.retrace[1],
  /** BAT-06: C berührt mindestens dieses Level der Fib A → B (Zahl aus FIB_PARAMS) */
  cMin: FIB_PARAMS.retrace[0],
  /** BAT-07: D berührt dieses Level der Fib X → A (Zahl aus FIB_PARAMS) */
  dLevel: FIB_PARAMS.lastLevel,
  /** BAT-14: B berührt dieses Level der Fib X → A (Ausschluss, keine Toleranz; dann Gartley) */
  bExclude: FIB_PARAMS.retrace[2],
} as const;

/** Cypher (CYP). Level als Anteil der Strecke, Notation Start = 1, Ende = 0; Ausdehnungen als Anteil von X → A jenseits von A. */
export const CYP_PARAMS = {
  /** CYP-03: B berührt mindestens dieses Level der Fib X → A (Zahl aus FIB_PARAMS) */
  bLevel: FIB_PARAMS.retrace[0],
  /** CYP-04: C berührt mindestens diese Ausdehnung der Fib X → A (1.272, Zahl aus FIB_PARAMS) */
  cExtension: FIB_PARAMS.extensions[0],
  /** CYP-11: C schließt nicht jenseits dieser Ausdehnung der Fib X → A (1.414, Zahl aus FIB_PARAMS) */
  cExclude: FIB_PARAMS.extensions[1],
  /** CYP-15 (Annahme): B schließt nicht jenseits dieses Levels der Fib X → A (0.618, Zahl aus FIB_PARAMS) */
  bExclude: FIB_PARAMS.retrace[2],
  /** CYP-07: D berührt dieses Level der Fib X → C (Zahl aus FIB_PARAMS) */
  dLevel: FIB_PARAMS.levels[4],
  /** CYP-12: D liegt an dieser Ausdehnung der Fib B → C zurück jenseits von B (1.272, Zahl aus FIB_PARAMS) */
  bcInversion: 1 + FIB_PARAMS.extensions[0],
  /** CYP-10, CYP-12: „nahe“ = Abstand höchstens dieses Vielfache der ATR(14) (ABCD-11) */
  nearAtr: ABCD_PARAMS.nearAtr,
  /** Z-CYP-03: Ziele und 1:1-Stop der Ziel-Fib C → D (Zahlen aus ABCD_PARAMS) */
  targets: ABCD_PARAMS.targets,
} as const;

/**
 * Einstiegsweg je Formation (1209-A16.1, A20.2). `rsiOrReversal`: RSI am D im Extrem → Einstieg an der Berührung, sonst am Schluss der Umkehrkerze
 * der tieferen Zeiteinheit (SIG-05). Weitere Wege (nur RSI, nur Umkehrkerze, bedingungslos) kommen mit den Formationseinstellungen (1208-A8).
 */
export const ENTRY_PARAMS: { butterflyCrab: 'rsiOrReversal' } = {
  butterflyCrab: 'rsiOrReversal',
};

/** Butterfly (BUT). Level als Anteil der Strecke, Notation Start = 1, Ende = 0; Ausdehnungen als Anteil von X → A jenseits von X. */
export const BUT_PARAMS = {
  /** BUT-02: B berührt mindestens dieses Level der Fib X → A (Zahl aus FIB_PARAMS) */
  bLevel: FIB_PARAMS.levels[4],
  /** BUT-03: B berührt dieses Level der Fib X → A (Ausschluss, keine Toleranz; Zahl aus FIB_PARAMS) */
  bExclude: FIB_PARAMS.lastLevel,
  /** BUT-04: C berührt mindestens dieses Level der Fib A → B (Zahl aus FIB_PARAMS) */
  cMin: FIB_PARAMS.retrace[0],
  /** BUT-05: C berührt dieses Level der Fib A → B (Ausschluss, keine Toleranz; Zahl aus FIB_PARAMS) */
  cExclude: FIB_PARAMS.lastLevel,
  /** BUT-07: D berührt diese Ausdehnung der Fib X → A jenseits von X (1.272, Zahl aus FIB_PARAMS) */
  dExtension: FIB_PARAMS.extensions[0],
  /** BUT-08: C berührt mindestens dieses Level der Fib A → B (Zahl aus FIB_PARAMS) */
  cStrong: FIB_PARAMS.retrace[2],
  /** BUT-09: Rückprojektion der Strecke B → C um dieses Vielfache jenseits von B (Inversion 2) */
  bcInversion: 2,
  /** BUT-10: AB-Ausdehnung 1.618 = Level −0.618 der Fib A → B (Zahl aus FIB_PARAMS) */
  abExtension: FIB_PARAMS.extensions[2],
  /** BUT-09, BUT-10: „nahe“ = Abstand höchstens dieses Vielfache der ATR(14) (ABCD-11) */
  nearAtr: ABCD_PARAMS.nearAtr,
  /** Z-BUT-05: Ziele und 1:1-Stop der Ziel-Fib A → D (Zahlen aus ABCD_PARAMS) */
  targets: ABCD_PARAMS.targets,
} as const;

/** Crab (CRB) mit Variante Deep Crab. Level wie bei BUT; Ausdehnungen als Anteil von X → A jenseits von X. */
export const CRB_PARAMS = {
  /** CRB-02: C berührt mindestens dieses Level der Fib A → B (Zahl aus FIB_PARAMS) */
  cMin: FIB_PARAMS.retrace[0],
  /** CRB-03: C berührt dieses Level der Fib A → B (Ausschluss, keine Toleranz; Zahl aus FIB_PARAMS) */
  cExclude: FIB_PARAMS.lastLevel,
  /** CRB-04: D berührt diese Ausdehnung der Fib X → A jenseits von X (1.618, Zahl aus FIB_PARAMS) */
  dExtension: FIB_PARAMS.extensions[2],
  /** CRB-06: Crab, B berührt mindestens dieses Level der Fib X → A (Zahl aus FIB_PARAMS) */
  crabBMin: FIB_PARAMS.retrace[0],
  /** CRB-07: Crab, B berührt dieses Level der Fib X → A (Ausschluss, keine Toleranz; dann Butterfly; Zahl aus FIB_PARAMS) */
  crabBExclude: FIB_PARAMS.levels[4],
  /** CRB-08: Deep Crab, B berührt mindestens dieses Level der Fib X → A (Zahl aus FIB_PARAMS) */
  deepBMin: FIB_PARAMS.lastLevel,
  /** CRB-09: Deep Crab, B berührt dieses Level der Fib X → A (= X, Ausschluss, keine Toleranz) */
  deepBExclude: 1,
  /** CRB-10: Crab, BC-Rückprojektionen 2.618 und 3.618 */
  crabInversions: [2.618, 3.618] as readonly number[],
  /** CRB-11: Deep Crab, BC-Rückprojektionen 2 und 2.618 */
  deepInversions: [2, 2.618] as readonly number[],
  /** CRB-10, CRB-11: „nahe“ = Abstand höchstens dieses Vielfache der ATR(14) (ABCD-11) */
  nearAtr: ABCD_PARAMS.nearAtr,
  /** Z-CRB-04: Ziele und 1:1-Stop der Ziel-Fib A → D (Zahlen aus ABCD_PARAMS) */
  targets: ABCD_PARAMS.targets,
} as const;

/** 2618 (Doppeltop/-boden, dann Rücklauf an 0.618). Level als Anteil des Impulses, Notation Start = 1, Ende = 0. */
export const F2618_PARAMS = {
  /** 2618-05: Level, das die Korrektur berühren muss (keine Toleranz, FIB-09; Zahl aus FIB_PARAMS) */
  entryLevel: FIB_PARAMS.retrace[2],
  /** Z-2618-02: obere Grenze der Einstiegszone (Zahl aus FIB_PARAMS) */
  zoneLevel: FIB_PARAMS.retrace[1],
  /** Z-2618-03: Ziel 2 an der Ausdehnung −0.272 (Zahl aus FIB_PARAMS) */
  targetExtension: FIB_PARAMS.extensions[0],
  /** 2618-07: Level der größeren Bewegung (Zahlen aus FIB_PARAMS) */
  confluenceLevels: FIB_PARAMS.retrace,
  /** 2618-07 (Annahme): „liegt an“ = Abstand höchstens dieses Vielfache der ATR(14) (wie CDT-10) */
  nearAtr: CDT_PARAMS.nearAtr,
  /** 2618-08: Zeiteinheiten mit Verstärkung (1209-A22.2: „H4 oder höher“) */
  timeframes: ['H4', 'D1'] as readonly string[],
  /** Auswahl der Punkte: höchstens so viele Impulsenden I je Paar (das Paar H1/N wählt `CDT_PARAMS.lookbackPivots`) */
  maxEnds: 6,
} as const;

/** Libra (LIB). Level als Anteil der Fib P2 → P3, Notation Start = 1, Ende = 0. Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const LIB_PARAMS = {
  /** LIB-12, Z-LIB-02: Einstiegslevel (Zahl aus FIB_PARAMS.levels) */
  entryLevel: FIB_PARAMS.levels[4],
  /** Z-LIB-03: Mindestkorrektur und Ziel 2 (Zahlen aus FIB_PARAMS) */
  minCorrection: FIB_PARAMS.retrace[0],
  targetExtension: FIB_PARAMS.extensions[0],
  /** LIB-08, LIB-09: „nahe“ = Abstand höchstens dieses Vielfache der ATR(14) (ABCD-11) */
  nearAtr: ABCD_PARAMS.nearAtr,
  /** LIB-11: Mindest-CRV bis TP1 */
  minCrv: 2,
  /** Einstiegswahl (Annahme): am gewählten Einstieg muss das CRV bis TP1 mindestens so groß sein */
  floorCrv: 1,
  /** LIB-06: Zeiteinheiten mit Verstärkung */
  timeframes: ['H4', 'D1'] as readonly string[],
  /** LIB-07 (nur Nebenquelle): Zeiteinheiten, die die H4-Trendrichtung brauchen */
  needsHigherTrend: ['M15'] as readonly string[],
  /** LIB-16 (1209-A22.1 = B): `true` lässt die Libra auf M15 zu (dort gilt LIB-07 als Pflicht); `false` schließt M15 wieder aus. Die Einstellung kommt mit 1208-A8. */
  allowM15: true as boolean,
  /** LIB-14 (Annahme): Berührung später als so viele Kerzen nach P3 schließt aus */
  maxBarsToTouch: 30,
  /** LIB-15 (Annahme): mehr als so viele Fraktale zwischen P3 und Berührung schließen aus */
  maxFractals: 2,
  /** LIB-10: Ziele der Harmonik (Zahlen aus ABCD_PARAMS.targets) */
  harmonicTargets: [ABCD_PARAMS.targets.tp1, ABCD_PARAMS.targets.tp2],
  /** Auswahl der Punkte (Annahme): P2 unter den letzten so vielen Fraktalen, je P2 so viele frühere Fraktale als P1 */
  maxPeaks: 5,
  maxP2: 3,
  maxP1: 2,
  /** Auswahl der Punkte: höchstens so viele P3-Kandidaten je Paar */
  maxEnds: 6,
} as const;

/** Kopf-Schulter (OBO). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const OBO_PARAMS = {
  /** OBO-06 (Annahme): Schultern ähnlich groß = Verhältnis der Bewegungen innerhalb dieser Grenzen */
  shoulderRatio: { min: 0.8, max: 1.25 },
  /** OBO-07 (Annahme): rechte Schulter dauert so viele Male die Kerzen der Bewegung Kopf → N2 */
  consolidation: 1.5,
  /** OBO-10: „zusammenfallen“ = Abstand höchstens dieses Vielfache der ATR(14) (ABCD-11) */
  nearAtr: ABCD_PARAMS.nearAtr,
  /** OBO-09: Zeiteinheiten mit Verstärkung */
  timeframes: ['H4', 'D1'] as readonly string[],
  /** OBO-14: Zeiteinheiten unter H1 */
  belowH1: ['M15'] as readonly string[],
  /** Auswahl der Punkte (Annahme): Kopf unter den letzten so vielen Fraktalen, je Kopf so viele linke Schultern, so viele rechte Schultern */
  maxPeaks: 6,
  maxHeads: 3,
  maxLeft: 2,
  maxRight: 2,
} as const;

/** Trendfortsetzung (TDF: Flagge, steigendes Dreieck, Schale, Konsolidierung). Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const TDF_PARAMS = {
  /** TDF-07 (Annahme): die Pause läuft nicht tiefer als dieses Level der Fib auf den Impuls (Zahl aus FIB_PARAMS); tiefer gehört zur Harmonik (FIB-17) */
  maxDepth: FIB_PARAMS.retrace[2],
  /** TDF-12 (Annahme): die Kopie der oberen Linie liegt höchstens dieses Vielfache der ATR(14) vom zweiten Tief (Zahl aus ABCD-11) */
  parallelAtr: ABCD_PARAMS.nearAtr,
  /** TDF-14: das Ende der Flagge liegt zwischen diesen Leveln der Fib auf den Mast (Zahlen aus FIB_PARAMS) */
  flagDepth: { min: FIB_PARAMS.retrace[0], max: FIB_PARAMS.retrace[1] },
  /** TDF-18 (Annahme): „ungefähr gleicher Charakter“ = Tiefe der Korrektur nach H1 als Anteil der vorigen Korrektur (Zahlen aus OBO-06) */
  similar: OBO_PARAMS.shoulderRatio,
  /** TDF-21: die Schale dreht an diesem Level, ohne das zweite zu berühren (Zahlen aus FIB_PARAMS) */
  bowl: { reach: FIB_PARAMS.bowl, spare: FIB_PARAMS.retrace[0] },
  /** TDF-23: der Henkel bleibt über diesem Level der Fib vom Impulsende zum Tief der Schale (Zahl aus FIB_PARAMS) */
  handleLevel: FIB_PARAMS.retrace[1],
  /** TDF-24, TDF-28, TDF-29: Mindestzahl Berührungen oben und unten */
  touches: { top: 2, bottom: 2 },
  /** TDF-08: Zeiteinheiten unter H1 (1209-A23.1: M15 bleibt ausgeschlossen, anders als bei der Libra) */
  belowH1: ['M15'] as readonly string[],
  /** Z-TDF-07: Level der umgekehrten Fib (Zwischenziel, Strukturziel) */
  inversion: [1.618, 2],
  /** Auswahl der Punkte (Annahme): H1 unter den letzten so vielen Fraktalen, so viele Wellen (Tiefs, Hochs) nach H1 */
  maxImpulses: 5,
  maxWaves: 2,
} as const;

/** Trend-618 (T618). Level als Anteil der Fib P → I, Notation Start = 1, Ende = 0. Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const T618_PARAMS = {
  /** T618-01: so viele Impulse in Folge, jeder kürzer als der vorige (Zahl aus TRD_PARAMS, TRD-24) */
  shrinkCount: TRD_PARAMS.shrinkCount,
  /** T618-03: Berührungen der Linie, die 2 Anker zählen mit */
  touches: 2,
  /** T618-07: Level, das die Korrektur berühren muss (keine Toleranz; Zahl aus F2618_PARAMS) */
  entryLevel: F2618_PARAMS.entryLevel,
  /** Z-T618-02: obere Grenze der Einstiegszone (Zahl aus F2618_PARAMS) */
  zoneLevel: F2618_PARAMS.zoneLevel,
  /** Z-T618-02: Ziel-Level −0.272 und −0.618 der Fib P → I (Zahlen aus FIB_PARAMS) */
  targetExtensions: [FIB_PARAMS.extensions[0], FIB_PARAMS.extensions[2]] as readonly number[],
  /** Z-T618-04: Level 1 (AB=CD) und 1.618 der ABC-Expansion */
  expansion: [1, 1 + FIB_PARAMS.extensions[2]] as readonly number[],
  /** Auswahl der Punkte (Annahme): P unter den letzten so vielen Extremen der Seite, I unter den letzten `F2618_PARAMS.maxEnds` Impulsenden */
  maxPeaks: 4,
} as const;

/** Gemeinsame Zahlen der Linienformationen ENC und KEI. Mit „Annahme“ markierte Zahlen sind gewählt, nicht gemessen. */
export const LINE_CHANNEL_PARAMS = {
  /** ENC-04, KEI-05: Mindestzahl Berührungen oben und unten, abwechselnd gezählt (Zahlen aus TDF_PARAMS, TDF-28) */
  touches: TDF_PARAMS.touches,
  /** ENC-02, KEI-02: so viele Impulse in Folge, jeder kürzer als der vorige (Zahl aus TRD_PARAMS, TRD-24) */
  shrinkCount: TRD_PARAMS.shrinkCount,
  /** ENC-07: „regelmäßig“ = Anteil der vorigen Korrektur von … bis … (Zahlen aus TRD_PARAMS, TRD-22) */
  regular: TRD_PARAMS.regular,
  /** Auswahl der Punkte (Annahme): Beginn der Zählung unter den letzten so vielen Wendepunkten des Trendzugs */
  maxStarts: 6,
} as const;

/** Ending Channel (ENC) */
export const ENC_PARAMS = {
  /** Z-ENC-03: Ziel 2 = Kanalhöhe H, so oft in Trade-Richtung ab der Linie */
  heightTarget: 1,
} as const;

/** Wendekeil (KEI) */
export const KEI_PARAMS = {
  /** KEI-07: erneuter Test der Gegenlinie = so viele Berührungen oben nach dem 2-und-2 (Mindestzahl oben + 1) */
  retestTops: TDF_PARAMS.touches.top + 1,
  /** Z-KEI-02: Level der Fib auf die große Bewegung (Zahlen aus FIB_PARAMS) */
  targetLevels: [FIB_PARAMS.retrace[0], FIB_PARAMS.retrace[2]] as readonly number[],
} as const;

/** "Yakın" aday (1113-A4): geçersiz, en fazla bu kadar zorunlu şart eksik ve hiçbir dışlama tetiklenmemiş; şeritte görünür, rozete girmez */
export const NEAR_MISS_MAX_MISSING = 2;

/** Favorilerde "Takip" (FRM-51, 1202-A1): henüz geçerli olmayan formasyonun en az bu kadar zorunlu şartı sağlanmış olmalı */
export const WATCH_MIN_REQUIRED_MET = 3;
