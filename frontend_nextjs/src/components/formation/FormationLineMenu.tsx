'use client';

import { useCallback, useState } from 'react';
import { ContextMenu, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator } from '@/components/ui/context-menu';
import { LineStyleControls } from '@/components/chart-workspace/LineStyleControls';
import { useT, type MessageKey } from '@/i18n';
import { requestChartSettings } from '@/lib/chart-workspace/settingsRequest';
import type { FormationLineRole } from '@/lib/formation/lineStyle';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { MARK_OPTIONS, MARK_ROLES, type EntryMark } from '@/lib/formation/entryOptions';
import { EntryOptionRows } from './EntryOptionControls';
import { FormationLinesItem, FormationLinesPage, linesTitle, type LineScope } from './FormationLinePicker';
import { useResetConfirm } from '@/components/ResetConfirm';

export const lineRoleLabel = (role: FormationLineRole): MessageKey => `formation.line.role.${role}`;

/** Menü einer Formationslinie (Plan 1105-A7, S2): Stil der Rolle ändern, ausblenden, zurücksetzen, Tabelle öffnen. Änderungen wirken sofort. */
export function FormationLineMenu({ x, y, role, lines, onClose }: { x: number; y: number; /** Gewählte Formation: Seite „Formasyon çizgileri“ (1230-A1.2) */ lines?: LineScope; role: FormationLineRole; onClose: () => void }) {
  const t = useT();
  const spec = useAnalysisPrefsStore(s => s.formationStyle[role]);
  const set = useAnalysisPrefsStore(s => s.setFormationStyle);
  const reset = useAnalysisPrefsStore(s => s.resetFormationStyle);
  const patch = useCallback((p: Parameters<typeof set>[1]) => set(role, p), [set, role]);
  const title = t('formation.line.menu', { role: t(lineRoleLabel(role)) });
  const [page, setPage] = useState<'main' | 'lines'>('main');
  const menuTitle = lines && page === 'lines' ? linesTitle(t, lines.form) : title;
  const { confirmReset, resetDialog, asking } = useResetConfirm(onClose);
  return (
    <>
    {!asking && <ContextMenu x={x} y={y} label={menuTitle} handle={menuTitle} onClose={onClose} data-testid="line-menu">
      {lines && page === 'lines' ? <FormationLinesPage lines={lines} onBack={() => setPage('main')} /> : <>
      <LineStyleControls spec={spec} onChange={patch} auto={role === 'trendUp' || role === 'trendDown' ? 'candle' : 'theme'} />
      <ContextMenuSeparator />
      {lines && <><FormationLinesItem lines={lines} onOpen={() => setPage('lines')} /><ContextMenuSeparator /></>}
      <ContextMenuItem hint={t('formation.line.hide.hint')} onSelect={() => patch({ visible: false })}>{t('formation.line.hide')}</ContextMenuItem>
      <ContextMenuItem hint={t('formation.line.reset.hint')} keepOpen onSelect={() => confirmReset('line', 'now', () => reset(role))}>{t('formation.line.reset')}</ContextMenuItem>
      <ContextMenuItem hint={t('formation.line.all.hint')} onSelect={() => requestChartSettings('overlays')}>{t('formation.line.all')}</ContextMenuItem>
      </>}
    </ContextMenu>}
    {resetDialog}
    </>
  );
}

/** Menü eines Giriş- oder D-oku-İşareti (D oku 1201-A1.8): dieselbe Menü-Bauweise wie die Linienmenüs, dazu die Schalter der Marke */
export function FormationEntryMenu({ x, y, mark, lines, onClose, onRestoreTag, tagMoved = true }: { x: number; y: number; lines?: LineScope; mark: EntryMark; onClose: () => void; /** 1216-A6.3: nur beim Durum etiketi */ onRestoreTag?: () => void; /** Die Karte steht nicht an der Vorgabestelle; sonst ist der Eintrag nicht wählbar */ tagMoved?: boolean }) {
  const t = useT();
  const style = useAnalysisPrefsStore(s => s.formationStyle);
  const setStyle = useAnalysisPrefsStore(s => s.setFormationStyle);
  const setEntry = useAnalysisPrefsStore(s => s.setEntrySettings);
  const reset = useAnalysisPrefsStore(s => s.resetEntrySettings);
  const roles = MARK_ROLES[mark];
  const title = t(`formation.entry.mark.${mark}` as MessageKey);
  const [page, setPage] = useState<'main' | 'lines'>('main');
  const menuTitle = lines && page === 'lines' ? linesTitle(t, lines.form) : title;
  const canHide = roles.length > 0 || mark === 'status';
  const hide = () => { for (const r of roles) setStyle(r, { visible: false }); if (mark === 'status') setEntry({ status: 'none' }); };
  const { confirmReset, resetDialog, asking } = useResetConfirm(onClose);
  return (
    <>
    {!asking && <ContextMenu x={x} y={y} label={menuTitle} handle={menuTitle} onClose={onClose} data-testid="line-menu">
      {lines && page === 'lines' ? <FormationLinesPage lines={lines} onBack={() => setPage('main')} /> : <>
      {roles.map(r => (
        <div key={r}>
          {roles.length > 1 && <ContextMenuLabel>{t(r === 'stop' ? 'formation.entry.stopColor' : 'formation.entry.targetColor')}</ContextMenuLabel>}
          <LineStyleControls spec={style[r]} onChange={p => setStyle(r, p)} auto="theme" />
        </div>
      ))}
      <ContextMenuSeparator />
      <EntryOptionRows keys={MARK_OPTIONS[mark]} variant="menu" />
      <ContextMenuSeparator />
      {lines && <><FormationLinesItem lines={lines} onOpen={() => setPage('lines')} /><ContextMenuSeparator /></>}
      {mark === 'status' && onRestoreTag && <ContextMenuItem hint={t(tagMoved ? 'formation.tag.restore.hint' : 'formation.tag.restore.disabled.hint')} disabled={!tagMoved} onSelect={onRestoreTag}>{t('formation.tag.restore')}</ContextMenuItem>}
      {canHide && <ContextMenuItem hint={t('formation.entry.hide.hint')} onSelect={hide}>{t('formation.entry.hide')}</ContextMenuItem>}
      <ContextMenuItem hint={t('formation.entry.reset.mark.hint')} keepOpen onSelect={() => confirmReset('entryMark', 'now', () => reset(MARK_OPTIONS[mark], roles))}>{t('formation.entry.reset.mark')}</ContextMenuItem>
      <ContextMenuItem hint={t('formation.entry.all.hint')} onSelect={() => requestChartSettings('overlays')}>{t('formation.entry.all')}</ContextMenuItem>
      </>}
    </ContextMenu>}
    {resetDialog}
    </>
  );
}
