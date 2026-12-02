'use client';

import { useResetConfirm } from '@/components/ResetConfirm';
import { useId, useState } from 'react';
import { Check, ChevronDown, Save, Trash2 } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuGroup, DropdownMenuItem, useDropdownClose } from '@/components/ui/dropdown-menu';
import { InputField } from '@/components/ui/InputField';
import { NumberInput } from '@/components/ui/NumberInput';
import { FieldLabel, Tooltip } from '@/components/ui/tooltip';
import { SaveTemplateModal } from './FibSettingsDialog';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { DEFAULT_TREND_SETTINGS, EWO_SOURCES, LEG_MEASURES, LEG_MULTS, TREND_LIMITS, TREND_RULES, ruleHasNoSize, type EwoSource, type LegMeasure, type TrendRule, type TrendSettings } from '@/lib/formation/params';
import { useTrendConfirm } from '@/hooks/useTrendConfirm';
import { ewoPairValid, legSummary, trendFingerprint } from '@/lib/formation/trdPath';
import { templateEqualTo, trendSummaryParts } from '@/lib/formation/trendTemplates';
import { cn } from '@/lib/utils';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';

const fieldClass = 'w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground';

function Segmented<T extends string | number>({ label, hint, value, options, onChange, disabled = false, testId }: {
  label: string; hint: string; value: T; options: { value: T; label: string; hint: string }[]; onChange: (v: T) => void; disabled?: boolean; testId?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', disabled && 'opacity-50')} data-testid={testId}>
      <FieldLabel label={label} hint={hint} className="text-xs font-medium text-muted-foreground" />
      <div role="group" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1">
        {options.map((o) => (
          <Button key={o.value} size="sm" variant={o.value === value ? 'secondary' : 'ghost'} aria-pressed={o.value === value} hint={o.hint} disabled={disabled} onClick={() => onChange(o.value)}>{o.label}</Button>
        ))}
      </div>
    </div>
  );
}

/** Ganze Zahl: Wert wird erst übernommen, wenn die Eingabe in den Grenzen liegt (tippen bleibt möglich). */
function IntField({ name, value, limit, onCommit }: { name: 'ewoFast' | 'ewoSlow' | 'atrPeriod' | 'legBars'; value: number; limit: { min: number; max: number }; onCommit: (n: number) => void }) {
  const t = useT();
  const key = `cw.trend.${name}` as MessageKey;
  return (
    <InputField label={t(key)} hint={t(`${key}.hint` as MessageKey)}>
      <NumberInput
        className={fieldClass}
        data-testid={`trend-${name}`}
        value={value}
        min={limit.min}
        max={limit.max}
        step={1}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (e.target.value !== '' && Number.isInteger(n) && n >= limit.min && n <= limit.max) onCommit(n);
        }}
      />
    </InputField>
  );
}

type Formatter = ReturnType<typeof useFormat>;
type Translate = ReturnType<typeof useT>;

/** Menü satırının özeti: kural · boyut · EWO · ATR · renk değişimi · uzun bacak (1201-T1.3). Aynı metin ipucunda ve üzerine yaz onayında görünür. */
export function trendSummaryText(s: TrendSettings, t: Translate, fmt: Formatter): string {
  const p = trendSummaryParts(s);
  return [
    t(`cw.trend.rule.${p.rule}` as MessageKey),
    p.minSize === null ? null : t('cw.trend.template.sum.minSize', { value: fmt.number(p.minSize) }),
    p.ewo && t('cw.trend.template.sum.ewo', { fast: p.ewo.fast, slow: p.ewo.slow, source: t(`cw.trend.template.sum.src.${p.ewo.source}` as MessageKey) }),
    t('cw.trend.template.sum.atr', { value: p.atrPeriod }),
    t(`cw.trend.closes.${p.changeCloses}` as MessageKey),
    p.leg && t(`cw.trend.leg.summary.${p.leg.kind}` as MessageKey, { value: fmt.number(p.leg.value, { maximumFractionDigits: 3 }) }),
  ].filter(Boolean).join(' · ');
}

