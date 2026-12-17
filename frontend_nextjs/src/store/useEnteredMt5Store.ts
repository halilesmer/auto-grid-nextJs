import { create } from 'zustand';
import { toast } from '@/components/ui/animated-toast';
import { t, type MessageKey } from '@/i18n';
import { getApiErrorMessage } from '@/lib/apiError';
import { recordOfHit, type EnteredMark } from '@/lib/formation/enteredTrade';
import { candidatesOf, linkId, markOfLink, matchItem, movedKeyOf, unlinkedItems, type MatchCandidate, type Mt5Account, type Mt5Item, type PositionLink } from '@/lib/formation/mt5Match';
import type { ScanHit } from '@/lib/formation/scan';
import { enteredPositionsApi } from '@/services/enteredPositionsApi';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';

interface EnteredMt5State {
  /** `/me/positions`; `null` = noch nicht gelesen */
  accounts: Mt5Account[] | null;
  links: PositionLink[];
  failed: boolean;
  /** Treffer der Suche je Produkt (großgeschrieben): Chart-Suche und Favoriten-/Alarm-Suche melden sie an */
  hits: Record<string, readonly ScanHit[]>;
  offerHits: (symbol: string, hits: readonly ScanHit[]) => void;
  poll: (signal?: AbortSignal) => Promise<void>;
  /** Bindet ein Kennzeichen an die MT5-Position/-Order: schreibt bei Bedarf das Kennzeichen, dann die Bindung. `false` bei Fehler */
  linkTo: (item: Mt5Item, candidate: MatchCandidate, manual: boolean) => Promise<boolean>;
  /** „Formasyonsuz kalsın“: keine automatische Bindung für dieses Ticket */
  keepFormless: (item: Pick<Mt5Item, 'accountId' | 'ticket'>) => Promise<boolean>;
  /** „Yanlış eşleşme“ */
  unlink: (accountId: string, ticket: number) => Promise<boolean>;
  /** Ein Durchgang: automatische Bindungen, Verschiebung Emir → Handel, Ende geschlossener Positionen, verschwundene Emirs */
  reconcile: () => Promise<void>;
}

const candidatesOfAll = (hits: Record<string, readonly ScanHit[]>): MatchCandidate[] => Object.entries(hits).flatMap(([symbol, list]) => candidatesOf(symbol, list));

const merge = (links: PositionLink[], link: PositionLink): PositionLink[] => [...links.filter((l) => linkId(l.account_id, l.ticket) !== linkId(link.account_id, link.ticket)), link];

/** Das Kennzeichen des Kandidaten: ein vorhandenes (von Hand oder früher), sonst ein neues von MT5 (`source: mt5`). `null` bei Fehler */
async function ensureMark(item: Mt5Item, c: MatchCandidate): Promise<string | null> {
  const marks = useEnteredTradesStore.getState().marks ?? [];
  const found = marks.find((m) => m.state === 'entered' && (m.key === c.key || m.key === c.orderKey || (c.tradeKey !== null && m.order_key === c.orderKey)));
  if (found) return found.key;
  const store = useEnteredTradesStore.getState();
  const rec = c.entered ? recordOfHit(c.hit, c.symbol) : null;
  const ok = rec
    ? await store.put({ kind: 'trade', state: 'entered', source: 'mt5', marked_at: item.time, trade: rec })
    : await store.put({ kind: 'order', state: 'entered', source: 'mt5', marked_at: item.time, order_key: c.orderKey, symbol: c.symbol, form: c.hit.form, tf: c.hit.tf, side: c.hit.candidate.side, order_price: c.entry });
  if (!ok) return null;
  return rec ? rec.key : c.orderKey;
}

async function guard<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    toast.error(await getApiErrorMessage(err, t('entered.mt5.failed')));
    return null;
  }
}

let reconciling = false;

