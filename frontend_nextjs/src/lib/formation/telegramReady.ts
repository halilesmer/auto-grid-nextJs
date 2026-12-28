/**
 * Kommen Formationsalarme wirklich in den Telegram-Chat (FRM-89, Entwurf 1228-A7)? Reine Funktionen ohne Browser und ohne Store:
 * die Registerkarte Einstellungen › Bildirimler › Telegram und die Bot-Meldung `linked` (Scan-Dienst, `format`) rechnen hiermit.
 */
import { ALARM_EVENTS, MY_EVENTS, type AlarmRule } from './alarm';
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
}

/** Eine Zeile meldet nur mit einer Zeiteinheit, einer Stufe und einer Formation; „İşlemdekiler“ braucht davon nichts */
function reports(rule: AlarmRule, forms: AlarmPersonal['prefs']['forms']): boolean {
  if (reportsMine(rule)) return true;
  const stage = ALARM_EVENTS.some((e) => !(MY_EVENTS as readonly string[]).includes(e) && rule.events[e]);
  return stage && forms.length > 0 && !reportsNothing(rule);
}

const ruleSources = (personal: AlarmPersonal, rows: AlarmRows, accountId: string, favorites: readonly string[]): RuleSources => ({
  accountId,
  own: rows.enabled,
  rules: rows.rules,
  favoritesEnabled: rows.favoritesEnabled.includes(accountId),
  favoriteSymbols: new Set(favorites),
  prefs: personal.prefs,
});

const ownSymbols = (rows: AlarmRows, accountId: string) => rows.enabled.filter((x) => x.startsWith(`${accountId}|`)).map((x) => x.slice(accountId.length + 1));

export function accountProducts(personal: AlarmPersonal, rows: AlarmRows, accountId: string, favorites: readonly string[]): AccountProducts {
  const own = ownSymbols(rows, accountId);
  const src = ruleSources(personal, rows, accountId, favorites);
  const all = [...new Set([...own, ...(src.favoritesEnabled ? favorites : [])])];
  const group = (): ProductGroup => ({ favorites: 0, symbols: [] });
  const out: AccountProducts = { all, armed: group(), telegram: group(), rest: group() };
  for (const symbol of all) {
    const rule = effectiveRule(symbol, src);
    if (!rule || !reports(rule, personal.prefs.forms)) continue;
    for (const target of [out.armed, rule.telegram ? out.telegram : out.rest]) {
      if (own.includes(symbol)) target.symbols.push(symbol);
      else target.favorites += 1;
    }
  }
  return out;
}

const count = (group: ProductGroup) => group.favorites + group.symbols.length;

export interface TelegramListInput {
  /** Alarm-Einstellungen, Zeilen, Konten, Favoriten und Stand der Suche sind gelesen; sonst verspricht die Liste nichts */
  readable: boolean;
  linked: boolean;
  /** Läuft die Alarm-Suche im Worker? */
  serverOn: boolean;
  accounts: readonly string[];
  accountId: string | null;
  personal: AlarmPersonal;
  rows: AlarmRows;
  favorites: readonly string[];
}

export type ProductReason = 'off' | 'dead' | 'emptyFavorites' | 'favoritesOff' | 'noProduct';

/** Warum keine Zeile meldet: keine Formation gewählt, keine Zeiteinheit, keine Stufe oder von Zeile zu Zeile verschieden */
export type DeadReason = 'forms' | 'tfs' | 'stages' | 'mixed';

export type TelegramList =
  | { kind: 'unknown' | 'unlinked' | 'serverOff' }
  | { kind: 'todo'; step: 'account'; ticked: boolean }
  | { kind: 'todo'; step: 'product'; reason: ProductReason; dead: DeadReason | null; rows: ProductGroup; favoriteCount: number; ticked: boolean }
  | { kind: 'todo'; step: 'tick'; armed: ProductGroup; ticked: boolean }
  | { kind: 'done'; armed: ProductGroup; telegram: ProductGroup; rest: ProductGroup };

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
  const { personal, rows, favorites, accountId } = input;
  if (!input.readable) return { kind: 'unknown' };
  if (!input.linked) return { kind: 'unlinked' };
  if (!input.serverOn) return { kind: 'serverOff' };
  const ticked = hasTick(personal, rows, accountId);
  if (accountId === null) return { kind: 'todo', step: 'account', ticked };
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
  if (count(products.telegram) === 0) return { kind: 'todo', step: 'tick', armed: products.armed, ticked };
  return { kind: 'done', armed: products.armed, telegram: products.telegram, rest: products.rest };
}

/** „Telegram’ı aç“ (1228-A7.1.2): Häkchen in allen Zeilen des Kontos mit Alarm; nichts wird abgewählt */
export function enableTelegram(personal: AlarmPersonal, rows: AlarmRows, accountId: string): { personal: AlarmPersonal; rows: AlarmRows } {
  const favoritesOn = rows.favoritesEnabled.includes(accountId);
  const next = favoritesOn ? { ...personal, prefs: { ...personal.prefs, telegram: true } } : personal;
  const rules = { ...rows.rules };
  for (const key of rows.enabled.filter((x) => x.startsWith(`${accountId}|`))) rules[key] = { ...(rules[key] ?? favoritesRule(personal.prefs)), telegram: true };
  return { personal: next, rows: { ...rows, rules } };
}

/** Der Stand, den der Worker für die Bot-Meldung mitgibt: Felder des Benutzers wie gespeichert, nur erlaubte Konten */
export interface TelegramState {
  prefs: { formation_alarm?: unknown; formation_alarm_rows?: unknown };
  accounts: readonly { id: string; favorites: readonly string[] }[];
  /** Höchstzahl Produkte je Benutzer (Worker) */
  limit?: number;
}

/** Wie viele Produkte (Namen ohne Doppelte, alle Konten) ihre Meldungen in den Chat schicken */
export function telegramProductCount(state: TelegramState): number {
  const personal = parsePersonal(state.prefs.formation_alarm);
  if (!personal.active) return 0;
  const rows = parseRows(state.prefs.formation_alarm_rows);
  const symbols = new Set<string>();
  for (const { id, favorites } of state.accounts) {
    const src = ruleSources(personal, rows, id, favorites);
    for (const symbol of [...ownSymbols(rows, id), ...favorites]) {
      const rule = effectiveRule(symbol, src);
      if (rule?.telegram && reports(rule, personal.prefs.forms)) symbols.add(symbol);
    }
  }
  return Math.min(symbols.size, state.limit ?? Number.POSITIVE_INFINITY);
}
