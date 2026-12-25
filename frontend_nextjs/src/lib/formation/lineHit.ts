/**
 * Klickbare Formationslinien unter einem Punkt (Overlay-Koordinaten = Pane-Pixel). Gemessen wird an den unsichtbaren Trefferlinien
 * (`line-hit`, `entry-hit`, `distance-hit`), nicht über `pointer-events`: auf dem Telefon gehört die Berührung dem Chart (UI-39).
 */
export const FORMATION_LINE_HITS = '[data-testid="line-hit"], [data-testid="entry-hit"], [data-testid="distance-hit"]';

/** `accept` lässt Linien aus, die nicht zählen sollen */
export function nearestFormationLine(root: Element, p: { x: number; y: number }, accept: (el: Element) => boolean = () => true): { el: Element | null; distance: number } {
  let el: Element | null = null, distance = Infinity;
  for (const hit of root.querySelectorAll(FORMATION_LINE_HITS)) {
    if (!accept(hit)) continue;
    const points = hit.getAttribute('points')?.split(' ').map((q) => q.split(',').map(Number))
      ?? [['x1', 'y1'], ['x2', 'y2']].map((names) => names.map((n) => Number(hit.getAttribute(n))));
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1], [bx, by] = points[i];
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy);
      if (d < distance) { distance = d; el = hit; }
    }
  }
  return { el, distance };
}
