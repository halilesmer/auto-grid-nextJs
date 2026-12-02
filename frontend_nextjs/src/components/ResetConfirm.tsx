'use client';

import { useState, type ReactNode } from 'react';
import ConfirmModal from '@/components/ConfirmModal';
import { useT, type MessageKey } from '@/i18n';

/**
 * „Varsayılana dön“ her zaman önce sorar (plan 1201-A2.10). Mevcut `ConfirmModal` kullanılır; ana düğme turuncu (primary).
 * `later`: değişiklik pencerenin Tamam/İptal'ine bağlıdır (Tamam kaydeder, İptal geri alır). `now`: hemen uygulanır.
 */
export type ResetWhat = 'appearance' | 'toolbar' | 'trendLine' | 'trendSettings' | 'line' | 'lineAll' | 'entry' | 'entryMark' | 'indicator' | 'fib' | 'preset';
export type ResetWhen = 'later' | 'now';

const MESSAGES: Record<ResetWhat, MessageKey> = {
  appearance: 'reset.confirm.msg.appearance',
  toolbar: 'reset.confirm.msg.toolbar',
  trendLine: 'reset.confirm.msg.trendLine',
  trendSettings: 'reset.confirm.msg.trendSettings',
  line: 'reset.confirm.msg.line',
  lineAll: 'reset.confirm.msg.lineAll',
  entry: 'reset.confirm.msg.entry',
  entryMark: 'reset.confirm.msg.entryMark',
  indicator: 'reset.confirm.msg.indicator',
  fib: 'reset.confirm.msg.fib',
  preset: 'reset.confirm.msg.preset',
};

export type ConfirmResetFn = (what: ResetWhat, when: ResetWhen, run: () => void) => void;

interface Pending { what: ResetWhat; when: ResetWhen; run: () => void }

/** `onDone`: soru kapanınca (Vazgeç ya da onay) çağrılır; bağlam menüleri bununla kapanır. `confirmReset(...)` soruyu açar; `resetDialog` bileşenin çıktısına konur (menü kapandıktan sonra da yaşayan bir üst öğeye). */
export function useResetConfirm(onDone?: () => void): { confirmReset: ConfirmResetFn; resetDialog: ReactNode; asking: boolean } {
  const t = useT();
  const [pending, setPending] = useState<Pending | null>(null);
  const resetDialog = pending && (
    <ConfirmModal
      open
      variant="info"
      title={t('reset.confirm.title')}
      message={t(MESSAGES[pending.what])}
      infoText={t(pending.when === 'later' ? 'reset.confirm.later' : 'reset.confirm.now')}
      confirmLabel={t('reset.confirm.ok')}
      confirmHint={t('reset.confirm.ok.hint')}
      cancelLabel={t('reset.confirm.cancel')}
      onClose={() => { setPending(null); onDone?.(); }}
      onConfirm={pending.run}
    />
  );
  return { confirmReset: (what, when, run) => setPending({ what, when, run }), resetDialog, asking: pending !== null };
}
