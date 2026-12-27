'use client';

import { MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';

import { DropdownMenu, DropdownMenuGroup } from '@/components/ui/dropdown-menu';
import { useT } from '@/i18n';
import { selectAccount, useAccountStore } from '@/store';
import { AccountDropdown } from './components';

/**
 * Konto-Dropdown als Fragment; die Kontoaktionen stehen in den Einstellungen (ACC-16).
 * Unter `sm` folgt ein ⋯-Menü mit dem, was in der Steuerleiste keinen Platz hat (`menuExtra`).
 */
export default function AccountSelector({ menuExtra }: { menuExtra: ReactNode }) {
  const t = useT();
  const accounts = useAccountStore((s) => s.accounts);
  const selectedAccount = useAccountStore((s) => s.selectedAccount);
  const activeAccount = useAccountStore((s) => s.activeAccount);

  return (
    <>
      <AccountDropdown accounts={accounts} selectedAccount={selectedAccount} activeAccount={activeAccount} onSelect={selectAccount} />

      <DropdownMenu
        label={t('account.action.menu')}
        hint={t('account.action.menu.hint')}
        icon={<MoreHorizontal size={16} />}
        className="sm:hidden"
      >
        <DropdownMenuGroup>{menuExtra}</DropdownMenuGroup>
      </DropdownMenu>
    </>
  );
}
