'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ChartTimeframe } from '@/lib/analysis/candles';
import { buildChartUrl, parseChartUrl, type ChartRange, type ChartUrlChange } from '@/lib/chart/chartUrl';
import { useChartPrefsStore } from '@/store/useChartPrefsStore';
import { SCAN_FORMATIONS, type ScanFormation } from '@/lib/formation/scan';

/**
 * State of the one chart in the URL (plan 1107-A21): `/chart?account=&symbol=&zone=&tf=&form=&at=&range=`; `/stats` uses the same
 * address. The reading and writing rules are the pure functions of `lib/chart/chartUrl.ts` (`mode` and `tab` are ignored on read and removed on every write).
 * A change replaces the history entry. `router.replace` acts with the next render, so several changes in one pass build on the last sent address.
 * `/backtest` keeps its own hook (`useAnalysisParams`, default range `last30`).
 */
export function useChartParams() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = params.toString();
  const pending = useRef<string | null>(null);
  useEffect(() => {
    pending.current = null;
  }, [current]);

  // The user's default timeframe (Settings → Chart) counts when the address has no `tf`; a change of it re-reads the address
  const defaultTf = useChartPrefsStore((s) => s.tf);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- defaultTf is read inside parseChartUrl through the store
  const state = useMemo(() => parseChartUrl(new URLSearchParams(current)), [current, defaultTf]);
  const form: ScanFormation | null = (SCAN_FORMATIONS as readonly string[]).includes(state.form ?? '') ? (state.form as ScanFormation) : null;

  const write = useCallback(
    (change: ChartUrlChange) => {
      const base = new URLSearchParams(pending.current ?? current);
      const query = buildChartUrl(base, change).toString();
      if (query === (pending.current ?? current)) return;
      pending.current = query;
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [current, pathname, router],
  );

  // An old `tab=` (UI-23: /chart?tab=stats leads to /stats) leaves the address at once, not only with the next write
  const hasTab = params.has('tab');
  useEffect(() => {
    if (hasTab) write({});
  }, [hasTab, write]);

  // Symbol names are per broker (XAUUSD, XAUUSD.m): a new account starts again with its own first setup (1215-A1.1: also without `form` and `hide`)
  const setAccount = useCallback((account: string) => write({ account, zone: null, symbol: null, at: null, form: null, hide: false }), [write]);
  // The account from the store goes into the address (page opened without ?account=); everything else stays
  const adoptAccount = useCallback((account: string) => write({ account }), [write]);
  // The worker has no accounts at all: the account of an old link and everything that belongs to it leave the address (1227-A1)
  const dropAccount = useCallback(() => write({ account: null, zone: null, symbol: null, at: null, form: null, hide: false }), [write]);
  const setSymbol = useCallback((symbol: string) => write({ symbol, zone: null, form: null, hide: false }), [write]);
  // 1215-A1.1: a new symbol starts without `form` and `hide`; a caller that moves symbol and formation together writes the formation after it (same pending address)
  const setZone = useCallback((zone: string | null) => write({ zone }), [write]);
  const setTimeframe = useCallback((tf: ChartTimeframe) => write({ tf }), [write]);
  const setForm = useCallback((value: ScanFormation | null) => write({ form: value }), [write]);
  const setHide = useCallback((hide: boolean) => write({ hide }), [write]);
  // null = live (the parameter goes away)
  const setAt = useCallback((at: string | null) => write({ at }), [write]);
  const setRange = useCallback((range: ChartRange) => write({ range }), [write]);
  /** A view change in one call: a timeframe and/or a formation (`tf` without formations drops `form` and `at`, 1107-A21.9) */
  const setView = useCallback((next: { tf?: ChartTimeframe; form?: ScanFormation }) => write(next), [write]);

  return {
    accountId: state.account,
    symbol: state.symbol,
    zoneId: state.zone,
    timeframe: state.tf,
    form,
    atParam: state.at,
    hide: state.hide,
    range: state.range,
    setAccount,
    adoptAccount,
    dropAccount,
    setSymbol,
    setZone,
    setTimeframe,
    setForm,
    setHide,
    setAt,
    setRange,
    setView,
  };
}
