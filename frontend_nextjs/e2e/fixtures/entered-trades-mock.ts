/**
 * Mock von worker_python/src/api/entered_trades.py (FRM-77): "İşleme girdim" işaretleri je Nutzer.
 * Regeln in klein: Upsert (bitmiş satır değişmez, işaret zamanı kalır), Füllung taşır Emir → Handel, Stand nur vor,
 * „Temizle“ blendet Beendete aus `scope=list` aus, löschen ohne Spur. Keine Aufbewahrungsfrist (die prüft pytest).
 */
import { isEnded } from './formation-history-mock';

type Json = Record<string, unknown>;
export interface MockMark extends Json {
  key: string;
  kept_price: number | null;
  kind: 'order' | 'trade';
  marked_at: number;
  ended: boolean;
  cleared: boolean;
  from_fill: boolean;
  trade: (Json & { status: string; big_open: boolean; reentry_open: boolean; checked_to: number }) | null;
}
/** Nutzer-ID → Kennzeichen */
export type EnteredTradesState = Record<string, MockMark[]>;
type Reply = { status: number; body: unknown };

const MAX_ROWS = 2000;
const RANK: Record<string, number> = { open: 0, tp1: 1, tp12: 2 };
const rank = (status: string, big: boolean, re: boolean): number => (isEnded(status, big, re) ? 3 : (RANK[status] ?? 0));
const bad = (detail: string): Reply => ({ status: 422, body: { detail } });
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function handleEnteredTrades(state: EnteredTradesState, user: string, method: string, seg: string[], query: URLSearchParams, body: Json | null): Reply {
  const rows = (state[user] ??= []);
  const find = (key: string) => rows.find((r) => r.key === key);
  const drop = (key: string) => {
    const i = rows.findIndex((r) => r.key === key);
    if (i >= 0) rows.splice(i, 1);
    return i >= 0;
  };
  const sub = seg[2];
  if (method === 'GET' && !sub) {
    const scope = query.get('scope') ?? 'list';
    if (scope !== 'list' && scope !== 'all') return bad('invalid scope');
    return { status: 200, body: { marks: rows.filter((r) => scope === 'all' || !r.cleared).sort((a, b) => b.marked_at - a.marked_at || a.key.localeCompare(b.key)) } };
  }
  if (method === 'DELETE' && !sub) {
    const key = query.get('key') ?? '';
    if (!key || key.length > 300) return bad('invalid key');
    return { status: 200, body: { deleted: drop(key) } };
  }
  if (method !== 'POST') return { status: 405, body: { detail: 'method not allowed' } };
  const b = body ?? {};
  if (!sub) {
    const trade = b.trade as MockMark['trade'] | undefined;
    const kind = b.kind as 'order' | 'trade';
    const key = String(kind === 'order' ? b.order_key : trade?.key);
    if ((kind === 'order' && !num(b.order_price)) || (kind === 'trade' && !trade) || !key || key.length > 300) return bad('invalid mark');
    const row = find(key);
    if (row?.ended) return { status: 200, body: { mark: row } };
    if (row) {
      Object.assign(row, { state: b.state, source: b.source, ...(num(b.order_price) ? { order_price: b.order_price } : {}) });
      return { status: 200, body: { mark: row } };
    }
    if (rows.length >= MAX_ROWS) return { status: 413, body: { detail: 'too many marks' } };
    const ended = trade ? isEnded(trade.status, !!trade.big_open, !!trade.reentry_open) : false;
    const mark: MockMark = {
      key, kind, state: b.state, source: b.source, marked_at: b.marked_at as number, order_key: kind === 'order' ? key : null,
      symbol: String(kind === 'order' ? b.symbol : trade?.symbol), form: kind === 'order' ? b.form : trade?.form, tf: kind === 'order' ? b.tf : trade?.tf, side: kind === 'order' ? b.side : trade?.side,
      order_price: kind === 'order' ? b.order_price : null, kept_price: null, trade: trade ?? null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended, cleared: false, updated_at: Date.now(),
    };
    rows.push(mark);
    return { status: 200, body: { mark } };
  }
  if (sub === 'fill') {
    const trade = b.trade as NonNullable<MockMark['trade']>;
    const order = find(String(b.order_key));
    const existing = trade ? find(String(trade.key)) : undefined;
    if (!trade || !num(b.filled_at)) return bad('invalid fill');
    if (!order || order.kind !== 'order') return existing ? { status: 200, body: { mark: existing } } : { status: 404, body: { detail: 'order mark not found' } };
    drop(order.key);
    if (existing) return { status: 200, body: { mark: existing } };
    const mark: MockMark = {
      ...order, key: String(trade.key), kind: 'trade', trade, from_fill: true, filled_at: b.filled_at, state: 'entered',
      ended: isEnded(trade.status, !!trade.big_open, !!trade.reentry_open), exit: null, result_pips: null,
    };
    rows.push(mark);
    return { status: 200, body: { mark } };
  }
  if (sub === 'order-price') {
    const row = find(String(b.key));
    if (!row || row.kind !== 'order') return { status: 404, body: { detail: 'order mark not found' } };
    if (!num(b.price)) return bad('invalid price');
    row.order_price = b.price;
    row.kept_price = null;
    return { status: 200, body: { mark: row } };
  }
  if (sub === 'keep-price') {
    const row = find(String(b.key));
    if (!row || row.kind !== 'order') return { status: 404, body: { detail: 'order mark not found' } };
    if (!num(b.price)) return bad('invalid price');
    row.kept_price = b.price;
    return { status: 200, body: { mark: row } };
  }
  if (sub === 'status') {
    const items = b.items as Json[];
    if (!Array.isArray(items) || items.length > 500) return bad('invalid items');
    let updated = 0;
    let ignored = 0;
    for (const it of items) {
      const row = find(String(it.key));
      const big = !!it.big_open;
      const re = !!it.reentry_open;
      if (!row || row.kind !== 'trade' || row.state !== 'entered' || row.ended || !row.trade) { ignored += 1; continue; }
      const old = rank(row.trade.status, !!row.trade.big_open, !!row.trade.reentry_open);
      const next = rank(String(it.status), big, re);
      if (next < old || (next === old && Number(it.checked_to) <= row.trade.checked_to)) { ignored += 1; continue; }
      const ended = isEnded(String(it.status), big, re);
      Object.assign(row.trade, { status: it.status, big_open: big, reentry_open: re, end_time: it.end_time ?? null, stop_by: it.stop_by ?? null, result_r: it.result_r ?? null, checked_to: it.checked_to });
      row.ended = ended;
      row.result_pips = ended ? ((it.result_pips as number | null) ?? null) : null;
      updated += 1;
    }
    return { status: 200, body: { updated, ignored } };
  }
  if (sub === 'exit') {
    const row = find(String(b.key));
    if (!row || row.kind !== 'trade' || row.state !== 'entered') return { status: 404, body: { detail: 'trade mark not found' } };
    if (!num(b.price) || !num(b.time) || (b.result_pips !== null && b.result_pips !== undefined && !num(b.result_pips))) return bad('invalid exit');
    if (!row.ended) Object.assign(row, { exit: { price: b.price, time: b.time }, result_pips: b.result_pips ?? null, ended: true, trade: { ...row.trade!, end_time: b.time } });
    return { status: 200, body: { mark: row } };
  }
  if (sub === 'unfill') {
    const row = find(String(b.key));
    if (!row || !row.from_fill) return { status: 404, body: { detail: 'filled mark not found' } };
    drop(row.key);
    return { status: 200, body: { deleted: true } };
  }
  if (sub === 'clear') {
    const ended = rows.filter((r) => r.ended && !r.cleared);
    for (const r of ended) r.cleared = true;
    return { status: 200, body: { cleared: ended.length } };
  }
  return { status: 404, body: { detail: 'unknown route' } };
}

