'use client';

import { ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useLayoutEffect, useState } from 'react';

import { useNavProgress } from '@/components/layout/NavProgress';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { isNavPage, NAV_PAGES } from '@/lib/navPages';
import { cn } from '@/lib/utils';
import { usersApi } from '@/services/usersApi';
import { useAccountFormStore } from '@/store/useAccountFormStore';
import { useAccountStore } from '@/store/useAccountStore';
import { useIsAdmin } from '@/store/useAuthStore';
import { useUsersStore } from '@/store/useUsersStore';
import { useAccounts } from './hooks';
import type { Account } from './types';

const ROW = 'flex w-full min-w-0 items-center gap-3 rounded-[12px] border border-border px-3 text-left text-foreground transition-[background-color,border-color,box-shadow] duration-150 hover:border-info hover:bg-info/10 hover:ring-3 hover:ring-info/20 focus-visible:border-info focus-visible:bg-info/10 focus-visible:ring-3 focus-visible:ring-info/20 focus-visible:outline-none motion-reduce:transition-none';

/**
 * Kontowahl (ACC-15, Entwurf 1225-A1): solange kein Konto gewählt ist, zeigen Dashboard, Chart, Statistik und Backtest nur diese Seite,
 * ohne ihre Leisten; das Menü umrandet die Seite nur als Ziel (`pickerShown`, `NavTarget`), die Überschrift nennt sie. Je Konto eine Zeile: LIVE/DEMO, Name, darunter Nummer (nur neben einem
 * eigenen Namen), Server und, beim Admin mit Konten verschiedener Besitzer, der Besitzer. Darunter „Neues Konto“ (AccountFormHost).
 * Ohne Konten (1227-A1) steht nur „Neues Konto“ da; kam die Liste noch nie an, stattdessen „Erneut versuchen“: der Benutzer hat vielleicht Konten.
 */
