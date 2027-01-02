import { useLayoutEffect } from 'react';
import { create } from 'zustand';

/** Was die Chartseite der Glocke in der App-Leiste mitgibt (1225-A1) */
export interface ChartBell {
  /** Konto der Seite; null: es gilt das Konto, mit dem der Alarm sucht */
  accountId: string | null;
  /** Vergangenheits-Stand (?at=): die Glocke ist gesperrt, denn der Alarm gilt nur live */
  past: boolean;
  /** Die Kontoliste lädt: die Glocke ist blass und gesperrt */
  loading: boolean;
}

/** `chart`: null auf allen anderen Seiten. `rail`: die rechte Leiste von /chart trägt die Glocke, die App-Leiste zeigt keine (UI-45). Wird nicht gespeichert */
export const useChartBellStore = create<{ chart: ChartBell | null; rail: boolean }>()(() => ({ chart: null, rail: false }));

/** Solange die rechte Leiste steht, gehört die Glocke ihr */
export function useRailBell() {
  useLayoutEffect(() => {
    useChartBellStore.setState({ rail: true });
    return () => useChartBellStore.setState({ rail: false });
  }, []);
}

/** Meldet den Stand der Chartseite an die Glocke in der App-Leiste, solange die Seite offen ist */
export function usePublishChartBell({ accountId, past, loading }: ChartBell) {
  useLayoutEffect(() => {
    useChartBellStore.setState({ chart: { accountId, past, loading } });
    return () => useChartBellStore.setState({ chart: null });
  }, [accountId, past, loading]);
}
