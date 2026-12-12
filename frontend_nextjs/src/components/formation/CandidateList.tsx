'use client';

import { ArrowDown, ArrowUp, Check, Minus, X } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { endedLabelOf, type EndedLabel } from '@/lib/formation/historyView';
import type { ScanHit } from '@/lib/formation/scan';
import type { Verdict } from '@/lib/formation/types';
import { cn } from '@/lib/utils';

const PILL: Record<Verdict, string> = {
  valid: 'border-success/40 bg-success/10 text-success',
  invalid: 'border-danger/40 bg-danger/10 text-danger',
  forming: 'border-warning/40 bg-warning/10 text-warning',
};

export function VerdictPill({ verdict, testId = 'verdict-pill' }: { verdict: Verdict; testId?: string }) {
  const t = useT();
  return (
    <span data-testid={testId} data-verdict={verdict} className={cn('whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs', PILL[verdict])}>
      {t(`formation.verdict.${verdict}` as MessageKey)}
    </span>
  );
}

const ENDED_ICON = { stop: X, breakeven: Minus, tp12: Check, tp123: Check, target: Check } as const;

/** Bitmiş işlemin etiketi (1202-A3): geçerli formasyonda "geçerli" yerine "bitti · sonuç"; işaret ve sözcük taşır, yalnız renk değil */
export const endedOf = (hit: ScanHit): EndedLabel | null => (hit.candidate.verdict === 'valid' ? endedLabelOf(hit.candidate) : null);

export function EndedPill({ ended, withResult = true, testId = 'ended-pill' }: { ended: EndedLabel; withResult?: boolean; testId?: string }) {
  const t = useT();
  const format = useFormat();
  const Icon = ENDED_ICON[ended.kind];
  const r = withResult && ended.r !== null ? ` ${format.number(ended.r, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })}` : '';
  return (
    <Tooltip content={t('formation.hist.ended.hint')} role="presentation">
      <span data-testid={testId} data-ended={ended.kind} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs', ended.kind === 'stop' ? 'border-danger/40 bg-danger/10 text-danger' : 'border-success/40 bg-success/10 text-success')}>
        <Icon size={10} strokeWidth={3} aria-hidden="true" />
        {t('formation.ended')} · {t(`formation.hist.result.${ended.kind}` as MessageKey)}{r}
      </span>
    </Tooltip>
  );
}

/** Kandidaten der gewählten Formation und Zeiteinheit als Umschalter (Seite · Urteil); der Chart zeigt immer nur den gewählten. */
export function CandidateList({ hits, selected, onSelect }: { hits: readonly ScanHit[]; selected: ScanHit | null; onSelect: (hit: ScanHit) => void }) {
  const t = useT();
  const format = useFormat();
  return (
    <div className="flex flex-wrap gap-1.5 px-3 py-2" role="group" aria-label={t('formation.cand.label')} data-testid="candidate-list">
      {hits.map((hit) => {
        const title = `${t(`formation.form.${hit.form}` as MessageKey)} ${t(`formation.side.${hit.candidate.side}` as MessageKey)}`;
        const buy = hit.candidate.side === 'buy';
        const veto = hit.candidate.checks.some((c) => c.veto && c.state === 'met');
        // Perfect AB=CD (1208-A8): die Zeile ABCD-29 gibt es nur am Perfect und nur, wenn die Einstellung sie verlangt
        const perfect = hit.candidate.checks.some((c) => c.id === 'ABCD-29' && c.state === 'met');
        // Uzayan AB=CD (1208-A8): die Zeile ABCD-30 trägt die Stufe (1,382 oder 1,618)
        const stage = hit.candidate.checks.find((c) => c.id === 'ABCD-30')?.value;
        const extended = stage === undefined ? null : { k: format.number(stage, { maximumFractionDigits: 3 }) };
        return (
          <Tooltip key={`${hit.form}-${hit.tf}-${hit.candidate.side}`} content={[t('formation.cand.item.hint', { title, tf: hit.tf }), ...(perfect ? [t('formation.mark.perfect.hint')] : []), ...(extended ? [t('formation.mark.extended.hint', extended)] : []), ...(veto ? [t('formation.mark.veto.hint')] : [])].join(' ')} role="presentation">
            <button
              type="button"
              aria-pressed={hit === selected}
              data-testid="candidate-item"
              onClick={() => onSelect(hit)}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                hit === selected && 'bg-muted',
              )}
            >
              {buy ? <ArrowUp size={12} aria-hidden="true" className="text-success" /> : <ArrowDown size={12} aria-hidden="true" className="text-danger" />}
              <span>{t(`formation.side.${hit.candidate.side}` as MessageKey)}</span>
              {endedOf(hit) ? <EndedPill ended={endedOf(hit)!} withResult={false} testId="candidate-ended" /> : <VerdictPill verdict={hit.candidate.verdict} />}
              {perfect && (
                <span data-testid="perfect-badge" className="whitespace-nowrap rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary">
                  {t('formation.mark.perfect')}
                </span>
              )}
              {extended && (
                <span data-testid="extended-badge" className="whitespace-nowrap rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs text-warning">
                  {t('formation.mark.extended', extended)}
                </span>
              )}
              {veto && (
                <span data-testid="veto-badge" className="whitespace-nowrap rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-xs text-danger">
                  {t('formation.mark.veto')}
                </span>
              )}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
