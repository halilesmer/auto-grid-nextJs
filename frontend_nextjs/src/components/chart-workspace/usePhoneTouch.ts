'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { CrosshairMode, type MouseEventParams, type Time } from 'lightweight-charts';
import type { DrawingManager } from 'lightweight-charts-drawing';
import { TREND_PATH_ID } from '@/components/analysis/chart/primitives';
import { drawingDistance, drawingUnder } from '@/lib/chart-workspace/fibHit';
import { CROSSHAIR_MS, LONG_PRESS_MS, PhoneTouch, SLOP_PX, type TouchCommand, type TouchKind, type TouchPoint } from '@/lib/chart-workspace/phoneTouch';
import { nearestFormationLine } from '@/lib/formation/lineHit';
import { CHART_DOUBLE_TAP_EVENT, TOUCH_ATTRIBUTE, isFinger } from './touchEvents';
import type { ChartBinding } from './runtime';

/** Offenes Fadenkreuz: Ort ab der linken oberen Ecke des Charts, Bereich unter ihm und die Zeit der Kerze (null: dort ist keine) */
export interface PhoneCrosshair { x: number; y: number; pane: number; time: number | null }

/** Die Linien sind für einen Finger dünn: getroffen wird auch, was so weit daneben liegt; das Nähere gewinnt */
const RADII = [0, 4, 8, 12];
const REACH = RADII[RADII.length - 1];
/** Halbe Dicke der unsichtbaren Trefferlinien (14 px, FormationLayer): so weit gilt ein Treffer als genau */
const LINE_HIT_PX = 7;
/** Der Zeitgeber der Bibliothek (240 ms) läuft vor dem unseren ab: dann übernehmen wir ein schon offenes Kreuz */
const TAKEOVER_MS = CROSSHAIR_MS + 10;
/** So lange nach dem Abheben gehört ein `contextmenu`, `dblclick` oder `click` des Browsers noch zur Berührung */
const AFTER_TOUCH_MS = 700;
/** Bedienelemente auf dem Chart (letzte Kerze, Namensnennung): sie behalten ihre Berührung */
const CONTROLS = 'button, a, input, select, textarea, [role="dialog"], [role="menu"]';

type Hit =
  | { type: 'own' | 'formation'; key: unknown; el: Element; at: TouchPoint }
  | { type: 'drawing' | 'line' | 'empty'; key: unknown; at: TouchPoint };

/**
 * Berührungen des Telefon-Charts (UI-39, Plan 1224-A18.3). Eine Stelle entscheidet, was ein Finger tut (`PhoneTouch`), und schickt
 * das Ergebnis als die Ereignisse, die die Maus schickt: `contextmenu` und `dblclick` an das Element unter dem Finger, das Fadenkreuz
 * als Mausbewegung an den Chart. Die Menüs, ihre Einstellung „Çizgi menüsü“ und die Vorränge bleiben so dieselben wie am Rechner.
 *
 * Reihenfolge der Ereignisse einer Berührung: pointerdown, touchstart, …, pointerup, touchend. Die Zeichnungsbibliothek hört auf
 * pointer-, der Chart auf touch-Ereignisse; beide sehen eine Berührung nur, wenn sie ihnen gehört.
 */
