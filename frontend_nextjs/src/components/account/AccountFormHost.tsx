'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import ConfirmModal from '@/components/ConfirmModal';
import { useT } from '@/i18n';
import { selectAccount, useAccountStore } from '@/store';
import { useAccountFormStore } from '@/store/useAccountFormStore';
import { AccountForm, AccountFormDialog } from './components';
import { useAccountForm, useAccounts, useMT5Scanner } from './hooks';
import { isDuplicateAccountError, type Account } from './types';

/**
 * Fenster „Neues Konto / Konto bearbeiten“, einmal im Root-Layout: es bleibt offen, wenn die Kontowahl (AccountPicker) verschwindet,
 * weil „Bestehendes bearbeiten“ ein Konto wählt. Geöffnet wird es über `useAccountFormStore`.
 */
export default function AccountFormHost() {
  const t = useT();
  const mode = useAccountFormStore((s) => s.mode);
  const close = useAccountFormStore((s) => s.close);
  const [duplicate, setDuplicate] = useState<Account | null>(null);
  const pathname = usePathname();
  // Browser-Zurück auf eine andere Seite schließt das Fenster
  useEffect(() => () => {
    setDuplicate(null);
    close();
  }, [pathname, close]);

  return (
    <AccountFormDialog
      open={mode !== null}
      // Mükerrer hesap sorusu açıkken Escape yalnızca soruyu kapatsın, formu değil
      onClose={() => !duplicate && close()}
      title={t(mode === 'edit' ? 'account.dialog.edit' : 'account.dialog.new')}
    >
      {mode && <AccountFormBody editing={mode === 'edit'} duplicate={duplicate} setDuplicate={setDuplicate} />}
    </AccountFormDialog>
  );
}

/** Bei jedem Öffnen neu eingehängt: das Formular beginnt leer oder mit dem gewählten Konto */
function AccountFormBody({ editing, duplicate, setDuplicate }: { editing: boolean; duplicate: Account | null; setDuplicate: (account: Account | null) => void }) {
  const t = useT();
  const accounts = useAccountStore((s) => s.accounts);
  const activeAccount = useAccountStore((s) => s.activeAccount);
  const { paths: mt5Paths, isScanning, scan, error: mt5ScanError } = useMT5Scanner();
  const { createAccount, updateAccount, isLoading } = useAccounts();
  const [useCustomPath, setUseCustomPath] = useState(false);

  // MT5 yollarını tara; kayıtlı yol listede yoksa "Özel Yol" moduna geç
  const scanAndSyncPath = useCallback(
    async (currentPath?: string | null) => {
      const found = await scan();
      if (currentPath && !found.includes(currentPath)) setUseCustomPath(true);
    },
    [scan],
  );
  useEffect(() => {
    const firstScan = async () => {
      const { mode } = useAccountFormStore.getState();
      await scanAndSyncPath(mode === 'edit' ? useAccountStore.getState().activeAccount?.mt5_path : null);
    };
    void firstScan();
  }, [scanAndSyncPath]);

  const { formData, errors, isSaving, showPassword, passwordRequired, handleChange, handleBlur, togglePassword, handleSubmit, resetForm } =
    useAccountForm({
      initialData: editing ? activeAccount : null,
      existingAccounts: accounts,
      isLoading,
      onSave: async (data) => {
        if (editing && activeAccount) {
          await updateAccount(activeAccount.id, data);
        } else {
          await createAccount(data);
        }
        // Kaydedilen hesabı seç: activeAccount güncellenir, login değiştiyse eski id'de kalınmaz
        selectAccount(String(data.login));
      },
      onSuccess: () => useAccountFormStore.getState().close(),
      onError: (err) => {
        console.error('Form error:', err);
        if (isDuplicateAccountError(err)) {
          const existing = err.response?.data?.detail?.existing_account;
          if (existing) setDuplicate(existing);
        }
      },
      onDuplicate: setDuplicate,
    });

  const editExisting = () => {
    if (duplicate) {
      // Seçim ve activeAccount birlikte değişmeli; yoksa silme/düzenleme başka hesaba gider
      selectAccount(String(duplicate.id));
      resetForm(duplicate);
      useAccountFormStore.getState().open('edit');
      void scanAndSyncPath(duplicate.mt5_path);
    }
    setDuplicate(null);
  };

  return (
    <>
      <AccountForm
        formData={formData}
        errors={errors}
        isSaving={isSaving}
        isLoading={isLoading}
        showPassword={showPassword}
        passwordRequired={passwordRequired}
        mt5Paths={mt5Paths}
        isScanningMT5={isScanning}
        useCustomPath={useCustomPath}
        onChange={handleChange}
        onBlur={handleBlur}
        onTogglePassword={togglePassword}
        onMT5PathSelect={(path) => handleChange('mt5_path', path)}
        onUseCustomPathChange={setUseCustomPath}
        onRescanMT5={() => scanAndSyncPath(formData.mt5_path)}
        mt5ScanError={mt5ScanError}
        onSubmit={handleSubmit}
        onEditExisting={duplicate ? editExisting : undefined}
        media={{ open: true, accountId: editing && activeAccount ? String(activeAccount.id) : null }}
      />
      {/* Form <dialog>'u showModal ile top layer'da; soru onun içinde olmalı, yoksa arkasında kalır */}
      <ConfirmModal
        open={!!duplicate}
        onClose={() => setDuplicate(null)}
        onConfirm={editExisting}
        title={t('account.duplicate.title')}
        message={duplicate ? t('account.duplicate.message', { name: duplicate.account_name, login: duplicate.login }) : ''}
        confirmLabel={t('account.duplicate.confirm')}
        confirmHint={t('account.duplicate.confirm.hint')}
        variant="warning"
      />
    </>
  );
}
