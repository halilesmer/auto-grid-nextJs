import type { FillModel } from './broker/pathBroker';
import type { PathChoice } from './protocol';

export const DATA_TIMEFRAMES = ['M1', 'M5', 'M15', 'H1'] as const;
export type DataTimeframe = (typeof DATA_TIMEFRAMES)[number];
export const isDataTimeframe = (tf: string): tf is DataTimeframe => (DATA_TIMEFRAMES as readonly string[]).includes(tf);

export interface RunSettingsValue {
  /** Datenquelle: Import-ID eines CSV-Imports, null = MT5-Server des Kontos */
  csvImportId: string | null;
  timeframe: DataTimeframe;
  spreadMode: 'candle' | 'fixed' | 'max' | 'tick';
  spreadPoints: number;
  /** null = noch nicht angefasst: es gilt der Vorschlag aus dem Archiv (oder 0) */
  commission: number | null;
  swapEnabled: boolean;
  startCapital: number;
  fill: FillModel;
  slFirst: boolean;
  path: PathChoice;
  closeAtEnd: boolean;
  approximate: boolean;
  /** BKT-28: Umrechnung des Gewinns zum Kurs des Schließens ('close', Standard) oder mit dem Tickwert von heute ('snapshot'); ohne Bedienelement */
  conversionRate?: 'close' | 'snapshot';
}

type ChoiceField = 'timeframe' | 'spreadMode' | 'fill' | 'path' | 'conversionRate';

/**
 * Alle Werte der Auswahlfelder; tsc verlangt genau die Werte des Typs. Quelle für die Prüfung der Vorlagen (presets.ts)
 * und für den Worker (backtest_presets.py RunForm; tests/api/test_backtest_presets_api.py vergleicht beide Listen).
 */
export const RUN_SETTING_CHOICES: { [K in ChoiceField]: Record<NonNullable<RunSettingsValue[K]>, true> } = {
  timeframe: { M1: true, M5: true, M15: true, H1: true },
  spreadMode: { candle: true, fixed: true, max: true, tick: true },
  fill: { gap: true, parity: true },
  path: { auto: true, lowFirst: true, highFirst: true, both: true },
  conversionRate: { close: true, snapshot: true },
};

export const DEFAULT_RUN_SETTINGS: RunSettingsValue = {
  csvImportId: null,
  timeframe: 'M1',
  spreadMode: 'tick',
  spreadPoints: 0,
  commission: null,
  swapEnabled: true,
  startCapital: 10_000,
  fill: 'gap',
  slFirst: true,
  path: 'auto',
  closeAtEnd: false,
  approximate: false,
  conversionRate: 'close',
};