export const useEnteredMt5Store = create<EnteredMt5State>((set, get) => ({
  accounts: null,
  links: [],
  failed: false,
  hits: {},
  offerHits: (symbol, hits) => {
    const key = symbol.toUpperCase();
    if (get().hits[key] === hits) return;
    set((s) => ({ hits: { ...s.hits, [key]: hits } }));
  },
  poll: async (signal) => {
    try {
      const reply = await enteredPositionsApi.positions(signal);
      set({ accounts: reply.accounts, links: reply.links, failed: false });
    } catch {
      if (!signal?.aborted) set({ failed: true });
    }
  },
  linkTo: async (item, candidate, manual) => {
    const key = await ensureMark(item, candidate);
    if (key === null) return false;
    const link = await guard(() => enteredPositionsApi.putLink({ account_id: item.accountId, ticket: item.ticket, key, declined: false, manual }));
    if (!link) return false;
    set((s) => ({ links: merge(s.links, link) }));
    if (!manual) toast.success(t('entered.mt5.found', { text: `${item.symbol} · ${t(`formation.side.${item.side}` as MessageKey)}` }));
    return true;
  },
  keepFormless: async (item) => {
    const link = await guard(() => enteredPositionsApi.putLink({ account_id: item.accountId, ticket: item.ticket, key: null, declined: true, manual: false }));
    if (!link) return false;
    set((s) => ({ links: merge(s.links, link) }));
    return true;
  },
  unlink: async (accountId, ticket) => {
    // Ein Kennzeichen, das erst durch diese Bindung entstand (`source: mt5`), geht mit ihr; ein von Hand gesetztes bleibt
    const before = get().links.find((l) => l.account_id === accountId && l.ticket === ticket);
    const mark = markOfLink(before, useEnteredTradesStore.getState().marks ?? []);
    const link = await guard(() => enteredPositionsApi.unlink(accountId, ticket));
    if (!link) return false;
    set((s) => ({ links: merge(s.links, link) }));
    if (mark && mark.source === 'mt5') await useEnteredTradesStore.getState().remove(mark.key);
    return true;
  },
  reconcile: async () => {
    const { accounts } = get();
    const marksState = useEnteredTradesStore.getState();
    if (reconciling || accounts === null || marksState.marks === null) return;
    reconciling = true;
    try {
      const marks = marksState.marks;
      const ratio = useEnteredPrefsStore.getState().ratio;
      // 1. Emir-Kennzeichen wurde zum Handel (Füllung): die Bindung folgt dem neuen Schlüssel
      for (const link of get().links) {
        const moved = movedKeyOf(link, marks);
        if (moved) {
          const next = await guard(() => enteredPositionsApi.putLink({ ...link, key: moved }));
          if (next) set((s) => ({ links: merge(s.links, next) }));
        }
      }
      // 2. Bindung ohne Bindung: genau ein passender Kandidat, oder einer mit Handkennzeichen
      const candidates = candidatesOfAll(get().hits);
      for (const item of unlinkedItems(accounts, get().links)) {
        const result = matchItem(item, candidates, ratio, useEnteredTradesStore.getState().marks ?? marks);
        if (result.kind === 'link') await get().linkTo(item, result.candidate, false);
      }
      // 3. Geschlossene Positionen: das gebundene Kennzeichen endet mit dem Preis der Schließung
      const store = useEnteredTradesStore.getState();
      for (const a of accounts) {
        for (const c of a.closed) {
          const link = get().links.find((l) => l.account_id === a.account_id && l.ticket === c.ticket);
          const mark: EnteredMark | null = markOfLink(link, useEnteredTradesStore.getState().marks ?? []);
          if (!mark || mark.state !== 'entered') continue;
          if (mark.kind === 'trade' && !mark.ended) await store.exit({ key: mark.key, price: c.price_close, time: c.time_close, result_pips: null });
          else if (mark.kind === 'order' && mark.source === 'mt5') await store.remove(mark.key);
        }
        // 4. Ein Emir, den MT5 meldete und der verschwand (storniert), nimmt sein MT5-Kennzeichen mit; ein gefüllter Emir ist eine Position
        if (!a.ok) continue;
        for (const link of get().links) {
          if (link.account_id !== a.account_id || link.key === null) continue;
          const mark = markOfLink(link, useEnteredTradesStore.getState().marks ?? []);
          const alive = a.orders.some((o) => o.ticket === link.ticket) || a.positions.some((p) => p.ticket === link.ticket) || a.closed.some((c) => c.ticket === link.ticket);
          if (mark && mark.kind === 'order' && mark.source === 'mt5' && !alive) await store.remove(mark.key);
        }
      }
    } finally {
      reconciling = false;
    }
  },
}));
