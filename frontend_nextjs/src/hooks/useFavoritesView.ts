import { useSyncExternalStore } from 'react';
import { CONTEXT_TIMEFRAMES, type ContextTimeframe } from '@/lib/formation/params';
import type { FavoritesMode } from '@/lib/formation/scan';

const STORAGE_KEY = 'grid-robot-favorites-view';

/**
 * Ansicht der Favoriten (FRM-29, FRM-51, 1207-A2): welche Treffer zählen („Zorunlu şartlar“, „Takip“ oder alle) und ein Zeitraum als Filter.
 * `tf: null` = alle vier Zeiträume; der Zeitraum ist der letzte Schritt nach Art und Formation und folgt nicht dem Chart.
 */
export interface FavoritesView {
  tf: ContextTimeframe | null;
  mode: FavoritesMode;
}

/** Startwert, auch auf dem Server und bei der Hydration: alle Zeiträume, nur gültige */
const DEFAULT_VIEW: FavoritesView = { tf: null, mode: 'valid' };

const MODES: readonly FavoritesMode[] = ['valid', 'watch', 'all'];

/** Gespeicherte Art: `mode`, sonst der Stand vor Takip (`onlyValid` an = nur gültige, aus = alle) */
function modeOf(value: { mode?: unknown; onlyValid?: unknown }): FavoritesMode {
  if (MODES.includes(value.mode as FavoritesMode)) return value.mode as FavoritesMode;
  if (typeof value.onlyValid === 'boolean') return value.onlyValid ? 'valid' : 'all';
  return DEFAULT_VIEW.mode;
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // Kein Speicher (privates Fenster): es gilt der Stand im Arbeitsspeicher bzw. der Startwert
    return null;
  }
}

function parse(raw: string | null): FavoritesView {
  try {
    const value = JSON.parse(raw ?? 'null') as { tf?: unknown; mode?: unknown; onlyValid?: unknown } | null;
    if (value && typeof value === 'object') {
      // Ältere Einträge (`allTimeframes`) haben keinen Zeitraum: es gelten alle
      return {
        tf: CONTEXT_TIMEFRAMES.includes(value.tf as ContextTimeframe) ? (value.tf as ContextTimeframe) : null,
        mode: modeOf(value),
      };
    }
  } catch {
    // Beschädigter Eintrag: es gilt der Startwert
  }
  return DEFAULT_VIEW;
}

// useSyncExternalStore verlangt denselben Snapshot, solange sich der gespeicherte Text nicht ändert
let cache: { raw: string | null; value: FavoritesView } | null = null;
const listeners = new Set<() => void>();

function getSnapshot(): FavoritesView {
  const raw = readRaw();
  if (cache === null || cache.raw !== raw) cache = { raw, value: parse(raw) };
  return cache.value;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Ein anderer Tab desselben Browsers hat die Ansicht geändert
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function change(next: FavoritesView) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Speichern nicht möglich: die Ansicht gilt weiter, nur ohne Merken
  }
  cache = { raw: readRaw(), value: next };
  listeners.forEach((listener) => listener());
}

/** Favoriten-Ansicht, im Browser gemerkt: gewählter Zeitraum (oder alle) und welcher der Knöpfe „Zorunlu şartlar“/„Takip“ gedrückt ist (höchstens einer) */
export function useFavoritesView() {
  const view = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_VIEW);
  /** Wählt den Zeitraum; ein zweiter Klick auf denselben hebt ihn auf (dann zählen alle) */
  const toggleTf = (tf: ContextTimeframe) => {
    const current = getSnapshot();
    change({ ...current, tf: current.tf === tf ? null : tf });
  };
  const clearTf = () => change({ ...getSnapshot(), tf: null });
  /** Drückt den Knopf der Art und lässt den anderen los; ein zweiter Klick lässt ihn los (dann zählen alle) */
  const toggleMode = (mode: Exclude<FavoritesMode, 'all'>) => {
    const current = getSnapshot();
    change({ ...current, mode: current.mode === mode ? 'all' : mode });
  };
  return { ...view, toggleTf, clearTf, toggleMode };
}
