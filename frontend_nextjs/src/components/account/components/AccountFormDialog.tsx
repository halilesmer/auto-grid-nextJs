'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { claimEscape } from '@/components/ui/modal';
import { Tooltip } from '@/components/ui/tooltip';
import { WindowControlsProvider, WindowGrip, useMovableWindow } from '@/components/ui/window-move';
import { useT } from '@/i18n';
import type { AccountFormDialogProps } from '../types';

export function AccountFormDialog({
  open,
  onClose,
  title,
  children,
}: AccountFormDialogProps) {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const move = useMovableWindow({ elRef: dialogRef, windowId: 'account-form', kind: 'window', active: open });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open) {
      dialog?.showModal();
    } else {
      dialog?.close();
    }
    return () => {
      dialog?.close();
    };
  }, [open]);

  const handleClose = (e: React.MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key === 'Escape') {
      // Tarayıcının kendi kapatmasını engelle: kapatıp kapatmamaya onClose karar verir
      e.preventDefault();
      // Alttaki pencere (Ayarlar) aynı Escape ile kapanmasın; içteki soru penceresi varsa Escape ona kalır
      if (!dialogRef.current?.querySelector('[role="dialog"][aria-modal="true"]')) claimEscape(e);
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      // Alttaki pencerenin Tab tuzağı bu formu „üstte başka pencere“ olarak tanır
      // Yalnız açıkken: kapalı <dialog> da sayfada durur, rol sayfanın „pencere açık“ denetimlerini yanıltır
      role={open ? 'dialog' : undefined}
      aria-modal={open ? true : undefined}
      {...move.handlers}
      style={move.style}
      className="m-auto cursor-grab w-[calc(100%-2rem)] max-w-2xl rounded-xl border border-border bg-popover p-0 text-popover-foreground shadow-2xl shadow-black/15 dark:shadow-black/60 backdrop:bg-overlay"
      onClose={handleClose}
      onKeyDown={handleKeyDown}
    >
      <WindowControlsProvider value={move.controls}>
      <div data-window-header className="flex items-center justify-between border-b border-border px-6 py-4">
        <div className="flex items-center gap-2">
          <WindowGrip className="-ml-2" />
          <h3 className="text-base font-semibold tracking-tight">{title}</h3>
        </div>
        <Tooltip content={t('account.dialog.close.hint')}>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label={t('account.dialog.close')}
          >
            <X size={16} />
          </button>
        </Tooltip>
      </div>
      <div className="p-6">{children}</div>
      </WindowControlsProvider>
    </dialog>
  );
}
