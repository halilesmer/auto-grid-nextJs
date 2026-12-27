'use client';

import { Download, Edit3, Loader2, Pause, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';

import ConfirmModal from '@/components/ConfirmModal';
import { useOwnerName } from '@/components/account/components/AccountDropdown';
import { useAccounts } from '@/components/account/hooks';
import type { Account } from '@/components/account/types';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useT } from '@/i18n';
import { axiosInstance } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/apiError';
import { downloadAccountLogs } from '@/lib/downloadLogs';
import { stopBot } from '@/lib/stopBot';
import { cn } from '@/lib/utils';
import { usersApi } from '@/services/usersApi';
import { selectAccount, useAccountStore, useBotRuntimeStore } from '@/store';
import { useAccountFormStore } from '@/store/useAccountFormStore';
import { useIsAdmin } from '@/store/useAuthStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';

/** Botlar başka yerden de başlar ve durur: bölüm açıkken liste bu aralıkla tazelenir */
const REFRESH_MS = 5000;

type Action = 'stop' | 'edit' | 'delete';

/** Süren işlem bölüm kapatılınca da sürer: yeniden açılınca kilit ve hatalar durur, ikinci bir tur başlamaz */
const useRunStore = create<{ busy: boolean; errors: string[] }>(() => ({ busy: false, errors: [] }));

interface Pending {
  kind: Action;
  /** Sorulduğu andaki hesaplar ve botu çalışanlar: yalnız pencerede adı geçen bot durdurulur */
  targets: Account[];
  running: string[];
}

interface RowProps {
  account: Account;
  current: boolean;
  running: boolean;
  checked: boolean;
  busy: boolean;
  onCheck: () => void;
  onAsk: (kind: Action) => void;
  onEdit: () => void;
}

const tag = 'rounded-full px-2 py-0.5 text-[11px]';

