'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Minus, Plus, RotateCcw, Star, X } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import type { useFormationAlarm } from '@/hooks/useFormationAlarm';
import { useSymbolDetails } from '@/hooks/useSymbolDetails';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';
import { useTelegramStore } from '@/store/useTelegramStore';
import { useT, type MessageKey } from '@/i18n';
import { MY_EVENTS, type AlarmRule } from '@/lib/formation/alarm';
import { allState, FAVORITES_ROW, getField, reportsNothing, RULE_FIELDS, setAll, setField, TF_FIELDS, type AllState, type AlarmField } from '@/lib/formation/alarmScope';
import { cn } from '@/lib/utils';

type Alarm = ReturnType<typeof useFormationAlarm>;

/** Spalten: Kapsam | Hepsi | Takip | Zorunlu şartlar | Hedef | Stop | TP1 | TP2 | Stop | Ses | Tarayıcı | Telegram | M15 | H1 | H4 | D1 (Entwurf V05, 1215-A1; Telegram FRM-83, Stop FRM-85, İşlemdekiler und Tarayıcı FRM-86) */
const COLUMNS = 'grid-cols-[minmax(7rem,1fr)_3.2rem_3.4rem_3.8rem_3.4rem_3.2rem_3.2rem_3.2rem_3.2rem_3.2rem_3.8rem_4rem_2.9rem_2.9rem_2.9rem_2.9rem]';

/** Kontrollkästchen der Matrix: drei Zustände (an, teils als Strich, aus); `hint` ist Pflicht (hooks/RULES.md §5) */
function MatrixCheck({
  state,
  label,
  hint,
  onChange,
  disabled = false,
  onDisabledClick,
  inherited = false,
  testId,
}: {
  state: AllState | boolean;
  label: string;
  hint: string;
  onChange: () => void;
  disabled?: boolean;
  /** Klick auf ein gesperrtes Kästchen (Telegram: öffnet die Registerkarte, 1219-A3.5) */
  onDisabledClick?: () => void;
  inherited?: boolean;
  testId: string;
}) {
  const mixed = state === 'mixed';
  const on = state === true || state === 'all';
  let look = 'border-muted-foreground bg-transparent';
  if (on && inherited) look = 'border-primary bg-transparent text-primary';
  else if (on) look = 'border-primary bg-primary text-primary-foreground';
  else if (mixed) look = 'border-primary text-primary';
  let dataState = 'off';
  if (on) dataState = 'on';
  else if (mixed) dataState = 'mixed';
  return (
    <Tooltip content={hint} role="presentation">
      <button
        type="button"
        role="checkbox"
        aria-checked={mixed ? 'mixed' : on}
        aria-label={label}
        aria-disabled={disabled || undefined}
        data-testid={testId}
        data-state={dataState}
        data-inherited={inherited || undefined}
        onClick={() => {
          if (!disabled) onChange();
          else onDisabledClick?.();
        }}
        className={cn(
          'inline-flex size-[18px] cursor-pointer items-center justify-center rounded border-[1.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          look,
          disabled && (onDisabledClick ? 'opacity-40' : 'cursor-not-allowed opacity-40'),
        )}
      >
        {on && <Check size={12} strokeWidth={3} aria-hidden="true" />}
        {mixed && <Minus size={10} strokeWidth={3} aria-hidden="true" />}
      </button>
    </Tooltip>
  );
}

function Head({ children, hint, className }: { children: ReactNode; hint: string; className?: string }) {
  return (
    <Tooltip content={hint} role="presentation" className={cn('flex items-center justify-center bg-muted px-1.5 py-2 text-center text-[11px] font-semibold text-foreground/80', className)}>
      <span>{children}</span>
    </Tooltip>
  );
}

const FIELD_KEY = {
  watch: 'watch',
  valid: 'valid',
  target: 'target',
  stop: 'stop',
  myTp1: 'myTp1',
  myTp2: 'myTp2',
  myStop: 'myStop',
  sound: 'sound',
  system: 'system',
  telegram: 'telegram',
  M15: 'M15',
  H1: 'H1',
  H4: 'H4',
  D1: 'D1',
} as const satisfies Record<AlarmField, string>;

/** Spalten mit senkrechter Linie links: erste Spalte jeder Gruppe */
const GROUP_START: readonly AlarmField[] = ['watch', 'myTp1', 'sound', 'M15'];
/** „İşlemdekiler“ hebt sich in der Kopfzeile ab (FRM-86) */
const isMine = (field: AlarmField) => (MY_EVENTS as readonly AlarmField[]).includes(field);

