'use client';

import { ArrowRight, UserRound } from 'lucide-react';
import { useEffect, useId } from 'react';

import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { usersApi } from '@/services/usersApi';
import { useIsAdmin } from '@/store/useAuthStore';
import { useUsersStore } from '@/store/useUsersStore';
import type { Account } from './types';

/**
 * Kontowahl in der Seitenmitte (ACC-15, Entwurf C): solange kein Konto gewählt ist, zeigen Dashboard, Chart, Statistik und
 * Backtest jedes Konto als Karte. Der Admin sieht den Besitzer (nur wenn es Benutzer gibt, wie AccountOption); ein Benutzer
 * bekommt vom Worker nur seine eigenen Konten. Die ganze Karte ist ein Knopf; Hover und Fokus färben Rahmen und Fläche in `info`.
 */
export function AccountPicker({ accounts, onSelect }: { accounts: Account[]; onSelect: (accountId: string) => void }) {
  const t = useT();
  const titleId = useId();
  const isAdmin = useIsAdmin();
  const users = useUsersStore((s) => s.users);

  // Chart, Statistik und Backtest laden die Benutzerliste sonst nicht (auf dem Dashboard lädt sie AccountSelector)
  useEffect(() => {
    if (isAdmin && users.length === 0) usersApi.fetchUsers().catch(() => {});
  }, [isAdmin, users.length]);

  const ownerOf = (account: Account) =>
    isAdmin && users.length > 0 ? (users.find((u) => u.id === account.owner)?.name ?? t('auth.role.admin')) : null;

  return (
    <section
      aria-labelledby={titleId}
      data-testid="account-picker"
      className="flex flex-col items-center justify-center gap-5 px-4 py-12 text-center"
    >
      <div>
        <h2 id={titleId} className="text-xl font-semibold text-foreground">
          {t('account.picker.title')}
        </h2>
        <p className="mx-auto mt-1.5 max-w-xl text-sm text-muted-foreground">
          {t(isAdmin ? 'account.picker.text.admin' : 'account.picker.text.user')}
        </p>
      </div>
      <ul className="flex w-full max-w-176 flex-wrap justify-center gap-3.5">
        {accounts.map((account) => {
          const owner = ownerOf(account);
          const live = account.env_type === 'LIVE';
          return (
            <li key={account.id} className="flex w-55">
              <Tooltip content={t('account.picker.open.hint')} className="flex w-full">
                <button
                  type="button"
                  data-testid="account-picker-card"
                  data-account-id={String(account.id)}
                  onClick={() => onSelect(String(account.id))}
                  className="flex w-full flex-col items-start gap-1.5 rounded-xl border border-border bg-card p-4 text-left text-foreground transition-[background-color,border-color,box-shadow] duration-150 hover:border-info hover:bg-info/10 hover:ring-3 hover:ring-info/20 focus-visible:border-info focus-visible:bg-info/10 focus-visible:ring-3 focus-visible:ring-info/20 focus-visible:outline-none motion-reduce:transition-none"
                >
                  <span className={`text-[11px] font-bold tracking-wide ${live ? 'text-danger' : 'text-info'}`}>
                    {account.env_type}
                  </span>
                  <span className="max-w-full truncate text-base font-semibold">{account.account_name}</span>
                  <span className="text-xs text-muted-foreground">{t('account.picker.number', { id: account.id })}</span>
                  {owner && (
                    <span className="flex max-w-full items-center gap-1.5 text-xs text-muted-foreground" data-testid="account-picker-owner">
                      <UserRound size={13} aria-hidden="true" className="shrink-0" />
                      <span className="truncate">{t('account.picker.owner', { name: owner })}</span>
                    </span>
                  )}
                  <span className="mt-auto flex items-center gap-1 pt-2 text-sm font-medium text-primary">
                    {t('account.picker.open')}
                    <ArrowRight size={14} aria-hidden="true" />
                  </span>
                </button>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
