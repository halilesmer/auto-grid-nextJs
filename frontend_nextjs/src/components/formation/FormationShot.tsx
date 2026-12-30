'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { formationChartData } from '@/lib/formation/chartData';
import { drawingPriceRange } from '@/lib/formation/drawingLayout';
import { SHOT_SIZE, shotRange, shotScene, type ShotResult, type ShotScene } from '@/lib/formation/shotPage';
import type { ChartScene, OverlayLine } from '@/components/analysis/chart/ChartCore';
import { ChartView } from '@/components/chart-page/ChartView';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { emptyChartDocument, useChartWorkspaceStore } from '@/store/useChartWorkspaceStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useThemeStore } from '@/store/useThemeStore';
import { FormationLayer } from './FormationLayer';

const NO_LINES: OverlayLine[] = [];
const noop = () => {};
/** So viele Bilder hintereinander muss die Zeichnung gleich bleiben, bevor sie als fertig gilt */
const STILL_FRAMES = 4;
const READY_LIMIT_MS = 15_000;

/**
 * Sichtbar sind nur der Chart und die Zeichnung der Formation. Liste der erlaubten Teile statt der verbotenen: eine neue Schaltfläche
 * über dem Chart kommt so nie ins Bild.
 */
const ONLY_CHART = `
.formation-shot *{visibility:hidden}
.formation-shot [data-testid="formation-chart"],.formation-shot [data-testid="analysis-chart"],.formation-shot [data-testid="analysis-chart"] *,
.formation-shot [data-testid="formation-overlay"],.formation-shot [data-testid="formation-overlay"] *,
.formation-shot [data-testid="formation-d-badges"],.formation-shot [data-testid="formation-d-badges"] *{visibility:visible}`;

interface Job { id: number; scene: ShotScene; done: (result: ShotResult) => void }

declare global {
  interface Window { chartfoShot?: (input: unknown) => Promise<ShotResult> }
}

/** Einstellungen des Benutzers nur im Speicher dieser Seite; nichts davon geht an den Worker */
function applySettings(scene: ShotScene, key: string) {
  useThemeStore.setState({ theme: scene.theme, resolvedTheme: scene.theme });
  useLocaleStore.setState({ locale: scene.locale });
  useAnalysisPrefsStore.setState({ formationStyle: scene.style, entrySettings: scene.entry, hiddenLines: scene.hidden });
  // Keine Oszillatoren im Bild: eigenes, leeres Dokument, RSI-Ebene aus. Erst laden: der Chart lädt den Speicher sonst beim ersten Bild und ersetzt das Dokument
  useChartWorkspaceStore.getState().hydrate();
  useChartWorkspaceStore.setState((s) => ({ oscScope: 'product', documents: { ...s.documents, [key]: { ...emptyChartDocument(), overlays: { rsi: false } } } }));
}

const nextFrame = () => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });

/** Wartet auf den ausgerichteten Chart, setzt den Ausschnitt und wartet, bis die Zeichnung still steht */
async function frameShot(input: { scene: ChartScene; times: number[]; job: Job; cancelled: () => boolean }): Promise<ShotResult> {
  const { scene, times, job, cancelled } = input;
  const { chart, host } = scene.binding;
  const until = performance.now() + READY_LIMIT_MS;
  const late = () => performance.now() > until || cancelled() || scene.binding.isDisposed();
  await document.fonts.ready;
  while (host.closest('[data-testid="chart-workspace"]')?.hasAttribute('inert')) {
    if (late()) return { ok: false, error: 'chart not ready' };
    await nextFrame();
  }
  chart.timeScale().setVisibleLogicalRange(shotRange(times, job.scene.hit));
  const surface = host.parentElement!;
  let before = '';
  let still = 0;
  while (still < STILL_FRAMES) {
    if (late()) return { ok: false, error: 'drawing not ready' };
    await nextFrame();
    const now = [...surface.querySelectorAll('[data-testid="formation-overlay"], [data-testid="formation-d-badges"]')].map((el) => el.innerHTML).join('');
    still = now === before && surface.querySelector('[data-testid="formation-overlay"] [data-drawing]') ? still + 1 : 0;
    before = now;
  }
  const { x, y, width, height } = surface.getBoundingClientRect();
  return { ok: true, clip: { x, y, width, height } };
}

function Frame({ scene, times, job }: { scene: ChartScene; times: number[]; job: Job }) {
  useEffect(() => {
    let cancelled = false;
    void frameShot({ scene, times, job, cancelled: () => cancelled }).then((result) => { if (!cancelled) job.done(result); });
    return () => { cancelled = true; };
  }, [scene, times, job]);
  return null;
}

function ShotChart({ job }: { job: Job }) {
  const { hit, context, at, symbol, running, digits } = job.scene;
  const sec = TIMEFRAME_SEC[hit.tf];
  const key = `shot-${job.id}`;
  const view = useMemo(() => context.view(hit.tf, at), [context, hit.tf, at]);
  const data = useMemo(() => formationChartData(view, sec), [view, sec]);
  const times = useMemo(() => data.points.map((p) => p.time), [data]);
  const priceRange = useMemo(() => drawingPriceRange(hit.candidate), [hit.candidate]);
  const atr = useMemo(() => [...(view?.atr ?? [])].reverse().find((v): v is number => v !== null && v > 0) ?? null, [view]);
  return (
    <ChartView
      workspace={{ key, symbol, view: 'formation' }}
      timeframe={hit.tf}
      data={data}
      timeframeSec={sec}
      digits={digits}
      viewKey={key}
      band={null}
      lines={NO_LINES}
      live={null}
      until={at}
      pastUntil={at}
      runningBar={running}
      priceRange={priceRange}
      surfaceProps={{ 'data-testid': 'formation-chart' }}
      renderOverlay={(scene) => (
        <>
          <FormationLayer scene={scene} hit={hit} tf={hit.tf} bars={view?.bars ?? []} points={data.points} running={running} active={null} onActive={noop} onCapture={noop} onPriceBottom={noop} visible rsiVisible={false} atr={atr} symbol={symbol} plain />
          <Frame scene={scene} times={times} job={job} />
        </>
      )}
    />
  );
}

/**
 * Formationsbild für die Telegram-Meldung (FRM-93, 1229-A2.2): derselbe Chart und dieselbe Zeichnung wie auf /chart. Die Seite nimmt Kerzen und
 * Treffer über `window.chartfoShot(eingabe)` entgegen und antwortet mit dem Ausschnitt für das Bildschirmfoto, sobald alles still steht.
 */
export function FormationShot() {
  const [job, setJob] = useState<Job | null>(null);
  const count = useRef(0);
  useEffect(() => {
    window.chartfoShot = (input) =>
      new Promise<ShotResult>((resolve) => {
        try {
          const scene = shotScene(input);
          const id = ++count.current;
          applySettings(scene, `shot-${id}`);
          setJob({ id, scene, done: resolve });
        } catch (err) {
          resolve({ ok: false, error: err instanceof Error ? err.message : 'bad input' });
        }
      });
    return () => { delete window.chartfoShot; };
  }, []);
  return (
    <div className="formation-shot fixed inset-0 z-[1000] bg-card" data-testid="formation-shot">
      <style>{ONLY_CHART}</style>
      {job && (
        <div className="relative" style={{ width: SHOT_SIZE.width + SHOT_SIZE.rail, height: SHOT_SIZE.height }}>
          <ShotChart key={job.id} job={job} />
        </div>
      )}
    </div>
  );
}
