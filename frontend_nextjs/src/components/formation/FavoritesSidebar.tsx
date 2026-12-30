'use client';

import { useEffect, useState, useSyncExternalStore, type ComponentProps, type MouseEvent, type ReactNode } from 'react';
import { AlertTriangle, Bell, ChevronRight, Loader2, Plus } from 'lucide-react';
import { ScanIcon } from '@/components/formation/ScanIcon';
import { TfChips } from '@/components/formation/TfChips';
import { serverSnapshot, snapshot, subscribe } from '@/lib/formation/alarmStore';
import { MANUAL_TFS, stampText, tfState, type TfState } from '@/lib/formation/manualScan';
import { runAllFavorites, runManualSymbol, stopAllFavorites } from '@/lib/formation/manualRun';
import { markKey, useManualScanStore } from '@/store/useManualScanStore';
import { manualSymbolKey } from '@/lib/formation/manualScan';
import { useSymbolAlarmMenu } from '@/components/formation/SymbolAlarmMenu';
import { FavoriteFlag } from '@/components/formation/FormationSelectors';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { useFavoriteQuotes } from '@/hooks/useFavoriteQuotes';
import { useLongPress } from '@/hooks/useLongPress';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { cn } from '@/lib/utils';
import type { Quote } from '@/services/marketApi';
import { useFavoritesScanStore } from '@/store/useFavoritesScanStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { ageText } from '@/components/formation/ageText';
import { StripRows } from '@/components/formation/FormationStrip';
import type { ContextTimeframe } from '@/lib/formation/params';
import type { FormedBySymbol, ScanFormation } from '@/lib/formation/scan';
import { stripRows } from '@/lib/formation/stripRows';
import { symbolDetailOf } from '@/lib/symbolName';

function Change({ quote }: { quote: Quote | null | undefined }) {
  const format = useFormat();
  if (!quote || !quote.prev_close) return <span className="text-muted-foreground">—</span>;
  const diff = quote.last - quote.prev_close;
  const percent = (diff / quote.prev_close) * 100;
  const tone = { '1': 'text-success', '-1': 'text-danger', '0': 'text-muted-foreground' }[String(Math.sign(diff))];
  return (
    <span className={cn('flex flex-col items-end tabular-nums', tone)}>
      <span>{format.number(percent, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })}%</span>
      <span className="text-[10px] opacity-80">{format.number(diff, { minimumFractionDigits: quote.digits, maximumFractionDigits: quote.digits, signDisplay: 'exceptZero' })}</span>
    </span>
  );
}

/**
 * „Produkt hinzufügen“ steht in der Reiterleiste der Seitenleiste, solange der Reiter Favoriten offen ist.
 * compact: in der Kopfzeile des Favoritenpanels ab 1024 px so groß wie das X daneben, damit die Kopfzeile so niedrig ist wie die Titelzeile der Karte (1215-A1.2)
 */
export function FavoritesAddButton({ onAdd, compact = false }: { onAdd: () => void; compact?: boolean }) {
  const t = useT();
  return (
    <Button size={compact ? 'icon-xs' : 'icon-sm'} variant="ghost" className={cn(compact && 'rounded-md')} hint={t('formation.fav.add.hint')} aria-label={t('formation.fav.add')} data-testid="favorites-add" onClick={onAdd}>
      <Plus size={compact ? 14 : 15} />
    </Button>
  );
}

/**
 * "Search all favorites" (1218-A1), left of the "+" in the header of the panel: each product is searched on M15, H1, H4 and D1 one by one.
 * While it runs the icon gives way to a spinner and `n/N`; a click stops the search.
 */