function AccountRow({ account, current, running, checked, busy, onCheck, onAsk, onEdit }: RowProps) {
  const t = useT();
  const owner = useOwnerName(account);
  const id = String(account.id);
  return (
    <li className={cn('flex flex-wrap items-center gap-3 px-4 py-3', checked && 'bg-primary/5')} data-testid={`account-row-${id}`}>
      <Checkbox bare checked={checked} onChange={onCheck} disabled={busy} label={account.account_name} hint={t('acc.row.select.hint', { name: account.account_name })} />
      <div className="min-w-40 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-[15px] font-semibold">{account.account_name}</span>
          <span className={cn('text-[11px] font-bold', account.env_type === 'LIVE' ? 'text-danger' : 'text-info')}>{account.env_type}</span>
          {current && <span className={cn(tag, 'bg-accent text-foreground')}>{t('acc.tag.current')}</span>}
          {running && <span className={cn(tag, 'bg-success/15 text-success')} data-testid="account-running">{t('acc.tag.running')}</span>}
        </div>
        <p className="truncate text-[13px] text-muted-foreground">
          {[id, account.server, owner].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="ml-auto flex items-center gap-2">
        {running && (
          <Button variant="outline" size="md" className="border-warning/60 text-warning" disabled={busy} hint={t('acc.stop.hint')} onClick={() => onAsk('stop')}>
            <Pause size={14} />
            {t('acc.stop')}
          </Button>
        )}
        <Button variant="outline" size="icon" aria-label={t('account.action.downloadLog')} hint={t('account.action.downloadLog.hint')} onClick={() => void downloadAccountLogs(id)}>
          <Download size={15} />
        </Button>
        <Button variant="outline" size="icon" disabled={busy} aria-label={t('account.action.editTitle')} hint={t(running ? 'acc.edit.running.hint' : 'acc.edit.hint')} onClick={onEdit}>
          <Edit3 size={15} />
        </Button>
        <Button variant="outline" size="icon" className="text-danger" disabled={busy} aria-label={t('account.action.deleteTitle')} hint={t(running ? 'acc.delete.running.hint' : 'acc.delete.hint')} onClick={() => onAsk('delete')}>
          <Trash2 size={15} />
        </Button>
      </div>
    </li>
  );
}

/**
 * Ayarlar › MT5 hesapları (ACC-16): bütün hesaplar tek listede; ekleme, düzenleme, tek ya da toplu silme, log indirme ve botu durdurma.
 * Botu çalışan hesabı düzenlemek ya da silmek, onaydan sonra önce botu durdurur (worker çalışan botta 409 verir).
 */
export default function AccountsSection() {
  const t = useT();
  const accounts = useAccountStore((s) => s.accounts);
  const loaded = useAccountStore((s) => s.accountsLoaded);
  const selected = useAccountStore((s) => s.selectedAccount);
  // Seçili hesapta canlı veri listeden yenidir
  const liveRunning = useBotRuntimeStore((s) => Boolean(s.liveData.bot_running || s.liveData.mt5_connected));
  const connecting = useBotRuntimeStore((s) => s.isConnecting);
  const openForm = useAccountFormStore((s) => s.open);
  const { deleteAccount } = useAccounts();
  const isAdmin = useIsAdmin();

  const [picked, setPicked] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const busy = useRunStore((s) => s.busy);
  const errors = useRunStore((s) => s.errors);
  const [loadFailed, setLoadFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await axiosInstance.get('/accounts');
      const list: Account[] = res.data.accounts || [];
      const store = useAccountStore.getState();
      // Yalnız değişince yaz: her yazış activeAccount'u yeni nesne yapar
      if (!store.accountsLoaded || JSON.stringify(list) !== JSON.stringify(store.accounts)) store.setAccounts(list);
      if (list.length === 0 && store.selectedAccount) selectAccount(null);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => {
    if (isAdmin) usersApi.fetchUsers().catch(() => {});
  }, [isAdmin]);

  // Liste worker'ın PID kontrolüdür; canlı veri başka sayfada bayat kalabilir, yalnız alanı göndermeyen eski worker için yedek
  // Bu tarayıcıdan verilen ve henüz süren „Başlat“ da çalışıyor sayılır
  const isRunning = (a: Account) =>
    (String(a.id) === selected && connecting) || (a.bot_running ?? (String(a.id) === selected && liveRunning));
  const chosen = accounts.filter((a) => picked.includes(String(a.id)));
  const ask = (kind: Action, targets: Account[]) => {
    useRunStore.setState({ errors: [] });
    setPending({ kind, targets, running: targets.filter(isRunning).map((a) => String(a.id)) });
  };

  const run = async ({ kind, targets, running }: Pending) => {
    useRunStore.setState({ busy: true });
    const failed: string[] = [];
    for (const account of targets) {
      const id = String(account.id);
      const name = account.account_name;
      if (running.includes(id)) {
        const message = await stopBot(id);
        if (message) {
          failed.push(t('acc.error.stop', { name, message }));
          continue;
        }
      }
      // Bölüm bu arada kapatıldıysa ya da bir form zaten açıksa form açılmaz (açık formun hedefi değişmez)
      if (kind === 'edit' && useSettingsDialogStore.getState().open && !useAccountFormStore.getState().mode) openForm('edit', id);
      if (kind !== 'delete') continue;
      try {
        await deleteAccount(id);
      } catch (e) {
        failed.push(t('acc.error.delete', { name, message: await getApiErrorMessage(e, '') }));
      }
    }
    if (kind === 'delete') {
      setPicked([]);
      // Silinen hesapta kalma: kalan ilk hesabı seç (yoksa seçimi temizle)
      const store = useAccountStore.getState();
      if (store.selectedAccount && !store.accounts.some((a) => String(a.id) === store.selectedAccount)) {
        selectAccount(store.accounts.length > 0 ? String(store.accounts[0].id) : null);
      }
    }
    await refresh();
    useRunStore.setState({ busy: false, errors: failed });
  };

  const runningTargets = pending?.targets.filter((a) => pending.running.includes(String(a.id))) ?? [];
  const many = (pending?.targets.length ?? 0) > 1;

  const texts = () => {
    if (pending?.kind === 'stop') {
      return { title: t('acc.confirm.stop.title'), warn: null, info: t('acc.confirm.stop.info'), label: t('acc.stop'), hint: t('acc.confirm.stop.hint') };
    }
    if (pending?.kind === 'edit') {
      return { title: t('acc.confirm.edit.title'), warn: t('acc.confirm.edit.warn'), info: t('acc.confirm.edit.info'), label: t('acc.confirm.edit.label'), hint: t('acc.confirm.edit.hint') };
    }
    const running = runningTargets.length > 0;
    let title = t(running ? 'acc.confirm.delete.title.running' : 'acc.confirm.delete.title');
    if (many) title = t('acc.confirm.delete.title.many', { n: pending?.targets.length ?? 0 });
    let warn: string | null = running ? t('acc.confirm.delete.warn.one') : null;
    if (running && many) warn = t('acc.confirm.delete.warn.many', { names: runningTargets.map((a) => a.account_name).join(', ') });
    return {
      title,
      warn,
      info: t(running ? 'acc.confirm.delete.info.running' : 'acc.confirm.delete.info'),
      label: running ? t('acc.confirm.delete.label.running') : t('account.action.delete'),
      hint: t('acc.confirm.delete.hint'),
    };
  };
  const confirm = texts();

  return (
    <div className="mt-4 space-y-3 pb-4" data-testid="settings-accounts">
      {loadFailed && <Alert tone="danger" title={t('acc.error.load')} />}
      {errors.map((message) => (
        <Alert key={message} tone="danger">{message}</Alert>
      ))}

      <div className="flex min-h-11 flex-wrap items-center gap-3 px-4" data-testid="row-accounts">
        {accounts.length > 0 && (
          <Checkbox
            checked={chosen.length === accounts.length}
            onChange={() => setPicked(chosen.length === accounts.length ? [] : accounts.map((a) => String(a.id)))}
            disabled={busy}
            label={chosen.length > 0 ? t('acc.selected', { n: chosen.length }) : t('acc.selectAll', { n: accounts.length })}
            hint={t('acc.selectAll.hint')}
          />
        )}
        <div className="ml-auto flex items-center gap-2">
          {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />}
          {chosen.length > 0 && (
            <Button variant="outline" className="border-danger/60 text-danger" disabled={busy} hint={t('acc.deleteSelected.hint')} onClick={() => ask('delete', chosen)}>
              <Trash2 size={14} />
              {t('acc.deleteSelected', { n: chosen.length })}
            </Button>
          )}
          <Button variant="primary" disabled={busy} hint={t('account.action.add.hint')} onClick={() => openForm('add')}>
            <Plus size={14} />
            {t('account.action.new')}
          </Button>
        </div>
      </div>

      {accounts.length > 0 ? (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {accounts.map((account) => {
            const id = String(account.id);
            const running = isRunning(account);
            return (
              <AccountRow
                key={id}
                account={account}
                current={id === selected}
                running={running}
                checked={picked.includes(id)}
                busy={busy}
                onCheck={() => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))}
                onAsk={(kind) => ask(kind, [account])}
                onEdit={() => (running ? ask('edit', [account]) : openForm('edit', id))}
              />
            );
          })}
        </ul>
      ) : (
        !loadFailed && <p className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">{t(loaded ? 'acc.empty' : 'acc.loading')}</p>
      )}
      <p className="px-1 text-[13px] text-muted-foreground">{t('acc.note')}</p>

      <ConfirmModal
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return;
          // Soru hemen kapanır; ilerleme ve hatalar listede görünür
          void run(pending);
        }}
        title={confirm.title}
        message={pending?.targets.map((a) => `${a.account_name} (${a.id}, ${a.env_type})`).join(', ') ?? ''}
        infoText={confirm.info}
        confirmLabel={confirm.label}
        confirmHint={confirm.hint}
        variant={pending?.kind === 'delete' ? 'danger' : 'warning'}
      >
        {confirm.warn && (
          <p className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm font-semibold" data-testid="account-confirm-warn">
            {confirm.warn}
          </p>
        )}
      </ConfirmModal>
    </div>
  );
}
