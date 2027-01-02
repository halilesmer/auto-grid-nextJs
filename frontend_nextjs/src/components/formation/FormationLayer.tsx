'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ISeriesPrimitive, Time } from 'lightweight-charts';
import { TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import { type MessageKey, useFormat, useLocale, useT } from '@/i18n';
import { kPointOf, layoutDArrow, type DArrowModel, type KPoint } from '@/lib/formation/dArrow';
import { CARD_HEAD_H, CARD_R, CHAR_PX, TAG_AUTO, nudgeTag, pillWidth, placeTag, separateLabels, type TagOffset, type TextWidth } from '@/lib/formation/labelFit';
import { ruleText } from '@/lib/formation/ruleTexts';
import { axisNames, axisNameWidth, tradeAxisLevels, type AxisSpec } from '@/lib/formation/axisLevels';
import { hiddenKeys } from '@/lib/formation/lineList';
import { pipOf } from '@/lib/formation/xabcd';
import { Tooltip } from '@/components/ui/tooltip';
import { HEAD_PX, headPoints, layoutDrawings, layoutExpectedD, shaftOf, slantTo, type ArrowLine, type DLayout, type DrawingGroup, type Prim, type Tone } from '@/lib/formation/drawingLayout';
import { resultKindOfMark, type PillInfo } from '@/lib/formation/enteredTrade';
import { UPPER_TIMEFRAME, type ScanHit } from '@/lib/formation/scan';
import type { ContextTimeframe } from '@/lib/formation/params';
import { captureChart, type ChartPicture } from '@/lib/formation/shotImage';
import type { ChartScene } from '@/components/analysis/chart/ChartCore';
import { useChartWorkspaceStore } from '@/store/useChartWorkspaceStore';
import { PANES_CHANGED_EVENT } from '@/components/chart-workspace/runtime';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { canvasColor, dashOf, FORMATION_LINE_ROLES, type FormationLineRole, type FormationStyle } from '@/lib/formation/lineStyle';
import type { EntrySettings } from '@/lib/formation/entrySettings';
import { MARK_OF_ROLE, type EntryMark } from '@/lib/formation/entryOptions';
import { lineMenuAllows } from '@/lib/chart-workspace/lineMenu';
import { isFinger } from '@/components/chart-workspace/touchEvents';
import { nearestFormationLine } from '@/lib/formation/lineHit';
import { useLineClick } from './useLineClick';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';
import { FormationEntryMenu, FormationLineMenu } from './FormationLineMenu';
import { useDrawingPriority } from '@/components/chart-workspace/drawingPriority';

/** Öffnet das Linienmenü einer Rolle (Rechtsklick/Doppelklick); die Seite entscheidet, ob der Klick zählt */
type OpenLineMenu = (kind: 'context' | 'double', event: React.MouseEvent, role: FormationLineRole | EntryMark) => void;

const TONE_COLOR: Record<Exclude<Tone, 'side'>, string> = {
  ratio: 'var(--secondary)',
  target: 'var(--warning)',
  entry: 'var(--info)',
  zone: 'var(--info)',
  mark: 'var(--primary)',
  text: 'var(--foreground)',
  stop: 'var(--danger)',
  profit: 'var(--success)',
  muted: 'var(--muted-foreground)',
};

/** The drawing of a formation lies over the whole chart (the one chart, 1107-A21): its hit areas must not swallow the wheel, so it goes on to the chart below (zoom) */
function forwardWheel(e: React.WheelEvent) {
  const under = document.elementsFromPoint(e.clientX, e.clientY).find((el) => !el.closest('[data-testid="formation-overlay"], [data-testid="formation-d-badges"]'));
  under?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }));
}

const SIDE_COLOR = { buy: 'var(--success)', sell: 'var(--danger)' } as const;

const toneColor = (tone: Tone, side: 'buy' | 'sell'): string => (tone === 'side' ? SIDE_COLOR[side] : TONE_COLOR[tone]);

/** Boyama zwischen Giriş, Stop und Hedef; abgelöster Stop (0102-A4): Linie und Fläche blass */
const FILL_OPACITY = 0.1;
const PAST_FILL_OPACITY = 0.05;
const PAST_LINE_OPACITY = 0.45;

function PrimView({ prim, side, style, onMenu, toolActive, marked = false }: { prim: Prim; side: 'buy' | 'sell'; style: FormationStyle; onMenu: OpenLineMenu; toolActive: boolean; /** FRM-78: gekennzeichneter Handel: die Eingangslinie ist dick und dunkel (nur solange das Kennzeichen besteht) */ marked?: boolean }) {
  const color = toneColor(prim.tone, side);
  switch (prim.kind) {
    case 'line': {
      // Farbe, Muster und Dicke kommen aus dem Stil der Rolle (leere Farbe: Themefarbe); eine ausgeblendete Rolle fällt weg
      const spec = style[prim.role];
      if (!spec.visible) return null;
      const mark = marked && prim.role === 'entry';
      // 0102-A4: der nachgezogene Stop liegt am Einstieg auf der Giriş çizgisi: mindestens so dick wie sie, sonst geht er darin unter
      const width = prim.moved ? Math.max(spec.width, style.entry.width) : spec.width;
      return (
        <>
          <line
            x1={prim.x1}
            y1={prim.y1}
            x2={prim.x2}
            y2={prim.y2}
            stroke={mark ? 'var(--foreground)' : spec.color || color}
            strokeWidth={mark ? MARKED_LINE_WIDTH : width}
            // 0102-A4: nachgezogener Stop gestrichelt, frühere Stufe blass
            strokeDasharray={mark ? undefined : dashOf(prim.moved ? 'dashed' : spec.style)}
            strokeOpacity={prim.faded ? PAST_LINE_OPACITY : undefined}
            data-moved={prim.moved ? 'true' : undefined}
            data-faded={prim.faded ? 'true' : undefined}
            data-marked={mark ? 'true' : undefined}
            data-width={mark ? MARKED_LINE_WIDTH : width}
            data-role={prim.role}
            data-expected-path={prim.role === 'expected' ? '' : undefined}
          />
          {!prim.noHit && (
            <line
              x1={prim.x1}
              y1={prim.y1}
              x2={prim.x2}
              y2={prim.y2}
              stroke="transparent"
              strokeWidth={14}
              style={{ pointerEvents: toolActive ? 'none' : 'stroke' }}
              data-testid="line-hit"
              data-hit-role={prim.role}
              onContextMenu={e => onMenu('context', e, prim.role)}
              onDoubleClick={e => onMenu('double', e, prim.role)}
            />
          )}
        </>
      );
    }
    case 'rect': {
      const spec = prim.role ? style[prim.role] : null;
      if (spec && !spec.visible) return null;
      const stroke = spec?.color || color;
      // Giriş–stop–hedef boyaması: yalnız hafif yüzey, kenarsız ve tıklanmaz
      if (prim.fillOnly) return <rect x={prim.x} y={prim.y} width={prim.w} height={prim.h} fill={stroke} fillOpacity={prim.faded ? PAST_FILL_OPACITY : FILL_OPACITY} stroke="none" pointerEvents="none" data-testid="entry-fill" data-role={prim.role} />;
      const small = prim.w <= 20;
      let strokeWidth = small ? 2 : 1;
      let dash = prim.dashed ? '4 3' : undefined;
      if (spec) {
        strokeWidth = spec.width;
        dash = dashOf(spec.style);
      }
      return (
        <rect
          x={prim.x}
          y={prim.y}
          width={prim.w}
          height={prim.h}
          fill={prim.tone === 'zone' || prim.tone === 'mark' ? stroke : 'none'}
          fillOpacity={prim.tone === 'mark' && prim.w <= 20 ? 0 : 0.16}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={dash}
          rx={prim.w <= 20 ? 3 : 0}
        />
      );
    }
    case 'circle':
      return <circle cx={prim.x} cy={prim.y} r={prim.r} fill={prim.open ? 'none' : color} stroke={color} strokeWidth={2} />;
    case 'head':
      return <polygon points={headPoints(prim.x, prim.y, prim.angle)} fill={color} data-arrow-head={prim.tone} />;
    case 'text':
      return (
        <text
          x={prim.x}
          y={prim.y}
          textAnchor={prim.anchor ?? 'start'}
          fill={color}
          stroke="var(--card)"
          strokeWidth={3}
          strokeLinejoin="round"
          paintOrder="stroke"
          fontSize={prim.bold ? 13 : 11}
          fontWeight={prim.bold ? 600 : 400}
        >
          {prim.text}
        </text>
      );
  }
}


