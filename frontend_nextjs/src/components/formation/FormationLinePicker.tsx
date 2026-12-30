'use client';

import { useEffect, useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useInContextMenu, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { sheetRow, useInPhoneSheet } from '@/components/ui/phone-sheet';
import { InfoHint, Tooltip } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { Highlight } from '@/components/chart-workspace/SettingsSearch';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { FORMATION_LINES, isLineOn, linesOf, type FormationLine, type LineGroupId } from '@/lib/formation/lineList';
import type { ScanFormation } from '@/lib/formation/scan';
import { cn } from '@/lib/utils';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';

/** Hangi formasyonun çizgileri; `drawn`: grafikte şu an çizilebilen anahtarlar (yoksa bilinmiyor, ayar penceresi) */
export interface LineScope { form: ScanFormation; drawn?: ReadonlySet<string> }

type T = ReturnType<typeof useT>;
export const formName = (t: T, form: ScanFormation) => t(`formation.form.${form}` as MessageKey);
export const linesTitle = (t: T, form: ScanFormation) => `${t('formation.lines.title')} · ${formName(t, form)}`;
const groupName = (t: T, g: LineGroupId) => t(`formation.lines.group.${g}` as MessageKey);

/** Ad ve açıklama; `full` oranın önüne bacağı koyar ("XA 0,618") */
function useLineTexts() {
  const t = useT();
  const { number } = useFormat();
  return useMemo(() => {
    const name = (l: FormationLine) => {
      if (l.ratio === undefined) return t(`formation.lines.name.${l.name}` as MessageKey);
      const n = number(l.ratio, { maximumFractionDigits: 3 }).replace('-', '−');
      return l.name ? t(`formation.lines.name.${l.name}` as MessageKey, { n }) : n;
    };
    return { name, full: (l: FormationLine) => (l.ratio === undefined ? name(l) : `${l.group} ${name(l)}`), about: (l: FormationLine) => t(`formation.lines.about.${l.about}` as MessageKey) };
  }, [t, number]);
}

/** Arama (UI-38): seçicide görünen bütün metinler */
export function useLineSearchTexts(): string[] {
  const t = useT();
  const { name } = useLineTexts();
  return useMemo(() => [t('formation.lines.title'), ...(Object.keys(FORMATION_LINES) as ScanFormation[]).flatMap((f) => [formName(t, f), ...linesOf(f).flatMap((l) => [name(l), groupName(t, l.group)])])], [t, name]);
}

function useChoice(form: ScanFormation) {
  const style = useAnalysisPrefsStore((s) => s.formationStyle);
  const entry = useAnalysisPrefsStore((s) => s.entrySettings);
  const hidden = useAnalysisPrefsStore((s) => s.hiddenLines);
  return (l: FormationLine) => isLineOn({ style, entry, hidden }, form, l);
}

/** Kaç çizgi açık (1230-A2.1): yalnız bir kısmı kapalıyken yazar; hepsi açık ya da hepsi kapalıyken sayı bir şey eklemez */
function LineCount({ on, total, className }: { on: number; total: number; className?: string }) {
  if (on === 0 || on === total) return null;
  return <span data-testid="line-count" className={cn('font-mono text-xs text-muted-foreground', className)}>{on}/{total}</span>;
}

/** Menüdeki satır „Formasyon çizgileri ›“; alt sayfayı açar */
export function FormationLinesItem({ lines, onOpen }: { lines: LineScope; onOpen: () => void }) {
  const t = useT();
  const isOn = useChoice(lines.form);
  const all = linesOf(lines.form);
  return (
    <div className="flex items-center gap-1 pr-2">
      <div className="min-w-0 flex-1">
        <ContextMenuItem hint={t('formation.lines.open.hint')} keepOpen onSelect={onOpen}>
          <span data-testid="formation-lines-open" className="flex items-center gap-1.5">{t('formation.lines.title')}<LineCount on={all.filter(isOn).length} total={all.length} /><ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" /></span>
        </ContextMenuItem>
      </div>
      <InfoHint hint={t('formation.lines.info')} />
    </div>
  );
}

/** Menünün alt sayfası: geri, gruplar ve çizgiler */
export function FormationLinesPage({ lines, onBack }: { lines: LineScope; onBack: () => void }) {
  const t = useT();
  const top = useRef<HTMLDivElement>(null);
  // Açan satır kayboldu: odak menüde kalsın (Escape ve ok tuşları)
  // „Geri“ de kaybolur: ayrılırken aynı şey
  useEffect(() => {
    const menu = top.current?.closest<HTMLElement>('[role="menu"]');
    menu?.focus({ preventScroll: true });
    return () => menu?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={top}>
      <ContextMenuItem hint={t('formation.lines.back.hint')} keepOpen onSelect={onBack}>
        <span className="flex items-center gap-1.5"><ChevronLeft className="size-3.5" aria-hidden="true" />{t('formation.lines.back')}</span>
      </ContextMenuItem>
      <ContextMenuSeparator />
      <FormationLinePicker {...lines} />
    </div>
  );
}

/** Bir formasyonun çizgileri: grup satırı (hepsi birden) ve çizgi başına düğme. Menü ve grafik ayarları aynı bileşeni kullanır (1230-A1.2) */
export function FormationLinePicker({ form, drawn }: LineScope) {
  const t = useT();
  const inMenu = useInContextMenu();
  const inSheet = useInPhoneSheet();
  const { name, full, about } = useLineTexts();
  const isOn = useChoice(form);
  const change = useAnalysisPrefsStore((s) => s.switchFormationLines);
  const options = useAnalysisPrefsStore((s) => s.entrySettings);
  const all = linesOf(form);
  const groups = [...new Set(all.map((l) => l.group))];
  const check = (state: boolean | 'mixed') => (inMenu ? { role: 'menuitemcheckbox' as const, 'aria-checked': state } : { role: 'checkbox' as const, 'aria-checked': state });
  return (
    <div data-testid="formation-line-picker" data-form={form}>
      {groups.map((g) => {
        const own = all.filter((l) => l.group === g);
        const on = own.filter(isOn).length;
        const whole = on === own.length;
        const state = on > 0 && !whole ? 'mixed' : whole;
        const label = groupName(t, g);
        const mark = { true: '✓', false: '', mixed: '–' }[String(state) as 'true' | 'false' | 'mixed'];
        return (
          <div key={g} role="group" aria-label={label} data-testid="line-group" data-group={g} className="pb-1.5">
            <div className="flex items-center gap-1 pr-2">
              <Tooltip content={t(whole ? 'formation.lines.groupOff.hint' : 'formation.lines.groupOn.hint')} className="min-w-0 flex-1 shrink">
                <button type="button" {...check(state)} onClick={() => change(form, own.map((l) => l.id), !whole)} className={cn(sheetRow(inSheet), 'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-foreground transition hover:bg-accent')}>
                  <span aria-hidden="true" className="w-3 shrink-0 text-xs">{mark}</span>
                  <span className="min-w-0 truncate"><Highlight text={label} /></span>
                  <LineCount on={on} total={own.length} className="ml-auto" />
                </button>
              </Tooltip>
              <InfoHint
                hint={
                  <span className="block" data-testid="line-group-info">
                    <span className="mb-1.5 block">{t(`formation.lines.group.${g}.hint` as MessageKey)}</span>
                    {own.map((l) => <span key={l.id} className="mt-1 block"><b>{name(l)}</b>{' '}<span className="text-muted-foreground">{about(l)}</span></span>)}
                  </span>
                }
              />
            </div>
            <div className="flex flex-wrap gap-1 pl-7 pr-2">
              {own.map((l) => {
                const lineOn = isOn(l);
                // Bu grafikte şimdi çizilmeyen çizgi (D beklenirken, yalnız çanakta …): kesik kenarlı, seçim yine geçerli
                const absent = drawn !== undefined && !(l.option && !options[l.option]) && l.keys.length > 0 && !l.keys.some((k) => drawn.has(k));
                return (
                  <Tooltip key={l.id} content={<span className="block"><b>{full(l)}</b><br />{about(l)}{absent && <><br /><span className="text-muted-foreground">{t('formation.lines.absent')}</span></>}</span>}>
                    <button
                      type="button"
                      {...check(lineOn)}
                      aria-label={full(l)}
                      data-testid="line-chip"
                      data-line={l.id}
                      data-absent={absent ? 'true' : undefined}
                      onClick={() => change(form, [l.id], !lineOn)}
                      className={cn(sheetRow(inSheet), 'inline-flex cursor-pointer items-center rounded-md border px-2 py-0.5 text-left text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        absent ? 'border-dashed border-muted-foreground/60' : 'border-transparent',
                        lineOn ? cn('text-foreground', !absent && 'bg-accent') : 'text-muted-foreground line-through opacity-70 hover:opacity-100')}
                    >
                      <Highlight text={name(l)} />
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        );
      })}
      {inMenu ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem hint={t('formation.lines.showAll.hint')} keepOpen onSelect={() => change(form, all.map((l) => l.id), true)}>{t('formation.lines.showAll')}</ContextMenuItem>
          <ContextMenuItem hint={t('formation.lines.tradeOnly.hint')} keepOpen onSelect={() => change(form, FORMATION_LINES[form].map((l) => l.id), false)}>{t('formation.lines.tradeOnly')}</ContextMenuItem>
        </>
      ) : (
        <div className="mt-1 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" hint={t('formation.lines.showAll.hint')} onClick={() => change(form, all.map((l) => l.id), true)}>{t('formation.lines.showAll')}</Button>
          <Button size="sm" variant="outline" hint={t('formation.lines.tradeOnly.hint')} onClick={() => change(form, FORMATION_LINES[form].map((l) => l.id), false)}>{t('formation.lines.tradeOnly')}</Button>
        </div>
      )}
    </div>
  );
}
