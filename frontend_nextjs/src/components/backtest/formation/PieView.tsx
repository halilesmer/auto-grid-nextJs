'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats, pieSlices, sortGroups, type BacktestGroup } from '@/lib/formation/backtestStats';
import { HISTORY_FORMS, type HistoryForm } from '@/lib/formation/history';
import type { HistoryRow } from '@/lib/formation/historyView';
import { cn } from '@/lib/utils';
import { TF_ORDER, tone, useBtText } from './btText';

/** Formasyon başına sabit renk (sırası `HISTORY_FORMS`); anlam rengi (yeşil/kırmızı) değildir, ayırt etmek içindir */
const PALETTE = ['#7aa2ff', '#4cc38a', '#f2b84b', '#c792ea', '#f07b6b', '#5fd3e0', '#e08bd0', '#a3be8c', '#d08770', '#8fa1b3', '#e5c07b'];
const colorOf = (form: HistoryForm): string => PALETTE[HISTORY_FORMS.indexOf(form) % PALETTE.length];
const CIRC = 2 * Math.PI * 90;
/** Dilimde yazı sığar mı (pay ≥ %7: içeride, değilse dışarıda) */
const INSIDE_MIN = 0.07;

/** Dışarıdaki yazı dilimden uzağa yaslanır */
function labelShift(inside: boolean, cos: number): string {
  if (inside || Math.abs(cos) <= 0.2) return '-50%';
  return cos > 0 ? '0' : '-100%';
}

type Row = { id: string; label: string; stats: BacktestGroup['stats'] };

function Breakdown({ title, rows, bar }: { title: string; rows: Row[]; bar: 'hit' | 'total' }) {
  const x = useBtText();
  const max = Math.max(...rows.map((r) => Math.abs(r.stats.totalR)), 0.0001);
  return (
    <div>
      <div className="mb-2 text-sm font-semibold">{title}</div>
      {rows.map((r) => {
        const width = bar === 'hit' ? r.stats.hitRate * 100 : (Math.abs(r.stats.totalR) / max) * 100;
        const none = r.stats.n === 0;
        return (
          <div key={r.id} className="grid grid-cols-[4.5rem_minmax(0,1fr)_4rem_4.5rem_5rem] items-center gap-2 py-1 text-sm" data-testid="bt-pie-row-detail" data-id={r.id}>
            <span className="font-mono text-xs">{r.label}</span>
            <div className="h-2 rounded bg-muted" aria-hidden="true">
              {!none && <div className={cn('h-2 rounded', bar === 'total' && r.stats.totalR < 0 ? 'bg-danger' : 'bg-success')} style={{ width: `${Math.max(3, Math.min(100, width))}%` }} />}
            </div>
            <span className="font-mono text-xs">{none ? x.t('btf.detail.none') : x.pct(r.stats.hitRate)}</span>
            <span className="font-mono text-xs text-muted-foreground">{none ? x.t('btf.detail.none') : x.t('btf.detail.trades', { count: r.stats.n })}</span>
            <span className={cn('text-right font-mono text-xs', none ? 'text-muted-foreground' : tone(r.stats.totalR))}>{none ? x.t('btf.detail.none') : x.total(r.stats.totalR)}</span>
          </div>
        );
      })}
    </div>
  );
}

const tfRows = (groups: BacktestGroup<'tf'>[]): Row[] =>
  TF_ORDER.map((tf) => {
    const g = groups.find((x) => x.tf === tf);
    return { id: tf, label: tf, stats: g?.stats ?? { ...EMPTY_STATS } };
  });
const EMPTY_STATS: BacktestGroup['stats'] = { n: 0, noR: 0, totalR: 0, avgR: 0, hitRate: 0, profitFactor: null, maxDrawdown: 0, months: [], positiveMonths: 0, score: 0, confidence: 'few' };