/** Pfeil aus Linie und Spitze (1224-A20); die Spitze liegt genau auf (`x2`, `y2`) */
function ArrowMark({ line, color, width = 2, dash, size = HEAD_PX, ...rest }: { line: ArrowLine; color: string; width?: number; dash?: string; size?: number } & Omit<React.SVGProps<SVGGElement>, 'width'>) {
  const s = shaftOf(line, size);
  return (
    <g {...rest}>
      <line {...s} stroke={color} strokeWidth={width} strokeDasharray={dash} strokeLinecap="round" />
      <polygon points={headPoints(line.x2, line.y2, Math.atan2(line.y2 - line.y1, line.x2 - line.x1), size)} fill={color} />
    </g>
  );
}

/** Giriş çizgisi: waagerecht eine Linie; entlang Nacken- oder Flaggenlinie in zwei Stücken mit Knick an der letzten Kerze */
function LevelPath({ level, ...props }: { level: NonNullable<DArrowModel['level']> } & React.SVGProps<SVGElement>) {
  const attrs = props as React.SVGProps<SVGPolylineElement> & React.SVGProps<SVGLineElement>;
  if (level.mid) return <polyline points={`${level.x1},${level.y1} ${level.mid.x},${level.mid.y} ${level.x2},${level.y2}`} fill="none" {...(attrs as React.SVGProps<SVGPolylineElement>)} />;
  return <line x1={level.x1} x2={level.x2} y1={level.y} y2={level.y} {...(attrs as React.SVGProps<SVGLineElement>)} />;
}

/** Bağ der Karte zur Linie: schräg wie jeder Pfeil (1224-A20.16), sein Anfang bleibt aber am geraden Rand der Karte (`cardX`: linke Kante) */
function leaderLine(leader: { x: number; y1: number; y2: number }, cardX: number): ArrowLine {
  const line = slantTo(leader.x, leader.y2, leader.y1);
  return { ...line, x1: Math.max(line.x1, Math.min(leader.x, cardX + CARD_R)) };
}

