import { create } from 'zustand';
import { toast } from '@/components/ui/animated-toast';
import { t } from '@/i18n';
import { getApiErrorMessage } from '@/lib/apiError';
import { fillOf, filledAtOf, recordOfHit, type EnteredMark } from '@/lib/formation/enteredTrade';
import type { ScanHit } from '@/lib/formation/scan';
import type { FormationBar } from '@/lib/formation/types';
import { enteredTradesApi, type MarkBody, type StatusBody } from '@/services/enteredTradesApi';

interface EnteredTradesState {
  /** Liste „Girdiklerim“ (nicht geleerte Kennzeichen); `null` = noch nicht gelesen */
  marks: EnteredMark[] | null;
  /** Alle Kennzeichen samt geleerter (Filter „Girdiklerim“ der Geçmiş-Tabelle); `null` = nicht gelesen */
  all: EnteredMark[] | null;
  /** Der Worker war nicht erreichbar */
  failed: boolean;
  load: (signal?: AbortSignal) => Promise<void>;
  loadAll: (signal?: AbortSignal) => Promise<void>;
  /** Schreiben: Antwort des Workers ersetzt die Zeile; `false` bei Fehler (Hinweis erscheint) */
  put: (body: MarkBody) => Promise<boolean>;
  fill: (orderKey: string, trade: Parameters<typeof enteredTradesApi.fill>[0]['trade'], filledAt: number) => Promise<boolean>;
  orderPrice: (key: string, price: number) => Promise<boolean>;
  /** „Eski yerde kalsın“ für den neuen Einstieg `price` */
  keepPrice: (key: string, price: number) => Promise<boolean>;
  /**
   * Füllung (Emir → Handel) aus den Treffern eines Produkts: jede Suche ruft sie (Chart, Favoriten, Alarm). Die Zeit der Füllung ist der Schluss der Einstiegskerze;
   * `bars` (Kerzen der Zeiteinheit `barsTf`) rechnen den Stand nach, ohne sie kommt er aus dem Treffer.
   */
  fillFromHits: (symbol: string, hits: readonly ScanHit[], barsTf?: string | null, bars?: readonly FormationBar[]) => Promise<void>;
  exit: (body: Parameters<typeof enteredTradesApi.exit>[0]) => Promise<boolean>;
  unfill: (key: string) => Promise<boolean>;
  remove: (key: string) => Promise<boolean>;
  clear: () => Promise<boolean>;
  /** Stand-Schreiben aus dem Nachrechnen; stille Fehler (der nächste Lauf versucht es wieder) */
  writeStatus: (items: StatusBody[]) => Promise<void>;
}

const sortNewest = (list: EnteredMark[]) => [...list].sort((a, b) => b.marked_at - a.marked_at || a.key.localeCompare(b.key));

/** Zeile in der Liste ersetzen oder anfügen; geleerte (`cleared`) Zeilen stehen nicht in der Liste */
const withMark = (list: EnteredMark[] | null, mark: EnteredMark, onlyLive: boolean): EnteredMark[] | null => {
  if (list === null) return null;
  const rest = list.filter((m) => m.key !== mark.key);
  return onlyLive && mark.cleared ? rest : sortNewest([...rest, mark]);
};
const without = (list: EnteredMark[] | null, key: string): EnteredMark[] | null => (list === null ? null : list.filter((m) => m.key !== key));

async function guard<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    toast.error(await getApiErrorMessage(err, t('entered.failed')));
    return null;
  }
}

/** Emir-Schlüssel, deren Füllung gerade geschrieben wird (zwei Suchen gleichzeitig schreiben nicht doppelt) */
const filling = new Set<string>();

export const useEnteredTradesStore = create<EnteredTradesState>((set, get) => ({
  marks: null,
  all: null,
  failed: false,
  load: async (signal) => {
    try {
      set({ marks: sortNewest(await enteredTradesApi.list('list', signal)), failed: false });
    } catch {
      if (!signal?.aborted) set({ failed: true });
    }
  },
  loadAll: async (signal) => {
    try {
      set({ all: sortNewest(await enteredTradesApi.list('all', signal)) });
    } catch {
      if (!signal?.aborted) set({ failed: true });
    }
  },
  put: async (body) => {
    const mark = await guard(() => enteredTradesApi.put(body));
    if (!mark) return false;
    set((s) => ({ marks: withMark(s.marks, mark, true), all: withMark(s.all, mark, false) }));
    return true;
  },
  fill: async (orderKey, trade, filledAt) => {
    const mark = await guard(() => enteredTradesApi.fill({ order_key: orderKey, trade, filled_at: filledAt }));
    if (!mark) return false;
    set((s) => ({ marks: withMark(without(s.marks, orderKey), mark, true), all: withMark(without(s.all, orderKey), mark, false) }));
    return true;
  },
  orderPrice: async (key, price) => {
    const mark = await guard(() => enteredTradesApi.orderPrice(key, price));
    if (!mark) return false;
    set((s) => ({ marks: withMark(s.marks, mark, true), all: withMark(s.all, mark, false) }));
    return true;
  },
  keepPrice: async (key, price) => {
    const mark = await guard(() => enteredTradesApi.keepPrice(key, price));
    if (!mark) return false;
    set((s) => ({ marks: withMark(s.marks, mark, true), all: withMark(s.all, mark, false) }));
    return true;
  },
  fillFromHits: async (symbol, hits, barsTf, bars) => {
    const marks = get().marks;
    if (!marks || !marks.some((m) => m.kind === 'order' && m.state === 'entered' && m.symbol === symbol)) return;
    for (const hit of hits) {
      const order = fillOf(hit, symbol, marks);
      if (!order || filling.has(order.key)) continue;
      const rec = recordOfHit(hit, symbol, hit.tf === barsTf ? bars : undefined);
      if (!rec) continue;
      filling.add(order.key);
      try {
        await get().fill(order.key, rec, filledAtOf(hit));
      } finally {
        filling.delete(order.key);
      }
    }
  },
  exit: async (body) => {
    const mark = await guard(() => enteredTradesApi.exit(body));
    if (!mark) return false;
    set((s) => ({ marks: withMark(s.marks, mark, true), all: withMark(s.all, mark, false) }));
    return true;
  },
  unfill: async (key) => {
    if ((await guard(() => enteredTradesApi.unfill(key))) === null) return false;
    set((s) => ({ marks: without(s.marks, key), all: without(s.all, key) }));
    return true;
  },
  remove: async (key) => {
    if ((await guard(() => enteredTradesApi.remove(key))) === null) return false;
    set((s) => ({ marks: without(s.marks, key), all: without(s.all, key) }));
    return true;
  },
  clear: async () => {
    if ((await guard(() => enteredTradesApi.clear())) === null) return false;
    // Geleerte Zeilen verlassen die Liste, bleiben in `all`
    set((s) => ({ marks: s.marks?.filter((m) => !m.ended) ?? null, all: s.all?.map((m) => (m.ended ? { ...m, cleared: true } : m)) ?? null }));
    return true;
  },
  writeStatus: async (items) => {
    if (items.length === 0) return;
    try {
      await enteredTradesApi.status(items);
      await get().load();
    } catch {
      // still: der nächste Lauf rechnet und schreibt wieder
    }
  },
}));
