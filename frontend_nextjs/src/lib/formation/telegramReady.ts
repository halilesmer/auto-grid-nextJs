/**
 * Kommen Formationsalarme wirklich in den Telegram-Chat (FRM-89, Entwurf 1228-A7)? Reine Funktionen ohne Browser und ohne Store:
 * die Registerkarte Einstellungen › Bildirimler › Telegram und die Bot-Meldung `linked` (Scan-Dienst, `format`) rechnen hiermit.
 */
import { ALARM_EVENTS, ALARM_TFS, MY_EVENTS, type AlarmRule } from './alarm';
import { parsePersonal, type AlarmPersonal } from './alarmPersonal';
import { parseRows, type AlarmRows } from './alarmRows';
import { effectiveRule, favoritesRule, reportsMine, reportsNothing, type RuleSources } from './alarmScope';

/** Konto der Schrittliste: gewählt, sonst gemerkt, sonst das einzige; null = der Benutzer muss wählen oder hat keines */
export function telegramListAccount(selected: string | null, remembered: string | null, accounts: readonly string[]): string | null {
  return [selected, remembered].find((id) => id !== null && accounts.includes(id)) ?? (accounts.length === 1 ? accounts[0] : null);
}

/** Zeilen eines Kontos, die gemeinsam gezählt werden: Favoriten ohne eigene Zeile als Zahl, eigene Zeilen mit Namen */
export interface ProductGroup {
  favorites: number;
  symbols: string[];
}

export interface AccountProducts {
  /** Alle Produkte mit Zeile (eigene Zeilen und, bei eingeschaltetem „Favoriler“, die Favoriten) */
  all: string[];
  /** Davon die, deren Zeile überhaupt etwas meldet */
  armed: ProductGroup;
  /** Davon die, deren Meldungen an Telegram gehen */
  telegram: ProductGroup;
  /** Meldet, aber nicht an Telegram */
  rest: ProductGroup;
  /** Namen aller Produkte, deren Meldungen an Telegram gehen (auch Favoriten) */
  sent: string[];
  /** Davon die, die auch neue Formationen melden (sonst nur TP und Stop der eigenen Handel) */
  formation: string[];
}

/** Neue Formationen meldet eine Zeile nur mit einer Zeiteinheit, einer Stufe und einer Formation */
function reportsFormations(rule: AlarmRule, forms: AlarmPersonal['prefs']['forms']): boolean {
  const stage = ALARM_EVENTS.some((e) => !(MY_EVENTS as readonly string[]).includes(e) && rule.events[e]);
  return stage && forms.length > 0 && ALARM_TFS.some((tf) => rule.tfs[tf]);
}

/** „İşlemdekiler“ (TP und Stop eigener Handel) braucht davon nichts */
export const reports = (rule: AlarmRule, forms: AlarmPersonal['prefs']['forms']): boolean => reportsMine(rule) || reportsFormations(rule, forms);

const ruleSources = (personal: AlarmPersonal, rows: AlarmRows, accountId: string, favorites: readonly string[]): RuleSources => ({
  accountId,
  own: rows.enabled,
  rules: rows.rules,
  favoritesEnabled: rows.favoritesEnabled.includes(accountId),
  favoriteSymbols: new Set(favorites),
  prefs: personal.prefs,
});

const ownSymbols = (rows: AlarmRows, accountId: string) => rows.enabled.filter((x) => x.startsWith(`${accountId}|`)).map((x) => x.slice(accountId.length + 1));

/** Höchstzahl Produkte je Benutzer, die der Worker sucht (`MAX_PRODUCTS_DEFAULT` in formation_alarm.py); der Browser kennt keine andere */
export const PRODUCT_LIMIT = 50;

/**
 * Die Produkte, die der Worker wirklich sucht: Paare (Konto, Produkt) in seiner Reihenfolge (Konten sortiert; je Konto die eigenen
 * Zeilen, dann die übrigen Favoriten), nach `limit` abgeschnitten. `unreadBlocks`: ungelesene Favoriten können den Rest der Grenze
 * füllen, also gilt nichts danach als gesucht.
 */
function scannedProducts(rows: AlarmRows, accounts: readonly ListAccount[], limit: number, unreadBlocks: boolean): Map<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>();
  let left = limit;
  for (const { id, favorites } of [...accounts].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const own = ownSymbols(rows, id).sort();
    const favs = rows.favoritesEnabled.includes(id) ? [...new Set(favorites ?? [])].filter((s) => !own.includes(s)).sort() : [];
    const taken = [...own, ...favs].slice(0, left);
    left -= taken.length;
    if (unreadBlocks && favorites === null && rows.favoritesEnabled.includes(id)) left = 0;
    out.set(id, new Set(taken));
  }
  return out;
}

