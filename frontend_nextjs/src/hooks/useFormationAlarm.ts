'use client';

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from '@/components/ui/animated-toast';
import { useAlarmAccount } from '@/hooks/useAlarmAccount';
import { useFavorites } from '@/hooks/useFavorites';
import { t } from '@/i18n';
import type { AlarmEvent, AlarmRule } from '@/lib/formation/alarm';
import { allState, FAVORITES_ROW, favoritesRule, setAll, setField, type AlarmField, type RuleField } from '@/lib/formation/alarmScope';
import type { HistoryEntry } from '@/lib/formation/alarmHistory';
import { formationUrl, notificationPermission } from '@/lib/formation/alarmNotify';
import { save, serverSnapshot, snapshot, subscribe, type Stored } from '@/lib/formation/alarmStore';
import { SCAN_FORMATIONS, type ScanFormation } from '@/lib/formation/scan';
import { reports } from '@/lib/formation/telegramReady';
import { useAlarmFeedStore } from '@/store/useAlarmFeedStore';
import { useFavoritesScanStore } from '@/store/useFavoritesScanStore';
import { useTelegramStore } from '@/store/useTelegramStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';

const noSubscription = () => () => {};
const NO_HISTORY: HistoryEntry[] = [];
/** Vor dem Lesen aus dem Worker wird nichts gespeichert (der Fehlerhinweis kommt dann aus `change`): keine Erfolgsmeldung */
const prefsReady = () => useUserPrefsStore.getState().loadState === 'ready';

/** Ändert eine Zeile der Matrix: „Alle Favoriten“ liegt in `prefs`, eine Produktzeile in `rules` (beide im Worker); ohne eigene Zeile beginnt sie bei „Alle Favoriten“ */
function changeRow(current: Stored, accountId: string, row: string, change: (rule: AlarmRule) => AlarmRule): Stored {
  const inherited = favoritesRule(current.prefs);
  if (row === FAVORITES_ROW) {
    const next = change(inherited);
    return { ...current, prefs: { ...current.prefs, events: next.events, system: next.system, sound: next.sound, telegram: next.telegram, tfs: next.tfs } };
  }
  const scope = `${accountId}|${row}`;
  return { ...current, rules: { ...current.rules, [scope]: change(current.rules[scope] ?? inherited) } };
}

/**
 * Meldung „Alarm ist an“ (1228-A7.3): sie verspricht Telegram nur, wenn die Zeile das Häkchen trägt und ein Chat verbunden ist.
 * Ist die Bindung noch nicht gelesen, wird sie dafür einmal gelesen.
 */
async function announceOn(key: 'formation.alarm.enabled' | 'formation.alarm.favorites.enabled', rule: AlarmRule, params?: { symbol: string }) {
  // Ohne Häkchen, ohne etwas zu melden, mit ausgeschaltetem Hauptschalter oder ohne Suche im Worker geht nichts in den Chat
  const { active, prefs } = snapshot();
  const ticked = rule.telegram && reports(rule, prefs.forms) && active && useAlarmFeedStore.getState().workerEnabled !== false;
  if (ticked && useTelegramStore.getState().info === null) await useTelegramStore.getState().refresh();
  const sent = ticked && useTelegramStore.getState().info?.linked === true;
  toast.info(t(sent ? `${key}.telegram` : key, params), { duration: 6000 });
}

/**
 * Zeilen und Schalter der Alarm-Matrix (1202-A3), ohne Verlauf und Status: das Menü, die Listen-Menüs per Rechtsklick und der Chart nutzen sie.
 * `accountId` null = kein Konto (alle Änderungen an Produktzeilen ruhen).
 */
