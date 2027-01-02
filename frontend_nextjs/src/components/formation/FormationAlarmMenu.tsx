'use client';

import { useRef, useState, type UIEvent } from 'react';
import { Bell, BellOff, TrendingDown, TrendingUp } from 'lucide-react';
import { WindowGrip } from '@/components/ui/window-move';
import { AlarmMatrix } from '@/components/formation/AlarmMatrix';
import AnimatedTabs from '@/components/ui/animated-tabs';
import { Button } from '@/components/ui/button';
import { useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { PHONE_BUTTON, PhoneFace } from '@/components/chart-page/phone/PhoneButton';
import { DropdownMenu, useDropdownClose } from '@/components/ui/dropdown-menu';
import { NotInSheet } from '@/components/ui/phone-sheet';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import type { useFormationAlarm } from '@/hooks/useFormationAlarm';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { eventName } from '@/lib/formation/alarm';
import { HISTORY_LIMIT, type HistoryEntry } from '@/lib/formation/alarmHistory';
import { ruleHasNoSize } from '@/lib/formation/params';
import { SCAN_FORMATIONS } from '@/lib/formation/scan';
import { useAlarmMenuStore } from '@/store/useAlarmMenuStore';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { isOpenRequestFresh } from '@/store/useSettingsDialogStore';
import { legSummary } from '@/lib/formation/trdPath';
import { cn } from '@/lib/utils';

/** Farbe des Stufen-Etiketts im Verlauf: Stop rot (FRM-85), gültig und die Ziele eigener Handel (FRM-86) grün, sonst gelb */
const EVENT_LOOK: Record<ReturnType<typeof eventName>, string> = {
  stop: 'border-danger/40 bg-danger/10 text-danger',
  myStop: 'border-danger/40 bg-danger/10 text-danger',
  myTp1: 'border-success/40 bg-success/10 text-success',
  myTp2: 'border-success/40 bg-success/10 text-success',
  valid: 'border-success/40 bg-success/10 text-success',
  both: 'border-success/40 bg-success/10 text-success',
  target: 'border-warning/40 bg-warning/10 text-warning',
  watch: 'border-warning/40 bg-warning/10 text-warning',
};

export type Alarm = ReturnType<typeof useFormationAlarm>;

const REST_STATUS = { none: 'formation.alarm.status.rest.none', gone: 'formation.alarm.status.rest.gone', checking: 'formation.alarm.status.checking' } as const satisfies Record<string, MessageKey>;
const RULE_LABEL = { welle: 'formation.alarm.trend.rule.welle', geruest: 'formation.alarm.trend.rule.geruest', filter: 'formation.alarm.trend.rule.filter', welle382: 'formation.alarm.trend.rule.welle382' } as const satisfies Record<string, MessageKey>;
const REST_NOTE = { none: 'formation.alarm.rest.none.note', gone: 'formation.alarm.rest.gone.note', checking: 'formation.alarm.checking.note' } as const satisfies Record<string, MessageKey>;

/** Nur lesende Zeile mit den Trend-Einstellungen des Charts; geändert werden sie über den Reiter „Ayarlar“ bzw. das Zahnrad im Chart (1207-A1: eigener Knopf entfernt) */
function TrendRow() {
  const t = useT();
  const fmt = useFormat();
  const trend = useAnalysisPrefsStore((s) => s.trend);
  const rule = trend.rule === 'groesse' ? t('cw.trend.minSize') : t(RULE_LABEL[trend.rule]);
  const size = ruleHasNoSize(trend.rule) ? '' : ` · ${fmt.number(trend.minSize, { maximumFractionDigits: 2 })} ATR`;
  const leg = legSummary(trend);
  return (
    <div className="flex flex-col gap-1" data-testid="formation-alarm-trend">
      <span className="min-w-0 text-xs text-muted-foreground" data-testid="formation-alarm-trend-text">
        {t('formation.alarm.trend')}: {rule}
        {size} · {t('formation.alarm.trend.closes', { count: trend.changeCloses })}
        {leg && ` · ${t(`cw.trend.leg.summary.${leg.kind}` as MessageKey, { value: fmt.number(leg.value, { maximumFractionDigits: 3 }) })}`}
      </span>
    </div>
  );
}

/** Gruppenkopf über den Einträgen einer Sammelmeldung: erscheint beim ersten Eintrag eines Durchlaufs */
const startsGroup = (list: readonly HistoryEntry[], i: number) => list[i].batch !== 'single' && (i === 0 || list[i - 1].at !== list[i].at || list[i - 1].batch !== list[i].batch);

function HistoryList({ alarm, onOpen }: { alarm: Alarm; /** nach dem Klick auf eine Meldung (UI-45: die Karte öffnen) */ onOpen?: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const close = useDropdownClose();
  const { history } = alarm;
  const today = new Date().toDateString();
  const when = (at: number) => (new Date(at).toDateString() === today ? fmt.time(at) : fmt.dateTime(at));
  if (history.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground" data-testid="formation-alarm-history-empty">
        <span className="block font-medium text-foreground">{t('formation.alarm.history.empty')}</span>
        {t('formation.alarm.history.empty.note')}
      </p>
    );
  }
  return (
    <ul aria-label={t('formation.alarm.history.list')} className="-mx-3 alarm-scroll flex max-lg:max-h-80 flex-col overflow-y-auto border-y border-border lg:min-h-0 lg:flex-1" data-testid="formation-alarm-history">
      {history.map((entry, i) => {
        const form = t(`formation.form.${entry.form}` as MessageKey);
        const buy = entry.side === 'buy';
        const SideIcon = buy ? TrendingUp : TrendingDown;
        const event = eventName(entry.events);
        return (
          <li key={entry.id} className="border-b border-border last:border-b-0">
            {startsGroup(history, i) && (
              // Die Größe der Gruppe zählt die Einträge, die noch in der Liste stehen
              <div className="flex justify-between gap-2 bg-muted px-3 py-1 text-xs text-muted-foreground tabular-nums" data-testid="formation-alarm-history-group">
                <span className="min-w-0 truncate">{t(entry.batch === 'since' ? 'formation.alarm.history.group.since' : 'formation.alarm.history.group.many', { count: history.filter((x) => x.at === entry.at && x.batch === entry.batch).length })}</span>
                <span className="shrink-0">{when(entry.at)}</span>
              </div>
            )}
            <Tooltip content={t('formation.alarm.history.item.hint', { symbol: entry.symbol, form })} role="presentation" className="w-full min-w-0">
              <button
                type="button"
                data-testid="formation-alarm-history-item"
                data-symbol={entry.symbol}
                onClick={() => {
                  close();
                  alarm.openEntry(entry);
                  onOpen?.();
                }}
                className="grid w-full cursor-pointer grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className="min-w-0 truncate text-sm font-semibold">
                  {entry.symbol} <span className="font-normal text-muted-foreground">· {form}</span>
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{when(entry.at)}</span>
                <span className="col-span-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className={cn('inline-flex h-[18px] items-center rounded-[5px] border px-1.5', EVENT_LOOK[event])}>
                    {t(`formation.alarm.history.event.${event}` as MessageKey)}
                  </span>
                  <span className={cn('inline-flex items-center gap-0.5', buy ? 'text-success' : 'text-danger')}>
                    <SideIcon size={12} aria-hidden="true" />
                    {t(`formation.side.${entry.side}` as MessageKey)}
                  </span>
                  <span className="text-muted-foreground">· {entry.tf}</span>
                </span>
              </button>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}

/** Rollbalken erscheinen beim Scrollen und verschwinden kurz danach (Klasse alarm-scroll) */
export function useScrollbarReveal() {
  const timers = useRef(new WeakMap<Element, ReturnType<typeof setTimeout>>());
  return (e: UIEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (!el.classList.contains('alarm-scroll')) return;
    el.dataset.scrolling = '1';
    clearTimeout(timers.current.get(el));
    timers.current.set(el, setTimeout(() => delete el.dataset.scrolling, 900));
  };
}

/** Stand des Alarms für Glocke, Menü und rechte Leiste: Symbol mit Punkt, Statuszeile und Grund der Ruhe */
export function useAlarmState(alarm: Alarm) {
  const t = useT();
  const fmt = useFormat();
  const { status, account } = alarm;
  // Kein Konto, mit dem der Alarm suchen darf (und die Seite hat keins): das Menü nennt nur den Grund
  const rest = !alarm.pageAccount && account.state !== 'ok' ? account.state : null;
  const on = alarm.active;
  const active = on && rest === null && status.total > 0;
  const incomplete = status.incomplete.length > 0;
  const activeDot = incomplete ? 'bg-warning' : 'bg-success';
  const restDot = rest === 'checking' ? 'bg-muted-foreground' : 'bg-warning';
  const idleDot = active ? activeDot : 'bg-muted-foreground';
  const liveDot = rest !== null ? restDot : idleDot;
  const dot = on ? liveDot : 'bg-muted-foreground';
  const icon = (
    <span className="relative inline-flex">
      {active ? <Bell size={16} /> : <BellOff size={16} />}
      {on && (active || rest !== null) && <span className={cn('absolute -right-1 -top-1 size-2 rounded-full border border-background', dot)} aria-hidden="true" />}
    </span>
  );
  const runningText = t(status.lastRunAt === null ? 'formation.alarm.status.running' : 'formation.alarm.status.active', { time: status.lastRunAt === null ? '' : fmt.time(status.lastRunAt), ready: status.ready, total: status.total });
  const activeText = active ? runningText : t('formation.alarm.status.off');
  const remembered = account.source === 'remembered' ? t('formation.alarm.status.remembered', { account: account.label }) : '';
  const liveText = rest !== null ? t(REST_STATUS[rest]) : remembered + activeText;
  const statusText = on ? liveText : t('formation.alarm.status.paused');
  return { rest, on, active, dot, icon, statusText };
}

export type AlarmState = ReturnType<typeof useAlarmState>;

/** `id`: in der rechten Leiste stehen Panel und Fenster zugleich, jeder Schalter braucht seine eigene */
export function AlarmSwitch({ alarm, id = 'formation-alarm-active' }: { alarm: Alarm; id?: string }) {
  const t = useT();
  return <Switch id={id} checked={alarm.active} onChange={alarm.setActive} label={t(alarm.active ? 'formation.alarm.active' : 'formation.alarm.inactive')} hint={t('formation.alarm.active.hint')} />;
}

export function AlarmStatus({ state }: { state: AlarmState }) {
  return (
    <>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums" data-testid="formation-alarm-status">
        <span className={cn('size-2 shrink-0 rounded-full', state.dot)} aria-hidden="true" />
        {state.statusText}
      </span>
      {state.rest === null && <TrendRow />}
    </>
  );
}

export function AlarmRestNote({ rest }: { rest: NonNullable<AlarmState['rest']> }) {
  const t = useT();
  return (
    <p className={cn('rounded-md border px-2 py-1.5 text-xs text-foreground', rest === 'checking' ? 'border-border bg-muted' : 'border-warning/30 bg-warning/10')} data-testid="formation-alarm-rest-note">
      {t(REST_NOTE[rest])}
    </p>
  );
}

/** Verlauf mit Fußzeile (Grenze und „Verlauf löschen“) */
export function AlarmHistory({ alarm, onOpen }: { alarm: Alarm; onOpen?: () => void }) {
  const t = useT();
  const { history } = alarm;
  return (
    <>
      <HistoryList alarm={alarm} onOpen={onOpen} />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{t('formation.alarm.history.limit', { count: HISTORY_LIMIT })}</span>
        <Button variant="ghost" size="sm" disabled={history.length === 0} onClick={alarm.clearHistory} hint={t(history.length === 0 ? 'formation.alarm.history.clear.empty.hint' : 'formation.alarm.history.clear.hint')} data-testid="formation-alarm-history-clear">
          {t('formation.alarm.history.clear')}
        </Button>
      </div>
    </>
  );
}

/** Tabelle, Hinweise und Formationen des Alarms */
export function AlarmSettings({ alarm }: { alarm: Alarm }) {
  const t = useT();
  const { prefs, status } = alarm;
  const on = alarm.active;
  const incomplete = status.incomplete.length > 0;
  return (
    <div className={cn('alarm-scroll -mx-1 flex max-lg:max-h-[calc(100dvh-22rem)] min-h-40 flex-col gap-3 overflow-y-auto px-1 lg:min-h-0 lg:flex-1', !on && 'opacity-60')} data-testid="formation-alarm-settings" data-dimmed={String(!on)}>
      <AlarmMatrix alarm={alarm} />
      <p className="rounded-md border border-info/30 bg-info/10 px-2 py-1.5 text-xs text-foreground" data-testid="formation-alarm-banner">
        {t('formation.alarm.pageOnly')}
      </p>
      {incomplete && (
        <p className="rounded-md border border-warning/30 bg-warning/10 px-2 py-1.5 text-xs text-foreground" data-testid="formation-alarm-incomplete">
          {t('formation.alarm.incomplete', { symbols: status.incomplete.join(', ') })}
        </p>
      )}
      <div role="group" aria-label={t('formation.alarm.forms')} className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">{t('formation.alarm.forms')}</span>
        <div className="flex flex-wrap gap-1">
          {SCAN_FORMATIONS.map((form) => {
            const name = t(`formation.form.${form}` as MessageKey);
            const on = prefs.forms.includes(form);
            return (
              <Tooltip key={form} content={t('formation.alarm.form.option.hint', { form: name })} role="presentation">
                <button
                  type="button"
                  aria-pressed={on}
                  data-testid={`formation-alarm-form-${form}`}
                  onClick={() => alarm.setForm(form, !on)}
                  className={cn('inline-flex h-6 cursor-pointer items-center rounded-[5px] px-1.5 text-xs transition-colors', on ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
                >
                  {name}
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Glocke der App-Leiste (`NavAlarmBell`, UI-40) und Taste der Telefon-Anordnung (`PhoneAlarmBell`): Menü mit Stand des Alarms, den Schaltern „Alle Favoriten“ und „Alarm für
 * <Produkt>“, den weiteren Alarm-Produkten, den Ereignissen, den Formationen und den Kanälen. Das Banner sagt dauerhaft,
 * dass der Alarm auf jeder Seite läuft, solange die App offen ist. Ohne Konto, für das der Alarm sucht, zeigt das Menü nur den Grund der Ruhe.
 */
export function FormationAlarmMenu({ alarm, pastView = false, loading = false }: { alarm: Alarm; pastView?: boolean; /** Die Kontoliste lädt (1119-A19.1): blass und gesperrt; nur die App-Leiste setzt es */ loading?: boolean }) {
  const t = useT();
  const phone = useInPhoneFrame();
  let menuHint = t(pastView ? 'formation.alarm.menu.past.hint' : 'formation.alarm.menu.hint');
  if (loading) menuHint = t('chart.loading.control.hint');
  const [tab, setTab] = useState<'settings' | 'history'>('history');
  // FRM-89: „Alarm tablosunu aç“ im Telegram-Reiter öffnet das Menü auf den Einstellungen
  const requestedAt = useAlarmMenuStore((s) => s.requestedAt);
  const acceptOpen = () => {
    const accepted = takeOpenRequest();
    if (accepted) setTab('settings');
    return accepted;
  };
  const revealScrollbar = useScrollbarReveal();
  const state = useAlarmState(alarm);
  const { rest, active, icon } = state;
  const { history } = alarm;
  return (
    <DropdownMenu
      label={t('formation.alarm.menu')}
      hint={menuHint}
      icon={phone ? <PhoneFace id="alarm" icon={icon} /> : icon}
      variant={phone ? 'ghost' : 'outline'}
      size={phone ? 'xs' : 'icon-sm'}
      panelClassName="w-[970px] max-w-[calc(100vw-1rem)]"
      movableId="formation-alarm"
      openRequest={{ at: requestedAt, accept: acceptOpen }}
      triggerProps={{ ...(phone ? { className: cn(PHONE_BUTTON.top, active && 'text-primary') } : {}), 'data-testid': 'formation-alarm', 'data-enabled': String(active), 'data-keep': '', disabled: pastView || loading, ...(loading ? { 'aria-busy': true } : {}) }}
    >
      <div className={cn('flex flex-col gap-3 p-3', rest === null && 'lg:h-[min(720px,calc(100dvh-11rem))]')} data-testid="formation-alarm-panel" onScrollCapture={revealScrollbar}>
        <div className="flex flex-col gap-0.5">
          <div data-window-header className="flex items-center justify-between gap-2">
            {/* im Blatt stehen Titel und X schon im Kopf; der Schalter bleibt */}
            <NotInSheet><span className="flex items-center gap-1">
              <WindowGrip className="-ml-1" hint={t('formation.alarm.move.hint')} />
              <span className="text-sm font-semibold">{t('formation.alarm.menu')}</span>
            </span></NotInSheet>
            <AlarmSwitch alarm={alarm} />
          </div>
          <AlarmStatus state={state} />
        </div>
        {rest !== null ? (
          <AlarmRestNote rest={rest} />
        ) : (
          <>
          <AnimatedTabs
            variant="segment"
            layoutId="formation-alarm-tabs"
            activeTab={tab}
            onChange={(id) => setTab(id as 'settings' | 'history')}
            tabs={[
              { id: 'history', label: history.length > 0 ? `${t('formation.alarm.tab.history')} (${history.length})` : t('formation.alarm.tab.history'), hint: t('formation.alarm.tab.history.hint') },
              { id: 'settings', label: t('formation.alarm.tab.settings'), hint: t('formation.alarm.tab.settings.hint') },
            ]}
          />
          {tab === 'history' ? <AlarmHistory alarm={alarm} /> : <AlarmSettings alarm={alarm} />}
          </>
        )}
      </div>
    </DropdownMenu>
  );
}

/** Nimmt die Bitte „Alarm tablosunu aç“ (FRM-89) an und löscht sie; false: keine frische Bitte */
export function takeOpenRequest(): boolean {
  const at = useAlarmMenuStore.getState().requestedAt;
  useAlarmMenuStore.getState().clear();
  return at !== null && isOpenRequestFresh(at);
}