/** D-Pfeil (1124-F2, D oku 1201-A1): Giriş çizgisi, uzaklık oku, durum etiketi (ya da bugünkü kutu), Grund bei Ungültig; der Hover nennt Bedingungen und Rest */
function DArrowView({ model, aria, opts, style, onMenu, toolActive, onDrawing, height, tagOffset, onTagOffset, entered }: { model: DArrowModel; aria: string; opts: EntrySettings; style: FormationStyle; onMenu: OpenLineMenu; toolActive: boolean; onDrawing: boolean; /** Höhe des Kerzen-Panes */ height: number; /** 1216-A6: Verschiebung der Karte (Durum etiketi mit Kopfzeile) gegenüber der Vorgabestelle */ tagOffset: TagOffset; onTagOffset: (offset: TagOffset) => void; /** FRM-78: Karte klickbar (Menü „İşleme girdim“); `marked`: der Handel ist gekennzeichnet (dicke dunkle Linie) */ entered?: { marked: boolean; hint: string | null; onOpen: (x: number, y: number) => void } }) {
  const t = useT();
  const tagDrag = useRef<{ startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null);
  const { level, arrow, arrowLabel, ring, reason, pill, hit, tip, tag, dRing, marker, goal } = model;
  const pillW = pillWidth(pill);
  const pillX = Math.max(2, pill.x - pillW);
  const halo = { stroke: 'var(--card)', strokeWidth: 3, strokeLinejoin: 'round' as const, paintOrder: 'stroke' as const };
  const faint = level?.strength === 'faint';
  const invalid = model.state === 'invalid';
  const entry = style.entry;
  const dist = style.distance;
  const hitStyle = { pointerEvents: toolActive || onDrawing ? ('none' as const) : ('stroke' as const) };
  const tipContent = <span className="block max-w-72 whitespace-pre-line text-xs"><b className="mb-0.5 block">{tip.title}</b>{tip.body}{'\n\n'}<span className="font-mono text-muted-foreground">{tip.meta}</span></span>;
  const cardTip = model.tagInfo ?? tip;
  const tagTip = <span className="block max-w-72 whitespace-pre-line text-xs"><b className="mb-0.5 block">{cardTip.title}</b>{cardTip.body}{'\n\n'}<span className="font-mono text-muted-foreground">{cardTip.meta}</span>{'\n\n'}<span className="text-muted-foreground">{t('formation.dArrow.tag.move.hint')}</span>{entered?.hint && <>{'\n\n'}<span className="text-muted-foreground">{entered.hint}</span></>}</span>;
  // A1.1: giriş çizgisi: Farbe, Dicke und Typ aus der Rolle; fiyat gelmeden kesikli (Ayar „Fiyat gelmeden kesikli“)
  // FRM-78: ein gekennzeichneter Handel hat eine dicke dunkle Linie; nur solange das Kennzeichen besteht, die Stileinstellung des Nutzers bleibt unberührt
  const marked = !!entered?.marked && !invalid;
  const baseColor = invalid ? 'var(--muted-foreground)' : entry.color || 'var(--info)';
  const levelColor = marked ? 'var(--foreground)' : baseColor;
  const planDash = level?.dashed && opts.planDashed ? '6 4' : dashOf(entry.style);
  const baseDash = invalid ? '5 4' : planDash;
  const levelDash = marked ? undefined : baseDash;
  const baseWidth = faint || invalid ? 1 : entry.width;
  const levelWidth = marked ? MARKED_LINE_WIDTH : baseWidth;
  const showLevel = level && (invalid || entry.visible);
  // 1222-A3: bei Veto gewinnen Grau, Punktierung und Blässe über die eigenen Einstellungen, ohne Laufanimation
  const arrowColor = model.veto ? arrow?.color : dist.color || arrow?.color;
  const styleDash = dist.style === 'dashed' ? '6 5' : dashOf(dist.style);
  const arrowDash = model.veto ? '1 6' : styleDash;
  const showTag = tag && opts.status !== 'none';
  const showPill = opts.status === 'pill' && model.state !== 'open';
  return (
    <g data-testid="formation-d-arrow" data-state={model.state} data-side={model.side} data-goal={goal ? '' : undefined}>
      {/* Hover-Fläche liegt unten: die Treffer von Linie, Pfeil und Etikett (Menü) darüber */}
      {model.state !== 'open' && (
        <g data-testid="formation-d-arrow-hit" data-tooltip-scope style={{ pointerEvents: onDrawing ? 'none' : 'all' }} onWheel={forwardWheel}>
          <foreignObject x={hit.x} y={hit.y} width={hit.w} height={hit.h}>
            <Tooltip content={tipContent} side="bottom" className="block size-full">
              <span className="block size-full" aria-label={aria} />
            </Tooltip>
          </foreignObject>
        </g>
      )}
      {showLevel && (
        <g data-testid="formation-d-level" data-strength={level.strength} data-marked={marked ? 'true' : undefined} data-width={levelWidth} opacity={faint && !marked ? 0.55 : 1}>
          <LevelPath level={level} stroke={levelColor} strokeWidth={levelWidth} strokeDasharray={levelDash} />
          <text data-testid="formation-d-level-label" x={level.x1 + 6 + (level.labelDx ?? 0)} y={(level.y1 ?? level.y) - 6 + (level.labelDy ?? 0)} fontSize={11} fontWeight={600} fill={levelColor} {...halo}>{level.label}</text>
          {!invalid && <LevelPath level={level} stroke="transparent" strokeWidth={14} style={hitStyle} data-testid="entry-hit" onWheel={forwardWheel} onContextMenu={e => onMenu('context', e, 'entry')} onDoubleClick={e => onMenu('double', e, 'entry')} />}
        </g>
      )}
      {reason && (
        <g data-testid="formation-d-reason">
          <rect x={reason.x1} y={reason.fill.y} width={Math.max(0, reason.x2 - reason.x1)} height={reason.fill.h} fill="var(--danger)" fillOpacity={0.1} />
          <rect x={reason.x1} y={reason.lineY - 1} width={Math.max(0, reason.x2 - reason.x1)} height={2} fill="var(--danger)" />
          {/* Die Schrift der Linie steht auf der Seite der Linie, die von B wegzeigt; die von B auf der anderen: sie treffen sich nie */}
          <text x={reason.x2} y={reason.lineY + (reason.dir > 0 ? 14 : -6)} textAnchor="end" fontSize={11} fontWeight={600} fill="var(--danger)" {...halo}>{reason.lineLabel}</text>
          {reason.arrow && reason.arrowLabel && (
            <g data-testid="formation-d-reason-arrow">
              <ArrowMark line={{ x1: reason.arrow.x, y1: reason.arrow.y1, x2: reason.arrow.x2, y2: reason.arrow.y2 }} color="var(--danger)" width={1.8} />
              <text x={reason.arrowLabel.x} y={reason.arrowLabel.y} textAnchor="end" fontSize={11} fontWeight={700} fill="var(--danger)" {...halo}>{reason.arrowLabel.text}</text>
            </g>
          )}
          <circle cx={reason.b.x} cy={reason.b.y} r={6} fill="none" stroke="var(--danger)" strokeWidth={2} />
          <text x={reason.b.x + 10} y={reason.b.y + (reason.dir > 0 ? -9 : 17)} fontSize={11} fontWeight={700} fill="var(--danger)" {...halo}>{reason.b.label}</text>
        </g>
      )}
      {marker && (
        <g data-testid="formation-d-marker" data-label={marker.label} data-x={Math.round(marker.x)} data-y={Math.round(marker.y)}>
          {marker.arrow
            ? <ArrowMark line={marker.arrow} color={SIDE_COLOR[model.side]} data-testid="formation-d-marker-arrow" />
            : <circle cx={marker.x} cy={marker.y} r={5} fill="none" stroke={SIDE_COLOR[model.side]} strokeWidth={2} />}
          <text x={marker.x} y={marker.labelY} textAnchor={marker.anchor} fontSize={13} fontWeight={600} fill={SIDE_COLOR[model.side]} {...halo}>{marker.label}</text>
          {marker.note && <text data-testid="formation-d-note" x={marker.x} y={marker.noteY} textAnchor={marker.anchor} fontSize={11} fontWeight={600} fill="var(--foreground)" {...halo}>{marker.note}</text>}
        </g>
      )}
      {/* Halka (A3.1.1): der Hover nennt dasselbe wie die Fläche um den Pfeil; bei „D? yeri = Giriş çizgisi“ öffnet Doppel-/Rechtsklick das Menü der Marke (A1.4). Unter dem Treffer des Pfeils (er endet 8 px vor der Ringmitte und behält sein Menü) */}
      {dRing && model.state !== 'invalid' && (
        <foreignObject x={dRing.x - 10} y={dRing.y - 10} width={20} height={20} style={{ pointerEvents: toolActive ? 'none' : 'all' }} data-testid={opts.dq === 'entry' ? 'ring-hit' : 'ring-tip'} data-tooltip-scope onWheel={forwardWheel} onContextMenu={e => { if (opts.dq === 'entry') onMenu('context', e, 'ring'); }} onDoubleClick={e => { if (opts.dq === 'entry') onMenu('double', e, 'ring'); }}>
          <Tooltip content={tipContent} side="bottom" className="block size-full"><span className="block size-full rounded-full" aria-label={aria} /></Tooltip>
        </foreignObject>
      )}
      {arrow && dist.visible && (() => {
        const a = Math.atan2(arrow.y2 - arrow.y1, arrow.x2 - arrow.x1);
        // Die Spitze wächst mit der Strichdicke (2 px = 10 px)
        const head = 6 + 2 * dist.width;
        return (
          <g data-testid="formation-d-arrow-line" data-x1={Math.round(arrow.x1)} data-y1={Math.round(arrow.y1)} data-x2={Math.round(arrow.x2)} data-y2={Math.round(arrow.y2)} data-head={head} data-color={arrowColor} opacity={model.veto ? 0.55 : undefined}>
            <line x1={arrow.x1} y1={arrow.y1} x2={arrow.x2 - Math.cos(a) * head * 0.8} y2={arrow.y2 - Math.sin(a) * head * 0.8} stroke={arrowColor} strokeWidth={dist.width} strokeDasharray={arrowDash} strokeLinecap="round" className={arrowDash && !model.veto ? 'd-arrow-flow' : undefined} />
            <polygon points={headPoints(arrow.x2, arrow.y2, a, head)} fill={arrowColor} />
            {arrowLabel && <text data-testid="formation-d-arrow-pips" x={arrowLabel.x} y={arrowLabel.y} textAnchor="end" fontSize={11} fontWeight={700} fill={arrowColor} {...halo}>{arrowLabel.text}</text>}
            <line x1={arrow.x1} y1={arrow.y1} x2={arrow.x2} y2={arrow.y2} stroke="transparent" strokeWidth={14} style={hitStyle} data-testid="distance-hit" onWheel={forwardWheel} onContextMenu={e => onMenu('context', e, 'distance')} onDoubleClick={e => onMenu('double', e, 'distance')} />
          </g>
        );
      })()}
      {/* 1213-A1.3: Zielring und Abzeichen der Trendfortsetzung mit offenem Handel; sichtbar wie der Pfeil */}
      {goal && dist.visible && (
        <g data-testid="formation-goal" data-x={Math.round(goal.x)} data-y={Math.round(goal.y)}>
          <circle cx={goal.x} cy={goal.y} r={6} fill="none" stroke="var(--warning)" strokeWidth={2} />
          {goal.badge && (
            <g data-testid="formation-goal-badge">
              <rect x={goal.badge.x} y={goal.badge.y} width={goal.badge.w} height={goal.badge.h} rx={goal.badge.h / 2} fill="var(--card)" stroke={arrowColor} />
              <text x={goal.badge.x + goal.badge.w / 2} y={goal.badge.y + 14} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--foreground)">{goal.badge.text}</text>
            </g>
          )}
          {[{ x: goal.x - 10, y: goal.y - 10, w: 20, h: 20 }, ...(goal.badge ? [goal.badge] : [])].map((r, i) => (
            <foreignObject key={i} x={r.x} y={r.y} width={r.w} height={r.h} style={{ pointerEvents: toolActive ? 'none' : 'all' }} data-tooltip-scope onWheel={forwardWheel} onContextMenu={e => onMenu('context', e, 'distance')} onDoubleClick={e => onMenu('double', e, 'distance')}>
              <Tooltip content={tipContent} side="bottom" className="block size-full"><span className="block size-full rounded-full" aria-label={aria} /></Tooltip>
            </foreignObject>
          ))}
        </g>
      )}
      {ring && <circle data-testid="formation-d-ring-near" cx={ring.x} cy={ring.y} r={8} fill="none" stroke="var(--info)" strokeWidth={2} className={opts.pulse ? 'motion-safe:animate-pulse' : undefined} />}
      {showTag && (() => {
        // 1216-A6: eine Karte aus Kopfzeile (Name und Stand der Formation) und Richtungszeile, auf der Seite des D, Bağ mit Punkt zur Linie;
        // nach allen Seiten ziehen (ab 4 px) oder mit ← → ↑ ↓ (Umschalt: 40 px)
        const at = placeTag(tag, tagOffset, height);
        const leader = at.leader && (invalid || entry.visible) ? at.leader : null;
        const head = tag.head ?? null;
        const label = `${head ? `${head.label}. ` : ''}${tag.main} ${tag.sub}`;
        const rowTop = at.top + (head ? CARD_HEAD_H + 1 : 0);
        const endDrag = () => { tagDrag.current = null; };
        return (
          <g data-testid="formation-d-tag" data-main={tag.main} data-sub={tag.sub} data-pulse={tag.pulse ? 'true' : 'false'} data-shift={Math.round(at.shift)} data-dy={Math.round(at.offset.dy)} data-below={at.below ? 'true' : 'false'} opacity={tag.faint ? 0.7 : 1} className={tag.pulse ? 'motion-safe:animate-pulse' : undefined}>
            {leader && (
              <g data-testid="formation-d-tag-leader" data-x={Math.round(leader.x)} data-y={Math.round(leader.y2)} style={{ pointerEvents: 'none' }}>
                <ArrowMark line={leaderLine(leader, at.x)} color={tag.border} width={1.2} dash="3 3" size={7} />
              </g>
            )}
            <g
              data-testid="formation-d-tag-pill"
              role="group"
              tabIndex={0}
              aria-label={`${label}. ${t('formation.dArrow.tag.move.hint')}`}
              data-tooltip-scope
              style={{ pointerEvents: toolActive ? 'none' : 'all', cursor: entered ? 'pointer' : 'move', touchAction: 'none' }}
              data-clickable={entered ? 'true' : undefined}
              // Maus gibt der Karte keinen Fokus: der Fokusrahmen bleibt der Tastatur
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                tagDrag.current = { startX: e.clientX, startY: e.clientY, dx: at.offset.dx, dy: at.offset.dy, moved: false };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const d = tagDrag.current;
                if (!d || e.buttons === 0) return;
                const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
                // unter der Schwelle bleibt es ein Klick
                if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
                d.moved = true;
                onTagOffset({ dx: d.dx + dx, dy: d.dy + dy });
              }}
              onPointerUp={(e) => {
                // Unter der Schwelle ist es ein Klick: das Menü „İşleme girdim“ öffnet sich am Zeiger (FRM-78)
                const d = tagDrag.current;
                endDrag();
                if (d && !d.moved && e.button === 0) entered?.onOpen(e.clientX, e.clientY);
              }}
              onPointerCancel={endDrag}
              onKeyDown={(e) => {
                if (entered && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  entered.onOpen(box.left + box.width / 2, box.bottom);
                  return;
                }
                const key = ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const)[e.key as 'ArrowLeft'];
                if (!key) return;
                e.preventDefault();
                onTagOffset(nudgeTag(tag, tagOffset, key, e.shiftKey ? 40 : 10, height));
              }}
              onWheel={forwardWheel}
              onContextMenu={e => onMenu('context', e, 'status')}
              onDoubleClick={e => onMenu('double', e, 'status')}
            >
              <rect x={at.x} y={at.top} width={tag.w} height={tag.h} rx={CARD_R} fill="var(--card)" stroke={tag.border} strokeWidth={1.3} />
              {head && (
                <g data-testid="formation-d-badge" data-id={head.id} data-status={head.status} data-selected="true" data-in-card="true">
                  <circle cx={at.x + 10 + 3.5} cy={at.top + CARD_HEAD_H / 2} r={3.5} fill={head.status === 'valid' ? 'var(--success)' : 'var(--warning)'} />
                  <text x={at.x + 10 + 7 + 6} y={at.top + 14.5} fontSize={11} fontWeight={600} fill="var(--foreground)">{head.label}</text>
                  <line x1={at.x} x2={at.x + tag.w} y1={at.top + CARD_HEAD_H + 0.5} y2={at.top + CARD_HEAD_H + 0.5} stroke="var(--border)" strokeWidth={1} />
                </g>
              )}
              <text x={at.x + 10} y={rowTop + 16} fontSize={11}>
                <tspan fontWeight={700} fill={tag.color}>{tag.main}</tspan>
                <tspan dx={7} fontWeight={500} fill="var(--muted-foreground)">{tag.sub}</tspan>
              </text>
              <foreignObject x={at.x} y={at.top} width={tag.w} height={tag.h}>
                <Tooltip content={tagTip} side="bottom" className="block size-full"><span className="block size-full rounded-lg" aria-label={aria} /></Tooltip>
              </foreignObject>
            </g>
          </g>
        );
      })()}
      {showPill && (
        <g data-testid="formation-d-pill" data-main={pill.main} style={{ pointerEvents: toolActive ? 'none' : 'all' }} onWheel={forwardWheel} onContextMenu={e => onMenu('context', e, 'status')} onDoubleClick={e => onMenu('double', e, 'status')}>
          <rect x={pillX} y={pill.y - 11} width={pillW} height={22} rx={11} fill="var(--card)" stroke={pill.color} strokeWidth={1.4} />
          <text x={pillX + 9} y={pill.y + 4} fontSize={11} fontWeight={700} fill={pill.color}>{pill.main}</text>
          <text x={pillX + 9 + pill.main.length * CHAR_PX + 8} y={pill.y + 4} fontSize={10.5} fontWeight={600} fill={pill.color}>{pill.badge}</text>
          <foreignObject x={pillX} y={pill.y - 11} width={pillW} height={22}>
            <Tooltip content={tipContent} side="bottom" className="block size-full"><span className="block size-full" aria-label={aria} /></Tooltip>
          </foreignObject>
        </g>
      )}
    </g>
  );
}

