'use client';

import { systemRsiOf } from '@/lib/chart-workspace/oscStandard';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, LayoutList, PanelRight } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { TimeframeSelect } from '@/components/analysis/chart/TimeframeSelect';
import { formatOffset } from '@/components/analysis/BrokerClockNotice';
import { DataQualityBanner } from '@/components/analysis/DataQualityBanner';
import { LicenseInfo } from '@/components/analysis/LicenseInfo';
import { ChartPage } from '@/components/chart-page/ChartPage';
import { ChartNotice, ChartOverlays } from '@/components/chart-page/ChartOverlays';
import { ChartCard } from '@/components/chart-page/ChartCard';
import type { Mt5Item } from '@/lib/formation/mt5Match';
import { EnteredBindWindow } from '@/components/formation/EnteredBindWindow';
import { EnteredChoose } from '@/components/formation/EnteredChoose';
import { EnteredTradeAsk } from '@/components/formation/EnteredTradeAsk';
import { EnteredTradesTab } from '@/components/formation/EnteredTradesTab';
import { useEnteredCard } from '@/hooks/useEnteredCard';
import { useEnteredPositions } from '@/hooks/useEnteredPositions';
import { useEnteredTradesSync } from '@/hooks/useEnteredTradesSync';
import { countersOf, orderKeyOf, tradeKeyOf, type Candles, type EnteredMark } from '@/lib/formation/enteredTrade';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import { ChartSideRail } from '@/components/chart-page/ChartSideRail';
import { ChartTopBar, type ChartChrome } from '@/components/chart-page/ChartTopBar';
import { PhoneButton } from '@/components/chart-page/phone/PhoneButton';
import { PhoneFavorite, PhoneTopBar } from '@/components/chart-page/phone/PhoneTopBar';
import { ChartView } from '@/components/chart-page/ChartView';
import { NoSetupNote, SetupOverview, SetupSwitches, SetupTrades } from '@/components/chart/SetupCardTabs';
import { useChartOverlays } from '@/components/chart-workspace/ContextOverlays';
import { useDock } from '@/components/chart-workspace/dock/DockProvider';
import { FormationDrawingsToggle } from '@/components/chart-workspace/FormationDrawingsToggle';
import { TrendToggle } from '@/components/chart-workspace/TrendToggle';
import { FavoritesAddButton, FavoritesScanAllButton, FavoritesSidebar } from '@/components/formation/FavoritesSidebar';
import { PhoneAlarmBell } from '@/components/formation/AlarmBell';
import { FormationActions } from '@/components/formation/FormationActions';
import { FormationScanControl, PhoneScanButton, StaleMark } from '@/components/chart-page/FormationScanControl';
import { FormationAsOf, FormationAsOfSteps, useCompact } from '@/components/formation/FormationAsOf';
import { FormationConditions } from '@/components/formation/FormationConditions';
import { FavoritesForms, FavoritesModes, FavoritesTimeframes } from '@/components/formation/FormationFavoritesBar';
import { FormationHistoryWindow } from '@/components/formation/FormationHistoryWindow';
import { FormationRulesHelpWindow } from '@/components/formation/FormationRulesHelpWindow';
import { FormationForms, type EmptyNote } from '@/components/formation/FormationForms';
import { FormationStripCard } from '@/components/formation/FormationStrip';
import { StripButton } from '@/components/formation/StripButton';
import { stripRows, stripTotals } from '@/lib/formation/stripRows';
import { FormationLayer } from '@/components/formation/FormationLayer';
import { FormationLineTable } from '@/components/formation/FormationLineTable';
import { FormationStatusChip } from '@/components/formation/FormationStatusChip';
import { FormationSymbolSelect } from '@/components/formation/FormationSelectors';
import { DismissibleAlert, DismissButton } from '@/components/ui/alert';
import { toast } from '@/components/ui/animated-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useChartParams } from '@/hooks/useChartParams';
import { useFavorites } from '@/hooks/useFavorites';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { usePhoneLayout } from '@/hooks/usePhoneLayout';
import { useChartAlarmMenu } from '@/components/formation/SymbolAlarmMenu';
import { scanTrendKey } from '@/lib/formation/scanMemory';
import { snapshot as alarmSnapshot } from '@/lib/formation/alarmStore';
import { runAllFavorites } from '@/lib/formation/manualRun';
import { manualScope, manualSymbolKey, MANUAL_TFS, tfState, type TfState } from '@/lib/formation/manualScan';
import { marksOf, useManualScanStore } from '@/store/useManualScanStore';
import { useFormationScan } from '@/hooks/useFormationScan';
import { useFavoritesView } from '@/hooks/useFavoritesView';
import { useFormationSidebar } from '@/hooks/useFormationSidebar';
import { useMarketRates } from '@/hooks/useMarketRates';
import { useSetupLayers } from '@/hooks/useSetupLayers';
import { useSignalBars } from '@/hooks/useSignalBars';
import { useSymbolDetails } from '@/hooks/useSymbolDetails';
import { contextTimeframe, useTrendPath } from '@/hooks/useTrendPath';
import { t as translate, useFormat, useLocale, useT, type MessageKey } from '@/i18n';
import { barEnd, calendarFromDaily, isCalendarTimeframe, liveCalendarBar, periodStart } from '@/lib/analysis/calendarBars';
import { buildChartData, CHART_TIMEFRAME_SEC, CHART_TIMEFRAMES, dataTimeframeOf, type Bar, type ChartTimeframe } from '@/lib/analysis/candles';
import { hasFormations } from '@/lib/chart/chartUrl';
import { matchesFormationRsi } from '@/lib/chart-workspace/indicators';
import { chartWorkspaceKey, legacyDocumentsForMerge, legacyLinkFor, legacyWorkspaceKeys, mergeLegacyDocuments } from '@/lib/chart-workspace/legacyKeys';
import { formatAt, resolveAsOf } from '@/lib/formation/asOf';
import { openRows, setKeyOf, type HistoryRow, type HistorySettings } from '@/lib/formation/historyView';
import { entryRuleOn } from '@/lib/formation/entryRuleSwitch';
import { useFormationHistorySync } from '@/hooks/useFormationHistorySync';
import { useFormationHistoryStore } from '@/store/useFormationHistoryStore';
import { drawingPriceRange, drawsZigzag, targetLegendOf } from '@/lib/formation/drawingLayout';
import { CANDLE_TIMEFRAMES, CONTEXT_TIMEFRAMES, RSI_PARAMS, type ContextTimeframe } from '@/lib/formation/params';
import { favoriteSymbols, favoriteTarget, FINAL_POINT, formedSummary, formedHits, formState, hitsCount, newestValidAt, SCAN_FORMATIONS, withOpenTrades, type FavoritesScope, type OpenTrade, type ScanFormation, type ScanHit } from '@/lib/formation/scan';
import { subFormKey, tdfSubForm } from '@/lib/formation/tdfSubForm';
import { buildShotData, shotFileName } from '@/lib/formation/shotData';
import { composeShot, shotBlob, type ChartPicture } from '@/lib/formation/shotImage';
import { buildTrendPath, usableTrendSettings } from '@/lib/formation/trdPath';
import { brokerNow, DAY_SEC } from '@/lib/serverTime';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/store';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useChartWorkspaceStore } from '@/store/useChartWorkspaceStore';
import { useConnectionStore } from '@/store/useConnectionStore';
import { useFavoritesScanStore } from '@/store/useFavoritesScanStore';
import type { ZoneSettings } from '@/store/types';
import { usePublishChartBell } from '@/store/useChartBellStore';
import { sameSymbol, symbolDetailOf } from '@/lib/symbolName';

const NO_BARS: Bar[] = [];
const NO_HITS: ScanHit[] = [];

/**
 * End of the gap slots: "now", but not after the opening time of the running candle (`live_from`). The running candle has prices, and
 * a gap slot after its opening time would come after it in the series: the live price would not be drawn (1207-C1.3).
 */
function gapEnd(liveFrom: number | null, now: number): number {
  return liveFrom === null ? now : Math.min(now, liveFrom);
}

/** The chart library throws on candles whose time falls: a series that is not in order is sorted and loses double times (the scan reports such data on its own) */
function ascending(bars: Bar[]): Bar[] {
  if (bars.every((b, i) => i === 0 || b.time > bars[i - 1].time)) return bars;
  return [...bars].sort((a, b) => a.time - b.time).filter((b, i, all) => i === 0 || b.time !== all[i - 1].time);
}

interface OneChartProps {
  accountId: string;
  /** The symbol of the chart (from the URL, else the symbol of the zone in the URL, else the first setup of the account); null = none */
  symbol: string | null;
  /** All setups of the account; null = still loading */
  zones: ZoneSettings[] | null;
  /** Gewählter Zeitraum in MT5-Sekunden, halb offen; from null = „alles“ */
  range: { from: number | null; to: number };
  /** Gemessener Abstand der Brokeruhr zu UTC; null = unsicher (keine Live-Kerze) */
  offsetSec: number | null;
  /** Antwort der Brokeruhr da (auch „unsicher“): erst dann steht der Zeitraum fest, vorher kein Abruf */
  clockReady: boolean;
  /** Was die Seite beisteuert: Konto, Zeitraum, Chart/Statistik und ihre Hinweise */
  chrome: ChartChrome;
  /** Einmal alle Kerzen einpassen (Zeitraum in der Kopfleiste gewählt, ChartCore `fitOnce`) */
  fitOnce?: number | null;
  onFitted?: (seq: number) => void;
}