/** „· bildirmez“: keine Zeiteinheit gewählt (1215-A1.5) */
function DeadNote({ rule, rowKey }: { rule: AlarmRule; rowKey: string }) {
  const t = useT();
  if (!reportsNothing(rule)) return null;
  return (
    <Tooltip content={t('formation.alarm.row.dead.hint')} role="presentation">
      <span className="shrink-0 whitespace-nowrap text-[11px] text-warning" data-testid={`alarm-dead-${rowKey}`}>
        · {t('formation.alarm.row.dead')}
      </span>
    </Tooltip>
  );
}

type Section = 'favorites' | 'extras';
const SECTIONS_KEY = 'chartfo-alarm-sections';

/** Auf- und zugeklappte Bereiche bleiben im Browser gespeichert (1207-A1) */
function useClosedSections() {
  const [closed, setClosed] = useState<Section[]>(() => {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '[]');
      return Array.isArray(value) ? value.filter((x): x is Section => x === 'favorites' || x === 'extras') : [];
    } catch {
      return [];
    }
  });
  const toggle = (section: Section) =>
    setClosed((current) => {
      const next = current.includes(section) ? current.filter((x) => x !== section) : [...current, section];
      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
      } catch {
        // ohne Speicher bleibt der Zustand nur bis zum Schließen
      }
      return next;
    });
  return [closed, toggle] as const;
}

/** Lädt die Produktliste des Kontos in den Store, solange keine da ist */
function SymbolLoader({ accountId }: { accountId: string | null }) {
  useSymbolDetails(accountId);
  return null;
}

const NO_DETAILS: ReturnType<typeof useSettingsStore.getState>['symbolDetails'] = {};

