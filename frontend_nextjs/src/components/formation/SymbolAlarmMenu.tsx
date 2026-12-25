'use client';

import { useCallback, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Bell } from 'lucide-react';
import { ContextMenu, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator } from '@/components/ui/context-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { useAlarmRules } from '@/hooks/useFormationAlarm';
import { useT, type MessageKey } from '@/i18n';
import { STAGE_EVENTS, type AlarmEvent, type AlarmRule } from '@/lib/formation/alarm';
import { reportsMine } from '@/lib/formation/alarmScope';

type Rules = ReturnType<typeof useAlarmRules>;

/** Das Produkt, wie die Alarm-Zeilen es schreiben: der Favoriten-Name, wenn es dort steht (Groß-/Kleinschreibung), sonst der gegebene */
const canonical = (rules: Rules, symbol: string) => rules.favorites.symbols.find((x) => x.toUpperCase() === symbol.toUpperCase()) ?? symbol;

function StageItems({ events, onToggle, symbol }: { events: Record<AlarmEvent, boolean>; onToggle: (event: AlarmEvent) => void; symbol: string }) {
  const t = useT();
  return (
    <>
      {STAGE_EVENTS.map((event) => (
        <ContextMenuItem key={event} checked={events[event]} keepOpen hint={t('formation.alarm.ctx.stage.hint', { symbol })} onSelect={() => onToggle(event)}>
          {t(`formation.alarm.event.${event}` as MessageKey)}
        </ContextMenuItem>
      ))}
    </>
  );
}

/**
 * Rechtsklick-Menü eines Produkts (1202-A3, Entwürfe M11 und M12). Ohne eigene Zeile: „Alarm oluştur ›“ mit den Stufen; Favoriten sehen vorher
 * „Alarm açık: Tüm favoriler“ und „Bu ürüne ayrı aşamalar ver ›“. Mit eigener Zeile: „Alarmı düzenle ›“ und „Alarmı kaldır“.
 * Die Stufen öffnen im selben Menü (kein Untermenü des Browsers); Kanäle kommen aus der Zeile „Alle Favoriten“ und stehen in der Matrix.
 */
export function SymbolAlarmMenu({ x, y, symbol: raw, rules, onClose, onOpenSettings }: { x: number; y: number; symbol: string; rules: Rules; onClose: () => void; onOpenSettings?: () => void }) {
  const t = useT();
  const symbol = canonical(rules, raw);
  const own = rules.ownRule(symbol);
  const favorite = rules.favorites.isFavorite(symbol) && rules.favoritesEnabled;
  const [view, setView] = useState<'main' | 'stages'>('main');
  const [draft, setDraft] = useState<Record<AlarmEvent, boolean>>({ ...rules.favoritesRow.events });
  const stagesOf = (rule: AlarmRule) => {
    const on = STAGE_EVENTS.filter((e) => rule.events[e]).map((e) => t(`formation.alarm.col.${e}` as MessageKey));
    if (reportsMine(rule)) on.push(t('formation.alarm.group.mine'));
    return on.length > 0 ? on.join(' · ') : t('formation.alarm.ctx.favorite.none');
  };
  const create = () => {
    rules.addRow(symbol, { ...rules.favoritesRow, events: draft });
    onClose();
  };
  if (view === 'stages') {
    // Bearbeiten wirkt sofort; beim Anlegen sammelt `draft` die Wahl bis „Alarmı oluştur“
    const events = own ? own.events : draft;
    return (
      <ContextMenu x={x} y={y} label={t('formation.alarm.ctx.menu')} heading={t('formation.alarm.ctx.for', { symbol })} onClose={onClose} data-testid="symbol-alarm-menu">
        <ContextMenuLabel>{t('formation.alarm.ctx.for', { symbol })}</ContextMenuLabel>
        <StageItems symbol={symbol} events={events} onToggle={(event) => (own ? rules.setRuleField(symbol, event, !own.events[event]) : setDraft({ ...draft, [event]: !draft[event] }))} />
        {!own && (
          <>
            <p className="px-2 pb-1 text-[11px] text-muted-foreground">{t('formation.alarm.ctx.start')}</p>
            <div className="flex justify-end p-1">
              <Tooltip content={t('formation.alarm.ctx.confirm.hint')}>
                <button type="button" data-testid="symbol-alarm-create" onClick={create} className="cursor-pointer rounded-md bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {t('formation.alarm.ctx.confirm')}
                </button>
              </Tooltip>
            </div>
          </>
        )}
      </ContextMenu>
    );
  }
  return (
    <ContextMenu x={x} y={y} label={t('formation.alarm.ctx.menu')} onClose={onClose} data-testid="symbol-alarm-menu">
      {own && (
        <>
          <ContextMenuItem keepOpen hint={t('formation.alarm.ctx.edit.hint', { symbol })} onSelect={() => setView('stages')}>
            {t('formation.alarm.ctx.edit')} ›
          </ContextMenuItem>
          <ContextMenuItem tone="danger" hint={t('formation.alarm.ctx.remove.hint', { symbol })} onSelect={() => rules.removeRow(symbol)}>
            {t('formation.alarm.ctx.remove')}
          </ContextMenuItem>
        </>
      )}
      {!own && favorite && (
        <>
          <div className="flex items-start gap-2 px-2 py-2 text-sm" data-testid="symbol-alarm-favorite-note">
            <Bell size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
            <span className="flex min-w-0 flex-col">
              <span>{t('formation.alarm.ctx.favorite.on')}</span>
              <span className="text-[11px] text-muted-foreground">{stagesOf(rules.favoritesRow)}</span>
            </span>
          </div>
          <ContextMenuItem keepOpen hint={t('formation.alarm.ctx.separate.hint')} onSelect={() => setView('stages')}>
            {t('formation.alarm.ctx.separate')} ›
          </ContextMenuItem>
        </>
      )}
      {!own && !favorite && (
        <ContextMenuItem keepOpen hint={t('formation.alarm.ctx.create.hint')} onSelect={() => setView('stages')}>
          {t('formation.alarm.ctx.create')} ›
        </ContextMenuItem>
      )}
      {onOpenSettings && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem hint={t('formation.alarm.menu.hint')} onSelect={onOpenSettings}>
            {t('formation.alarm.ctx.open')}
          </ContextMenuItem>
        </>
      )}
    </ContextMenu>
  );
}

