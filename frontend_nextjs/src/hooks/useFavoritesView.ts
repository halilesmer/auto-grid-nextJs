import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'grid-robot-favorites-view';

/** Ansicht der Favoriten (FRM-29): „Hepsi“ statt des Chart-Zeitraums, und ob nur gültige Formationen zählen („Zorunlu şartlar“) */
export interface FavoritesView {
  allTimeframes: boolean;
  onlyValid: boolean;
}

/** Startwert, auch auf dem Server und bei der Hydration: der Chart-Zeitraum, nur gültige (so zählten die Favoriten bisher) */
const DEFAULT_VIEW: FavoritesView = { allTimeframes: false, onlyValid: true };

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
    const value = JSON.parse(raw ?? 'null') as Partial<FavoritesView> | null;
    if (value && typeof value === 'object') {
      return {
        allTimeframes: typeof value.allTimeframes === 'boolean' ? value.allTimeframes : DEFAULT_VIEW.allTimeframes,
        onlyValid: typeof value.onlyValid === 'boolean' ? value.onlyValid : DEFAULT_VIEW.onlyValid,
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

/** Favoriten-Ansicht, im Browser gemerkt: „Hepsi“ an/aus und „Zorunlu şartlar“ an/aus */
export function useFavoritesView() {
  const view = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_VIEW);
  const setAllTimeframes = (allTimeframes: boolean) => change({ ...getSnapshot(), allTimeframes });
  const toggleOnlyValid = () => {
    const current = getSnapshot();
    change({ ...current, onlyValid: !current.onlyValid });
  };
  return { ...view, setAllTimeframes, toggleOnlyValid };
}
