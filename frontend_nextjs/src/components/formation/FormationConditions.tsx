'use client';

import { CandidateList, type EnteredCandidates } from '@/components/formation/CandidateList';
import { EnteredMarkLines } from '@/components/formation/EnteredMarkLines';
import { FormationChecklist } from '@/components/formation/FormationChecklist';
import { FormationRulesShortcut } from '@/components/formation/FormationRulesShortcut';
import { FormationTrade } from '@/components/formation/FormationTrade';
import { ScanIcon } from '@/components/formation/ScanIcon';
import { TfChips } from '@/components/formation/TfChips';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import type { TfState } from '@/lib/formation/manualScan';
import type { ContextTimeframe } from '@/lib/formation/params';
import type { ScanHit } from '@/lib/formation/scan';

/** Reiter „Bedingungen“ der Seitenleiste: Kandidaten als Umschalter, darunter die Checkliste des gewählten. */
/** 1218-A1: the manual search of the product shown in the card */
export interface ManualSearch {
  symbol: string;
  /** Timeframe of the chart (a formation timeframe) or null */
  tf: ContextTimeframe | null;
  states: Readonly<Record<ContextTimeframe, TfState>>;
  counts: Readonly<Partial<Record<ContextTimeframe, number>>>;
  onSearch: (tf: ContextTimeframe) => void;
}

export function FormationConditions({ list, hit, loading, tf, digits, active, onSelect, onActive, nowSec, noneSelected = false, entered, price = null, manual }: {
  list: readonly ScanHit[];
  hit: ScanHit | null;
  loading: boolean;
  tf: string;
  /** Nachkommastellen des Symbols (für Preise und Pips im Handelsblock); null, solange unbekannt */
  digits: number | null;
  active: readonly string[] | null;
  onSelect: (hit: ScanHit) => void;
  onActive: (ids: string[] | null) => void;
  /** Jetzt in MT5-Sekunden (Grafikzeit), für „vor … “ im Handelsblock (1213-A30) */
  nowSec?: () => number;
  /** Candidates exist, but none is selected because none is valid (1215-A1.2) */
  noneSelected?: boolean;
  /** „İşleme girdim“ (FRM-77): Zustand der Pillen und Ballon */
  entered?: EnteredCandidates;
  /** Aktueller Preis (Schluss der laufenden M15-Kerze), für den Abstand eines Emirs */
  price?: number | null;
  manual?: ManualSearch;
}) {
  const t = useT();
  const unsearched = manual?.tf != null && manual.states[manual.tf] === 'none';
  const chips = manual && (
    <div className="space-y-1.5 border-t border-border px-3 py-2" data-testid="conditions-tf-chips">
      <span className="block text-[11px] text-muted-foreground">{t('formation.manual.panel.tfs', { symbol: manual.symbol })}</span>
      <TfChips symbol={manual.symbol} states={manual.states} counts={manual.counts} selected={manual.tf} onPick={manual.onSearch} />
    </div>
  );
  if (manual && manual.tf && unsearched) {
    // Not searched: a box with the button instead of the empty list; the chips below search the other timeframes
    return (
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="conditions-panel" id="formation-conditions">
        <div className="m-3 flex flex-col items-start gap-2.5 rounded-lg border border-dashed border-border bg-card p-3.5" data-testid="conditions-not-searched">
          <span className="text-xs font-semibold">{t('formation.manual.panel.title', { symbol: manual.symbol, tf: manual.tf })}</span>
          <span className="text-xs leading-relaxed text-muted-foreground">{t('formation.manual.panel.text')}</span>
          <Button size="sm" variant="primary" hint={t('formation.manual.panel.button.hint', { symbol: manual.symbol, tf: manual.tf })} data-testid="conditions-scan" onClick={() => manual.onSearch(manual.tf as ContextTimeframe)}>
            <ScanIcon size={16} />
            {t('formation.manual.panel.button', { tf: manual.tf })}
          </Button>
        </div>
        {chips}
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="conditions-panel" id="formation-conditions">
      {list.length > 0 && <CandidateList hits={list} selected={hit} onSelect={onSelect} entered={entered} />}
      {list.length === 0 && !noneSelected && (
        <p className="px-3 py-2 text-xs text-muted-foreground" data-testid="candidate-empty">
          {loading ? t('formation.scan.loading') : t('formation.empty.list', { tf })}
        </p>
      )}
      {hit ? (
        <>
          {entered && entered.infoOf(hit) && <EnteredMarkLines hit={hit} info={entered.infoOf(hit)!} digits={digits} price={price} />}
          <FormationRulesShortcut form={hit.form} />
          <FormationTrade hit={hit} digits={digits} nowSec={nowSec} />
          <FormationChecklist hit={hit} active={active} onActive={onActive} />
        </>
      ) : !loading && (
        <p className="p-3 text-xs text-muted-foreground" data-testid={noneSelected ? 'conditions-none-valid' : undefined}>{noneSelected ? t('formation.empty.noneValid') : t('formation.empty.text', { tf })}</p>
      )}
      {chips}
    </div>
  );
}