/** Für Produktlisten: `open(symbol, event)` zeigt das Menü; `node` gehört in die Liste; `has(symbol)` sagt, ob das Produkt eine eigene Zeile hat (Glocke) */
export function useSymbolAlarmMenu(accountId: string | null) {
  const rules = useAlarmRules(accountId);
  const [menu, setMenu] = useState<{ x: number; y: number; symbol: string } | null>(null);
  const open = useCallback(
    (symbol: string, event: ReactMouseEvent) => {
      if (!accountId) return;
      event.preventDefault();
      setMenu({ x: event.clientX, y: event.clientY, symbol });
    },
    [accountId],
  );
  const close = useCallback(() => setMenu(null), []);
  const has = useCallback((symbol: string) => rules.own.some((x) => x.toUpperCase() === symbol.toUpperCase()), [rules.own]);
  const node = menu ? <SymbolAlarmMenu key={`${menu.x}:${menu.y}`} x={menu.x} y={menu.y} symbol={menu.symbol} rules={rules} onClose={close} /> : null;
  return { open, node, has };
}

/**
 * Rechtsklick auf die freie Fläche des Charts (Entwurf M12): dieselben Alarm-Einträge für das Produkt des Charts. `onContextMenu` gehört an
 * einen Vorfahren der Chartfläche und läuft nach den Menüs der Zeichnungen, Linien und Indikatoren: hat eines davon das Ereignis schon übernommen
 * (`defaultPrevented`), bleibt es bei ihm. Nur ein Klick auf die Zeichenfläche selbst öffnet das Menü, nicht auf Knöpfe, Legenden oder Felder.
 */
export function useChartAlarmMenu(accountId: string | null, symbol: string | null) {
  const rules = useAlarmRules(accountId);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const onContextMenu = useCallback(
    (event: ReactMouseEvent) => {
      if (!accountId || !symbol || event.defaultPrevented || event.button === 0) return;
      if (!(event.target instanceof HTMLCanvasElement)) return;
      event.preventDefault();
      setAt({ x: event.clientX, y: event.clientY });
    },
    [accountId, symbol],
  );
  const close = useCallback(() => setAt(null), []);
  const node = at && symbol ? <SymbolAlarmMenu key={`${at.x}:${at.y}`} x={at.x} y={at.y} symbol={symbol} rules={rules} onClose={close} /> : null;
  return { onContextMenu, node };
}
