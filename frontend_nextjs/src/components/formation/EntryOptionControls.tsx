'use client';

import { Highlight } from '@/components/chart-workspace/SettingsSearch';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ContextMenuItem, ContextMenuLabel } from '@/components/ui/context-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { useT, type MessageKey } from '@/i18n';
import { ENTRY_CHOICES } from '@/lib/formation/entryOptions';
import type { EntrySettings } from '@/lib/formation/entrySettings';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';

/** i18n-Name der Option: `entryWhen` heißt `formation.entry.when` */
export const optionName = (key: keyof EntrySettings): string => (key === 'entryWhen' ? 'when' : key);
const label = (key: keyof EntrySettings) => `formation.entry.${optionName(key)}` as MessageKey;
const hintOf = (key: keyof EntrySettings) => `formation.entry.${optionName(key)}.hint` as MessageKey;
const choiceLabel = (key: keyof EntrySettings, choice: string) => `formation.entry.${optionName(key)}.${choice}` as MessageKey;

/** Seçeneklerin satırları: `menu` işaret menüsünde (ContextMenuItem), `block` ayar bloğunda (onay kutusu ve düğmeler) */
export function EntryOptionRows({ keys, variant }: { keys: (keyof EntrySettings)[]; variant: 'menu' | 'block' }) {
  const t = useT();
  const settings = useAnalysisPrefsStore(s => s.entrySettings);
  const set = useAnalysisPrefsStore(s => s.setEntrySettings);
  return (
    <>
      {keys.map(key => {
        const choices = ENTRY_CHOICES[key] as readonly string[] | undefined;
        const value = settings[key];
        if (!choices) {
          const on = value as boolean;
          return variant === 'menu' ? (
            <ContextMenuItem key={key} checked={on} keepOpen hint={t(hintOf(key))} onSelect={() => set({ [key]: !on })}>{t(label(key))}</ContextMenuItem>
          ) : (
            <Checkbox key={key} label={<Highlight text={t(label(key))} />} hint={t(hintOf(key))} checked={on} onChange={checked => set({ [key]: checked })} />
          );
        }
        return variant === 'menu' ? (
          <div key={key} role="group" aria-label={t(label(key))}>
            <ContextMenuLabel>{t(label(key))}</ContextMenuLabel>
            {choices.map(c => (
              <ContextMenuItem key={c} checked={value === c} radio keepOpen hint={t(hintOf(key))} onSelect={() => set({ [key]: c })}>{t(choiceLabel(key, c))}</ContextMenuItem>
            ))}
          </div>
        ) : (
          <div key={key} role="group" aria-label={t(label(key))} className="flex flex-col gap-1">
            <Tooltip content={t(hintOf(key))}><span tabIndex={0} className="cursor-help text-xs text-muted-foreground"><Highlight text={t(label(key))} /></span></Tooltip>
            <div className="flex flex-wrap gap-1.5">
              {choices.map(c => (
                <Button key={c} size="sm" variant={value === c ? 'primary' : 'outline'} aria-pressed={value === c} hint={t(hintOf(key))} onClick={() => set({ [key]: c })}><span><Highlight text={t(choiceLabel(key, c))} /></span></Button>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}
