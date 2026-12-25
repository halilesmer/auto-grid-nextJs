'use client';

import { ArrowDown, ArrowUp, Check, Minus, X } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { resultKindOfMark, type PillInfo } from '@/lib/formation/enteredTrade';
import { endedLabelOf, type EndedLabel, type ResultKind } from '@/lib/formation/historyView';
import { linkOfMark } from '@/lib/formation/mt5Match';
import type { ScanHit } from '@/lib/formation/scan';
import type { Verdict } from '@/lib/formation/types';
import { cn } from '@/lib/utils';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';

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
/** Inhalt der Pille eines Treffers nach Zustand: Urteil (noch nicht gekennzeichnet), Emir, Handel, geänderter Einstieg (FRM-77) */
function EnteredPillBody({ info, hit, price }: { info: PillInfo; hit: ScanHit; price: string | null }) {
  const t = useT();
  const mt5 = useEnteredMt5Store((s) => linkOfMark(info.mark, s.links) !== null);
  const cls = 'whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs';
  if (info.state === 'ask') return <VerdictPill verdict={hit.candidate.verdict} />;
  if (info.state === 'order') return <span data-testid="entered-pill-body" className={cn(cls, 'border-dashed border-foreground bg-card text-foreground')}>{mt5 ? t('entered.pill.mt5Order') : t('entered.pill.order', { price: price ?? '' })}</span>;
  if (info.state === 'in') return <span data-testid="entered-pill-body" className={cn(cls, 'border-foreground bg-foreground text-background')}>{mt5 ? t('entered.pill.mt5In') : t('entered.pill.in')}</span>;
  if (info.state === 'done' && info.mark) {
    // wie `EndedPill`: Zeichen und Wort, sobald die Suche das Ende kennt, steht dort dieselbe Marke
    const kind = resultKindOfMark(info.mark) as ResultKind;
    const Icon = ENDED_ICON[kind];
    return (
      <span data-testid="entered-pill-body" data-ended={kind} className={cn(cls, 'inline-flex items-center gap-1', kind === 'stop' ? 'border-danger/40 bg-danger/10 text-danger' : 'border-success/40 bg-success/10 text-success')}>
        <Icon size={10} strokeWidth={3} aria-hidden="true" />
        {t('entered.done', { result: t(`formation.hist.result.${kind}` as MessageKey) })}
      </span>
    );
  }
  if (info.state === 'out') return <span data-testid="entered-pill-body" className={cn(cls, 'border-border bg-muted text-muted-foreground')}>{t('entered.result.exit')}</span>;
  return <span data-testid="entered-pill-body" className={cn(cls, 'border-warning/40 bg-warning/10 text-warning')}>{t('entered.pill.moved')}</span>;
}

/** Die Pille des gewählten Treffers als eigener Knopf: öffnet den Ballon (kein Knopf im Knopf) */
function EnteredPill({ info, hit, price, keys, onClick }: { info: PillInfo; hit: ScanHit; price: string | null; keys: { order: string; trade: string | null }; onClick: (rect: DOMRect) => void }) {
  const t = useT();
  const mt5 = useEnteredMt5Store((s) => linkOfMark(info.mark, s.links) !== null);
  const hint = { ask: t('entered.pill.ask.hint'), order: t(mt5 ? 'entered.pill.mt5Order.hint' : 'entered.pill.order.hint'), in: t(mt5 ? 'entered.pill.mt5In.hint' : 'entered.pill.in.hint'), out: t('entered.pill.out.hint'), done: t('entered.pill.done.hint'), moved: t('entered.pill.moved.hint') }[info.state];
  return (
    <Tooltip content={hint} role="presentation">
      <button
        type="button"
        data-testid="entered-pill"
        data-state={info.state}
        data-order-key={keys.order}
        data-trade-key={keys.trade ?? undefined}
        aria-haspopup="menu"
        onClick={(e) => onClick(e.currentTarget.getBoundingClientRect())}
        className="cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <EnteredPillBody info={info} hit={hit} price={price} />
      </button>
    </Tooltip>
  );
}

/** Zustand eines Treffers für die Pille: `info` (null = nichts zu fragen) und der Handler, der den Ballon öffnet */
export interface EnteredCandidates {
  infoOf: (hit: ScanHit) => PillInfo | null;
  onPill: (hit: ScanHit, rect: DOMRect) => void;
  /** Preis des Emirs, schon formatiert */
  priceOf: (info: PillInfo) => string | null;
  /** Schlüssel der Kennzeichen dieses Treffers (Emir und Handel); steht als `data-*` an der Pille, Tests lesen sie dort */
  keysOf: (hit: ScanHit) => { order: string; trade: string | null };
}

export function CandidateList({ hits, selected, onSelect, entered }: { hits: readonly ScanHit[]; selected: ScanHit | null; onSelect: (hit: ScanHit) => void; entered?: EnteredCandidates }) {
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
        const tip = [t('formation.cand.item.hint', { title, tf: hit.tf }), ...(perfect ? [t('formation.mark.perfect.hint')] : []), ...(extended ? [t('formation.mark.extended.hint', extended)] : []), ...(veto ? [t('formation.mark.veto.hint')] : [])].join(' ');
        const info = hit === selected ? (entered?.infoOf(hit) ?? null) : null;
        // Nur die Pille des gewählten Treffers ist ein eigener Knopf (kein Knopf im Knopf); auf einem anderen Treffer wählt der erste Klick nur
        const badges = (
          <>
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
          </>
        );
        // Ein nicht gewählter, gekennzeichneter Treffer zeigt seinen Zustand ohne eigenen Knopf (der erste Klick wählt nur)
        const marked = hit === selected ? null : (entered?.infoOf(hit) ?? null);
        const ended = endedOf(hit);
        let pillNode = <VerdictPill verdict={hit.candidate.verdict} />;
        if (ended) pillNode = <EndedPill ended={ended} withResult={false} testId="candidate-ended" />;
        else if (marked && marked.state !== 'ask') pillNode = <EnteredPillBody info={marked} hit={hit} price={entered!.priceOf(marked)} />;
        return (
          <div
            key={`${hit.form}-${hit.tf}-${hit.candidate.side}`}
            data-testid="candidate-item"
            data-selected={hit === selected ? 'true' : undefined}
            className={cn('inline-flex items-center gap-1.5 rounded-md border border-border text-xs transition-colors', hit === selected && 'bg-muted')}
          >
            <Tooltip content={tip} role="presentation">
              <button
                type="button"
                aria-pressed={hit === selected}
                data-testid="candidate-select"
                onClick={() => onSelect(hit)}
                className={cn('inline-flex cursor-pointer items-center gap-1.5 rounded-md py-1 pl-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', info ? 'pr-1' : 'pr-2')}
              >
                {buy ? <ArrowUp size={12} aria-hidden="true" className="text-success" /> : <ArrowDown size={12} aria-hidden="true" className="text-danger" />}
                <span>{t(`formation.side.${hit.candidate.side}` as MessageKey)}</span>
                {!info && pillNode}
                {!info && badges}
              </button>
            </Tooltip>
            {info && entered && (
              <>
                <EnteredPill info={info} hit={hit} price={entered.priceOf(info)} keys={entered.keysOf(hit)} onClick={(rect) => entered.onPill(hit, rect)} />
                <Tooltip content={tip} role="presentation">
                  <span className="inline-flex items-center gap-1.5 pr-2">{badges}</span>
                </Tooltip>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
