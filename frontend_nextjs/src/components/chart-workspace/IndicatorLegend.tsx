'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { DrawingManager } from 'lightweight-charts-drawing';
import type { MouseEventParams, Time } from 'lightweight-charts';
import { ArrowDown, ArrowLeftRight, ArrowUp, Bell, ChevronsDownUp, ChevronsUpDown, Copy, Eye, EyeOff, FunctionSquare, Info, ListTree, MoreHorizontal, Plus, Settings2, Star, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuGroup, DropdownMenuItem, useDropdownClose } from '@/components/ui/dropdown-menu';
import { useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { lineMenuAllows, type LineMenuTrigger } from '@/lib/chart-workspace/lineMenu';
import type { Appearance } from '@/lib/chart-workspace/settings';
import { IndicatorLineMenu } from './IndicatorLineMenu';
import { useToolGrace } from './drawingPriority';
import { CHART_DOUBLE_TAP_EVENT, touchOwnsDouble, type ChartDoubleTap } from './touchEvents';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';
import { isOscillator, isSystemRsi, legendValueOptions, type Indicator, type Value } from '@/lib/chart-workspace/indicators';
import { lineTarget, nextSelection, type DrawingPriority } from '@/lib/chart-workspace/hover';
import { isSystemPane, type SystemPaneId } from '@/lib/chart-workspace/paneOrder';
import { OSC_LEGEND_TOP_PX, PANES_CHANGED_EVENT, type ChartBinding, type IndicatorRenderer, type SystemPaneModel } from './runtime';

/** Separate names for several instances of one kind, so buttons and alarms stay distinguishable. */
export function indicatorNames(indicators: readonly Indicator[]) {
  const seen = new Map<string, number>(), names = new Map<string, string>();
  for (const indicator of indicators) {
    const total = indicators.filter(item => item.kind === indicator.kind).length, number = (seen.get(indicator.kind) ?? 0) + 1;
    seen.set(indicator.kind, number);
    names.set(indicator.id, total > 1 ? `${indicator.kind} ${number}` : indicator.kind);
  }
  return names;
}

/** Parameters in the status line: `(7)` or, with "inputs in status line", `7 Close` */
function paramsText(indicator: Indicator, t: (key: MessageKey) => string): string {
  const lengths = indicator.kind === 'EWO' || indicator.kind === 'MACD' ? `${indicator.period}/${indicator.slow}` : String(indicator.period);
  if (!indicator.statusInputs) return ` (${lengths})`;
  return indicator.kind === 'ATR' ? ` ${lengths}` : ` ${lengths} ${t(`ind.src.${indicator.source}` as MessageKey)}`;
}

export interface OscillatorActions {
  movePane: (paneId: string, offset: -1 | 1) => void;
  toggleCollapsed: (paneId: string) => void;
  toggleMaximized: (paneId: string) => void;
  removePane: (paneId: string) => void;
  toggleVisible: (indicator: Indicator) => void;
  /** Changes fields of one indicator (line menu: color, pattern, width) */
  update: (indicator: Indicator, change: Partial<Indicator>) => void;
  /** Eye of a system pane (RSI(7)) */
  toggleSystemVisible: (id: SystemPaneId) => void;
  openSettings: (indicator: Indicator) => void;
  switchScale: (indicator: Indicator) => void;
  moveToPane: (indicator: Indicator, paneId: string | null) => void;
  openAlarm: (indicator: Indicator) => void;
  toggleFavorite: (indicator: Indicator) => void;
  copy: (indicator: Indicator) => void;
  openInfo: (indicator: Indicator, formula: boolean) => void;
  remove: (indicator: Indicator) => void;
}

interface Props {
  binding: ChartBinding | null;
  renderer: RefObject<IndicatorRenderer | null>;
  manager: RefObject<DrawingManager | null>;
  /** Every indicator of the chart, hidden ones included, so a hidden one can be shown again. */
  indicators: Indicator[];
  /** Latest value of each drawn indicator; the legend shows it while the crosshair is off the chart. */
  latest: { config: Indicator; value: Value }[];
  names: ReadonlyMap<string, string>;
  favorites: readonly string[];
  /** Effective axis of each indicator. */
  sideOf: (indicator: Indicator) => 'left' | 'right';
  maximizedPaneId: string | null;
  alarmsAvailable: boolean;
  atLimit: boolean;
  overlayLayout: boolean;
  showNames: boolean;
  showParams: boolean;
  showValues: boolean;
  /** Setting „Çizgi menüsü“: which trigger may open the line menu */
  lineMenuMode: Appearance['lineMenu'];
  textStyle?: CSSProperties;
  actions: OscillatorActions;
  /** System oscillators of the switched-on layers; they share the pane model, the row and the pane buttons with the user oscillators */
  systemPanes?: readonly SystemPaneModel[];
  /** Panes from top to bottom (user pane ids and system ids) */
  paneOrder?: readonly string[];
}

interface Layout { tops: readonly number[]; paneOf: Readonly<Record<string, number | null>>; priceInset: number; priceHeight: number; heights: readonly number[]; scaleWidth: number }
/** Phone: below this pane height a 34 px row would cover the logo of the chart library; the row then starts at its right edge */
const LOGO_CLEAR_PANE_PX = 62, LOGO_RIGHT_PX = 46;
const NO_LAYOUT: Layout = { tops: [], paneOf: {}, priceInset: 0, priceHeight: 0, heights: [], scaleWidth: 0 };
const NO_SYSTEM: readonly SystemPaneModel[] = [];
/** Height of the chart's own OHLC line at the top of the price pane (not shown on the formation page), so the price legend sits below it. */
export const OHLC_LINE_PX = 20;
const sameLayout = (a: Layout, b: Layout) => a.priceInset === b.priceInset && a.priceHeight === b.priceHeight && a.heights.length === b.heights.length && a.heights.every((h, i) => h === b.heights[i]) && a.scaleWidth === b.scaleWidth && a.tops.length === b.tops.length && a.tops.every((top, i) => top === b.tops[i]) && Object.keys(b.paneOf).every(id => a.paneOf[id] === b.paneOf[id]);
/** Buttons stay hidden until the row or its stack gets the mouse or the keyboard focus; touch screens have no hover, so they always show. */
const REVEAL = 'opacity-0 transition-opacity has-[[aria-expanded=true]]:opacity-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100';
const REVEAL_PANE = 'opacity-0 transition-opacity group-hover/stack:opacity-100 group-focus-within/stack:opacity-100 [@media(hover:none)]:opacity-100';
/** Bereichsknöpfe wie in TradingView (Vorlage 1106-A3, Artifact v3): 34 px schwarze Kacheln mit Rahmen, Icon 16 px. */
const PANE_TILE = 'size-[34px] rounded-[5px] border-2 border-[#464646] bg-black text-[#dbdbdb] hover:bg-black hover:text-white';
/** 1119-B1.5: in an oscillator pane the legend row fits the 22 px strip above the chart (OSC_LEGEND_PX); the pane tiles stay 34 px (UI-11) */
const COMPACT_BUTTON = 'size-5';
/** UI-39: on the phone a legend row is one button of 34 px (color mark, name, value), lower in a lower pane so two panes' rows do not overlap */
const PHONE_ROW = 'h-auto min-h-[var(--legend-row,34px)] w-auto min-w-0 max-w-full justify-start gap-1.5 whitespace-normal rounded-md bg-card/88 px-1.5 py-0.5 text-left text-[10px] leading-3 font-normal';
/** Room below the price rows for the button to the latest candle (UI-26): 28 px and its 8 px gap */
const LATEST_BUTTON_ROOM_PX = 40;
const PHONE_PANE_ACTION = 'h-auto min-h-11 w-full min-w-0 flex-col gap-0.5 whitespace-normal rounded-lg px-1 py-1 text-center text-[11px] leading-3 font-normal';
/** Vergrößern als abgerundeter Rahmen wie in der Vorlage, ohne Pfeile. */
const MaximizeIcon = ({ size = 16 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3.5" /></svg>;

/** The buttons of a pane at the foot of the row menu on the phone; the same actions as the tiles in the chart */
function PaneMenuGroup({ paneId, name, collapsed, maximized, first, last, actions }: { paneId: string; name: string; collapsed: boolean; maximized: boolean; first: boolean; last: boolean; actions: OscillatorActions }) {
  const t = useT(), close = useDropdownClose();
  const button = (action: string, hint: MessageKey, aria: MessageKey, label: MessageKey, icon: ReactNode, run: () => void, disabled = false, span = 'col-span-2', expanded?: boolean) =>
    <div className={`${span} flex min-w-0`}><Button variant="ghost" wrapperClassName="w-full" className={PHONE_PANE_ACTION} data-pane-action={action} aria-expanded={expanded} hint={t(hint)} aria-label={t(aria, { indicator: name })} disabled={disabled} onClick={() => { close(); run(); }}>{icon}<span>{t(label)}</span></Button></div>;
  return <DropdownMenuGroup className="grid grid-cols-6 gap-1">
    {button('collapse', collapsed ? 'cw.paneExpand.hint' : 'cw.paneCollapse.hint', collapsed ? 'cw.paneExpand' : 'cw.paneCollapse', collapsed ? 'phone.pane.expand' : 'phone.pane.collapse', collapsed ? <ChevronsUpDown size={16} /> : <ChevronsDownUp size={16} />, () => actions.toggleCollapsed(paneId), false, 'col-span-2', !collapsed)}
    {button('maximize', maximized ? 'cw.paneRestore.hint' : 'cw.paneMaximize.hint', maximized ? 'cw.paneRestore' : 'cw.paneMaximize', maximized ? 'phone.pane.restore' : 'phone.pane.maximize', <MaximizeIcon />, () => actions.toggleMaximized(paneId))}
    {button('remove', 'cw.paneRemove.hint', 'cw.paneRemoveNamed', 'phone.pane.remove', <Trash2 size={16} />, () => actions.removePane(paneId))}
    {button('up', first ? 'phone.pane.up.off.hint' : 'cw.paneUp.hint', 'cw.paneUp', 'phone.pane.up', <ArrowUp size={16} />, () => actions.movePane(paneId, -1), first, 'col-span-3')}
    {button('down', last ? 'phone.pane.down.off.hint' : 'cw.paneDown.hint', 'cw.paneDown', 'phone.pane.down', <ArrowDown size={16} />, () => actions.movePane(paneId, 1), last, 'col-span-3')}
  </DropdownMenuGroup>;
}

export function IndicatorLegend({ binding, renderer, manager, indicators, latest, names, favorites, sideOf, maximizedPaneId, alarmsAvailable, atLimit, overlayLayout, showNames, showParams, showValues, lineMenuMode, textStyle, actions, systemPanes = NO_SYSTEM, paneOrder }: Props) {
  const t = useT(), fmt = useFormat();
  const wrapper = useRef<HTMLDivElement>(null);
  // UI-39: on the phone the price row of the crosshair covers the top of the chart; the names of the price pane move below it
  const crosshairRow = usePhoneFrameStore(s => s.crosshairRow);
  // UI-39: on the phone the rows are shown with the buttons around the chart only
  const phone = useInPhoneFrame() && overlayLayout;
  const phoneButtons = usePhoneFrameStore(s => s.buttons);
  const [layout, setLayout] = useState<Layout>(NO_LAYOUT);
  const [hover, setHover] = useState<{ time: number | null; values: Map<string, Value> | null; pane: number | null; line: string | null }>({ time: null, values: null, pane: null, line: null });
  const [selected, setSelected] = useState<string | null>(null);
  const [lineMenu, setLineMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const closeLineMenu = useCallback(() => setLineMenu(null), []);
  const toolRecent = useToolGrace(binding?.host ?? null, () => manager.current?.tool() != null);
  const toolRecentRef = useRef(toolRecent);
  useEffect(() => { toolRecentRef.current = toolRecent; }, [toolRecent]);
  const oscillators = indicators.filter(isOscillator);
  // Every pane of the chart in its order. A pane hidden with the eye keeps its chart pane and its height (TradingView).
  const known = [...systemPanes.map(pane => pane.id as string), ...new Set(oscillators.map(item => item.paneId))];
  const paneIds = paneOrder ? [...paneOrder.filter(id => known.includes(id)), ...known.filter(id => !paneOrder.includes(id))] : known;
  const paneKey = `${indicators.map(item => `${item.id}${item.paneId}${item.visible}${item.paneCollapsed}`).join('|')}#${systemPanes.map(pane => `${pane.id}${pane.hidden}${pane.collapsed}`).join('|')}#${paneIds.join('|')}`;
  const selectedId = indicators.some(item => item.id === selected) ? selected : null;

  // The crosshair and clicks come from the chart; the legend keeps its own state so a mouse move does not render the whole workspace.
  useEffect(() => {
    if (!binding || binding.isDisposed()) return;
    const { chart } = binding;
    const priority = (): DrawingPriority => ({ toolActive: manager.current?.tool() != null, drawingHovered: manager.current?.hoveredId() != null });
    const ownerOf = (param: MouseEventParams<Time>) => {
      // Price lines (RSI bands, zero line) also report their series, so only the series itself counts.
      const info = param.hoveredInfo;
      let series = param.hoveredSeries;
      if (info) series = info.objectKind === 'series' ? info.series : undefined;
      return renderer.current?.ownerOf(series) ?? null;
    };
    let frame = 0, latestParam: MouseEventParams<Time> | null = null;
    const onMove = (param: MouseEventParams<Time>) => {
      latestParam = param;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const current = latestParam; if (!current) return;
        const time = current.point && current.time !== undefined ? Number(current.time) : null;
        const pane = current.point ? current.paneIndex ?? null : null, line = current.point ? lineTarget(ownerOf(current), priority()) : null;
        setHover(prev => prev.time === time && prev.pane === pane && prev.line === line ? prev : { time, pane, line, values: time === null ? null : renderer.current?.valuesAt(time) ?? null });
      });
    };
    const onClick = (param: MouseEventParams<Time>) => setSelected(prev => nextSelection(prev, ownerOf(param), priority()));
    // Line menu (A7.4/A7.5): the line under the pointer comes from the last chart event; a drawing tool or a drawing under the mouse wins (priority)
    const open = (trigger: LineMenuTrigger, clientX: number, clientY: number, event?: Event) => {
      if (!lineMenuAllows(lineMenuMode, trigger) || toolRecentRef.current()) return;
      const current = latestParam, id = current ? ownerOf(current) : null;
      if (!id || lineTarget(id, priority()) !== id) return;
      event?.preventDefault();
      setLineMenu({ x: clientX, y: clientY, id });
    };
    const onContext = (event: MouseEvent) => open('context', event.clientX, event.clientY, event);
    const onDouble = (param: MouseEventParams<Time>) => {
      latestParam = param;
      if (touchOwnsDouble(binding.host)) return;
      // `param.point` is relative to the pane under the pointer; the viewport position comes from the DOM event (same as the trend menu)
      const source = param.sourceEvent;
      if (param.point && source) open('double', source.clientX, source.clientY);
    };
    const onDoubleTap = (event: Event) => { const { clientX, clientY } = (event as ChartDoubleTap).detail; open('double', clientX, clientY); };
    binding.host.addEventListener('contextmenu', onContext);
    binding.host.addEventListener(CHART_DOUBLE_TAP_EVENT, onDoubleTap);
    chart.subscribeDblClick(onDouble);
    chart.subscribeCrosshairMove(onMove);
    chart.subscribeClick(onClick);
    return () => {
      cancelAnimationFrame(frame);
      binding.host.removeEventListener('contextmenu', onContext);
      binding.host.removeEventListener(CHART_DOUBLE_TAP_EVENT, onDoubleTap);
      if (!binding.isDisposed()) { chart.unsubscribeCrosshairMove(onMove); chart.unsubscribeClick(onClick); chart.unsubscribeDblClick(onDouble); }
    };
  }, [binding, renderer, manager, lineMenuMode]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setHover(prev => prev.time === null ? prev : { ...prev, values: renderer.current?.valuesAt(prev.time) ?? null }));
    return () => cancelAnimationFrame(frame);
  }, [renderer, latest]);
  useEffect(() => {
    renderer.current?.emphasize(hover.line, selectedId);
  }, [renderer, binding, hover.line, selectedId, latest]);
  useEffect(() => {
    if (!binding || binding.isDisposed() || !hover.line) return;
    const host = binding.host, before = host.style.cursor;
    host.style.setProperty('cursor', 'pointer');
    return () => { host.style.setProperty('cursor', before); };
  }, [binding, hover.line, latest]); // the appearance effect resets the cursor on every data update
  useEffect(() => {
    if (!selectedId) return;
    const clear = (event: KeyboardEvent) => { if (event.key === 'Escape' && !(event.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) setSelected(null); };
    document.addEventListener('keydown', clear);
    return () => document.removeEventListener('keydown', clear);
  }, [selectedId]);

  // Each legend sits at the top of its chart pane, so it needs the pane positions. They change with the pane layout and with every resize.
  useEffect(() => {
    if (!binding || binding.isDisposed()) return;
    const measure = () => {
      const area = wrapper.current;
      if (!area || binding.isDisposed()) return;
      const origin = area.getBoundingClientRect().top;
      // On the formation page the chart runs under the page's toolbars; its default margin is the part they cover.
      const priceHeight = binding.chart.panes()[0]?.getHTMLElement()?.getBoundingClientRect().height ?? 0;
      const next: Layout = {
        priceInset: overlayLayout ? Math.round((binding.defaultMargins?.().top ?? 0) * priceHeight) : OHLC_LINE_PX,
        // The pane buttons sit at the right edge, 10 px left of the right price scale
        priceHeight: Math.round(priceHeight),
        heights: binding.chart.panes().map(pane => Math.round(pane.getHTMLElement()?.getBoundingClientRect().height ?? 0)),
        scaleWidth: Math.round(binding.chart.priceScale('right').width()),
        tops: binding.chart.panes().map(pane => (pane.getHTMLElement()?.getBoundingClientRect().top ?? origin) - origin),
        paneOf: Object.fromEntries(paneIds.map(id => [id, renderer.current?.paneIndexOf(id) ?? null])),
      };
      setLayout(prev => sameLayout(prev, next) ? prev : next);
    };
    const frame = requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(binding.host);
    for (const pane of binding.chart.panes()) { const element = pane.getHTMLElement(); if (element) observer.observe(element); }
    // Panes come and go (layers, eye, delete): the renderer says so, then the pane list and the observers are read again
    const changed = () => { cancelAnimationFrame(frame); requestAnimationFrame(measure); };
    binding.host.addEventListener(PANES_CHANGED_EVENT, changed);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); binding.host.removeEventListener(PANES_CHANGED_EVENT, changed); };
    // paneIds is derived from paneKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding, renderer, latest, paneKey, maximizedPaneId, overlayLayout]);
  const systemOf = (paneId: string) => isSystemPane(paneId) ? systemPanes.find(pane => pane.id === paneId) : undefined;

  const valueOf = (indicator: Indicator): Value | undefined => {
    if (hover.values) return hover.values.get(indicator.id) ?? null;
    return latest.find(item => item.config.id === indicator.id)?.value;
  };
  const valueText = (indicator: Indicator): string => {
    const value = valueOf(indicator), drawn = latest.some(item => item.config.id === indicator.id);
    if (!showValues || !drawn || !indicator.values || value === undefined) return '';
    return value === null ? '—' : fmt.number(value, legendValueOptions(indicator));
  };
  // ANA-20 (design S, 1117): the value gets the width of the longest value seen for this indicator; the width never gets smaller.
  // The value under the crosshair (or "—") and the latest value have different lengths; without this the row buttons move under the
  // mouse when it goes from the chart to the legend (measured 26 to 46 px), and the click goes to the next button.
  const [valueChars, setValueChars] = useState<Readonly<Record<string, number>>>({});
  const grown = indicators.filter(item => valueText(item).length > (valueChars[item.id] ?? 0));
  if (grown.length) setValueChars({ ...valueChars, ...Object.fromEntries(grown.map(item => [item.id, valueText(item).length])) });
  const paneName = (paneId: string) => systemOf(paneId)?.label ?? indicators.filter(item => item.paneId === paneId).map(item => names.get(item.id)).join(' + ');

  /** The legend row of user and system oscillators: same frame, same eye, same delete button; only the text and the menu differ. */
  const rowShell = ({ key, attributes, hot, text, label, visible, drawn, emphasis, onToggleVisible, settings, remove, removeLabel, removeHint, menu, compact }: {
    key: string; attributes: Record<string, string | boolean | undefined>; hot: boolean; text: ReactNode; label: string; visible: boolean; drawn: boolean; emphasis?: 'selected' | 'hover'; compact: boolean;
    onToggleVisible: () => void; settings?: () => void; remove: () => void; removeLabel: string; removeHint: string; menu: ReactNode;
  }) => <div key={key} {...attributes} data-visible={visible} data-drawn={drawn} data-emphasis={emphasis}
    className={`group/row pointer-events-auto flex min-w-0 items-center gap-0.5 rounded px-1 ${compact ? 'h-5' : 'py-0.5'} transition-colors hover:bg-muted/80 focus-within:bg-muted/80 ${emphasis || hot ? 'bg-muted/80' : ''}`}>
    {text}
    <span className={`flex items-center ${emphasis === 'selected' ? 'opacity-100' : REVEAL}`}>
      <Button size="icon-xs" variant="ghost" className={compact ? COMPACT_BUTTON : undefined} aria-pressed={visible} hint={t('cw.legend.visibility.hint')} aria-label={t('cw.legend.visibility', { indicator: label })} onClick={onToggleVisible}>{visible ? <Eye size={14} /> : <EyeOff size={14} />}</Button>
      {settings && <Button size="icon-xs" variant="ghost" className={compact ? COMPACT_BUTTON : undefined} hint={t('cw.legend.settings.hint')} aria-label={t('cw.legend.settings', { indicator: label })} onClick={settings}><Settings2 size={14} /></Button>}
      <Button size="icon-xs" variant="ghost" className={compact ? COMPACT_BUTTON : undefined} hint={removeHint} aria-label={removeLabel} onClick={remove}><Trash2 size={14} /></Button>
      {menu}
    </span>
  </div>;

  const paneState = (paneId: string) => {
    const system = systemOf(paneId), members = indicators.filter(item => item.paneId === paneId), order = paneIds.indexOf(paneId);
    return { name: paneName(paneId), collapsed: system ? system.collapsed : members[0].paneCollapsed, maximized: maximizedPaneId === paneId, first: order === 0, last: order === paneIds.length - 1 };
  };
  const paneMenu = (paneId: string) => <PaneMenuGroup paneId={paneId} actions={actions} {...paneState(paneId)} />;

  const phoneRow = ({ key, attributes, label, visible, emphasis, color, text, menu }: { key: string; attributes: Record<string, string | boolean | undefined>; label: string; visible: boolean; emphasis?: 'selected' | 'hover'; color: string | undefined; text: ReactNode; menu: ReactNode }) =>
    <div key={key} {...attributes} data-testid="legend-row" data-phone-tools="" data-visible={visible} data-emphasis={emphasis} className="pointer-events-auto flex min-w-0 max-w-full">
      <DropdownMenu label={t('cw.indicatorActions', { indicator: label })} hint={t('cw.indicatorActions.hint')} variant="ghost" size="icon-xs" className="flex min-w-0 max-w-full" triggerProps={{ wrapperClassName: 'min-w-0 max-w-full shrink', className: `${PHONE_ROW}${emphasis ? ' ring-1 ring-primary' : ''}` }} panelClassName="w-64"
        icon={<><span aria-hidden="true" className={`h-0.5 w-3 shrink-0 rounded-full ${color ? '' : 'bg-primary'}`} style={color ? { background: color } : undefined} />{text}{!visible && <EyeOff size={12} className="shrink-0" aria-hidden="true" />}</>}>
        {menu}
      </DropdownMenu>
    </div>;

  const row = (indicator: Indicator, paneIndex: number) => {
    const label = names.get(indicator.id) ?? indicator.kind, favorite = favorites.includes(indicator.kind), side = sideOf(indicator) === 'left' ? 'right' : 'left';
    let emphasis: 'selected' | 'hover' | undefined;
    if (indicator.id === selectedId) emphasis = 'selected'; else if (indicator.id === hover.line) emphasis = 'hover';
    const members = indicators.filter(item => item.paneId === indicator.paneId);
    const system = isSystemRsi(indicator);
    const value = valueText(indicator), drawn = latest.some(item => item.config.id === indicator.id);
    const valueWidth = Math.max(valueChars[indicator.id] ?? 0, value.length);
    const prefix = `${showNames ? indicator.kind : ''}${showParams && drawn ? paramsText(indicator, t) : ''}`;
    // The formation page does not scroll and its chart ends at the bottom edge, so the menu opens upwards below the price pane there.
    const menuPanelClass = overlayLayout && paneIndex > 0 ? 'bottom-full top-auto mb-2 mt-0 max-h-[40dvh] w-64 overflow-y-auto' : 'w-64';
    const menu = <>
      <DropdownMenuGroup>
        <DropdownMenuItem icon={indicator.visible ? <EyeOff size={15} /> : <Eye size={15} />} hint={t(indicator.visible ? 'cw.indicatorHide.hint' : 'cw.indicatorShow.hint')} onSelect={() => actions.toggleVisible(indicator)}>{t(indicator.visible ? 'cw.indicatorHide' : 'cw.indicatorShow', { indicator: label })}</DropdownMenuItem>
        <DropdownMenuItem icon={<Settings2 size={15} />} hint={t('cw.indicatorSettings.hint')} onSelect={() => actions.openSettings(indicator)}>{t('cw.indicatorSettings')}</DropdownMenuItem>
        {isOscillator(indicator) && <DropdownMenuItem icon={<ArrowLeftRight size={15} />} hint={t('cw.indicatorScale.hint')} onSelect={() => actions.switchScale(indicator)}>{t('cw.indicatorScale', { side: t(side === 'left' ? 'cw.option.left' : 'cw.option.right') })}</DropdownMenuItem>}
        {isOscillator(indicator) && paneIds.filter(id => id !== indicator.paneId && !isSystemPane(id)).map(id => <DropdownMenuItem key={id} icon={<ListTree size={15} />} hint={t('cw.indicatorMovePane.hint')} onSelect={() => actions.moveToPane(indicator, id)}>{t('cw.indicatorMovePane', { pane: paneName(id) })}</DropdownMenuItem>)}
        {isOscillator(indicator) && members.length > 1 && <DropdownMenuItem icon={<Plus size={15} />} hint={t('cw.indicatorNewPane.hint')} onSelect={() => actions.moveToPane(indicator, null)}>{t('cw.indicatorNewPane')}</DropdownMenuItem>}
        {alarmsAvailable && isOscillator(indicator) && <DropdownMenuItem icon={<Bell size={15} />} hint={t('cw.indicatorAlarm.hint')} onSelect={() => actions.openAlarm(indicator)}>{t('cw.indicatorAlarm')}</DropdownMenuItem>}
        <DropdownMenuItem icon={<Star size={15} />} hint={t('cw.indicatorFavorite.hint')} onSelect={() => actions.toggleFavorite(indicator)}>{t(favorite ? 'cw.indicatorUnfavorite' : 'cw.indicatorFavorite')}</DropdownMenuItem>
        <DropdownMenuItem icon={<Copy size={15} />} hint={t(atLimit ? 'cw.indicatorCopyLimit.hint' : 'cw.indicatorCopy.hint')} disabled={atLimit} onSelect={() => actions.copy(indicator)}>{t('cw.indicatorCopy')}</DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuGroup>
        <DropdownMenuItem icon={<Info size={15} />} hint={t('cw.indicatorInfo.hint')} onSelect={() => actions.openInfo(indicator, false)}>{t('cw.indicatorInfo')}</DropdownMenuItem>
        <DropdownMenuItem icon={<FunctionSquare size={15} />} hint={t('cw.indicatorSource.hint')} onSelect={() => actions.openInfo(indicator, true)}>{t('cw.indicatorSource')}</DropdownMenuItem>
        <DropdownMenuItem icon={<Trash2 size={15} />} hint={system ? t('cw.legend.hideLayer.hint') : t('cw.remove.hint')} tone="danger" onSelect={() => actions.remove(indicator)}>{system ? t('cw.legend.hideLayer', { layer: label }) : t('cw.remove')}</DropdownMenuItem>
      </DropdownMenuGroup>
    </>;
    if (phone) return phoneRow({
      key: indicator.id, attributes: { 'data-indicator-row': indicator.kind, ...(system ? { 'data-system-row': 'rsi' } : {}), 'data-drawn': drawn }, label, visible: indicator.visible, emphasis, color: indicator.color,
      text: <span data-indicator-value={indicator.kind} style={textStyle} className={`min-w-0 whitespace-pre-wrap break-words font-mono ${drawn ? 'text-muted-foreground' : `text-muted-foreground/60 ${indicator.visible ? 'line-through' : ''}`}`}>{[prefix, value].filter(Boolean).join(' ') || label}</span>,
      menu: <>{menu}{isOscillator(indicator) && paneMenu(indicator.paneId)}</>,
    });
    return rowShell({
      compact: paneIndex > 0, key: indicator.id, attributes: { 'data-indicator-row': indicator.kind, ...(system ? { 'data-system-row': 'rsi' } : {}) }, hot: hover.pane === paneIndex, label, visible: indicator.visible, drawn, emphasis,
      // When the row does not fit (phone), the reserved space of the value gets smaller first: name and parameters stay, "—" is not cut, and a
      // long value is cut at its end with "…". The row is then as wide as the legend in both states, so the buttons do not move either.
      // The value box has a fixed `width` (1 px more than the characters): a `min-width` followed the text, which was up to 1/64 px wider than its `ch`.
      text: <span data-indicator-value={indicator.kind} style={textStyle} className={`flex min-w-0 overflow-hidden rounded px-1 font-mono text-[11px] ${drawn ? 'text-muted-foreground' : `text-muted-foreground/60 ${indicator.visible ? 'line-through' : ''}`}`}>
        <span className="shrink-0 whitespace-pre">{prefix}</span>
        {value && <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre" style={{ width: `calc(${valueWidth + (prefix ? 1 : 0)}ch + 1px)` }}>{prefix ? ` ${value}` : value}</span>}
      </span>,
      onToggleVisible: () => actions.toggleVisible(indicator), settings: () => actions.openSettings(indicator), remove: () => actions.remove(indicator),
      removeLabel: system ? t('cw.legend.hideLayer', { layer: label }) : t('cw.legend.remove', { indicator: label }), removeHint: system ? t('cw.legend.hideLayer.hint') : t('cw.legend.remove.hint'),
      menu: <DropdownMenu label={t('cw.indicatorActions', { indicator: label })} hint={t('cw.indicatorActions.hint')} icon={<MoreHorizontal size={14} />} size="icon-xs" variant="ghost" triggerProps={paneIndex > 0 ? { className: COMPACT_BUTTON } : undefined} panelClassName={menuPanelClass}>
          {menu}
        </DropdownMenu>,
    });
  };

  // No settings gear: the 7 and the 5/35 belong to the formation rules
  const systemRow = (pane: SystemPaneModel, paneIndex: number) => {
    const menuPanelClass = overlayLayout && paneIndex > 0 ? 'bottom-full top-auto mb-2 mt-0 max-h-[70dvh] w-64 overflow-y-auto' : 'w-64';
    const menu = <>
      <DropdownMenuGroup>
        <DropdownMenuItem icon={pane.hidden ? <Eye size={15} /> : <EyeOff size={15} />} hint={t(pane.hidden ? 'cw.indicatorShow.hint' : 'cw.indicatorHide.hint')} onSelect={() => actions.toggleSystemVisible(pane.id)}>{t(pane.hidden ? 'cw.indicatorShow' : 'cw.indicatorHide', { indicator: pane.label })}</DropdownMenuItem>
        <DropdownMenuItem icon={<Trash2 size={15} />} hint={t('cw.legend.hideLayer.hint')} tone="danger" onSelect={() => actions.removePane(pane.id)}>{t('cw.legend.hideLayer', { layer: pane.label })}</DropdownMenuItem>
      </DropdownMenuGroup>
    </>;
    if (phone) return phoneRow({
      key: pane.id, attributes: { 'data-system-row': pane.id }, label: pane.label, visible: !pane.hidden, color: undefined,
      text: <span style={textStyle} className={`min-w-0 break-words font-mono ${pane.hidden ? 'text-muted-foreground/60' : 'text-muted-foreground'}`}>{pane.label}</span>,
      menu: <>{menu}{paneMenu(pane.id)}</>,
    });
    return rowShell({
      compact: paneIndex > 0, key: pane.id, attributes: { 'data-system-row': pane.id }, hot: hover.pane === paneIndex, label: pane.label, visible: !pane.hidden, drawn: !pane.hidden,
      text: <span style={textStyle} className={`min-w-0 truncate rounded px-1 font-mono text-[11px] ${pane.hidden ? 'text-muted-foreground/60' : 'text-muted-foreground'}`}>{pane.label}</span>,
      onToggleVisible: () => actions.toggleSystemVisible(pane.id), remove: () => actions.removePane(pane.id),
      removeLabel: t('cw.legend.hideLayer', { layer: pane.label }), removeHint: t('cw.legend.hideLayer.hint'),
      menu: <DropdownMenu label={t('cw.indicatorActions', { indicator: pane.label })} hint={t('cw.indicatorActions.hint')} icon={<MoreHorizontal size={14} />} size="icon-xs" variant="ghost" triggerProps={paneIndex > 0 ? { className: COMPACT_BUTTON } : undefined} panelClassName={menuPanelClass}>
        {menu}
      </DropdownMenu>,
    });
  };

  const paneControls = (paneId: string, paneIndex: number, hot: boolean) => {
    const system = systemOf(paneId), members = indicators.filter(item => item.paneId === paneId), name = paneName(paneId), collapsed = system ? system.collapsed : members[0].paneCollapsed, maximized = maximizedPaneId === paneId;
    const order = paneIds.indexOf(paneId), first = order === 0, last = order === paneIds.length - 1;
    const tile = PANE_TILE, icon = 16, gap = 'size-[34px]';
    // No key: the controls are a single child next to the row, whose key is the pane id (same key = React duplicate-key warning)
    // Ganz rechts am Bereich in fester Reihenfolge; fehlt ein Pfeil (erster bzw. letzter Bereich), bleibt sein Platz frei, damit die anderen Kacheln nicht springen.
    return <div className={`pointer-events-auto ml-auto flex shrink-0 items-center gap-2.5 ${hot ? 'opacity-100' : REVEAL_PANE}`} data-oscillator-pane={name} data-pane-index={paneIndex}>
      {first ? <span aria-hidden="true" className={`${gap} shrink-0`} /> : <Button size="icon-xs" variant="ghost" className={tile} data-pane-action="up" hint={t('cw.paneUp.hint')} aria-label={t('cw.paneUp', { indicator: name })} onClick={() => actions.movePane(paneId, -1)}><ArrowUp size={icon} /></Button>}
      {last ? <span aria-hidden="true" className={`${gap} shrink-0`} /> : <Button size="icon-xs" variant="ghost" className={tile} data-pane-action="down" hint={t('cw.paneDown.hint')} aria-label={t('cw.paneDown', { indicator: name })} onClick={() => actions.movePane(paneId, 1)}><ArrowDown size={icon} /></Button>}
      <Button size="icon-xs" variant="ghost" className={tile} data-pane-action="remove" hint={t('cw.paneRemove.hint')} aria-label={t('cw.paneRemoveNamed', { indicator: name })} onClick={() => actions.removePane(paneId)}><Trash2 size={icon} /></Button>
      <Button size="icon-xs" variant="ghost" className={tile} data-pane-action="collapse" hint={t(collapsed ? 'cw.paneExpand.hint' : 'cw.paneCollapse.hint')} aria-label={t(collapsed ? 'cw.paneExpand' : 'cw.paneCollapse', { indicator: name })} aria-expanded={!collapsed} onClick={() => actions.toggleCollapsed(paneId)}>{collapsed ? <ChevronsUpDown size={icon} /> : <ChevronsDownUp size={icon} />}</Button>
      <Button size="icon-xs" variant="ghost" className={maximized ? `${tile} border-[#dbdbdb]` : tile} data-pane-action="maximize" hint={t(maximized ? 'cw.paneRestore.hint' : 'cw.paneMaximize.hint')} aria-label={t(maximized ? 'cw.paneRestore' : 'cw.paneMaximize', { indicator: name })} aria-pressed={maximized} onClick={() => actions.toggleMaximized(paneId)}><MaximizeIcon size={icon} /></Button>
    </div>;
  };

  // A pane group without a drawn series (all hidden) has no chart pane; its rows sit in the price pane so they can be shown again.
  const stacks = new Map<number, { price: Indicator[]; panes: string[] }>();
  const stackAt = (index: number) => { if (!stacks.has(index)) stacks.set(index, { price: [], panes: [] }); return stacks.get(index)!; };
  stackAt(0).price.push(...indicators.filter(item => !isOscillator(item)));
  for (const paneId of paneIds) stackAt(layout.paneOf[paneId] ?? 0).panes.push(paneId);

  // Phone: a maximized pane hides the other panes, their rows go with them
  const maximizedIndex = phone && maximizedPaneId !== null ? layout.paneOf[maximizedPaneId] : null;
  const paneTop = (paneIndex: number) => {
    if (paneIndex === 0) return 4 + layout.priceInset + crosshairRow;
    // Phone: a maximized pane starts at the top of the chart, below the symbol line and the price row
    if (paneIndex === maximizedIndex) return 8 + OHLC_LINE_PX + crosshairRow;
    // Phone: the row of a collapsed pane (32 px) uses the pane from its top edge
    return phone ? 0 : OSC_LEGEND_TOP_PX;
  };
  let legendLeft = overlayLayout ? 'left-14' : 'left-1';
  if (phone) legendLeft = 'left-1.5';
  let shownStacks = [...stacks.entries()].sort(([a], [b]) => a - b);
  if (maximizedIndex != null) shownStacks = shownStacks.filter(([index]) => index === maximizedIndex);
  if (phone && !phoneButtons) shownStacks = [];

  const menuIndicator = lineMenu ? indicators.find(item => item.id === lineMenu.id) : undefined;
  return <div ref={wrapper} data-testid="oscillator-controls" className="pointer-events-none absolute inset-0 z-[51]">
    {lineMenu && menuIndicator && <IndicatorLineMenu x={lineMenu.x} y={lineMenu.y} indicator={menuIndicator} label={names.get(menuIndicator.id) ?? menuIndicator.kind} actions={actions} alarmsAvailable={alarmsAvailable} atLimit={atLimit} favorite={favorites.includes(menuIndicator.kind)} onClose={closeLineMenu} />}
    <div data-testid="workspace-indicator-values" className="contents">
      {shownStacks.map(([paneIndex, stack]) => {
        const top = (layout.tops[paneIndex] ?? 0) + paneTop(paneIndex);
        // Phone: many names stay inside the price pane and scroll
        const scroll = phone && paneIndex === 0 && layout.priceHeight > 0;
        // Phone: the TradingView logo (licence attribution) sits bottom left in the lowest pane; in a low pane the row starts right of it
        const besideLogo = phone && paneIndex > 0 && paneIndex === layout.heights.length - 1 && layout.heights[paneIndex] < LOGO_CLEAR_PANE_PX;
        return <div key={paneIndex} data-legend-pane={paneIndex} style={{ top, ...(besideLogo ? { left: LOGO_RIGHT_PX } : {}), right: layout.scaleWidth + 10, ...(phone && paneIndex > 0 && layout.heights[paneIndex] ? { '--legend-row': `${Math.min(34, layout.heights[paneIndex])}px` } as CSSProperties : {}), ...(scroll ? { maxHeight: Math.max(34, layout.priceHeight - paneTop(0) - LATEST_BUTTON_ROOM_PX) } : {}) }}
          className={`group/stack absolute ${legendLeft} flex flex-col items-start gap-0.5 ${scroll ? 'overflow-y-auto [&>*]:shrink-0' : ''}`}>
          {stack.price.map(indicator => row(indicator, paneIndex))}
          {stack.panes.map(paneId => <div key={paneId} className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-x-1">
            {systemOf(paneId) ? systemRow(systemOf(paneId)!, paneIndex) : indicators.filter(item => item.paneId === paneId).map(indicator => row(indicator, paneIndex))}
            {!phone && paneControls(paneId, paneIndex, hover.pane === paneIndex)}
          </div>)}
        </div>;
      })}
    </div>
  </div>;
}