/** `scanned`: nur diese Produkte können etwas in den Chat schicken */
export function accountProducts(personal: AlarmPersonal, rows: AlarmRows, accountId: string, favorites: readonly string[], scanned?: ReadonlySet<string>): AccountProducts {
  const own = ownSymbols(rows, accountId);
  const src = ruleSources(personal, rows, accountId, favorites);
  const all = [...new Set([...own, ...(src.favoritesEnabled ? favorites : [])])];
  const group = (): ProductGroup => ({ favorites: 0, symbols: [] });
  const out: AccountProducts = { all, armed: group(), telegram: group(), rest: group(), sent: [], formation: [] };
  for (const symbol of all) {
    const rule = effectiveRule(symbol, src);
    if (!rule || !reports(rule, personal.prefs.forms)) continue;
    const sends = rule.telegram && (scanned?.has(symbol) ?? true);
    if (sends) {
      out.sent.push(symbol);
      if (reportsFormations(rule, personal.prefs.forms)) out.formation.push(symbol);
    }
    let chat: ProductGroup | null = out.rest;
    // Angehakt, aber hinter der Grenze: weder „geht in den Chat“ noch „nur in der App“
    if (rule.telegram) chat = sends ? out.telegram : null;
    for (const target of chat ? [out.armed, chat] : [out.armed]) {
      if (own.includes(symbol)) target.symbols.push(symbol);
      else target.favorites += 1;
    }
  }
  return out;
}

const count = (group: ProductGroup) => group.favorites + group.symbols.length;

/** Konto, wie Registerkarte und Bot es hineingeben; `favorites: null` = nicht gelesen */
export interface ListAccount {
  id: string;
  name?: string;
  favorites: readonly string[] | null;
}

/** Konten, aus denen gerade etwas in den Chat gehen kann: die eine Rechnung für Liste und Bot */
function sendingAccounts(personal: AlarmPersonal, rows: AlarmRows, accounts: readonly ListAccount[], limit: number, unreadBlocks = true) {
  if (!personal.active) return [];
  const scanned = scannedProducts(rows, accounts, limit, unreadBlocks);
  return accounts.map((account) => ({ account, products: accountProducts(personal, rows, account.id, account.favorites ?? [], scanned.get(account.id)) })).filter((x) => x.products.sent.length > 0);
}

/** Könnten ungelesene Favoriten dieses Kontos doch in den Chat gehen? Nur über die Zeile „Favoriler“ */
function mightSend(personal: AlarmPersonal, rows: AlarmRows, account: ListAccount): boolean {
  if (account.favorites !== null || !personal.active || !rows.favoritesEnabled.includes(account.id)) return false;
  const rule = favoritesRule(personal.prefs);
  return rule.telegram && reports(rule, personal.prefs.forms);
}

export interface TelegramListInput {
  /** Alarm-Einstellungen, Zeilen, Konten, Favoriten und Stand der Suche sind gelesen; sonst verspricht die Liste nichts */
  readable: boolean;
  linked: boolean;
  /** Läuft die Alarm-Suche im Worker? */
  serverOn: boolean;
  /** Alle Konten, auf die der Benutzer Zugriff hat */
  accounts: readonly ListAccount[];
  /** Konto der Alarm-Einstellung; die drei Schritte gelten ihm */
  accountId: string | null;
  personal: AlarmPersonal;
  rows: AlarmRows;
  limit?: number;
}

export type ProductReason = 'off' | 'dead' | 'emptyFavorites' | 'favoritesOff' | 'noProduct';

/** Warum keine Zeile meldet: keine Formation gewählt, keine Zeiteinheit, keine Stufe oder von Zeile zu Zeile verschieden */
export type DeadReason = 'forms' | 'tfs' | 'stages' | 'mixed';

/** Gruppe mit dem Kontonamen; `name: null`, solange es nur ein Konto gibt */
export interface AccountGroup extends ProductGroup {
  name: string | null;
}

export type TelegramList =
  | { kind: 'unknown' | 'unlinked' | 'serverOff' }
  | { kind: 'todo'; step: 'account'; ticked: boolean }
  | { kind: 'todo'; step: 'product'; reason: ProductReason; dead: DeadReason | null; rows: ProductGroup; favoriteCount: number; ticked: boolean }
  /** `limited`: das Häkchen hilft nicht, die Produkte liegen hinter der Grenze des Workers */
  | { kind: 'todo'; step: 'tick'; armed: ProductGroup; ticked: boolean; limited: boolean }
  /** `account`: das erste sendende Konto */
  | { kind: 'done'; sent: AccountGroup[]; rest: AccountGroup | null; mineOnly: boolean; account: string };

function deadReason(products: AccountProducts, personal: AlarmPersonal, src: RuleSources): DeadReason {
  if (personal.prefs.forms.length === 0) return 'forms';
  const rules = products.all.map((symbol) => effectiveRule(symbol, src)).filter((r): r is AlarmRule => r !== null);
  if (rules.every((r) => reportsNothing(r))) return 'tfs';
  return rules.every((r) => !reportsNothing(r)) ? 'stages' : 'mixed';
}

/** Ist irgendwo ein Telegram-Häkchen gespeichert (Zeile Favoriten oder eine Produktzeile des Kontos)? */
const hasTick = (personal: AlarmPersonal, rows: AlarmRows, accountId: string | null) =>
  personal.prefs.telegram || rows.enabled.some((key) => (accountId === null || key.startsWith(`${accountId}|`)) && rows.rules[key]?.telegram === true);

