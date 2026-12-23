'use client';

import { lineControlTexts, LineStyleControls } from '@/components/chart-workspace/LineStyleControls';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip } from '@/components/ui/tooltip';
import { useT, type MessageKey } from '@/i18n';
import { Highlight, SearchItem, useSettingsSearch } from '@/components/chart-workspace/SettingsSearch';
import { matchesSearch } from '@/lib/chart-workspace/settingsSearch';
import { ENTRY_CHOICES, MARK_OPTIONS } from '@/lib/formation/entryOptions';
import type { FormationLineRole } from '@/lib/formation/lineStyle';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { EntryOptionRows, optionName } from './EntryOptionControls';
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
  const { query, filter } = useSettingsSearch();
  const wholeBlock = matchesSearch(filter, t('formation.entry.block'));
  const optionTexts = (key: keyof typeof ENTRY_CHOICES) => [
    t(`formation.entry.${optionName(key)}` as MessageKey),
    ...((ENTRY_CHOICES[key] ?? []) as readonly string[]).map(c => t(`formation.entry.${optionName(key)}.${c}` as MessageKey)),
  ];
  const group = (id: 'entry' | 'status' | 'distance' | 'ring' | 'open', roles: FormationLineRole[], keys: (keyof typeof MARK_OPTIONS)[]) => {
    const title = t(`formation.entry.group.${id}` as MessageKey);
    const whole = wholeBlock || matchesSearch(filter, title);
    const shownRoles = roles.filter(role => whole || matchesSearch(filter, t(roleLabel(role)), ...lineControlTexts(t)));
    const options = keys.flatMap(k => MARK_OPTIONS[k]).filter(key => whole || matchesSearch(filter, ...optionTexts(key)));
    if (!shownRoles.length && !options.length) return null;
    return (
      <div key={id} data-testid="entry-group" data-group={id} className="min-w-0 rounded-lg border border-border p-3">
        <Tooltip content={t(`formation.entry.group.${id}.hint` as MessageKey)}>
          <h5 tabIndex={0} className="mb-2 cursor-help text-sm font-medium text-foreground"><Highlight text={title} /></h5>
        </Tooltip>
        <div className="grid gap-2">
          {shownRoles.map(role => (
            <SearchItem key={role} id={`entry-${role}`} name={t(roleLabel(role))}>
              <div data-testid="entry-role" data-role={role} className="grid gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground"><Highlight text={t(roleLabel(role))} /></span>
                  <Checkbox label={t('formation.line.table.visible')} hint={t('formation.line.table.visible.hint')} checked={style[role].visible} onChange={visible => setStyle(role, { visible })} />
                </div>
                <LineStyleControls layout="inline" spec={style[role]} onChange={patch => setStyle(role, patch)} auto="theme" />
              </div>
            </SearchItem>
          ))}
          {options.map(key => (
            <SearchItem key={key} id={`entry-${key}`} name={optionTexts(key)[0]}>
              <EntryOptionRows keys={[key]} variant="block" />
            </SearchItem>
          ))}
        </div>
      </div>
    );
  };
  const groups = [
    group('entry', ['entry'], ['entry']),
    group('status', [], ['status']),
    group('distance', ['distance'], ['distance']),
    group('ring', [], ['ring']),
    group('open', ['stop', 'takeProfit'], ['stops']),
  ];
  if (!groups.some(Boolean)) return null;
  return (
    <section aria-label={t('formation.entry.block')} data-testid="entry-block" className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Tooltip content={t('formation.entry.block.hint')}><h4 tabIndex={0} className="cursor-help text-xs font-medium uppercase tracking-wide text-muted-foreground"><Highlight text={t('formation.entry.block')} /></h4></Tooltip>
        {!query && <Button size="sm" variant="ghost" hint={t('formation.entry.reset.hint')} onClick={() => confirmReset('entry', 'later', () => resetAll())}>{t('formation.entry.reset')}</Button>}
      </div>
      <div className="grid gap-2">{groups}</div>
      {resetDialog}
    </section>
  );
}
