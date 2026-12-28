'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAccounts } from '@/components/account/hooks';
import { useAlarmRules } from '@/hooks/useFormationAlarm';
import { save, serverSnapshot, snapshot, subscribe } from '@/lib/formation/alarmStore';
import { enableTelegram, telegramList, telegramListAccount } from '@/lib/formation/telegramReady';
import { favoritesApi } from '@/services/favoritesApi';
import { useAccountStore } from '@/store/useAccountStore';
import { useAlarmFeedStore } from '@/store/useAlarmFeedStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';

/**
 * Stand und Knöpfe der Telegram-Schrittliste (FRM-89). Das Konto gilt nur für den Alarm (gemerktes Konto), die Kontowahl der Seiten
 * bleibt unberührt. Favoriten lädt der FormationScanRunner; hier wird nur erkannt, ob sie lesbar sind.
 */
export function useTelegramList() {
  const stored = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const selected = useAccountStore((s) => s.selectedAccount);
  const accounts = useAccountStore((s) => s.accounts);
  const accountsLoaded = useAccountStore((s) => s.accountsLoaded);
  const ids = accounts.map((a) => String(a.id));
  const accountId = accountsLoaded ? telegramListAccount(selected, stored.account, ids) : null;
  const rules = useAlarmRules(accountId);
  const favorites = rules.favorites;
  const workerEnabled = useAlarmFeedStore((s) => s.workerEnabled);
  const prefsState = useUserPrefsStore((s) => s.loadState);
  const { fetchAccounts, error: accountsError } = useAccounts();
  const [attempt, setAttempt] = useState(0);
  /** Schlüssel `Konto|Versuch`, für den das Lesen scheiterte */
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const key = `${accountId}|${attempt}`;

  useEffect(() => {
    if (!accountsLoaded) void fetchAccounts();
  }, [accountsLoaded, fetchAccounts, key]);
  // Das einzige Konto gilt ohne Wahl: gemerkt, damit Glocke, Suche und Favoriten dasselbe Konto nehmen
  useEffect(() => {
    const current = snapshot();
    if (accountId && !selected && current.account !== accountId) save({ ...current, account: accountId });
  }, [accountId, selected]);
  useEffect(() => {
    if (!accountId) return;
    let stale = false;
    const fail = () => {
      if (!stale) setFailedKey(key);
    };
    if (!favorites.ready) favoritesApi.get(accountId).catch(fail);
    if (useAlarmFeedStore.getState().workerEnabled === null) {
      void useAlarmFeedStore
        .getState()
        .read(accountId)
        .then((reply) => reply === null && fail());
    }
    return () => {
      stale = true;
    };
  }, [accountId, favorites.ready, key]);

  const readable = accountsLoaded && stored.personalLoaded && (accountId === null || (favorites.ready && workerEnabled !== null));
  const failed = !readable && (failedKey === key || prefsState === 'failed' || (!accountsLoaded && accountsError !== null));
  const list = telegramList({
    readable,
    linked: true,
    serverOn: workerEnabled !== false,
    accounts: ids,
    accountId,
    personal: { active: stored.active, prefs: stored.prefs },
    rows: stored,
    favorites: favorites.symbols,
  });

  const retry = () => {
    setAttempt((n) => n + 1);
    if (useUserPrefsStore.getState().loadState !== 'ready') void useUserPrefsStore.getState().load();
  };
  const chooseAccount = (id: string) => save({ ...snapshot(), account: id });
  const turnAlarmOn = () => save({ ...snapshot(), active: true });
  const turnTelegramOn = () => {
    if (!accountId) return;
    const current = snapshot();
    const next = enableTelegram({ active: current.active, prefs: current.prefs }, current, accountId);
    save({ ...current, ...next.rows, prefs: next.personal.prefs });
  };
  const addProduct = (symbol: string) => {
    if (accountId && stored.favoritesEnabled.includes(accountId)) {
      if (!favorites.isFavorite(symbol)) void favorites.toggle(symbol);
    } else rules.addRow(symbol);
  };

  return {
    list,
    failed,
    retry,
    accounts,
    accountId,
    favorites,
    rows: rules.own,
    chooseAccount,
    turnAlarmOn,
    turnFavoritesOn: () => void rules.setFavorites(true, { ask: false }),
    turnTelegramOn,
    addProduct,
  };
}
