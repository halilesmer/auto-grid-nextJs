'use client';

import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import { FORMATION_LINE_HITS } from '@/lib/formation/lineHit';

/** So lange wartet ein einfacher Klick, ob ein zweiter folgt (Doppelklick öffnet das Linienmenü) */
const DOUBLE_WAIT_MS = 300;
/** Weiter bewegt ist es ein Ziehen, kein Klick */
const DRAG_PX = 4;

/**
 * Ein Klick auf eine Formationslinie (UI-45): Handler für die SVG-Ebenen, die die Trefferlinien enthalten. Mit `waitForDouble`
 * (Doppelklick öffnet das Linienmenü) handelt der Klick erst, wenn kein zweiter folgt; sonst schöbe das neue Panel die Linie
 * unter dem Zeiger weg, bevor der zweite Klick sie trifft. Rechtsklick und Ziehen lösen nichts aus.
 */
export function useLineClick(onClick: (() => void) | undefined, waitForDouble: boolean) {
  const action = useRef(onClick);
  useEffect(() => { action.current = onClick; });
  const down = useRef<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    onPointerDown: (e: PointerEvent) => { down.current = { x: e.clientX, y: e.clientY }; },
    onClick: (e: MouseEvent) => {
      const from = down.current;
      down.current = null;
      if (!action.current || !(e.target instanceof Element) || !e.target.closest(FORMATION_LINE_HITS)) return;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_PX) return;
      clearTimeout(timer.current);
      if (!waitForDouble) action.current();
      // `detail` > 1: der zweite Klick eines Doppelklicks
      else if (e.detail <= 1) timer.current = setTimeout(() => action.current?.(), DOUBLE_WAIT_MS);
    },
    onDoubleClick: () => clearTimeout(timer.current),
  };
}
