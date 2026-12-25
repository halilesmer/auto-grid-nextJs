import { useLayoutEffect } from 'react';

const BASE = 'width=device-width, initial-scale=1';

/**
 * Die Telefon-Anordnung (UI-39) füllt genau den Bildschirm. Vergrößert der Browser die Seite, liegen Tasten außerhalb, auch die orange, und
 * die Seite rutscht seitlich. Safari tut das beim Tipp in ein Feld mit weniger als 16 px Schrift (`maximum-scale=1` verhindert es) und bei
 * zwei Fingern auf den Tasten (iOS beachtet dafür nur `touch-action`). Zwei Finger auf dem Chart zoomen weiter den Chart.
 *
 * Das Seitenmaß steht in einem eigenen `meta`, das immer das letzte ist: es gilt das letzte, und Next.js hängt seines nach dem Laden noch
 * einmal an (gemessen in Safari, iOS 27.2, 2026-12-25).
 */
export function useFixedPageScale(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement, touch = root.style.touchAction, meta = document.createElement('meta');
    root.style.touchAction = 'pan-x pan-y';
    meta.name = 'viewport';
    meta.content = `${BASE}, maximum-scale=1`;
    const keepLast = () => { if ([...document.querySelectorAll('meta[name="viewport"]')].at(-1) !== meta) document.head.append(meta); };
    keepLast();
    const observer = new MutationObserver(keepLast);
    observer.observe(document.head, { childList: true });
    return () => {
      observer.disconnect();
      root.style.touchAction = touch;
      // Erst zurückstellen, dann entfernen: das Entfernen allein wertet der Browser nicht sicher neu aus
      meta.content = BASE;
      meta.remove();
    };
  }, [active]);
}
