'use client';

import { Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { InfoHint } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { useIsAdmin } from '@/store/useAuthStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';
import { useUsersStore } from '@/store/useUsersStore';
import type { Account, AccountDropdownProps } from '../types';

export const getAccountKey = (acc: Account) => String(acc.id);
const getAccountLabel = (acc: Account) => `${acc.account_name} (${acc.id})`;
// Ad, ID ve login üzerinden arama
export const filterAccount = (acc: Account, q: string) =>
  acc.account_name.toLowerCase().includes(q) ||
  String(acc.id).toLowerCase().includes(q) ||
  String(acc.login ?? '').includes(q);

/** Name des Besitzers, nur für den Admin und nur, wenn es überhaupt Benutzer gibt (sonst gehört alles dem Admin). */
export function useOwnerName(account: Account): string | null {
  const t = useT();
  const isAdmin = useIsAdmin();
  const users = useUsersStore((s) => s.users);
  return isAdmin && users.length > 0 ? (users.find((u) => u.id === account.owner)?.name ?? t('auth.role.admin')) : null;
}

/** Listenzeile eines Kontos: Name, Besitzer (nur Admin, wenn es Benutzer gibt) und LIVE/DEMO. */
export function AccountOption({ account }: { account: Account }) {
  const ownerName = useOwnerName(account);
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="truncate font-medium">{getAccountLabel(account)}</span>
      <span className="flex shrink-0 items-center gap-2">
        {ownerName && (
          <span className="max-w-24 truncate text-[11px] text-muted-foreground" data-testid="account-owner-name">
            {ownerName}
          </span>
        )}
        <span
          className={
            account.env_type === 'LIVE'
              ? 'text-[11px] font-semibold text-danger'
              : 'text-[11px] font-semibold text-info'
          }
        >
          {account.env_type}
        </span>
      </span>
    </div>
  );
}

export function AccountDropdown({
  accounts,
  selectedAccount,
  onSelect,
  disabled = false,
}: AccountDropdownProps) {
  const t = useT();
  return (
    <div data-tooltip-scope className="flex min-w-0 flex-1 items-center gap-1.5 sm:w-72 sm:flex-none">
      <div className="min-w-0 flex-1">
        <Combobox
          items={accounts}
          value={selectedAccount || null}
          onChange={onSelect}
          getKey={getAccountKey}
          getLabel={getAccountLabel}
          filter={filterAccount}
          renderItem={(acc) => <AccountOption account={acc} />}
          placeholder={t('account.select.placeholder')}
          searchPlaceholder={t('account.select.search')}
          emptyMessage={t('account.select.empty')}
          disabled={disabled}
          className="font-medium"
          popupClassName="max-sm:min-w-60"
          aria-label={t('account.select.aria')}
          footer={(close) => (
            <Button
              variant="ghost"
              size="sm"
              wrapperClassName="flex w-full"
              className="justify-start text-primary"
              data-testid="accounts-manage"
              hint={t('acc.manage.hint')}
              onClick={() => {
                close();
                useSettingsDialogStore.getState().show('accounts');
              }}
            >
              <Settings size={14} />
              {t('acc.manage')}
            </Button>
          )}
        />
      </div>
      <InfoHint hint={t('account.label.hint')} />
    </div>
  );
}
