'use client';

import { DismissibleAlert as Alert } from '@/components/ui/alert';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { MAX_TOTAL_BARS, type MissingRange } from '@/lib/analysis/candles';

const REASON_KEYS: Record<string, MessageKey> = {
  unavailable: 'analysis.data.reason.unavailable',
  error: 'analysis.data.reason.error',
  busy: 'analysis.data.reason.busy',
  syncing: 'analysis.data.reason.syncing',
  invalid: 'analysis.data.reason.invalid',
};
/** So viele Bereiche werden einzeln genannt, der Rest gezählt */
const LISTED = 5;

/**
 * Pflicht-Hinweis zur Datenqualität (ohne Schalter, docs/analyse-regeln.md §3): welche Teilbereiche fehlen, warum und wann zuletzt
 * geprüft wurde; dazu Kerzenlimit und volle Datenbank. Ein Hinweis „gekürzt / ältere Kerzen beim Scrollen“ steht hier nicht mehr
 * (1216-A2.2, vorher Chip 1107-A21.12): den Stand zeigt die Anzeige am linken Rand des Charts (OlderEdgeMark).
 */
export function DataQualityBanner({
  missing,
  dbFull,
  loadedFrom,
  calendar = false,
  limit = false,
}: {
  missing: MissingRange[];
  dbFull: boolean;
  loadedFrom: number | null;
  /** W1 oder MN: die fehlenden Bereiche sind D1-Lücken, der Chart zeichnet keine Lückenplätze */
  calendar?: boolean;
  /** Gesamtgrenze MAX_TOTAL_BARS erreicht: bleibt stehen */
  limit?: boolean;
}) {
  const t = useT();
  const fmt = useFormat();
  if (missing.length === 0 && !dbFull && !limit) return null;
  return (
    <div className="space-y-2" data-testid="data-quality">
      {missing.length > 0 && (
        <Alert tone="warning" className="pointer-events-auto" dismissKey={missing.map((m) => `${m.from}-${m.to}-${m.reason}`).join('|')} title={t('analysis.data.missing.title', { n: missing.length })}>
          <p>{t(calendar ? 'analysis.data.missing.textCalendar' : 'analysis.data.missing.text')}</p>
          <ul className="mt-1.5 space-y-0.5 font-mono text-xs tabular-nums" data-testid="missing-ranges">
            {missing.slice(0, LISTED).map((m) => (
              <li key={`${m.from}-${m.to}-${m.reason}`}>
                {fmt.mt5DateTime(m.from)} – {fmt.mt5DateTime(m.to)} · {t(REASON_KEYS[m.reason] ?? 'analysis.data.reason.other')}
                {m.checked_at ? ` · ${t('analysis.data.checked', { at: fmt.dateTime(m.checked_at * 1000) })}` : ''}
              </li>
            ))}
            {missing.length > LISTED && <li>{t('analysis.data.more', { n: missing.length - LISTED })}</li>}
          </ul>
        </Alert>
      )}
      {limit && loadedFrom !== null && (
        <Alert tone="warning" className="pointer-events-auto" dismissKey={String(loadedFrom)} title={t('analysis.data.limit.title')}>
          {t('analysis.data.limit.text', { from: fmt.mt5DateTime(loadedFrom), max: fmt.number(MAX_TOTAL_BARS) })}
        </Alert>
      )}
      {dbFull && (
        <Alert tone="warning" className="pointer-events-auto" title={t('analysis.data.dbFull.title')}>
          {t('analysis.data.dbFull.text')}
        </Alert>
      )}
    </div>
  );
}