export function telegramList(input: TelegramListInput): TelegramList {
  const { personal, rows, accounts, accountId } = input;
  if (!input.readable) return { kind: 'unknown' };
  if (!input.linked) return { kind: 'unlinked' };
  if (!input.serverOn) return { kind: 'serverOff' };
  const named = (account: ListAccount, group: ProductGroup): AccountGroup => ({ name: accounts.length > 1 ? (account.name ?? null) : null, ...group });
  const alarm = accounts.find((a) => a.id === accountId);
  // Sendet irgendein Konto, ist die Liste fertig; „nur in der App“ nennt allein das Alarmkonto
  const limit = input.limit ?? PRODUCT_LIMIT;
  const sending = sendingAccounts(personal, rows, accounts, limit);
  if (sending.length > 0) {
    const rest = alarm ? accountProducts(personal, rows, alarm.id, alarm.favorites ?? []).rest : null;
    return { kind: 'done', sent: sending.map((x) => named(x.account, x.products.telegram)), rest: alarm && rest && count(rest) > 0 ? named(alarm, rest) : null, mineOnly: sending.every((x) => x.products.formation.length === 0), account: sending[0].account.id };
  }
  if (accounts.some((a) => mightSend(personal, rows, a)) || sendingAccounts(personal, rows, accounts, limit, false).length > 0) return { kind: 'unknown' };
  const ticked = hasTick(personal, rows, accountId);
  if (accountId === null) return { kind: 'todo', step: 'account', ticked };
  // Ohne die Favoriten des Alarmkontos ist der Grund für Schritt 2 nicht zu nennen
  if (!alarm?.favorites) return { kind: 'unknown' };
  const favorites = alarm.favorites;
  const products = accountProducts(personal, rows, accountId, favorites);
  const src = ruleSources(personal, rows, accountId, favorites);
  const listed = (): ProductGroup => {
    const own = products.all.filter((symbol) => src.own.includes(`${accountId}|${symbol}`));
    return { favorites: products.all.length - own.length, symbols: own };
  };
  const product = (reason: ProductReason): TelegramList => ({
    kind: 'todo',
    step: 'product',
    reason,
    dead: reason === 'dead' ? deadReason(products, personal, src) : null,
    rows: listed(),
    favoriteCount: favorites.length,
    ticked,
  });
  if (!personal.active) return product('off');
  if (count(products.armed) === 0) {
    // Reihenfolge des Entwurfs: tote Zeile oder keine Formation, leere Favoriten, ausgeschaltete Favoriten, nichts
    if (products.all.length > 0 || personal.prefs.forms.length === 0) return product('dead');
    if (rows.favoritesEnabled.includes(accountId)) return product('emptyFavorites');
    return product(favorites.length > 0 ? 'favoritesOff' : 'noProduct');
  }
  const next = enableTelegram(personal, rows, accountId);
  const limited = sendingAccounts(next.personal, next.rows, accounts, limit).length === 0;
  return { kind: 'todo', step: 'tick', armed: products.armed, ticked, limited };
}

/** „Telegram’ı aç“ (1228-A7.1.2): Häkchen in allen Zeilen des Kontos mit Alarm; nichts wird abgewählt */
export function enableTelegram(personal: AlarmPersonal, rows: AlarmRows, accountId: string): { personal: AlarmPersonal; rows: AlarmRows } {
  const favorites = favoritesRule(personal.prefs);
  const favoritesOn = rows.favoritesEnabled.includes(accountId) && reports(favorites, personal.prefs.forms);
  const next = favoritesOn ? { ...personal, prefs: { ...personal.prefs, telegram: true } } : personal;
  const rules = { ...rows.rules };
  for (const key of rows.enabled.filter((x) => x.startsWith(`${accountId}|`))) {
    const rule = rules[key] ?? favorites;
    if (reports(rule, personal.prefs.forms)) rules[key] = { ...rule, telegram: true };
  }
  return { personal: next, rows: { ...rows, rules } };
}

/** Der Stand, den der Worker für die Bot-Meldung mitgibt: Felder des Benutzers wie gespeichert, nur erlaubte Konten */
export interface TelegramState {
  prefs: { formation_alarm?: unknown; formation_alarm_rows?: unknown };
  accounts: readonly { id: string; favorites: readonly string[] }[];
  /** Höchstzahl Produkte je Benutzer (Worker) */
  limit?: number;
}

/** Wie viele Produkte (Namen ohne Doppelte, alle Konten) ihre Meldungen in den Chat schicken, und ob nur TP und Stop */
export function telegramSummary(state: TelegramState): { count: number; mineOnly: boolean } {
  const personal = parsePersonal(state.prefs.formation_alarm);
  const rows = parseRows(state.prefs.formation_alarm_rows);
  const sending = sendingAccounts(personal, rows, state.accounts, state.limit ?? PRODUCT_LIMIT);
  const symbols = new Set(sending.flatMap((x) => x.products.sent));
  return { count: symbols.size, mineOnly: symbols.size > 0 && sending.every((x) => x.products.formation.length === 0) };
}