export function FavoritesScanAllButton({ accountId, favorites, offsetSec, compact = false }: { accountId: string | null; favorites: readonly string[]; offsetSec: number | null; compact?: boolean }) {
  const t = useT();
  const all = useManualScanStore((s) => s.all);
  const lastAllAt = useManualScanStore((s) => s.lastAllAt);
  if (all) {
    return (
      <Button size="xs" variant="ghost" className="h-6 gap-1 rounded-md px-1.5" hint={t('formation.fav.all.stop.hint', all)} aria-label={t('formation.fav.all.stop.aria')} data-testid="favorites-scan-stop" onClick={stopAllFavorites}>
        <Loader2 size={14} className="motion-safe:animate-spin text-primary" aria-hidden="true" />
        <span className="font-mono tabular-nums" data-testid="favorites-scan-progress">{all.done}/{all.total}</span>
      </Button>
    );
  }
  return (
    <Button
      size={compact ? 'icon-xs' : 'icon-sm'}
      variant="ghost"
      className={cn(compact && 'rounded-md')}
      hint={t('formation.fav.all.hint', { last: lastAllAt ? stampText(lastAllAt) : t('formation.manual.never') })}
      aria-label={t('formation.fav.all.aria')}
      disabled={!accountId || favorites.length === 0}
      data-testid="favorites-scan-all"
      onClick={() => { if (accountId) void runAllFavorites(accountId, favorites, offsetSec); }}
    >
      <ScanIcon size={14} />
    </Button>
  );
}

/** Zeile mit Alarm-Menü: Rechtsklick, auf dem Telefon Langdruck (UI-39) */
function AlarmRow({ onMenu, className, ...rest }: Omit<ComponentProps<'div'>, 'onContextMenu'> & { onMenu: (event: MouseEvent) => void; [data: `data-${string}`]: unknown }) {
  const touch = useInPhoneFrame();
  return <div className={cn(className, touch && 'select-none [-webkit-touch-callout:none]')} {...rest} {...useLongPress(onMenu, touch)} />;
}

/**
 * Favoriten-Reiter der Seitenleiste (FRM-29, 1207-A2): Knöpfe „Zorunlu şartlar“ und „Takip“, Formations-Zeile, Zeitraum-Zeile, Tabelle. Die Zeilen kommen als Inhalt
 * von der Seite, damit sie sich mit der Kopfleiste über dem Chart nie doppeln. Die Preise werden nur abgefragt, solange die Leiste offen ist.
 */
