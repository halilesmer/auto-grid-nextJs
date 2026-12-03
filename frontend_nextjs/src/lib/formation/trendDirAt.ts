/**
 * Richtung des Trends nach den Kerzen bis `idx` für die Auswahl der Libra (1203-P1 Schritt 4); `oboChecks.ts` trägt dieselbe Rechnung als eigene Kopie (ein Zusammenführen ändert die OBO-Datei und braucht eine neue OBO-Version): aus einem Lauf je Reihe (`TrendRun`) statt `formationTrendDir` je Kerze.
 */
import type { TimeframeView } from './context';
import { TrendRun } from './trd';
import { formationTrendDir } from './trdFormation';
import type { FormationBar } from './types';

/**
 * Richtung des Vortrends nach den Kerzen bis `idx` (OBO-01): derselbe Wert wie `formationTrendDir(view, idx)`, aber aus einem Lauf je Reihe (`TrendRun`:
 * der Stand nach n Kerzen gleicht `buildTrend` über die ersten n Kerzen). `formationTrendDir` baut den Trendzug für jede Kerze neu von vorn (Messung 1203-P1
 * Schritt 3: die Trendkerzen eines Seitenlaufs verdoppelten sich, 120 000 → 255 000). Der Lauf gilt für jede Ansicht derselben Reihe und Einstellung
 * (erste Kerze); eine längere Ansicht ersetzt ihn, die Richtungen bis dahin bleiben.
 */
interface DirRun {
  run: TrendRun;
  /** Länge der Reihe, über die der Lauf geht */
  length: number;
  /** Richtung nach der Kerze i */
  dirs: ReturnType<typeof formationTrendDir>[];
}
const trendDirs = new WeakMap<object, WeakMap<FormationBar, DirRun>>();
export function trendDirAt(view: TimeframeView, idx: number): ReturnType<typeof formationTrendDir> {
  const first = view.bars[0];
  if (!first || idx >= view.bars.length) return formationTrendDir(view, idx);
  let byFirst = trendDirs.get(view.trend);
  if (!byFirst) trendDirs.set(view.trend, (byFirst = new WeakMap()));
  let cur = byFirst.get(first);
  if (!cur || (idx >= cur.length && idx >= cur.dirs.length)) {
    // W1 hat kein eigenes Etikett (wie `formationTrend`)
    const tf = view.tf === 'W1' ? 'D1' : view.tf;
    const dirs = cur ? cur.dirs : [];
    byFirst.set(first, (cur = { run: new TrendRun(tf, view.bars, view.wave, view.trend), length: view.bars.length, dirs }));
    // der neue Lauf beginnt bei Kerze 0: Richtungen, die schon bekannt sind, werden beim Weiterlaufen nicht ersetzt
    cur.dirs = [];
    for (const d of dirs) cur.dirs.push(d);
    cur.run.advanceTo(0);
  }
  while (cur.dirs.length <= idx) {
    const n = cur.dirs.length;
    if (cur.run.position <= n) cur.run.advanceTo(n + 1);
    cur.dirs.push(cur.run.model.dir);
  }
  return cur.dirs[idx];
}

