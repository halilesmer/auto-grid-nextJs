import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { LONG_PRESS_MS, SLOP_PX } from '@/lib/chart-workspace/phoneTouch';

/**
 * Langdruck auf eine Listenzeile = Rechtsklick (UI-39): iPhones melden ihn nicht selbst, Android schon. Der Finger, der länger als
 * 500 ms allein liegt und sich höchstens 10 px bewegt, ruft `onMenu` einmal; das Abheben wählt die Zeile dann nicht. Die Maus und das eigene
 * `contextmenu` des Browsers ohne `enabled` bleiben, wie sie sind.
 */
export function useLongPress(onMenu: (event: ReactMouseEvent) => void, enabled = true) {
  const state = useRef<{ x: number; y: number; timer: number; fired: boolean; stop: () => void } | null>(null);
  const clear = () => state.current?.stop();
  useEffect(() => clear, []);
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || e.pointerType !== 'touch' || !e.isPrimary) return;
      clear();
      const el = e.currentTarget, finger = e.target, x = e.clientX, y = e.clientY;
      // Ein zweiter Finger, auch auf einer anderen Zeile, ist kein Langdruck mehr
      const second = (next: PointerEvent) => { if (next.pointerType === 'touch') press.stop(); };
      const press = { x, y, fired: false, timer: 0, stop: () => { window.clearTimeout(press.timer); window.removeEventListener('pointerdown', second, true); } };
      press.timer = window.setTimeout(() => {
        press.stop(); press.fired = true;
        // Das Loslassen darf weder die Zeile wählen noch treffen, was inzwischen darunter liegt: ohne Vorgabe des Browsers folgt kein Klick.
        // Das Menü schließt die Liste; ein `touchend` geht dann nur noch an das Element, auf dem der Finger aufsetzte, nicht an das Dokument
        finger.addEventListener('touchend', (end) => { if (end.cancelable) end.preventDefault(); }, { once: true, passive: false });
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
      }, LONG_PRESS_MS);
      window.addEventListener('pointerdown', second, true);
      state.current = press;
    },
    onPointerMove: (e: ReactPointerEvent) => { const s = state.current; if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > SLOP_PX) clear(); },
    onPointerUp: clear,
    onPointerCancel: clear,
    onContextMenu: (e: ReactMouseEvent) => {
      const s = state.current;
      if (e.nativeEvent.isTrusted && s && (e.nativeEvent as unknown as PointerEvent).pointerType === 'touch') {
        // Android meldet den Langdruck auch selbst: einer genügt, der erste
        e.preventDefault();
        if (s.fired) return;
        clear(); s.fired = true;
      }
      onMenu(e);
    },
  };
}
