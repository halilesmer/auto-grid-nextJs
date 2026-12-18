import { create } from 'zustand';
import { manualSymbolKey, MANUAL_TFS } from '@/lib/formation/manualScan';
import type { ContextTimeframe } from '@/lib/formation/params';

/** Mark of one (account, product, scope, timeframe): a search runs or is done. `at` = the M15 time of the search (MT5 seconds), `savedAt` = clock of the tab (ms) */
export interface ScanMark {
  status: 'scanning' | 'done';
  at: number;
  savedAt: number;
}

interface ManualScanState {
  /** Key: `${account}|${SYMBOL}|${scope}|${tf}`. Only in the memory of the tab (like the scan memory, 1216-A2.3) */
  marks: Record<string, ScanMark>;
  /** Count of requests for the chart per `${account}|${SYMBOL}|${scope}`: a new number tells the chart to search */
  triggers: Record<string, number>;
  /** Products whose request waits for the chart to search (set by `request` with `viaChart`, gone at `finish` or `clear`) */
  chartPending: Record<string, true>;
  /** Search of all favorites: done and total products; null = none runs */
  all: { done: number; total: number } | null;
  /** Time (ms) of the last complete search of all favorites */
  lastAllAt: number | null;
  /** The chart (or a row) asks for a search of these timeframes; the chart starts it */
  request: (symbolKey: string, tfs: readonly ContextTimeframe[], viaChart: boolean) => void;
  finish: (symbolKey: string, tfs: readonly ContextTimeframe[], at: number) => void;
  /** Marks of all searched timeframes of a product move to a newer search (`at`) */
  refresh: (symbolKey: string, at: number) => void;
  clear: (symbolKey: string, tfs: readonly ContextTimeframe[]) => void;
  setAll: (all: { done: number; total: number } | null, completed?: boolean) => void;
}

export const markKey = (symbolKey: string, tf: ContextTimeframe) => `${symbolKey}|${tf}`;

export const useManualScanStore = create<ManualScanState>((set) => ({
  marks: {},
  triggers: {},
  chartPending: {},
  all: null,
  lastAllAt: null,
  request: (symbolKey, tfs, viaChart) =>
    set((s) => ({
      marks: { ...s.marks, ...Object.fromEntries(tfs.map((tf) => [markKey(symbolKey, tf), { status: 'scanning' as const, at: s.marks[markKey(symbolKey, tf)]?.at ?? 0, savedAt: s.marks[markKey(symbolKey, tf)]?.savedAt ?? 0 }])) },
      triggers: viaChart ? { ...s.triggers, [symbolKey]: (s.triggers[symbolKey] ?? 0) + 1 } : s.triggers,
      chartPending: viaChart ? { ...s.chartPending, [symbolKey]: true } : s.chartPending,
    })),
  finish: (symbolKey, tfs, at) =>
    set((s) => ({
      marks: { ...s.marks, ...Object.fromEntries(tfs.map((tf) => [markKey(symbolKey, tf), { status: 'done' as const, at, savedAt: Date.now() }])) },
      chartPending: Object.fromEntries(Object.entries(s.chartPending).filter(([k]) => k !== symbolKey)),
    })),
  refresh: (symbolKey, at) =>
    set((s) => ({
      marks: Object.fromEntries(Object.entries(s.marks).map(([k, m]) => [k, k.startsWith(`${symbolKey}|`) && m.status === 'done' ? { ...m, at, savedAt: Date.now() } : m])),
    })),
  clear: (symbolKey, tfs) =>
    set((s) => {
      const marks = { ...s.marks };
      for (const tf of tfs) delete marks[markKey(symbolKey, tf)];
      return { marks, chartPending: Object.fromEntries(Object.entries(s.chartPending).filter(([k]) => k !== symbolKey)) };
    }),
  setAll: (all, completed = false) => set((s) => ({ all, lastAllAt: completed ? Date.now() : s.lastAllAt })),
}));

/** Marks of the four timeframes of a product */
export function marksOf(marks: Record<string, ScanMark>, accountId: string, symbol: string, scope = 'live'): Partial<Record<ContextTimeframe, ScanMark>> {
  const key = manualSymbolKey(accountId, symbol, scope);
  return Object.fromEntries(MANUAL_TFS.flatMap((tf) => (marks[markKey(key, tf)] ? [[tf, marks[markKey(key, tf)]]] : [])));
}
