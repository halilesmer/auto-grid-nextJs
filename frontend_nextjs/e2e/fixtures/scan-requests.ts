/**
 * Aufträge an die Such-Web-Worker mitschreiben (1208-A8 P2): welche `rules` geht in `HistoryScanRequest` und `BackwardParams`-Aufträge?
 * Der Wrapper hängt sich vor `new Worker(…)`; der Seitencode merkt nichts. Zeilen: `{ id, symbol, rules }` je `postMessage`.
 */
import type { Page } from '@playwright/test';
import type { FormationRules } from '../../src/lib/formation/rules';

export interface SeenRequest { id?: number; symbol?: string; rules?: FormationRules }

export async function recordScanRequests(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: unknown[] = [];
    (window as unknown as { __scanRequests: unknown[] }).__scanRequests = seen;
    const Original = window.Worker;
    class Recording extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const post = this.postMessage.bind(this) as (message: unknown, transfer?: Transferable[]) => void;
        this.postMessage = ((message: unknown, transfer?: Transferable[]) => {
          const m = message as { id?: number; symbol?: string; rules?: unknown } | null;
          if (m && typeof m === 'object' && 'symbol' in m) seen.push({ id: m.id, symbol: m.symbol, rules: m.rules ?? null });
          post(message, transfer);
        }) as Worker['postMessage'];
      }
    }
    window.Worker = Recording as unknown as typeof Worker;
  });
}

export const seenRequests = (page: Page): Promise<SeenRequest[]> => page.evaluate(() => (window as unknown as { __scanRequests: SeenRequest[] }).__scanRequests.slice());