export function useAlarmRules(accountId: string | null) {
  const stored = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const permission = useSyncExternalStore(noSubscription, notificationPermission, () => 'unsupported' as const);
  const favorites = useFavorites(accountId);
  const favoritesEnabled = accountId !== null && stored.favoritesEnabled.includes(accountId);
  const own = useMemo(() => (accountId ? stored.enabled.filter((x) => x.startsWith(`${accountId}|`)).map((x) => x.slice(accountId.length + 1)) : []), [accountId, stored.enabled]);
  const favoriteSet = useMemo(() => new Set(favorites.symbols), [favorites.symbols]);
  const inherited = useMemo(() => favoritesRule(stored.prefs), [stored.prefs]);
  /** Eigene Zeile eines Produkts; null = das Produkt hat keine */
  const ownRule = useCallback((symbol: string): AlarmRule | null => (accountId && own.includes(symbol) ? (stored.rules[`${accountId}|${symbol}`] ?? inherited) : null), [accountId, own, stored.rules, inherited]);
  const update = useCallback((change: (current: Stored) => Stored) => save(change(snapshot())), []);
  // Systemmeldung gesperrt (Browser lehnt ab oder kann es nicht): „Hepsi“ lässt dieses Feld aus
  // Telegram gesperrt (kein verbundener Chat, FRM-83): dasselbe; die gespeicherten Häkchen bleiben (1219-A3.4)
  const telegramLinked = useTelegramStore((s) => s.info?.linked === true);
  const locked = useMemo<readonly RuleField[]>(
    () => [...(permission === 'denied' || permission === 'unsupported' ? (['system'] as const) : []), ...(telegramLinked ? [] : (['telegram'] as const))],
    [permission, telegramLinked],
  );

  const askPermission = useCallback(async () => {
    if (notificationPermission() === 'default') await Notification.requestPermission();
  }, []);
  const setRuleField = useCallback(
    (row: string, field: AlarmField, on: boolean) => {
      if (accountId === null) return;
      update((current) => changeRow(current, accountId, row, (rule) => setField(rule, field, on)));
      // Der Schalter speichert sofort; die Abfrage des Browsers kann offen bleiben
      if (on && field === 'system') void askPermission();
    },
    [accountId, update, askPermission],
  );
  const setRowAll = useCallback(
    (row: string, on: boolean) => {
      if (accountId === null) return;
      update((current) => changeRow(current, accountId, row, (rule) => setAll(rule, on, locked)));
      if (on && !locked.includes('system')) void askPermission();
    },
    [accountId, update, locked, askPermission],
  );
  const setAllRows = useCallback(
    (on: boolean) => {
      if (accountId === null) return;
      update((current) => [FAVORITES_ROW, ...own].reduce((next, row) => changeRow(next, accountId, row, (rule) => setAll(rule, on, locked)), current));
      if (on && !locked.includes('system')) void askPermission();
    },
    [accountId, own, update, locked, askPermission],
  );
  /** Neue Zeile für ein Produkt; ohne Angabe beginnt sie mit den Werten der Zeile „Alle Favoriten“ */
  const addRow = useCallback(
    (symbol: string, rule?: AlarmRule, quiet = false) => {
      if (accountId === null) return;
      const scope = `${accountId}|${symbol}`;
      update((current) => ({ ...current, enabled: [...current.enabled.filter((x) => x !== scope), scope], rules: { ...current.rules, [scope]: rule ?? favoritesRule(current.prefs) } }));
      if (!quiet && prefsReady()) void announceOn('formation.alarm.enabled', rule ?? favoritesRule(snapshot().prefs), { symbol });
      if (rule?.system) void askPermission();
    },
    [accountId, update, askPermission],
  );
  const removeRow = useCallback(
    (symbol: string) => {
      if (accountId === null) return;
      const scope = `${accountId}|${symbol}`;
      update((current) => {
        const rules = { ...current.rules };
        delete rules[scope];
        return { ...current, enabled: current.enabled.filter((x) => x !== scope), rules };
      });
    },
    [accountId, update],
  );
  /** Schalter „Favoriler“; `ask: false` fragt den Browser nicht nach der Erlaubnis (Schrittliste im Telegram-Reiter, 1228-A7.1.4) */
  const setFavorites = useCallback(
    async (on: boolean, { ask = true }: { ask?: boolean } = {}) => {
      if (accountId === null) return;
      // Der Schalter speichert sofort; die Abfrage des Browsers kann offen bleiben (Chrome unterdrückt sie still oder niemand antwortet)
      update((current) => ({
        ...current,
        favoritesEnabled: on ? [...current.favoritesEnabled.filter((x) => x !== accountId), accountId] : current.favoritesEnabled.filter((x) => x !== accountId),
      }));
      if (on && prefsReady()) void announceOn('formation.alarm.favorites.enabled', favoritesRule(snapshot().prefs));
      // Beim Einschalten fragt der Browser nach der Erlaubnis; wird sie erteilt, geht die Systemmeldung an
      if (ask && on && notificationPermission() === 'default') {
        await Notification.requestPermission();
        if (notificationPermission() === 'granted') update((current) => ({ ...current, prefs: { ...current.prefs, system: true } }));
      }
    },
    [accountId, update],
  );
  return { stored, permission, favorites, favoritesEnabled, favoriteSet, own, ownRule, favoritesRow: inherited, locked, setRuleField, setRowAll, setAllRows, addRow, removeRow, setFavorites };
}

