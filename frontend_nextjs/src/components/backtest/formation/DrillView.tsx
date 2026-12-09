'use client';

import { useMemo, useState } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { groupStats, type BacktestGroup } from '@/lib/formation/backtestStats';
import type { HistoryRow } from '@/lib/formation/historyView';
import type { ContextTimeframe } from '@/lib/formation/params';
import { cn } from '@/lib/utils';
import { tone, useBtText } from './btText';
import { CARD, EmptyCard, PICK } from './shared';
import type { OpenTrade } from './useTradeWindow';

interface Item {
  id: string;
  label: string;
  stats: BacktestGroup['stats'];
  hint: string;
}

function Column({ title, items, selected, onPick, testId, note }: { title: string; items: Item[]; selected?: string | null; onPick: (id: string) => void; testId: string; note?: string }) {
  const max = Math.max(...items.map((i) => Math.abs(i.stats.totalR)), 0.0001);
  const x = useBtText();
  return (
    <div className={CARD} data-testid={testId}>
      <div className="mb-2 font-bold">{title}</div>
      {items.map((i) => {
        const body = (
          <>
            <b className="truncate text-left">{i.label}</b>
            <div className="h-2 rounded bg-muted" aria-hidden="true">
              <div className={cn('h-2 rounded', i.stats.totalR < 0 ? 'bg-danger' : 'bg-success')} style={{ width: `${Math.max(3, (Math.abs(i.stats.totalR) / max) * 100)}%` }} />
            </div>
            <span className={cn('text-right font-mono text-xs', tone(i.stats.totalR))}>{x.total(i.stats.totalR)}</span>
          </>
        );
        const row = 'grid w-full grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-md px-2.5 py-2 text-sm';
        // Üçüncü sütunun satırları seçim değil pencere açar: `aria-pressed` taşımaz
        return (
          <Tooltip key={i.id} content={i.hint} className="block w-full">
            <button type="button" aria-pressed={selected === undefined ? undefined : selected === i.id} data-testid={selected === undefined ? 'bt-drill-row' : `bt-drill-${testId}-${i.id}`} data-id={i.id} onClick={() => onPick(i.id)} className={cn(row, PICK, selected === i.id && 'bg-accent')}>
              {body}
            </button>
          </Tooltip>
        );
      })}
      {note && <p className="mt-2 text-xs text-muted-foreground" data-testid="bt-drill-note">{note}</p>}
    </div>
  );
}

/** Görünüm „Daralt“ (BKT-36): formasyon → zaman dilimi → ürün. Seçim yalnız bu görünümün durumudur; üstteki süzgeçler değişmez. */
export function DrillView({ rows, onOpen }: { rows: readonly HistoryRow[]; onOpen: OpenTrade }) {
  const x = useBtText();
  const { t } = x;
  const [pickedForm, setForm] = useState<string | null>(null);
  const [pickedTf, setTf] = useState<ContextTimeframe | null>(null);
  const forms = useMemo(() => groupStats(rows, ['form']), [rows]);
  // Seçim bu veride yoksa (süzgeç değişti) en sağlam formasyona dönülür
  const form = forms.find((g) => g.form === pickedForm)?.form ?? forms[0]?.form ?? null;
  const ofForm = useMemo(() => rows.filter((r) => r.form === form), [rows, form]);
  const tfs = useMemo(() => groupStats(ofForm, ['tf']), [ofForm]);
  const tf = tfs.find((g) => g.tf === pickedTf)?.tf ?? null;
  const symbols = useMemo(() => groupStats(tf ? ofForm.filter((r) => r.tf === tf) : ofForm, ['symbol']), [ofForm, tf]);

  if (!form) return <EmptyCard id="drill" />;
  const formName = x.form(form);
  return (
    <div className="grid gap-3 md:grid-cols-3" data-testid="bt-drill">
      <Column
        testId="form"
        title={t('btf.drill.step1')}
        selected={form}
        onPick={(id) => { setForm(id); setTf(null); }}
        items={forms.map((g) => ({ id: g.form, label: x.form(g.form), stats: g.stats, hint: t('btf.drill.form.hint', { name: x.form(g.form) }) }))}
      />
      <Column
        testId="tf"
        title={t('btf.drill.step2', { form: formName })}
        selected={tf}
        onPick={(id) => setTf(id as ContextTimeframe)}
        items={tfs.map((g) => ({ id: g.tf, label: g.tf, stats: g.stats, hint: t('btf.drill.tf.hint', { tf: g.tf }) }))}
      />
      <Column
        testId="symbol"
        title={t('btf.drill.step3', { form: formName, tf: tf ?? t('btf.drill.allTf') })}
        note={t('btf.drill.open.note')}
        onPick={(id) => onOpen(ofForm.filter((r) => r.symbol === id && (!tf || r.tf === tf)))}
        items={symbols.map((g) => ({ id: g.symbol, label: g.symbol, stats: g.stats, hint: x.opens(t('btf.drill.symbol.hint', { symbol: g.symbol, name: tf ? `${formName} · ${tf}` : formName })) }))}
      />
    </div>
  );
}
