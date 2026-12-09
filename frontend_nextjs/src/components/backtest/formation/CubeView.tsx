'use client';

import { useMemo } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { cubeBarHeight, cubeMaxAbs, groupStats } from '@/lib/formation/backtestStats';
import { HISTORY_FORMS } from '@/lib/formation/history';
import type { HistoryRow } from '@/lib/formation/historyView';
import { cn } from '@/lib/utils';
import { CARD, EmptyCard, PICK } from './shared';
import { TF_ORDER, useBtText } from './btText';
import type { OpenTrade } from './useTradeWindow';

/** Hücrenin çubuklara ayrılan yüksekliği (px): h-11 (44) eksi dikey iç boşluk (8) */
const USABLE_PX = 36;

const barTone = (total: number): string => {
  if (total > 0) return 'bg-success';
  return total < 0 ? 'bg-danger' : 'bg-border';
};

/** Görünüm „Küp“ (BKT-36): formasyon × zaman dilimi hücresinde ürün başına bir çubuk, yükseklik toplam R */
export function CubeView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const groups = useMemo(() => groupStats(rows, ['form', 'tf', 'symbol']), [rows]);
  const symbols = useMemo(() => [...new Set(groups.map((g) => g.symbol))].sort((a, b) => a.localeCompare(b)), [groups]);
  const byKey = useMemo(() => new Map(groups.map((g) => [g.key, g])), [groups]);
  const maxAbs = useMemo(() => cubeMaxAbs(groups.map((g) => g.stats.totalR)), [groups]);
  const forms = HISTORY_FORMS.filter((f) => groups.some((g) => g.form === f));

  if (groups.length === 0) return <EmptyCard id="cube" />;
  const cols = 'grid-cols-[9rem_repeat(4,minmax(0,1fr))]';
  return (
    <div className={CARD} data-testid="bt-cube">
      <div className={`grid gap-2 ${cols}`}>
        <span />
        {TF_ORDER.map((tf) => <span key={tf} className="text-center font-mono text-muted-foreground">{tf}</span>)}
      </div>
      {forms.map((f) => (
        <div key={f} className={`mt-2 grid gap-2 ${cols}`} data-testid="bt-cube-row" data-form={f}>
          <b className="self-center truncate">{x.form(f)}</b>
          {TF_ORDER.map((tf) => {
            const name = `${x.form(f)} · ${tf}`;
            const inCell = groups.filter((g) => g.form === f && g.tf === tf).flatMap((g) => g.rows);
            // Düğmenin içindekiler ekran okuyucuda okunmaz: çubukların değerleri düğmenin adına eklenir
            const values = symbols.flatMap((s) => {
              const g = byKey.get(`${f}|${tf}|${s}`);
              return g ? [t('btf.cube.bar', { symbol: s, total: x.total(g.stats.totalR) })] : [];
            });
            const bars = symbols.map((s) => {
              const g = byKey.get(`${f}|${tf}|${s}`);
              const n = g?.stats.n ?? 0;
              const total = g?.stats.totalR ?? 0;
              return (
                <span
                  key={s}
                  role="img"
                  aria-label={g ? t('btf.cube.bar', { symbol: s, total: x.total(total) }) : t('btf.cube.bar.none', { symbol: s })}
                  className={barTone(total)}
                  style={{ width: 10, height: cubeBarHeight(total, n, maxAbs, USABLE_PX), borderRadius: 2 }}
                />
              );
            });
            const box = 'flex h-11 w-full items-end justify-center gap-1.5 rounded-lg bg-background p-1';
            return (
              <Tooltip key={tf} content={inCell.length > 0 ? x.opens(t('btf.cube.cell.hint', { name })) : t('btf.cube.cell.hint', { name })} className="block">
                {inCell.length > 0 ? (
                  <button type="button" onClick={() => onOpen(inCell)} aria-label={`${name}: ${values.join(', ')}`} className={cn(box, PICK)} data-testid="bt-cube-cell">{bars}</button>
                ) : (
                  <div className={box} data-testid="bt-cube-cell">{bars}</div>
                )}
              </Tooltip>
            );
          })}
        </div>
      ))}
      <div className="mt-2.5 flex flex-wrap gap-3.5 text-[11px] text-muted-foreground">
        <span>{t('btf.cube.order', { symbols: symbols.join(' · ') })}</span>
        <span className="text-success">{t('btf.cube.win')}</span>
        <span className="text-danger">{t('btf.cube.loss')}</span>
        <span>{t('btf.cube.height')}</span>
        <Tooltip content={t('btf.cube.scale.hint')}>
          <span data-testid="bt-cube-scale">{t('btf.cube.scale', { value: x.score(maxAbs) })}</span>
        </Tooltip>
      </div>
    </div>
  );
}
