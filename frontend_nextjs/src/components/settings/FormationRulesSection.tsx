'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { useFormat, useT, type MessageKey } from '@/i18n';
import {
  ABCD_DEEPEST_C,
  ABCD_PERFECT,
  DEFAULT_FORMATION_RULES,
  HARMONIC_ENTRY_MODES,
  rulesDiffCount,
  rulesFingerprint,
  type FormationRules,
  type FormationRulesTab,
  type GartleyC,
  type HarmonicEntryMode,
} from '@/lib/formation/rules';
import { cn } from '@/lib/utils';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';
import { AbcdDepthDrawing, EntryDrawing, ExtendedDrawing, GartleyDrawing, LibraDrawing, OboDrawing, PerfectDrawing } from './FormationRuleDrawings';
import { PrefLoadBadge, PrefStatusBadge, usePrefsLock } from './parts';

export type { FormationRulesTab };
export const FORMATION_RULES_TABS: readonly FormationRulesTab[] = ['abcd', 'gar', 'but', 'lib', 'obo'];

const D = DEFAULT_FORMATION_RULES;

/** Wie lange der Rahmen um die Einstellung steht, die ein Zahnrad der Karte meint */
const FLASH_MS = 3000;
export const FLASH = 'rounded-lg outline-none data-[flash]:ring-2 data-[flash]:ring-primary data-[flash]:ring-offset-4 data-[flash]:ring-offset-card';

/** Einstellung ins Blickfeld holen, fokussieren und kurz umrahmen; ein gesperrtes Bedienelement gibt den Fokus an den Rahmen */
export function flash(el: HTMLElement) {
  // Mitte statt Rand: die haftende Fußleiste unten würde sonst den unteren Teil verdecken
  el.scrollIntoView({ block: 'center' });
  const control = el.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled), [role="switch"]:not(:disabled)');
  (control ?? el).focus({ preventScroll: true });
  el.dataset.flash = 'true';
  window.setTimeout(() => delete el.dataset.flash, FLASH_MS);
}

/** Bir seçenek (role=radio, aria-checked); kural kitabı değerinde „Kural kitabı“ etiketi taşır, seçili olsun olmasın */
export function Choice({ testId, on, label, hint, book, onClick, desc, disabled }: { testId: string; on: boolean; label: ReactNode; hint: string; book: boolean; onClick: () => void; desc?: string; disabled?: boolean }) {
  const t = useT();
  const mark = book && (
    <span data-testid="frules-book" className="ml-2 rounded-full border border-secondary/60 px-1.5 text-[10px] font-normal text-secondary">
      {t('sdlg.frules.book')}
    </span>
  );
  return (
    <Tooltip content={hint} className={desc ? 'w-full' : undefined}>
      <button
        type="button"
        role="radio"
        aria-checked={on}
        data-testid={testId}
        onClick={onClick}
        disabled={disabled}
        className={cn(
          // gesperrt: Zeiger fällt durch auf den Hinweis, der sagt, warum
          'cursor-pointer text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none',
          desc
            ? 'flex w-full items-start gap-3 rounded-lg border px-3 py-2.5'
            : 'inline-flex min-h-9 items-center rounded-lg border px-3.5 text-sm',
          on ? 'border-primary bg-primary/15 text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
        )}
      >
        {desc ? (
          <>
            <span aria-hidden="true" className={cn('mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px]', on ? 'border-primary' : 'border-muted-foreground/60')}>
              {on && <span className="size-2 rounded-full bg-primary" />}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm text-foreground">{label}{mark}</span>
              <span className="text-xs text-muted-foreground">{desc}</span>
            </span>
          </>
        ) : (
          <span className={on ? 'font-semibold' : undefined}>{label}{mark}</span>
        )}
      </button>
    </Tooltip>
  );
}

export function Card({ title, children, drawing }: { title: ReactNode; children: ReactNode; drawing: ReactNode }) {
  return (
    <section className="grid gap-5 rounded-xl border border-border bg-card p-4 md:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex min-w-0 flex-col gap-3">
        <h4 className="text-sm font-semibold">{title}</h4>
        {children}
      </div>
      <div>{drawing}</div>
    </section>
  );
}

