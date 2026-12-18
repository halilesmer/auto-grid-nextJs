'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountDropdown } from '@/components/account/components';
import { AccountPicker } from '@/components/account/AccountPicker';
import { useAccounts } from '@/components/account/hooks';
import { DateRangePicker, rangeLabel, resolveRange } from '@/components/analysis/DateRangePicker';
import { Alert } from '@/components/ui/alert';
import AnimatedTabs from '@/components/ui/animated-tabs';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/InputField';
import { TradeChartWindow } from '@/components/backtest/TradeChartWindow';
import { DEFAULT_RANGE, useAnalysisParams, type RangeSelection } from '@/hooks/useAnalysisParams';
import { useBrokerClock } from '@/hooks/useBrokerClock';
import { useFavorites } from '@/hooks/useFavorites';
import { readHistorySet } from '@/hooks/useFormationHistorySync';
import type { MessageKey } from '@/i18n';
import { filterBacktestRows, optionCount, savedSymbols, tradedCount, type BtFilter, type SymbolSel } from '@/lib/formation/backtestFilter';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import { HISTORY_FORMS, type HistoryForm, type HistoryRecord } from '@/lib/formation/history';
import { endedRows, liveRows, setKeyOf, slimRow, type HistoryRow, type HistorySettings } from '@/lib/formation/historyView';
import { TREND_RULES, type ContextTimeframe, type TrendRule } from '@/lib/formation/params';
import { brokerNow, brokerToday, DAY_SEC, dayStart, rangeBounds } from '@/lib/serverTime';
import type { ApiCursor } from '@/services/formationHistoryApi';
import { selectAccount, useAccountStore } from '@/store';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useBacktestFiltersStore } from '@/store/useBacktestFiltersStore';
import { useBacktestFormationStore } from '@/store/useBacktestFormationStore';
import { useFormationHistoryStore } from '@/store/useFormationHistoryStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';
import { BackwardStrip, type ScanRequest } from './BackwardStrip';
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
const FAVORITES: SymbolSel = { kind: 'fav' };
/** Süzgeç değerleri (1213-A1.2.1): taslak da uygulanan da bu biçimde */
interface Filters {
  rule: TrendRule;
  symbol: SymbolSel;
  form: HistoryForm | null;
  tf: ContextTimeframe | null;
  range: RangeSelection;
}
/** Aralığın karşılaştırılabilir hâli: adresten okunan ve takvimin verdiği nesne aynı sayılır */
const rangeId = (r: RangeSelection): string => ('preset' in r ? r.preset : [r.custom.from, r.custom.to, r.custom.fromTime ?? '', r.custom.toTime ?? ''].join('|'));
/** Geriye taramada görünümler en sık bu aralıkla (ms) yeni satırları okur; son okuma her zaman yapılır */
const RELOAD_MS = 3000;
const select = 'w-full min-w-0 rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground';

/**
 * Reiter „Formation“ der Seite /backtest (1208-B1 Schritt 3 und 5, BKT-35/36): Filterkarte und 11 Ansichten (Pie, Findings und die 9 weiteren). Die Filter sind ein Entwurf,
 * bis „Uygula“ sie anwendet (1213-A1.2, BKT-39): erst dann wird gefiltert und der fehlende Teil im Browser gesucht (`BackwardStrip`, der Worker speichert nur). Angewandte
 * Filter liegen je Konto in den persönlichen Einstellungen (`bt_formation_filters`). Die Auswahl der Menge ist eigener Zustand, `useFormationHistoryStore.selectedKey` bleibt unberührt.
 */
