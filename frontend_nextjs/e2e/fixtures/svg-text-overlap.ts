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
