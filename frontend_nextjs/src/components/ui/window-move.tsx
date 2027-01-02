'use client';

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/i18n';
import { clampOffset, fitOffsetX, loadWindowOffset, saveWindowOffset, type WindowOffset } from '@/lib/windowPosition';
import { Tooltip } from './tooltip';

/**
 * Taşınabilir pencere (plan 1201-A2): ortak `Modal` ve yerel `<dialog>` aynı kancayı kullanır.
 * Konum CSS `translate` ile verilir (açılış animasyonunun `transform`'una dokunmaz).
 * Sürükleme etkileşimsiz her öğede başlar; düğme, bağlantı, alan, kaydırma çubuğu ve seçilebilir metin hariç.
 */
const DRAG_THRESHOLD = 4;
const STEP = 16;
const STEP_BIG = 64;
/** Telefon görünümü (sm altı) bugünkü gibi sabit kalır. */
const MIN_WIDTH = 640;

const INTERACTIVE = [
  'button', 'a[href]', 'input', 'textarea', 'select', 'summary', 'label', 'option', 'canvas', 'video',
  '[contenteditable]:not([contenteditable="false"])', '[data-selectable]', '[data-no-drag]',
  ...['button', 'slider', 'menu', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'listbox', 'option', 'combobox', 'switch', 'tab', 'checkbox', 'radio', 'textbox', 'spinbutton'].map((r) => `[role="${r}"]`),
].join(',');

function onScrollbar(target: Element, root: HTMLElement, x: number, y: number) {
  for (let node: Element | null = target; node; node = node.parentElement) {
    const el = node as HTMLElement;
    const style = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1 && x > r.left + el.clientLeft + el.clientWidth) return true;
    if (/(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1 && y > r.top + el.clientTop + el.clientHeight) return true;
    if (node === root) break;
  }
  return false;
}

