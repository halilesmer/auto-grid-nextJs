'use client';

import type { ReactNode } from 'react';
import { Check, Minus, X } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import type { useFormationAlarm } from '@/hooks/useFormationAlarm';
import { useT, type MessageKey } from '@/i18n';
import type { AlarmRule } from '@/lib/formation/alarm';
import { allState, FAVORITES_ROW, getField, RULE_FIELDS, type AllState, type RuleField } from '@/lib/formation/alarmScope';
import { cn } from '@/lib/utils';

type Alarm = ReturnType<typeof useFormationAlarm>;

/** Spalten: Kapsam | Hepsi | Takip | Zorunlu şartlar | Hedef | Bildirim | Ses (Entwurf V05) */
const COLUMNS = 'grid-cols-[minmax(7rem,1fr)_3.4rem_3.6rem_3.6rem_3.6rem_3.6rem_3.6rem]';

/** Kontrollkästchen der Matrix: drei Zustände (an, teils als Strich, aus); `hint` ist Pflicht (hooks/RULES.md §5) */
function MatrixCheck({ state, label, hint, onChange, disabled = false, testId }: { state: AllState | boolean; label: string; hint: string; onChange: () => void; disabled?: boolean; testId: string }) {
  const mixed = state === 'mixed';
  const on = state === true || state === 'all';
  let look = 'border-muted-foreground bg-transparent';
  if (on) look = 'border-primary bg-primary text-primary-foreground';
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
        onClick={() => {
          if (!disabled) onChange();
        }}
        className={cn(
          'inline-flex size-[18px] cursor-pointer items-center justify-center rounded border-[1.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          look,
          disabled && 'cursor-not-allowed opacity-40',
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

const FIELD_KEY = { watch: 'watch', valid: 'valid', target: 'target', system: 'system', sound: 'sound' } as const satisfies Record<RuleField, string>;

/**
 * Matrix „Ürünler × aşamalar × kanallar“ (1202-A3, Entwurf V05): Zeile „Tüm favoriler“ und je eine Zeile für jedes Produkt mit eigenem Alarm;
 * Spalten Hepsi, drei Stufen (Takip, Zorunlu şartlar, Hedef), zwei Kanäle (Bildirim, Ses). „Hepsi“ wählt eine Zeile, der Kopf alle Zeilen.
 */
export function AlarmMatrix({ alarm }: { alarm: Alarm }) {
  const t = useT();
  const { locked, allRowsState } = alarm;
  const systemLocked = locked.includes('system');
  const rows: { key: string; rule: AlarmRule; scope: string }[] = [
    { key: FAVORITES_ROW, rule: alarm.favoritesRow, scope: t('formation.alarm.favorites') },
    ...alarm.rows.map((symbol) => ({ key: symbol, rule: alarm.ownRule(symbol) ?? alarm.favoritesRow, scope: symbol })),
  ];
  const column = (field: RuleField) => t(`formation.alarm.col.${FIELD_KEY[field]}` as MessageKey);
  return (
    <div className="flex flex-col gap-1" data-testid="alarm-matrix">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('formation.alarm.matrix')}</span>
      <div className="alarm-scroll overflow-x-auto rounded-lg border border-border" role="group" aria-label={t('formation.alarm.matrix.list')}>
        <div className={cn('grid min-w-[30rem] items-stretch', COLUMNS)}>
          <span />
          <span />
          <span className="col-span-3 px-1 pt-1.5 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{t('formation.alarm.group.stages')}</span>
          <span className="col-span-2 border-l border-border px-1 pt-1.5 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{t('formation.alarm.group.channels')}</span>
          <Head hint={t('formation.alarm.col.scope.hint')} className="justify-start">{t('formation.alarm.col.scope')}</Head>
          <div className="flex flex-col items-center justify-center gap-1 bg-muted px-1.5 py-1.5 text-[11px] font-semibold text-foreground/80">
            <Tooltip content={t('formation.alarm.col.all.hint')} role="presentation">
              <span>{t('formation.alarm.col.all')}</span>
            </Tooltip>
            <MatrixCheck state={allRowsState} label={t('formation.alarm.col.all')} hint={t('formation.alarm.col.all.hint')} onChange={() => alarm.setAllRows(allRowsState !== 'all')} testId="alarm-all-header" />
          </div>
          {RULE_FIELDS.map((field) => (
            <Head key={field} hint={t(`formation.alarm.col.${FIELD_KEY[field]}.hint` as MessageKey)} className={field === 'system' ? 'border-l border-border' : undefined}>
              {column(field)}
            </Head>
          ))}
          {rows.map(({ key, rule, scope }) => {
            const own = key !== FAVORITES_ROW;
            const state = allState([rule], locked);
            return (
              <div key={key} className="contents" data-testid={`alarm-row-${key}`} role="presentation">
                <span className="flex min-w-0 items-center gap-1.5 border-t border-border px-2 py-2 text-sm">
                  {own ? (
                    <>
                      <span className="min-w-0 truncate">{scope}</span>
                      <Tooltip content={t('formation.alarm.extra.remove.hint')} role="presentation">
                        <button
                          type="button"
                          aria-label={t('formation.alarm.extra.remove', { symbol: key })}
                          data-testid={`formation-alarm-extra-${key}`}
                          onClick={() => alarm.removeRow(key)}
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent"
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </Tooltip>
                    </>
                  ) : (
                    <Switch
                      id="formation-alarm-favorites"
                      checked={alarm.favoritesEnabled}
                      onChange={alarm.setFavorites}
                      label={scope}
                      description={t('formation.alarm.favorites.note', { count: alarm.favoriteCount })}
                      hint={t('formation.alarm.row.favorites.hint')}
                    />
                  )}
                </span>
                <span className="flex items-center justify-center border-t border-border bg-primary/5 py-2">
                  <MatrixCheck
                    state={state}
                    label={t('formation.alarm.row.all.label', { scope })}
                    hint={t('formation.alarm.row.all.hint', { scope })}
                    onChange={() => alarm.setRowAll(key, state !== 'all')}
                    testId={`alarm-all-${key}`}
                  />
                </span>
                {RULE_FIELDS.map((field) => {
                  const blocked = field === 'system' && systemLocked;
                  return (
                    <span key={field} className={cn('flex items-center justify-center border-t border-border py-2', field === 'system' && 'border-l')}>
                      <MatrixCheck
                        state={getField(rule, field) && !blocked}
                        label={t('formation.alarm.cell.label', { scope, column: column(field) })}
                        hint={blocked ? t('formation.alarm.cell.system.blocked.hint') : t(`formation.alarm.cell.${FIELD_KEY[field]}.hint` as MessageKey, { scope })}
                        onChange={() => alarm.setRuleField(key, field, !getField(rule, field))}
                        disabled={blocked}
                        testId={`alarm-cell-${key}-${field}`}
                      />
                    </span>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <span className="text-xs text-muted-foreground">{t('formation.alarm.matrix.note')}</span>
    </div>
  );
}