/** Eingabe der Formationsschicht: der Treffer, die Kerzen und Punkte des Charts und die Szene von `ChartView.renderOverlay` */
export interface FormationLayerProps {
  /** Gewählter Treffer; null: keine Formation gewählt (1215-A1.2), nur die per Auge hinzugefügten stehen im Chart */
  hit: ScanHit | null;
  /** Zeitrahmen der Ansicht (auch ohne gewählten Treffer) */
  tf: ContextTimeframe;
  /** Die Zeichnung des gewählten Treffers ist ausgeblendet (Auge zu, `hide=1`); Hinzugefügte bleiben */
  selectedHidden?: boolean;
  scene: ChartScene;
  /** Geschlossene Kerzen des Charts; die Zeichnung endet an der letzten. Die Reihe darf viel länger sein als die Spanne des Treffers */
  bars: readonly Bar[];
  /** Zeiten der Chart-Punkte: Kerzen plus Leerstellen der Datenlücken (der logische Index zählt beide). Ein Punkt des Treffers vor der Reihe oder in einer Lücke hat keine Position: die Zeichnung bleibt lückenhaft, kein Fehler. Zeiten hinter dem letzten Punkt liegen in Kerzenabständen rechts davon */
  points: readonly { time: number }[];
  /** ATR der letzten Kerze (Band „D? bölgesi“) */
  atr: number | null;
  /** Symbol des Charts: bestimmt die Pip-Größe des D-Pfeils (1124-F2) */
  symbol?: string | null;
  /** Laufende Kerze mit dem aktuellen Preis, nur zur Anzeige */
  running: Bar | null;
  /** Stand in der Vergangenheit (FRM-38): gestrichelte Linie „Stand“ am Ende der Kerzen */
  asOf?: boolean;
  /** Hervorgehobene Zeichnungen (Hover auf Zeile oder Zeichnung); null: alle gleich */
  active: readonly string[] | null;
  onActive: (ids: string[] | null) => void;
  /** Meldet die Aufnahme des gezeigten Charts (Kerzen samt Zeichnungen) oder null, wenn der Chart abgebaut wird */
  onCapture: (capture: (() => Promise<ChartPicture>) | null) => void;
  /** Unterkante des Kerzen-Bereichs in px ab Oberkante des Charts; die Legende bleibt darüber */
  onPriceBottom: (px: number) => void;
  /** Per Auge hinzugefügte Treffer (1215-A1): voll gezeichnet ohne Bedienung, mit Abzeichen für das erwartete D; der gewählte Treffer hat zusätzlich D-Pfeil, Preisachse und Linienmenü */
  others?: readonly ScanHit[];
  /** Klick auf ein Abzeichen wählt die Formation */
  onSelectHit?: (hit: ScanHit) => void;
  /** Ein Klick auf eine Formationslinie (UI-45): die Karte auf- oder zuklappen; ohne sie (unter 1024 px) tut der Klick nichts */
  onLineClick?: () => void;
  visible: boolean;
  rsiVisible: boolean;
  /** Key of the chart document (one chart): its own look (e.g. the line menu setting) wins over the global one */
  workspaceKey?: string;
  /** FRM-78: Kennzeichen „İşleme girdim“ des gewählten Treffers; `info` null: nichts zu kennzeichnen (Karte nicht klickbar) */
  entered?: { info: PillInfo | null; onOpen: (x: number, y: number) => void };
  /** Bild für Telegram (FRM-93): ohne Verhältniszahlen und ihre Linien */
  plain?: boolean;
}

/** FRM-78: Dicke der Eingangslinie eines gekennzeichneten Handels (Prototyp: 2 px gegen 1 px; hier über der größten Stileinstellung sichtbar) */
const MARKED_LINE_WIDTH = 3;

/** 1218-A6.7: der Hinweis am Punkt K öffnet erst nach 2 s (Maus und Tastatur) */
const K_TIP_DELAY_MS = 2000;

/** Ab diesem Weg ist ein Druck auf das Abzeichen ein Ziehen und kein Klick (1208-A3.5) */
const DRAG_THRESHOLD_PX = 4;

