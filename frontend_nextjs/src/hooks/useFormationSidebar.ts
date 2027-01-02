import { useSyncExternalStore } from 'react';

/** Reiter der einen Karte (1107-A21.4); die alte Seitenleiste kannte nur die ersten beiden */
export type CardTab = 'conditions' | 'favorites' | 'overview' | 'trades' | 'entered';
export type SidebarTab = CardTab;
export const CARD_TABS: readonly CardTab[] = ['conditions', 'favorites', 'overview', 'trades', 'entered'];

const STORAGE_KEY = 'chartfo-formation-sidebar';
/** Ab dieser Breite (Tailwind `lg`) schiebt die offene Leiste den Chart; darunter läge kein Chart mehr daneben */
const WIDE_QUERY = '(min-width: 1024px)';

/**
 * Zwei Panels ab lg (1201-A1): die Karte und die Favoriten sind getrennt auf/zu. `tab` ist der letzte Karten-Reiter (nie „favorites“).
 * Unter lg zeigt die schwebende Karte genau eines von beiden (`open`/`activeTab` unten), wie vorher.
 */
interface Stored {
  card: boolean;
  favorites: boolean;
  /** Panel „Bildirimler“ ab lg (UI-45): teilt sich den Platz mit den Favoriten */
  notifications: boolean;
  tab: Exclude<CardTab, 'favorites'>;
  /** Letzter Reiter der schwebenden Karte unter lg, auch „favorites“: `setOpen(true)` öffnet dort wieder (wie vor 1201-A1) */
  floatTab: CardTab;
}

/** Stand beim ersten Rendern, auf dem Server und bei der Hydration: zu (beide müssen übereinstimmen) */
const SERVER_SNAPSHOT: Stored = { card: false, favorites: false, notifications: false, tab: 'conditions', floatTab: 'conditions' };

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // Kein Speicher (privates Fenster): es gilt der Stand im Arbeitsspeicher bzw. der Startwert
    return null;
  }
}

const isCardTab = (value: unknown): value is Stored['tab'] => value === 'conditions' || value === 'overview' || value === 'trades' || value === 'entered';

function parse(raw: string | null): Stored {
  try {
    const value = JSON.parse(raw ?? 'null') as (Partial<Stored> & { open?: unknown; tab?: unknown }) | null;
    if (value && typeof value.card === 'boolean' && typeof value.favorites === 'boolean' && isCardTab(value.tab)) {
      const fallback: CardTab = value.favorites && !value.card ? 'favorites' : value.tab;
      return { card: value.card, favorites: value.favorites, notifications: value.notifications === true && !value.favorites, tab: value.tab, floatTab: CARD_TABS.includes(value.floatTab as CardTab) ? (value.floatTab as CardTab) : fallback };
    }
    // Alte Form `{open, tab}` (ein einziges Panel): weiterlesen, damit niemand seinen Stand verliert
    if (value && typeof value.open === 'boolean' && CARD_TABS.includes(value.tab as CardTab)) {
      const onFavorites = (value.tab as string) === 'favorites';
      return { card: value.open && !onFavorites, favorites: value.open && onFavorites, notifications: false, tab: isCardTab(value.tab) ? value.tab : 'conditions', floatTab: value.tab as CardTab };
    }
  } catch {
    // Beschädigter Eintrag: es gilt der Startwert
  }
  // Erster Besuch: ab lg offen auf „Bedingungen“, darunter zu
  return { card: window.matchMedia(WIDE_QUERY).matches, favorites: false, notifications: false, tab: 'conditions', floatTab: 'conditions' };
}

// useSyncExternalStore verlangt denselben Snapshot, solange sich der gespeicherte Text nicht ändert
let cache: { raw: string | null; value: Stored } | null = null;
const listeners = new Set<() => void>();

function getSnapshot(): Stored {
  const raw = readRaw();
  if (cache === null || cache.raw !== raw) cache = { raw, value: parse(raw) };
  return cache.value;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Ein anderer Tab desselben Browsers hat den Stand geändert
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function change(wanted: Stored) {
  // Favoriten und Bildirimler teilen sich den Platz (UI-45)
  const next = wanted.favorites ? { ...wanted, notifications: false } : wanted;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Speichern nicht möglich: die Leiste funktioniert weiter, nur ohne Merken (der Stand bleibt im Arbeitsspeicher)
  }
  // Der gelesene Text kann trotz Fehler gleich geblieben sein; der neue Wert gilt dann für diesen gelesenen Text
  cache = { raw: readRaw(), value: next };
  listeners.forEach((listener) => listener());
}

/** Panels vom Modus Formation von /chart (Karte und Favoriten): je auf/zu und der letzte Karten-Reiter bleiben im Browser. */
export function useFormationSidebar() {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => SERVER_SNAPSHOT);
  // Unter lg: eine schwebende Karte mit vier Reitern; Favoriten allein zeigen den Reiter „favorites“
  const open = state.card || state.favorites;
  const activeTab: CardTab = state.favorites && !state.card ? 'favorites' : state.tab;
  /** Karte ab lg: ohne den Reiter zu ändern auf- oder zuklappen (Knopf „Karte“ in der Leiste) */
  const setCard = (card: boolean) => change({ ...state, card, floatTab: card ? state.tab : state.floatTab });
  const setFavorites = (favorites: boolean) => change({ ...state, favorites, floatTab: favorites ? 'favorites' : state.floatTab });
  /** Panel „Bildirimler“ öffnen; die Favoriten weichen, die Karte bleibt */
  const openNotifications = () => change({ ...state, notifications: true, favorites: false });
  /** Favoriten oder Bildirimler schließen: die Formationskarte schließt mit (UI-45) */
  const closeSide = () => change({ ...state, favorites: false, notifications: false, card: false });
  /** Karte öffnen und auf diesen Reiter stellen (Favoriten bleiben, wie sie sind) */
  const showCard = (tab: Stored['tab'] = state.tab) => change({ ...state, card: true, tab, floatTab: tab });
  const selectCardTab = (tab: Stored['tab']) => change({ ...state, tab, floatTab: tab });
  /** Statuschip: ein Klick auf den offenen Reiter klappt die Karte zu, sonst öffnet er sie auf diesem Reiter */
  const toggleCardTab = (tab: Stored['tab']) => change({ ...state, card: !(state.card && state.tab === tab), tab, floatTab: tab });
  // Schwebende Karte unter lg (ein Panel, vier Reiter)
  const setOpen = (next: boolean) => {
    if (!next) return change({ ...state, card: false, favorites: false });
    // Öffnet auf dem letzten Reiter der schwebenden Karte, auch auf „favorites“
    if (state.floatTab === 'favorites') change({ ...state, card: false, favorites: true });
    else change({ ...state, card: true, favorites: false, tab: state.floatTab });
  };
  const selectTab = (tab: CardTab) => change(tab === 'favorites' ? { ...state, card: false, favorites: true, floatTab: tab } : { ...state, card: true, favorites: false, tab, floatTab: tab });
  const close = () => change({ ...state, card: false, favorites: false });
  return { cardOpen: state.card, favoritesOpen: state.favorites, notificationsOpen: state.notifications, cardTab: state.tab, open, tab: activeTab, setCard, setFavorites, openNotifications, closeSide, showCard, selectCardTab, toggleCardTab, setOpen, selectTab, close };
}
