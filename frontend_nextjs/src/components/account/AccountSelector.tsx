'use client';

import { useState, type ReactNode } from 'react';

import ConfirmModal from '@/components/ConfirmModal';
import { useT } from '@/i18n';
import { downloadAccountLogs } from '@/lib/downloadLogs';
import { selectAccount, useAccountStore, useBotRuntimeStore } from '@/store';
import { useAccountFormStore } from '@/store/useAccountFormStore';
import { AccountActions, AccountDropdown } from './components';
import { useAccounts } from './hooks';

/**
 * Konto-Dropdown + Aktionsmenü als Fragment: die Steuerleiste (page.tsx) legt beide nebeneinander.
 * Konten, Benutzer und Einstellungen lädt die Seite (die Leiste fehlt, solange kein Konto gewählt ist); das Formular ist AccountFormHost.
 */
export default function AccountSelector({ menuExtra }: { menuExtra?: ReactNode } = {}) {
  const t = useT();
  const accounts = useAccountStore((s) => s.accounts);
  const selectedAccount = useAccountStore((s) => s.selectedAccount);
  const activeAccount = useAccountStore((s) => s.activeAccount);
  const isRunning = useBotRuntimeStore((s) => s.isRunning);
  const openForm = useAccountFormStore((s) => s.open);
  const { deleteAccount } = useAccounts();
  const [deleteOpen, setDeleteOpen] = useState(false);

  const handleDelete = async () => {
    if (!activeAccount) return;
    try {
      await deleteAccount(activeAccount.id);
      // Silinen hesapta kalma: kalan ilk hesabı seç (yoksa seçimi temizle)
      const remaining = useAccountStore.getState().accounts;
      selectAccount(remaining.length > 0 ? String(remaining[0].id) : null);
      setDeleteOpen(false);
    } catch (e) {
      console.error('Delete error:', e);
    }
  };

  return (
    <>
      <AccountDropdown accounts={accounts} selectedAccount={selectedAccount} activeAccount={activeAccount} onSelect={selectAccount} />

      <AccountActions
        activeAccount={activeAccount}
        isRunning={isRunning}
        onEdit={() => activeAccount && openForm('edit')}
        onDelete={() => setDeleteOpen(true)}
        onDownloadLog={() => selectedAccount && downloadAccountLogs(selectedAccount)}
        onAdd={() => openForm('add')}
        menuExtra={menuExtra}
      />

      <ConfirmModal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
        title={t('account.delete.title')}
        message={t('account.delete.message', { name: activeAccount?.account_name ?? '' })}
        confirmHint={t('account.delete.confirm.hint')}
        variant="danger"
      />
    </>
  );
}
