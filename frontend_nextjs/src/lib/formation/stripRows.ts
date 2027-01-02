import { CONTEXT_TIMEFRAMES, type ContextTimeframe } from '@/lib/formation/params';
import { SCAN_FORMATIONS, type FormedHit, type ScanFormation } from '@/lib/formation/scan';

/** 1216-A12: Zustand einer Zelle der Formationsleiste: gültig, im Aufbau, Takip (Beobachtung, zählt nicht zum Badge) */
export type StripState = 'valid' | 'forming' | 'watch';

/** Leiste von links nach rechts: tief → hoch (M15 H1 H4 D1) */
export const STRIP_TIMEFRAMES: readonly ContextTimeframe[] = [...CONTEXT_TIMEFRAMES].reverse();

export function stripState(hit: FormedHit): StripState {
  if (hit.watchOnly) return 'watch';
  return hit.forming ? 'forming' : 'valid';
}

export interface StripRow {
  form: ScanFormation;
  cells: Partial<Record<ContextTimeframe, StripState>>;
}

/** Eine Zeile je Formation mit mindestens einem Treffer, in der Reihenfolge der Formationen; je Zeiteinheit ein Zustand */
export function stripRows(hits: readonly FormedHit[] | undefined): StripRow[] {
  const rows: StripRow[] = [];
  for (const form of SCAN_FORMATIONS) {
    const cells: StripRow['cells'] = {};
    for (const h of hits ?? []) if (h.form === form) cells[h.tf] = stripState(h);
    if (Object.keys(cells).length > 0) rows.push({ form, cells });
  }
  return rows;
}

/** Zählt wie das Badge: nur gültige Formationen (alle Pflichtregeln erfüllt), je Formation und Zeiteinheit einmal; im Aufbau und Takip zählen nicht */
export function stripTotals(rows: readonly StripRow[]): Record<ContextTimeframe, number> {
  const out = { D1: 0, H4: 0, H1: 0, M15: 0 } as Record<ContextTimeframe, number>;
  for (const r of rows) for (const tf of STRIP_TIMEFRAMES) if (r.cells[tf] === 'valid') out[tf] += 1;
  return out;
}