export function FormationBacktest() {
  const { t, form: formName } = useBtText();
  const { accountId: urlAccount, adoptAccount, setAccount, range: urlRange, hasRange, setRange } = useAnalysisParams();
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
  // 1213-A1.1: die Suche wartet nicht auf die Brokeruhr; ohne Messung gilt der protokollierte Abstand, sonst UTC
  const offsetSec = clock.clock?.offset_sec ?? null;
  const today = brokerToday(offsetSec ?? 0);

  // Angewandte Filter (1213-A1.4): in diesem Besuch angewandt, sonst die gespeicherten des Kontos, sonst die Voreinstellung. Die Adresse gewinnt beim Zeitraum.
  const chartTrend = useAnalysisPrefsStore((s) => s.trend);
  const prefsSettled = useUserPrefsStore((s) => s.settled);
  const saved = useBacktestFiltersStore((s) => (accountId ? s.byAccount[accountId] : undefined));
  const [local, setLocal] = useState<{ accountId: string; filters: Filters } | null>(null);
  const stored = local?.accountId === accountId ? local.filters : saved;
  const appliedRange = hasRange ? urlRange : (stored?.range ?? DEFAULT_RANGE);
  const appliedRule = stored?.rule ?? chartTrend.rule;
  const applied: Filters = {
    rule: appliedRule,
    symbol: stored?.symbol ?? FAVORITES,
    form: stored?.form ?? null,
    tf: stored?.tf ?? null,
    range: appliedRange,
  };
  // Entwurf: nur die geänderten Felder, je Konto
  const [edits, setEdits] = useState<{ accountId: string; patch: Partial<Filters> } | null>(null);
  const draft: Filters = { ...applied, ...(edits?.accountId === accountId ? edits.patch : {}) };
  const dirty = JSON.stringify(draft) !== JSON.stringify(applied);
  const edit = (patch: Partial<Filters>) => {
    if (accountId) setEdits((e) => ({ accountId, patch: { ...(e?.accountId === accountId ? e.patch : {}), ...patch } }));
  };

  const bounds = rangeBounds(resolveRange(applied.range, today));
  const to = bounds.to ?? dayStart(today) + DAY_SEC;

  // Trendregel: die Menge ist die Chart-Einstellung mit dieser Regel; eine nie gesuchte Menge wird von der Suche angelegt
  const formationRules = useAnalysisPrefsStore((s) => s.formationRules);
  const settings = useMemo<HistorySettings>(() => ({ trend: { ...chartTrend, rule: appliedRule }, entryRule: entryRuleOn(), rules: formationRules }), [chartTrend, appliedRule, formationRules]);
  const setKey = setKeyOf(settings);

  const { symbol: symbolSel, form, tf } = applied;
  const [view, setView] = useState<View>('pie');

  const favorites = useFavorites(accountKnown ? accountId : null);
  const favSet = useMemo(() => new Set(favorites.symbols.map((s) => s.toUpperCase())), [favorites.symbols]);
  const recent = useBacktestFormationStore((s) => (accountId ? s.recent[accountId] : undefined)) ?? NO_RECENT;

  const cache = useFormationHistoryStore((s) => (accountId ? s.caches[accountId] : undefined));
  const copy = cache?.byKey[setKey];

  // Die Kopie im Browser ist auf 1500 Zeilen gekürzt; für den Backtest wird die ganze Menge vom Worker gelesen (ohne Suche: die startet nur „Uygula“, 1213-A1.2.2)
  const [full, setFull] = useState<{ key: string; rows: HistoryRow[]; cursors: ApiCursor[]; records: Map<string, HistoryRecord> } | null>(null);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const fullKey = `${accountId}|${setKey}`;
  const fullAbort = useRef<AbortController | null>(null);
  const loadFull = useCallback(() => {
    if (!accountKnown || !accountId) return;
    fullAbort.current?.abort();
    const controller = new AbortController();
    fullAbort.current = controller;
    readHistorySet(accountId, setKey, controller.signal)
      .then((got) => {
        setUnreachable(null);
        setFull({ key: `${accountId}|${setKey}`, rows: got.trades.map(slimRow), cursors: got.cursors, records: new Map(got.trades.map((x) => [x.key, x])) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setUnreachable(`${accountId}|${setKey}`);
      });
  }, [accountKnown, accountId, setKey]);
  // 1208-A8 P2: vor dem Lesen der Einstellungen (formation_rules) ist der Satz noch nicht bekannt
  useEffect(() => {
    if (!prefsSettled) return;
    loadFull();
    return () => fullAbort.current?.abort();
  }, [prefsSettled, loadFull]);
  // Geriye tarama her parçayı yazar (2b): görünümler yeni satırları alır; art arda gelenler RELOAD_MS ile seyreltilir, sonuncusu mutlaka okunur
  const lastLoad = useRef(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Durdurulan eski çalışma ya da bekleyen zamanlayıcı eski seçimin kümesini okumasın: hep güncel `loadFull`
  const loadRef = useRef(loadFull);
  useEffect(() => {
    loadRef.current = loadFull;
  }, [loadFull]);
  const onWritten = useCallback(() => {
    const wait = RELOAD_MS - (Date.now() - lastLoad.current);
    if (wait <= 0) {
      lastLoad.current = Date.now();
      loadRef.current();
    } else if (reloadTimer.current === undefined) {
      reloadTimer.current = setTimeout(() => {
        reloadTimer.current = undefined;
        lastLoad.current = Date.now();
        loadRef.current();
      }, wait);
    }
  }, []);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);

  // 1214-A2.2.2: yeni kuralın açmadığı eski işlemler (bayat kayıt) hiçbir sayıma girmez
  const allRows = useMemo(() => {
    const fresh = full?.key === fullKey;
    return liveRows(endedRows(fresh ? full.rows : (copy?.rows ?? NO_ROWS)), (fresh ? full.cursors : copy?.cursors) ?? NO_CURSORS);
  }, [full, fullKey, copy]);
  const savedList = useMemo(() => savedSymbols(allRows, copy?.cursors ?? []), [allRows, copy]);

  const trade = useTradeWindow({ accountId: accountKnown ? accountId : null, setKey, records: full?.key === fullKey ? full.records : null });

  const symbolsToScan = { fav: favorites.symbols, one: symbolSel.kind === 'one' ? [symbolSel.symbol] : [], all: savedList }[symbolSel.kind];

  const filter: BtFilter = { symbol: symbolSel, form, tf, from: bounds.from, to };
  const rows = useMemo(() => filterBacktestRows(allRows, filter, favSet), [allRows, symbolSel, form, tf, bounds.from, to, favSet]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (dim: 'symbol' | 'form' | 'tf', value: string) => optionCount(allRows, filter, favSet, dim, value);
  const cursorSymbols = useMemo(() => new Set((copy?.cursors ?? []).map((c) => c.symbol.toUpperCase())), [copy]);

  const symbolLabel = { fav: t('btf.symbol.fav'), all: t('btf.symbol.all', { count: savedList.length }), one: draft.symbol.kind === 'one' ? draft.symbol.symbol : '' }[draft.symbol.kind];
  const symbolBadge = { fav: t('btf.symbol.fav'), all: t('btf.tf.all'), one: symbolSel.kind === 'one' ? symbolSel.symbol : '' }[symbolSel.kind];
  const badges = [
    { key: t('btf.rule'), value: t(`cw.trend.rule.${applied.rule}` as MessageKey) },
    { key: t('btf.symbol'), value: symbolBadge },
    { key: t('btf.form'), value: form ? formName(form) : t('btf.tf.all') },
    { key: t('btf.tf'), value: tf ?? t('btf.tf.all') },
    { key: t('btf.badges.date'), value: rangeLabel(applied.range, today, t) },
  ];

  // „Uygula“: der Entwurf wird angewandt, gespeichert und der fehlende Teil gesucht (BackwardStrip)
  const [request, setRequest] = useState<(ScanRequest & { range: string }) | null>(null);
  const apply = () => {
    if (!accountId) return;
    const next = draft;
    const filterOnly = dirty && JSON.stringify({ ...next, form: applied.form, tf: applied.tf }) === JSON.stringify(applied);
    setLocal({ accountId, filters: next });
    setEdits(null);
    setRange(next.range);
    setRequest((r) => ({ id: (r?.id ?? 0) + 1, accountId, filterOnly, range: rangeId(next.range) }));
    // 3: ilk okuma düşmüşse yeniden dene, yoksa istek sonsuza dek bekler
    if (unreachable === fullKey) loadFull();
    void useUserPrefsStore.getState().change(
      'bt_formation_filters',
      { ...useBacktestFiltersStore.getState().byAccount, [accountId]: next },
      () => ({ name: t('btf.apply.saved'), value: '' }),
      { silent: true },
    );
  };
  // Die Suche braucht den gelesenen Satz, die Favoriten und den Zeitraum in der Adresse
  const scanReady = prefsSettled && full?.key === fullKey && (symbolSel.kind !== 'fav' || favorites.ready)
    && (request === null || (hasRange && rangeId(applied.range) === request.range));

  // Başka hesabın kayıtlı süzgeci varsa adresteki aralık (öncekinin „Uygula“sı) onu ezmesin
  const selectFormationAccount = (id: string) => {
    if (id !== accountId) setAccount(id, { dropRange: useBacktestFiltersStore.getState().byAccount[id] !== undefined });
  };

  // Ohne gewähltes Konto: die Konten als Karten in der Seitenmitte (ACC-15)
  if (!accountId && accounts.length > 0) {
    return (
      <div className="flex flex-col gap-3" data-testid="bt-formation-body">
        <AccountPicker accounts={accounts} onSelect={selectFormationAccount} />
      </div>
    );
  }
  if (!accountKnown || !accountId) {
    return (
      <div className="flex flex-col gap-3" data-testid="bt-formation-body">
        <AccountDropdown accounts={accounts} selectedAccount={accountId} activeAccount={activeAccount} onSelect={selectFormationAccount} />
        <Alert tone="info" title={t('btf.noAccount')} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="bt-formation-body">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-3" data-testid="bt-filters">
        <AccountDropdown accounts={accounts} selectedAccount={accountId} activeAccount={activeAccount} onSelect={selectFormationAccount} />
        <div className="w-44">
          <InputField label={t('btf.rule')} hint={t('btf.rule.hint')}>
            <select aria-label={t('btf.rule')} data-testid="bt-rule" className={select} value={draft.rule} onChange={(e) => edit({ rule: e.target.value as TrendRule })}>
              {TREND_RULES.map((r) => <option key={r} value={r}>{t(`cw.trend.rule.${r}` as MessageKey)}</option>)}
            </select>
          </InputField>
        </div>
        <div className="w-28">
          <SymbolFilter
            accountId={accountId}
            selection={draft.symbol}
            label={symbolLabel}
            savedCount={savedList.length}
            recent={recent.map((symbol) => ({ symbol, count: count('symbol', symbol), scanned: count('symbol', symbol) > 0 || cursorSymbols.has(symbol.toUpperCase()) }))}
            onPick={(symbol) => edit({ symbol })}
            onAdd={(symbol) => {
              useBacktestFormationStore.getState().add(accountId, symbol);
              edit({ symbol: { kind: 'one', symbol } });
            }}
            onRemove={(symbol) => {
              useBacktestFormationStore.getState().remove(accountId, symbol);
              if (draft.symbol.kind === 'one' && draft.symbol.symbol.toUpperCase() === symbol.toUpperCase()) edit({ symbol: { kind: 'fav' } });
            }}
          />
        </div>
        <div className="w-40">
          <InputField label={t('btf.form')} hint={t('btf.form.hint')}>
            <select aria-label={t('btf.form')} data-testid="bt-form" className={select} value={draft.form ?? ''} onChange={(e) => edit({ form: (e.target.value || null) as HistoryForm | null })}>
              <option value="">{t('btf.form.all', { count: tradedCount(filterBacktestRows(allRows, filter, favSet, 'form')) })}</option>
              {HISTORY_FORMS.map((f) => <option key={f} value={f}>{t('btf.form.option', { name: formName(f), count: count('form', f) })}</option>)}
            </select>
          </InputField>
        </div>
        <div className="w-32">
          <InputField label={t('btf.tf')} hint={t('btf.tf.hint')}>
            <select aria-label={t('btf.tf')} data-testid="bt-tf" className={select} value={draft.tf ?? ''} onChange={(e) => edit({ tf: (e.target.value || null) as ContextTimeframe | null })}>
              <option value="">{t('btf.tf.all')}</option>
              {TF_ORDER.map((x) => <option key={x} value={x}>{t('btf.tf.option', { tf: x, count: count('tf', x) })}</option>)}
            </select>
          </InputField>
        </div>
        {/* 1213-A1.2: „Uygula“ steht direkt rechts neben dem Kalender; die Gruppe bricht nur gemeinsam um */}
        <div className="flex items-end gap-3">
          <DateRangePicker value={draft.range} today={today} onChange={(range) => edit({ range })} focusFrom />
          <Button
            variant={dirty ? 'primary' : 'outline'}
            className={dirty ? undefined : 'border-primary text-primary'}
            hint={prefsSettled ? t('btf.apply.hint') : t('btf.apply.wait.hint')}
            disabled={!prefsSettled}
            onClick={apply}
            data-testid="bt-apply"
            data-pending={dirty}
          >
            {dirty && <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-current" />}
            {t('btf.apply')}
          </Button>
          {/* feste Breite: der Hinweis verschiebt die Filterkarte nicht */}
          <div className="w-20 self-center text-xs leading-tight text-primary">
            {dirty && <span role="status" data-testid="bt-pending">{t('btf.apply.pending')}</span>}
          </div>
        </div>
      </div>
      {trade.failed === 'unreachable' && unreachable !== fullKey && <Alert tone="warning" title={t('btf.scan.unreachable')} />}
      {trade.failed === 'missing' && <Alert tone="warning" title={t('btf.trade.missing')} />}
      {unreachable === fullKey && <Alert tone="warning" title={t('btf.scan.unreachable')} />}
      <BackwardStrip
        accountId={accountId}
        symbols={symbolsToScan}
        settings={settings}
        setKey={setKey}
        cursors={copy?.cursors ?? NO_CURSORS}
        records={full?.key === fullKey ? full.records : null}
        ready={scanReady}
        rangeFrom={bounds.from}
        rangeTo={to}
        now={Math.floor(brokerNow(offsetSec ?? 0) / 900) * 900}
        offsetSec={offsetSec}
        request={request}
        tradeCount={rows.length}
        onWritten={onWritten}
      />
      {/* 1213-A1.2: offene Änderungen: die gezeigten Ergebnisse gehören noch zu den angewandten Filtern */}
      <div className={dirty ? 'flex flex-col gap-3 opacity-45' : 'flex flex-col gap-3'} data-testid="bt-results" data-stale={dirty}>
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
      </div>
      <TradeChartWindow record={trade.record} accountId={accountId} onClose={trade.close} />
    </div>
  );
}
