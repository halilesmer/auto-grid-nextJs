import type { Drawing, DrawingManager } from 'lightweight-charts-drawing';

/** A drawing with a point after the shown moment. `until` is null on the live chart: there is no future to hide, also right of the latest candle. */
export const endsAfter = (d: Drawing, until: number | null) => until !== null && d.points.some(p => typeof p.time === 'number' && p.time > until);

/** Ids of the drawings that are new or have other points than in the document `before` */
export function movedIds(before: string, now: readonly Drawing[]): string[] {
  const old = new Map((JSON.parse(before) as Drawing[]).map(d => [d.id, JSON.stringify(d.points)]));
  return now.filter(d => old.get(d.id) !== JSON.stringify(d.points)).map(d => d.id);
}

/**
 * Replay visibility is transient. Never replace a saved user visibility flag with the replay mask.
 *
 * The mask applies only while the chart shows the past (`until` is a time). A drawing that the user makes or moves in the past
 * view (`keep`) stays visible there: it holds nothing that the user does not know.
 */
export class ReplayDrawingVisibility {
  private hidden = new Map<string, boolean | undefined>();
  private kept = new Set<string>();
  clear() { this.hidden.clear(); }
  /** Returns the ids of all kept drawings */
  keep(ids: readonly string[]): ReadonlySet<string> { for (const id of ids) this.kept.add(id); return new Set(this.kept); }
  sync(manager: DrawingManager, until: number | null) {
    const ids = new Set(manager.drawings().map(d => d.id));
    for (const id of this.hidden.keys()) if (!ids.has(id)) this.hidden.delete(id);
    for (const d of manager.drawings()) {
      if (endsAfter(d, until) && !this.kept.has(d.id)) {
        if (!this.hidden.has(d.id)) this.hidden.set(d.id, d.hidden);
        if (!d.hidden) manager.setHidden(d.id, true);
      } else if (this.hidden.has(d.id)) {
        manager.setHidden(d.id, this.hidden.get(d.id) ?? false);
        this.hidden.delete(d.id);
      }
    }
  }
  snapshot(manager: DrawingManager): Drawing[] {
    return manager.drawings().map(d => this.hidden.has(d.id) ? { ...d, hidden: this.hidden.get(d.id) } : d);
  }
}
