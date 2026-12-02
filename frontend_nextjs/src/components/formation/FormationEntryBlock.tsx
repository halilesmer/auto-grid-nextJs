'use client';

import { LineStyleControls } from '@/components/chart-workspace/LineStyleControls';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip } from '@/components/ui/tooltip';
import { useT, type MessageKey } from '@/i18n';
import { MARK_OPTIONS } from '@/lib/formation/entryOptions';
import type { FormationLineRole } from '@/lib/formation/lineStyle';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { EntryOptionRows } from './EntryOptionControls';
import { lineRoleLabel } from './FormationLineMenu';
import { useResetConfirm } from '@/components/ResetConfirm';

/**
 * Grafik ayarlarında „Giriş ve D oku“ bloğu (D oku 1201-A1.8): bütün seçenekler, çizgi tablosunun yanında. Menüyle aynı liste (`entryOptions.ts`).
 * Der Dialog hat die Prefs mit `beginPreview` gesichert: Abbrechen stellt sie wieder her.
 */
const ROLE_LABEL: Partial<Record<FormationLineRole, MessageKey>> = { stop: 'formation.entry.stopColor', takeProfit: 'formation.entry.targetColor' };
const roleLabel = (role: FormationLineRole): MessageKey => ROLE_LABEL[role] ?? lineRoleLabel(role);

export function FormationEntryBlock() {
  const t = useT();
  const style = useAnalysisPrefsStore(s => s.formationStyle);
  const setStyle = useAnalysisPrefsStore(s => s.setFormationStyle);
  const resetAll = useAnalysisPrefsStore(s => s.resetEntrySettings);
  const { confirmReset, resetDialog } = useResetConfirm();
  const group = (id: 'entry' | 'status' | 'distance' | 'ring' | 'open', roles: FormationLineRole[], keys: (keyof typeof MARK_OPTIONS)[]) => (
    <div key={id} data-testid="entry-group" data-group={id} className="min-w-0 rounded-lg border border-border p-3">
      <Tooltip content={t(`formation.entry.group.${id}.hint` as MessageKey)}>
        <h5 tabIndex={0} className="mb-2 cursor-help text-sm font-medium text-foreground">{t(id === 'open' ? 'formation.entry.group.open' : (`formation.entry.group.${id}` as MessageKey))}</h5>
      </Tooltip>
      <div className="grid gap-2">
        {roles.map(role => (
          <div key={role} data-testid="entry-role" data-role={role} className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{t(roleLabel(role))}</span>
              <Checkbox label={t('formation.line.table.visible')} hint={t('formation.line.table.visible.hint')} checked={style[role].visible} onChange={visible => setStyle(role, { visible })} />
            </div>
            <LineStyleControls layout="inline" spec={style[role]} onChange={patch => setStyle(role, patch)} auto="theme" />
          </div>
        ))}
        {keys.map(k => <EntryOptionRows key={k} keys={MARK_OPTIONS[k]} variant="block" />)}
      </div>
    </div>
  );
  return (
    <section aria-label={t('formation.entry.block')} data-testid="entry-block" className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Tooltip content={t('formation.entry.block.hint')}><h4 tabIndex={0} className="cursor-help text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('formation.entry.block')}</h4></Tooltip>
        <Button size="sm" variant="ghost" hint={t('formation.entry.reset.hint')} onClick={() => confirmReset('entry', 'later', () => resetAll())}>{t('formation.entry.reset')}</Button>
      </div>
      <div className="grid gap-2">
        {group('entry', ['entry'], ['entry'])}
        {group('status', [], ['status'])}
        {group('distance', ['distance'], ['distance'])}
        {group('ring', [], ['ring'])}
        {group('open', ['stop', 'takeProfit'], ['stops'])}
      </div>
      {resetDialog}
    </section>
  );
}
