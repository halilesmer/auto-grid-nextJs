'use client';

import { Loader2, RefreshCw } from 'lucide-react';
import { PhoneButton } from '@/components/chart-page/phone/PhoneButton';
import { ScanIcon } from '@/components/formation/ScanIcon';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { stampText, type TfState } from '@/lib/formation/manualScan';

/**
 * Search control of the formation row (1218-A1): for the product and timeframe of the chart. Not searched: a small icon button, no text.
 * Searched: "Search again", with the mark "new candle · old" when a candle closed after the search. While a search runs the row shows the note.
 * `lastAt`: clock of the tab (ms) of the last search of this pair, null = never.
 */
export function FormationScanControl({ state, symbol, tf, lastAt, onSearch }: { state: TfState; symbol: string; tf: string; lastAt: number | null; onSearch: () => void }) {
  const t = useT();
  if (state === 'scanning') return null;
  const last = lastAt ? stampText(lastAt) : t('formation.manual.never');
  if (state === 'none') {
    return (
      <Button
        size="icon-xs"
        variant="ghost"
        className="size-7 shrink-0 rounded-md border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20"
        hint={t('formation.manual.search.hint', { symbol, tf, last })}
        aria-label={t('formation.manual.search.aria', { symbol, tf })}
        data-testid="formation-scan"
        onClick={onSearch}
      >
        <ScanIcon size={16} />
      </Button>
    );
  }
  const stale = state === 'stale';
  return (
    <>
      {stale && <StaleMark />}
      <Button
        size="xs"
        variant={stale ? 'primary' : 'outline'}
        hint={`${t('formation.manual.again.hint', { symbol, tf, last })}${stale ? `\n${t('formation.manual.stale.line')}` : ''}`}
        data-testid="formation-rescan"
        onClick={onSearch}
      >
        <RefreshCw size={12} aria-hidden="true" />
        {t('formation.manual.again')}
      </Button>
    </>
  );
}

/** Marke „Neue Kerze · alt“ einer Suche, nach der eine Kerze geschlossen hat */
export function StaleMark() {
  const t = useT();
  return (
    <Tooltip content={t('formation.manual.stale.hint')} role="presentation">
      <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-warning/15 px-2 text-[11px] text-warning" data-testid="formation-stale">{t('formation.manual.stale')}</span>
    </Tooltip>
  );
}

/**
 * „Ara“ in der Telefon-Anordnung (UI-39): dieselbe Suche als feste Taste in der Zeile der Zeiteinheiten; veraltet = gefüllt (die Marke steht in der Formationsreihe).
 * Ohne Produkt oder außerhalb der Formations-Zeiteinheiten ist sie aus und der Hinweis nennt den Grund.
 */
export function PhoneScanButton({ state, symbol, tf, lastAt, onSearch }: { state: TfState; symbol: string | null; tf: string | null; lastAt: number | null; onSearch: () => void }) {
  const t = useT();
  if (!symbol || !tf) return <PhoneButton kind="top" id="search" icon={<ScanIcon size={16} />} disabled hint={t('phone.search.off.hint')} data-testid="phone-scan-off" />;
  if (state === 'scanning') return <PhoneButton kind="top" id="search" icon={<Loader2 aria-hidden="true" className="motion-safe:animate-spin text-primary" />} disabled hint={t('phone.search.scanning.hint')} data-testid="phone-scan-running" />;
  const last = lastAt ? stampText(lastAt) : t('formation.manual.never');
  const first = state === 'none', stale = state === 'stale';
  const again = `${t('formation.manual.again.hint', { symbol, tf, last })}${stale ? `\n${t('formation.manual.stale.line')}` : ''}`;
  return (
    <PhoneButton
      kind="top"
      id="search"
      icon={first ? <ScanIcon size={16} /> : <RefreshCw aria-hidden="true" />}
      className={stale ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90' : 'text-primary'}
      hint={first ? t('formation.manual.search.hint', { symbol, tf, last }) : again}
      aria-label={first ? t('formation.manual.search.aria', { symbol, tf }) : t('formation.manual.again')}
      data-testid={first ? 'formation-scan' : 'formation-rescan'}
      onClick={onSearch}
    />
  );
}
