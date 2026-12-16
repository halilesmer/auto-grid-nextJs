import type { TrendSettings } from './params';
import { rulesKeySuffix, type FormationRules } from './rules';
import type { ScanAtr } from './scanRun';
import type { ScanHit } from './scan';
import { trendFingerprint } from './trdPath';

/**
 * Gedächtnis der Formationssuche je Tab (1216-A2.3): das letzte Ergebnis je Konto, Produkt, Zeitpunkt (live oder ein Stand in der
 * Vergangenheit) und Trend-/Regelstand. Der Chart (`useFormationScan`) und die Favoritensuche (`FormationScanRunner`) legen ihr volles
 * Ergebnis hier ab; der Chart zeigt es sofort, wenn er ein Produkt wieder öffnet, und sucht still im Hintergrund neu.
 * Nur im Speicher des Tabs: ein Neuladen der Seite beginnt leer.
 */
export interface ScanMemo {
  hits: ScanHit[];
  atr: ScanAtr;
  /** Zeitpunkt der Suche (MT5-Sekunden) */
  scanAt: number;
  /** Rechenzeit der Suche in Millisekunden */
  scanMs: number;
  /** Nachkommastellen des Produkts (aus den M15-Kerzen der Suche): Pips und Preise der Karte, bevor die Kerzen des Charts da sind */
  digits: number | null;
  /** Wann das Ergebnis gemerkt wurde: Uhr dieses Tabs (`Date.now()`) in Sekunden, nicht die Kerzenzeit (`scanFresh`) */
  savedAt: number;
}

/** Fensterbreite der Frische in Sekunden: eine M15-Kerze, im selben Takt sucht die Favoritensuche */
export const SCAN_MEMORY_SLOT = 900;

/**
 * Ein Live-Ergebnis gilt, wenn es im laufenden oder vorigen 15-Minuten-Fenster der Tab-Uhr gemerkt wurde. Gemessen an der Uhr des Merkens,
 * nicht am Suchzeitpunkt: am Wochenende ist die letzte Kerze vom Freitag, das Ergebnis von eben gilt trotzdem. Die Favoritensuche merkt ihre
 * Produkte in jedem Fenster neu. Ein Stand in der Vergangenheit ändert sich nicht und braucht diese Prüfung nicht.
 */
export function scanMemoFresh(memo: ScanMemo, nowSec: number): boolean {
  return memo.savedAt >= Math.floor(nowSec / SCAN_MEMORY_SLOT) * SCAN_MEMORY_SLOT - SCAN_MEMORY_SLOT;
}

/** So viele Ergebnisse bleiben. Voll: zuerst geht der am längsten nicht geschriebene Stand in der Vergangenheit, sonst der am längsten nicht geschriebene überhaupt (live bleibt länger) */
export const SCAN_MEMORY_MAX = 40;

const memos = new Map<string, ScanMemo>();
const listeners = new Set<() => void>();

/** Trend-/Regelstand einer Suche: ändert er sich, ändern sich die Formationen. Chart und Favoritensuche bilden ihn hier, damit ihre Schlüssel gleich sind */
export const scanTrendKey = (trend: TrendSettings, rules: FormationRules): string => `${trendFingerprint(trend)}${rulesKeySuffix(rules)}`;

/** Schlüssel: Konto, Produkt (groß geschrieben), Zeitpunkt (`live` oder MT5-Sekunden) und Trend-/Regelstand (`scanTrendKey`) */
export function scanMemoryKey(accountId: string, symbol: string, pastAt: number | null, trendKey: string): string {
  return `${accountId}|${symbol.toUpperCase()}|${pastAt ?? 'live'}|${trendKey}`;
}

/** Merkt ein Ergebnis. Ein älteres (früherer Suchzeitpunkt) ersetzt kein neueres, z. B. die Favoritensuche ein Ergebnis des Charts aus derselben Minute */
export function rememberScan(key: string, memo: ScanMemo): void {
  const old = memos.get(key);
  if (old && old.scanAt > memo.scanAt) return;
  memos.delete(key);
  memos.set(key, memo);
  while (memos.size > SCAN_MEMORY_MAX) {
    let victim: string | undefined;
    for (const k of memos.keys()) {
      if (k.split('|')[2] !== 'live') {
        victim = k;
        break;
      }
    }
    victim ??= memos.keys().next().value;
    if (victim === undefined) break;
    memos.delete(victim);
  }
  for (const listener of listeners) listener();
}

/** Das gemerkte Ergebnis; immer dasselbe Objekt, solange nichts Neues geschrieben wurde (für useSyncExternalStore) */
export function recallScan(key: string): ScanMemo | null {
  return memos.get(key) ?? null;
}

/**
 * Snapshot für den Chart (useSyncExternalStore): das gemerkte Ergebnis, live nur, solange es frisch ist (`scanMemoFresh`). Die Uhr wird hier im
 * externen Speicher gelesen, nicht im Render; der Wert wechselt nur an einer Fenstergrenze.
 */
export function recallFreshScan(key: string, nowMs = Date.now()): ScanMemo | null {
  const memo = memos.get(key);
  if (!memo) return null;
  return key.split('|')[2] !== 'live' || scanMemoFresh(memo, nowMs / 1000) ? memo : null;
}

export function subscribeScanMemory(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Nur für Tests: alles vergessen */
export function clearScanMemory(): void {
  memos.clear();
  for (const listener of listeners) listener();
}
