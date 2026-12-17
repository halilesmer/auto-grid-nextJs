'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Check, ChevronDown, Loader2, Minus, X } from 'lucide-react';
import { base, chip, look, TF_LABEL, TF_ORDER, tfLabel } from '@/components/formation/FormationFavoritesBar';
import { trendSummaryText } from '@/components/chart-workspace/TrendSettingsPanel';
import { DropdownMenu, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Modal } from '@/components/ui/modal';
import { WindowGrip } from '@/components/ui/window-move';
import { Tooltip } from '@/components/ui/tooltip';
import { useFormationHistorySync } from '@/hooks/useFormationHistorySync';
import { useFormat, useT, type MessageKey } from '@/i18n';
import type { HistoryForm } from '@/lib/formation/history';
import { rulesDiffCount } from '@/lib/formation/rules';
import { enteredHistoryRows } from '@/lib/formation/enteredTrade';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import { closeOf, endedRows, slimRow, rulesOf, filterRows, formCounts, isOldRule, isStaleRow, liveRows, parseSettings, partialSymbols, resultKindOf, setKeyOf, tfCounts, type HistoryFilter, type HistoryRow, type HistorySettings, type ResultKind } from '@/lib/formation/historyView';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import { templateEqualTo } from '@/lib/formation/trendTemplates';
import { cn } from '@/lib/utils';
import type { ApiCursor, ApiSet } from '@/services/formationHistoryApi';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useFormationHistoryStore } from '@/store/useFormationHistoryStore';

const COLS = 'grid grid-cols-[5.5rem_minmax(0,1fr)_2.75rem_9.5rem_4.5rem] items-center gap-x-2 px-3.5';
const NO_ROWS: HistoryRow[] = [];
const NO_SETS: ApiSet[] = [];
const NO_CURSORS: ApiCursor[] = [];

/** Sonuç sözcüğü ve işareti: yalnız renk değil (✕ stop, ✓ hedefler, − başa baş) */
function ResultCell({ row, stale, exit = false }: { row: HistoryRow; stale: boolean; exit?: boolean }) {
  const t = useT();
  const format = useFormat();
  const kind: ResultKind = resultKindOf(row.status);
  // Vom Nutzer selbst beendet (Filter „Girdiklerim“): „çıktınız“ statt der Sonderart des Stands
  if (exit) {
    return (
      <span className="flex items-center gap-1 text-muted-foreground" data-testid="history-result" data-kind="exit">
        <Minus size={10} strokeWidth={3} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{t('entered.result.exit')}</span>
      </span>
    );
  }
  const tone = kind === 'stop' ? 'text-danger' : 'text-success';
  const Icon = { stop: X, breakeven: Minus, tp12: Check, tp123: Check, target: Check }[kind];
  return (
    <span className={cn('flex items-center gap-1', tone, stale && 'line-through')} data-testid="history-result" data-kind={kind}>
      <Icon size={10} strokeWidth={3} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{t(`formation.hist.result.${kind}` as MessageKey)}</span>
      {row.result_r !== null && <span className="font-mono tabular-nums">{format.number(row.result_r, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })}</span>}
    </span>
  );
}

const Badge = ({ count }: { count: number }) => (count === 0 ? null : <span className="ml-1 inline-block min-w-[14px] rounded-full bg-muted-foreground/20 px-1 text-center text-[10px] font-semibold leading-[14px] text-foreground/80">{count}</span>);

