'use client';

import { useEffect, useRef } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';

import { PANEL_HEAD } from '@/components/chart-page/panelHead';
import { Button } from '@/components/ui/button';
import { DropdownMenu, useDropdownClose } from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { WindowGrip } from '@/components/ui/window-move';
import { useFormationAlarm } from '@/hooks/useFormationAlarm';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { useAlarmMenuStore } from '@/store/useAlarmMenuStore';
import { isOpenRequestFresh } from '@/store/useSettingsDialogStore';
import { AlarmHistory, AlarmRestNote, AlarmSettings, AlarmStatus, AlarmSwitch, takeOpenRequest, useAlarmState, useScrollbarReveal, type Alarm } from './FormationAlarmMenu';

/**
 * Glocke in der rechten Leiste von /chart (UI-45, 0102-A1): über „Favoriten“, mit demselben Punkt wie in der App-Leiste. In einem
 * Vergangenheits-Stand ist sie gesperrt. „Alarm tablosunu aç“ (FRM-89) öffnet das Panel, darin nimmt die Taste der Einstellungen die Bitte an.
 */
export function AlarmRailButton({ accountId, pastView, open, onOpen, onClose }: { accountId: string; pastView: boolean; open: boolean; onOpen: () => void; onClose: () => void }) {
  const t = useT();
  const alarm = useFormationAlarm(accountId);
  const { active, icon } = useAlarmState(alarm);
  const requestedAt = useAlarmMenuStore((s) => s.requestedAt);
  const openRef = useRef(onOpen);
  useEffect(() => { openRef.current = onOpen; });
  useEffect(() => {
    if (requestedAt !== null && !pastView && !open && isOpenRequestFresh(requestedAt)) openRef.current();
  }, [requestedAt, pastView, open]);
  const pressed = open && !pastView;
  return (
    <Tooltip content={t(pastView ? 'formation.alarm.menu.past.hint' : 'formation.alarm.panel.hint')} role="presentation">
      <button
        type="button"
        aria-pressed={pressed}
        aria-expanded={pressed}
        aria-label={t('formation.alarm.panel')}
        disabled={pastView}
        data-testid="formation-alarm"
        data-place="rail"
        data-enabled={String(active)}
        data-keep=""
        onClick={() => (pressed ? onClose() : onOpen())}
        className={cn('inline-flex size-8 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40', pressed ? 'bg-accent text-primary' : 'text-muted-foreground hover:text-foreground')}
      >
        {icon}
      </button>
    </Tooltip>
  );
}

/** Das große Alarmfenster ohne Reiter: nur die Einstellungen, der Verlauf steht im Panel daneben */
function AlarmWindow({ alarm }: { alarm: Alarm }) {
  const t = useT();
  const close = useDropdownClose();
  const state = useAlarmState(alarm);
  const revealScrollbar = useScrollbarReveal();
  return (
    <div className={cn('flex flex-col gap-3 p-3', state.rest === null && 'lg:h-[min(720px,calc(100dvh-11rem))]')} data-testid="formation-alarm-panel" onScrollCapture={revealScrollbar}>
      <div className="flex flex-col gap-0.5">
        <div data-window-header className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1">
            <WindowGrip className="-ml-1" hint={t('formation.alarm.move.hint')} />
            <span className="text-sm font-semibold">{t('formation.alarm.menu')}</span>
          </span>
          <span className="flex items-center gap-2">
            <AlarmSwitch alarm={alarm} id="formation-alarm-window-active" />
            <Button size="icon-xs" variant="ghost" className="rounded-md" hint={t('formation.alarm.window.close.hint')} aria-label={t('formation.alarm.window.close')} data-testid="formation-alarm-window-close" onClick={close}>
              <X size={14} aria-hidden="true" />
            </Button>
          </span>
        </div>
        <AlarmStatus state={state} />
      </div>
      {state.rest !== null ? <AlarmRestNote rest={state.rest} /> : <AlarmSettings alarm={alarm} />}
    </div>
  );
}

/**
 * Panel „Bildirimler“ neben der Leiste (UI-45): Schalter, Stand und Verlauf; die Regler-Taste öffnet das Alarmfenster. Solange das
 * Fenster offen ist, liegt das Panel über der Chart-Ebene (`z-[70]` in ChartPage), sonst stünde das Fenster dahinter.
 */
export function AlarmRailPanel({ accountId, onClose, onOpenEntry }: { accountId: string; onClose: () => void; onOpenEntry: () => void }) {
  const t = useT();
  const alarm = useFormationAlarm(accountId);
  const state = useAlarmState(alarm);
  const requestedAt = useAlarmMenuStore((s) => s.requestedAt);
  const revealScrollbar = useScrollbarReveal();
  return (
    <div className="absolute inset-y-0 right-10 z-[60] flex w-72 flex-col border-l border-border bg-background has-[[role=dialog]]:z-[75]" data-testid="formation-alarm-side" onScrollCapture={revealScrollbar}>
      <div className={PANEL_HEAD}>
        <strong className="flex-1 py-1.5 text-xs">{t('formation.alarm.panel')}</strong>
        <DropdownMenu
          label={t('formation.alarm.settings.open')}
          panelLabel={t('formation.alarm.menu')}
          hint={t('formation.alarm.settings.open.hint')}
          icon={<SlidersHorizontal size={14} aria-hidden="true" />}
          variant="ghost"
          size="icon-xs"
          panelClassName="w-[970px] max-w-[calc(100vw-1rem)]"
          // Own place: its button is not the bell of the app bar, a shift remembered there does not fit here
          movableId="formation-alarm-rail"
          openRequest={{ at: requestedAt, accept: takeOpenRequest }}
          triggerProps={{ className: 'rounded-md', 'data-testid': 'formation-alarm-settings-open', 'data-keep': '' }}
        >
          <AlarmWindow alarm={alarm} />
        </DropdownMenu>
        <Button size="icon-xs" variant="ghost" className="rounded-md" hint={t('formation.alarm.panel.close.hint')} aria-label={t('formation.alarm.panel.close')} data-testid="formation-alarm-side-close" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        <div className="flex flex-col gap-1">
          <AlarmSwitch alarm={alarm} />
          <AlarmStatus state={state} />
        </div>
        {state.rest !== null ? <AlarmRestNote rest={state.rest} /> : <AlarmHistory alarm={alarm} onOpen={onOpenEntry} />}
      </div>
    </div>
  );
}