export default function FormationRulesSection({ tab }: { tab: FormationRulesTab }) {
  const t = useT();
  const f = useFormat();
  const applied = useAnalysisPrefsStore((s) => s.formationRules);
  const draft = useAnalysisPrefsStore((s) => s.formationRulesDraft);
  const setRules = useAnalysisPrefsStore((s) => s.setFormationRules);
  const apply = useAnalysisPrefsStore((s) => s.applyFormationRules);
  const revert = useAnalysisPrefsStore((s) => s.revertFormationRules);
  const reset = useAnalysisPrefsStore((s) => s.resetFormationRules);
  const status = useUserPrefsStore((s) => s.status.formation_rules);
  const { lock } = usePrefsLock('formation_rules');

  const root = useRef<HTMLFieldSetElement>(null);
  const target = useSettingsDialogStore((s) => s.ruleTarget);
  useEffect(() => {
    if (!target || target.tab !== tab) return;
    const el = target.setting && root.current?.querySelector<HTMLElement>(`[data-setting="${target.setting}"]`);
    if (el) flash(el);
    useSettingsDialogStore.getState().clearRuleTarget();
  }, [target, tab]);

  const diff = rulesDiffCount(draft);
  const pending = rulesFingerprint(draft) !== rulesFingerprint(applied);
  const pct = (n: number) => t('sdlg.frules.pct', { n: f.number(n, { maximumFractionDigits: 1 }) });
  const depthPct = (v: number) => pct(Math.round(v * 1000) / 10);

  // Yazma başarısız olursa depo uygulanmış değeri geri alır ve taslağı da eski hâline getirir; kullanıcının seçimi kaybolmasın diye taslak geri konur
  const attempt = useRef<FormationRules | null>(null);
  useEffect(() => {
    if (status === 'failed' && attempt.current) {
      useAnalysisPrefsStore.getState().setFormationRules(attempt.current);
      attempt.current = null;
    } else if (status === 'saved') attempt.current = null;
  }, [status]);

  const onApply = () => {
    attempt.current = draft;
    apply();
  };
  const put = <K extends keyof FormationRules>(key: K, value: FormationRules[K]) => () => setRules({ [key]: value } as Partial<FormationRules>);

  const entryDesc = (m: HarmonicEntryMode) => t(`sdlg.frules.entry.${m}.desc` as MessageKey);
  const gartleyOptions: { value: GartleyC; label: string; hint: string }[] = [
    { value: 'x886', label: t('sdlg.frules.gar.x886'), hint: t('sdlg.frules.gar.x886.hint') },
    { value: 'abcd', label: t('sdlg.frules.gar.abcd', { pct: depthPct(Math.min(draft.abcdDeepestC, 0.886)) }), hint: t('sdlg.frules.gar.abcd.hint') },
  ];
  const reach = Math.round((1 - draft.abcdDeepestC) * 1000) / 10;

  return (
    <fieldset ref={root} disabled={lock !== null} className={cn('m-0 min-w-0 border-0 p-0', lock && 'opacity-50')} data-testid="frules" data-tab={tab}>
      <div className="flex flex-wrap items-center justify-between gap-3 py-4">
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span data-testid="frules-diff" className={cn(diff > 0 && 'font-semibold text-primary')}>
            {diff > 0 ? t('sdlg.frules.diff', { count: diff }) : t('sdlg.frules.nodiff')}
          </span>
          {lock && <PrefLoadBadge prefKey="formation_rules" lock={lock} />}
        </div>
        <Button variant="outline" size="sm" data-testid="frules-reset" disabled={diff === 0} onClick={reset} hint={t(diff === 0 ? 'sdlg.frules.reset.disabled.hint' : 'sdlg.frules.reset.hint')}>
          {t('sdlg.frules.reset')}
        </Button>
      </div>

      <div className="flex flex-col gap-4 pb-4">
        {tab === 'abcd' && (
          <Card title={t('sdlg.frules.abcd.title')} drawing={<AbcdDepthDrawing depth={draft.abcdDeepestC} pct={pct} />}>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{t('sdlg.frules.abcd.desc')}</p>
            <div role="radiogroup" aria-label={t('sdlg.frules.abcd.title')} data-setting="abcdDeepestC" tabIndex={-1} className={cn(FLASH, 'flex flex-wrap gap-2')}>
              {ABCD_DEEPEST_C.map((v) => (
                <Choice
                  key={v}
                  testId={`frules-abcdDeepestC-${v}`}
                  on={draft.abcdDeepestC === v}
                  label={depthPct(v)}
                  hint={v === 1 ? t('sdlg.frules.abcd.opt100.hint') : t('sdlg.frules.abcd.opt.hint', { pct: depthPct(v) })}
                  book={v === D.abcdDeepestC}
                  onClick={put('abcdDeepestC', v)}
                />
              ))}
            </div>
            <div className="text-xs text-muted-foreground" data-testid="frules-abcd-reach">
              {reach > 0 ? t('sdlg.frules.abcd.reach', { pct: f.number(reach / 100, { maximumFractionDigits: 3 }) }) : t('sdlg.frules.abcd.reach.none')}
            </div>
          </Card>
        )}

        {tab === 'abcd' && (
          <Card title={t('sdlg.frules.extended.title')} drawing={<ExtendedDrawing on={draft.abcdExtended} extendEliminated={draft.abcdExtendEliminated} />}>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{t('sdlg.frules.extended.desc')}</p>
            <div data-setting="abcdExtended" tabIndex={-1} className={FLASH}>
              <Switch id="frules-abcdExtended" checked={draft.abcdExtended} onChange={(v) => setRules({ abcdExtended: v })} label={t('sdlg.frules.extended.switch')} hint={t('sdlg.frules.extended.switch.hint')} />
            </div>
            {/* 1212-A22.2: ohne Uzayan AB=CD ohne Wirkung, darum sichtbar, aber gesperrt (wie libM15NeedsH4). Kein „Kural kitabı“: das Buch verlängert nicht */}
            <div className={cn('flex flex-col gap-2 border-l-2 border-border pl-3', !draft.abcdExtended && 'opacity-50')}>
              <div className="text-[13px] font-semibold">{t('sdlg.frules.extended.elim.title')}</div>
              <div role="radiogroup" aria-label={t('sdlg.frules.extended.elim.title')} data-setting="abcdExtendEliminated" tabIndex={-1} className={cn(FLASH, 'flex flex-col gap-2')}>
                {([true, false] as const).map((v) => {
                  const key = v ? 'extends' : 'stays';
                  return (
                    <Choice
                      key={key}
                      testId={`frules-abcdExtendEliminated-${v}`}
                      on={draft.abcdExtendEliminated === v}
                      disabled={!draft.abcdExtended}
                      label={
                        <>
                          {t(`sdlg.frules.extended.elim.${key}`)}
                          {v === D.abcdExtendEliminated && (
                            <span className="ml-2 rounded-full border border-border px-1.5 text-[10px] font-normal text-muted-foreground">{t('sdlg.frules.extended.elim.default')}</span>
                          )}
                        </>
                      }
                      desc={t(`sdlg.frules.extended.elim.${key}.desc`)}
                      hint={t(draft.abcdExtended ? `sdlg.frules.extended.elim.${key}.hint` : 'sdlg.frules.extended.elim.disabled.hint')}
                      book={false}
                      onClick={put('abcdExtendEliminated', v)}
                    />
                  );
                })}
              </div>
            </div>
            <p className="text-xs text-secondary">{t('sdlg.frules.extended.book')}</p>
          </Card>
        )}

        {tab === 'abcd' && (
          <Card title={t('sdlg.frules.perfect.title')} drawing={<PerfectDrawing mode={draft.abcdPerfect} />}>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{t('sdlg.frules.perfect.desc')}</p>
            <div role="radiogroup" aria-label={t('sdlg.frules.perfect.title')} data-setting="abcdPerfect" tabIndex={-1} className={cn(FLASH, 'flex flex-wrap gap-2')}>
              {ABCD_PERFECT.map((m) => (
                <Choice
                  key={m}
                  testId={`frules-abcdPerfect-${m}`}
                  on={draft.abcdPerfect === m}
                  label={t(`sdlg.frules.perfect.${m}` as MessageKey)}
                  hint={t(`sdlg.frules.perfect.${m}.hint` as MessageKey)}
                  book={m === D.abcdPerfect}
                  onClick={put('abcdPerfect', m)}
                />
              ))}
            </div>
            <div className="text-xs text-muted-foreground" data-testid="frules-perfect-desc">{t(`sdlg.frules.perfect.${draft.abcdPerfect}.desc` as MessageKey)}</div>
          </Card>
        )}

        {tab === 'gar' && (
          <Card title={t('sdlg.frules.gar.title')} drawing={<GartleyDrawing follow={draft.gartleyC === 'abcd'} abcdDepth={draft.abcdDeepestC} pct={pct} />}>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{t('sdlg.frules.gar.desc')}</p>
            <div role="radiogroup" aria-label={t('sdlg.frules.gar.title')} data-setting="gartleyC" tabIndex={-1} className={cn(FLASH, 'flex flex-wrap gap-2')}>
              {gartleyOptions.map((o) => (
                <Choice key={o.value} testId={`frules-gartleyC-${o.value}`} on={draft.gartleyC === o.value} label={o.label} hint={o.hint} book={o.value === D.gartleyC} onClick={put('gartleyC', o.value)} />
              ))}
            </div>
          </Card>
        )}

        {tab === 'but' && (
          <Card title={t('sdlg.frules.entry.title')} drawing={<EntryDrawing mode={draft.harmonicEntry} />}>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{t('sdlg.frules.entry.desc')}</p>
            <div role="radiogroup" aria-label={t('sdlg.frules.entry.title')} data-setting="harmonicEntry" tabIndex={-1} className={cn(FLASH, 'flex flex-col gap-2')}>
              {HARMONIC_ENTRY_MODES.map((m) => (
                <Choice
                  key={m}
                  testId={`frules-harmonicEntry-${m}`}
                  on={draft.harmonicEntry === m}
                  label={t(`sdlg.frules.entry.${m}` as MessageKey)}
                  desc={entryDesc(m)}
                  hint={entryDesc(m)}
                  book={m === D.harmonicEntry}
                  onClick={put('harmonicEntry', m)}
                />
              ))}
            </div>
            <div className="rounded-lg bg-background px-3 py-2 text-xs text-foreground" data-testid="frules-entry-result">
              {t('sdlg.frules.entry.result', { text: t(`sdlg.frules.entry.sum.${draft.harmonicEntry}` as MessageKey) })}
            </div>
          </Card>
        )}

        {tab === 'lib' && (
          <Card title={t('sdlg.tab.lib')} drawing={<LibraDrawing m15={draft.libM15} h4={draft.libM15NeedsH4} />}>
            <div data-setting="libM15" tabIndex={-1} className={FLASH}>
              <Switch id="frules-libM15" checked={draft.libM15} onChange={(v) => setRules({ libM15: v })} label={t('sdlg.frules.lib.m15')} hint={t('sdlg.frules.lib.m15.hint')} />
            </div>
            <div className="pl-4">
              <div data-setting="libM15NeedsH4" tabIndex={-1} className={FLASH}>
                <Switch
                  id="frules-libM15NeedsH4"
                  checked={draft.libM15NeedsH4}
                  disabled={!draft.libM15}
                  onChange={(v) => setRules({ libM15NeedsH4: v })}
                  label={t('sdlg.frules.lib.h4')}
                  hint={t(draft.libM15 ? 'sdlg.frules.lib.h4.hint' : 'sdlg.frules.lib.h4.disabled.hint')}
                />
              </div>
            </div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{t('sdlg.frules.lib.desc')}</p>
            <p className="text-xs text-secondary">{t('sdlg.frules.lib.book')}</p>
          </Card>
        )}

        {tab === 'obo' && (
          <Card title={t('sdlg.tab.obo')} drawing={<OboDrawing rules={draft} />}>
            <div data-setting="oboM15" tabIndex={-1} className={FLASH}>
              <Switch id="frules-oboM15" checked={draft.oboM15} onChange={(v) => setRules({ oboM15: v })} label={t('sdlg.frules.obo.obo')} hint={t('sdlg.frules.obo.obo.hint')} />
            </div>
            <div data-setting="tdfM15" tabIndex={-1} className={FLASH}>
              <Switch id="frules-tdfM15" checked={draft.tdfM15} onChange={(v) => setRules({ tdfM15: v })} label={t('sdlg.frules.obo.tdf')} hint={t('sdlg.frules.obo.tdf.hint')} />
            </div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{t('sdlg.frules.obo.desc')}</p>
            <p className="text-xs text-secondary">{t('sdlg.frules.obo.book')}</p>
          </Card>
        )}
      </div>

      <div className="sticky -bottom-2 -mx-1 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background px-1 py-3">
        <div className="flex max-w-xl flex-col gap-1 text-xs text-muted-foreground">
          {pending && <span data-testid="frules-pending" className="text-warning">{t('sdlg.frules.pending')}</span>}
          <span>{t('sdlg.frules.foot')}</span>
        </div>
        <div className="flex items-center gap-2">
          <PrefStatusBadge prefKey="formation_rules" />
          <Button variant="outline" data-testid="frules-cancel" disabled={!pending} onClick={revert} hint={t(pending ? 'sdlg.frules.cancel.hint' : 'sdlg.frules.cancel.disabled.hint')}>
            {t('sdlg.frules.cancel')}
          </Button>
          <Button variant="primary" data-testid="frules-apply" disabled={!pending} onClick={onApply} hint={t(pending ? 'sdlg.frules.apply.hint' : 'sdlg.frules.apply.disabled.hint')}>
            {t('sdlg.frules.apply')}
          </Button>
        </div>
      </div>
    </fieldset>
  );
}