function TemplateRow({ name, summary, active, onApply, onDelete }: { name: string; summary: string; active: boolean; onApply: () => void; onDelete: () => void }) {
  const t = useT(), close = useDropdownClose();
  return (
    <div className="group flex items-center" data-testid="trend-template-row" data-active={active}>
      <div className="min-w-0 flex-1">
        <DropdownMenuItem data-testid="trend-template-apply" icon={<Check className={cn('size-4', !active && 'opacity-0')} aria-hidden="true" />} hint={`${summary}. ${t('cw.trend.template.apply.hint')}`} onSelect={onApply}>
          <span className="block truncate">{name}</span>
          <span className="block truncate text-[11px] text-muted-foreground" data-testid="trend-template-summary">{summary}</span>
        </DropdownMenuItem>
      </div>
      <Tooltip content={t('cw.trend.template.delete.hint')}>
        <button type="button" data-testid="trend-template-delete" aria-label={t('cw.trend.template.delete', { name })} className="rounded-md p-1.5 text-muted-foreground hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100" onClick={() => { close(); onDelete(); }}>
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}

/** Einstellungen des Trendzugs; Linie und Formationen rechnen damit; gespeichert im Browser. */
export function TrendSettingsPanel() {
  const t = useT(), fmt = useFormat(), id = useId();
  const draft = useAnalysisPrefsStore((st) => st.trendDraft);
  const applied = useAnalysisPrefsStore((st) => st.trend);
  const setTrend = useAnalysisPrefsStore((st) => st.setTrend);
  const setAppliedTrend = useAnalysisPrefsStore((st) => st.setAppliedTrend);
  const reset = useAnalysisPrefsStore((st) => st.resetTrend);
  const applyTrend = useAnalysisPrefsStore((st) => st.applyTrend);
  const revertTrend = useAnalysisPrefsStore((st) => st.revertTrend);
  // Nur im Modus Formation rechnen Formationen, Suche und Alarm mit den Werten: dort bestätigt der Nutzer (FRM-42). In Setup und Frei gilt jede Änderung sofort, auf der angewendeten Einstellung; ein offener Entwurf aus Formation wird dort weder gezeigt noch angewendet (R1-03).
  const confirm = useTrendConfirm();
  const { confirmReset, resetDialog } = useResetConfirm();
  const s = confirm ? draft : applied;
  const templates = useAnalysisPrefsStore((st) => st.trendTemplates);
  const saveTemplate = useAnalysisPrefsStore((st) => st.saveTrendTemplate);
  const deleteTemplate = useAnalysisPrefsStore((st) => st.deleteTrendTemplate);
  const applyTemplate = useAnalysisPrefsStore((st) => st.applyTrendTemplate);
  const [saveOpen, setSaveOpen] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  // Tek seçili ad (Fibonacci penceresi gibi, en çok bir ✓): null = henüz seçilmedi, açılışta değerleri aynı olan ilk şablon; '' = seçili yok
  const [picked, setPicked] = useState<string | null>(null);
  const set = <K extends keyof TrendSettings>(key: K, value: TrendSettings[K]) => { setPicked(''); (confirm ? setTrend : setAppliedTrend)({ [key]: value }); };
  const dirty = confirm && trendFingerprint(s) !== trendFingerprint(applied);
  // ✓ yalnız seçili şablonun değerleri hâlâ panelle aynıysa durur (başka sekme ya da Geri al değeri değiştirmiş olabilir)
  const stillSame = !!picked && !!templates[picked] && trendFingerprint(templates[picked]) === trendFingerprint(s);
  const current = picked === null ? templateEqualTo(templates, s) : (stillSame && picked) || '';
  const names = Object.keys(templates).sort((a, b) => a.localeCompare(b, 'tr'));
  const apply = (name: string) => { setPicked(name); if (confirm) applyTemplate(name); else setAppliedTrend(templates[name]); };
  const legApplied = legSummary(applied);
  const appliedText = [
    t(`cw.trend.rule.${applied.rule}` as MessageKey),
    ruleHasNoSize(applied.rule) ? null : `${fmt.number(applied.minSize)} ATR`,
    t(`cw.trend.closes.${applied.changeCloses}` as MessageKey),
    legApplied && t(`cw.trend.leg.summary.${legApplied.kind}` as MessageKey, { value: fmt.number(legApplied.value, { maximumFractionDigits: 3 }) }),
  ].filter(Boolean).join(' · ');
  return (
    <div className="grid min-w-0 gap-4 p-3 text-sm" data-testid="trend-settings-panel">
    {dirty && (
      <div role="status" className="sticky top-0 z-10 grid gap-2 rounded-md border border-primary/40 bg-card p-2.5 shadow-sm text-xs" data-testid="trend-confirm">
        <p><b className="font-semibold">{t('cw.trend.confirm.title')}</b><br /><span className="text-muted-foreground">{t('cw.trend.confirm.body', { applied: appliedText })}</span></p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="primary" hint={t('cw.trend.confirm.apply.hint')} data-testid="trend-confirm-apply" onClick={applyTrend}>{t('cw.trend.confirm.apply')}</Button>
          <Button size="sm" variant="outline" hint={t('cw.trend.confirm.revert.hint')} data-testid="trend-confirm-revert" onClick={() => { setPicked(null); revertTrend(); }}>{t('cw.trend.confirm.revert')}</Button>
        </div>
      </div>
    )}
      <div className="grid gap-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('cw.trend.group.line')}</h3>
        <InputField label={t('cw.trend.rule')} hint={t('cw.trend.rule.hint')}>
          <select aria-label={t('cw.trend.rule')} data-testid="trend-rule" className={fieldClass} value={s.rule} onChange={(e) => set('rule', e.target.value as TrendRule)}>
            {TREND_RULES.map((r) => <option key={r} value={r}>{t(`cw.trend.rule.${r}` as MessageKey)}</option>)}
          </select>
        </InputField>
        <InputField label={t('cw.trend.minSize')} hint={t('cw.trend.minSize.hint')} className={cn(ruleHasNoSize(s.rule) && 'opacity-50')}>
          <div className="flex items-center gap-3">
            <input type="range" aria-label={t('cw.trend.minSize')} data-testid="trend-minSize" className="h-6 min-w-0 flex-1 accent-foreground" {...TREND_LIMITS.minSize} disabled={ruleHasNoSize(s.rule)} value={s.minSize} onChange={(e) => set('minSize', Number(e.target.value))} />
            <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums">{fmt.number(s.minSize)} ATR</span>
          </div>
        </InputField>
        <InputField label={t('cw.trend.ewoRetreat')} hint={t('cw.trend.ewoRetreat.hint')} className={cn(s.rule !== 'filter' && 'opacity-50')}>
          <div className="flex items-center gap-3">
            <input type="range" aria-label={t('cw.trend.ewoRetreat')} data-testid="trend-ewoRetreat" className="h-6 min-w-0 flex-1 accent-foreground" {...TREND_LIMITS.ewoRetreat} disabled={s.rule !== 'filter'} value={s.ewoRetreat} onChange={(e) => set('ewoRetreat', Number(e.target.value))} />
            <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums">{fmt.number(s.ewoRetreat, { minimumFractionDigits: 1 })}</span>
          </div>
        </InputField>
        <Segmented<number>
          label={t('cw.trend.closes')} hint={t('cw.trend.closes.hint')} value={s.changeCloses} onChange={(v) => set('changeCloses', v)}
          options={[1, 2].map((n) => ({ value: n, label: t(`cw.trend.closes.${n}` as MessageKey), hint: t(`cw.trend.closes.${n}.hint` as MessageKey) }))}
        />
        <Segmented<EwoSource>
          label={t('cw.trend.ewoSource')} hint={t('cw.trend.ewoSource.hint')} value={s.ewoSource} onChange={(v) => set('ewoSource', v)} disabled={s.rule === 'groesse'} testId="trend-ewoSource"
          options={EWO_SOURCES.map((x) => ({ value: x, label: t(`cw.trend.ewoSource.${x}` as MessageKey), hint: t(`cw.trend.ewoSource.${x}.hint` as MessageKey) }))}
        />
        <div className="grid grid-cols-3 gap-2">
          <IntField name="ewoFast" value={s.ewoFast} limit={TREND_LIMITS.ewoFast} onCommit={(n) => set('ewoFast', n)} />
          <IntField name="ewoSlow" value={s.ewoSlow} limit={TREND_LIMITS.ewoSlow} onCommit={(n) => set('ewoSlow', n)} />
          <IntField name="atrPeriod" value={s.atrPeriod} limit={TREND_LIMITS.atrPeriod} onCommit={(n) => set('atrPeriod', n)} />
        </div>
        {!ewoPairValid(s) && <p role="alert" className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs" data-testid="trend-ewo-invalid">{t('cw.trend.ewoInvalid')}</p>}
      </div>
      <div className="grid gap-3" data-testid="trend-leg-group">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('cw.trend.group.leg')}</h3>
        <InputField label={t('cw.trend.legMeasure')} hint={t('cw.trend.legMeasure.hint')}>
          <select aria-label={t('cw.trend.legMeasure')} data-testid="trend-legMeasure" className={fieldClass} value={s.legMeasure} onChange={(e) => set('legMeasure', e.target.value as LegMeasure)}>
            {LEG_MEASURES.map((m) => <option key={m} value={m}>{t(`cw.trend.legMeasure.${m}` as MessageKey)}</option>)}
          </select>
        </InputField>
        {s.legMeasure === 'mult' && (
          <Segmented<number>
            label={t('cw.trend.legMult')} hint={t('cw.trend.legMult.hint')} value={s.legMult} onChange={(v) => set('legMult', v)} testId="trend-legMult"
            options={LEG_MULTS.map((x) => ({ value: x, label: t(`cw.trend.legMult.${x}` as MessageKey), hint: t(`cw.trend.legMult.${x}.hint` as MessageKey) }))}
          />
        )}
        {s.legMeasure === 'atr' && (
          <InputField label={t('cw.trend.legAtr')} hint={t('cw.trend.legAtr.hint')}>
            <div className="flex items-center gap-3">
              <input type="range" aria-label={t('cw.trend.legAtr')} data-testid="trend-legAtr" className="h-6 min-w-0 flex-1 accent-foreground" {...TREND_LIMITS.legAtr} value={s.legAtr} onChange={(e) => set('legAtr', Number(e.target.value))} />
              <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums">{fmt.number(s.legAtr)} ATR</span>
            </div>
          </InputField>
        )}
        {s.legMeasure === 'bars' && (
          <IntField name="legBars" value={s.legBars} limit={TREND_LIMITS.legBars} onCommit={(n) => set('legBars', n)} />
        )}
        {s.legMeasure === 'off' && <p className="text-xs text-muted-foreground" data-testid="trend-leg-off-note">{t('cw.trend.legMeasure.off.note')}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu label={t('cw.trend.template')} hint={t('cw.trend.template.hint')} side="top" align="left" size="sm" floating panelClassName="max-h-[60dvh] w-72 sm:w-[22rem] max-w-[calc(100vw-2rem)] overflow-y-auto" triggerProps={{ 'data-testid': 'trend-template-menu' }} icon={<span className="inline-flex items-center gap-2">{t('cw.trend.template')}<ChevronDown className="size-3.5" aria-hidden="true" /></span>}>
          <DropdownMenuGroup>
            <DropdownMenuItem data-testid="trend-template-save-as" icon={<Save className="size-4" aria-hidden="true" />} hint={t('cw.trend.template.saveAs.hint')} onSelect={() => setSaveOpen(true)}>{t('cw.trend.template.saveAs')}</DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuGroup className="max-h-64 overflow-y-auto">
            {names.length === 0
              ? <p className="px-2 py-1.5 text-xs text-muted-foreground" data-testid="trend-template-empty">{t('cw.trend.template.empty')}</p>
              : names.map((n) => <TemplateRow key={n} name={n} summary={trendSummaryText(templates[n], t, fmt)} active={current === n} onApply={() => apply(n)} onDelete={() => setDeleting(n)} />)}
          </DropdownMenuGroup>
        </DropdownMenu>
        <Button size="sm" variant="outline" hint={t('cw.trend.reset.hint')} data-testid="trend-reset" onClick={() => confirmReset('trendSettings', confirm ? 'later' : 'now', () => { setPicked(''); if (confirm) reset(); else setAppliedTrend(DEFAULT_TREND_SETTINGS); })}>{t('cw.trend.reset')}</Button>
      </div>
      {saveOpen && <SaveTemplateModal id={id} names={names} title={t('cw.trend.template.saveTitle')} testPrefix="trend" summaries={(n) => templates[n] ? { current: trendSummaryText(templates[n], t, fmt), next: trendSummaryText(s, t, fmt) } : null} onClose={() => setSaveOpen(false)} onSave={(n) => { saveTemplate(n, s); setPicked(n); setSaveOpen(false); }} />}
      {deleting && <ConfirmModal open title={t('cw.trend.template.deleteTitle')} message={t('cw.trend.template.deleteMessage', { name: deleting })} confirmHint={t('cw.trend.template.deleteConfirm.hint')} variant="danger" onClose={() => setDeleting(null)} onConfirm={() => { deleteTemplate(deleting); if (picked === deleting) setPicked(''); setDeleting(null); }} />}
      {resetDialog}
    </div>
  );
}