export function usePhoneTouch(binding: ChartBinding | null, manager: RefObject<DrawingManager | null>, toolActive: boolean): PhoneCrosshair | null {
  const [crosshair, setCrosshair] = useState<PhoneCrosshair | null>(null);
  const closeCrosshair = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!binding || binding.isDisposed()) return;
    const { chart, host, candles } = binding;
    const surface = host.parentElement!;
    const touch = new PhoneTouch();
    const show = setCrosshair;

    /** Ort des Kreuzes ab der Ecke des Charts, und sein Ort beim Aufsetzen des Fingers */
    let cross: TouchPoint = { x: 0, y: 0 }, crossStart: TouchPoint = { x: 0, y: 0 };
    let canvas: HTMLCanvasElement | null = null;
    let param: MouseEventParams<Time> | null = null;
    let fingers = 0, touchEndAt = -Infinity, sending = false;
    let start: TouchPoint = { x: 0, y: 0 }, kind: TouchKind | null = null, target: Element | null = null, pointerId = 0;
    let heldDrawing = false, grip = false, replayed = false, menuOpened = false;
    let lastOwn: Element | null = null, firstOwn: Element | null = null, stolen: Element | null = null, stolenAt = 0;
    let highlighted: string | null = null;
    let timers: number[] = [];

    const dispatch = (el: EventTarget, event: Event) => {
      sending = true;
      try { el.dispatchEvent(event); } finally { sending = false; }
      return event.defaultPrevented;
    };
    const origin = () => host.getBoundingClientRect();
    /** Pixel im Kerzenbereich, wie die Zeichnungen und das Formations-Overlay sie zählen */
    const panePoint = (p: TouchPoint): TouchPoint => {
      const r = origin(), pane = candles.getPane().getHTMLElement()?.getBoundingClientRect() ?? r;
      return { x: p.x - r.left - chart.priceScale('left').width(), y: p.y - pane.top };
    };
    /** Bereich unter `p` (oder der nächste) samt oberer Zeichenfläche, auf der die Bibliothek hört */
    const paneAt = (p: TouchPoint) => {
      let best: { index: number; rect: DOMRect; canvas: HTMLCanvasElement; gap: number } | null = null;
      chart.panes().forEach((pane, index) => {
        const cell = pane.getHTMLElement()?.children[1], top = cell ? [...cell.querySelectorAll('canvas')].at(-1) : undefined;
        if (!cell || !top) return;
        const rect = cell.getBoundingClientRect();
        if (rect.height < 2) return;
        const gap = Math.max(rect.top - p.y, p.y - rect.bottom + 1, 0);
        if (!best || gap < best.gap) best = { index, rect, canvas: top, gap };
      });
      return best as { index: number; rect: DOMRect; canvas: HTMLCanvasElement; gap: number } | null;
    };

    // --- Fadenkreuz: die Bibliothek öffnet es, danach führt es die Seite wie mit der Maus. Ihr eigenes Folgen kennt nur den Bereich,
    // in dem der Finger aufsetzte, und schiebt sonst den Chart.
    const mouse = (type: 'mouseenter' | 'mousemove' | 'mouseleave', p: TouchPoint) => {
      const event = new MouseEvent(type, { bubbles: type === 'mousemove', cancelable: true, clientX: p.x, clientY: p.y });
      // Ohne diese Angabe hält die Bibliothek das Ereignis für den Nachhall einer Berührung und übergeht es
      Object.defineProperty(event, 'sourceCapabilities', { value: { firesTouchEvents: false } });
      return event;
    };
    const point = (p: TouchPoint) => {
      const pane = paneAt(p);
      if (!pane) return null;
      const { rect } = pane;
      const at = { x: Math.max(rect.left, Math.min(rect.right - 1, p.x)), y: Math.max(rect.top, Math.min(rect.bottom - 1, p.y)) };
      if (canvas && canvas !== pane.canvas) dispatch(canvas, mouse('mouseleave', at));
      canvas = pane.canvas;
      // Immer auch `mouseenter`: solange der Finger liegt, übergeht die Bibliothek `mousemove` in dem Bereich, in dem er aufsetzte
      dispatch(canvas, mouse('mouseenter', at));
      dispatch(canvas, mouse('mousemove', at));
      return { ...at, pane: pane.index };
    };
    const leave = () => {
      if (canvas) dispatch(canvas, mouse('mouseleave', { x: -1, y: -1 }));
      canvas = null;
    };
    const timeUnder = () => {
      if (!param?.point || param.time === undefined || !param.seriesData.has(candles)) return null;
      return 'open' in param.seriesData.get(candles)! ? Number(param.time) : null;
    };
    const report = (at: { pane: number }) => show({ ...cross, pane: at.pane, time: timeUnder() });
    const moveCross = (p: TouchPoint) => {
      const at = point(p);
      if (!at) return;
      const r = origin();
      cross = { x: at.x - r.left, y: at.y - r.top };
      report(at);
    };
    /** Zurück an die Stelle des offenen Kreuzes (nach einer Suche) oder weg */
    const restore = () => {
      if (!touch.crosshair) { leave(); return; }
      const r = origin();
      moveCross({ x: r.left + cross.x, y: r.top + cross.y });
    };
    const onCrosshair = (p: MouseEventParams<Time>) => {
      param = p;
      // Eine neue Kerze oder ein Sprung der Ansicht ändert die Kerze unter dem stehenden Kreuz
      if (touch.crosshair && !sending && p.point) show((c) => { const time = timeUnder(); return c && c.time !== time ? { ...c, time } : c; });
    };

    // --- Was liegt unter dem Finger?
    /** Trendlinie oder Indikatorlinie; die Kerzen selbst zählen nicht. Preislinien (RSI-Bänder) nennen auch ihre Reihe, sind aber keine Linie */
    const lineKey = (): unknown => {
      const info = param?.point ? param.hoveredInfo : undefined;
      if (info?.objectKind === 'primitive') return info.objectId === TREND_PATH_ID ? TREND_PATH_ID : null;
      return info?.objectKind === 'series' && info.series !== candles ? info.series : null;
    };
    const around = (p: TouchPoint, radius: number) => radius === 0 ? [p] : Array.from({ length: 8 }, (_, i) => ({ x: p.x + radius * Math.cos((i * Math.PI) / 4), y: p.y + radius * Math.sin((i * Math.PI) / 4) }));
    const formationAt = (p: TouchPoint) => {
      const svg = surface.querySelector('[data-testid="formation-overlay"]');
      if (!svg?.getClientRects().length) return { el: null, distance: Infinity };
      // Wie mit der Maus: zusätzlich gezeigte Formationen sind nicht anklickbar, und was am Rand des Kerzenbereichs abgeschnitten ist, liegt nicht unter dem Finger
      const prices = paneAt(p)?.index === candles.getPane().paneIndex();
      return nearestFormationLine(surface, panePoint(p), (el) => !el.closest('[data-added-drawing]') && (prices || !el.closest('[clip-path]')));
    };
    const resolve = (at: TouchPoint, own: Element | null): Hit => {
      if (own) return { type: 'own', key: own, el: own, at };
      const line = formationAt(at);
      for (const radius of RADII) {
        const spots = around(at, radius);
        const formation = line.el && line.distance <= Math.max(LINE_HIT_PX, radius) ? line.el : null;
        const spot = spots.find((s) => drawingUnder(manager.current, panePoint(s)) !== null);
        // Vorrang wie mit der Maus: die nähere von Zeichnung und Formationslinie (Gleichstand: Zeichnung); in der Fläche eines Fibonacci die Linie
        if (spot) {
          const away = drawingDistance(manager.current, panePoint(spot));
          if (!formation || (away !== null && away + radius <= line.distance)) return { type: 'drawing', key: drawingUnder(manager.current, panePoint(spot)), at: spot };
        }
        if (formation) return { type: 'formation', key: formation, el: formation, at };
        for (const s of spots) {
          point(s);
          const key = lineKey();
          if (key) return { type: 'line', key, at: s };
        }
      }
      return { type: 'empty', key: null, at };
    };
    /** Die Zeichnungsbibliothek und der Chart merken sich, was unter dem Zeiger liegt; die Menüs fragen sie danach */
    const hover = (p: TouchPoint) => dispatch(chart.chartElement(), new PointerEvent('pointermove', { bubbles: true, clientX: p.x, clientY: p.y, buttons: 0, pointerType: 'touch' }));
    const click = (type: 'contextmenu' | 'dblclick', p: TouchPoint) => new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: p.x, clientY: p.y, button: type === 'contextmenu' ? 2 : 0, detail: type === 'dblclick' ? 2 : 0 });

    const openMenu = (at: TouchPoint, own: Element | null, onAxis: boolean) => {
      const hit: Hit = onAxis ? { type: 'empty', key: null, at } : resolve(at, own);
      if (hit.type === 'own' || hit.type === 'formation') return dispatch(hit.el, click('contextmenu', hit.at));
      if (!onAxis) { hover(hit.at); point(hit.at); }
      const opened = dispatch(onAxis && target ? target : (canvas ?? host), click('contextmenu', hit.at));
      if (!onAxis) hover({ x: -9999, y: -9999 });
      return opened;
    };
    /** Zwei Tipps meinen dieselbe Karte oder denselben Ring; neu gezeichnet ist es ein anderes Element mit demselben Namen */
    const sameOwn = (a: Element | null, b: Element | null) => {
      const name = (el: Element | null) => el?.closest('[data-testid]')?.getAttribute('data-testid') ?? null;
      return a === b || (name(a) !== null && name(a) === name(b));
    };
    const secondOwn = (time: number) => kind === 'own' && touch.secondTap(start, time, 'own') && sameOwn(lastOwn, target);
    const openDouble = (first: TouchPoint, at: TouchPoint, own: Element | null) => {
      const hit = resolve(at, own);
      if (hit.type === 'empty' || (hit.type !== 'own' && resolve(first, null).key !== hit.key)) return;
      if (hit.type === 'own' || hit.type === 'formation') { dispatch(hit.el, click('dblclick', hit.at)); return; }
      hover(hit.at); point(hit.at);
      // An den Rahmen des Charts, nicht an die Zeichenfläche: auf dem iPhone zählte die Bibliothek ihn dort ein zweites Mal
      if (hit.type === 'drawing') dispatch(chart.chartElement(), click('dblclick', hit.at));
      else dispatch(host, new CustomEvent(CHART_DOUBLE_TAP_EVENT, { detail: { clientX: hit.at.x, clientY: hit.at.y } }));
      hover({ x: -9999, y: -9999 });
    };

    /** Wie ein Klick der Maus: wählt die Zeichnung unter dem Finger, ins Leere wählt ab, eine Zelle der gewählten Tabelle öffnet sich */
    const replayDown = () => dispatch(chart.chartElement(), new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 0, buttons: 1, pointerId, pointerType: 'touch', isPrimary: true }));
    const tapDrawing = () => {
      replayDown();
      dispatch(chart.chartElement(), new PointerEvent('pointerup', { bubbles: true, clientX: start.x, clientY: start.y, button: 0, pointerId, pointerType: 'touch', isPrimary: true }));
    };
    /** Ein Tipp hebt die Zeichnung hervor, zu der die Linie gehört (wie das Überfahren mit der Maus); der nächste nimmt es zurück */
    const highlight = (el: Element | null) => {
      const over = (id: string, type: string) => { const group = surface.querySelector(`[data-drawing="${CSS.escape(id)}"]`); if (group) dispatch(group, new MouseEvent(type, { bubbles: true })); };
      if (highlighted) over(highlighted, 'mouseout');
      highlighted = el?.closest('[data-drawing]')?.getAttribute('data-drawing') ?? null;
      if (highlighted) over(highlighted, 'mouseover');
    };

    const run = (commands: TouchCommand[]) => {
      for (const c of commands) {
        if (c.type === 'open') {
          // Die erste Bewegung geht an den Bereich unter dem Finger: sie beendet das eigene Folgen der Bibliothek
          moveCross(c.at);
          crossStart = cross;
          // Fadenkreuz in den Einstellungen aus: es gibt nichts zu zeigen
          if (chart.options().crosshair.mode === CrosshairMode.Hidden) run(touch.close());
        } else if (c.type === 'move') {
          const r = origin();
          moveCross({ x: r.left + crossStart.x + c.dx, y: r.top + crossStart.y + c.dy });
        } else if (c.type === 'close') { leave(); show(null); }
        else if (c.type === 'menu') {
          const opened = openMenu(c.at, c.kind === 'own' ? target : null, c.kind === 'axis');
          // Der Finger liegt noch: ohne Abbruch würde sein Abheben die Karte zusätzlich antippen
          if (opened && c.kind === 'own' && target) dispatch(target, new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }));
          menuOpened = opened;
          run(touch.menuDone(opened));
          if (c.kind === 'chart') restore();
        } else if (c.type === 'tap') {
          if (c.kind === 'own') { firstOwn = lastOwn; lastOwn = target; }
          if (c.kind === 'chart') {
            tapDrawing();
            const line = formationAt(c.at);
            highlight(line.distance <= REACH ? line.el : null);
          }
        } else if (c.type === 'double') {
          // Mit einem Werkzeug beendet der Doppeltipp eine Linie mit freier Punktzahl
          if (c.kind === 'tool') dispatch(chart.chartElement(), click('dblclick', c.at));
          else if (c.kind === 'own' && !sameOwn(firstOwn, target)) continue;
          else if (c.kind !== 'axis') { openDouble(c.first, c.at, c.kind === 'own' ? target : null); leave(); }
        }
      }
    };
    const stopTimers = () => { timers.forEach((id) => window.clearTimeout(id)); timers = []; };

    // --- Ereignisse
    /** Finger auf dem Chart; ein Daumen, der auf einer Taste daneben liegt, zählt nicht mit */
    const onSurface = (e: TouchEvent) => [...e.touches].filter((f) => f.target === target || surface.contains(f.target as Node));
    /** Der Chart bekommt diesen Druck nicht; offene Karten und Listen schließen aber bei einem Druck daneben und hören am Dokument darauf */
    const hidePress = (e: PointerEvent) => {
      e.stopPropagation();
      dispatch(surface, new PointerEvent('pointerdown', { bubbles: true, clientX: e.clientX, clientY: e.clientY, button: 0, buttons: 1, pointerId: e.pointerId, pointerType: 'touch', isPrimary: e.isPrimary }));
    };
    const kindOf = (el: Element): TouchKind | null => {
      if (el.closest(CONTROLS)) return null;
      if (manager.current?.tool() != null) return 'tool';
      if (!host.contains(el)) return 'own';
      const p = paneAt(start);
      return p && p.gap === 0 && start.x >= p.rect.left && start.x < p.rect.right ? 'chart' : 'axis';
    };
    const onPointerDown = (e: PointerEvent) => {
      if (sending) return;
      if (!isFinger(e)) { host.removeAttribute(TOUCH_ATTRIBUTE); kind = null; return; }
      // Der erste Finger auf dem Chart, auch wenn ein anderer schon auf einer Taste liegt
      if (!e.isPrimary && fingers) { if (kind && kind !== 'tool') e.stopPropagation(); return; }
      pointerId = e.pointerId;
      start = { x: e.clientX, y: e.clientY }; target = e.target as Element; replayed = false; menuOpened = false;
      kind = kindOf(target);
      if (!kind || kind === 'tool') return;
      const under = kind === 'chart' ? drawingUnder(manager.current, panePoint(start)) : null;
      heldDrawing = !touch.crosshair && under !== null && !!manager.current?.selection().includes(under);
      // Nur auf der Zeichnung selbst; in der Fläche eines Fibonacci öffnet das Fadenkreuz wie überall
      grip = heldDrawing && drawingDistance(manager.current, panePoint(start)) !== null;
      // Zeichnungen bekommen den Druck erst, wenn feststeht, dass er ein Tipp oder ein Ziehen ist: ein Langdruck ließe sonst die Auswahl fallen
      if (kind === 'chart' || touch.crosshair || secondOwn(e.timeStamp)) hidePress(e);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (sending || !isFinger(e) || !kind || kind === 'tool') return;
      if (touch.crosshair || menuOpened) e.stopPropagation();
    };
    const onTouchStart = (e: TouchEvent) => {
      fingers = onSurface(e).length;
      host.setAttribute(TOUCH_ATTRIBUTE, '');
      if (!kind) return;
      if (fingers > 1) { stopTimers(); touch.pinch(); return; }
      crossStart = cross;
      touch.down(start, e.timeStamp, kind, grip);
      const el = target;
      // Verschwindet das Element unter dem Finger (neu gezeichnet), erreicht sein `touchend` die Fläche nicht mehr
      if (kind === 'own') el?.addEventListener('touchend', (end) => { if (!surface.contains(el)) onTouchEnd(end as TouchEvent); }, { once: true, passive: false });
      if (kind === 'tool' || touch.crosshair || grip) {
        // Der Chart sieht diese Berührung nicht: er schöbe sich oder öffnete sein eigenes Kreuz. Ohne Vorgabe des Browsers folgt auch kein Klick
        e.stopPropagation(); e.preventDefault();
      }
      if (kind === 'tool') return;
      stopTimers();
      const began = e.timeStamp, tick = (ms: number) => { if (!binding.isDisposed()) run(touch.tick(began + ms)); };
      timers = [window.setTimeout(() => tick(CROSSHAIR_MS), TAKEOVER_MS), window.setTimeout(() => tick(LONG_PRESS_MS), LONG_PRESS_MS)];
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!kind || fingers > 1) return;
      const f = onSurface(e)[0];
      if (!f) return;
      const at = { x: f.clientX, y: f.clientY };
      const commands = touch.move(at);
      if (commands.length) stopTimers();
      if (commands.some((c) => c.type === 'pan') && heldDrawing && !replayed) {
        // Eine gewählte Zeichnung wird gezogen; die Bibliothek nimmt dem Chart dafür das Schieben ab
        replayed = true;
        // Erst „überfahren“: die schwebende Leiste verschwindet beim Ziehen nur, wenn die Zeichnung unter dem Zeiger bekannt ist (wie mit der Maus)
        hover(start);
        replayDown();
        dispatch(chart.chartElement(), new PointerEvent('pointermove', { bubbles: true, clientX: at.x, clientY: at.y, buttons: 1, pointerId, pointerType: 'touch', isPrimary: true }));
      }
      run(commands);
      if (touch.crosshair || menuOpened || kind === 'tool' || heldDrawing) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); }
    };
    const onTouchEnd = (e: TouchEvent) => {
      fingers = onSurface(e).length;
      touchEndAt = performance.now();
      if (!kind || fingers) return;
      stopTimers();
      const wasOpen = touch.crosshair, second = secondOwn(e.timeStamp);
      // Kein Klick auf das, was inzwischen unter dem Finger liegt (Menü, Blatt); der Chart selbst braucht das Ereignis, um loszulassen
      if ((wasOpen || menuOpened || second || kind !== 'own') && e.cancelable) e.preventDefault();
      const commands = touch.up(e.timeStamp);
      // Erst der Chart (er lässt los und meldet seinen Tipp), dann wir; ein Mikrotask liefe noch vor seinem Listener
      if (commands.length) window.setTimeout(() => { if (!binding.isDisposed()) run(commands); }, 0);
      if (kind === 'tool') e.stopPropagation();
    };
    const onTouchCancel = () => { fingers = 0; touchEndAt = performance.now(); stopTimers(); touch.cancel(); };
    /** Der Browser meldet bei einer Berührung manchmal selbst Rechts- und Doppelklick (Android): sie kämen zusätzlich zu unseren */
    const onNative = (e: MouseEvent) => {
      if (sending || !surface.contains(e.target as Node)) return;
      if (!fingers && performance.now() - touchEndAt > AFTER_TOUCH_MS) return;
      if ((e.target as Element).closest(CONTROLS)) return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    /** Der Langdruck des Browsers (Android) gibt außerdem dem Chart den Fokus; ein Menü schließt, wenn es ihn verliert */
    const onFocusOut = (e: FocusEvent) => {
      if (menuOpened && (fingers || performance.now() - touchEndAt <= AFTER_TOUCH_MS) && surface.contains(e.relatedTarget as Node | null)) e.stopImmediatePropagation();
    };
    // Der erste Tipp auf die D-Karte öffnet ihr Menü; liegt es als Blatt über ihr, trifft der zweite Tipp das Blatt statt der Karte
    const onWindowStart = (e: TouchEvent) => {
      const f = e.touches[0];
      if (e.touches.length > 1 || !lastOwn?.isConnected || surface.contains(e.target as Node) || !touch.secondTap({ x: f.clientX, y: f.clientY }, e.timeStamp, 'own')) return;
      stolen = lastOwn; stolenAt = e.timeStamp; start = { x: f.clientX, y: f.clientY };
      e.preventDefault(); e.stopImmediatePropagation();
    };
    const onWindowEnd = (e: TouchEvent) => {
      if (!stolen) return;
      const el = stolen, f = e.changedTouches[0];
      stolen = null; touch.forgetTap();
      e.preventDefault(); e.stopImmediatePropagation();
      // Gewischt oder gehalten: das galt dem Blatt und ist kein zweiter Tipp
      if (Math.hypot(f.clientX - start.x, f.clientY - start.y) > SLOP_PX || e.timeStamp - stolenAt >= LONG_PRESS_MS) return;
      // Ein Druck neben das Blatt schließt es
      dispatch(surface, new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
      dispatch(el, click('dblclick', start));
    };

    const onWindowCancel = () => { stolen = null; };

    const active = { capture: true, passive: false } as const;
    surface.addEventListener('pointerdown', onPointerDown, true);
    surface.addEventListener('pointermove', onPointerMove, true);
    surface.addEventListener('touchstart', onTouchStart, active);
    surface.addEventListener('touchmove', onTouchMove, active);
    surface.addEventListener('touchend', onTouchEnd, active);
    surface.addEventListener('touchcancel', onTouchCancel, true);
    window.addEventListener('contextmenu', onNative, true);
    window.addEventListener('dblclick', onNative, true);
    window.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('touchstart', onWindowStart, active);
    window.addEventListener('touchend', onWindowEnd, active);
    window.addEventListener('touchcancel', onWindowCancel, true);
    chart.subscribeCrosshairMove(onCrosshair);
    closeCrosshair.current = () => run(touch.close());
    // Tasten ein- oder ausgeblendet, Telefon gedreht: das Kreuz bleibt an seiner Stelle im Chart
    let frame = 0;
    const observer = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (touch.crosshair && !binding.isDisposed()) restore(); }); });
    observer.observe(host);
    // Der Browser soll hier weder scrollen noch Text markieren noch seine Blase zeigen
    surface.setAttribute('style', `${surface.getAttribute('style') ?? ''};touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none`);

    let done = false;
    const dispose = () => {
      if (done) return;
      done = true;
      stopTimers(); cancelAnimationFrame(frame); observer.disconnect(); closeCrosshair.current = null;
      surface.removeEventListener('pointerdown', onPointerDown, true);
      surface.removeEventListener('pointermove', onPointerMove, true);
      surface.removeEventListener('touchstart', onTouchStart, active);
      surface.removeEventListener('touchmove', onTouchMove, active);
      surface.removeEventListener('touchend', onTouchEnd, active);
      surface.removeEventListener('touchcancel', onTouchCancel, true);
      window.removeEventListener('contextmenu', onNative, true);
      window.removeEventListener('dblclick', onNative, true);
      window.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('touchstart', onWindowStart, active);
      window.removeEventListener('touchend', onWindowEnd, active);
      window.removeEventListener('touchcancel', onWindowCancel, true);
      if (!binding.isDisposed()) { chart.unsubscribeCrosshairMove(onCrosshair); if (touch.crosshair) leave(); }
      host.removeAttribute(TOUCH_ATTRIBUTE);
      for (const name of ['touch-action', 'user-select', '-webkit-user-select', '-webkit-touch-callout']) surface.style.removeProperty(name);
      show(null);
    };
    const unregister = binding.onDispose(dispose);
    return () => { unregister(); dispose(); };
  }, [binding, manager]);

  // Ein gewähltes Werkzeug beendet das Kreuz: sonst nähme es dem Werkzeug den ersten Punkt
  useEffect(() => { if (toolActive) closeCrosshair.current?.(); }, [toolActive]);

  return crosshair;
}