/** Görünüm „Pasta“ (BKT-35): kazanan işlemlerin formasyonlara dağılımı. Dilim seçimi yalnız bu görünümün durumudur; üstteki süzgeçleri değiştirmez. */
export function PieView({ rows, badges }: { rows: readonly HistoryRow[]; badges: { key: string; value: string }[] }) {
  const x = useBtText();
  const { t } = x;
  const [picked, setPicked] = useState<HistoryForm | null>(null);
  const slices = useMemo(() => pieSlices(rows), [rows]);
  const winsAll = slices.reduce((a, s) => a + s.wins, 0);
  // Seçim bu veride yoksa (süzgeç değişti) genel görünüme dönülür
  const selected = slices.find((s) => s.form === picked) ?? null;
  const formRows = useMemo(() => (selected ? rows.filter((r) => r.form === selected.form) : []), [rows, selected]);

  if (slices.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground" data-testid="bt-pie-empty">
        {t('btf.empty')}
      </div>
    );
  }

  const size = selected ? 190 : 280;
  const arcs = slices
    .filter((s) => s.wins > 0)
    .map((s, i, list) => {
      const before = list.slice(0, i).reduce((a, x) => a + x.share, 0);
      const ang = (before + s.share / 2) * 2 * Math.PI - Math.PI / 2;
      const inside = s.share >= INSIDE_MIN;
      const radius = inside ? 90 : 140;
      const lx = 120 + radius * Math.cos(ang);
      const ly = 120 + radius * Math.sin(ang);
      return { s, dash: `${(s.share * CIRC).toFixed(1)} ${CIRC.toFixed(1)}`, off: (-before * CIRC).toFixed(1), left: ((lx + 45) / 330) * size, top: ((ly + 45) / 330) * size, inside, cos: Math.cos(ang) };
    });
  const centre = selected ?? slices[0];
  const centreShare = centre.wins > 0 ? x.pct(centre.share) : null;

  const detail: ReactNode = selected ? (
    <div className="rounded-lg border border-border bg-card p-3.5" data-testid="bt-pie-detail">
      <div className="mb-3 font-semibold">{t('btf.detail.title', { name: x.form(selected.form) })}</div>
      <div className="grid gap-6 md:grid-cols-2">
        <Breakdown title={t('btf.detail.tf')} bar="hit" rows={tfRows(groupStats(formRows, ['tf']))} />
        <Breakdown title={t('btf.detail.symbol')} bar="hit" rows={sortGroups(groupStats(formRows, ['symbol']), 'totalR').map((g) => ({ id: g.symbol, label: g.symbol, stats: g.stats }))} />
      </div>
    </div>
  ) : (
    <div className="rounded-lg border border-border bg-card p-3.5" data-testid="bt-pie-general">
      <div className="mb-3 text-xs text-muted-foreground">{t('btf.general.title')}</div>
      <div className="grid gap-6 md:grid-cols-2">
        <Breakdown title={t('btf.detail.tf')} bar="total" rows={tfRows(groupStats(rows, ['tf']))} />
        <Breakdown title={t('btf.detail.symbol')} bar="total" rows={groupStats(rows, ['symbol']).map((g) => ({ id: g.symbol, label: g.symbol, stats: g.stats }))} />
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-3" data-testid="bt-pie">
      <div className="flex flex-wrap gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex basis-full flex-wrap items-center gap-1.5 border-b border-border pb-2.5" data-testid="bt-badges">
          <span className="mr-0.5 text-xs text-muted-foreground">{t('btf.badges.title')}</span>
          {badges.map((b) => (
            <span key={b.key} className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs" data-testid={`bt-badge-${b.key}`}>
              <span className="text-muted-foreground">{b.key}:</span> <b className="font-semibold">{b.value}</b>
            </span>
          ))}
        </div>
        <div className="relative shrink-0 self-start" style={{ width: size, height: size }} data-testid="bt-pie-chart" data-size={size}>
          <svg viewBox="-45 -45 330 330" width={size} height={size} role="img" aria-label={t('btf.pie.aria')}>
            <g transform="rotate(-90 120 120)">
              <circle cx="120" cy="120" r="90" fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="36" />
              {arcs.map((a) => (
                <circle key={a.s.form} cx="120" cy="120" r="90" fill="none" stroke={colorOf(a.s.form)} strokeWidth="36" strokeDasharray={a.dash} strokeDashoffset={a.off} opacity={selected && selected.form !== a.s.form ? 0.35 : 1} />
              ))}
            </g>
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            {centreShare ? (
              <>
                <div className={cn('font-bold', selected ? 'text-sm' : 'text-[22px]')} data-testid="bt-pie-centre-share">{centreShare}</div>
                <div className={cn('text-foreground/80', selected ? 'text-xs' : 'text-sm')}>{x.form(centre.form)}</div>
                {!selected && <div className="text-[11px] text-muted-foreground">{t('btf.pie.center', { count: winsAll })}</div>}
              </>
            ) : (
              <div className="text-sm text-muted-foreground">{t('btf.pie.noWins')}</div>
            )}
          </div>
          {!selected && arcs.map((a) => (
            <div
              key={a.s.form}
              className="pointer-events-none absolute whitespace-nowrap text-center text-[11px] leading-tight"
              style={{
                left: a.left,
                top: a.top,
                color: a.inside ? '#0f1115' : colorOf(a.s.form),
                transform: `translate(${labelShift(a.inside, a.cos)}, -50%)`,
              }}
              data-testid="bt-pie-label"
            >
              <div className="font-bold">{a.s.form}</div>
              <div>{x.pct(a.s.share)}</div>
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-[1_1_24rem]">
          <h2 className="mb-1 font-semibold">{t('btf.pie.title')}</h2>
          <p className="mb-2.5 text-xs text-muted-foreground">{t('btf.pie.help')}</p>
          <Button size="sm" variant={selected ? 'secondary' : 'primary'} hint={t('btf.pie.all.hint')} className="mb-2" aria-pressed={!selected} data-testid="bt-pie-all" onClick={() => setPicked(null)}>
            {t('btf.pie.all')}
          </Button>
          <div className="grid grid-cols-[1rem_minmax(0,1fr)_4.5rem_6rem_5rem] gap-2 px-2 pb-1.5 text-[11px] text-muted-foreground">
            <span />
            <span>{t('btf.pie.col.form')}</span>
            <span>{t('btf.pie.col.share')}</span>
            <span>{t('btf.pie.col.wins')}</span>
            <span>{t('btf.pie.col.hit')}</span>
          </div>
          {slices.map((s) => (
            <Tooltip key={s.form} content={t('btf.pie.row.hint', { name: x.form(s.form) })} className="block w-full">
              <button
                type="button"
                aria-pressed={selected?.form === s.form}
                data-testid={`bt-pie-row-${s.form}`}
                onClick={() => setPicked(s.form)}
                className={cn('grid w-full cursor-pointer grid-cols-[1rem_minmax(0,1fr)_4.5rem_6rem_5rem] items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', selected?.form === s.form && 'bg-accent')}
              >
                <span className="size-3 rounded-sm" style={{ background: colorOf(s.form) }} aria-hidden="true" />
                <b className="truncate font-semibold">{x.form(s.form)}</b>
                <span className="font-mono text-xs">{x.pct(s.share)}</span>
                <span className="font-mono text-xs text-muted-foreground">{s.wins} / {s.n}</span>
                <span className="font-mono text-xs">{x.pct(s.hitRate)}</span>
              </button>
            </Tooltip>
          ))}
        </div>
      </div>
      {detail}
    </div>
  );
}
