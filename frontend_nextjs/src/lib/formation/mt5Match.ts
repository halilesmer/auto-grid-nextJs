/**
 * FRM-79 (1216-A9.5, A9.7 = C): MT5-Pozisyonlarını ve bekleyen emirleri formasyon adaylarına bağlayan saf kurallar. React yok, ağ yok.
 * Eşleşme tarayıcıda koşar (tarama yalnız tarayıcıda). Worker pozisyonları yalnız okur (`GET /me/positions`) ve bağları saklar.
 *
 * Bir aday eşleşir: aynı ürün, aynı yön; kalem aday geçerli olduktan sonra açıldı; açılış fiyatı girişe `ratio × stop mesafesi`'nden yakın.
 * "Geçerli olduktan sonra": girilmiş adayda giriş mumunun başlangıcı (limit emir giriş mumunun içinde dolar), girilmemiş adayda son çapa noktasının zamanı.
 */
import { isEntered, markable, orderKeyOf, tradeKeyOf, type EnteredMark } from './enteredTrade';
import type { ScanHit } from './scan';
import type { Side } from './types';

export type MatchRatio = 0.25 | 0.5 | 0.75 | 1;
export const MATCH_RATIOS: readonly MatchRatio[] = [0.25, 0.5, 0.75, 1];
export const DEFAULT_RATIO: MatchRatio = 0.5;

export interface Mt5Position { ticket: number; symbol: string; side: Side; volume: number; price_open: number; time: number; profit: number }
export interface Mt5Order { ticket: number; symbol: string; side: Side; type: number; volume: number; price: number; time: number }
export interface Mt5Closed { ticket: number; symbol: string; side: Side; volume: number; price_open: number; price_close: number; time_open: number; time_close: number; profit: number }
export interface Mt5Account {
  account_id: string;
  name: string;
  ok: boolean;
  error: string | null;
  currency: string;
  positions: Mt5Position[];
  orders: Mt5Order[];
  closed: Mt5Closed[];
}
export interface PositionLink { account_id: string; ticket: number; key: string | null; declined: boolean; manual: boolean }

/** Eşleştirilecek kalem: açık pozisyon ya da bekleyen emir */
export interface Mt5Item {
  accountId: string;
  kind: 'position' | 'order';
  ticket: number;
  symbol: string;
  side: Side;
  /** Pozisyon: açılış fiyatı; emir: emir fiyatı */
  price: number;
  time: number;
}

export const itemOfPosition = (accountId: string, p: Mt5Position): Mt5Item => ({ accountId, kind: 'position', ticket: p.ticket, symbol: p.symbol, side: p.side, price: p.price_open, time: p.time });
export const itemOfOrder = (accountId: string, o: Mt5Order): Mt5Item => ({ accountId, kind: 'order', ticket: o.ticket, symbol: o.symbol, side: o.side, price: o.price, time: o.time });
export const linkId = (accountId: string, ticket: number): string => `${accountId}#${ticket}`;

/** Aday: tarayıcının bildiği, işaretlenebilir bir formasyon adayı */
export interface MatchCandidate {
  hit: ScanHit;
  symbol: string;
  /** Giriş sonrası işlem anahtarı; girilmemişse `null` */
  tradeKey: string | null;
  orderKey: string;
  /** Bağın yazılacağı anahtar: işlem anahtarı, yoksa emir anahtarı */
  key: string;
  entered: boolean;
  entry: number;
  stop: number;
  /** Aday bu andan itibaren "geçerli" sayılır */
  validFrom: number;
}

const sameSymbol = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

function validFromOf(hit: ScanHit): number {
  const c = hit.candidate;
  const status = c.trade?.status;
  if (isEntered(c) && status?.entryTime !== undefined) return status.entryTime;
  return Math.max(0, ...Object.values(c.points).map((p) => p.time));
}

/** Tarama sonuçlarından adaylar: yalnız işaretlenebilir (geçerli, bitmemiş, giriş ve stop var) olanlar */
export function candidatesOf(symbol: string, hits: readonly ScanHit[]): MatchCandidate[] {
  const out: MatchCandidate[] = [];
  for (const hit of hits) {
    const trade = hit.candidate.trade;
    if (!markable(hit) || trade?.entry == null || trade.stop == null) continue;
    const tradeKey = tradeKeyOf(hit, symbol);
    const orderKey = orderKeyOf(hit, symbol);
    out.push({ hit, symbol, tradeKey, orderKey, key: tradeKey ?? orderKey, entered: tradeKey !== null, entry: trade.entry, stop: trade.stop, validFrom: validFromOf(hit) });
  }
  return out;
}