/**
 * Einstellungen und Stand des Formationsalarms fürs Glocken-Menü. Die Suche und die Meldungen laufen app-weit im
 * FormationScanRunner; dieser Hook ändert nur die gespeicherten Einstellungen und liest den Stand der Suche.
 */
export function useFormationAlarm(pageAccount: string | null) {
  const router = useRouter();
  // Ohne Konto auf der Seite gilt das Konto, mit dem der Alarm sucht (zuletzt gewählt); ruht er, bleibt es null
  const alarmAccount = useAlarmAccount();
  const accountId = pageAccount ?? (alarmAccount.state === 'ok' ? alarmAccount.accountId : null);
  const rules = useAlarmRules(accountId);
  const { stored, favoritesEnabled, own, permission } = rules;
  const gaps = useFavoritesScanStore((s) => s.gaps);
  const doneAt = useFavoritesScanStore((s) => s.doneAt);
  const lastRunAt = useFavoritesScanStore((s) => s.lastRunAt);

  const status = useMemo(() => {
    const products = [...new Set([...(favoritesEnabled ? rules.favorites.symbols : []), ...own])];
    return {
      total: products.length,
      ready: products.filter((x) => doneAt[x] !== undefined && !gaps[x]).length,
      incomplete: products.filter((x) => gaps[x]),
      lastRunAt,
    };
  }, [favoritesEnabled, rules.favorites.symbols, own, doneAt, gaps, lastRunAt]);

  const update = useCallback((change: (current: Stored) => Stored) => save(change(snapshot())), []);
  // FRM-84: der Verlauf liegt im Worker (1219-A1.11), auf allen Geräten gleich; hier wird er für das Konto gelesen
  const history = useAlarmFeedStore((s) => (accountId ? s.entries[accountId] : undefined)) ?? NO_HISTORY;
  useEffect(() => {
    if (accountId) void useAlarmFeedStore.getState().read(accountId);
  }, [accountId]);
  const clearHistory = useCallback(() => {
    if (!accountId) return;
    useAlarmFeedStore
      .getState()
      .clear(accountId)
      .catch(() => toast.error(t('formation.alarm.history.clear.failed')));
  }, [accountId]);
  const openEntry = useCallback(
    (entry: HistoryEntry) => {
      if (accountId) router.push(formationUrl(accountId, entry));
    },
    [accountId, router],
  );

  const setForm = useCallback(
    (form: ScanFormation, on: boolean) =>
      update((current) => ({ ...current, prefs: { ...current.prefs, forms: SCAN_FORMATIONS.filter((x) => (x === form ? on : current.prefs.forms.includes(x))) } })),
    [update],
  );
  const setActive = useCallback((on: boolean) => update((current) => ({ ...current, active: on })), [update]);
  // Die Einstellungen-Seite bearbeitet die Zeile „Alle Favoriten“ (Ereignisse und Kanäle), auch ohne Konto
  const setEvent = useCallback((event: AlarmEvent, on: boolean) => update((current) => ({ ...current, prefs: { ...current.prefs, events: { ...current.prefs.events, [event]: on } } })), [update]);
  const setSound = useCallback((on: boolean) => update((current) => ({ ...current, prefs: { ...current.prefs, sound: on } })), [update]);
  const setSystem = useCallback(
    async (on: boolean) => {
      update((current) => ({ ...current, prefs: { ...current.prefs, system: on } }));
      if (on && notificationPermission() === 'default') await Notification.requestPermission();
    },
    [update],
  );

  const ruleList = useMemo(() => [rules.favoritesRow, ...own.map((x) => rules.ownRule(x) ?? rules.favoritesRow)], [rules, own]);
  const allRowsState = allState(ruleList, rules.locked);

  return {
    account: alarmAccount, accountId, pageAccount: pageAccount !== null, active: stored.active, prefs: stored.prefs, favoritesEnabled, favoriteCount: rules.favorites.symbols.length, favorites: rules.favorites,
    favoritesRow: rules.favoritesRow, rows: own, ownRule: rules.ownRule, locked: rules.locked, allRowsState,
    status, permission, history, clearHistory, openEntry,
    setFavorites: rules.setFavorites, setRuleField: rules.setRuleField, setRowAll: rules.setRowAll, setAllRows: rules.setAllRows, removeRow: rules.removeRow, addRow: rules.addRow,
    setEvent, setForm, setSound, setSystem, setActive,
  };
}