const NO_D: DLayout = { badges: [], head: null, rings: [], arrows: [], bands: [] };
const NO_HITS: readonly ScanHit[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();

/** 1216-A2.1, 1216-A6.5: echte Breite einer 11-px-Schrift für `separateLabels`, die Karte und die Abzeichen; die Zeichenschätzung ist bewusst großzügig und ließe die Niveau-Schrift rechts der Pille zu selten passen */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function textWidthOf(el: Element): TextWidth | undefined {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
  const ctx = measureCtx;
  if (!ctx) return undefined;
  const family = getComputedStyle(el).fontFamily;
  return (text, weight) => {
    ctx.font = `${weight} 11px ${family}`;
    return Math.ceil(ctx.measureText(text).width);
  };
}

/** Breite einer Schrift der Preisachse (Canvas der Bibliothek, `layout`) */
function axisTextWidth(layout: { fontSize: number; fontFamily: string }): (text: string) => number {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
  const ctx = measureCtx;
  if (!ctx) return (text) => text.length * layout.fontSize * 0.6;
  ctx.font = `${layout.fontSize}px ${layout.fontFamily}`;
  return (text) => ctx.measureText(text).width;
}

/** Zeichnungen der Erkennung als SVG über dem Chart (für `renderOverlay` jedes `ChartView`); das Overlay endet vor der Preisachse. */
export function FormationLayer({ scene, hit, tf, selectedHidden = false, bars, points, running, asOf, active, onActive, onCapture, onPriceBottom, visible, rsiVisible, others = NO_HITS, onSelectHit, onLineClick, atr, symbol, entered, plain }: FormationLayerProps) {
  const t = useT();
  const locale = useLocale();
  const { number, dateTime } = useFormat();
  const { binding, rsi } = scene;
  const phoneFrame = usePhoneFrameStore(s => s.mounted);
  const appearance = useChartWorkspaceStore(s => s.preview ?? s.appearance);
  const formationStyle = useAnalysisPrefsStore(s => s.formationStyle);
  const entry = useAnalysisPrefsStore(s => s.entrySettings);
  const rules = useAnalysisPrefsStore(s => s.formationRules);
  const hiddenLines = useAnalysisPrefsStore(s => s.hiddenLines);
  // Gizli roller (Bu çizgiyi gizle): yazıları da çizilmez. Anahtar, renk değişince grafiğin yeniden bağlanmasını önler
  const hiddenRoleKey = FORMATION_LINE_ROLES.filter(r => !formationStyle[r].visible).join(',');
  // Canlı fiyat (A1.3): geçmiş görünümde yok; redraw kapanışı değil bunu okur, `running` değişince yeniden çizilir
  const liveRef = useRef<number | null>(null);
  useEffect(() => { liveRef.current = asOf ? null : (running?.close ?? null); }, [asOf, running]);
  // 1208-A3.5: waagerechte Verschiebung der Abzeichen je Formation, nur solange der Chart steht
  const [badgeShift, setBadgeShift] = useState<Record<string, { dx: number; dy: number }>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const dragRef = useRef<{ key: string; startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null);
  // 1216-A6: Verschiebung der Karte (Durum etiketi) je Symbol, Formation und Zeitrahmen, nur solange der Chart steht (wie die Abzeichen)
  const [tagShift, setTagShift] = useState<Record<string, TagOffset>>({});
  const tagKey = `${symbol ?? ''}-${hit?.form ?? ''}-${tf}`;
  const onTagOffset = useCallback((v: TagOffset) => setTagShift((s) => ({ ...s, [tagKey]: v })), [tagKey]);
  // „Etiketi yerine al“: die Karte kehrt an die Vorgabestelle zurück
  const onTagRestore = useCallback(() => setTagShift((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== tagKey))), [tagKey]);
  const lineMenuMode = appearance.lineMenu;
  const [lineMenu, setLineMenu] = useState<{ x: number; y: number; target: FormationLineRole | EntryMark } | null>(null);
  const closeLineMenu = useCallback(() => setLineMenu(null), []);
  // ANA-25: ein aktives Zeichenwerkzeug hat Vorrang vor der SVG-Linie. Der Treffbereich der Linie nimmt dann keinen Druck an, er geht an das Werkzeug.
  // pointer-events entscheidet beim Druck; darum folgt der Zustand dem Zeiger und dem Klick (Werkzeug wählen, Punkt setzen), nicht erst dem Druck.
  const priority = useDrawingPriority();
  const [toolActive, setToolActive] = useState(false);
  useEffect(() => {
    const sync = () => setToolActive(priority().toolActive);
    const events = ['pointermove', 'pointerdown', 'pointerup', 'click', 'keyup'] as const;
    events.forEach((n) => window.addEventListener(n, sync));
    sync();
    return () => events.forEach((n) => window.removeEventListener(n, sync));
  }, [priority]);
  // Einstellung „Çizgi menüsü“ (A7.7): Langdruck auf Android kommt als contextmenu und zählt als Rechtsklick; sonst bleibt das Browsermenü
  const openLineMenu = useCallback<OpenLineMenu>((kind, event, role) => {
    if (!lineMenuAllows(lineMenuMode, kind)) return;
    event.preventDefault();
    setLineMenu({ x: event.clientX, y: event.clientY, target: role });
  }, [lineMenuMode]);
  const lineClick = useLineClick(onLineClick, lineMenuAllows(lineMenuMode, 'double'));
  // Liegen Formationslinie und Zeichnung nah beieinander, gewinnt die Linie, auf der der Zeiger steht (näher; Gleichstand: Zeichnung).
  // Dann geben die Trefferflächen der Formation den Zeiger an das Chart frei.
  const [onDrawing, setOnDrawing] = useState(false);
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const svg = overlayRef.current;
      if (!svg || e.buttons !== 0) return;
      const box = svg.getBoundingClientRect();
      const p = { x: e.clientX - box.left, y: e.clientY - box.top };
      const drawing = priority().drawingDistanceAt?.(p) ?? null;
      setOnDrawing(drawing !== null && drawing <= nearestFormationLine(svg.parentElement!, p).distance);
    };
    window.addEventListener('pointermove', onMove, true);
    return () => window.removeEventListener('pointermove', onMove, true);
  }, [priority]);
  // UI-39: auf dem Telefon führt `usePhoneTouch` die Berührung und misst selbst, welche Linie sie trifft. Die Trefferflächen der Linien
  // lassen sie zum Chart durch, sonst könnte man ihn dort weder schieben noch das Fadenkreuz öffnen. Eine Maus trifft sie wie immer, auch am Telefon.
  const [mouse, setMouse] = useState(false);
  useEffect(() => {
    if (!phoneFrame) return;
    const onPointer = (e: PointerEvent) => setMouse(!isFinger(e));
    window.addEventListener('pointermove', onPointer, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => { window.removeEventListener('pointermove', onPointer, true); window.removeEventListener('pointerdown', onPointer, true); };
  }, [phoneFrame]);
  const byTouch = useMediaQuery('(pointer: coarse)') && phoneFrame && !mouse;
  const clipId = `formation-price-clip-${useId().replace(/:/g, '')}`;
  const overlayRef = useRef<SVGSVGElement>(null);
  const badgesRef = useRef<SVGSVGElement>(null);
  const redrawRef = useRef<(() => void) | null>(null);
  const shown = selectedHidden ? null : hit;
  const axisOn = entry.axis;
  const enteredInfo = shown ? (entered?.info ?? null) : null;
  const markedText = enteredInfo?.state === 'in' ? t('entered.tag.in') : null;
  const doneText = enteredInfo?.state === 'done' && enteredInfo.mark ? t('entered.done', { result: t(`formation.hist.result.${resultKindOfMark(enteredInfo.mark)}` as MessageKey) }) : null;
  const exitedText = enteredInfo?.state === 'out' ? t('entered.result.exit') : doneText;
  const [overlay, setOverlay] = useState<{ width: number; /** Zeichenbreite ohne die Spalte der Namen am Preisschild */ drawW: number; /** Schlüssel der Linien, die der gewählte Treffer gerade hat */ drawn: ReadonlySet<string>; height: number; left: number; priceHeight: number; groups: DrawingGroup[]; extras: { id: string; side: 'buy' | 'sell'; groups: DrawingGroup[] }[]; asOfX: number | null; d: DLayout; dArrow: DArrowModel | null; kPoint: KPoint | null }>({ width: 0, drawW: 0, drawn: NO_KEYS, height: 0, left: 0, priceHeight: 0, groups: [], extras: [], asOfX: null, d: NO_D, dArrow: null, kPoint: null });

  useEffect(() => {
    const { chart, host } = binding;
    // Der Zielpfeil (1213-A1.3) liegt in der Ebene der Abzeichen, ersetzt aber die Messlinie der Zeichnung: er gehört ins Bild
    onCapture(() => captureChart({ chart, host, overlay: overlayRef.current, extra: badgesRef.current?.querySelector('[data-goal]') }));
    return () => onCapture(null);
  }, [binding, onCapture]);

  useEffect(() => {
    const { chart, candles, host } = binding;
    const lastBar = bars[bars.length - 1];
    if (!lastBar) return;
    const indexOf = new Map(points.map((p, i) => [p.time, i]));
    const redraw = () => {
      const left = chart.priceScale('left').width();
      const fullWidth = host.clientWidth - left - chart.priceScale('right').width();
      // 1230-A1.1: Giriş, Stop und Hedef stehen als Schild direkt am Preis der Achse (Canvas, unter diesem SVG): die Zeichnung endet vor der Spalte dieser Namen
      const named = axisOn && !!shown && shown.candidate.verdict !== 'invalid';
      const names = named ? axisNames(['entry', ...tradeAxisLevels(shown.candidate).map((l) => l.kind)], (key) => t(key as never)) : [];
      const { fontSize } = chart.options().layout;
      const nameW = axisTextWidth(chart.options().layout);
      const width = fullWidth - axisNameWidth(names, fontSize, nameW);
      // Wo jedes Schild links beginnt (gleiche Reihenfolge wie `names`)
      const axisEnds = named
        ? [shown.candidate.trade?.entry, ...tradeAxisLevels(shown.candidate).map((l) => l.price)]
          .flatMap((price, i) => (price == null ? [] : [{ price, x: fullWidth - axisNameWidth([names[i]], fontSize, nameW) }]))
        : [];
      const panes = chart.panes();
      const top = panes[0]?.getHeight() ?? 0;
      const subHeight = panes.slice(1).reduce((sum, pane) => sum + pane.getHeight(), 0);
      // The system panes come and go (layers, eye) and move (order), so their position is read from the pane of their series now
      const hostTop = host.getBoundingClientRect().top;
      const paneTop = (series: { getPane: () => { getHTMLElement: () => HTMLElement | null } } | null) => {
        const element = series?.getPane().getHTMLElement();
        return element ? element.getBoundingClientRect().top - hostTop : null;
      };
      const rsiSeries = rsi.current, rsiTop = paneTop(rsiSeries);
      if (width <= 0 || top <= 0) return;
      const drawn = new Set<string>();
      // Zeiten hinter der letzten Kerze (erwartetes D) liegen in Kerzenabständen rechts davon
      const lastPoint = points[points.length - 1];
      const x = (time: number) => {
        const i = indexOf.get(time);
        if (i !== undefined) return chart.timeScale().logicalToCoordinate(i as never);
        if (lastPoint && time > lastPoint.time) return chart.timeScale().logicalToCoordinate((points.length - 1 + (time - lastPoint.time) / TIMEFRAME_SEC[tf]) as never);
        return null;
      };
      const y = (price: number) => candles.priceToCoordinate(price);
      const label = (key: string, params?: Record<string, string | number>) => t(key as never, { tf: tf, up: UPPER_TIMEFRAME[tf], ...params });
      const fmtN = (n: number) => number(n, { maximumFractionDigits: 5 });
      const selectedId = shown ? `${shown.form}-${tf}` : '';
      const measure = textWidthOf(overlayRef.current ?? host);
      const dArrowBase = !shown ? null : layoutDArrow({
        candidate: shown.candidate,
        form: shown.form,
        width,
        lastBar: { time: lastBar.time, close: lastBar.close },
        barSec: TIMEFRAME_SEC[tf],
        pip: pipOf(symbol ?? ''),
        x,
        y,
        text: label,
        fmt: fmtN,
        ratio: (n) => number(n, { minimumFractionDigits: 3, maximumFractionDigits: 3 }),
        pips: (n) => number(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
        ruleName: (id) => ruleText(locale, id, rules) ?? id,
        opts: entry,
        live: liveRef.current,
      });
      // FRM-78: die Karte eines gekennzeichneten Handels trägt „işlemdesiniz“ (die Breite folgt dem Text, darum vor `separateLabels`)
      const tagText = markedText ?? exitedText;
      const tagColor = markedText ? 'var(--foreground)' : 'var(--muted-foreground)';
      // Das bloße „Giriş“ am Anfang der Linie steht schon am Preis der Achse; mit Quelle (XA 1,272) bleibt es
      const dArrowNamed = named && dArrowBase?.level?.label === t('formation.dArrow.entry') ? { ...dArrowBase, level: { ...dArrowBase.level, label: '' } } : dArrowBase;
      const axisPrices = named ? [shown.candidate.trade?.entry, dArrowBase?.entryPrice, ...tradeAxisLevels(shown.candidate).map((l) => l.price)].filter((p) => p != null) : [];
      const dArrow = dArrowNamed?.tag && tagText ? { ...dArrowNamed, tag: { ...dArrowNamed.tag, main: tagText, sub: markedText ? dArrowNamed.tag.sub : '', color: tagColor, border: tagColor } } : dArrowNamed;
      const d = layoutExpectedD({
        items: [...(shown ? [{ id: selectedId, form: shown.form, candidate: shown.candidate }] : []), ...others.filter((o) => o.tf === tf && o.candidate !== shown?.candidate).map((o) => ({ id: `${o.form}-${o.tf}`, form: o.form, candidate: o.candidate }))],
        selectedId,
        width,
        height: top,
        lastTime: lastBar.time,
        barSec: TIMEFRAME_SEC[tf],
        close: lastBar.close,
        atr,
        x,
        y,
        text: label,
        fmt: fmtN,
        opts: entry,
        live: liveRef.current,
        cardId: dArrow?.tag && entry.status !== 'none' ? selectedId : null,
        textW: measure,
      });
      const stack = d.badges.length > 1 ? { left: Math.min(...d.badges.map((b) => b.bx)), top: Math.min(...d.badges.map((b) => b.by)), bottom: Math.max(...d.badges.map((b) => b.by + b.h)) } : null;
      const drawingsOf = (h: ScanHit, added = false) => layoutDrawings({
        added,
        plain,
        hidden: hiddenKeys(hiddenLines, h.form),
        hiddenRoles: new Set(hiddenRoleKey.split(',').filter(Boolean) as FormationLineRole[]),
        axisPrices: named && !added ? axisPrices : undefined,
        axisEnds: added ? undefined : axisEnds,
        drawn: added ? undefined : drawn,
        candidate: h.candidate,
        form: h.form,
        width,
        lastBar: { time: lastBar.time, close: lastBar.close },
        barSec: TIMEFRAME_SEC[tf],
        stack,
        x,
        y,
        yRsi: (value) => {
          const y = rsiSeries?.priceToCoordinate(value) ?? null;
          return y === null || rsiTop === null ? null : rsiTop + y;
        },
        text: (key, params) => t(key as never, { tf: tf, up: UPPER_TIMEFRAME[tf], ...params }),
        fmt: (n) => number(n, { maximumFractionDigits: 3 }),
        opts: entry,
        live: liveRef.current,
      });
      const groups = shown ? drawingsOf(shown) : [];
      const extras = others
        .filter((o) => o.tf === tf && o.candidate !== shown?.candidate)
        .map((o) => ({ id: `${o.form}-${o.tf}`, side: o.candidate.side, groups: drawingsOf(o, true) }));
      onPriceBottom(top);
      // Ende der letzten Kerze: halbe Kerzenbreite hinter ihrer Mitte (der logische Index zählt Kerzen und Leerstellen)
      const lastX = chart.timeScale().logicalToCoordinate((points.length - 1) as never);
      const asOfX = lastX === null ? null : lastX + chart.timeScale().options().barSpacing / 2;
      // 1124-F11.1: Abzeichen, D?-Abzeichen und Niveau-Schrift weichen den festen Schriften und einander aus
      const fitted = dArrow ? separateLabels(dArrow, d.badges, top, measure, d.head ? { id: d.head.id, label: d.head.label, status: d.head.status } : null) : null;
      setOverlay({ width: fullWidth, drawW: width, drawn, left, height: top + subHeight, priceHeight: top, groups, extras, asOfX, d: fitted ? { ...d, badges: fitted.badges } : d, dArrow: fitted ? fitted.model : null, kPoint: shown ? kPointOf({ candidate: shown.candidate, form: shown.form, x, y, text: label, fmt: fmtN, dateTime: (sec) => dateTime(sec * 1000) }) : null });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(redraw);
    chart.timeScale().subscribeSizeChange(redraw);
    // 1202-A2: Die Preisachse meldet keine Änderung (Zug an der Achse, Mumlar dikey, setVisibleRange). Die Bibliothek ruft aber vor dem
    // Neuzeichnen updateAllViews jeder Serien-Primitive auf: zwei feste Preise zeigen, ob sich Bereich, Modus oder Höhe geändert haben.
    let scaleKey = '';
    let scaleFrame = 0;
    const scaleWatch: ISeriesPrimitive<Time> = {
      updateAllViews: () => {
        const key = `${candles.priceToCoordinate(lastBar.close)}|${candles.priceToCoordinate(lastBar.close * 1.01)}`;
        if (key === scaleKey) return;
        scaleKey = key;
        cancelAnimationFrame(scaleFrame);
        scaleFrame = requestAnimationFrame(redraw);
      },
    };
    candles.attachPrimitive(scaleWatch);
    redrawRef.current = redraw;
    const observer = new ResizeObserver(redraw);
    observer.observe(host);
    // Alle Bereiche: ein Zug am Trenner ändert nur ihre Höhen, nicht Host und Kerzen-Bereich
    chart.panes().forEach((pane) => { const el = pane.getHTMLElement(); if (el) observer.observe(el); });
    let redrawFrame = 0;
    const frame = requestAnimationFrame(() => { redrawFrame = requestAnimationFrame(redraw); });
    // Panes were built, removed or reordered: observe the new ones, measure after the chart laid them out
    let panesFrame = 0;
    const panesChanged = () => {
      chart.panes().forEach((pane) => { const el = pane.getHTMLElement(); if (el) observer.observe(el); });
      cancelAnimationFrame(panesFrame);
      panesFrame = requestAnimationFrame(() => { panesFrame = requestAnimationFrame(redraw); });
    };
    host.addEventListener(PANES_CHANGED_EVENT, panesChanged);
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      redrawRef.current = null;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(redrawFrame);
      cancelAnimationFrame(panesFrame);
      cancelAnimationFrame(scaleFrame);
      try { candles.detachPrimitive(scaleWatch); } catch { /* Chart wurde schon abgebaut */ }
      host.removeEventListener(PANES_CHANGED_EVENT, panesChanged);
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(redraw);
      chart.timeScale().unsubscribeSizeChange(redraw);
    };
    // ChartCore baut den Chart beim Unmount vor diesem Effekt ab
    const unregister = binding.onDispose(dispose);
    return () => { unregister(); dispose(); };
  }, [binding, rsi, bars, points, shown, tf, others, atr, symbol, locale, t, number, onPriceBottom, entry, rules, markedText, exitedText, dateTime, plain, axisOn, hiddenLines, hiddenRoleKey]);

  // Die Preisachse kann sich mit der laufenden Kerze oder den Einstellungen ändern: Zeichnungen folgen im nächsten Frame
  useEffect(() => {
    const frame = requestAnimationFrame(() => redrawRef.current?.());
    return () => cancelAnimationFrame(frame);
  }, [running, appearance]);

  // A1.1 + 1222-B1: Giriş fiyatı (bBreak: B de), stop ve hedefler fiyat ekseninde etiket (stop/hedef giriş beklenirken de, her formasyonda); renk canvas için çözülür, kaldırılırken silinir
  const dArrowModel = overlay.dArrow;
  const axisSpecs = useMemo(() => {
    if (!entry.axis) return [];
    const specs: AxisSpec[] = [];
    const m = dArrowModel;
    const trade = shown?.candidate.trade;
    const entryColor = formationStyle.entry.color || 'var(--info)';
    if (m && m.state !== 'invalid' && m.state !== 'open' && m.entryPrice != null) specs.push({ kind: 'entry', price: m.entryPrice, color: entryColor });
    if (m?.bPrice != null) specs.push({ kind: 'b', price: m.bPrice, color: 'var(--warning)' });
    if (!shown) return specs;
    if (shown.candidate.verdict === 'valid' && trade?.entry != null && !specs.some((sp) => sp.kind === 'entry')) specs.push({ kind: 'entry', price: trade.entry, color: entryColor });
    for (const level of tradeAxisLevels(shown.candidate)) {
      const role = level.kind === 'stop' ? formationStyle.stop : formationStyle.takeProfit;
      // 1223-A1, 1230-A1.2: etiket (giriş, stop, hedef) çizgi anahtarına bağlı değil (çizgisiz grafikte de fiyat okunur); yalnız `entry.axis` kapatır
      specs.push({ kind: level.kind, price: level.price, color: role.color || (level.kind === 'stop' ? 'var(--danger)' : 'var(--success)') });
    }
    return specs;
  }, [entry.axis, dArrowModel, shown, formationStyle]);
  const axisTitles = axisNames(axisSpecs.map((sp) => sp.kind), (key) => t(key as never));
  const axisKey = axisSpecs.map((sp, i) => `${sp.kind}:${sp.price}:${sp.color}:${axisTitles[i]}`).join('|');
  useEffect(() => {
    if (!axisKey || !visible) return;
    const { candles } = binding;
    const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name);
    const lines = axisSpecs.map((sp, i) => candles.createPriceLine({ price: sp.price, color: canvasColor(sp.color, read), lineVisible: false, axisLabelVisible: true, title: axisTitles[i] }));
    return () => { for (const l of lines) { try { candles.removePriceLine(l); } catch { /* Chart wurde schon abgebaut */ } } };
    // axisSpecs her çizimde yeni bir dizi olabilir; içeriği axisKey taşır
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding, axisKey, visible]);

  // Hervorhebung einer ausgeblendeten Zeichnung: nichts zu zeigen, also auch nichts abblenden
  const activeSet = active && !(active.length > 0 && !active.some((id) => overlay.groups.some((g) => g.id === id)) && active.some((id) => shown?.candidate.drawings.some((d) => d.id === id))) ? new Set(active) : null;
  return (
    <>
    {asOf && overlay.asOfX !== null && overlay.asOfX >= 0 && (
      <svg className="absolute left-0 top-0 z-10 overflow-hidden" width={overlay.width} height={overlay.height} style={{ pointerEvents: 'none', left: overlay.left }} aria-hidden="true" data-testid="formation-asof-line" data-x={Math.round(overlay.asOfX)}>
        <line x1={overlay.asOfX} x2={overlay.asOfX} y1={0} y2={overlay.height} stroke="var(--warning)" strokeWidth={1.5} strokeDasharray="5 4" />
        <text x={overlay.asOfX + 4} y={overlay.priceHeight - 8} fill="var(--warning)" fontSize={10} fontFamily="monospace">{t('formation.asof.line')}</text>
      </svg>
    )}
    <svg
      {...lineClick}
      ref={overlayRef}
      data-testid="formation-overlay"
      data-axis-levels={visible ? axisSpecs.map((sp) => `${sp.kind}:${sp.price}`).join('|') : ''}
      data-axis-names={visible ? axisTitles.join('|') : ''}
      data-draw-width={Math.round(overlay.drawW)}
      className="absolute left-0 top-0 z-10 overflow-hidden"
      width={overlay.width}
      height={overlay.height}
      style={{ pointerEvents: 'none', left: overlay.left, display: visible && (overlay.groups.length > 0 || overlay.extras.length > 0) ? undefined : 'none' }}
      aria-hidden="true"
    >
      <defs>
        {/* Zeichnungen im Kerzen-Pane enden an dessen Rand: ein Preis außerhalb der Ansicht läuft nicht in den RSI-Pane */}
        <clipPath id={clipId}>
          <rect x={0} y={0} width={overlay.width} height={overlay.priceHeight} />
        </clipPath>
      </defs>
      {overlay.extras.map((e) => (
        <g key={e.id} data-added-drawing={e.id} style={{ pointerEvents: 'none' }}>
          {e.groups.filter((g) => g.pane !== 'rsi' || rsiVisible).map((g) => (
            <g key={g.id} clipPath={g.pane === 'price' ? `url(#${clipId})` : undefined}>
              {g.prims.map((p, i) => (
                <PrimView key={i} prim={p} side={e.side} style={formationStyle} onMenu={openLineMenu} toolActive />
              ))}
            </g>
          ))}
        </g>
      ))}
      {overlay.groups.filter((g) => g.pane !== 'rsi' || rsiVisible).map((g) => (
        <g
          key={g.id}
          clipPath={g.pane === 'price' ? `url(#${clipId})` : undefined}
          data-drawing={g.id}
          data-active={activeSet?.has(g.id) ? 'true' : 'false'}
          opacity={activeSet && !activeSet.has(g.id) ? 0.2 : 1}
          style={{ transition: 'opacity .15s' }}
          onMouseEnter={() => onActive([g.id])}
          onMouseLeave={() => onActive(null)}
          onWheel={forwardWheel}
        >
          {g.prims.map((p, i) => (
            <PrimView key={i} prim={p} side={shown?.candidate.side ?? 'buy'} style={formationStyle} onMenu={openLineMenu} toolActive={toolActive || onDrawing || byTouch} marked={enteredInfo?.state === 'in'} />
          ))}
        </g>
      ))}
    </svg>
    <svg
      ref={badgesRef}
      data-testid="formation-d-badges"
      {...lineClick}
      className="absolute left-0 top-0 z-10 overflow-hidden"
      width={overlay.width}
      height={overlay.priceHeight}
      style={{ pointerEvents: 'none', left: overlay.left, display: visible ? undefined : 'none' }}
    >
      {overlay.kPoint && (
        <foreignObject data-testid="formation-k-point" data-x={Math.round(overlay.kPoint.x)} data-y={Math.round(overlay.kPoint.y)} x={overlay.kPoint.x - 10} y={overlay.kPoint.y - 10} width={20} height={20} style={{ pointerEvents: toolActive || onDrawing ? 'none' : 'all', cursor: 'inherit' }} data-tooltip-scope onWheel={forwardWheel}>
          <Tooltip content={<span className="block max-w-72 whitespace-pre-line text-xs"><b className="mb-0.5 block">{overlay.kPoint.tip.title}</b>{overlay.kPoint.tip.body}{'\n\n'}<span className="font-mono text-muted-foreground">{overlay.kPoint.tip.meta}</span></span>} side="bottom" openDelayMs={K_TIP_DELAY_MS} className="block size-full">
            <span tabIndex={0} className="block size-full rounded-full" aria-label={overlay.kPoint.tip.title} />
          </Tooltip>
        </foreignObject>
      )}
      {overlay.dArrow && <DArrowView model={overlay.dArrow} aria={t('formation.dArrow.aria', { title: overlay.dArrow.tip.title })} opts={entry} style={formationStyle} onMenu={openLineMenu} toolActive={toolActive} onDrawing={onDrawing || byTouch} height={overlay.priceHeight} tagOffset={tagShift[tagKey] ?? TAG_AUTO} onTagOffset={onTagOffset} entered={enteredInfo && entered ? { marked: enteredInfo.state === 'in', hint: t(({ ask: 'entered.pill.ask.hint', order: 'entered.pill.order.hint', in: 'entered.pill.in.hint', out: 'entered.pill.out.hint', done: 'entered.pill.done.hint', moved: 'entered.pill.moved.hint' } as const)[enteredInfo.state]), onOpen: entered.onOpen } : undefined} />}
      {overlay.d.bands.map((b, i) => (
        <g key={`band-${i}`} data-testid="formation-d-band">
          <rect x={b.x} y={b.top} width={Math.max(0, overlay.drawW - b.x)} height={Math.max(2, b.bottom - b.top)} fill="var(--info)" fillOpacity={0.14} stroke="var(--info)" strokeDasharray="6 5" />
          <text x={b.x + 6} y={b.top - 4} fill="var(--info)" fontSize={11} stroke="var(--card)" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">{b.label}</text>
        </g>
      ))}
      {overlay.d.rings.map((r) => (
        <circle key={`ring-${r.id}`} data-testid="formation-d-ring" cx={r.x} cy={r.y} r={5} fill="none" stroke="var(--muted-foreground)" strokeWidth={2} opacity={0.55} />
      ))}
      {overlay.d.arrows.map((a) => (
        <ArrowMark key={`arrow-${a.id}`} data-testid="formation-d-arrow-added" data-id={a.id} line={a} color="var(--muted-foreground)" opacity={0.55} />
      ))}
      {overlay.d.badges.map((b) => {
        const color = b.status === 'valid' ? 'var(--success)' : 'var(--warning)';
        const pick = () => { const h = [hit, ...others].filter((o): o is ScanHit => !!o).find((o) => `${o.form}-${o.tf}` === b.id); if (h && !b.selected) onSelectHit?.(h); };
        // Jedes Abzeichen lässt sich nach allen Seiten ziehen, „oluşuyor“ wie „✓“ (1208-A3.5, 1208-A4.1, 1216-A6.4); die Verschiebung bleibt im Zeichenbereich
        const key = `${symbol ?? ''}-${b.id}`;
        const clampOf = (v: { dx: number; dy: number }) => ({ dx: Math.max(2 - b.bx, Math.min(overlay.drawW - b.w - 2 - b.bx, v.dx)), dy: Math.max(2 - b.by, Math.min(overlay.priceHeight - b.h - 2 - b.by, v.dy)) });
        const moved = badgeShift[key] ? clampOf(badgeShift[key]) : { dx: 0, dy: 0 };
        const bx = b.bx + moved.dx;
        const by = b.by + moved.dy;
        // Verbindung zum Ring, sobald das gezogene Abzeichen nicht mehr an seinem Platz steht und den Ring nicht deckt (auch während des Ziehens)
        const covers = b.x >= bx - 9 && b.x <= bx + b.w + 9 && b.y >= by - 9 && b.y <= by + b.h + 9;
        const linked = (moved.dx !== 0 || moved.dy !== 0 || dragging === key) && !covers;
        const edgeX = Math.max(bx, Math.min(bx + b.w, b.x)), edgeY = Math.max(by, Math.min(by + b.h, b.y));
        const len = Math.hypot(b.x - edgeX, b.y - edgeY) || 1;
        const endDrag = () => { setDragging(null); };
        return (
          <g
            key={b.id}
            data-testid="formation-d-badge"
            data-id={b.id}
            data-status={b.status}
            data-selected={b.selected ? 'true' : 'false'}
            data-shift={Math.round(moved.dx)}
            data-dy={Math.round(moved.dy)}
            role="button"
            tabIndex={0}
            data-tooltip-scope
            aria-label={t('formation.expectedD.select', { name: b.label })}
            aria-pressed={b.selected}
            opacity={b.selected ? 1 : 0.55}
            style={{ pointerEvents: 'all', cursor: 'move', touchAction: 'none' }}
            // Maus gibt dem Abzeichen keinen Fokus: der Fokusrahmen läge sonst um Abzeichen samt Verbindungslinie
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              dragRef.current = { key, startX: e.clientX, startY: e.clientY, dx: moved.dx, dy: moved.dy, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = dragRef.current;
              if (!d || d.key !== key || e.buttons === 0) return;
              const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
              // unter der Schwelle bleibt es ein Klick
              if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
              d.moved = true;
              setDragging(key);
              setBadgeShift((s) => ({ ...s, [key]: clampOf({ dx: d.dx + dx, dy: d.dy + dy }) }));
            }}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onClick={() => { const wasDragged = dragRef.current?.moved; dragRef.current = null; if (!wasDragged) pick(); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); return; }
              const step = e.shiftKey ? 40 : 10;
              const arrow = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
              if (!arrow) return;
              e.preventDefault();
              setBadgeShift((s) => ({ ...s, [key]: clampOf({ dx: moved.dx + arrow[0], dy: moved.dy + arrow[1] }) }));
            }}
          >
            {linked && <line data-testid="formation-d-badge-link" x1={edgeX} y1={edgeY} x2={b.x - ((b.x - edgeX) / len) * 9} y2={b.y - ((b.y - edgeY) / len) * 9} stroke={color} strokeWidth={1} strokeDasharray="3 3" style={{ pointerEvents: 'none' }} />}
            <rect x={bx} y={by} width={b.w} height={b.h} rx={4} fill="var(--card)" stroke={color} strokeWidth={b.selected ? 2 : 1.2} />
            <text x={bx + 8} y={by + b.h / 2 + 4} fill="var(--foreground)" fontSize={11} fontWeight={600}>{b.label}</text>
            {/* Tooltip ist HTML: in SVG über ein foreignObject mit durchsichtiger Fläche auf dem Abzeichen */}
            <foreignObject x={bx} y={by} width={b.w} height={b.h}>
              <Tooltip content={t('formation.expectedD.select.hint')} side="bottom" className="block size-full"><span className="block size-full" /></Tooltip>
            </foreignObject>
          </g>
        );
      })}
    </svg>
    {lineMenu && (() => {
      const mark = (MARK_OF_ROLE as Record<string, EntryMark | undefined>)[lineMenu.target] ?? (['entry', 'status', 'distance', 'ring', 'stops'].includes(lineMenu.target) ? (lineMenu.target as EntryMark) : null);
      const picker = shown ? { form: shown.form, drawn: overlay.drawn } : undefined;
      return mark ? <FormationEntryMenu lines={picker} x={lineMenu.x} y={lineMenu.y} mark={mark} onClose={closeLineMenu} onRestoreTag={onTagRestore} tagMoved={!!tagShift[tagKey] && (tagShift[tagKey].dx !== 0 || tagShift[tagKey].dy !== null)} /> : <FormationLineMenu lines={picker} x={lineMenu.x} y={lineMenu.y} role={lineMenu.target as FormationLineRole} onClose={closeLineMenu} />;
    })()}
    </>
  );
}