const riskOf = (c: MatchCandidate): number => Math.abs(c.entry - c.stop);
const distanceOf = (item: Mt5Item, c: MatchCandidate): number => Math.abs(item.price - c.entry);

export type RejectReason = 'outside' | 'afterOpen' | 'declined';

/** Neden bu aday kendiliğinden bağlanmaz? `null`: uyar. Sıra: Hayır dedin, sonradan geçerli oldu, eşik dışı */
export function rejectOf(item: Mt5Item, c: MatchCandidate, ratio: number, marks: readonly EnteredMark[]): RejectReason | null {
  if (marks.some((m) => m.kind === 'trade' && m.state === 'declined' && c.tradeKey !== null && m.key === c.tradeKey)) return 'declined';
  if (c.validFrom > item.time) return 'afterOpen';
  if (distanceOf(item, c) > ratio * riskOf(c) + 1e-9) return 'outside';
  // Emir yalnız girilmemiş adaya bağlanır (girilmiş adayın emri dolmuş demektir)
  if (item.kind === 'order' && c.entered) return 'outside';
  return null;
}

/** Aynı ürün ve aynı yöndeki adaylar, girişe en yakın üstte (pencere "Formasyona bağla", A9.10.2) */
export function bindCandidates(item: Mt5Item, candidates: readonly MatchCandidate[], ratio: number, marks: readonly EnteredMark[]): { candidate: MatchCandidate; reason: RejectReason | null }[] {
  return candidates
    .filter((c) => sameSymbol(c.symbol, item.symbol) && c.hit.candidate.side === item.side)
    .sort((a, b) => distanceOf(item, a) - distanceOf(item, b) || a.key.localeCompare(b.key))
    .map((candidate) => ({ candidate, reason: rejectOf(item, candidate, ratio, marks) }));
}

export type MatchResult =
  | { kind: 'link'; item: Mt5Item; candidate: MatchCandidate }
  | { kind: 'choose'; item: Mt5Item; candidates: MatchCandidate[] }
  | { kind: 'none'; item: Mt5Item };

/** Elle işaretlenmiş mi (kart ya da grafik)? MT5'ten gelen işaretler elle sayılmaz */
const manuallyMarked = (c: MatchCandidate, marks: readonly EnteredMark[]): boolean =>
  marks.some((m) => m.state === 'entered' && m.source !== 'mt5' && (m.key === c.key || m.key === c.orderKey || m.order_key === c.orderKey));

/** Tek kalem için 1216-A9.5 kuralları (bağsız kalem varsayılır) */
export function matchItem(item: Mt5Item, candidates: readonly MatchCandidate[], ratio: number, marks: readonly EnteredMark[]): MatchResult {
  const fits = candidates.filter((c) => sameSymbol(c.symbol, item.symbol) && c.hit.candidate.side === item.side && rejectOf(item, c, ratio, marks) === null);
  if (fits.length === 1) return { kind: 'link', item, candidate: fits[0] };
  if (fits.length > 1) {
    const manual = fits.filter((c) => manuallyMarked(c, marks));
    if (manual.length === 1) return { kind: 'link', item, candidate: manual[0] };
    return { kind: 'choose', item, candidates: fits };
  }
  return { kind: 'none', item };
}

/** Bağı olmayan kalemler: bağ yok ya da bağ satırı yok. `declined` ("formasyonsuz kalsın", "yanlış eşleşme") kendiliğinden bağlanmaz */
export function unlinkedItems(accounts: readonly Mt5Account[], links: readonly PositionLink[]): Mt5Item[] {
  const byId = new Map(links.map((l) => [linkId(l.account_id, l.ticket), l]));
  const out: Mt5Item[] = [];
  for (const a of accounts) {
    if (!a.ok) continue;
    for (const p of a.positions) if (!byId.has(linkId(a.account_id, p.ticket))) out.push(itemOfPosition(a.account_id, p));
    for (const o of a.orders) if (!byId.has(linkId(a.account_id, o.ticket))) out.push(itemOfOrder(a.account_id, o));
  }
  return out;
}

/** Bir bağın anahtarı artık yok ama emir işareti işlem işaretine taşındı (dolum): yeni anahtar */
export function movedKeyOf(link: PositionLink, marks: readonly EnteredMark[]): string | null {
  if (link.key === null || marks.some((m) => m.key === link.key)) return null;
  return marks.find((m) => m.kind === 'trade' && m.order_key === link.key)?.key ?? null;
}

