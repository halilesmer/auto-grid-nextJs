'use client';

import type { ConfirmResetFn } from '@/components/ResetConfirm';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Baseline, GripVertical, LayoutGrid, Lock, LockOpen, Minus, MoreHorizontal, PaintBucket, PenLine, Redo2, RotateCcw, Save, Settings2, Trash2, Type, Undo2, X } from 'lucide-react';
import { factoryStyleFor, type Drawing, type DrawingManager, type DrawingStyle } from 'lightweight-charts-drawing';
import { PhoneSlot, useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { Button } from '@/components/ui/button';
import { useT, type MessageKey } from '@/i18n';
import { barButtons, barFamily, firstPlace, keepAlpha, LOCK_DISABLED, nudge, PHONE_BAR_PX, placeSaved, savedRatio, type BarButton, type Rect } from '@/lib/chart-workspace/floatingBar';
import { FIB_KIND, PRESET_ID, factoryFibStyle, pickSimpleStyle, presetStyleOf, templateStyleOf, userTemplateNames } from '@/lib/chart-workspace/fibStyle';
import { cn } from '@/lib/utils';
import { useChartWorkspaceStore } from '@/store/useChartWorkspaceStore';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';
import { PresetReset } from './FibSettingsDialog';
import { OHLC_LINE_PX } from './IndicatorLegend';
import type { ChartBinding } from './runtime';

const PALETTE = ['#ffffff', '#d1d4dc', '#9598a1', '#434651', '#000000', '#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63', '#faa1a4', '#ffcc80', '#a5d6a7', '#90bff9', '#ce93d8'];
const WIDTHS = [1, 2, 3, 4], SIZES = [10, 12, 14, 16, 20, 24, 32], LINES = ['solid', 'dashed', 'dotted'] as const;
const COLOR_LABEL = { fib: 'color.fib', text: 'color.text', line: 'color', shape: 'color', multi: 'color' } as const;
const k = (key: string) => `fbar.${key}` as MessageKey;

/** Telefonda seçili çizim çubuğunun düğmesi: simge üstte, kısa yazı altta (tasarım B, 1224-A18.4). */
const PHONE_ITEM = 'h-12 w-full min-w-11 flex-col gap-0.5 rounded-lg px-px text-[10px] leading-[10px] font-normal [&_svg]:size-4';

/** Renk şeridi: tek renk ya da Fibonacci'nin görünen seviye renkleri. */
function stripColors(ds: readonly Drawing[], fill: boolean): string[] {
  const out: string[] = [];
  for (const d of ds) {
    const list = d.kind === FIB_KIND && !fill ? (d.style.levels ?? []).filter(l => l.visible !== false).map(l => l.color) : [fill ? d.style.backgroundColor || d.style.color : d.style.color];
    for (const c of list) { const v = (c ?? '#808080').slice(0, 7).toLowerCase(); if (!out.includes(v)) out.push(v); }
  }
  return out.length ? out.slice(0, 8) : ['#808080'];
}
const gradient = (colors: readonly string[]) => colors.length === 1 ? colors[0] : `linear-gradient(90deg,${colors.map((c, i) => `${c} ${i / colors.length * 100}% ${(i + 1) / colors.length * 100}%`).join(',')})`;

/** Seçili çizgi biçimi telefon düğmesinde yazı yerine çizginin kendisiyle görünür (uzun adlar düğmeye sığmaz). */
const DASH = { solid: undefined, dashed: '5 3', dotted: '1.5 3' } as const;
function LineSample({ style }: { style: keyof typeof DASH }) {
  return <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true" data-style={style}><line x1="1" y1="8" x2="17" y2="8" stroke="currentColor" strokeWidth="2" strokeDasharray={DASH[style]} /></svg>;
}

export interface DrawingFloatingToolbarProps {
  /** Sıfırlama sorusunu çalışma alanı açar: çubuk seçim kalkınca kaybolur, soru onunla gitmemeli */
  confirmReset: ConfirmResetFn;
  drawings: readonly Drawing[];
  /** Refs: yalnız efekt ve olay işleyicilerinde okunur */
  manager: RefObject<DrawingManager | null>;
  binding: ChartBinding;
  root: RefObject<HTMLDivElement | null>;
  overlayLayout: boolean;
  /** Çalışma alanı kilidi (araç çubuğundaki "Bütün çizimleri kilitle") */
  allLocked: boolean;
  /** Çizim sürüklenirken gizli (A4.13.5) */
  hidden: boolean;
  /** Her değişiklikten sonra tek geri alma adımı */
  onChange: () => void;
  onRemove: () => void;
  onSettings: (drawing: Drawing) => void;
  onMore: (at: { x: number; y: number }) => void;
  /** Şablon adı penceresi ve silme onayı çubuğun dışında durur: seçim kalkınca çubuk kapanır, pencere kapanmamalı */
  onSaveTemplate: (drawing: Drawing) => void;
  onDeleteTemplate: (name: string, kind: string) => void;
  /** Telefonda çubuk alt sıranın yerine geçer; geri al ve yinele onunla birlikte durur */
  history?: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean };
}