/** Hinweis „Formationssuche nur auf D1/H4/H1/M15“: Karte mit X; wechselt man den Zeitrahmen und kommt zurück, ist sie wieder da (neu eingehängt) */
function OffTfNotice({ text }: { text: string }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg bg-background/95 p-2 text-xs text-muted-foreground" data-testid="formation-off-tf">
      <p className="min-w-0 flex-1">{text}</p>
      <DismissButton onClick={() => setHidden(true)} />
    </div>
  );
}

/** Liest den Telefon-Modus des Docks (nur unter dem DockProvider bekannt) und gibt ihn im Layout-Effekt, also vor dem Anstrich, an OneChart weiter */

function DockPhone({ onChange }: { onChange: (phone: boolean) => void }) {
  const phone = useDock()?.phone ?? false;
  useLayoutEffect(() => onChange(phone), [phone, onChange]);
  return null;
}

/** Wie lange das Ergebnis der Suche in der Formationsreihe steht (früher die Dauer der Meldung) */
const FOUND_MS = 8000;
const EMPTY_NOTE = { searching: 'chart.formation.searching', none: 'chart.formation.noneTf', off: 'chart.formation.notSearched' } as const satisfies Record<EmptyNote['state'], MessageKey>;

/** Ergebnis als Meldung (8 s, „Göster“ öffnet die Formationskarte): nur bei schmalem Dock außerhalb der Telefon-Anordnung (1024–1095 px mit zwei offenen Panels, große Schrift) */
/** Result of a manual search of the chart: all candidates and the ones on the searched timeframe */
interface FoundResult {
  count: number;
  tf: ContextTimeframe;
  tfCount: number;
}

function announceToast(symbol: string, result: FoundResult, onShow: () => void) {
  toast.success(translate('formation.ask.doneCount', { count: result.count, tf: result.tf, tfCount: result.tfCount }), {
    title: translate('formation.ask.done', { symbol }),
    duration: FOUND_MS,
    action: { label: translate('formation.ask.show'), hint: translate('formation.ask.show.hint'), onClick: onShow },
  });
}

/**
 * 1117-C1.1 A, seit 1218-A1 je (Produkt, Zeiteinheit): „keine Formation“ erst nach einer fertigen Suche dieser Zeiteinheit. Während der Suche
 * „wird gesucht“; ohne Suche steht kein Hinweis, sondern der Suchknopf (FormationScanControl).
 */
function emptyNoteState(
  state: TfState,
  scan: { error: string | null; scanAt: number | null; loading: boolean },
  /** Schmales Dock: wie vor 1117 („keine Formation“, sobald nicht geladen wird) */
  narrowDock: boolean,
): EmptyNote['state'] | null {
  if (state === 'none') return null;
  if (state === 'scanning') return 'searching';
  if (narrowDock) return scan.loading ? null : 'none';
  return scan.error ? null : 'none';
}

/**
 * Der eine Chart (plan 1107-A21, step U4-4a). Er löst die drei Modi Formation, Setup und Frei ab: das Symbol ist frei wählbar, alle neun Zeiteinheiten
 * stehen immer da, auf D1/H4/H1/M15 liegt die Formationsebene (Suche über alle Formationen, `useFormationScan`) auf den Kerzen, und die
 * Setup-Ebenen des Symbols (`useSetupLayers`) liegen auf demselben Chart. Die Karte (Bedingungen, Genel bakış, İşlemler) und die Favoriten stehen ab lg in der rechten Leiste mit Seitenpanel (`ChartSideRail`, 1107-A21.22); darunter schwebt die eine Karte.
 */