export function AccountPicker({ accounts, onSelect }: { accounts: Account[]; onSelect: (accountId: string) => void }) {
  const t = useT();
  const titleId = useId();
  // Die Seite, die nach der Wahl aufgeht (1225-A3.3): sonst sähe die Kontowahl auf allen vier Seiten gleich aus und ein Menüklick wirkte tot
  const current = usePathname();
  const { pendingPage } = useNavProgress();
  const waiting = useAccountStore((s) => s.waitingAccount);
  const pathname = pendingPage ?? current;
  const page = t((NAV_PAGES.find((p) => isNavPage(p.href, pathname)) ?? NAV_PAGES[0]).labelKey);
  const isAdmin = useIsAdmin();
  const users = useUsersStore((s) => s.users);
  const openForm = useAccountFormStore((s) => s.open);
  const accountsLoaded = useAccountStore((s) => s.accountsLoaded);
  const { fetchAccounts } = useAccounts();
  const [retrying, setRetrying] = useState(false);
  const empty = accounts.length === 0;
  const failed = empty && !accountsLoaded;
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    await fetchAccounts();
    setRetrying(false);
  };
  let title = t('account.picker.title', { page });
  let text = t('account.picker.text', { page });
  if (empty) {
    title = t('account.none.title', { page });
    text = t('account.none.text', { page });
  }
  if (failed) {
    title = t('account.failed.title');
    text = t('account.failed.text');
  }

  useLayoutEffect(() => {
    useAccountStore.setState({ pickerShown: true });
    return () => useAccountStore.setState({ pickerShown: false });
  }, []);

  // Lädt die angeklickte Seite noch, würde `onSelect` der alten Seite ihren Wechsel abbrechen: das Konto wartet und geht mit der neuen Seite auf
  const choose = (id: string) => (pendingPage ? useAccountStore.setState({ waitingAccount: id }) : onSelect(id));
  useEffect(() => {
    const { waitingAccount } = useAccountStore.getState();
    if (!waitingAccount || pendingPage) return;
    useAccountStore.setState({ waitingAccount: null });
    onSelect(waitingAccount);
  }, [waiting, pendingPage, onSelect]);

  // Chart, Statistik und Backtest laden die Benutzerliste sonst nicht (auf dem Dashboard lädt sie die Seite)
  useEffect(() => {
    if (isAdmin && users.length === 0) usersApi.fetchUsers().catch(() => {});
  }, [isAdmin, users.length]);

  // Konten ohne (bekannten) Besitzer gehören dem Admin
  const ownerOf = (account: Account) => users.find((u) => u.id === account.owner);
  const showOwner = isAdmin && new Set(accounts.map((a) => ownerOf(a)?.id ?? null)).size > 1;
  const detail = (account: Account) =>
    [
      account.account_name.trim() !== String(account.id) && String(account.id),
      account.server,
      showOwner && (ownerOf(account)?.name ?? t('auth.role.admin')),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <section aria-labelledby={titleId} data-testid="account-picker" className="mx-auto flex w-full max-w-188 flex-col gap-5 px-4 pb-12 pt-12 phone:pb-6 phone:pt-6">
      <div className="space-y-1">
        <h2 id={titleId} className="text-2xl font-semibold tracking-tight text-foreground phone:text-xl">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      <div className="flex flex-col gap-3 phone:gap-2">
        {!empty && <ul className="grid grid-cols-2 gap-3 phone:grid-cols-1 phone:gap-2">
          {accounts.map((account) => (
            <li key={account.id} className="flex min-w-0">
              <Tooltip content={t('account.picker.open.hint')} className="flex w-full min-w-0">
                <button
                  type="button"
                  data-testid="account-picker-card"
                  data-account-id={String(account.id)}
                  aria-busy={waiting === String(account.id) || undefined}
                  onClick={() => choose(String(account.id))}
                  className={cn(ROW, 'min-h-16 bg-card py-2.5', waiting === String(account.id) && 'border-info bg-info/10 ring-3 ring-info/20')}
                >
                  <span
                    className={cn(
                      'w-12 shrink-0 rounded-[6px] border py-0.5 text-center text-[11px] font-bold tracking-wide',
                      account.env_type === 'LIVE' ? 'border-danger bg-danger text-danger-foreground' : 'border-info text-info',
                    )}
                  >
                    {account.env_type}
                  </span>
                  <RowText title={account.account_name} detail={detail(account)} />
                  <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>}
        {failed ? (
          <Tooltip content={t('account.failed.retry.hint')} className="flex w-full">
            <button type="button" data-testid="account-picker-retry" aria-busy={retrying || undefined} onClick={() => void retry()} className={cn(ROW, 'min-h-16 bg-card py-2.5')}>
              <span className="flex w-12 shrink-0 justify-center text-muted-foreground"><RefreshCw size={18} aria-hidden="true" className={cn(retrying && 'animate-spin motion-reduce:animate-none')} /></span>
              <RowText title={t('account.failed.retry')} detail={t('account.failed.retry.detail')} />
            </button>
          </Tooltip>
        ) : (
          <Tooltip content={t('account.action.add.hint')} className="flex w-full">
            <button type="button" data-testid="account-picker-add" onClick={() => openForm('add')} className={cn(ROW, empty ? 'min-h-16 bg-card py-2.5' : 'min-h-12 py-2 text-sm font-medium')}>
              <span className="flex w-12 shrink-0 justify-center text-muted-foreground"><Plus size={18} aria-hidden="true" /></span>
              {empty ? <RowText title={t('account.action.add')} detail={t('account.none.detail')} /> : t('account.action.add')}
              {empty && <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted-foreground" />}
            </button>
          </Tooltip>
        )}
      </div>
    </section>
  );
}

function RowText({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate text-base leading-5.5 font-semibold tabular-nums">{title}</span>
      <span className="truncate text-[13px] leading-4.5 text-muted-foreground">{detail}</span>
    </span>
  );
}

/** Statt der Kontowahl, bis die Kontoliste das erste Mal geantwortet hat: so blitzen die Leisten der Seite nicht auf */
export function AccountsLoading() {
  const t = useT();
  return <p role="status" data-testid="accounts-loading" className="px-4 pt-12 text-center text-sm text-muted-foreground">{t('chart.loading.accounts')}</p>;
}
