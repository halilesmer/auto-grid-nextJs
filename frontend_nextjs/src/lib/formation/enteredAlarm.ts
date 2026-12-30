/**
 * Meldungen für eigene Handel („İşlemdekiler“, FRM-86, 1222-A2): TP1, TP2 und Stop der Handel, die der Nutzer als eingegangen gekennzeichnet hat.
 * Reine Funktionen; nur der Worker ruft sie auf (Scan-Dienst, Befehle `enteredPlan` und `enteredCheck`). Den Stand rechnet dieselbe Funktion wie die Liste
 * „Girdiklerim“ (`recheckLive`). Der Worker schreibt den Stand des Kennzeichens nicht (1216-A9.5: das weiß nur der Browser), er merkt sich, was er gemeldet hat.
 */
import { ratesWindow, TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import { brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { MY_EVENTS, type AlarmNotice, type AlarmRule, type MyEvent } from './alarm';
import type { AlarmPrefs } from './alarmPersonal';
import type { AlarmRows } from './alarmRows';
import { favoritesRule, reportsMine } from './alarmScope';
import type { NoticeTrade } from './alarmTelegram';
import { filledAtOf, fillOf, isEntered, orderKeyOf, recordOfHit, type EnteredMark } from './enteredTrade';
import { barsBeforeGap, recheckLive, TAIL_SETTLE_SEC, type HistoryRecord } from './history';
import { LOAD_DAYS } from './requests';
import type { ScanHit } from './scan';
import { rerun, type TradeStatusKind } from './tradeStatus';

/** Was ein Stand erreicht hat. Rest am Einstieg nach TP1 ist kein Verlust und keine eigene Meldung; das dritte Ziel hat keine Spalte */
const REACHED: Record<TradeStatusKind, readonly MyEvent[]> = {
  open: [],
  tp1: ['myTp1'],
  tp12: ['myTp1', 'myTp2'],
  tp123: ['myTp1', 'myTp2'],
  breakeven: ['myTp1'],
  // Handel mit einem Ziel: sein Ziel ist TP1
  target: ['myTp1'],
  stopped: ['myStop'],
};
export const reachedOf = (status: TradeStatusKind): readonly MyEvent[] => REACHED[status];

/** Nach diesen Ständen kommt keine Meldung mehr */
const isFinal = (status: TradeStatusKind): boolean => status !== 'open' && status !== 'tp1';

/** Gemerkt je Kennzeichen: gemeldete oder still gemerkte Ereignisse; `final` = fertig, nicht mehr prüfen */
export interface EnteredSeen {
  events: MyEvent[];
  final: boolean;
}

export interface EnteredAccount {
  id: string;
  /** Favoriten des Kontos (nur bei eingeschalteter Zeile „Favoriler“) */
  favorites: string[];
  serverNow: number;
  offsetSec: number;
}

export interface EnteredCandidate {
  accountId: string;
  rule: AlarmRule;
  from: number;
  to: number;
}

/**
 * Konten, deren Kerzen und Zeile für ein Kennzeichen gelten, das beste zuerst. Ein Kennzeichen kennt kein Konto (1216-A9.2): das Konto der
 * verbundenen MT5-Position gilt allein; sonst eigene Zeile des Produkts vor Favorit vor der Zeile „Favoriler“ (auch ohne Favorit, 1222-A4.2),
 * Zeilen mit gewähltem „İşlemdekiler“ zuerst. Leer = kein Konto mit einer Zeile dafür.
 */
export function candidatesOf(mark: EnteredMark, accounts: readonly EnteredAccount[], rows: AlarmRows, prefs: AlarmPrefs, linked: string | null): EnteredCandidate[] {
  const trade = mark.trade!;
  return rankedAccounts(mark.symbol, accounts, rows, prefs, linked).map(({ account, rule }) => {
    const end = dayStart(brokerToday(account.offsetSec, (account.serverNow - account.offsetSec) * 1000)) + DAY_SEC;
    const win = ratesWindow(trade.entry_time - LOAD_DAYS[trade.tf] * DAY_SEC, end, TIMEFRAME_SEC[trade.tf]);
    return { accountId: account.id, rule, from: win.from, to: win.to };
  });
}

/** Konten, deren Suche einen Emir beobachtet (1222-A6.2): dieselbe Reihenfolge, nur Zeilen mit gewähltem „İşlemdekiler“ */
export const orderAccountsOf = (mark: EnteredMark, accounts: readonly EnteredAccount[], rows: AlarmRows, prefs: AlarmPrefs, linked: string | null): string[] =>
  rankedAccounts(mark.symbol, accounts, rows, prefs, linked).filter((x) => reportsMine(x.rule)).map((x) => x.account.id);

function rankedAccounts(symbol: string, accounts: readonly EnteredAccount[], rows: AlarmRows, prefs: AlarmPrefs, linked: string | null): { account: EnteredAccount; rule: AlarmRule }[] {
  const ranked = accounts.flatMap((account) => {
    if (linked !== null && account.id !== linked) return [];
    const scope = `${account.id}|${symbol}`;
    const own = rows.enabled.includes(scope);
    if (!own && !rows.favoritesEnabled.includes(account.id)) return [];
    const rule = own ? (rows.rules[scope] ?? favoritesRule(prefs)) : favoritesRule(prefs);
    const unfavored = account.favorites.includes(symbol) ? 1 : 2;
    return [{ rank: (reportsMine(rule) ? 0 : 10) + (own ? 0 : unfavored), account, rule }];
  });
  return ranked.sort((a, b) => a.rank - b.rank || a.account.id.localeCompare(b.account.id));
}

export interface OrderState {
  key: string;
  /** `null`: die Suche zeigt die Formation vor dem Einstieg */
  trade: HistoryRecord | null;
  filledAt: number | null;
}

/**
 * Stand der markierten Emir in einem Suchergebnis (1222-A6.2): gefüllt nach derselben Regel wie im Browser (`fillOf`: gleiche Punkte, Einstieg = Emir-Preis)
 * oder noch wartend. Ein Emir, dessen Formation die Suche nicht zeigt, fehlt. Der Handel beginnt offen: Ziele und Stop rechnet `checkEntered` aus den Kerzen,
 * der Stand des Treffers kennt die laufende Kerze nicht.
 */
export function orderStates(symbol: string, hits: readonly ScanHit[], orders: readonly EnteredMark[]): OrderState[] {
  const out = new Map<string, OrderState>();
  for (const hit of hits) {
    const filled = fillOf(hit, symbol, orders);
    const trade = filled && recordOfHit(hit, symbol);
    if (filled && trade) {
      const open: HistoryRecord = { ...trade, status: 'open', big_open: false, reentry_open: false, end_time: null, stop_by: null, result_r: null, checked_to: trade.valid_at };
      out.set(filled.key, { key: filled.key, trade: open, filledAt: filledAtOf(hit) });
    } else if (!isEntered(hit.candidate)) {
      const key = orderKeyOf(hit, symbol);
      if (!out.has(key) && orders.some((m) => m.key === key)) out.set(key, { key, trade: null, filledAt: null });
    }
  }
  return [...out.values()];
}

/**
 * Preise der Meldung: am Ziel Einstieg und das Ziel, an dem gefüllt wurde (Fib-Ziele wandern mit dem Extrem), am Stop Einstieg und der Stop, der auslöste
 * (Schließung in MT5 = ihr Preis, Docht = Not-SL, sonst der zuletzt geltende, auch nachgezogene Stop). Schluss oder Berührung sagt die Meldung nur,
 * wenn die Kerzen es zeigen, nie für eine Schließung in MT5 (1229-A3.13.7)
 */
function pricesOf(mark: EnteredMark, rec: HistoryRecord, bars: readonly Bar[], events: readonly MyEvent[]): NoticeTrade {
  const run = rerun(rec.run, bars);
  if (events.includes('myStop')) {
    if (mark.exit) return { entry: rec.entry, stop: mark.exit.price };
    if (rec.stop_by === 'wick' && rec.run.emergencyStop !== null) return { entry: rec.entry, stop: rec.run.emergencyStop, stopState: 'touched' };
    // ohne Nachrechnung (`run`) kennt nur der Eintrag den ersten Stop; er kann nachgezogen gewesen sein
    return { entry: rec.entry, stop: run?.stopNow ?? rec.stop, ...(rec.stop_by === 'close' && run ? { stopState: 'closedBeyond' } : {}) };
  }
  const target = events.includes('myTp2') ? (run?.tp2Fill ?? rec.tp2) : (run?.tp1Fill ?? rec.tp1);
  return { entry: rec.entry, ...(target === null ? {} : { target }) };
}

/** Anteil des Risikos, um den der Preis der Schließung vom Niveau abweichen darf (Spread, Slippage) */
const EXIT_TOLERANCE = 0.1;

/**
 * Was die Schließung der verbundenen MT5-Position erreicht hat: ihr Preis am Stop (nicht nach TP1: dann ist es der Rest) oder an einem Ziel.
 * Die Regel der Seite wartet auf den Schluss der Kerze, die Order des Brokers nicht; ein Schließen dazwischen ist weder Ziel noch Stop.
 */
function reachedByExit(rec: HistoryRecord, price: number, tp1Taken: boolean): MyEvent[] {
  const dir = rec.side === 'buy' ? 1 : -1;
  const slack = Math.abs(rec.entry - rec.stop) * EXIT_TOLERANCE;
  const beyond = (level: number | null) => level !== null && (price - level) * dir >= -slack;
  if (beyond(rec.tp2)) return ['myTp1', 'myTp2'];
  if (beyond(rec.tp1)) return ['myTp1'];
  return !tp1Taken && (price - rec.stop) * dir <= slack ? ['myStop'] : [];
}

export interface EnteredResult {
  seen: EnteredSeen;
  notice: (AlarmNotice & { trade: NoticeTrade }) | null;
}

/**
 * Ein Kennzeichen gegen die Kerzen seiner Zeiteinheit. `seen` null = zum ersten Mal gesehen: der Stand wird still gemerkt. Abgewählte Ereignisse werden
 * gemerkt, aber nicht gemeldet (späteres Einschalten meldet nichts nach). `missing`: Bereiche ohne Kerzen. `null`, wenn die Kerzen den Einstieg nicht zeigen.
 */
export function checkEntered(mark: EnteredMark, bars: readonly Bar[], now: number, seen: EnteredSeen | null, rule: AlarmRule, missing: readonly { from: number; to: number }[]): EnteredResult | null {
  const stored = mark.trade!;
  // Position in MT5 geschlossen: nur die Kerzen davor zählen, danach gehört dem Nutzer nichts mehr
  const exit = mark.exit;
  const before = exit ? bars.filter((b) => b.time + TIMEFRAME_SEC[stored.tf] <= exit.time) : bars;
  // Fehlende Kerzen (1227-A3.40): jenseits der Lücke ist der Ausgang unbekannt, der Handel bleibt dort offen; der Preis der Schließung (`reachedByExit`) hängt nicht an Kerzen
  const mine = barsBeforeGap(before, missing, stored.entry_time);
  const checked = recheckLive(stored, mine, now);
  // Der Browser kann den Stand vor dem Worker geschrieben haben; ein beendetes Kennzeichen gilt, wie es dort steht
  const ended = mark.ended ? stored : null;
  const rec = exit ? (checked ?? stored) : (ended ?? checked);
  if (!rec) return null;
  const reached = new Set<MyEvent>([...reachedOf(rec.status), ...reachedOf(stored.status), ...(seen?.events ?? [])]);
  if (exit) for (const e of reachedByExit(rec, exit.price, reached.has('myTp1'))) reached.add(e);
  const events = MY_EVENTS.filter((e) => reached.has(e));
  const next: EnteredSeen = { events, final: mark.ended || isFinal(rec.status) };
  const fresh = seen === null ? [] : events.filter((e) => !seen.events.includes(e) && rule.events[e]);
  if (fresh.length === 0) return { seen: next, notice: null };
  return {
    seen: next,
    notice: { key: mark.key, symbol: mark.symbol, form: mark.form, tf: mark.tf, side: mark.side, events: fresh, channels: { system: rule.system, sound: rule.sound, telegram: rule.telegram }, trade: pricesOf(mark, rec, mine, fresh) },
  };
}

/** Ist die letzte Kerze sicher fertig oder sicher laufend? Kurz nach ihrem Ende kann eine alte Antwort sie noch unfertig zeigen: dann später noch einmal prüfen */
export function settled(tf: HistoryRecord['tf'], bars: readonly Bar[], now: number): boolean {
  const last = bars[bars.length - 1];
  if (!last) return true;
  const end = last.time + TIMEFRAME_SEC[tf];
  return now < end || now >= end + TAIL_SETTLE_SEC;
}