/** Olay bu pencerenin kendi öğesinden mi geldi? React olayları portallardan ve iç içe pencerelerden yukarı çıkar (soru açan pencereye, `<dialog>` içindeki Modal'a). */
function ownsTarget(target: Element, root: HTMLElement, x?: number, y?: number) {
  if (!root.contains(target) || target.closest('dialog,[role="dialog"]') !== root) return false;
  if (x === undefined || y === undefined) return true;
  const r = root.getBoundingClientRect();
  // Yerel <dialog>'un ::backdrop'u da hedef olarak dialog'u gösterir: pencerenin dışındaki basış sayılmaz
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

export function isDragStart(target: Element, root: HTMLElement, x: number, y: number) {
  if (!ownsTarget(target, root, x, y)) return false;
  const hit = target.closest(INTERACTIVE);
  if (hit && root.contains(hit) && !hit.closest('[data-window-grip]')) return false;
  return !onScrollbar(target, root, x, y);
}

interface Controls { nudge: (dx: number, dy: number) => void; center: () => void }
const WindowControls = createContext<Controls | null>(null);
export const WindowControlsProvider = WindowControls.Provider;

/** Başlığın solundaki altı noktalı tutamak: taşıma ipucu, çift tık ve ok tuşları. `chrome={false}` pencereler kendi başlıklarına koyar. */
export function WindowGrip({ className, hint }: { className?: string; /** Kendi ipucu metni (varsayılan: ortalar); zile bağlı pencere "geri getirir" der */ hint?: string }) {
  const t = useT();
  const controls = useContext(WindowControls);
  if (!controls) return null;
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? STEP_BIG : STEP;
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (e.key === 'Home') controls.center();
    else if (delta[e.key]) controls.nudge(...delta[e.key]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <Tooltip content={hint ?? t('ui.window.move.hint')}>
      <button
        type="button"
        data-window-grip
        aria-label={t('ui.window.move')}
        onKeyDown={onKeyDown}
        className={cn('flex cursor-grab touch-none items-center rounded-md p-0.5 text-muted-foreground/70 transition hover:bg-accent hover:text-foreground max-sm:hidden', className)}
      >
        <GripVertical className="size-4" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

interface Options {
  elRef: React.RefObject<HTMLElement | null>;
  /** Hatırlanan pencerenin sabit kimliği (başlık metni değil); yoksa konum yalnız bu açılışta geçerlidir */
  windowId?: string;
  /** `question`: açan pencerenin ortasında açılır, konum hatırlamaz, her zaman tamamen ekranda kalır */
  kind: 'window' | 'question';
  /** Pencere gösteriliyor ve öğesi var */
  active: boolean;
  /** Açan (üstteki) pencerenin öğesi */
  getParent?: () => HTMLElement | null;
  /** Pencere ekranın ortasında değil, bir düğmeye bağlı açılır (zilin altı): sıfır kaymadaki yer öğenin kendi doğal yeridir; geri getirmek ortalamaz (1215-A1.7) */
  anchored?: boolean;
}

/** Öğeye şu an uygulanmış kayma. Yeniden açılan panel yeni bir öğedir ve kaymasını henüz almamıştır; hatırlanan değer burada yanıltır */
function appliedShift(el: HTMLElement): WindowOffset {
  const [dx, dy] = el.style.translate.split(' ').map(parseFloat);
  return { dx: dx || 0, dy: dy || 0 };
}

export function useMovableWindow({ elRef, windowId, kind, active, getParent, anchored = false }: Options) {
  const [offset, setOffset] = useState<WindowOffset>({ dx: 0, dy: 0 });
  const offsetRef = useRef(offset);
  const rawRef = useRef<WindowOffset | null>(null);
  const initRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const getParentRef = useRef(getParent);
  useLayoutEffect(() => { getParentRef.current = getParent; });

  const enabled = () => typeof window !== 'undefined' && window.innerWidth >= MIN_WIDTH;

  const clamp = useCallback((want: WindowOffset) => {
    const el = elRef.current;
    if (!el) return want;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const header = el.querySelector<HTMLElement>('[data-window-header]');
    const er = el.getBoundingClientRect();
    const hr = header?.getBoundingClientRect();
    const h = el.offsetHeight;
    // Animasyon sırasında ölçek 1 değildir; başlığın alt kenarı pencere yüksekliğiyle sınırlı alınır
    const headerBottom = hr ? Math.min(h, hr.bottom - er.top + el.scrollTop) : Math.min(h, 56);
    const shift = anchored ? appliedShift(el) : null;
    const base = shift ? { baseLeft: er.left - shift.dx, baseTop: er.top - shift.dy } : {};
    // Die Chartseite liegt als Ebene unter der App-Leiste und schneidet oben ab: dort endet auch das Ziehen (UI-45)
    const minTop = anchored ? (el.closest('[data-chart-page]')?.getBoundingClientRect().top ?? 0) : 0;
    return clampOffset(want, { vw, vh, w: el.offsetWidth, h, headerBottom, mode: kind === 'question' ? 'full' : 'header', minTop, ...base });
  }, [elRef, kind, anchored]);

  /** Bağlı pencerenin açılış yeri: kayma yatayda ekrana sığdırılır (1222-A1.5); ortalanan pencerelerde kayma olduğu gibi kalır */
  const fit = useCallback((want: WindowOffset): WindowOffset => {
    const el = elRef.current;
    if (!anchored || !el) return want;
    const baseLeft = el.getBoundingClientRect().left - appliedShift(el).dx;
    return { dx: fitOffsetX(want.dx, { vw: document.documentElement.clientWidth, w: el.offsetWidth, baseLeft }), dy: want.dy };
  }, [elRef, anchored]);

  const apply = useCallback((next: WindowOffset) => {
    offsetRef.current = next;
    setOffset((prev) => (prev.dx === next.dx && prev.dy === next.dy ? prev : next));
  }, []);

  const place = useCallback(() => {
    if (!enabled()) return apply({ dx: 0, dy: 0 });
    apply(clamp(rawRef.current ?? fit({ dx: 0, dy: 0 })));
  }, [apply, clamp, fit]);

  // Açılış: hatırlanan konum (pencere) ya da açan pencerenin ortası (soru), sonra kurala göre içeri çekilir
  useLayoutEffect(() => {
    if (!active) {
      initRef.current = false;
      return;
    }
    if (!elRef.current) return;
    if (!initRef.current) {
      initRef.current = true;
      if (kind === 'window') {
        const saved = windowId ? loadWindowOffset(windowId) : null;
        rawRef.current = saved && enabled() ? fit(saved) : saved;
      }
      else {
        const parent = getParentRef.current?.();
        if (parent) {
          const r = parent.getBoundingClientRect();
          rawRef.current = { dx: r.left + r.width / 2 - document.documentElement.clientWidth / 2, dy: r.top + r.height / 2 - document.documentElement.clientHeight / 2 };
        } else rawRef.current = null;
      }
    }
    place();
  }, [active, elRef, kind, windowId, place, fit]);

  // Tarayıcı penceresi ya da içerik boyutu değişince kural yeniden uygulanır
  useEffect(() => {
    if (!active) return;
    const onResize = () => place();
    window.addEventListener('resize', onResize);
    const el = elRef.current;
    const observer = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    if (el) observer?.observe(el);
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [active, place, elRef]);

  const commit = useCallback((next: WindowOffset) => {
    rawRef.current = next;
    apply(next);
    if (kind === 'window' && windowId) saveWindowOffset(windowId, next);
  }, [apply, kind, windowId]);

  const nudge = useCallback((dx: number, dy: number) => {
    if (!enabled()) return;
    commit(clamp({ dx: offsetRef.current.dx + dx, dy: offsetRef.current.dy + dy }));
  }, [clamp, commit]);

  const center = useCallback(() => {
    if (!enabled()) return;
    rawRef.current = null;
    apply(clamp(fit({ dx: 0, dy: 0 })));
    if (kind === 'window' && windowId) saveWindowOffset(windowId, null);
  }, [apply, clamp, fit, kind, windowId]);

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const el = elRef.current;
    if (!el || !enabled() || e.button !== 0 || !e.isPrimary) return;
    if (!isDragStart(e.target as Element, el, e.clientX, e.clientY)) return;
    const startX = e.clientX, startY = e.clientY, base = offsetRef.current;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (ev.buttons === 0) { up(); return; } // bırakma başka bir çerçevede (iframe) olduysa
      const dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!moved) {
        moved = true;
        setDragging(true);
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
        window.getSelection()?.removeAllRanges();
      }
      const next = clamp({ dx: base.dx + dx, dy: base.dy + dy });
      rawRef.current = next;
      apply(next);
    };
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved) return;
      setDragging(false);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      if (kind === 'window' && windowId && rawRef.current) saveWindowOffset(windowId, rawRef.current);
      // Sürükleme bir tıklama sayılmaz: bırakılan yerdeki öğeye tıklama gitmesin
      const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [apply, clamp, elRef, kind, windowId]);

  // Başlığa çift tık: ortala ve kaydı sil (başlıktaki düğmeler hariç)
  const onDoubleClick = useCallback((e: ReactMouseEvent<HTMLElement>) => {
    const target = e.target as Element;
    const root = elRef.current;
    if (!root || !enabled() || !ownsTarget(target, root, e.clientX, e.clientY) || !target.closest('[data-window-header]')) return;
    const hit = target.closest(INTERACTIVE);
    if (hit && !hit.closest('[data-window-grip]')) return;
    center();
  }, [center, elRef]);

  // Unmount sırasında yarım kalan sürüklemenin gövde stilini bırakma
  useEffect(() => () => { document.body.style.userSelect = ''; document.body.style.cursor = ''; }, []);

  const controls: Controls = { nudge, center };
  return {
    controls,
    dragging,
    // Sıfır kayma: `translate` hiç verilmez (aksi halde fixed torunların kapsayıcı bloğu olur)
    style: { translate: offset.dx === 0 && offset.dy === 0 ? 'none' : `${offset.dx}px ${offset.dy}px` } as const,
    handlers: { onPointerDown, onDoubleClick },
  };
}
