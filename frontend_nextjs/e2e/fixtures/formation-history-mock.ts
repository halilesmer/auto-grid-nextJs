/**
 * Mock von worker_python/src/api/formation_history.py (FRM-54): Kopie der Regeln in klein.
 * Upsert (höhere Regelversion gewinnt, Status geht nur vor), Cursor nur bis `complete_to` (409 bei Lücke),
 * höchstens 100 Ayar kümesi je Konto, Seiten (limit/offset). Keine Aufbewahrungsfrist (die prüft pytest).
 */
export interface HistoryTrade { key: string; rule_version: number; status: string; big_open: boolean; reentry_open: boolean; end_time: number | null; checked_to: number; ended: boolean; [k: string]: unknown }
export interface HistoryCursor { symbol: string; form: string; rule_version: number; scanned_from: number; scanned_to: number; partial_from: number | null }
export interface HistorySet { settings: Record<string, unknown>; created_at: number; last_used_at: number; trades: Record<string, HistoryTrade>; cursors: HistoryCursor[] }
/** Konto → set_key → Küme */
export type FormationHistoryState = Record<string, Record<string, HistorySet>>;
type Reply = { status: number; body: unknown };

const MAX_SETS = 100;
const PAGE_MAX = 2000;
const FORMS = ['ABCD', 'GAR', 'BAT', 'BUT', 'CRB', 'CYP', 'CDT', 'LIB', 'OBO', 'TDF', '2618'];
const SET_KEY = /^[A-Za-z0-9_.:|/+-]{1,200}$/;
const RANK: Record<string, number> = { open: 0, tp1: 1, tp12: 2 };

