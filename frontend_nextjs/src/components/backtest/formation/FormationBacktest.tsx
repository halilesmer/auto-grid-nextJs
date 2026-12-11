'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountDropdown } from '@/components/account/components';
import { useAccounts } from '@/components/account/hooks';
import { BrokerClockNotice } from '@/components/analysis/BrokerClockNotice';
import { DateRangePicker, rangeLabel, resolveRange } from '@/components/analysis/DateRangePicker';
import { Alert } from '@/components/ui/alert';
import AnimatedTabs from '@/components/ui/animated-tabs';
import { InputField } from '@/components/ui/InputField';
import { TradeChartWindow } from '@/components/backtest/TradeChartWindow';
import { useAnalysisParams } from '@/hooks/useAnalysisParams';
import { useBrokerClock } from '@/hooks/useBrokerClock';
import { useFavorites } from '@/hooks/useFavorites';
import { useFormationHistorySync } from '@/hooks/useFormationHistorySync';
import type { MessageKey } from '@/i18n';
import { filterBacktestRows, optionCount, savedSymbols, tradedCount, type BtFilter, type SymbolSel } from '@/lib/formation/backtestFilter';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import { HISTORY_FORMS, type HistoryForm, type HistoryRecord } from '@/lib/formation/history';
import { endedRows, setKeyOf, slimRow, type HistoryRow, type HistorySettings } from '@/lib/formation/historyView';
import { TREND_RULES, type ContextTimeframe, type TrendRule } from '@/lib/formation/params';
import { brokerNow, brokerToday, DAY_SEC, dayStart, rangeBounds } from '@/lib/serverTime';
import { formationHistoryApi, type ApiCursor } from '@/services/formationHistoryApi';
import { selectAccount, useAccountStore } from '@/store';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useBacktestFormationStore } from '@/store/useBacktestFormationStore';
import { useFormationHistoryStore } from '@/store/useFormationHistoryStore';
import { BackwardStrip } from './BackwardStrip';
import { CompareView } from './CompareView';
import { ConsistencyView } from './ConsistencyView';
import { CubeView } from './CubeView';
import { CurvesView } from './CurvesView';
import { DrillView } from './DrillView';
import { FindingsView } from './FindingsView';
import { HeatView } from './HeatView';
import { PieView } from './PieView';
import { PodiumView } from './PodiumView';
import { RankView } from './RankView';
import { ScatterView } from './ScatterView';
import { SymbolFilter } from './SymbolFilter';
import { TF_ORDER, useBtText } from './btText';
import { useTradeWindow } from './useTradeWindow';

const VIEWS = ['pie', 'findings', 'heat', 'rank', 'podium', 'cube', 'scatter', 'drill', 'curves', 'cons', 'cmp'] as const;
type View = (typeof VIEWS)[number];
const NO_ROWS: HistoryRow[] = [];
const NO_RECENT: string[] = [];
const NO_CURSORS: ApiCursor[] = [];
/** Geriye taramada görünümler en sık bu aralıkla (ms) yeni satırları okur; son okuma her zaman yapılır */
const RELOAD_MS = 3000;
const select = 'w-full min-w-0 rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground';

/**
 * Reiter „Formation“ der Seite /backtest (1208-B1 Schritt 3 und 5, BKT-35/36): Filterkarte und 11 Ansichten (Pie, Findings und die 9 weiteren). Die Suche läuft im Browser
 * (`useFormationHistorySync`, der Worker speichert nur); die Auswahl der Menge ist eigener Zustand, `useFormationHistoryStore.selectedKey` bleibt unberührt.
 */