/** Bağlı (ya da bağsız) satırlar için yardımcı: bağ → işaret */
export function markOfLink(link: PositionLink | undefined, marks: readonly EnteredMark[]): EnteredMark | null {
  if (!link || link.key === null) return null;
  return marks.find((m) => m.key === link.key) ?? marks.find((m) => m.kind === 'trade' && m.order_key === link.key) ?? null;
}

/** Bekleyen seçimler: birden çok adaya uyan, bağsız kalemler ("Bu pozisyon hangi formasyonun?") */
export function pendingChoices(accounts: readonly Mt5Account[], links: readonly PositionLink[], candidates: readonly MatchCandidate[], ratio: number, marks: readonly EnteredMark[]): Extract<MatchResult, { kind: 'choose' }>[] {
  return unlinkedItems(accounts, links)
    .map((item) => matchItem(item, candidates, ratio, marks))
    .filter((r): r is Extract<MatchResult, { kind: 'choose' }> => r.kind === 'choose');
}

/** Formasyonsuz satırlar: bağı "formasyonsuz" olan ya da hiçbir adaya uymayan açık pozisyonlar ve emirler (A9.5, satır "Formasyona bağla") */
export function formlessItems(accounts: readonly Mt5Account[], links: readonly PositionLink[], candidates: readonly MatchCandidate[], ratio: number, marks: readonly EnteredMark[]): Mt5Item[] {
  const byId = new Map(links.map((l) => [linkId(l.account_id, l.ticket), l]));
  const out: Mt5Item[] = [];
  for (const a of accounts) {
    if (!a.ok) continue;
    const all = [...a.positions.map((p) => itemOfPosition(a.account_id, p)), ...a.orders.map((o) => itemOfOrder(a.account_id, o))];
    for (const item of all) {
      const link = byId.get(linkId(a.account_id, item.ticket));
      if (link ? link.key === null : matchItem(item, candidates, ratio, marks).kind === 'none') out.push(item);
    }
  }
  return out;
}

/** Bağlı açık bir MT5 pozisyonu bu işareti tutuyor mu? Öyleyse işlem, formasyon stop ya da hedefe gelse de pozisyon kapanana kadar açık kalır (A9.5) */
export function heldOpenByPosition(markKey: string, accounts: readonly Mt5Account[], links: readonly PositionLink[], marks: readonly EnteredMark[]): boolean {
  return links.some((l) => {
    if (l.key === null) return false;
    const mark = markOfLink(l, marks);
    if (!mark || mark.key !== markKey) return false;
    return accounts.some((a) => a.account_id === l.account_id && a.positions.some((p) => p.ticket === l.ticket));
  });
}

/** Bağlı pozisyonun MT5 sonucu (para): açık için anlık kâr, kapanmış için gerçekleşen */
export interface Mt5Result { profit: number; currency: string; volume: number; closed: boolean; accountName: string; manual: boolean; symbol: string; side: Side; price: number; time: number }

export function mt5ResultOf(markKey: string, accounts: readonly Mt5Account[], links: readonly PositionLink[], marks: readonly EnteredMark[]): Mt5Result | null {
  for (const l of links) {
    const mark = markOfLink(l, marks);
    if (l.key === null || !mark || mark.key !== markKey) continue;
    const a = accounts.find((x) => x.account_id === l.account_id);
    if (!a) continue;
    const base = { currency: a.currency, accountName: a.name, manual: l.manual };
    const open = a.positions.find((p) => p.ticket === l.ticket);
    if (open) return { ...base, profit: open.profit, volume: open.volume, closed: false, symbol: open.symbol, side: open.side, price: open.price_open, time: open.time };
    const done = a.closed.find((c) => c.ticket === l.ticket);
    if (done) return { ...base, profit: done.profit, volume: done.volume, closed: true, symbol: done.symbol, side: done.side, price: done.price_open, time: done.time_open };
    const order = a.orders.find((o) => o.ticket === l.ticket);
    if (order) return { ...base, profit: 0, volume: order.volume, closed: false, symbol: order.symbol, side: order.side, price: order.price, time: order.time };
  }
  return null;
}

/** Die Bindung, die dieses Kennzeichen hält (Schlüssel gleich oder der Emir-Schlüssel, aus dem der Handel wurde) */
export const linkOfMark = (mark: Pick<EnteredMark, 'key' | 'order_key'> | null, links: readonly PositionLink[]): PositionLink | null =>
  mark ? (links.find((l) => l.key !== null && (l.key === mark.key || l.key === mark.order_key)) ?? null) : null;