/** Ayar kümesi seçici (3.11): etiket, kayıt sayısı, tarih aralığı, değerler ipucunda; "henüz taranmadı" ve "taranıyor" durumları */
function HistorySetPicker({ sets, currentKey, selectedKey, scanning, onSelect }: { sets: readonly ApiSet[]; currentKey: string; selectedKey: string; scanning: boolean; onSelect: (key: string) => void }) {
  const t = useT();
  const format = useFormat();
  const templates = useAnalysisPrefsStore((s) => s.trendTemplates);
  const current = useAnalysisPrefsStore((s) => s.trend);
  const currentRules = useAnalysisPrefsStore((s) => s.formationRules);
  const day = (sec: number) => new Date(sec * 1000).toLocaleDateString(format.locale, { timeZone: 'UTC', day: 'numeric', month: 'short' });
  const options = useMemo(() => {
    const list = sets.map((s) => ({ key: s.set_key, set: s as ApiSet | null, settings: parseSettings(s.settings) }));
    if (!list.some((o) => o.key === currentKey)) list.unshift({ key: currentKey, set: null, settings: { trend: current, entryRule: entryRuleOn(), rules: currentRules } });
    return list;
  }, [sets, currentKey, current, currentRules]);
  const describe = (o: (typeof options)[number]) => {
    const settings = o.settings;
    const name = settings ? templateEqualTo(templates, settings.trend) : '';
    const label = name || t('formation.hist.set.custom');
    const diff = settings ? rulesDiffCount(rulesOf(settings)) : 0;
    // 1208-A8 P2: zwei Mengen mit gleichem Trend und verschiedenen Regeln tragen sonst dieselbe Beschriftung; der Hinweis der Zeile enthält diesen Text
    const rulesNote = diff > 0 ? t('formation.hist.set.rules', { count: diff }) : '';
    const summary = settings ? [trendSummaryText(settings.trend, t, format), rulesNote].filter(Boolean).join(' · ') : '';
    const range = o.set?.first_entry != null ? t('formation.hist.set.range', { from: day(o.set.first_entry), to: day(o.set.last_end ?? o.set.newest_scanned_to ?? o.set.first_entry) }) : '';
    const sub = o.set ? [t('formation.hist.set.records', { count: o.set.ended_count }), range].filter(Boolean).join(' · ') : t('formation.hist.set.none');
    return { label, name, summary, sub, rulesNote, isCurrent: o.key === currentKey };
  };
  const chosen = options.find((o) => o.key === selectedKey) ?? options[0];
  const d = describe(chosen);
  return (
    <div data-testid="history-set-picker">
      <DropdownMenu
        label={t('formation.hist.set.label')}
        hint={t('formation.hist.set.hint')}
        variant="outline"
        size="sm"
        align="left"
        className="w-full"
        panelClassName="w-full min-w-72"
        triggerProps={{ className: 'w-full justify-between border-primary/70 text-xs', 'data-testid': 'history-set-trigger' }}
        icon={
          <>
            <span className="min-w-0 truncate text-left">
              <span className="text-muted-foreground">{t('formation.hist.set.label')}</span> · <b className="font-semibold">{d.label}</b>
              {d.name && <span className="text-muted-foreground"> ({t('formation.hist.set.template')})</span>}
              {d.isCurrent && <span className="text-muted-foreground"> ({t('formation.hist.set.current')})</span>}
              {d.rulesNote && <span className="text-muted-foreground" data-testid="history-set-rules"> · {d.rulesNote}</span>}
              <span className="text-muted-foreground"> · {scanning ? t('formation.hist.set.scanning') : d.sub}</span>
            </span>
            <ChevronDown size={12} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          </>
        }
      >
        <div className="flex flex-col gap-0.5 p-1.5" data-testid="history-set-options">
          {options.map((o) => {
            const x = describe(o);
            return (
              <DropdownMenuItem key={o.key} hint={t('formation.hist.set.item.hint', { summary: x.summary || x.label })} data-testid="history-set-option" icon={<Check size={14} className={cn(o.key !== chosen.key && 'opacity-0')} aria-hidden="true" />} onSelect={() => onSelect(o.key)}>
                <span className="block truncate text-xs">
                  <b className="font-semibold">{x.label}</b>
                  {x.name && <span className="text-muted-foreground"> ({t('formation.hist.set.template')})</span>}
                  {x.isCurrent && <span className="text-muted-foreground"> · {t('formation.hist.set.current')}</span>}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground">{x.summary ? `${x.summary} · ` : ''}{x.sub}</span>
              </DropdownMenuItem>
            );
          })}
        </div>
      </DropdownMenu>
    </div>
  );
}