/** Seçili çizimin yüzen araç çubuğu (plan 1110-A4.13, UI-29). Düğme listesi türe göre (floatingBar.ts). */
export function DrawingFloatingToolbar({ drawings, manager, binding, root: rootRef, overlayLayout, allLocked, hidden, onChange, onRemove, onSettings, onMore, onSaveTemplate, onDeleteTemplate, confirmReset, history }: DrawingFloatingToolbarProps) {
  const t = useT();
  // Telefon düzeni (UI-39): düğmeler açıkken alt sıranın yerine, kapalıyken grafiğin altında zaman ekseninin üstünde
  const inFrame = useInPhoneFrame() && overlayLayout;
  const buttonsShown = usePhoneFrameStore(s => s.buttons);
  const docked = inFrame && buttonsShown;
  const bar = useRef<HTMLDivElement>(null);
  const saved = useChartWorkspaceStore(s => s.floatingBar);
  const kind = drawings.length === 1 ? drawings[0].kind : '';
  const userTemplates = useChartWorkspaceStore(s => s.drawingTemplates[kind]);
  const [tick, setTick] = useState(0);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState<{ id: BarButton; left: number } | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number; width: number; phone: boolean } | null>(null);
  const templates = useMemo(() => userTemplateNames(userTemplates).sort((a, b) => a.localeCompare(b, 'tr')), [userTemplates]);
  const family = barFamily(drawings.map(d => d.kind));
  const buttons = barButtons(family);
  const first = drawings[0];
  const frozen = allLocked || drawings.some(d => d.locked);
  const frozenHint = allLocked ? t(k('allLocked')) : t(k('locked'));
  const idKey = drawings.map(d => d.id).join('|');

  useEffect(() => {
    const observer = new ResizeObserver(() => setTick(n => n + 1));
    observer.observe(binding.host); if (rootRef.current) observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, [binding, rootRef]);

  // Yer: sürüklenen/kaydedilmiş oran, yoksa ilk yer (A4.13.2); grafik, legend ya da seçim değişince yeniden hesaplanır
  useLayoutEffect(() => {
    const el = bar.current, root = rootRef.current; if (!el || !root || binding.isDisposed()) return;
    const rr = root.getBoundingClientRect(), hr = binding.host.getBoundingClientRect();
    const ox = hr.left - rr.left, oy = hr.top - rr.top;
    const phone = inFrame || hr.width < PHONE_BAR_PX;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    let next: { left: number; top: number; width: number; phone: boolean };
    // Yeni telefon düzeninde zaman ekseni açık kalır; dar ama telefon düzeni olmayan grafikte çubuk en altta
    if (phone) next = { left: ox, top: oy + hr.height - size.height - (inFrame ? binding.chart.timeScale().height() : 0), width: hr.width, phone };
    else {
      const leftScale = binding.chart.priceScale('left'), rightScale = binding.chart.priceScale('right');
      const area = { width: hr.width, height: hr.height, left: Math.round(leftScale.options().visible ? leftScale.width() : 0), right: Math.round(rightScale.options().visible ? rightScale.width() : 0), top: 0, bottom: 28 };
      const ratio = drag ?? saved;
      let p = ratio ? placeSaved(ratio, size, area) : null;
      if (!p) {
        const rel = (r: DOMRect): Rect => ({ left: r.left - hr.left, top: r.top - hr.top, right: r.right - hr.left, bottom: r.bottom - hr.top });
        const pane = binding.chart.panes()[0]?.getHTMLElement()?.getBoundingClientRect();
        const obstacles: Rect[] = [];
        if (!overlayLayout) obstacles.push({ left: 0, top: 0, right: 300, bottom: OHLC_LINE_PX });
        root.querySelectorAll<HTMLElement>('[data-indicator-row]').forEach(row => { const r = row.getBoundingClientRect(); if (pane && r.top < pane.bottom) obstacles.push(rel(r)); });
        root.ownerDocument.querySelectorAll<HTMLElement>('[data-dock-pkg][data-zone="free"]').forEach(pkg => obstacles.push(rel(pkg.getBoundingClientRect())));
        p = firstPlace(area, size, obstacles);
      }
      next = { left: ox + p.left, top: oy + p.top, width: 0, phone };
    }
    setPlace(prev => prev && prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.phone === next.phone ? prev : next);
  }, [binding, rootRef, overlayLayout, saved, drag, tick, idKey, family, hidden, inFrame, docked]);

  // Esc: önce açık kutu, sonra seçim. Kutunun dışına tık kutuyu kapatır.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest('input, textarea, select, [contenteditable]') || document.querySelector('[role="dialog"][aria-modal="true"], [data-testid="drawing-context-menu"]')) return;
      if (open) setOpen(null); else manager.current?.select([]);
    };
    const down = (e: PointerEvent) => { if (open && !bar.current?.contains(e.target as Node)) setOpen(null); };
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', down, true);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', down, true); };
  }, [open, manager]);
  useEffect(() => { const f = requestAnimationFrame(() => setOpen(null)); return () => cancelAnimationFrame(f); }, [idKey]);

  const patch = (change: (d: Drawing) => Drawing) => {
    const m = manager.current; if (!m) return;
    for (const d of drawings) m.update(change(m.get(d.id) ?? d));
    onChange(); setOpen(null);
  };
  const setColor = (c: string, fill = false) => patch(d => {
    if (fill) return { ...d, style: { ...d.style, backgroundColor: keepAlpha(d.style.backgroundColor || d.style.color, c) } };
    return { ...d, style: { ...d.style, color: keepAlpha(d.style.color, c), ...(d.style.levels ? { levels: d.style.levels.map(l => ({ ...l, color: keepAlpha(l.color, c) })) } : {}) } };
  });
  const toggleLock = () => { const all = drawings.every(d => d.locked); patch(d => ({ ...d, locked: !all })); };
  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const el = bar.current; if (!el || place?.phone || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget; handle.setPointerCapture(e.pointerId);
    const hr = binding.host.getBoundingClientRect(), br = el.getBoundingClientRect(), dx = e.clientX - br.left, dy = e.clientY - br.top;
    const at = (ev: PointerEvent) => savedRatio(Math.max(0, Math.min(hr.width - br.width, ev.clientX - hr.left - dx)), Math.max(0, Math.min(hr.height - br.height, ev.clientY - hr.top - dy)), hr);
    let last = at(e.nativeEvent);
    const move = (ev: PointerEvent) => { last = at(ev); setDrag(last); };
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); setDrag(null); useChartWorkspaceStore.getState().setFloatingBar(last); };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  };
  const handleKey = (e: ReactKeyboardEvent) => {
    const el = bar.current; if (!el || place?.phone) return;
    const hr = binding.host.getBoundingClientRect(), br = el.getBoundingClientRect();
    const next = nudge(saved ?? savedRatio(br.left - hr.left, br.top - hr.top, hr), e.key, e.shiftKey);
    if (!next) return;
    e.preventDefault(); useChartWorkspaceStore.getState().setFloatingBar(next);
  };

  const widthOf = first?.style.width ?? 1;
  const colorLabel = COLOR_LABEL[family];
  const disabledFor = (id: BarButton) => frozen && LOCK_DISABLED.includes(id);
  const hintFor = (id: BarButton, base: string) => disabledFor(id) ? frozenHint : base;
  const icon = (node: ReactNode, colors: string[]) => <span className="grid justify-items-center gap-0.5">{node}<i className="block h-[3px] w-[18px] rounded-sm" style={{ background: gradient(colors) }} data-testid="fbar-strip" /></span>;
  const narrowSize = place?.phone ? 'icon' as const : 'icon-sm' as const;
  const size = inFrame ? 'xs' as const : narrowSize;
  const base = cn('rounded-md text-foreground', inFrame && PHONE_ITEM);
  const wide = cn('tabular-nums', !inFrame && 'w-auto gap-1 px-2 text-xs');
  // Grafiğin altındaki tek sırada: eşit paylar, ama en uzun kelimeden dar değil; iki kelimeli yazı iki satıra iner
  const phoneWrap = docked ? 'min-w-0 flex-1' : 'min-w-min flex-1 basis-0';
  const wrap = inFrame ? phoneWrap : undefined;
  const label = (text: string) => inFrame ? <span className={cn('text-center', docked ? 'whitespace-nowrap' : 'whitespace-normal')}>{text}</span> : null;
  const opener = (id: BarButton) => (e: ReactMouseEvent<HTMLButtonElement>) => { const left = e.currentTarget.parentElement?.offsetLeft ?? 0; setOpen(o => o?.id === id ? null : { id, left }); };

  const render = (id: BarButton): ReactNode => {
    const menu = { 'aria-haspopup': 'menu' as const, 'aria-expanded': open?.id === id, disabled: disabledFor(id), onClick: opener(id) };
    switch (id) {
      case 'template': return <Button key={id} size={size} variant="ghost" className={base} wrapperClassName={wrap} data-testid="fbar-template" aria-label={t(k('template'))} hint={hintFor(id, t(k('template.hint')))} {...menu}><LayoutGrid size={16} />{label(t(k('template')))}</Button>;
      case 'color': return <Button key={id} size={size} variant="ghost" className={base} wrapperClassName={wrap} data-testid="fbar-color" aria-label={t(k(colorLabel))} hint={hintFor(id, t(k(`${colorLabel}.hint`)))} {...menu}>{icon(family === 'text' ? <Baseline size={16} /> : <PenLine size={16} />, stripColors(drawings, false))}{label(t(k(colorLabel)))}</Button>;
      case 'fill': return <Button key={id} size={size} variant="ghost" className={base} wrapperClassName={wrap} data-testid="fbar-fill" aria-label={t(k('fill'))} hint={hintFor(id, t(k('fill.hint')))} {...menu}>{icon(<PaintBucket size={16} />, stripColors(drawings, true))}{label(t(k('fill')))}</Button>;
      case 'width': return <Button key={id} size={size} variant="ghost" className={cn(base, wide)} wrapperClassName={wrap} data-testid="fbar-width" aria-label={t(k('width'))} hint={hintFor(id, t(k(family === 'fib' ? 'width.fib.hint' : 'width.hint')))} {...menu}>{inFrame ? <><span className="flex h-[19px] items-center gap-0.5 text-xs"><Minus size={12} />{widthOf}px</span>{label(t(k('width')))}</> : `${widthOf}px`}</Button>;
      case 'style': return <Button key={id} size={size} variant="ghost" className={cn(base, wide)} wrapperClassName={wrap} data-testid="fbar-style" aria-label={t(k('style'))} hint={hintFor(id, t(k('style.hint')))} {...menu}>{inFrame ? <><span className="flex h-[19px] items-center"><LineSample style={first?.style.lineStyle ?? 'solid'} /></span>{label(t(k('style')))}</> : t(k(`style.${first?.style.lineStyle ?? 'solid'}`))}</Button>;
      case 'size': return <Button key={id} size={size} variant="ghost" className={cn(base, wide)} wrapperClassName={wrap} data-testid="fbar-size" aria-label={t(k('size'))} hint={hintFor(id, t(k('size.hint')))} {...menu}>{inFrame ? <><span className="flex h-[19px] items-center gap-0.5 text-xs"><Type size={12} />{first?.style.fontSize ?? 14}</span>{label(t(k('size')))}</> : <><Type size={14} />{first?.style.fontSize ?? 14}</>}</Button>;
      case 'settings': return <Button key={id} size={size} variant="ghost" className={base} wrapperClassName={wrap} data-testid="fbar-settings" aria-label={t(k('settings'))} hint={t(k(family === 'fib' ? 'settings.fib.hint' : 'settings.other.hint'))} onClick={() => first && onSettings(first)}><Settings2 size={16} />{label(t(k('settings')))}</Button>;
      case 'lock': { const all = drawings.length > 0 && drawings.every(d => d.locked); return <Button key={id} size={size} variant="ghost" className={cn(base, all && 'text-primary')} wrapperClassName={wrap} data-testid="fbar-lock" aria-pressed={all} aria-label={t(k(all ? 'unlock' : 'lock'))} hint={allLocked ? frozenHint : t(k(all ? 'unlock.hint' : 'lock.hint'))} disabled={allLocked} onClick={toggleLock}>{all ? <Lock size={16} /> : <LockOpen size={16} />}{label(t(k(all ? 'unlock' : 'lock')))}</Button>; }
      case 'remove': return <Button key={id} size={size} variant="ghost" className={cn(base, 'hover:text-danger')} wrapperClassName={wrap} data-testid="fbar-remove" aria-label={t(k('remove'))} hint={hintFor(id, t(k('remove.hint')))} disabled={disabledFor(id)} onClick={onRemove}><Trash2 size={16} />{label(t(k('remove')))}</Button>;
      default: return <Button key={id} size={size} variant="ghost" className={base} wrapperClassName={wrap} data-testid="fbar-more" aria-haspopup="menu" aria-label={t(k('more'))} hint={t(k('more.hint'))} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onMore({ x: r.left, y: r.bottom + 4 }); }}><MoreHorizontal size={16} />{label(t(k('more')))}</Button>;
    }
  };

  const store = useChartWorkspaceStore.getState;
  const isFib = kind === FIB_KIND;
  const applyTemplate = (style: Partial<DrawingStyle>, remember = true) => {
    patch(d => ({ ...d, style: { ...d.style, ...style } }));
    if (remember && !isFib && kind) store().saveDrawingDefault(style, kind);
  };
  const applyFactory = () => {
    if (isFib) { applyTemplate(factoryFibStyle(), false); return; }
    applyTemplate(pickSimpleStyle(factoryStyleFor(kind as never)), false); store().clearDrawingDefault(kind);
  };
  const activeName = (style: Partial<DrawingStyle>) => {
    const cur = templateStyleOf(kind, first?.style);
    return JSON.stringify(cur) === JSON.stringify(templateStyleOf(kind, style));
  };
  const desktopPop = place?.phone ? 'inset-x-1 bottom-full mb-1' : 'top-full mt-1';
  const popPlace = inFrame ? 'inset-x-1.5 bottom-full mb-1.5 max-h-[min(20rem,50dvh)] overflow-y-auto' : desktopPop;
  const pop = (items: ReactNode) => <div role="menu" data-testid={`fbar-pop-${open?.id}`} style={place?.phone || inFrame ? undefined : { left: open?.left }}
    className={cn('absolute z-10 rounded-xl border border-border bg-popover p-2 shadow-2xl', popPlace)}>{items}</div>;
  const list = (children: ReactNode) => <div className="flex min-w-36 flex-col gap-0.5">{children}</div>;
  // Telefonda seçenekler yan yana, parmak boyunda (tasarım B)
  const options = (children: ReactNode) => inFrame ? <div className="flex gap-0.5 [&>*]:min-w-0 [&>*]:flex-1">{children}</div> : list(children);
  const item = (key: string | number, label: string, hint: string, pressed: boolean | undefined, testId: string, run: () => void) => <Button key={key} size="sm" variant="ghost" className={cn('justify-start', inFrame && 'h-11 w-full justify-center px-1 sm:h-11', inFrame && pressed && 'bg-accent text-primary')} wrapperClassName={inFrame ? 'min-w-0' : undefined} aria-pressed={pressed} data-testid={testId} hint={hint} onClick={run}>{label}</Button>;
  const popup = (): ReactNode => {
    if (!open) return null;
    if (open.id === 'color' || open.id === 'fill') return pop(<div className={cn('grid gap-1', inFrame ? 'grid-cols-8' : 'grid-cols-10')}>{PALETTE.map(c => <Button key={c} size="icon-xs" variant="ghost" className={inFrame ? 'h-11 w-full p-0' : 'size-5 rounded border border-border p-0'} style={inFrame ? undefined : { background: c }} data-testid="fbar-swatch" aria-label={t(k('swatch'), { color: c })} hint={t(k('swatch.hint'), { color: c })} onClick={() => setColor(c, open.id === 'fill')}>{inFrame ? <span className="block size-7 rounded-md border border-border" style={{ background: c }} /> : undefined}</Button>)}</div>);
    if (open.id === 'width') return pop(options(WIDTHS.map(n => item(n, t(k('width.option'), { n }), t(k('width.option.hint'), { n }), n === widthOf, `fbar-width-${n}`, () => patch(d => ({ ...d, style: { ...d.style, width: n } }))))));
    if (open.id === 'style') return pop(options(LINES.map(s => item(s, t(k(`style.${s}`)), t(k(`style.${s}.hint`)), first?.style.lineStyle === s, `fbar-style-${s}`, () => patch(d => ({ ...d, style: { ...d.style, lineStyle: s } }))))));
    if (open.id === 'size') return pop(options(SIZES.map(n => item(n, t(k('size.option'), { n }), t(k('size.option.hint'), { n }), n === (first?.style.fontSize ?? 14), `fbar-size-${n}`, () => patch(d => ({ ...d, style: { ...d.style, fontSize: n } }))))));
    if (open.id === 'template') return pop(list(<>
      {isFib && <div className="flex items-center gap-1" data-testid="fbar-template-preset-row">
        <div className="min-w-0 flex-1">{item('preset', userTemplates?.[PRESET_ID] ? `${t('fib.presetName')} (${t('fib.changed')})` : t('fib.presetName'), t(k('template.preset.hint')), undefined, 'fbar-template-preset', () => applyTemplate(presetStyleOf(userTemplates)))}</div>
        {userTemplates?.[PRESET_ID] && <PresetReset testId="fbar-template-preset-reset" onReset={() => confirmReset('preset', 'now', () => { useChartWorkspaceStore.getState().deleteDrawingTemplate(PRESET_ID, kind); setOpen(null); })} />}
      </div>}
      {templates.map(n => <div key={n} className="group flex items-center" data-testid="fbar-template-row">
        <div className="min-w-0 flex-1">{item(n, n, t(k('template.user.hint')), activeName(userTemplates?.[n] ?? {}) || undefined, 'fbar-template-user', () => applyTemplate(templateStyleOf(kind, userTemplates?.[n])))}</div>
        <Button size="icon-xs" variant="ghost" className={cn('shrink-0 text-muted-foreground hover:text-danger', inFrame && 'size-11')} data-testid="fbar-template-delete" aria-label={t('fib.deleteTemplate', { name: n })} hint={t('fib.deleteTemplate.hint')} onClick={() => { onDeleteTemplate(n, kind); setOpen(null); }}><X size={14} /></Button>
      </div>)}
      <Button size="sm" variant="ghost" className={cn('justify-start gap-2', inFrame && 'h-11 sm:h-11')} data-testid="fbar-template-save" hint={t('ctx.saveTemplate.hint')} onClick={() => { if (first) onSaveTemplate(first); setOpen(null); }}><Save size={14} />{t('ctx.saveTemplate')}</Button>
      <Button size="sm" variant="ghost" className={cn('justify-start gap-2', inFrame && 'h-11 sm:h-11')} data-testid="fbar-template-defaults" hint={t('fib.applyDefaults.hint')} onClick={() => confirmReset('fib', 'now', () => applyFactory())}><RotateCcw size={14} />{t('fib.applyDefaults')}</Button>
    </>));
    return null;
  };

  if (!first) return null;
  const historyButtons = history && docked && ([
    { id: 'undo', run: history.undo, can: history.canUndo, label: 'cw.undo', hint: 'cw.undo.hint', empty: 'cw.undoEmpty.hint', short: 'phone.undo', Icon: Undo2 },
    { id: 'redo', run: history.redo, can: history.canRedo, label: 'cw.redo', hint: 'cw.redo.hint', empty: 'cw.redoEmpty.hint', short: 'phone.redo', Icon: Redo2 },
  ] as const).map(({ id, run, can, label: aria, hint, empty, short, Icon }) => <Button key={id} size="xs" variant="ghost" className={cn('rounded-lg text-foreground', PHONE_ITEM)} wrapperClassName="min-w-0 flex-1" data-testid={`fbar-${id}`}
    aria-label={t(aria)} hint={t(can ? hint : empty)} disabled={!can} onClick={run}>
    <Icon size={16} /><span className="whitespace-nowrap">{t(short)}</span>
  </Button>);
  const placed = place?.phone ? 'justify-between rounded-none border-x-0 border-b-0 shadow-none' : 'rounded-xl';
  const floating = inFrame ? 'border-y p-0.5' : cn('flex items-center gap-0.5 border p-0.5 shadow-lg', placed);
  const toolbar = <div ref={bar} role="toolbar" aria-label={t(k('label'))} data-testid="drawing-floating-toolbar" data-phone={inFrame || place?.phone ? 'true' : 'false'} data-multi={family === 'multi'} data-phone-tools={inFrame ? '' : undefined}
    style={docked
      ? { visibility: hidden ? 'hidden' : 'visible', pointerEvents: hidden ? 'none' : undefined }
      : { left: place?.left ?? 0, top: place?.top ?? 0, width: place?.phone ? place.width : undefined, visibility: place && !hidden ? 'visible' : 'hidden', pointerEvents: hidden ? 'none' : undefined }}
    className={cn('absolute z-[55] border-border bg-card', docked ? 'inset-x-0 bottom-0 -top-px border-t border-primary px-1.5 pb-3 pt-1.5 short:pb-1.5' : floating)}
    onPointerDown={e => e.stopPropagation()}>
    {!inFrame && !place?.phone && <Button size="icon-sm" variant="ghost" className="w-5 cursor-grab touch-none rounded-md px-0 active:cursor-grabbing" data-testid="fbar-handle" aria-label={t(k('handle'))} hint={t(k('handle.hint'))}
      onPointerDown={startDrag} onDoubleClick={() => useChartWorkspaceStore.getState().setFloatingBar(null)} onKeyDown={handleKey}><GripVertical size={14} /></Button>}
    {/* Telefonda düğmeler kendi sırasında: sığmazsa yatay kayar, açılan kutu kaydırmanın dışında kalır */}
    {inFrame
      ? <div className={docked ? 'grid h-full grid-cols-5 content-start gap-1 overflow-auto short:min-[640px]:flex' : 'flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'}>
        {buttons.map(id => render(id))}
        {historyButtons}
      </div>
      : buttons.map(id => render(id))}
    {popup()}
  </div>;
  return docked ? <PhoneSlot slot="bottom">{toolbar}</PhoneSlot> : toolbar;
}