export function FavoritesSidebar({ accountId, offsetSec = null, favorites, rows, ages, nowSec, activeSymbol, cardSymbol = null, timeframes, modes, forms, asOfPast = false, formed, onPick, onToggle, onStripPick }: {
  accountId: string;
  /** Brokeruhr für die Suche von Hand (1218-A1) */
  offsetSec?: number | null;
  /** Alle Favoriten (für Preise und Hinweise), `rows` = die Tabelle nach Filter */
  favorites: readonly string[];
  rows: readonly string[];
  /** 1207-A2, nur mit „Zorunlu şartlar“: je Produkt mit gültiger Formation der Moment „gültig“ (MT5-Sekunden, `null` = noch nicht aufgezeichnet) und ob er neu ist */
  ages?: Readonly<Record<string, { validAt: number | null; isNew: boolean }>>;
  /** Jetzt in MT5-Sekunden, für das Alter */
  nowSec?: () => number;
  activeSymbol: string | null;
  /** Product whose card is open beside the panel (1201-A1.8): its row gets the primary line and `aria-expanded` */
  cardSymbol?: string | null;
  timeframes: ReactNode;
  /** Knöpfe „Zorunlu şartlar“ und „Takip“ (welche Formationen zählen) */
  modes: ReactNode;
  forms: ReactNode;
  /** Die Seite zeigt einen Stand in der Vergangenheit: Favoriten bleiben live, die Marke sagt es (FRM-38) */
  asOfPast?: boolean;
  /** 1216-A12: Treffer je Produkt der Favoriten-Suche; ohne sie gibt es keinen Pfeil an der Zeile */
  formed?: FormedBySymbol;
  onPick: (symbol: string) => void;
  onToggle: (symbol: string) => void;
  /** 1216-A12: Zelle der aufgeklappten Leiste: Produkt in dieser Zeiteinheit, nur diese Formation */
  onStripPick?: (symbol: string, form: ScanFormation, tf: ContextTimeframe) => void;
}) {
  const t = useT();
  const format = useFormat();
  const details = useSettingsStore((s) => s.symbolDetails);
  const gaps = useFavoritesScanStore((s) => s.gaps);
  const progress = useFavoritesScanStore((s) => s.progress);
  // 1218-A1: marks of the manual search per product and timeframe; the results come from the store of the favorites
  const marks = useManualScanStore((s) => s.marks);
  const found = useFavoritesScanStore((s) => s.results);
  const alarmStored = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  /** The bell (or "Alle Favoriten" in the alarm table) is on: the alarm search looks for this product on every new M15 candle */
  const autoSearched = (symbol: string) => alarmStored.active && alarmStored.personalLoaded && (alarmStored.enabled.includes(`${accountId}|${symbol}`) || alarmStored.favoritesEnabled.includes(accountId));
  const viewOf = (symbol: string) => {
    const now = nowSec ? nowSec() : null;
    const hasData = found[symbol] !== undefined;
    const states = Object.fromEntries(MANUAL_TFS.map((tf) => [tf, tfState(marks[markKey(manualSymbolKey(accountId, symbol), tf)], tf, now, hasData)])) as Record<ContextTimeframe, TfState>;
    const counts = Object.fromEntries(MANUAL_TFS.map((tf) => [tf, (found[symbol] ?? []).filter((h) => h.tf === tf && !h.watchOnly).length])) as Record<ContextTimeframe, number>;
    const searchedTfs = MANUAL_TFS.filter((tf) => states[tf] === 'done' || states[tf] === 'stale');
    const lastAt = Math.max(0, ...MANUAL_TFS.map((tf) => marks[markKey(manualSymbolKey(accountId, symbol), tf)]?.savedAt ?? 0));
    return { states, counts, searchedTfs, busy: MANUAL_TFS.some((tf) => states[tf] === 'scanning'), stale: MANUAL_TFS.some((tf) => states[tf] === 'stale'), total: searchedTfs.reduce((sum, tf) => sum + counts[tf], 0), lastAt: lastAt || null };
  };
  const searchSymbol = (symbol: string, tfs: readonly ContextTimeframe[]) => { void runManualSymbol(accountId, symbol, tfs, offsetSec); };
  const { quotes, failed } = useFavoriteQuotes(accountId, favorites);
  const gapCount = favorites.filter((s) => gaps[s]).length;
  // Rechtsklick auf eine Zeile: Alarm für das Produkt (1202-A3); die Glocke zeigt einen eigenen Alarm
  const alarmMenu = useSymbolAlarmMenu(accountId);
  // 1216-A12: ein Produkt zur Zeit hat die Leiste Formation × Zeiteinheit offen
  const [stripSymbol, setStripSymbol] = useState<string | null>(null);
  // 1207-A3.2: the age of the rows moves on once a minute, also when nothing else changes
  const [, setMinute] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMinute((m) => m + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <aside className="flex h-full min-h-0 flex-col" data-testid="favorites-sidebar" aria-label={t('formation.fav.title')}>
      {favorites.length === 0 ? (
        <p className="p-3 text-xs text-muted-foreground" data-testid="favorites-empty">{t('formation.fav.empty')}</p>
      ) : (
        <>
          {asOfPast && (
            <Tooltip content={t('formation.fav.live.hint')} role="presentation" className="px-3 pt-2">
              <span className="inline-flex h-[18px] items-center rounded-[5px] border border-success/40 px-1.5 text-[10px] text-success" data-testid="favorites-live-tag">{t('formation.fav.live')}</span>
            </Tooltip>
          )}
          {modes && <div className="shrink-0 px-2 pb-1 pt-2">{modes}</div>}
          <div className="shrink-0">{forms}</div>
          <div className="shrink-0 border-b border-border px-2 pb-2">{timeframes}</div>
          {(progress || gapCount > 0 || failed) && (
            <div className="shrink-0 space-y-0.5 px-3 py-1 text-[10px] text-muted-foreground">
              {progress && (
                <p className="flex items-center gap-1" role="status" data-testid="favorites-progress">
                  <Loader2 size={11} className="animate-spin" /> {t('formation.fav.progress', progress)}
                </p>
              )}
              {gapCount > 0 && <p data-testid="favorites-gaps">{t('formation.fav.gaps', { count: gapCount })}</p>}
              {failed && <p data-testid="favorites-quotes-failed">{t('formation.fav.quotes.failed')}</p>}
            </div>
          )}
          <div className="grid shrink-0 grid-cols-[1rem_1fr_auto_3.5rem_2rem] gap-x-2 px-3 py-1 text-[10px] text-muted-foreground">
            <span />
            <span>{t('formation.fav.col.symbol')}</span>
            <span className="text-right">{t('formation.fav.col.last')}</span>
            <span className="text-right">{t('formation.fav.col.change')}</span>
            <span />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2" data-testid="favorites-table">
            {rows.map((symbol) => {
              const quote = quotes[symbol];
              const gap = gaps[symbol];
              const active = activeSymbol !== null && activeSymbol.toUpperCase() === symbol.toUpperCase();
              const stripOpen = stripSymbol === symbol;
              const cardOpen = cardSymbol !== null && cardSymbol.toUpperCase() === symbol.toUpperCase();
              const view = viewOf(symbol);
              const auto = autoSearched(symbol);
              const doneCount = view.searchedTfs.length;
              let rowState = 'none';
              if (view.busy) rowState = 'scanning';
              else if (view.stale) rowState = 'stale';
              else if (doneCount > 0) rowState = 'done';
              const scanHint = [
                t('formation.fav.row.scan.hint', { symbol, last: view.lastAt ? stampText(view.lastAt) : t('formation.manual.never') }),
                doneCount > 0 && doneCount < MANUAL_TFS.length ? t('formation.fav.row.partial', { done: doneCount }) : null,
                view.stale ? t('formation.manual.stale.line') : null,
                auto ? t('formation.fav.row.bell') : null,
              ].filter(Boolean).join('\n');
              return (
                <div key={symbol} data-testid="favorites-item">
                <AlarmRow className={cn('grid min-h-9 items-center gap-x-2 px-3', formed ? 'grid-cols-[1rem_1.25rem_1fr_auto]' : 'grid-cols-[1rem_1fr_auto]', active && 'bg-accent', cardOpen && 'shadow-[inset_2px_0_0_0_var(--primary)]')} data-testid="favorites-row" data-symbol={symbol} data-active={active} data-card-open={cardOpen} onMenu={(e) => alarmMenu.open(symbol, e)}>
                  <FavoriteFlag symbol={symbol} active onToggle={() => onToggle(symbol)} />
                  <Tooltip content={gap ? `${t('formation.fav.row.hint', { symbol })} ${t(`formation.fav.gap.${gap}.hint` as MessageKey)}` : t('formation.fav.row.hint', { symbol })} role="presentation" className={cn('min-w-0', formed ? 'col-start-3 row-start-1' : '')}>
                    <button
                      type="button"
                      onClick={() => onPick(symbol)}
                      aria-current={active ? 'true' : undefined}
                      aria-expanded={cardOpen}
                      className="grid w-full cursor-pointer grid-cols-[1fr_auto_3.5rem] items-center gap-x-2 py-1 text-left text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1 text-xs font-semibold">
                          <span className="truncate font-mono">{symbol}</span>
                          {alarmMenu.has(symbol) && (
                            <Tooltip content={t('formation.alarm.own.badge.hint')} role="presentation">
                              <span role="img" aria-label={t('formation.alarm.own.badge')} data-testid="favorites-row-alarm">
                                <Bell size={11} className="text-primary" />
                              </span>
                            </Tooltip>
                          )}
                          {ages?.[symbol]?.isNew && (
                            <Tooltip content={t('formation.fav.new.hint')} role="presentation">
                              <span className="rounded-[4px] bg-primary px-1 text-[9px] font-bold leading-[14px] text-primary-foreground" data-testid="favorites-row-new">{t('formation.fav.new')}</span>
                            </Tooltip>
                          )}
                          {gap && (
                            <span role="img" aria-label={t('formation.fav.gap')} data-testid="favorites-row-gap" data-gap={gap}>
                              <AlertTriangle size={11} className="text-warning" />
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {ages?.[symbol]?.validAt != null && nowSec && (
                            <span data-testid="favorites-row-age">{ageText(t, nowSec() - (ages[symbol].validAt ?? 0))}{symbolDetailOf(details, symbol)?.description ? ' · ' : ''}</span>
                          )}
                          {symbolDetailOf(details, symbol)?.description ?? ''}
                        </span>
                      </span>
                      <span className="text-right tabular-nums">{quote ? format.price(quote.last, quote.digits) : '—'}</span>
                      <span className="text-right"><Change quote={quote} /></span>
                    </button>
                  </Tooltip>
                  <Button
                    size="xs"
                    variant="outline"
                    className={cn('h-7 min-w-8 justify-center gap-0.5 rounded-md px-1', formed && 'col-start-4 row-start-1', view.stale && 'border-warning bg-warning/10 text-warning')}
                    hint={scanHint}
                    aria-label={t('formation.fav.row.scan.aria', { symbol })}
                    disabled={view.busy}
                    data-testid="favorites-row-scan"
                    data-state={rowState}
                    onClick={() => searchSymbol(symbol, MANUAL_TFS)}
                  >
                    {view.busy ? <Loader2 size={14} className="motion-safe:animate-spin text-primary" aria-hidden="true" /> : <ScanIcon size={14} />}
                    {doneCount > 0 && <span className={cn('text-[10px] font-semibold tabular-nums', view.stale ? 'text-warning' : 'text-success')} data-testid="favorites-row-total">{view.total}</span>}
                  </Button>
                  {formed && (
                    <Tooltip content={t('formation.strip.row.toggle.hint')} role="presentation" className="col-start-2 row-start-1">
                      <button
                        type="button"
                        aria-expanded={stripOpen}
                        aria-label={t(stripOpen ? 'formation.strip.row.close' : 'formation.strip.row.open', { symbol })}
                        data-testid="favorites-strip-toggle"
                        onClick={() => setStripSymbol(stripOpen ? null : symbol)}
                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ChevronRight size={13} aria-hidden="true" className={cn('transition-transform', stripOpen && 'rotate-90')} />
                      </button>
                    </Tooltip>
                  )}
                </AlarmRow>
                {formed && stripOpen && (
                  <div className="space-y-2 pb-2 pl-9 pr-3" data-testid="favorites-strip" data-symbol={symbol}>
                    <TfChips symbol={symbol} states={view.states} counts={view.counts} onPick={(tf) => searchSymbol(symbol, [tf])} />
                    {stripRows(formed[symbol]).length === 0
                      ? <p className="text-[11px] text-muted-foreground">{doneCount === 0 ? t('formation.fav.row.notSearched') : t('formation.fav.row.noneFound')}</p>
                      : <StripRows rows={stripRows(formed[symbol])} onPick={(form, tf) => onStripPick?.(symbol, form, tf)} searched={Object.fromEntries(MANUAL_TFS.map((tf) => [tf, view.states[tf] === 'done' || view.states[tf] === 'stale']))} />}
                  </div>
                )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {alarmMenu.node}
    </aside>
  );
}
