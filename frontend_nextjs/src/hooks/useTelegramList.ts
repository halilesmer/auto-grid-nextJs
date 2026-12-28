'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAccounts } from '@/components/account/hooks';
import { toast } from '@/components/ui/animated-toast';
import { useAlarmRules } from '@/hooks/useFormationAlarm';
import { t } from '@/i18n';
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
  /** Favoriten der übrigen Konten mit Zeile „Favoriler“; fehlt = noch nicht gelesen oder nicht lesbar */
  const [others, setOthers] = useState<Record<string, string[]>>({});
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
  // Ob die Suche läuft, sagt jedes Konto; ohne gewähltes Konto fragt das erste
  const probeId = accountId ?? ids[0] ?? null;
  const otherIds = ids.filter((id) => id !== accountId && stored.favoritesEnabled.includes(id)).join('\n');
  useEffect(() => {
    let stale = false;
    const fail = () => {
      if (!stale) setFailedKey(key);
    };
    // Auch das Alarmkonto, solange der Store seine Liste nicht hat: die Seiten laden sie nur für das gewählte oder gemerkte Konto
    for (const id of [...(accountId && !favorites.ready ? [accountId] : []), ...otherIds.split('\n').filter(Boolean)]) {
      favoritesApi
        .get(id)
        .then((symbols) => {
          if (!stale) setOthers((s) => ({ ...s, [id]: symbols }));
        })
        .catch(fail);
    }
    if (probeId && useAlarmFeedStore.getState().workerEnabled === null) {
      void useAlarmFeedStore
        .getState()
        .read(probeId)
        .then((reply) => reply === null && fail());
    }
    return () => {
      stale = true;
    };
  }, [accountId, favorites.ready, key, otherIds, probeId]);

  // Scheitert ein späteres Lesen der Einstellungen, stehen noch die alten Werte im Speicher: dann verspricht die Liste nichts
  const readable = accountsLoaded && stored.personalLoaded && prefsState === 'ready' && (probeId === null || workerEnabled !== null);
  const list = telegramList({
    readable,
    linked: true,
    serverOn: workerEnabled !== false,
    accounts: accounts.map((a) => {
      const id = String(a.id);
      let symbols: readonly string[] | null = others[id] ?? null;
      if (id === accountId && favorites.ready) symbols = favorites.symbols;
      return { id, name: a.account_name, favorites: symbols };
    }),
    accountId,
    personal: { active: stored.active, prefs: stored.prefs },
    rows: stored,
  });
  const failed = list.kind === 'unknown' && (failedKey === key || prefsState === 'failed' || prefsState === 'offline' || (!accountsLoaded && accountsError !== null));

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
    if (!accountId || !stored.favoritesEnabled.includes(accountId)) rules.addRow(symbol);
    else if (favorites.ready) {
      if (!favorites.isFavorite(symbol)) void favorites.toggle(symbol);
    } else if (others[accountId]) {
      // Der Store hält die Liste eines anderen (gelöschten) Kontos: hier selbst schreiben, auf der gelesenen Liste
      favoritesApi
        .put(accountId, [...others[accountId], symbol])
        .then((symbols) => setOthers((s) => ({ ...s, [accountId]: symbols })))
        .catch(() => toast.error(t('formation.favorite.failed')));
    }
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
