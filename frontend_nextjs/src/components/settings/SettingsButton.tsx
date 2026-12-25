'use client';

import { Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';

/** Üst menüdeki dişli: kapsamlı ayar penceresini açar (plan 1114-A4). */
export default function SettingsButton({ inline = false }: { /** Telefon (UI-39): Zeile mit Text im App-Menü */ inline?: boolean } = {}) {
  const t = useT();
  const show = useSettingsDialogStore((s) => s.show);
  return (
    <Button
      variant="outline"
      size={inline ? 'md' : 'icon-sm'}
      className={inline ? 'h-11 w-full justify-start gap-2' : undefined}
      aria-label={t('sdlg.open')}
      hint={t('sdlg.open.hint')}
      data-testid="settings-open"
      onClick={() => show()}
    >
      <Settings size={16} />
      {inline && t('sdlg.open')}
    </Button>
  );
}
