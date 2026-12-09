/**
 * "İşlemin grafiği" penceresinin mum dışı çizimleri (BKT-34), lightweight-charts series primitive olarak:
 * arkada sarı bant ve kesikli seviye çizgileri, önde bacak çizgisi, adlı noktalar ve sonuç işareti.
 */
import { BasePrimitive, type Draw } from '@/components/analysis/chart/primitives';
import { withAlpha, type ChartColors } from '@/lib/chartTheme';
import type { TradeChartModel, TradeLevelKind, TradeTone } from '@/lib/formation/tradeChart';

export interface TradeDrawing {
  model: TradeChartModel;
  colors: ChartColors;
  labels: Record<TradeLevelKind, string>;
}

export const levelColor = (kind: TradeLevelKind, c: ChartColors): string => {
  if (kind === 'stop') return c.down;
  return kind === 'entry' ? c.info : c.up;
};

export const toneColor = (tone: TradeTone, c: ChartColors): string => ({ win: c.up, loss: c.down, flat: c.muted, open: c.info })[tone];

const FONT = 'ui-sans-serif, system-ui, sans-serif';

export class TradeChartPrimitive extends BasePrimitive {
  private drawing: TradeDrawing | null = null;

  constructor(private readonly layer: 'back' | 'front') {
    super(layer === 'back' ? 'bottom' : 'top');
  }

  set(drawing: TradeDrawing) {
    this.drawing = drawing;
    this.update();
  }

  protected draw: Draw = (target) => {
    const d = this.drawing;
    const series = this.series;
    if (!d || !series) return;
    const { model, colors } = d;
    const y = (price: number) => series.priceToCoordinate(price);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.save();
      if (this.layer === 'back') {
        const from = this.x(model.band.from);
        const to = this.x(model.band.to);
        if (from !== null && to !== null) {
          ctx.fillStyle = withAlpha(colors.warning, 0.08);
          ctx.fillRect(from - this.halfBar(), 0, to - from + 2 * this.halfBar(), mediaSize.height);
        }
        const start = this.x(model.levelsFrom);
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1;
        ctx.font = `12px ${FONT}`;
        ctx.textAlign = 'right';
        for (const level of model.levels) {
          const at = y(level.price);
          if (at === null || start === null) continue;
          ctx.strokeStyle = ctx.fillStyle = levelColor(level.kind, colors);
          ctx.beginPath();
          ctx.moveTo(start, at);
          ctx.lineTo(mediaSize.width, at);
          ctx.stroke();
          ctx.fillText(d.labels[level.kind], mediaSize.width - 6, at - 5);
        }
      } else {
        const spots = model.points.flatMap((p) => {
          const px = this.x(p.time);
          const py = y(p.price);
          return px === null || py === null ? [] : [{ ...p, px, py }];
        });
        ctx.strokeStyle = ctx.fillStyle = colors.warning;
        ctx.lineWidth = 2;
        ctx.beginPath();
        spots.forEach((s, i) => (i === 0 ? ctx.moveTo(s.px, s.py) : ctx.lineTo(s.px, s.py)));
        ctx.stroke();
        ctx.font = `700 13px ${FONT}`;
        ctx.textAlign = 'center';
        for (const s of spots) {
          ctx.beginPath();
          ctx.arc(s.px, s.py, 4.5, 0, 2 * Math.PI);
          ctx.fill();
          ctx.fillText(s.name, s.px, s.above ? s.py - 11 : s.py + 20);
        }
        const ex = this.x(model.end.time);
        const ey = y(model.end.price);
        if (ex !== null && ey !== null) {
          ctx.strokeStyle = toneColor(model.end.tone, colors);
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(ex, ey, 9, 0, 2 * Math.PI);
          ctx.stroke();
        }
      }
      ctx.restore();
    });
  };
}
