/** Web Worker des Verlaufs-Scans (1202-A3, PR 4): rechnet außerhalb des Hauptthreads, ein Auftrag je Nachricht, Antwort mit gleicher `id`. */
import { runHistoryScan, type HistoryScanRequest, type HistoryScanResponse } from './historyScanRun';

interface WorkerScope {
  onmessage: ((event: MessageEvent<HistoryScanRequest>) => void) | null;
  postMessage(message: HistoryScanResponse): void;
}

const scope = self as unknown as WorkerScope;
scope.onmessage = (event) => {
  scope.postMessage(runHistoryScan(event.data));
};
