'use client';

import { ScanSearch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import type { AskPhase } from '@/hooks/useFormationAsk';

interface FormationAskStripProps {
  phase: AskPhase;
  symbol: string;
  onYes: () => void;
  onNo: () => void;
  onRetry: () => void;
}

/**
 * Dünne Leiste im Hinweisbereich unter der Kopfleiste (1114-A1.1; wie früher der Ladehinweis, so bleibt die Höhe der Kopfleiste gleich): fragt, ob für das Symbol nach Formationen gesucht wird,
 * und zeigt den Fehler mit „Tekrar dene“. Kein Modal: der Chart bleibt bedienbar. Die laufende Suche zeigt sie nicht (1216-A2.1): das tun die Formationsreihe
 * („Formasyonlar aranıyor…“) und die Karte; die Leiste kam sonst bei jedem Produktwechsel für einige Sekunden über den Chart.
 */
export function FormationAskStrip({ phase, symbol, onYes, onNo, onRetry }: FormationAskStripProps) {
  const t = useT();
  if (phase === 'idle' || phase === 'declined' || phase === 'running') return null;
  const shell = 'pointer-events-auto w-fit max-w-full overflow-hidden rounded-lg border border-border bg-card/95 text-xs shadow-sm backdrop-blur';
  const failed = phase === 'failed';
  return (
    <div className={shell} data-testid={failed ? 'formation-ask-failed' : 'formation-ask'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5">
        <span className="flex min-w-[12rem] flex-1 items-center gap-2">
          <ScanSearch size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0">{failed ? t('formation.ask.failed', { symbol }) : t('formation.ask.question', { symbol })}</span>
        </span>
        <span className="flex gap-1.5">
          {failed ? (
            <Button size="xs" variant="outline" hint={t('formation.ask.retry.hint')} data-testid="formation-ask-retry" onClick={onRetry}>{t('formation.ask.retry')}</Button>
          ) : (
            <>
              <Button size="xs" variant="primary" hint={t('formation.ask.yes.hint')} data-testid="formation-ask-yes" onClick={onYes}>{t('formation.ask.yes')}</Button>
              <Button size="xs" variant="outline" hint={t('formation.ask.no.hint')} data-testid="formation-ask-no" onClick={onNo}>{t('formation.ask.no')}</Button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}
