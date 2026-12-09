/**
 * Signatur der geschlossenen Daten je Zeiteinheit (FRM-21). Die Hintergrundsuche läuft neu, sobald sich die
 * Signatur einer Zeiteinheit ändert; so kommt eine neue D1/H4/H1-Kerze auch dann in die Suche, wenn M15 zuerst
 * nachgeladen hat. Die Live-Kerze (`liveFrom`) zählt nicht: ihre Werte sind vorläufig, auch wenn Zeit + Dauer
 * schon ≤ at ist. Erst das Nachladen macht sie zur geschlossenen Kerze und ändert damit die Signatur.
 * Lücken (`missing`) stehen nicht darin: sie trennen Fraktal-Nachbarn (FRM-33), darum hängt useFormationScan sie selbst an den Suchschlüssel.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { CANDLE_TIMEFRAMES, type CandleTimeframe } from './params';

/** Geschlossen: time + Dauer ≤ at (wie FormationContext.closedCount) und vor der Live-Kerze */
export function closedSignature(tf: CandleTimeframe, bars: readonly { time: number }[], liveFrom: number | null, at: number): string {
  const dur = TIMEFRAME_SEC[tf];
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const closed = bars[mid].time + dur <= at && (liveFrom === null || bars[mid].time < liveFrom);
    if (closed) lo = mid + 1;
    else hi = mid;
  }
  const last = lo > 0 ? bars[lo - 1].time : '-';
  return `${tf}:${lo}:${last}`;
}

/** Je Zeiteinheit mit Kerzen aus dem Worker, auch M5 (nur tiefere Zeiteinheit von M15): ohne M5-Kerzen bis zur Suchzeit wäre die Suche unvollständig */
export type ScanSignatureInput = Record<CandleTimeframe, { bars: readonly { time: number }[]; liveFrom: number | null }>;

export function scanSignature(input: ScanSignatureInput, at: number): string {
  return CANDLE_TIMEFRAMES.map((tf) => closedSignature(tf, input[tf].bars, input[tf].liveFrom, at)).join(',');
}