// wie `is_ended` des Workers: `target` = ein Ziel erreicht, beendet (1203-P1.1)
export const isEnded = (status: string, bigOpen: boolean, reentryOpen = false): boolean => ['stopped', 'tp123', 'breakeven', 'target'].includes(status) || (status === 'tp12' && !bigOpen && !reentryOpen);
const rank = (status: string, bigOpen: boolean, reentryOpen: boolean): number => (isEnded(status, bigOpen, reentryOpen) ? 3 : (RANK[status] ?? 0));
const bad = (detail: string): Reply => ({ status: 422, body: { detail } });
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function handleFormationHistory(
  state: FormationHistoryState,
  accountExists: (id: string) => boolean,
  method: string,
  seg: string[],
  query: URLSearchParams,
  body: Record<string, unknown> | null,
): Reply {
  const acc = seg[1];
  const sets = state[acc] ?? {};
  if (method === 'GET' && seg[2] === 'sets') {
    const list = Object.entries(sets).map(([set_key, s]) => {
      const trades = Object.values(s.trades);
      const ends = trades.map((t) => t.end_time).filter(num);
      const to = s.cursors.map((c) => c.scanned_to);
      return {
        set_key, settings: s.settings, trade_count: trades.length, ended_count: trades.filter((t) => t.ended).length,
        first_entry: trades.length ? Math.min(...trades.map((t) => Number(t.entry_time))) : null, last_end: ends.length ? Math.max(...ends) : null,
        scanned_from: s.cursors.length ? Math.min(...s.cursors.map((c) => c.scanned_from)) : null,
        oldest_scanned_to: to.length ? Math.min(...to) : null, newest_scanned_to: to.length ? Math.max(...to) : null,
        partial: s.cursors.some((c) => c.partial_from !== null), created_at: s.created_at, last_used_at: s.last_used_at,
      };
    }).sort((a, b) => b.last_used_at - a.last_used_at);
    return { status: 200, body: { status: 'success', account_id: acc, sets: list } };
  }
  if (method === 'GET' && seg.length === 2) {
    const key = query.get('set') ?? '';
    const limit = Number(query.get('limit') ?? PAGE_MAX);
    const offset = Number(query.get('offset') ?? 0);
    if (!SET_KEY.test(key) || !Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX || !Number.isInteger(offset) || offset < 0) return bad('invalid query');
    const set = sets[key];
    const from = query.get('from');
    const to = query.get('to');
    const all = Object.values(set?.trades ?? {})
      .filter((t) => query.get('ended') !== 'true' || t.ended)
      .filter((t) => from === null || (t.end_time !== null && t.end_time >= Number(from)))
      .filter((t) => to === null || (t.end_time !== null && t.end_time < Number(to)))
      .sort((a, b) => Number(b.end_time ?? b.entry_time) - Number(a.end_time ?? a.entry_time) || a.key.localeCompare(b.key));
    const rows = all.slice(offset, offset + limit);
    const cursors = set?.cursors ?? [];
    const versions: Record<string, number> = {};
    for (const c of cursors) versions[c.form] = Math.max(versions[c.form] ?? 0, c.rule_version);
    const next = offset + rows.length;
    return { status: 200, body: { status: 'success', account_id: acc, set_key: key, trades: rows, total: all.length, next_offset: next < all.length ? next : null, cursors, versions_seen: versions } };
  }
  if (method === 'POST' && seg[2] === 'sync') {
    const b = body ?? {};
    const { set_key, settings, symbol, versions, scanned_from, scanned_to, complete_to, trades } = b as Record<string, unknown>;
    const ver = versions as Record<string, number> | undefined;
    if (typeof set_key !== 'string' || !SET_KEY.test(set_key) || typeof settings !== 'object' || settings === null || typeof symbol !== 'string' || !symbol || symbol.length > 40) return bad('invalid body');
    if (!ver || typeof ver !== 'object' || !Object.keys(ver).length || !Object.entries(ver).every(([f, v]) => FORMS.includes(f) && Number.isInteger(v) && v >= 1)) return bad('invalid versions');
    if (!num(scanned_from) || !num(scanned_to) || !num(complete_to) || !(scanned_from <= complete_to && complete_to <= scanned_to)) return bad('invalid range');
    if (!Array.isArray(trades) || trades.length > 500) return bad('invalid trades');
    for (const t of trades as Record<string, unknown>[]) {
      const ended = isEnded(String(t.status), Boolean(t.big_open), Boolean(t.reentry_open));
      if (typeof t.key !== 'string' || !t.key || t.symbol !== symbol || !(String(t.form) in ver) || !(t.status as string in { ...RANK, stopped: 1, tp123: 1, breakeven: 1, target: 1 }) || (ended && !num(t.end_time))) return bad('invalid trade');
    }
    if (!accountExists(acc)) return { status: 404, body: { detail: `Account '${acc}' not found` } };
    const now = Date.now();
    const mine = (state[acc] ??= {});
    const staged = mine[set_key] ?? null;
    if (!staged && Object.keys(mine).length >= MAX_SETS) return { status: 409, body: { detail: `at most ${MAX_SETS} setting sets per account` } };
    const set = staged ?? (mine[set_key] = { settings: settings as Record<string, unknown>, created_at: now, last_used_at: now, trades: {}, cursors: [] });
    // Cursor zuerst prüfen: bei Lücke wird nichts geschrieben
    for (const [form, version] of Object.entries(ver)) {
      const c = set.cursors.find((x) => x.symbol === symbol && x.form === form);
      // wie `_upsert_cursor`: ileri boşluk (scanned_from kayıtlı sonun ötesinde) ve geriye boşluk (scanned_to kayıtlı başlangıcın gerisinde, BKT-37)
      if (c && version === c.rule_version && (scanned_from > c.scanned_to || (scanned_from < c.scanned_from && scanned_to < c.scanned_from))) {
        if (!staged) delete mine[set_key];
        return { status: 409, body: { detail: { code: 'gap', symbol, form, scanned_to: c.scanned_to, scanned_from: c.scanned_from } } };
      }
    }
    set.last_used_at = now;
    for (const [form, version] of Object.entries(ver)) {
      const i = set.cursors.findIndex((x) => x.symbol === symbol && x.form === form);
      const partial = complete_to < scanned_to ? complete_to : null;
      const c = set.cursors[i];
      if (!c || version > c.rule_version) {
        const next = { symbol, form, rule_version: version, scanned_from, scanned_to: complete_to, partial_from: partial };
        if (i >= 0) set.cursors[i] = next; else set.cursors.push(next);
      } else if (version === c.rule_version) {
        // wie der Worker: die Marke fällt nur, wenn EINE Schreibung sie und das gespeicherte Ende lückenlos abdeckt (1229-A1.1)
        const closes = c.partial_from !== null && scanned_from <= c.partial_from && c.partial_from < complete_to && complete_to >= c.scanned_to;
        const marks = [closes ? null : c.partial_from, partial].filter(num);
        c.partial_from = marks.length > 0 ? Math.min(...marks) : null;
        c.scanned_from = Math.min(c.scanned_from, scanned_from);
        c.scanned_to = Math.max(c.scanned_to, complete_to);
      }
    }
    for (const t of trades as Record<string, unknown>[]) {
      const next = { ...t, big_open: Boolean(t.big_open), reentry_open: Boolean(t.reentry_open), ended: isEnded(String(t.status), Boolean(t.big_open), Boolean(t.reentry_open)), end_time: (t.end_time as number | null) ?? null, updated_at: now } as unknown as HistoryTrade;
      const old = set.trades[next.key];
      if (old && (next.rule_version < old.rule_version || (next.rule_version === old.rule_version && (rank(next.status, next.big_open, next.reentry_open) < rank(old.status, old.big_open, old.reentry_open) || (rank(next.status, next.big_open, next.reentry_open) === rank(old.status, old.big_open, old.reentry_open) && next.checked_to < old.checked_to))))) continue;
      set.trades[next.key] = next;
    }
    return { status: 200, body: { status: 'success', account_id: acc, set_key, cursors: set.cursors } };
  }
  return { status: 404, body: { detail: 'Not Found' } };
}