/**
 * Pencere „Geçmiş“ (1202-A3, 4. tahta, Seçenek B): Favoriler'deki düğme açar, Favoriler listesi değişmez. Taşınabilir pencere kalıbı (`Modal`, UI-32).
 * Kayıt worker'dan okunur; pencere açıkken yalnız taranmamış aralık taranır. Satıra tıklamak grafiği bitiş mumunun kapanışında açar (1202-A3.22).
 */
export function FormationHistoryWindow({ open, onClose, accountId, symbols, offsetSec, onPick }: {
  open: boolean;
  onClose: () => void;
  accountId: string | null;
  symbols: readonly string[];
  offsetSec: number | null;
  onPick: (row: HistoryRow, closeAt: number) => void;
}) {
  const t = useT();
  const format = useFormat();
  const trend = useAnalysisPrefsStore((s) => s.trend);
  const rules = useAnalysisPrefsStore((s) => s.formationRules);
  // 1211-A27.1: die heutige Menge trägt die heutigen Regeln; eine ältere Menge scannt mit ihren gespeicherten (`settings` unten)
  const current = useMemo<HistorySettings>(() => ({ trend, entryRule: entryRuleOn(), rules }), [trend, rules]);
  const currentKey = setKeyOf(current);
  const chosenKey = useFormationHistoryStore((s) => s.selectedKey) ?? currentKey;
  const select = useFormationHistoryStore((s) => s.select);
  const status = useFormationHistoryStore((s) => s.status);
  const progress = useFormationHistoryStore((s) => s.progress);
  const failed = useFormationHistoryStore((s) => s.failed);
  const cache = useFormationHistoryStore((s) => (accountId ? s.caches[accountId] : undefined));
  const sets = cache?.sets ?? NO_SETS;
  // Seçilen kümenin saklı ayarları taramaya girer; şimdiki ayar değişmez (1202-A3.6.4.2)
  const settings = useMemo<HistorySettings>(() => (chosenKey === currentKey ? current : (parseSettings(sets.find((x) => x.set_key === chosenKey)?.settings) ?? current)), [chosenKey, currentKey, current, sets]);
  useFormationHistorySync({ active: open, accountId, symbols, settings, offsetSec });

  const copy = cache?.byKey[chosenKey];
  const all = copy?.rows ?? NO_ROWS;
  // Filter „Girdiklerim“ (FRM-77, 1216-A9.13 = A): die Quelle sind die Kennzeichen selbst (`scope=all`), nicht die Zeilen der Aufzeichnung
  const [enteredOnly, setEnteredOnly] = useState(false);
  const marks = useEnteredTradesStore((s) => s.all);
  useEffect(() => {
    if (open) void useEnteredTradesStore.getState().loadAll();
  }, [open]);
  const enteredRows = useMemo(() => enteredHistoryRows(marks ?? []), [marks]);
  const exitKeys = useMemo(() => new Set(enteredRows.filter((e) => e.exit).map((e) => e.mark.key)), [enteredRows]);
  const ended = useMemo(() => (enteredOnly ? enteredRows.map((e) => slimRow(e.mark.trade!)) : endedRows(all)), [enteredOnly, enteredRows, all]);
  const [filter, setFilter] = useState<HistoryFilter>({ tf: 'ALL', form: null });
  // 1214-A2.2.2: bayat satırlar (yeni kuralın açmadığı eski işlemler) tabloda soluk görünür ama hiçbir sayıya girmez
  const cursors = copy?.cursors ?? NO_CURSORS;
  const live = useMemo(() => (enteredOnly ? ended : liveRows(ended, cursors)), [enteredOnly, ended, cursors]);
  const forms = formCounts(live, filter.tf);
  // Seçili formasyon bu zaman diliminde kayıt taşımıyorsa süzgeç düşer
  const form = filter.form && forms.some((f) => f.form === filter.form) ? filter.form : null;
  const rows = useMemo(() => filterRows(ended, { tf: filter.tf, form }), [ended, filter.tf, form]);
  const counts = tfCounts(live, form);
  const scanning = status === 'scanning' || status === 'loading';
  const updatedAt = sets.find((x) => x.set_key === chosenKey)?.last_used_at ?? copy?.fetchedAt ?? null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = updatedAt === null ? null : Math.max(0, Math.round((nowMs - updatedAt) / 60000));
  const partial = copy ? partialSymbols(copy.cursors) : 0;
  const day = (sec: number) => new Date(sec * 1000).toLocaleDateString(format.locale, { timeZone: 'UTC', day: 'numeric', month: 'short' });

  let emptyNode: ReactNode = null;
  if (enteredOnly) {
    if (rows.length === 0) emptyNode = <p className="px-3.5 py-3 text-xs text-muted-foreground" data-testid="history-empty">{t(ended.length === 0 ? 'formation.hist.entered.empty' : 'formation.hist.empty.filter')}</p>;
  } else if (symbols.length === 0 && ended.length === 0) {
    emptyNode = <p className="px-3.5 py-3 text-xs text-muted-foreground" data-testid="history-empty-favorites">{t('formation.hist.noFavorites')}</p>;
  } else if (rows.length === 0 && status === 'unreachable' && !copy) {
    emptyNode = <p className="flex items-center gap-1.5 px-3.5 py-3 text-xs text-danger" role="alert" data-testid="history-error"><AlertTriangle size={12} aria-hidden="true" />{t('formation.hist.unreachable.none')}</p>;
  } else if (rows.length === 0 && scanning && ended.length === 0) {
    emptyNode = <p className="flex items-center gap-1.5 px-3.5 py-3 text-xs text-muted-foreground" data-testid="history-loading"><Loader2 size={12} className="animate-spin" aria-hidden="true" />{progress ? t('formation.hist.progress', progress) : t('formation.hist.set.scanning')}</p>;
  } else if (rows.length === 0) {
    emptyNode = <p className="px-3.5 py-3 text-xs text-muted-foreground" data-testid="history-empty">{t(ended.length === 0 ? 'formation.hist.empty' : 'formation.hist.empty.filter')}</p>;
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      windowId="formation-history"
      label={t('formation.hist.title')}
      chrome={false}
      className="max-w-[620px] p-0"
    >
      <div data-testid="formation-history" data-status={status}>
        <div data-window-header className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
          <WindowGrip className="-ml-2" />
          <h3 className="flex-1 text-[13px] font-semibold">{t('formation.hist.title')} <span className="font-normal text-muted-foreground">· {t('formation.hist.subtitle')}</span></h3>
          <Tooltip content={t('ui.close.hint')}>
            <button type="button" onClick={onClose} aria-label={t('ui.close')} data-testid="history-close" className="rounded-md p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground">
              <X className="size-4" />
            </button>
          </Tooltip>
        </div>
        <div className="h-3" />
        <div className="flex flex-col gap-2 px-3.5 pb-3">
          <HistorySetPicker sets={sets} currentKey={currentKey} selectedKey={chosenKey} scanning={status === 'scanning'} onSelect={(key) => select(key === currentKey ? null : key)} />
          <div className="flex flex-wrap gap-1.5" data-testid="history-filters">
            <div role="group" aria-label={t('formation.tf.label')} className="flex h-7 max-w-full items-stretch overflow-x-auto rounded-lg border border-border bg-card [&>span+span]:border-l [&>span+span]:border-border" data-testid="history-timeframes">
              {TF_ORDER.map((x) => {
                const n = counts[x];
                const label = tfLabel(t, x);
                return (
                  <Tooltip key={x} content={x === 'ALL' ? t('formation.hist.tf.all.hint', { count: n }) : t('formation.hist.tf.hint', { tf: label, count: n })} role="presentation">
                    <button type="button" aria-pressed={x === filter.tf} data-testid={`history-tf-${x}`} onClick={() => setFilter({ ...filter, tf: x })} className={cn(base, 'px-2', look(x === filter.tf))}>
                      {label}
                      <Badge count={n} />
                    </button>
                  </Tooltip>
                );
              })}
            </div>
            <Tooltip content={t('formation.hist.filter.entered.hint')} role="presentation">
              <button type="button" aria-pressed={enteredOnly} data-testid="history-filter-entered" onClick={() => setEnteredOnly((v) => !v)} className={chip(enteredOnly)}>
                {t('formation.hist.filter.entered')}
                <Badge count={enteredRows.length} />
              </button>
            </Tooltip>
            {forms.map(({ form: f, count }) => {
              const name = t(`formation.form.${f}` as MessageKey);
              return (
                <Tooltip key={f} content={t('formation.hist.form.hint', { form: name, count })} role="presentation">
                  <button type="button" aria-pressed={f === form} data-testid={`history-form-${f}`} onClick={() => setFilter({ ...filter, form: f === form ? null : (f as HistoryForm) })} className={chip(f === form)}>
                    {name}
                    <Badge count={count} />
                  </button>
                </Tooltip>
              );
            })}
          </div>
        </div>
        <div className={cn(COLS, 'border-t border-border py-1.5 text-[10px] text-muted-foreground')} data-testid="history-head">
          <span>{t('formation.hist.col.symbol')}</span>
          <span>{t('formation.hist.col.form')}</span>
          <span>{t('formation.hist.col.tf')}</span>
          <span>{t('formation.hist.col.result')}</span>
          <span className="text-right">{t('formation.hist.col.end')}</span>
        </div>
        <div className="max-h-[42vh] min-h-12 overflow-y-auto overscroll-contain" data-testid="history-table">
          {emptyNode ?? (
            rows.map((r) => {
              const name = t(`formation.form.${r.form}` as MessageKey);
              const label = TF_LABEL[r.tf];
              const stale = !enteredOnly && isStaleRow(r, cursors);
              return (
                <Tooltip key={r.key} content={stale ? `${t('formation.hist.row.hint', { symbol: r.symbol, form: name, tf: label })}\n${t('formation.hist.stale.hint')}` : t('formation.hist.row.hint', { symbol: r.symbol, form: name, tf: label })} role="presentation" className="block w-full">
                  <button type="button" data-testid="history-row" data-key={r.key} onClick={() => onPick(r, closeOf(r))} className={cn(COLS, 'w-full cursor-pointer border-t border-border/60 py-2 text-left text-[11px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', stale && 'opacity-45')} data-stale={stale ? 'true' : undefined}>
                    <b className="truncate font-mono font-semibold">{r.symbol}</b>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate">{name} · {t(`formation.side.${r.side}` as MessageKey)}</span>
                      {stale && <span className="inline-flex h-4 self-start items-center rounded-full border border-border bg-muted px-1.5 text-[9.5px] font-semibold text-muted-foreground" data-testid="history-stale">{t('formation.hist.stale')}</span>}
                      {isOldRule(r) && !stale && <span className="inline-flex h-4 self-start items-center rounded-full border border-warning/40 bg-warning/10 px-1.5 text-[9.5px] font-semibold text-warning" data-testid="history-old-rule">{t('formation.hist.old')}</span>}
                    </span>
                    <span>{label}</span>
                    <ResultCell row={r} stale={stale} exit={exitKeys.has(r.key)} />
                    <span className="text-right font-mono tabular-nums text-muted-foreground">{r.end_time === null ? '' : day(r.end_time)}</span>
                  </button>
                </Tooltip>
              );
            })
          )}
        </div>
        <div className="flex flex-col gap-1 border-t border-border px-3.5 py-2 text-[10px] text-muted-foreground" data-testid="history-footer">
          {status === 'unreachable' && copy && <p className="flex items-center gap-1.5 text-warning" role="alert" data-testid="history-unreachable"><AlertTriangle size={11} aria-hidden="true" />{t('formation.hist.unreachable')}</p>}
          {progress && <p className="flex items-center gap-1" role="status" data-testid="history-progress"><Loader2 size={11} className="animate-spin" aria-hidden="true" />{t('formation.hist.progress', progress)}</p>}
          {failed.length > 0 && <p className="text-warning" data-testid="history-failed">{t('formation.hist.failed', { count: failed.length })}</p>}
          <p className="flex flex-wrap items-center gap-x-1.5" data-testid="history-updated">
            {minutes !== null && <span>{t('formation.hist.updated', { minutes })}</span>}
            {partial > 0 && <span className="text-warning" data-testid="history-partial">{minutes !== null && '· '}{t('formation.hist.partial', { count: partial })}</span>}
          </p>
        </div>
      </div>
    </Modal>
  );
}

