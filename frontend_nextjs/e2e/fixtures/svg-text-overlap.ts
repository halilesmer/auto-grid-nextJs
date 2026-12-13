import type { Locator } from '@playwright/test';

/** Textpaare einer Zeichnung, deren Kästen sich schneiden (unsichtbare Texte mit durchsichtiger Füllung zählen nicht) */
export const textOverlaps = (svg: Locator): Promise<string[]> =>
  svg.evaluate((el) => {
    const boxes = [...el.querySelectorAll('text')]
      .filter((t) => !t.classList.contains('fill-transparent'))
      .map((t) => ({ text: t.textContent ?? '', r: t.getBoundingClientRect() }));
    return boxes.flatMap((a, i) =>
      boxes
        .slice(i + 1)
        .filter((b) => a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom)
        .map((b) => `${a.text} × ${b.text}`),
    );
  });

/** Texte einer Zeichnung, deren Kasten ein Rechteck mit `data-zone` schneidet (Schrift auf einer Zone) */
export const textOnZones = (svg: Locator): Promise<string[]> =>
  svg.evaluate((el) => {
    const zones = [...el.querySelectorAll('rect[data-zone]')].map((z) => z.getBoundingClientRect());
    return [...el.querySelectorAll('text')]
      .filter((t) => !t.classList.contains('fill-transparent'))
      .filter((t) => {
        const r = t.getBoundingClientRect();
        return zones.some((z) => r.left < z.right && z.left < r.right && r.top < z.bottom && z.top < r.bottom);
      })
      .map((t) => t.textContent ?? '');
  });

/** Texte einer Zeichnung, deren Kasten über die Zeichnung hinausragt (dort wird er abgeschnitten) */
export const textOutside = (svg: Locator): Promise<string[]> =>
  svg.evaluate((el) => {
    const frame = el.getBoundingClientRect();
    return [...el.querySelectorAll('text')]
      .filter((t) => !t.classList.contains('fill-transparent'))
      .filter((t) => {
        const r = t.getBoundingClientRect();
        return r.left < frame.left || r.right > frame.right || r.top < frame.top || r.bottom > frame.bottom;
      })
      .map((t) => t.textContent ?? '');
  });
