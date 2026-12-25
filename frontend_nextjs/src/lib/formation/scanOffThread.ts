/**
 * Rechnet eine Formationssuche im Web Worker (`scan.worker.ts`), für die Alarm-Suche und die Suche von Hand (1225-A3.4).
 * Ein Worker je Tab, Aufträge nacheinander. Der Chart hat seinen eigenen (`useFormationScan`), damit er nicht auf diese Suchen wartet.
 */
import { runScan, type ScanRequest, type ScanResponse } from './scanRun';

interface Job {
  resolve: (res: ScanResponse) => void;
  id: number;
}

let worker: Worker | null = null;
let lastId = 0;
const jobs = new Map<number, Job>();

function drop() {
  worker?.terminate();
  worker = null;
}

function start(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./scan.worker.ts', import.meta.url));
  } catch {
    return null;
  }
  worker.onmessage = (event: MessageEvent<ScanResponse>) => {
    const job = jobs.get(event.data.id);
    jobs.delete(event.data.id);
    job?.resolve(event.data);
  };
  // Der Worker lädt nicht oder ist abgestürzt: alle offenen Aufträge gelten als gescheitert, der nächste startet einen neuen Worker
  worker.onerror = () => {
    drop();
    const failed = [...jobs.values()];
    jobs.clear();
    for (const job of failed) job.resolve({ id: job.id, ok: false, ms: 0 });
  };
  return worker;
}

/** Wirft `AbortError`, sobald `signal` abbricht; wartet dann kein anderer Auftrag, endet auch die laufende Rechnung */
export function scanOffThread(input: ScanRequest, signal: AbortSignal): Promise<ScanResponse> {
  const id = ++lastId;
  const request = { ...input, id };
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException('Formation scan aborted', 'AbortError');
    if (signal.aborted) return reject(aborted());
    const instance = start();
    // Ohne Worker (alte Umgebung) wie früher im Hauptthread
    if (!instance) return resolve(runScan(request));
    const onAbort = () => {
      jobs.delete(id);
      if (jobs.size === 0) drop();
      reject(aborted());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    jobs.set(id, {
      id,
      resolve: (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
    });
    instance.postMessage(request);
  });
}