// ── FRM-79: Spiegel von GET /me/positions und /me/entered-trades/links ─────────────────────────────
export interface MockMt5Account {
  account_id: string;
  name: string;
  ok: boolean;
  error: string | null;
  currency: string;
  positions: Json[];
  orders: Json[];
  closed: Json[];
}
export interface EnteredMt5State {
  /** Antwort des Workers für jedes Konto des Benutzers (ein Test setzt sie) */
  accounts: MockMt5Account[];
  /** Nutzer-ID → Bindungen */
  links: Record<string, Json[]>;
}

export function handleEnteredPositions(state: EnteredMt5State, user: string, method: string, seg: string[], query: URLSearchParams, body: Json | null): Reply {
  const links = (state.links[user] ??= []);
  if (seg[1] === 'positions') {
    if (method !== 'GET') return { status: 405, body: { detail: 'method not allowed' } };
    return { status: 200, body: { accounts: state.accounts, links } };
  }
  const known = (accountId: string, ticket: number) => {
    const a = state.accounts.find((x) => x.account_id === accountId);
    return !!a && [...a.positions, ...a.orders, ...a.closed].some((x) => x.ticket === ticket);
  };
  const find = (accountId: string, ticket: number) => links.find((l) => l.account_id === accountId && l.ticket === ticket);
  if (method === 'POST') {
    const b = body ?? {};
    const accountId = String(b.account_id);
    const ticket = Number(b.ticket);
    if (!state.accounts.some((a) => a.account_id === accountId) || !known(accountId, ticket)) return { status: 404, body: { detail: 'ticket not found' } };
    const key = (b.key as string | null) ?? null;
    if ((key !== null && b.declined) || (key === null && !b.declined) || (key === null && b.manual)) return bad('invalid link');
    const link = { account_id: accountId, ticket, key, declined: !!b.declined, manual: !!b.manual };
    const at = links.findIndex((l) => l.account_id === accountId && l.ticket === ticket);
    if (at >= 0) links[at] = link;
    else links.push(link);
    return { status: 200, body: { link } };
  }
  if (method === 'DELETE') {
    const accountId = query.get('account_id') ?? '';
    const ticket = Number(query.get('ticket'));
    const row = find(accountId, ticket);
    if (!state.accounts.some((a) => a.account_id === accountId) || !row || row.key === null) return { status: 404, body: { detail: 'no link' } };
    Object.assign(row, { key: null, declined: true, manual: false });
    return { status: 200, body: { link: row } };
  }
  return { status: 405, body: { detail: 'method not allowed' } };
}
