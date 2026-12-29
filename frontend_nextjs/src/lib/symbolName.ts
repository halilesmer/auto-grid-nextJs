/**
 * Symbolname: es gilt die Schreibweise des Brokers (1227-A3.48). Einzige Stelle für „Welches Symbol ist gemeint?“ und
 * „Ist es dasselbe Symbol?“. Zuerst zählt der genaue Name, sonst der Vergleich ohne Groß-/Kleinschreibung, aber nur bei
 * genau einem Treffer: unterscheiden sich zwei Symbole nur darin, muss der Name genau stimmen.
 * Gegenstück im Worker: worker_python/src/utils/symbol_name.py.
 */
import type { SymbolDetail } from '@/store/types';

export type SymbolDetails = Record<string, SymbolDetail>;

export const cleanSymbol = (name: string | null | undefined): string => (name ?? '').trim();
const fold = (name: string) => cleanSymbol(name).toUpperCase();

/** Symbolliste des Kontos für den Store: Schlüssel in Großbuchstaben, bei einer Kollision die genauen Namen */
export function indexSymbols(symbols: readonly SymbolDetail[]): SymbolDetails {
  const named = symbols.filter((s) => typeof s?.name === 'string' && s.name !== '');
  const names = new Map<string, Set<string>>();
  for (const { name } of named) names.set(fold(name), (names.get(fold(name)) ?? new Set()).add(name));
  return Object.fromEntries(named.map((s) => [names.get(fold(s.name))!.size > 1 ? s.name : fold(s.name), s]));
}

// Je Liste einmal gebaut: die Karten fragen bei jedem Rendern, die Liste hat tausende Symbole
const lookups = new WeakMap<object, Map<string, string[]>>();

/** Schlüssel von `record` für diesen Namen; unbekannt oder mehrdeutig: undefined */
function keyOf<T>(record: Record<string, T>, name: string, nameOf: (key: string) => string): { key?: string; ambiguous: boolean } {
  let lookup = lookups.get(record);
  if (!lookup) {
    lookup = new Map();
    for (const key of Object.keys(record)) lookup.set(fold(nameOf(key)), [...(lookup.get(fold(nameOf(key))) ?? []), key]);
    lookups.set(record, lookup);
  }
  const keys = lookup.get(fold(name)) ?? [];
  const key = keys.find((k) => nameOf(k) === cleanSymbol(name)) ?? (keys.length === 1 ? keys[0] : undefined);
  return { key, ambiguous: key === undefined && keys.length > 1 };
}

const NO_LIST: SymbolDetails = {};
const detailKey = (details: SymbolDetails, name: string | null | undefined) => keyOf(details, name ?? '', (key) => details[key]?.name ?? key);

/** Daten des Symbols beim Broker; unbekannt oder mehrdeutig: undefined */
export function symbolDetailOf(details: SymbolDetails, name: string | null | undefined): SymbolDetail | undefined {
  const { key } = detailKey(details, name);
  return key === undefined ? undefined : details[key];
}

/** Name, wie der Broker ihn schreibt; ein mehrdeutiger bleibt wie getippt, ein unbekannter steht in Großbuchstaben */
export function brokerSymbol(name: string | null | undefined, details: SymbolDetails = NO_LIST): string {
  const { key, ambiguous } = detailKey(details, name);
  if (key !== undefined) return details[key].name ?? key;
  return ambiguous ? cleanSymbol(name) : fold(name ?? '');
}

/** Dasselbe Symbol? Ohne Symbolliste zählt die Groß-/Kleinschreibung nicht */
export function sameSymbol(a: string | null | undefined, b: string | null | undefined, details: SymbolDetails = NO_LIST): boolean {
  return a != null && b != null && brokerSymbol(a, details) === brokerSymbol(b, details);
}

/** Wert je Symbolname (Preise des Bots; ein alter Worker schreibt die Namen groß) */
export function valueOfSymbol<T>(record: Record<string, T> | undefined, name: string): T | undefined {
  const key = record && keyOf(record, name, (k) => k).key;
  return record && key !== undefined ? record[key] : undefined;
}