export function OneChart({ accountId, symbol: urlSymbol, zones, range, offsetSec, clockReady, chrome, fitOnce = null, onFitted }: OneChartProps) {
  const t = useT();
  const locale = useLocale();
  const format = useFormat();
  const compact = useCompact();
  const { timeframe, form: urlForm, hide: formHidden, atParam, zoneId, setSymbol, setZone, setView, setHide, setAt } = useChartParams();
  const source = useConnectionStore((s) => s.baseUrl);
  const details = useSymbolDetails(accountId);
  const isLoading = useSettingsStore((s) => s.isLoadingSymbols);
  const symbolsError = useSettingsStore((s) => s.symbolsError);

  // The symbol hook clears the list of another account in its effect. Until then the store holds that list: no candles from it.
  // 1219-A1.5 (UI-37): a check of the list's account, not a requestAnimationFrame. Without a drawn frame the candle request waited.
  const listMine = useSettingsStore((s) => s.symbolsAccount === accountId);
  const selected = listMine && urlSymbol ? symbolDetailOf(details, urlSymbol) : null;
  const accepted = selected?.name ?? null;

  const formationTf = hasFormations(timeframe);
  const contextTf: ContextTimeframe | null = formationTf ? (timeframe as ContextTimeframe) : null;
  const tfSec = CHART_TIMEFRAME_SEC[timeframe];
  const now = useCallback(() => (offsetSec === null ? Date.now() / 1000 : brokerNow(offsetSec)), [offsetSec]);

  // Past moment (FRM-38): valid while it lies before the running M15 candle; else live. It exists only on the formation timeframes
  const pastAt = formationTf ? resolveAsOf(atParam, now()) : null;
  useEffect(() => {
    if (atParam !== null && pastAt === null && clockReady) setAt(null);
  }, [atParam, pastAt, clockReady, setAt]);

  // Candles: W1 and MN are built from D1 in the browser (1107-A4.2). The request starts at a week or month start, so the first candle is whole.
  const calendar = isCalendarTimeframe(timeframe) ? timeframe : null;
  const askRange = useMemo(() => {
    const from = calendar && range.from !== null ? periodStart(calendar, range.from) : range.from;
    return { from, to: pastAt !== null ? Math.min(range.to, pastAt) : range.to };
  }, [calendar, range.from, range.to, pastAt]);
  const request = useMemo(
    () => (accepted && clockReady ? { accountId, symbol: accepted, timeframe: dataTimeframeOf(timeframe), ...askRange, ...((CANDLE_TIMEFRAMES as readonly string[]).includes(timeframe) ? { clean: 'tail' as const } : {}) } : null),
    [accepted, clockReady, accountId, timeframe, askRange],
  );
  const d1 = useMarketRates(request, now);
  const ratesData = useMemo(() => {
    const raw = d1.data;
    if (!raw) return raw;
    if (calendar) {
      const bars: Bar[] = calendarFromDaily(calendar, raw.bars, raw.missing, raw.from);
      return { ...raw, bars, liveFrom: raw.liveFrom === null ? null : periodStart(calendar, raw.liveFrom) };
    }
    // Past moment: only the candles that were closed then; no live candle
    if (pastAt !== null) return { ...raw, bars: ascending(raw.bars.filter((b) => b.time + tfSec <= pastAt)), liveFrom: null };
    const bars = ascending(raw.bars);
    return bars === raw.bars ? raw : { ...raw, bars };
  }, [d1.data, calendar, pastAt, tfSec]);
  const endOfData = d1.data?.older === 'range' || d1.data?.older === 'history' || d1.data?.older === 'limit' ? d1.data.older : null;
  const olderEdge = d1.loadingOlder ? ('loading' as const) : endOfData;
  const data = useMemo(() => {
    if (!ratesData) return null;
    // No gap slots on W1 and MN: the missing D1 ranges show in the banner only.
    return buildChartData(ratesData.bars, calendar ? [] : ratesData.missing, tfSec, gapEnd(ratesData.liveFrom, now()));
  }, [ratesData, calendar, tfSec, now]);
  const dailyMissing = useMemo(() => (calendar && d1.data ? buildChartData(d1.data.bars, d1.data.missing, DAY_SEC, now()).missing : null), [calendar, d1.data, now]);
  const signalBars = useSignalBars(ratesData, timeframe, offsetSec, now);

  // Formation search (all formations, all four timeframes) of the symbol. A symbol that is not in the loaded broker list gets no requests (an empty list: no search either way)
  const listKnown = Object.keys(details).length > 0;
  const scanSymbol = !listKnown || accepted ? urlSymbol : null;
  // 1114-A1: the search starts after the answer (or at once for a favorite) and only after the chart's own candles are here
  const sidebar = useFormationSidebar();
  const favorites = useFavorites(accountId);
  useEnteredTradesSync({ accountId, offsetSec, tabOpen: sidebar.open && sidebar.tab === 'entered' });
  // FRM-79: MT5-Pozisyonları (30 sn) ve eşleştirme; pencere "Formasyona bağla"
  useEnteredPositions();
  const [bindItem, setBindItem] = useState<Mt5Item | null>(null);
  // 1218-A1: the search starts only by hand, per product and timeframe (the button of the row, the card, the favorites panel). The chart loads the candles
  // of the product once a timeframe is searched (also those of the higher timeframes, for the context) but shows only the searched timeframes
  const scope = manualScope(pastAt);
  const symbolKeyOfScan = accountId && scanSymbol ? manualSymbolKey(accountId, scanSymbol, scope) : null;
  const marks = useManualScanStore((st) => st.marks);
  const chartTrigger = useManualScanStore((st) => (symbolKeyOfScan && st.chartPending[symbolKeyOfScan] ? (st.triggers[symbolKeyOfScan] ?? 0) : 0));
  const symMarks = useMemo(() => (accountId && scanSymbol ? marksOf(marks, accountId, scanSymbol, scope) : {}), [marks, accountId, scanSymbol, scope]);
  const anyMarked = Object.keys(symMarks).length > 0;
  // Latch per symbol: the first candles are enough. A later reload of the chart (other timeframe, range) must not stop the search and start it again
  const chartHere = d1.data !== null || (listMine && !isLoading && request === null && clockReady);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  if (chartHere && symbolKeyOfScan && loadedKey !== symbolKeyOfScan) setLoadedKey(symbolKeyOfScan);
  const chartReady = symbolKeyOfScan !== null && loadedKey === symbolKeyOfScan;
  // 1216-A2.3: once a timeframe of the product is searched, its result of this tab (an earlier visit, the favorites search) shows at once
  const scan = useFormationScan(accountId, scanSymbol, offsetSec, clockReady, pastAt, anyMarked && chartReady, anyMarked, chartTrigger);
  // A mark without a result behind it (the result left the memory, e.g. after a change of the trend settings) counts as not searched
  const hasData = scan.scanAt !== null;
  // Stale marks need the clock: a minute tick, only while something is searched
  const [clockTick, setClockTick] = useState(0);
  useEffect(() => {
    if (!anyMarked || pastAt !== null) return;
    const timer = setInterval(() => setClockTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, [anyMarked, pastAt]);
  const tfStates = useMemo(() => {
    void clockTick;
    const nowSec = pastAt === null && offsetSec !== null ? now() : null;
    return Object.fromEntries(MANUAL_TFS.map((x) => [x, tfState(symMarks[x], x, nowSec, hasData, scan.lastBar)])) as Record<ContextTimeframe, TfState>;
  }, [symMarks, hasData, pastAt, offsetSec, now, clockTick, scan.lastBar]);
  /** Searches the timeframes for the product of the chart (the chart does the work, see `useFormationScan`) */
  const searchTfs = useCallback((tfs: readonly ContextTimeframe[]) => {
    if (symbolKeyOfScan) useManualScanStore.getState().request(symbolKeyOfScan, tfs, true);
  }, [symbolKeyOfScan]);
  // New trend settings or rules ("Uygula ve yeniden tara"): the result of the old state is gone, so the timeframes that were searched are searched again with the new ones
  const trendNow = useAnalysisPrefsStore((st) => scanTrendKey(st.trend, st.formationRules));
  const lastTrend = useRef<string | null>(null);
  useEffect(() => {
    const before = lastTrend.current;
    lastTrend.current = trendNow;
    if (before === null || before === trendNow) return;
    const searched = MANUAL_TFS.filter((x) => symMarks[x]?.status === 'done');
    if (searched.length > 0) searchTfs(searched);
  }, [trendNow, symMarks, searchTfs]);
  // A link with a known formation (`form=`, 1118) counts as the request for that timeframe: once per page, for the product that was open then
  const linkSearched = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (linkSearched.current !== undefined || !symbolKeyOfScan || !contextTf) return;
    linkSearched.current = urlForm !== null ? symbolKeyOfScan : null;
    if (urlForm !== null) useManualScanStore.getState().request(symbolKeyOfScan, [contextTf], true);
  }, [symbolKeyOfScan, contextTf, urlForm]);
  // A search of the chart ended: the marks of this request get the time of the result (a failure takes them back), and the result shows for 8 s
  const phoneLayout = usePhoneLayout();
  // Schmales Dock (Kap unter 30 rem) außerhalb der Telefon-Anordnung, z. B. 1024 px mit zwei offenen Panels: Ergebnis als Meldung statt Abzeichen.
  // Der DockProvider liegt in ChartPage, also unter diesem Bauteil: DockPhone meldet den Wert von dort herauf (vor dem ersten Anstrich)
  const [dockPhone, setDockPhone] = useState(false);
  const narrowDock = dockPhone && !phoneLayout;
  const [scanResult, setScanResult] = useState<(FoundResult & { key: string }) | null>(null);
  const pendingChart = useManualScanStore((st) => (symbolKeyOfScan ? st.chartPending[symbolKeyOfScan] === true : false));
  const hitsRef = useRef(scan.hits);
  useEffect(() => { hitsRef.current = scan.hits; });
  useEffect(() => {
    if (!symbolKeyOfScan || !scanSymbol || !pendingChart) return;
    const store = useManualScanStore.getState();
    const asked = MANUAL_TFS.filter((x) => store.marks[`${symbolKeyOfScan}|${x}`]?.status === 'scanning');
    if (asked.length === 0) return;
    if (scan.error && chartTrigger > 0) {
      // The marks stay without a result (they count as not searched, so the button shows again); the candles stay loaded, so the error of the search stays on screen until the next try
      store.finish(symbolKeyOfScan, asked, 0);
      return;
    }
    if (chartTrigger === 0 || scan.settledTrigger < chartTrigger || scan.scanAt === null || scan.loading) return;
    store.finish(symbolKeyOfScan, asked, scan.scanAt);
    // The other searched timeframes of the product move to the newer result too: it is one search over all timeframes
    store.refresh(symbolKeyOfScan, scan.scanAt);
    const tfNow = asked[0];
    const result = { count: hitsCount(hitsRef.current, {}), tf: tfNow, tfCount: hitsCount(hitsRef.current, { tf: tfNow }) };
    if (narrowDock) announceToast(scanSymbol, result, () => sidebar.showCard('conditions'));
    else setScanResult({ ...result, key: symbolKeyOfScan });
    // A favorite shows the result in the favorites panel, too (live only)
    if (pastAt === null && accountId && favorites.isFavorite(scanSymbol)) useFavoritesScanStore.getState().putTf(accountId, scanSymbol, asked, formedHits(hitsRef.current), scan.scanAt, null);
  }, [symbolKeyOfScan, scanSymbol, pendingChart, chartTrigger, scan.settledTrigger, scan.scanAt, scan.loading, scan.error, narrowDock, pastAt, accountId, favorites, sidebar]);
  useEffect(() => {
    if (!scanResult) return;
    const timer = setTimeout(() => setScanResult(null), FOUND_MS);
    return () => clearTimeout(timer);
  }, [scanResult]);
  const foundNow = !narrowDock && scanResult && scanResult.key === symbolKeyOfScan ? scanResult : null;
  // 1117-C1.1 A, seit 1218-A1 je Zeiteinheit: „keine Formation“ erst nach einer fertigen Suche; davor „wird gesucht“, ohne Suche der Suchknopf
  const stateNow: TfState = contextTf ? tfStates[contextTf] : 'none';
  const emptyState = emptyNoteState(stateNow, scan, narrowDock);
  // Only the searched timeframes show their candidates (the context of the higher ones is loaded but not shown)
  const shownTfs = useMemo(() => new Set(MANUAL_TFS.filter((x) => tfStates[x] === 'done' || tfStates[x] === 'stale' || (tfStates[x] === 'scanning' && (symMarks[x]?.savedAt ?? 0) > 0))), [tfStates, symMarks]);
  const hits = useMemo(() => scan.hits.filter((h) => shownTfs.has(h.tf)), [scan.hits, shownTfs]);
  const formsWithHits = useMemo(() => (contextTf ? SCAN_FORMATIONS.filter((x) => hits.some((h) => h.form === x && h.tf === contextTf)) : []), [hits, contextTf]);
  // A formation without a candidate on this timeframe has no button: the first one with a badge (else with any candidate) is shown instead
  // 1215-A1.1: without a `form` in the address the leftmost formation with a valid match is selected; none valid: nothing is selected (1215-A1.2)
  const entryForm = contextTf ? (SCAN_FORMATIONS.find((x) => formState(hits, x, contextTf)?.state === 'valid') ?? null) : null;
  const form: ScanFormation | null = urlForm && formsWithHits.includes(urlForm) ? urlForm : entryForm;
  const list = useMemo(() => (contextTf && form ? hits.filter((h) => h.form === form && h.tf === contextTf) : []), [hits, form, contextTf]);
  const [pickedId, setPicked] = useState<string | null>(null);
  const hit = list.find((h) => `${h.form}-${h.tf}` === pickedId) ?? list[0] ?? null;
  // „İşleme girdim“ (FRM-77): Pillen, Ballon, Füllung der Emirs; die Kerzen des Charts rechnen den Stand beim Schreiben nach
  // Der Preis: Schluss der laufenden Kerze der Zeiteinheit, sonst der laufenden M15-Kerze (der gemeinsame Preis der Suche)
  const enteredPrice = contextTf ? (scan.running[contextTf]?.close ?? scan.running.M15?.close ?? null) : null;
  const enteredCard = useEnteredCard({
    symbol: scanSymbol,
    // Ein Rückblick füllt keine Emirs: nur der heutige Stand der Suche
    hits: pastAt === null ? hits : NO_HITS,
    candles: contextTf && pastAt === null ? ((ratesData ?? undefined) as unknown as Candles | undefined) : undefined,
    candlesTf: contextTf,
    price: enteredPrice,
    digits: scan.digits,
    nowSec: now,
    onShowConditions: () => sidebar.showCard('conditions'),
  });
  // FRM-79: die Treffer der Chart-Suche sind Kandidaten für den MT5-Abgleich (nicht im Rückblick)
  const scanHitsNow = pastAt === null ? hits : NO_HITS;
  useEffect(() => {
    if (scanSymbol && !scan.loading) useEnteredMt5Store.getState().offerHits(scanSymbol, scanHitsNow);
  }, [scanSymbol, scan.loading, scanHitsNow]);
  const enteredOpenCount = useEnteredTradesStore((s) => (s.marks ? countersOf(s.marks).open : 0));
  const [active, setActive] = useState<string[] | null>(null);
  const [priceBottom, setPriceBottom] = useState(0);
  const clearSelection = () => {
    setActive(null);
    setPicked(null);
  };

  // The setup layers of the symbol: the setup of the URL if it is one of this symbol, else its first setup (1107-A21.2)
  const symbolKey = (accepted ?? urlSymbol)?.trim() ?? null;
  const setups = useMemo(() => (zones && symbolKey ? zones.filter((z) => sameSymbol(z.symbol, symbolKey, details)) : []), [zones, symbolKey, details]);
  const zone = setups.find((z) => z.id === zoneId) ?? setups[0] ?? null;
  const prefs = useAnalysisPrefsStore(useShallow((s) => ({ showZoneLines: s.showZoneLines, showZoneCard: s.showZoneCard, showLevels: s.showLevels, showTrades: s.showTrades, showOrders: s.showOrders, showPauses: s.showPauses, showHistory: s.showHistory, showFractals: s.showFractals, showGaps: s.showGaps })));
  const showTrend = useAnalysisPrefsStore((s) => s.showTrend);
  const trendDraft = useAnalysisPrefsStore((s) => s.trendDraft);
  useEffect(() => {
    useAnalysisPrefsStore.persist.rehydrate();
  }, []);
  const viewKeyOf = (tf: ChartTimeframe) => `${accountId}|${accepted}|${tf}|${range.from}|${range.to}|${pastAt}`;
  const viewKey = viewKeyOf(timeframe);
  // The deals archive is read only for a symbol with a setup
  const layers = useSetupLayers({ accountId, zone, zones, symbol: symbolKey, timeframe, range, offsetSec, clockReady: clockReady && zone !== null, nowSec: now, data: ratesData, chart: data, viewKey, prefs });
  const live = calendar || pastAt !== null ? null : layers.live;
  // ChartCore aligns the running candle to fixed seconds. That does not fit a week or month, so for W1 and MN the price goes into the last candle here.
  const calendarLive = useMemo(() => {
    if (!calendar || !ratesData || offsetSec === null || layers.live === null) return null;
    return liveCalendarBar(calendar, ratesData.bars.at(-1) ?? null, layers.live.price, layers.live.nowSec);
  }, [calendar, ratesData, offsetSec, layers.live]);
  // On the formation timeframes the running candle comes from the search (the common M15 price, FRM-31) unless the stream has a live price;
  // the candle of the request then stays out of the series so that it is not drawn twice
  const runningBar = contextTf && pastAt === null && live === null ? scan.running[contextTf] : null;
  const shown = useMemo(() => {
    if (!data || !ratesData) return data;
    if (calendarLive) return buildChartData([...ratesData.bars.slice(0, -1), calendarLive], [], tfSec, now());
    // On the formation timeframes the series never holds the candle of the request (it comes with the search or the stream): the series does not change when the search ends
    if (contextTf && pastAt === null && ratesData.liveFrom !== null) {
      const liveFrom = ratesData.liveFrom;
      return buildChartData(ratesData.bars.filter((b) => b.time < liveFrom), ratesData.missing, tfSec, gapEnd(liveFrom, now()));
    }
    return data;
  }, [data, calendarLive, contextTf, pastAt, ratesData, tfSec, now]);

  // The trend line draws the draft (FRM-42): formations and alarm use the applied setting, the line previews the change.
  // With the range "All" the line is built from the closed candles of the chart (no extra request, ANA-21); a chosen range needs the warm-up
  // before its start, which `useTrendPath` requests.
  const wholeHistory = range.from === null;
  const remoteTrend = useTrendPath({ accountId, symbol: accepted, timeframe, range: { from: range.from, to: askRange.to }, offsetSec, clockReady }, showTrend && !wholeHistory, trendDraft, now);
  const trend = useMemo(() => {
    if (!wholeHistory) return remoteTrend;
    const tf = contextTimeframe(timeframe);
    const own = { segments: [] as ReturnType<typeof buildTrendPath>, axis: [] as number[] };
    if (showTrend && tf && signalBars.length > 0) {
      own.segments = buildTrendPath(tf, signalBars, usableTrendSettings(trendDraft));
      own.axis = signalBars.map((b) => b.time);
    }
    return { ...own, loading: false, error: null };
  }, [wholeHistory, remoteTrend, timeframe, showTrend, trendDraft, signalBars]);

  // One storage key per product (1107-A21.6): on the first open, the drawings of the three old keys merge into it
  const contextKey = accepted ? chartWorkspaceKey({ source, account: accountId, symbol: accepted }) : '';
  const hydrated = useChartWorkspaceStore((s) => s.hydrated);
  const [mergedKey, setMergedKey] = useState<string | null>(null);
  useEffect(() => {
    useChartWorkspaceStore.getState().hydrate();
  }, []);
  useEffect(() => {
    if (!hydrated || !accepted) return;
    const store = useChartWorkspaceStore.getState();
    if (!store.documents[contextKey]) {
      const oldKeys = legacyWorkspaceKeys({ source, account: accountId, symbol: accepted });
      const merged = mergeLegacyDocuments(legacyDocumentsForMerge(store.documents, store.links, oldKeys));
      if (merged) store.setDocument(contextKey, merged);
      // The linked drawing set of the old keys (1107-A21.16): the new key joins it, its own drawings merge into the shared set
      const link = legacyLinkFor(store.links, contextKey, oldKeys);
      if (link) {
        try { store.setLinked(contextKey, link); } catch { /* A damaged drawing document in the old set: the new key keeps its own drawings, unlinked */ }
      }
    }
    const frame = requestAnimationFrame(() => setMergedKey(contextKey));
    return () => cancelAnimationFrame(frame);
  }, [hydrated, accepted, contextKey, source, accountId]);

  const overlays = useChartOverlays(contextKey, { formations: true, rsi: true });
  // The formation rules read RSI(7) on close of the chart timeframe: with other settings the RSI pane shows other numbers, so its drawings are hidden
  const rsiMatches = useChartWorkspaceStore((s) => {
    const config = systemRsiOf(s, contextKey);
    return !config || matchesFormationRsi(config, tfSec, RSI_PARAMS.period);
  });
  // 1215-A1: formations added to the chart with the eye (page state, not in the address); they reset with the symbol, the timeframe and a click on a name
  const addedKey = `${accountId}|${accepted ?? urlSymbol ?? ''}|${timeframe}`;
  const [addedState, setAddedState] = useState<{ key: string; forms: ScanFormation[] }>({ key: '', forms: [] });
  // 1215-A1.9: a change of account, symbol or timeframe drops the added formations for good (going back does not bring them back)
  if (addedState.key !== addedKey) setAddedState({ key: addedKey, forms: [] });
  const added = useMemo<ScanFormation[]>(() => (addedState.key === addedKey ? addedState.forms : []), [addedState, addedKey]);
  const setAdded = (next: ScanFormation[]) => setAddedState({ key: addedKey, forms: next });
  const others = useMemo(
    () => (contextTf ? added.filter((x) => x !== form).flatMap((x) => { const best = formState(hits, x, contextTf); return best ? [best.hit] : []; }) : []),
    [added, form, hits, contextTf],
  );
  const atr = useMemo(() => {
    return hit ? (scan.atr[hit.tf] ?? null) : null;
  }, [hit, scan.atr]);
  // 1206-A16 C: the price axis reaches the levels of the formation only after the user chose the formation in this view (a form button,
  // a hit on the chart, or "show" again after "hide") and while its drawings are visible. The end of the search alone does not move the axis:
  // before, the axis widened up to ×3.2 some seconds after the chart opened, also with hidden drawings (journal 2026-12-06-price-axis-not-tied-to-scan)
  const [scaleFocus, setScaleFocus] = useState<string | null>(null);
  const formationVisible = overlays.formations && !formHidden;
  const eyeOn = (x: ScanFormation) => (x === form ? !formHidden : added.includes(x));
  const priceRange = useMemo(() => (hit && formationVisible && scaleFocus === viewKey ? drawingPriceRange(hit.candidate) : null), [hit, formationVisible, scaleFocus, viewKey]);

  // Favorites (FRM-29): the search runs in the layout (FormationScanRunner), the page reads the store
  const found = useFavoritesScanStore((s) => s.results);
  const favoritesScanMs = useFavoritesScanStore((s) => s.scanMs);
  const hasFavorites = favorites.ready && favorites.symbols.length > 0;
  // 1207-A2.1: open trades of the record (Geçmiş) stay in "Zorunlu şartlar" until they end. While the favorites list is open, the record is scanned
  // again after each favorites scan; with the list closed nothing extra loads (the alarm search does not need the record)
  const historyTrend = useAnalysisPrefsStore((s) => s.trend);
  const historyRules = useAnalysisPrefsStore((s) => s.formationRules);
  const historySettings = useMemo<HistorySettings>(() => ({ trend: historyTrend, entryRule: entryRuleOn(), rules: historyRules }), [historyTrend, historyRules]);
  const scanSlot = useFavoritesScanStore((s) => Object.values(s.doneAt).reduce((a, b) => Math.max(a, b), 0));
  // 1218-A5.3: the record refreshes on its own M15 schedule while the list is open; it no longer depends on a favorites search (those are searched by hand now)
  const [historySlot, setHistorySlot] = useState(0);
  useEffect(() => {
    if (!sidebar.favoritesOpen) return;
    const update = () => setHistorySlot(Math.floor(now() / 900) * 900);
    update();
    const timer = setInterval(update, 30_000);
    return () => clearInterval(timer);
  }, [sidebar.favoritesOpen, now]);
  useFormationHistorySync({ active: favorites.ready && favorites.symbols.length > 0 && sidebar.favoritesOpen, accountId, symbols: favorites.symbols, settings: historySettings, offsetSec, tick: historySlot });
  const historyCopy = useFormationHistoryStore((s) => (accountId ? s.caches[accountId]?.byKey[setKeyOf(historySettings)] : undefined));
  // 1207-A3.3: the browser copy can be old when the list opens (the sync runs only while it is open); open trades count only from a copy read after that moment
  const listOpenedAt = useFormationHistoryStore((s) => (accountId ? (s.activeSince[`${accountId}|${setKeyOf(historySettings)}`] ?? null) : null));
  const freshRows = historyCopy && listOpenedAt !== null && historyCopy.fetchedAt >= listOpenedAt ? historyCopy.rows : undefined;
  const openTrades = useMemo<OpenTrade[]>(() => {
    const fav = new Set(favorites.symbols);
    return openRows(freshRows ?? []).filter((r) => fav.has(r.symbol));
  }, [freshRows, favorites.symbols]);
  const results = useMemo(
    () => withOpenTrades(Object.fromEntries(favorites.symbols.filter((s) => found[s]).map((s) => [s, found[s]])), openTrades),
    [favorites.symbols, found, openTrades],
  );
  // From lg the card lives in the right rail and its panel (1107-A21.22); below lg it floats over the chart as before
  const wide = useMediaQuery('(min-width: 1024px)');
  // 1201-A1.5: the button "Kart" opens and closes only the card and reopens the tab that was open last (stored in the sidebar state).
  // UI-45: "Favoriler" and "Bildirimler" share one place; closing either also closes the card
  const toggleRail = (group: 'card' | 'favorites' | 'notifications') => {
    if (group === 'card') sidebar.setCard(!sidebar.cardOpen);
    else if (group === 'notifications' ? sidebar.notificationsOpen : sidebar.favoritesOpen) sidebar.closeSide();
    else if (group === 'notifications') sidebar.openNotifications();
    else sidebar.setFavorites(true);
  };
  const [formFilter, setFormFilter] = useState<ScanFormation | null>(null);
  const favTf: ContextTimeframe = contextTf ?? 'H4';
  // 1207-A2: order of the steps: kind ("Zorunlu şartlar", "Takip"), formation, then a timeframe as an optional filter (none = all four).
  // The choice stays in the browser; the chart changes its timeframe only on a click on a product.
  const favView = useFavoritesView();
  const formScope = useMemo<FavoritesScope>(() => ({ tf: 'ALL', mode: favView.mode }), [favView.mode]);
  // A formation that the kind does not have no longer applies
  const filter = formFilter && formedSummary(results, formScope).some((x) => x.form === formFilter) ? formFilter : null;
  // A timeframe without the formation (or without any formation) no longer applies
  const favPickedTf = favView.tf && formedSummary(results, { tf: favView.tf, mode: favView.mode }).some((x) => filter === null || x.form === filter) ? favView.tf : null;
  const favScope = useMemo<FavoritesScope>(() => ({ tf: favPickedTf ?? 'ALL', mode: favView.mode }), [favPickedTf, favView.mode]);
  const rows = useMemo(() => favoriteSymbols(favorites.symbols, results, favScope, filter), [favorites.symbols, results, favScope, filter]);
  // 1207-A2: "YENİ" = valid in the latest favorites scan (the record does not know it yet, or it became valid in this M15 slot); age from the moment "valid"
  const favAges = useMemo(() => {
    if (favScope.mode !== 'valid') return undefined;
    const out: Record<string, { validAt: number | null; isNew: boolean }> = {};
    for (const symbol of rows) {
      const at = newestValidAt(results[symbol], favScope, filter);
      if (at === null) continue;
      // 1207-A3.1: before the first favorites scan (slot 0) nothing is new; else every recorded trade would count as new
      out[symbol] = { validAt: Number.isFinite(at) ? at : null, isNew: scanSlot > 0 && (!Number.isFinite(at) || at >= scanSlot) };
    }
    return out;
  }, [rows, results, favScope, filter, scanSlot]);
  /** Opens a favorite in the chart: product, formation and timeframe; `byFilter` = the formation button chose it, the panel stays open below 1024 px */
  const showFavorite = (next: string, form: ScanFormation | null, byFilter = false, scope: FavoritesScope = favScope) => {
    clearSelection();
    // Favorites apply live: a click in a past view opens the product live (FRM-38)
    if (pastAt !== null) setAt(null);
    setSymbol(next);
    // With a timeframe (1207-A2): that timeframe; without: the chart timeframe if the formation is there, else the highest one with it
    const target = favoriteTarget(results[next], scope, form, contextTf);
    if (target) setView(target);
    else if (byFilter && form) setView({ form });
    // Unter 1024 px liegt die Karte über dem Chart
    if (window.innerWidth < 1024) {
      if (!byFilter) sidebar.close();
    }
    // 1201-A1.1/.3: from lg the card opens beside the favorites (tab "conditions" if it was closed) and stays open on another product
    else if (!sidebar.cardOpen) sidebar.showCard('conditions');
  };
  /** 1216-A12: a cell of the opened favorite: the product in this timeframe with only this formation (the kind of the hit decides the scope) */
  const showStripCell = (next: string, formOf: ScanFormation, tf: ContextTimeframe) => {
    const hit = results[next]?.find((h) => h.form === formOf && h.tf === tf);
    showFavorite(next, formOf, false, { tf, mode: hit?.watchOnly ? 'watch' : 'all' });
  };
  const pickFavoriteForm = (next: ScanFormation) => {
    if (filter === next) {
      setFormFilter(null);
      return;
    }
    setFormFilter(next);
    setActive(null);
    // 1204: the first product of the filtered table opens at once; a chosen timeframe without this formation no longer applies (1207-A2)
    const keepTf = favView.tf !== null && formedSummary(results, { tf: favView.tf, mode: favView.mode }).some((x) => x.form === next);
    const scope: FavoritesScope = keepTf && favView.tf ? { tf: favView.tf, mode: favView.mode } : formScope;
    if (!keepTf && favView.tf !== null) favView.clearTf();
    const first = favoriteSymbols(favorites.symbols, results, scope, next)[0];
    if (first) showFavorite(first, next, true, scope);
    else setView({ form: next });
  };
  const openFavorite = (next: string) => {
    // 1201-A1.2: from lg a second click on the product whose card is open closes the card; the chart and the selected row stay.
    // 1214-A1: a chosen timeframe that the chart does not show is a request to change the chart, not to close the card
    const tfDiffers = favPickedTf !== null && favPickedTf !== timeframe;
    if (wide && sidebar.cardOpen && !tfDiffers && urlSymbol?.toUpperCase() === next.toUpperCase()) {
      sidebar.setCard(false);
      return;
    }
    showFavorite(next, filter);
  };
  // Fenster „Geçmiş“ (1202-A3): Favoriler-Liste bleibt, das Fenster liest die Aufzeichnung des Kontos
  const [historyOpen, setHistoryOpen] = useState(false);
  // 1202-A3.22: Klick auf eine Zeile öffnet den Chart in der Zeiteinheit der Formation, zum Schluss der Endkerze; die Karte öffnet wie bei einem Favoriten
  const openHistoryRow = (row: HistoryRow, closeAt: number) => {
    setHistoryOpen(false);
    clearSelection();
    setSymbol(row.symbol);
    setView({ form: row.form, tf: row.tf });
    setAt(formatAt(closeAt));
    if (window.innerWidth < 1024) sidebar.close();
    else if (!sidebar.cardOpen) sidebar.showCard('conditions');
  };
  const favoriteViews = hasFavorites
    ? {
        timeframes: <FavoritesTimeframes results={results} scope={favScope} form={filter} onTimeframe={favView.toggleTf} />,
        modes: <FavoritesModes mode={favView.mode} onToggle={favView.toggleMode} onHistory={() => setHistoryOpen((v) => !v)} historyOpen={historyOpen} />,
        forms: <FavoritesForms results={results} scope={formScope} filter={filter} onForm={pickFavoriteForm} />,
      }
    : null;
  // Only in the e2e build (NEXT_PUBLIC_E2E_SWITCHES) and only when the test fixture asks: the favorites are searched by hand (1218-A1), tests need their results
  const favoritesKeyForTests = favorites.symbols.join('|');
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_E2E_SWITCHES !== '1' || !(window as unknown as { __e2eScanFavorites?: boolean }).__e2eScanFavorites) return;
    if (!accountId || !favorites.ready || !favoritesKeyForTests) return;
    // The alarm search looks for its own products (bell, "Alle Favoriten"): the tests of the alarm count those searches, so they stay out
    const alarm = alarmSnapshot();
    const own = new Set(alarm.enabled);
    const byAlarm = alarm.favoritesEnabled.includes(accountId);
    const symbols = favoritesKeyForTests.split('|').filter((x) => !byAlarm && !own.has(`${accountId}|${x}`));
    if (symbols.length > 0) void runAllFavorites(accountId, symbols, offsetSec);
  }, [accountId, favorites.ready, favoritesKeyForTests, offsetSec]);
  // Die Glocke steht in der App-Leiste (UI-40); sie braucht Konto und Vergangenheits-Stand dieser Seite
  usePublishChartBell({ accountId, past: pastAt !== null, loading: false });
  // Rechtsklick auf die freie Chartfläche: Alarm für das Produkt des Charts (1202-A3, M12)
  const chartAlarm = useChartAlarmMenu(accountId, accepted);

  // Image of the formation (shot): candles with the drawings
  const captureRef = useRef<(() => Promise<ChartPicture>) | null>(null);
  const registerCapture = useCallback((capture: (() => Promise<ChartPicture>) | null) => {
    captureRef.current = capture;
  }, []);
  const shot = hit && urlSymbol && scan.scanAt !== null && !scan.loading ? { hit, symbol: urlSymbol, scanAt: scan.scanAt } : null;
  const makeShotImage = async () => {
    const capture = captureRef.current;
    if (!shot || !capture) throw new Error('chart is not ready');
    const shotData = buildShotData({ hit: shot.hit, symbol: shot.symbol, stamp: pastAt !== null ? t('formation.asof.stamp', { time: format.mt5DateTime(shot.scanAt) }) : format.mt5DateTime(shot.scanAt), locale, rules: historyRules, t, number: format.number });
    return shotBlob(composeShot({ picture: await capture(), data: shotData }));
  };

  const onTimeframe = (next: ChartTimeframe) => {
    setActive(null);
    setPicked(null);
    setView({ tf: next });
  };
  // Green badges: valid formations per timeframe, once per formation (as the cells of the card below). Forming ones do not count
  const stripData = useMemo(() => stripRows(formedHits(hits)), [hits]);
  const validTotals = useMemo(() => stripTotals(stripData), [stripData]);
  const tfCounts = validTotals as Partial<Record<ChartTimeframe, number>>;

  // 1216-A12: card "Formasyonlar" (formation × timeframe strip of the product); stays open when the product changes, the content follows
  const [stripOpen, setStripOpen] = useState(false);
  const stripBtnRef = useRef<HTMLButtonElement>(null);
  const stripTotal = CONTEXT_TIMEFRAMES.reduce((sum, x) => sum + validTotals[x], 0);
  /** A cell of the card: the chart goes to its timeframe and shows only this formation (as the history row and the formation name do) */
  const pickStripCell = (next: ScanFormation, tf: ContextTimeframe) => {
    setStripOpen(false);
    setActive(null);
    setPicked(null);
    setScaleFocus(viewKeyOf(tf));
    setAdded([]);
    setView({ form: next, tf });
    if (next === form && tf === contextTf && formHidden) setHide(false);
  };

  // Telefon-Anordnung (UI-39, 1224-A18): dieselben Bauteile, andere Plätze (PhoneTopBar, Spalten und untere Leiste in ChartPage).
  const symbolSelect = (
    <FormationSymbolSelect
      // The slot of the top bar already limits the width on the phone; a second 42 % would leave no room for the name
      className="@max-[30rem]/formation-main:max-w-full!"
      accountId={accountId}
      value={urlSymbol}
      onChange={(next) => {
        clearSelection();
        setSymbol(next);
      }}
    />
  );
  const formationActions = (
    <FormationActions
      {...(formationTf ? {} : { enabled: false as const, disabledHint: { asOf: t('formation.asof.offTf.hint'), shot: t('formation.shot.offTf.hint') } })}
      showAsOf
      pastAt={pastAt}
      tfSec={tfSec}
      now={now}
      onAsOf={setAt}
      shotReady={shot !== null}
      makeShotImage={makeShotImage}
      shotFileName={shot ? shotFileName(shot.hit, shot.symbol, shot.scanAt) : ''}
    />
  );
  const foundBadge = foundNow && (
    <Badge tone="success" role="status" hint={t('chart.formation.found.hint')} className="h-6 shrink-0 tabular-nums" data-testid="formation-found">
      {t('chart.formation.found', { count: foundNow.count, tf: foundNow.tf, tfCount: foundNow.tfCount })}
    </Badge>
  );
  const forms = contextTf ? (
    <>
      {foundBadge}
      <FormationForms
        hits={hits}
        tf={contextTf}
        form={form}
        onForm={(next) => {
          // 1215-A1.3: a name shows only this formation (also the selected one: it shows again and the added ones leave)
          setActive(null);
          setPicked(null);
          setScaleFocus(viewKey);
          setAdded([]);
          setView({ form: next });
          if (next === form && formHidden) setHide(false);
        }}
        eyeOn={eyeOn}
        onEye={(x) => {
          if (x === form) {
            if (formHidden) setScaleFocus(viewKey);
            setHide(!formHidden);
          } else setAdded(added.includes(x) ? added.filter((y) => y !== x) : [...added, x]);
        }}
        onlyWithHits
        emptyNote={emptyState ? { state: emptyState, text: t(EMPTY_NOTE[emptyState]) } : undefined}
        optionHint={({ form: name, count }) => t('formation.form.optionTf.hint', { form: name, count })}
      />
      {phoneLayout && stateNow === 'stale' && <StaleMark />}
      {!phoneLayout && scanSymbol && <FormationScanControl state={stateNow} symbol={scanSymbol} tf={contextTf} lastAt={symMarks[contextTf]?.savedAt || null} onSearch={() => searchTfs([contextTf])} />}
    </>
  ) : (
    <>
      {foundBadge}
      <span className="px-1 text-xs text-muted-foreground" data-testid="formation-forms-empty">{t('chart.formation.onlyTf')}</span>
    </>
  );

  const notices = (
    <>
      <DockPhone onChange={setDockPhone} />
      {offsetSec !== null && (
        <ChartNotice info>
          <Badge tone="info" hint={t('analysis.clock.badge.hint')} data-testid="broker-clock">{t('analysis.clock.badge', { offset: formatOffset(offsetSec) })}</Badge>
        </ChartNotice>
      )}
      {chrome.notices}
      {pastAt !== null && (
        <ChartNotice info={!scan.hasGaps}>
          <Badge tone="warning" hint={t('formation.asof.menu.hint')} data-testid="formation-asof-notice">{t('formation.asof.notice', { time: format.mt5DateTime(pastAt) })}</Badge>
          {scan.hasGaps && <Badge tone="warning" hint={t('formation.asof.menu.hint')} data-testid="formation-asof-gap">{t('formation.asof.gap')}</Badge>}
        </ChartNotice>
      )}
      {!formationTf && (
        <ChartNotice info>
          <OffTfNotice text={t('chart.formation.offTf')} />
        </ChartNotice>
      )}
      {!urlSymbol && zones && (
        <ChartNotice info>
          <DismissibleAlert tone="info" title={t('formation.noSymbol.title')}>{t('formation.noSymbol.text')}</DismissibleAlert>
        </ChartNotice>
      )}
      {symbolsError && (
        <ChartNotice>
          <div data-testid="formation-symbols-error"><DismissibleAlert tone="warning" dismissKey={symbolsError} title={t('formation.symbols.failed')}>{symbolsError}</DismissibleAlert></div>
        </ChartNotice>
      )}
      {urlSymbol && listMine && !isLoading && !accepted && (
        <ChartNotice>
          <DismissibleAlert tone="warning" dismissKey={urlSymbol} title={t('cw.invalidSymbol')} />
        </ChartNotice>
      )}
      {d1.error && (
        <ChartNotice>
          <DismissibleAlert tone="danger" dismissKey={d1.error} title={t('analysis.chart.loadFailed')}>{d1.error}</DismissibleAlert>
        </ChartNotice>
      )}
      {zoneId && zones && !zones.some((z) => z.id === zoneId) && (
        <ChartNotice>
          <DismissibleAlert tone="info" dismissKey={zoneId} title={t('chart.zone.notFound')}>{t('chart.zone.notFound.withAccount')}</DismissibleAlert>
        </ChartNotice>
      )}
      {scan.error && formationTf && (
        <ChartNotice>
          <DismissibleAlert tone="danger" dismissKey={scan.error} title={t('formation.scan.failed')}>{scan.error}</DismissibleAlert>
        </ChartNotice>
      )}
      {trend.error && (
        <ChartNotice>
          <DismissibleAlert tone="danger" dismissKey={trend.error} title={t('analysis.chart.loadFailed')}>{trend.error}</DismissibleAlert>
        </ChartNotice>
      )}
      {ratesData && data && (
        // Warnings only: the first page of "Tümü" gets no note (1216-A2.2), the left edge shows the loading; the area around lets clicks through to the chart
        <div data-notice="warn" className="pointer-events-none w-full max-w-md">
          <DataQualityBanner missing={dailyMissing ?? data.missing} dbFull={ratesData.dbFull} loadedFrom={ratesData.from} calendar={calendar !== null} limit={d1.data?.older === 'limit'} />
        </div>
      )}
      {d1.loading && <p data-notice="info" className="rounded-lg bg-background/95 p-2 text-sm text-muted-foreground">{t('analysis.chart.loading')}</p>}
    </>
  );

  // Card title: the symbol only, the formation shown on the chart beside it (1112-A1); with several setups the overview tab picks one
  const cardTitle = zone ? zone.symbol || '—' : (symbolKey ?? t('nav.chart'));
  // Trendfortsetzung: die Unterform des gewählten Kandidaten steht mit im Titel (0102-A4)
  const cardSub = hit?.form === 'TDF' ? tdfSubForm(hit.candidate.checks) : null;
  const cardForm = list.length > 0 && form ? [t(`formation.form.${form}` as MessageKey), ...(hit && cardSub ? [t(subFormKey(cardSub, hit.candidate.side))] : [])].join(' · ') : undefined;
  const noSetup = symbolKey && zones ? <NoSetupNote symbol={symbolKey} /> : null;
  const enteredCandidates = {
    infoOf: enteredCard.infoOf,
    onPill: enteredCard.open,
    keysOf: (h: ScanHit) => ({ order: orderKeyOf(h, scanSymbol ?? ''), trade: tradeKeyOf(h, scanSymbol ?? '') }),
    priceOf: (info: { mark: { order_price: number | null } | null }) => (info.mark?.order_price == null ? null : format.number(info.mark.order_price, scan.digits === null ? undefined : { minimumFractionDigits: scan.digits, maximumFractionDigits: scan.digits })),
  };
  // Zeile der Liste Girdiklerim: Produkt, Formation und Zeiteinheit wie ein Favorit; die Karte zeigt dann die Bedingungen
  const openEnteredRow = (mark: EnteredMark) => {
    clearSelection();
    if (pastAt !== null) setAt(null);
    setSymbol(mark.symbol);
    setView({ form: mark.form, tf: mark.tf });
    setPicked(`${mark.form}-${mark.tf}`);
    if (window.innerWidth < 1024) sidebar.setOpen(true);
    sidebar.selectTab('conditions');
  };
  const enteredNode = <EnteredTradesTab onPick={openEnteredRow} onBind={setBindItem} digits={(symbol) => (scanSymbol?.toUpperCase() === symbol.toUpperCase() ? scan.digits : null)} price={(symbol) => (scanSymbol?.toUpperCase() === symbol.toUpperCase() ? enteredPrice : null)} />;
  const conditionsNode = formationTf ? (
    <>
    <EnteredChoose symbol={scanSymbol} digits={scan.digits} />
    <FormationConditions entered={enteredCandidates} price={enteredPrice} list={list} hit={hit} loading={scan.loading} tf={favTf} digits={scan.digits} active={active} onSelect={(h) => { setScaleFocus(viewKeyOf(h.tf)); setPicked(`${h.form}-${h.tf}`); }} onActive={setActive} nowSec={now} noneSelected={form === null && formsWithHits.length > 0} manual={scanSymbol ? { symbol: scanSymbol, tf: contextTf, states: tfStates, counts: validTotals, onSearch: (x) => searchTfs([x]) } : undefined} />
    </>
  ) : (
    <p className="px-3 py-2 text-xs text-muted-foreground" data-testid="conditions-off-tf">{t('chart.formation.offTf')}</p>
  );
  const focusSymbol = () => document.querySelector<HTMLInputElement>('[data-testid="formation-symbol"] input')?.focus();
  const favoritesAdd = <><FavoritesScanAllButton accountId={accountId} favorites={favorites.symbols} offsetSec={offsetSec} /><FavoritesAddButton onAdd={focusSymbol} /></>;
  const favoritesNode = (
    <FavoritesSidebar
      accountId={accountId}
      offsetSec={offsetSec}
      favorites={favorites.symbols}
      rows={rows}
      ages={favAges}
      nowSec={now}
      activeSymbol={urlSymbol}
      cardSymbol={wide && sidebar.cardOpen ? urlSymbol : null}
      timeframes={favoriteViews?.timeframes}
      modes={favoriteViews?.modes}
      forms={favoriteViews?.forms}
      asOfPast={pastAt !== null}
      formed={results}
      onStripPick={showStripCell}
      onPick={openFavorite}
      onToggle={favorites.toggle}
    />
  );
  const overviewNode = zone ? <SetupOverview accountId={accountId} zone={zone} timeframe={timeframe} onTimeframe={onTimeframe} prefs={prefs} data={ratesData} layers={layers} setups={setups} onSetup={setZone} /> : noSetup;
  const tradesNode = zone ? <SetupTrades accountId={accountId} data={ratesData} layers={layers} /> : noSetup;
  const card = (
    <ChartCard
      title={cardTitle}
      form={cardForm}
      open={sidebar.open}
      onOpenChange={sidebar.setOpen}
      tab={sidebar.tab}
      onTab={sidebar.selectTab}
      conditions={conditionsNode}
      favorites={
        <>
          <div className="flex shrink-0 justify-end px-1.5 pt-1.5">{favoritesAdd}</div>
          <div className="flex min-h-0 flex-1 flex-col" data-testid="favorites-panel">{favoritesNode}</div>
        </>
      }
      overview={overviewNode}
      trades={tradesNode}
      entered={enteredNode}
      enteredCount={enteredOpenCount}
    />
  );

  const shownData = shown ?? data;
  const stripButton = <StripButton buttonRef={stripBtnRef} open={stripOpen} total={stripTotal} onToggle={() => setStripOpen((v) => !v)} />;
  const timeframeSelect = <TimeframeSelect value={timeframe} onChange={onTimeframe} options={CHART_TIMEFRAMES} counts={tfCounts} states={tfStates} trailing={phoneLayout ? undefined : stripButton} />;
  // Der Broker schreibt manche Namen anders als die Adresse (EURUSDm): der Favorit trägt den Brokernamen
  const favoriteName = symbolDetailOf(details, urlSymbol)?.name ?? null;
  const drawn = shownData && accepted && mergedKey === contextKey;
  // Floating group: on the phone only with a past moment, else up to 106 rem container (in the band with the switch)
  const floatingGroup = compact ? (pastAt !== null && 'flex') || 'hidden' : 'flex @min-[106rem]/formation-main:hidden';
  let finalPoint = 'none';
  if (hit) finalPoint = hit.candidate.points[FINAL_POINT[hit.form]] ? 'done' : 'open';

  return (
    <ChartPage
      title={t('nav.chart')}
      testId="chart-page"
      pageProps={{ 'data-scan-ms': pendingChart ? '' : (scan.scanMs ?? ''), 'data-scan-runs': scan.scanRuns, 'data-rates-ready': scan.ratesReady ? 'true' : 'false', 'data-scan-memory': scan.fromMemory ? 'true' : 'false', 'data-favorites-scan-ms': favoritesScanMs ?? '' }}
      panelCount={wide ? ((sidebar.cardOpen ? 1 : 0) + (sidebar.favoritesOpen || (sidebar.notificationsOpen && pastAt === null) ? 1 : 0)) as 0 | 1 | 2 : 0}
      topBar={phoneLayout ? (
        <PhoneTopBar
          account={chrome.account}
          symbol={symbolSelect}
          favorite={<PhoneFavorite symbol={favoriteName} active={favoriteName !== null && favorites.isFavorite(favoriteName)} onToggle={() => { if (favoriteName) favorites.toggle(favoriteName); }} />}
          alarm={<PhoneAlarmBell accountId={accountId} pastView={pastAt !== null} />}
          timeframes={<>{timeframeSelect}<PhoneScanButton state={stateNow} symbol={scanSymbol} tf={contextTf} lastAt={(contextTf && symMarks[contextTf]?.savedAt) || null} onSearch={() => { if (contextTf) searchTfs([contextTf]); }} />{stripButton}</>}
          forms={forms}
          conditions={<FormationStatusChip hit={hit} open={sidebar.cardOpen && sidebar.cardTab === 'conditions'} onToggle={() => sidebar.toggleCardTab('conditions')} />}
          range={chrome.range}
          moment={<>{formationActions}<LicenseInfo /></>}
        />
      ) : (
        <ChartTopBar
          account={chrome.account}
          target={symbolSelect}
          timeframes={timeframeSelect}
          forms={forms}
          range={chrome.range}
          tools={<>{formationActions}<LicenseInfo /></>}
        />
      )}
      phoneRight={
        <>
          <PhoneButton kind="side" id="favorites" icon={<Bookmark aria-hidden="true" />} wrapperClassName="w-full" active={sidebar.open && sidebar.tab === 'favorites'} hint={t('chart.card.favorites.hint')} aria-expanded={sidebar.open && sidebar.tab === 'favorites'} data-testid="phone-favorites" onClick={() => { if (sidebar.open && sidebar.tab === 'favorites') sidebar.close(); else sidebar.selectTab('favorites'); }} />
          <PhoneButton kind="side" id="card" icon={<LayoutList aria-hidden="true" />} wrapperClassName="w-full" active={sidebar.open && sidebar.tab !== 'favorites'} hint={t('chart.card.open.hint')} aria-label={t('chart.card.open')} aria-expanded={sidebar.open && sidebar.tab !== 'favorites'} data-testid="chart-card-open" onClick={() => { if (sidebar.open && sidebar.tab !== 'favorites') sidebar.close(); else sidebar.selectTab(sidebar.cardTab); }} />
        </>
      }
      surface={
        <div className="absolute inset-0" data-testid="free-chart-panel" data-alarm-symbol={accepted ?? ''} onContextMenu={chartAlarm.onContextMenu}>
          {drawn && (
            <ChartView
              key={contextKey}
              workspace={{ key: contextKey, symbol: accepted, view: 'free', systemRsi: true, syncIdentity: { source, account: accountId, symbol: accepted } }}
              timeframe={timeframe}
              formationLayers={null}
              setupLayers={<SetupSwitches idPrefix="layer" legendLayers={layers.legendLayers} prefs={prefs} />}
              viewActions={formationTf ? <FormationDrawingsToggle contextKey={contextKey} visible={overlays.formations} /> : undefined}
              modeSettings={<FormationLineTable />}
              data={shownData}
              timeframeSec={tfSec}
              until={pastAt ?? (calendar ? barEnd(calendar, shownData.bars.at(-1)?.time ?? 0) : undefined)}
              pastUntil={pastAt}
              digits={ratesData?.digits ?? null}
              viewKey={viewKey}
              fitOnce={fitOnce}
              onFitted={onFitted}
              band={zone ? layers.band : null}
              lines={zone && pastAt === null ? layers.lines : []}
              markers={zone ? layers.markers : []}
              links={zone ? layers.links : []}
              fractals={zone ? layers.fractals : []}
              notes={zone ? layers.notes : undefined}
              focus={zone ? layers.focus : null}
              live={live}
              trendPath={trend}
              toolbarActions={<TrendToggle timeframe={timeframe} size="xs" />}
              priceClockOffsetSec={wide && pastAt === null && offsetSec !== null ? offsetSec : null}
              clockNow={calendar || pastAt !== null || offsetSec === null || ratesData?.liveFrom == null ? null : now()}
              onNeedOlder={pastAt === null ? d1.loadOlder : undefined}
              olderEdge={olderEdge}
              runningBar={runningBar}
              priceRange={priceRange}
              surfaceProps={{ 'data-testid': 'formation-chart', 'data-final-point': finalPoint }}
              renderOverlay={
                formationTf && contextTf && (hit || others.length > 0)
                  ? (scene) => (
                      <FormationLayer scene={scene} hit={hit} tf={contextTf} selectedHidden={formHidden} bars={signalBars.length > 0 ? signalBars : NO_BARS} points={shownData.points} running={scan.running[contextTf]} asOf={pastAt !== null} active={active} onActive={setActive} onCapture={registerCapture} onPriceBottom={setPriceBottom} visible={overlays.formations} rsiVisible={overlays.rsi && rsiMatches} others={others} workspaceKey={contextKey} onSelectHit={(h: ScanHit) => {
                        // 1215-A1.8: a click on the badge of an added formation selects it; what is on the chart stays
                        const keep = added.filter((x) => x !== h.form);
                        setAdded(hit && form && !formHidden && form !== h.form ? [...keep, form] : keep);
                        setScaleFocus(viewKeyOf(h.tf));
                        setView({ form: h.form, tf: h.tf });
                        setPicked(`${h.form}-${h.tf}`);
                      }} onLineClick={wide ? () => sidebar.toggleCardTab('conditions') : undefined} atr={atr} symbol={accepted ?? urlSymbol} entered={hit ? { info: enteredCard.infoOf(hit), onOpen: (x, y) => enteredCard.openAt(hit, x, y) } : undefined} />
                    )
                  : undefined
              }
              fullscreenOfPage
            />
          )}
          {chartAlarm.node}
        </div>
      }
      notices={null}
      floating={
        <>
          {/* innerhalb der Seite: im Vollbild (`data-chart-page`) portalt das Fenster dorthin */}
          <FormationRulesHelpWindow form={hit?.form ?? null} />
          <EnteredBindWindow item={bindItem} onClose={() => setBindItem(null)} digitsOf={(symbol) => (scanSymbol?.toUpperCase() === symbol.toUpperCase() ? scan.digits : null)} />
          {enteredCard.balloon && scanSymbol && <EnteredTradeAsk balloon={enteredCard.balloon} symbol={scanSymbol} digits={scan.digits} card={enteredCard} />}
          <FormationHistoryWindow open={historyOpen} onClose={() => setHistoryOpen(false)} accountId={accountId} symbols={favorites.symbols} offsetSec={offsetSec} onPick={openHistoryRow} />
          <ChartOverlays notices={notices} empty={!drawn}>{!wide && card}</ChartOverlays>
          {stripOpen && accepted && <FormationStripCard symbol={accepted} rows={stripData} totals={validTotals} onPick={pickStripCell} onClose={() => setStripOpen(false)} anchorRef={stripBtnRef} />}
          {/* Phone: the card starts closed; this button opens it (board 4). It sits outside the dock, so it does not take room from the tool packages */}
          {!phoneLayout && <div className="pointer-events-auto absolute right-3 top-[calc(var(--chart-top,0px)+0.5rem)] z-[51] lg:hidden"><Button size="icon-sm" variant="outline" className="bg-background" hint={t('chart.card.open.hint')} aria-label={t('chart.card.open')} aria-expanded={sidebar.open} data-testid="chart-card-open" onClick={() => sidebar.setOpen(!sidebar.open)}><PanelRight size={15} aria-hidden="true" /></Button></div>}
          {formationTf && (
            // Schwebende Gruppe: unter 106 rem Container (und auf dem Handy) die Schritte, im Band 91 bis 106 rem auch der Schalter (UI-15)
            <div className={cn('pointer-events-none absolute bottom-3 right-16 phone:bottom-[calc(var(--stage-bottom,0px)+0.75rem)] phone:right-[calc(var(--stage-right,0px)+4rem)] z-20 items-center gap-1', floatingGroup)} data-testid="formation-asof-floating">
              <FormationAsOf float pastAt={pastAt} now={now} onChange={setAt} />
              <FormationAsOfSteps float pastAt={pastAt} tfSec={tfSec} now={now} onChange={setAt} />
            </div>
          )}
          {formationTf && hit && !formHidden && (
            <ul className={`pointer-events-none absolute max-lg:mt-(--chart-top) left-[64px] phone:left-[calc(var(--stage-left,0px)+0.5rem)] right-20 z-10 hidden w-fit max-w-[calc(100%-6rem)] flex-wrap gap-x-3 gap-y-1 rounded-lg border border-border bg-background/90 px-3 py-2 text-[11px] text-muted-foreground min-[900px]:flex ${priceBottom > 0 ? '' : 'invisible'}`} style={{ top: priceBottom - 8, transform: 'translateY(-100%)' }} data-testid="formation-legend">
              {drawsZigzag(hit.candidate) && <li>{t('formation.legend.zigzag', { points: Object.entries(hit.candidate.points).sort(([, a], [, b]) => a.time - b.time).map(([name]) => name).join('–') })}</li>}
              <li>{t('formation.legend.ratio')}</li>
              <li>{t(`formation.legend.${targetLegendOf(hit.candidate, hit.form)}`, { point: FINAL_POINT[hit.form] })}</li>
              <li>{t('formation.legend.zone')}</li>
              <li>{t('formation.legend.rsi')}</li>
            </ul>
          )}
        </>
      }
      panel={
        wide ? (
          <ChartSideRail
            title={cardTitle}
            form={cardForm}
            cardOpen={sidebar.cardOpen}
            favoritesOpen={sidebar.favoritesOpen}
            alarm={{ accountId, pastView: pastAt !== null, open: sidebar.notificationsOpen, onOpen: sidebar.openNotifications, onOpenEntry: () => sidebar.showCard('conditions') }}
            tab={sidebar.cardTab}
            onToggle={toggleRail}
            onTab={sidebar.selectCardTab}
            conditions={conditionsNode}
            favorites={favoritesNode}
            favoritesAction={<><FavoritesScanAllButton compact accountId={accountId} favorites={favorites.symbols} offsetSec={offsetSec} /><FavoritesAddButton compact onAdd={focusSymbol} /></>}
            overview={overviewNode}
            trades={tradesNode}
            entered={enteredNode}
            enteredCount={enteredOpenCount}
          />
        ) : null
      }
    />
  );
}
