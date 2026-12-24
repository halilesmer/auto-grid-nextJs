'use client';

import { ChevronDown, CircleDashed, Clock, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { DropdownMenu, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { useT, type MessageKey } from '@/i18n';
import type { ContextTimeframe } from '@/lib/formation/params';
import { checkScore } from '@/lib/formation/score';
import { formState, hitsCount, reasonOf, SCAN_FORMATIONS, type HitState, type ScanFormation, type ScanHit } from '@/lib/formation/scan';
import { cn } from '@/lib/utils';

const BADGE_TONE = { success: 'bg-success/15 text-success', warning: 'bg-warning/15 text-warning' } as const;

/** `tone` (1215-A1): the badge takes the colour of the state of its formation; the default stays green (favorites bar, timeframe row) */
export function CountBadge({ count, active, tone = 'success' }: { count: number; active: boolean; tone?: keyof typeof BADGE_TONE }) {
  if (count === 0) return null;
  return (
    <span
      data-testid="hit-badge"
      data-tone={tone}
      className={cn(
        'ml-1 inline-block min-w-[14px] rounded-full px-1 text-center text-[10px] font-semibold leading-[14px]',
        active ? 'bg-black/15 text-current' : BADGE_TONE[tone],
      )}
    >
      {count}
    </span>
  );
}

export const segment = 'inline-flex h-7 shrink-0 cursor-pointer items-center rounded-[5px] px-1.5 text-xs transition-colors';
export const idle = 'text-muted-foreground hover:bg-accent hover:text-foreground';

/**
 * Die Formationsknöpfe (1215-A1): je Formation ein Auge (im Chart zeigen/ausblenden) und ein Name (nur diese wählen). Mit `onlyWithHits` zeigt die Reihe nur Formationen mit gezähltem Treffer auf `tf`
 * (Badge) und die gewählte; Formationen mit nur ungültigen oder frühen Kandidaten stehen im Menü dahinter (UI-25).
 * Ohne Kandidat steht `emptyNote` statt der Knöpfe. Ohne `onlyWithHits` gelten alle Formationen wie bisher.
 */
export type EmptyNote = {
  text: string;
  /** searching: die Suche läuft oder startet gleich (mit Drehsymbol); none: gesucht, kein Kandidat; off: nicht gesucht (1117-C1.1 A) */
  state: 'searching' | 'none' | 'off';
};

export function FormationForms({
  hits,
  tf,
  form,
  onForm,
  eyeOn,
  onEye,
  onlyWithHits = false,
  emptyNote,
  optionHint,
}: {
  hits: readonly ScanHit[];
  tf: ContextTimeframe;
  /** Gewählte Formation; null: keine gültige Formation (1215-A1.2) */
  form: ScanFormation | null;
  /** Name geklickt: nur diese Formation wählen und zeigen */
  onForm: (form: ScanFormation) => void;
  /** Steht die Zeichnung der Formation im Chart? */
  eyeOn: (form: ScanFormation) => boolean;
  /** Auge geklickt: Formation im Chart zeigen oder ausblenden (Auswahl und Karte bleiben) */
  onEye: (form: ScanFormation) => void;
  onlyWithHits?: boolean;
  /** Kurzer Hinweis, wenn auf `tf` kein Treffer steht (nur mit `onlyWithHits`); der Aufrufer übersetzt ihn */
  emptyNote?: EmptyNote;
  /** Eigener Hinweistext je Namensknopf (der Standard sagt „über alle Zeiteinheiten“, was mit `onlyWithHits` nicht gilt) */
  optionHint?: (params: { form: string; count: number }) => string;
}) {
  const t = useT(), phone = useInPhoneFrame();
  if (!onlyWithHits) return <FormButtons names={SCAN_FORMATIONS} hits={hits} form={form} onForm={onForm} eyeOn={eyeOn} onEye={onEye} optionHint={optionHint} />;
  // A candidate is any analysis of the formation on `tf`, also an invalid or a forming one without badge: the conditions explain why it fails
  const candidates = SCAN_FORMATIONS.filter((x) => hits.some((h) => h.form === x && h.tf === tf));
  if (candidates.length === 0) {
    if (!emptyNote) return null;
    return (
      <span className="inline-flex items-center gap-1.5 px-1 text-xs text-muted-foreground" data-testid="formation-forms-empty" data-state={emptyNote.state} role="status">
        {emptyNote.state === 'searching' && <Loader2 size={12} className="shrink-0 motion-safe:animate-spin" aria-hidden="true" />}
        {emptyNote.text}
      </span>
    );
  }
  // Die Reihe zeigt gültige, im Aufbau befindliche und nahe Kandidaten (1113-A4) und die gewählte; die übrigen stehen im Menü dahinter (UI-25)
  const counted = candidates.filter((x) => x === form || formState(hits, x, tf)?.state !== 'other');
  const rest = candidates.filter((x) => !counted.includes(x));
  const restEyes = rest.filter((x) => eyeOn(x)).length;
  return (
    <>
      <FormButtons names={counted} hits={hits} tf={tf} form={form} onForm={onForm} eyeOn={eyeOn} onEye={onEye} optionHint={optionHint} />
      {rest.length > 0 && (
        <DropdownMenu
          label={t('formation.forms.more', { count: rest.length })}
          hint={t('formation.forms.more.hint')}
          variant="ghost"
          size="xs"
          align="left"
          panelClassName="w-64 p-1.5"
          floating
          triggerProps={{ 'data-testid': 'formation-forms-more', className: phone ? cn(PHONE_CHIP, 'px-2 text-[10px]') : cn(segment, idle, 'h-6 gap-0.5 rounded-[5px] px-1.5 text-xs') }}
          icon={
            <>
              {!phone && counted.length === 0 && <span>{t('formation.forms.candidates')}</span>}
              {restEyes > 0 && (
                <span className="mr-0.5 inline-flex items-center gap-0.5 text-primary" data-testid="formation-more-eyes">
                  <Eye size={12} aria-hidden="true" />
                  <span className="tabular-nums text-[11px]">{restEyes}</span>
                </span>
              )}
              {phone ? <span>{t('formation.forms.more', { count: rest.length })}</span> : <span className="tabular-nums text-[11px]">{rest.length}</span>}
              <ChevronDown size={13} aria-hidden="true" />
            </>
          }
        >
          <div className="px-3 pb-1 pt-0.5 text-[11px] text-muted-foreground">{t('formation.forms.more.caption')}</div>
          {rest.map((x) => {
            const name = t(`formation.form.${x}` as MessageKey);
            const best = formState(hits, x, tf);
            const score = best ? checkScore(best.hit.candidate) : null;
            const reason = best ? reasonOf(best.hit) : null;
            const on = eyeOn(x);
            return (
              <div key={x} className="flex items-center gap-0.5">
                <Tooltip content={t(on ? 'formation.forms.item.eye.hide.hint' : 'formation.forms.item.eye.show.hint', { form: name })} role="presentation">
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={t(on ? 'formation.forms.eye.hide' : 'formation.forms.eye.show', { form: name })}
                    data-testid={`formation-more-eye-${x}`}
                    onClick={() => onEye(x)}
                    className={cn('inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent', on ? 'text-primary' : 'text-muted-foreground')}
                  >
                    {on ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
                  </button>
                </Tooltip>
                <div className="min-w-0 flex-1">
                  <DropdownMenuItem icon={null} hint={t('formation.forms.item.hint', { form: name })} data-testid={`formation-more-${x}`} onSelect={() => onForm(x)}>
                    <span className="flex w-full items-center justify-between gap-3">
                      <span>{name}</span>
                      <span className="text-[11px] tabular-nums text-muted-foreground" data-testid={`formation-more-why-${x}`}>
                        {score && `${score.requiredMet}/${score.requiredTotal}`}
                        {reason && ` · ${t(reason.kind === 'exclusion' ? 'formation.forms.reason.exclusion' : 'formation.forms.reason.missing', { id: reason.id })}`}
                      </span>
                    </span>
                  </DropdownMenuItem>
                </div>
              </div>
            );
          })}
        </DropdownMenu>
      )}
    </>
  );
}

/** Telefon-Anordnung (UI-39): 34 px hohe Taste mit Rahmen */
const PHONE_CHIP = 'h-[34px] shrink-0 gap-0.5 rounded-lg border border-border bg-muted text-foreground';

/** Zustandsfarbe (1113-A4): grün gültig, amber im Aufbau/nah dran, sonst primär */
const STATE_ICON = { forming: Clock, near: CircleDashed } as const;
const STATE_TEXT = { valid: 'text-success', forming: 'text-warning', near: 'text-warning', none: 'text-primary' } as const;
const STATE_LINE = { valid: 'bg-success', forming: 'bg-warning', near: 'bg-warning', none: 'bg-primary' } as const;

function FormButtons({
  names,
  hits,
  tf,
  form,
  onForm,
  eyeOn,
  onEye,
  optionHint,
}: {
  names: readonly ScanFormation[];
  hits: readonly ScanHit[];
  /** Mit `tf` zählt das Badge nur diese Zeiteinheit, sonst alle */
  tf?: ContextTimeframe;
  form: ScanFormation | null;
  onForm: (form: ScanFormation) => void;
  eyeOn: (form: ScanFormation) => boolean;
  onEye: (form: ScanFormation) => void;
  optionHint?: (params: { form: string; count: number }) => string;
}) {
  const t = useT(), phone = useInPhoneFrame();
  return (
    <>
      {names.map((x) => {
        const count = hitsCount(hits, tf ? { form: x, tf } : { form: x });
        const name = t(`formation.form.${x}` as MessageKey);
        const selected = x === form;
        const on = eyeOn(x);
        const best = tf ? formState(hits, x, tf) : null;
        const state: HitState | null = best && best.state !== 'other' ? best.state : null;
        const score = best ? checkScore(best.hit.candidate) : null;
        const tone = state ?? 'none';
        const StateIcon = state === 'forming' || state === 'near' ? STATE_ICON[state] : null;
        const countHint = optionHint ? optionHint({ form: name, count }) : t('formation.form.option.hint', { form: name, count });
        const nameHint =
          state && score
            ? t('formation.forms.stateBtn.hint', { form: name, state: t(`formation.forms.state.${state}` as MessageKey), met: score.requiredMet, total: score.requiredTotal })
            : countHint;
        const EyeIcon = on ? Eye : EyeOff;
        let underline = 'h-px bg-border';
        if (selected) underline = cn('h-0.5', STATE_LINE[tone]);
        else if (on) underline = 'h-0.5 bg-muted-foreground';
        return (
          <span key={x} className={cn('relative inline-flex shrink-0 items-center', phone ? cn(PHONE_CHIP, 'flex-[1_0_auto] justify-center') : 'h-6')} data-testid={`formation-chip-${x}`} data-eye={on ? 'on' : 'off'} data-selected={selected ? 'true' : 'false'}>
            <Tooltip content={t(on ? 'formation.forms.eye.hide.hint' : 'formation.forms.eye.show.hint', { form: name })} role="presentation">
              <button
                type="button"
                aria-pressed={on}
                aria-label={t(on ? 'formation.forms.eye.hide' : 'formation.forms.eye.show', { form: name })}
                data-testid={`formation-eye-${x}`}
                onClick={() => onEye(x)}
                className={cn('inline-flex cursor-pointer items-center justify-center rounded-[5px] transition-colors hover:bg-accent', phone ? 'h-8 w-7' : 'size-[22px]', on ? STATE_TEXT[tone] : 'text-muted-foreground')}
              >
                <EyeIcon size={13} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip content={nameHint} role="presentation">
              <button
                type="button"
                aria-pressed={selected}
                aria-label={state && score ? t('formation.forms.aria', { form: name, state: t(`formation.forms.state.${state}` as MessageKey), met: score.requiredMet, total: score.requiredTotal }) : undefined}
                data-state={state ?? undefined}
                data-keep={selected ? '' : undefined}
                data-hidden={selected && !on ? '' : undefined}
                data-testid={`formation-form-${x}`}
                onClick={() => onForm(x)}
                className={cn('inline-flex cursor-pointer items-center gap-1 rounded-[5px] transition-colors', phone ? 'h-8 pl-0.5 pr-2 text-[10px]' : 'h-6 px-1.5 text-xs', ' hover:bg-accent hover:text-foreground', selected ? 'font-semibold text-foreground' : 'text-muted-foreground')}
              >
                {StateIcon && <StateIcon size={12} className={cn('shrink-0', STATE_TEXT[tone])} aria-hidden="true" />}
                {name}
                {state === 'near' && score && <span className="text-[10px] tabular-nums opacity-85">{score.requiredMet}/{score.requiredTotal}</span>}
                <CountBadge count={count} active={false} tone={state === 'forming' || state === 'near' ? 'warning' : 'success'} />
              </button>
            </Tooltip>
            {/* Gemeinsame Unterlinie von Auge und Name: gewählt = Zustandsfarbe, im Chart = grau, ausgeblendet = fein */}
            <span
              aria-hidden="true"
              data-testid={`formation-underline-${x}`}
              className={cn('pointer-events-none absolute inset-x-0.5 bottom-0 rounded-full', underline)}
            />
          </span>
        );
      })}
    </>
  );
}
