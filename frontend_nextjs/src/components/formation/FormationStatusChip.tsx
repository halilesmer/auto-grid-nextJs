'use client';

import { ArrowDown, ArrowUp, Check, Clock, Minus, X } from 'lucide-react';
import { endedOf } from '@/components/formation/CandidateList';
import { PHONE_BUTTON, PhoneFace } from '@/components/chart-page/phone/PhoneButton';
import { Button } from '@/components/ui/button';
import { useFormat, useT, type MessageKey } from '@/i18n';
import type { ScanHit } from '@/lib/formation/scan';
import { checkScore } from '@/lib/formation/score';
import type { Verdict } from '@/lib/formation/types';
import { cn } from '@/lib/utils';

/** Urteil als Symbol mit eigener Form je Urteil (nie nur Farbe): gültig ✓, ungültig ✗, im Aufbau Uhr */
const VERDICT_ICON: Record<Verdict, { icon: typeof Check; tone: string }> = {
  valid: { icon: Check, tone: 'text-success' },
  invalid: { icon: X, tone: 'text-danger' },
  forming: { icon: Clock, tone: 'text-warning' },
};

/**
 * Status-Taste der Telefon-Anordnung von /chart (UI-39): Seite und Urteil des gewählten Kandidaten; öffnet und schließt den Reiter „Bedingungen“.
 * Urteil und Zähler stehen im Namen (aria-label) und im Hinweis. Auf dem Desktop gibt es sie nicht (1225-A1): dort öffnet die rechte Leiste die Karte.
 */
export function FormationStatusChip({ hit, open, onToggle }: { hit: ScanHit | null; open: boolean; onToggle: () => void }) {
  const t = useT();
  const format = useFormat();
  const score = hit ? checkScore(hit.candidate) : null;
  const buy = hit?.candidate.side === 'buy';
  // Bitmiş işlem (1202-A3, 3. tahta): „geçerli“ yerine „bitti · sonuç“; işaret ve sözcük taşır, yalnız renk değil
  const ended = hit ? endedOf(hit) : null;
  const endedText = ended ? `${t('formation.ended')} · ${t(`formation.hist.result.${ended.kind}` as MessageKey)}${ended.r === null ? '' : ` ${format.number(ended.r, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })}`}` : null;
  const EndedIcon = ended ? { stop: X, breakeven: Minus, tp12: Check, tp123: Check, target: Check }[ended.kind] : null;
  const summary =
    hit && score
      ? `${t(`formation.side.${hit.candidate.side}` as MessageKey)} · ${endedText ?? t(`formation.verdict.${hit.candidate.verdict}` as MessageKey)} · ${t('formation.group.required')} ${score.requiredMet}/${score.requiredTotal} · ${t('formation.group.bonus')} ${score.bonusMet}/${score.bonusTotal}`
      : null;
  const VerdictIcon = hit ? VERDICT_ICON[hit.candidate.verdict] : null;
  return (
    <Button
      size="xs"
      variant="ghost"
      className={cn(PHONE_BUTTON.text, open && 'bg-accent')}
      hint={summary ? t(open ? 'formation.status.close.hint' : 'formation.status.open.hint', { summary }) : t('formation.status.empty.hint')}
      aria-label={summary ? `${t('formation.conditions')}: ${summary}` : t('formation.conditions')}
      aria-expanded={open}
      aria-controls={open ? 'formation-conditions' : undefined}
      disabled={!hit}
      data-testid="formation-status-chip"
      data-keep=""
      onClick={onToggle}
    >
      {hit && score && VerdictIcon ? (
        <>
          {buy ? <ArrowUp size={13} aria-hidden="true" className="text-success" /> : <ArrowDown size={13} aria-hidden="true" className="text-danger" />}
          {ended && EndedIcon ? (
            <EndedIcon size={13} aria-hidden="true" className={cn(ended.kind === 'stop' ? 'text-danger' : 'text-success')} data-testid="status-ended-icon" data-ended={ended.kind} />
          ) : (
            <VerdictIcon.icon size={13} aria-hidden="true" className={VerdictIcon.tone} data-testid="status-verdict-icon" data-verdict={hit.candidate.verdict} />
          )}
          {ended && ended.r !== null ? (
            // simgenin yanında işaretli R (1206-A17); renk tek başına taşımaz, eksi/artı işareti ve simge de var
            <span className={cn('text-xs font-semibold tabular-nums', ended.kind === 'stop' ? 'text-danger' : 'text-success')} data-testid="status-ended-r">
              {format.number(ended.r, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })}
            </span>
          ) : null}
        </>
      ) : null}
      <PhoneFace id="conditions" icon={null} />
    </Button>
  );
}