/** Suchliste der Produkte des Kontos für das + eines Bereichs; schon vorhandene Produkte fehlen */
export function AddPicker({ accountId, exclude, hint, onPick, onClose }: { accountId: string | null; exclude: ReadonlySet<string>; hint: string; onPick: (symbol: string) => void; onClose: () => void }) {
  const t = useT();
  // Die Produktliste der Seite liegt schon im Store; nur ohne Liste wird geladen (ein zweiter useSymbolDetails leerte sonst den Store)
  // Die Glocke steht auf jeder Seite (UI-40): eine Liste, die noch dem vorigen Konto gehört, gilt als leer und wird neu geladen
  const details = useSettingsStore((st) => (st.symbolsAccount === accountId ? st.symbolDetails : NO_DETAILS));
  const empty = Object.keys(details).length === 0;
  const [text, setText] = useState('');
  const query = text.trim().toLowerCase();
  const items = useMemo(
    () =>
      Object.values(details)
        .filter((s) => !exclude.has(s.name.toUpperCase()) && (!query || s.name.toLowerCase().includes(query) || s.description?.toLowerCase().includes(query)))
        .slice(0, 8),
    [details, exclude, query],
  );
  return (
    <div className="col-span-full flex flex-col gap-1 border-t border-border bg-muted/40 p-2" data-testid="alarm-add-picker">
      {empty && <SymbolLoader accountId={accountId} />}
      <Tooltip content={hint} role="presentation" className="w-full">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onClose();
            }
            if (e.key === 'Enter' && items[0]) onPick(items[0].name);
          }}
          placeholder={t('formation.alarm.add.search')}
          aria-label={t('formation.alarm.add.search')}
          data-testid="alarm-add-search"
          className="input-s h-8 w-full rounded-md border border-border bg-background px-2 text-sm"
        />
      </Tooltip>
      {items.length === 0 ? (
        <span className="px-1 text-xs text-muted-foreground">{t('formation.alarm.add.empty')}</span>
      ) : (
        <div className="flex flex-wrap gap-1">
          {items.map((s) => (
            <Tooltip key={s.name} content={hint} role="presentation">
              <button
                type="button"
                onClick={() => onPick(s.name)}
                data-testid={`alarm-add-option-${s.name}`}
                className="cursor-pointer rounded-md border border-border px-2 py-1 font-mono text-xs hover:border-primary hover:text-primary"
              >
                {s.name}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
    </div>
  );
}

function PlusButton({ label, hint, onClick, testId, expanded }: { label: string; hint: string; onClick: () => void; testId: string; expanded: boolean }) {
  return (
    <Tooltip content={hint} role="presentation">
      <button
        type="button"
        aria-label={label}
        aria-expanded={expanded}
        data-testid={testId}
        onClick={onClick}
        className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md border border-primary/70 text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus size={14} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

/**
 * Matrix „Ürünler × aşamalar × kanallar“ (1202-A3; Aufbau 1207-A1, Entwurf 3 „İki bölüm ayırıcı“ + Kästchen Variante A):
 * Bereich Favoriler mit der Gruppenzeile und je einer Zeile pro Favorit (leere Kästchen = Werte der Gruppenzeile, Klick = eigene Zeile, ↺ zurück),
 * Bereich Eklenenler mit den Produkten ohne Favorit. Beide Bereiche klappen auf und zu; das + eines Bereichs fügt dort ein Produkt hinzu.
 */
export function AlarmMatrix({ alarm }: { alarm: Alarm }) {
  const t = useT();
  const { locked, allRowsState, favorites, favoritesRow } = alarm;
  const systemLocked = locked.includes('system');
  const telegramLocked = locked.includes('telegram');
  // Der Stand der Telegram-Bindung bestimmt die Sperre der Spalte; beim Öffnen der Matrix einmal lesen
  const refreshTelegram = useTelegramStore((s) => s.refresh);
  useEffect(() => {
    void refreshTelegram();
  }, [refreshTelegram]);
  const openTelegramTab = () => useSettingsDialogStore.getState().showTab('notifications', 'telegram');
  const [closed, toggleSection] = useClosedSections();
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState<Section | null>(null);
  const column = (field: AlarmField) => t(`formation.alarm.col.${FIELD_KEY[field]}` as MessageKey);
  const extras = alarm.rows.filter((symbol) => !favorites.isFavorite(symbol));
  const excludeFavorites = useMemo(() => new Set(favorites.symbols.map((x) => x.toUpperCase())), [favorites.symbols]);
  const excludeExtras = useMemo(() => new Set([...favorites.symbols, ...alarm.rows].map((x) => x.toUpperCase())), [favorites.symbols, alarm.rows]);

  const openPicker = (section: Section) => {
    setMenu(false);
    setPicker((current) => (current === section ? null : section));
    if (closed.includes(section)) toggleSection(section);
  };
  const pick = (section: Section, symbol: string) => {
    if (section === 'favorites') {
      if (!favorites.isFavorite(symbol)) void favorites.toggle(symbol);
    } else alarm.addRow(symbol);
    setPicker(null);
  };

  /** Kästchen einer Zeile; `inherited` = Favorit ohne eigene Zeile, ein Klick legt sie mit dem geänderten Wert an; `own` = Favorit mit eigener Zeile (Hinweis nennt, dass die Zeile Favoriten nicht mehr wirkt) */
  const withOwnNote = (hint: string, scope: string, own: boolean) => (own ? `${hint} ${t('formation.alarm.cell.own.note', { scope })}` : hint);
  const cellHint = (field: AlarmField, scope: string, blocked: boolean, inherited: boolean, own: boolean) => {
    if (blocked) return t(field === 'telegram' ? 'formation.alarm.cell.telegram.blocked.hint' : 'formation.alarm.cell.system.blocked.hint');
    if (inherited)
      return t('formation.alarm.cell.inherited.hint', {
        scope,
        column: column(field),
      });
    return withOwnNote(
      t(`formation.alarm.cell.${FIELD_KEY[field]}.hint` as MessageKey, {
        scope,
      }),
      scope,
      own,
    );
  };
  const rowCells = (key: string, rule: AlarmRule, scope: string, inherited: boolean, own = false) => {
    const state = allState([rule], locked);
    return (
      <>
        <span className="flex items-center justify-center border-t border-border bg-primary/5 py-2">
          <MatrixCheck
            state={state}
            inherited={inherited}
            label={t('formation.alarm.row.all.label', { scope })}
            hint={
              inherited
                ? t('formation.alarm.cell.inherited.hint', {
                    scope,
                    column: t('formation.alarm.col.all'),
                  })
                : withOwnNote(t('formation.alarm.row.all.hint', { scope }), scope, own)
            }
            onChange={() => (inherited ? alarm.addRow(key, setAll(favoritesRow, state !== 'all', locked), true) : alarm.setRowAll(key, state !== 'all'))}
            testId={`alarm-all-${key}`}
          />
        </span>
        {[...RULE_FIELDS, ...TF_FIELDS].map((field) => {
          const blocked = (field === 'system' && systemLocked) || (field === 'telegram' && telegramLocked);
          const value = getField(rule, field);
          return (
            <span key={field} className={cn('flex items-center justify-center border-t border-border py-2', GROUP_START.includes(field) && 'border-l')}>
              <MatrixCheck
                state={value && !blocked}
                inherited={inherited}
                label={t('formation.alarm.cell.label', {
                  scope,
                  column: column(field),
                })}
                hint={cellHint(field, scope, blocked, inherited, own)}
                onChange={() => (inherited ? alarm.addRow(key, setField(favoritesRow, field, !value), true) : alarm.setRuleField(key, field, !value))}
                disabled={blocked}
                onDisabledClick={field === 'telegram' ? openTelegramTab : undefined}
                testId={`alarm-cell-${key}-${field}`}
              />
            </span>
          );
        })}
      </>
    );
  };

  const sectionHead = (section: Section, count: number) => {
    const open = !closed.includes(section);
    const Icon = open ? ChevronDown : ChevronRight;
    return (
      <div className="col-span-full flex items-center justify-between gap-2 border-t border-border px-2 pb-1 pt-2">
        <Tooltip content={t('formation.alarm.section.toggle.hint')} role="presentation">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => toggleSection(section)}
            data-testid={`alarm-section-${section}`}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground hover:text-foreground"
          >
            <Icon size={13} aria-hidden="true" />
            {t(`formation.alarm.section.${section}`)} · {count}
          </button>
        </Tooltip>
        <PlusButton
          label={t(`formation.alarm.add.${section}`)}
          hint={t(`formation.alarm.add.${section}.hint`)}
          onClick={() => openPicker(section)}
          expanded={picker === section}
          testId={`alarm-add-${section}`}
        />
      </div>
    );
  };

  const favoritesOpen = !closed.includes('favorites');
  const extrasOpen = !closed.includes('extras');
  return (
    <div className="flex flex-col gap-1" data-testid="alarm-matrix">
      <div className="relative flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('formation.alarm.matrix')}</span>
        <PlusButton label={t('formation.alarm.add')} hint={t('formation.alarm.add.hint')} onClick={() => setMenu(!menu)} expanded={menu} testId="alarm-add" />
        {menu && (
          <div role="menu" className="absolute right-0 top-8 z-20 flex min-w-48 flex-col rounded-lg border border-border bg-popover p-1 shadow-lg" data-testid="alarm-add-menu">
            {(['favorites', 'extras'] as const).map((section) => (
              <Tooltip key={section} content={t(`formation.alarm.add.${section}.hint`)} role="presentation">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => openPicker(section)}
                  data-testid={`alarm-add-menu-${section}`}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent"
                >
                  {section === 'favorites' ? <Star size={14} className="text-primary" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                  {t(`formation.alarm.add.${section}`)}
                </button>
              </Tooltip>
            ))}
          </div>
        )}
      </div>
      <div className="alarm-scroll overflow-x-auto rounded-lg border border-border" role="group" aria-label={t('formation.alarm.matrix.list')}>
        <div className={cn('grid min-w-[55.8rem] items-stretch', COLUMNS)}>
          <span />
          <span />
          <span className="col-span-4 border-l border-border px-1 pt-1.5 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{t('formation.alarm.group.stages')}</span>
          <Tooltip content={t('formation.alarm.group.mine.hint')} role="presentation" className="col-span-3 border-l border-border px-1 pt-1.5 justify-center text-center text-[10px] font-bold uppercase tracking-wider text-primary">
            <span>{t('formation.alarm.group.mine')}</span>
          </Tooltip>
          <span className="col-span-3 border-l border-border px-1 pt-1.5 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{t('formation.alarm.group.channels')}</span>
          <Tooltip content={t('formation.alarm.group.tfs.hint')} role="presentation" className="col-span-4 border-l border-border px-1 pt-1.5 justify-center text-center text-[10px] font-bold uppercase tracking-wider text-primary">
            <span>{t('formation.alarm.group.tfs')}</span>
          </Tooltip>
          <Head hint={t('formation.alarm.col.scope.hint')} className="justify-start">
            {t('formation.alarm.col.scope')}
          </Head>
          <div className="flex flex-col items-center justify-center gap-1 bg-muted px-1.5 py-1.5 text-[11px] font-semibold text-foreground/80">
            <Tooltip content={t('formation.alarm.col.all.hint')} role="presentation">
              <span>{t('formation.alarm.col.all')}</span>
            </Tooltip>
            <MatrixCheck
              state={allRowsState}
              label={t('formation.alarm.col.all')}
              hint={t('formation.alarm.col.all.hint')}
              onChange={() => alarm.setAllRows(allRowsState !== 'all')}
              testId="alarm-all-header"
            />
          </div>
          {[...RULE_FIELDS, ...TF_FIELDS].map((field) => (
            <Head key={field} hint={t(`formation.alarm.col.${FIELD_KEY[field]}.hint` as MessageKey)} className={cn(GROUP_START.includes(field) && 'border-l border-border', isMine(field) && 'text-primary')}>
              {column(field)}
            </Head>
          ))}

          {sectionHead('favorites', favorites.symbols.length)}
          {picker === 'favorites' && (
            <AddPicker accountId={alarm.accountId} exclude={excludeFavorites} hint={t('formation.alarm.add.favorites.hint')} onPick={(s) => pick('favorites', s)} onClose={() => setPicker(null)} />
          )}
          {favoritesOpen && (
            <>
              <div className="contents" data-testid={`alarm-row-${FAVORITES_ROW}`} role="presentation">
                <span className="flex min-w-0 items-center gap-1.5 border-t border-border bg-muted/30 px-2 py-2 text-sm">
                  <Switch
                    id="formation-alarm-favorites"
                    checked={alarm.favoritesEnabled}
                    onChange={alarm.setFavorites}
                    label={t('formation.alarm.favorites')}
                    description={t('formation.alarm.favorites.note', {
                      count: alarm.favoriteCount,
                    })}
                    hint={t('formation.alarm.row.favorites.hint')}
                  />
                </span>
                {rowCells(FAVORITES_ROW, favoritesRow, t('formation.alarm.favorites'), false)}
              </div>
              {favorites.symbols.map((symbol) => {
                const own = alarm.ownRule(symbol);
                return (
                  <div key={symbol} className="contents" data-testid={`alarm-row-${symbol}`} data-own={own ? 'true' : 'false'} role="presentation">
                    <span className="flex min-w-0 items-center gap-1 border-t border-border py-2 pl-6 pr-2 text-sm">
                      <span className={cn('min-w-0 truncate', reportsNothing(own ?? favoritesRow) && 'text-muted-foreground')}>{symbol}</span>
                      <DeadNote rule={own ?? favoritesRow} rowKey={symbol} />
                      {/* Platz für ↺ bleibt immer frei: ein Klick auf ein Kästchen verschiebt keine Spalte */}
                      <Tooltip content={t('formation.alarm.row.reset.hint', { symbol })} role="presentation" className={own ? undefined : 'invisible'}>
                        <button
                          type="button"
                          aria-label={t('formation.alarm.row.reset', {
                            symbol,
                          })}
                          aria-hidden={own ? undefined : true}
                          tabIndex={own ? undefined : -1}
                          data-testid={own ? `formation-alarm-extra-${symbol}` : undefined}
                          onClick={() => alarm.removeRow(symbol)}
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-primary hover:bg-accent"
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                        </button>
                      </Tooltip>
                    </span>
                    {rowCells(symbol, own ?? favoritesRow, symbol, own === null, own !== null)}
                  </div>
                );
              })}
            </>
          )}

          {sectionHead('extras', extras.length)}
          {picker === 'extras' && (
            <AddPicker accountId={alarm.accountId} exclude={excludeExtras} hint={t('formation.alarm.add.extras.hint')} onPick={(s) => pick('extras', s)} onClose={() => setPicker(null)} />
          )}
          {extrasOpen &&
            (extras.length === 0 ? (
              <span className="col-span-full border-t border-border px-2 py-2 text-xs text-muted-foreground" data-testid="alarm-extras-empty">
                {t('formation.alarm.extras.empty')}
              </span>
            ) : (
              extras.map((symbol) => (
                <div key={symbol} className="contents" data-testid={`alarm-row-${symbol}`} role="presentation">
                  <span className="flex min-w-0 items-center gap-1.5 border-t border-border px-2 py-2 text-sm">
                    <span className={cn('min-w-0 truncate', reportsNothing(alarm.ownRule(symbol) ?? favoritesRow) && 'text-muted-foreground')}>{symbol}</span>
                    <DeadNote rule={alarm.ownRule(symbol) ?? favoritesRow} rowKey={symbol} />
                    <Tooltip content={t('formation.alarm.extra.remove.hint')} role="presentation">
                      <button
                        type="button"
                        aria-label={t('formation.alarm.extra.remove', {
                          symbol,
                        })}
                        data-testid={`formation-alarm-extra-${symbol}`}
                        onClick={() => alarm.removeRow(symbol)}
                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    </Tooltip>
                  </span>
                  {rowCells(symbol, alarm.ownRule(symbol) ?? favoritesRow, symbol, false)}
                </div>
              ))
            ))}
        </div>
      </div>
      <span className="text-xs text-muted-foreground" data-testid="alarm-mine-note">{t('formation.alarm.mine.note')}</span>
      <span className="text-xs text-muted-foreground">{t('formation.alarm.matrix.note')}</span>
    </div>
  );
}