export function FormationBacktest() {
  const { t, form: formName } = useBtText();
  const { accountId: urlAccount, adoptAccount, setAccount, range, setRange } = useAnalysisParams();
  const accounts = useAccountStore((s) => s.accounts);
  const selected = useAccountStore((s) => s.selectedAccount);
  const activeAccount = useAccountStore((s) => s.activeAccount);
  const { fetchAccounts } = useAccounts();
  const accountId = urlAccount ?? selected;
  const accountKnown = accounts.some((a) => String(a.id) === accountId);

  useEffect(() => {
    if (useAccountStore.getState().accounts.length === 0) fetchAccounts();
  }, [fetchAccounts]);
  // Wie auf dem Grid-Reiter: die Adresse wählt das Konto global; ohne ?account= wird das gewählte Konto übernommen
  useEffect(() => {
    if (urlAccount) {
      if (accountKnown && urlAccount !== useAccountStore.getState().selectedAccount) selectAccount(urlAccount);
    } else if (selected) {
      adoptAccount(selected);
    }
  }, [urlAccount, selected, accountKnown, adoptAccount]);

  const clock = useBrokerClock(accountKnown ? accountId : null);
  const offsetSec = clock.clock?.reliable ? clock.clock.offset_sec : null;
  const clockReady = clock.clock !== null || clock.error !== null;
  const today = brokerToday(offsetSec ?? 0);
  const bounds = rangeBounds(resolveRange(range, today));
  const to = bounds.to ?? dayStart(today) + DAY_SEC;

  // Trendregel: die Menge ist die Chart-Einstellung mit dieser Regel; eine nie gesuchte Menge wird von der Suche angelegt
  const chartTrend = useAnalysisPrefsStore((s) => s.trend);
  const [rule, setRule] = useState<TrendRule | null>(null);
  const activeRule = rule ?? chartTrend.rule;
  const formationRules = useAnalysisPrefsStore((s) => s.formationRules);
  const settings = useMemo<HistorySettings>(() => ({ trend: { ...chartTrend, rule: activeRule }, entryRule: entryRuleOn(), rules: formationRules }), [chartTrend, activeRule, formationRules]);
  const setKey = setKeyOf(settings);

  const [symbolSel, setSymbolSel] = useState<SymbolSel>({ kind: 'fav' });
  const [form, setForm] = useState<HistoryForm | null>(null);
  const [tf, setTf] = useState<ContextTimeframe | null>(null);
  const [view, setView] = useState<View>('pie');

  const favorites = useFavorites(accountKnown ? accountId : null);
  const favSet = useMemo(() => new Set(favorites.symbols.map((s) => s.toUpperCase())), [favorites.symbols]);
  const recent = useBacktestFormationStore((s) => (accountId ? s.recent[accountId] : undefined)) ?? NO_RECENT;

  const cache = useFormationHistoryStore((s) => (accountId ? s.caches[accountId] : undefined));
  const copy = cache?.byKey[setKey];
  const status = useFormationHistoryStore((s) => s.status);
  const progress = useFormationHistoryStore((s) => s.progress);
  const failed = useFormationHistoryStore((s) => s.failed);

  // Die Kopie im Browser ist auf 1500 Zeilen gekürzt; für den Backtest wird die ganze Menge vom Worker gelesen, sobald eine Suche endet
  const [full, setFull] = useState<{ key: string; rows: HistoryRow[]; records: Map<string, HistoryRecord> } | null>(null);
  const fullKey = `${accountId}|${setKey}`;
  const fullAbort = useRef<AbortController | null>(null);
  const loadFull = useCallback(() => {
    if (!accountKnown || !accountId) return;
    fullAbort.current?.abort();
    const controller = new AbortController();
    fullAbort.current = controller;
    formationHistoryApi
      .trades(accountId, setKey, controller.signal)
      .then((got) => setFull({ key: `${accountId}|${setKey}`, rows: got.trades.map(slimRow), records: new Map(got.trades.map((x) => [x.key, x])) }))
      .catch(() => undefined);
  }, [accountKnown, accountId, setKey]);
  useEffect(() => {
    if (status !== 'ready') return;
    loadFull();
    return () => fullAbort.current?.abort();
  }, [status, loadFull]);
  // Geriye tarama her parçayı yazar (2b): görünümler yeni satırları alır; art arda gelenler RELOAD_MS ile seyreltilir, sonuncusu mutlaka okunur
  const lastLoad = useRef(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onWritten = useCallback(() => {
    const wait = RELOAD_MS - (Date.now() - lastLoad.current);
    if (wait <= 0) {
      lastLoad.current = Date.now();
      loadFull();
    } else if (reloadTimer.current === undefined) {
      reloadTimer.current = setTimeout(() => {
        reloadTimer.current = undefined;
        lastLoad.current = Date.now();
        loadFull();
      }, wait);
    }
  }, [loadFull]);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);

  const allRows = useMemo(() => endedRows(full?.key === fullKey ? full.rows : (copy?.rows ?? NO_ROWS)), [full, fullKey, copy]);
  const saved = useMemo(() => savedSymbols(allRows, copy?.cursors ?? []), [allRows, copy]);

  const trade = useTradeWindow({ accountId: accountKnown ? accountId : null, setKey, records: full?.key === fullKey ? full.records : null });

  const symbolsToScan = useMemo(() => {
    if (symbolSel.kind === 'fav') return favorites.symbols;
    if (symbolSel.kind === 'one') return [symbolSel.symbol];
    return saved;
  }, [symbolSel, favorites.symbols, saved]);
  useFormationHistorySync({ active: accountKnown && clockReady, accountId: accountKnown ? accountId : null, symbols: symbolsToScan, settings, offsetSec });

  const filter: BtFilter = { symbol: symbolSel, form, tf, from: bounds.from, to };
  const rows = useMemo(() => filterBacktestRows(allRows, filter, favSet), [allRows, symbolSel, form, tf, bounds.from, to, favSet]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (dim: 'symbol' | 'form' | 'tf', value: string) => optionCount(allRows, filter, favSet, dim, value);
  const cursorSymbols = useMemo(() => new Set((copy?.cursors ?? []).map((c) => c.symbol.toUpperCase())), [copy]);

  const symbolLabel = { fav: t('btf.symbol.fav'), all: t('btf.symbol.all', { count: saved.length }), one: symbolSel.kind === 'one' ? symbolSel.symbol : '' }[symbolSel.kind];
  const symbolBadge = { fav: t('btf.symbol.fav'), all: t('btf.tf.all'), one: symbolSel.kind === 'one' ? symbolSel.symbol : '' }[symbolSel.kind];
  const badges = [
    { key: t('btf.rule'), value: t(`cw.trend.rule.${activeRule}` as MessageKey) },
    { key: t('btf.symbol'), value: symbolBadge },
    { key: t('btf.form'), value: form ? formName(form) : t('btf.tf.all') },
    { key: t('btf.tf'), value: tf ?? t('btf.tf.all') },
    { key: t('btf.badges.date'), value: rangeLabel(range, today, t) },
  ];

  if (!accountKnown || !accountId) {
    return (
      <div className="flex flex-col gap-3" data-testid="bt-formation-body">
        <AccountDropdown accounts={accounts} selectedAccount={accountId} activeAccount={activeAccount} onSelect={(id) => id !== accountId && setAccount(id)} />
        <Alert tone="info" title={t('btf.noAccount')} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="bt-formation-body">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-3" data-testid="bt-filters">
        <AccountDropdown accounts={accounts} selectedAccount={accountId} activeAccount={activeAccount} onSelect={(id) => id !== accountId && setAccount(id)} />
        <div className="w-56">
          <InputField label={t('btf.rule')} hint={t('btf.rule.hint')}>
            <select aria-label={t('btf.rule')} data-testid="bt-rule" className={select} value={activeRule} onChange={(e) => setRule(e.target.value as TrendRule)}>
              {TREND_RULES.map((r) => <option key={r} value={r}>{t(`cw.trend.rule.${r}` as MessageKey)}</option>)}
            </select>
          </InputField>
        </div>
        <div className="w-44">
          <SymbolFilter
            accountId={accountId}
            selection={symbolSel}
            label={symbolLabel}
            savedCount={saved.length}
            recent={recent.map((symbol) => ({ symbol, count: count('symbol', symbol), scanned: count('symbol', symbol) > 0 || cursorSymbols.has(symbol.toUpperCase()) }))}
            onPick={setSymbolSel}
            onAdd={(symbol) => {
              useBacktestFormationStore.getState().add(accountId, symbol);
              setSymbolSel({ kind: 'one', symbol });
            }}
            onRemove={(symbol) => {
              useBacktestFormationStore.getState().remove(accountId, symbol);
              if (symbolSel.kind === 'one' && symbolSel.symbol.toUpperCase() === symbol.toUpperCase()) setSymbolSel({ kind: 'fav' });
            }}
          />
        </div>
        <div className="w-52">
          <InputField label={t('btf.form')} hint={t('btf.form.hint')}>
            <select aria-label={t('btf.form')} data-testid="bt-form" className={select} value={form ?? ''} onChange={(e) => setForm((e.target.value || null) as HistoryForm | null)}>
              <option value="">{t('btf.form.all', { count: tradedCount(filterBacktestRows(allRows, filter, favSet, 'form')) })}</option>
              {HISTORY_FORMS.map((f) => <option key={f} value={f}>{t('btf.form.option', { name: formName(f), count: count('form', f) })}</option>)}
            </select>
          </InputField>
        </div>
        <div className="w-40">
          <InputField label={t('btf.tf')} hint={t('btf.tf.hint')}>
            <select aria-label={t('btf.tf')} data-testid="bt-tf" className={select} value={tf ?? ''} onChange={(e) => setTf((e.target.value || null) as ContextTimeframe | null)}>
              <option value="">{t('btf.tf.all')}</option>
              {TF_ORDER.map((x) => <option key={x} value={x}>{t('btf.tf.option', { tf: x, count: count('tf', x) })}</option>)}
            </select>
          </InputField>
        </div>
        <DateRangePicker value={range} today={today} onChange={setRange} focusFrom />
      </div>
      <BrokerClockNotice state={clock} />
      {status === 'scanning' && progress && (
        <p className="text-xs text-muted-foreground" role="status" data-testid="bt-scan-progress">{t('btf.scan.running', { done: progress.done, total: progress.total })}</p>
      )}
      {trade.failed === 'unreachable' && status !== 'unreachable' && <Alert tone="warning" title={t('btf.scan.unreachable')} />}
      {trade.failed === 'missing' && <Alert tone="warning" title={t('btf.trade.missing')} />}
      {status === 'unreachable' && <Alert tone="warning" title={t('btf.scan.unreachable')} />}
      {failed.length > 0 && <Alert tone="warning" title={t('btf.scan.failed', { symbols: failed.join(', ') })} />}
      <BackwardStrip
        accountId={accountId}
        symbols={symbolsToScan}
        settings={settings}
        setKey={setKey}
        cursors={copy?.cursors ?? NO_CURSORS}
        ready={status === 'ready'}
        rangeFrom={bounds.from}
        now={Math.floor(brokerNow(offsetSec ?? 0) / 900) * 900}
        offsetSec={offsetSec}
        auto={symbolSel.kind === 'one'}
        tradeCount={rows.length}
        onWritten={onWritten}
      />
      <AnimatedTabs
        tabs={VIEWS.map((id) => ({ id, label: t(`btf.view.${id}` as MessageKey), hint: t(`btf.view.${id}.hint` as MessageKey) }))}
        activeTab={view}
        onChange={(id) => setView(id as View)}
        layoutId="bt-formation-views"
        variant="segment"
      />
      {view === 'pie' && <PieView rows={rows} badges={badges} />}
      {view === 'findings' && <FindingsView rows={rows} onOpen={trade.open} />}
      {view === 'heat' && <HeatView rows={rows} onOpen={trade.open} />}
      {view === 'rank' && <RankView rows={rows} onOpen={trade.open} />}
      {view === 'podium' && <PodiumView rows={rows} onOpen={trade.open} />}
      {view === 'cube' && <CubeView rows={rows} onOpen={trade.open} />}
      {view === 'scatter' && <ScatterView rows={rows} onOpen={trade.open} />}
      {view === 'drill' && <DrillView rows={rows} onOpen={trade.open} />}
      {view === 'curves' && <CurvesView rows={rows} />}
      {view === 'cons' && <ConsistencyView rows={rows} />}
      {view === 'cmp' && <CompareView rows={rows} onOpen={trade.open} />}
      <TradeChartWindow record={trade.record} accountId={accountId} onClose={trade.close} />
    </div>
  );
}
