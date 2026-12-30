'use client';

import { useEffect, useState } from 'react';
import { ratesWindow, TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { openTradeMarks, statusUpdateOf } from '@/lib/formation/enteredTrade';
import { barsBeforeGap, isEnded, recheckLive } from '@/lib/formation/history';
import { heldOpenByPosition } from '@/lib/formation/mt5Match';
import { LOAD_DAYS } from '@/lib/formation/requests';
import { brokerNow, brokerToday, DAY_SEC, dayStart } from '@/lib/serverTime';
import { loadAll } from '@/hooks/useMarketRates';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';
import type { StatusBody } from '@/services/enteredTradesApi';

const SLOT_SEC = 15 * 60;

/**
 * „İşleme girdim“ (FRM-77): liest die Kennzeichen vom Worker (beim Öffnen und bei jedem Fokus) und rechnet den Stand jedes offenen Handels mit
 * `recheckLive` nach: beim Öffnen des Reiters und in jedem M15-Takt. Die Kerzen kommen vom gewählten Konto; ein Symbol, das der Broker anders nennt, liefert keinen Stand
 * (der Handel bleibt dann so, wie er geschrieben wurde). Ein Schluss-Stop zählt erst mit dem Schluss der Kerze (`recheckLive`, FRM-86). Der Worker nimmt Stände nur vorwärts an;
 * darum wird kein Stand von jenseits fehlender Kerzen geschrieben (`barsBeforeGap`, 1227-A3.40), auch nicht, wenn sie nur noch laden: der nächste Takt rechnet neu.
 */
export function useEnteredTradesSync({ accountId, offsetSec, tabOpen }: { accountId: string | null; offsetSec: number | null; tabOpen: boolean }) {
  const marks = useEnteredTradesStore((s) => s.marks);
  // Lesen: beim Öffnen und wenn das Fenster den Fokus zurückbekommt (ein zweites Gerät oder Profil hat geschrieben)
  useEffect(() => {
    const controller = new AbortController();
    void useEnteredTradesStore.getState().load(controller.signal);
    const onFocus = () => void useEnteredTradesStore.getState().load();
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  // M15-Takt
  const [slot, setSlot] = useState(() => Math.floor(Date.now() / 1000 / SLOT_SEC));
  useEffect(() => {
    const timer = setInterval(() => setSlot(Math.floor(Date.now() / 1000 / SLOT_SEC)), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Welche Kennzeichen offen sind, ändert den Lauf nur, wenn sich die Menge ändert (nicht bei jedem Stand-Schreiben)
  const openKey = marks === null ? '' : openTradeMarks(marks).map((m) => m.key).join('|');
  useEffect(() => {
    if (!accountId || offsetSec === null || openKey === '') return;
    const controller = new AbortController();
    const { signal } = controller;
    // Üst üste koşu olmaz: yeni koşu yalnız öncekini durduran temizlikten sonra başlar; durdurulan koşu yazmaz (`signal.aborted`)
    const run = async () => {
      const open = openTradeMarks(useEnteredTradesStore.getState().marks ?? []);
      const groups = new Map<string, typeof open>();
      for (const m of open) groups.set(`${m.symbol}|${m.tf}`, [...(groups.get(`${m.symbol}|${m.tf}`) ?? []), m]);
      const updates: StatusBody[] = [];
      const end = dayStart(brokerToday(offsetSec)) + DAY_SEC;
      for (const [id, list] of groups) {
        if (signal.aborted) return;
        const [symbol, tf] = id.split('|') as [string, keyof typeof TIMEFRAME_SEC & ('M15' | 'H1' | 'H4' | 'D1')];
        try {
          const from = Math.min(...list.map((m) => m.trade!.entry_time)) - LOAD_DAYS[tf] * DAY_SEC;
          const win = ratesWindow(from, end, TIMEFRAME_SEC[tf]);
          const res = await loadAll(accountId, { symbol, timeframe: tf, from: win.from, to: win.to, clean: true }, signal);
          if (res.bars.length === 0) continue;
          for (const m of list) {
            const next = recheckLive(m.trade!, barsBeforeGap(res.bars, res.missing, m.trade!.entry_time), brokerNow(offsetSec));
            const update = next && statusUpdateOf(m, next, res.digits);
            if (update) updates.push(update);
          }
        } catch {
          // Ein Produkt ohne Kerzen (anderer Brokername, Netz): sein Stand bleibt, die anderen laufen weiter
        }
      }
      // 1216-A9.5: ein an eine offene MT5-Position gebundener Handel endet erst mit der Position, auch wenn die Formation Stop oder Ziel erreicht
      const mt5 = useEnteredMt5Store.getState();
      const marksNow = useEnteredTradesStore.getState().marks ?? [];
      const writable = updates.filter((u) => !(isEnded(u.status, u.big_open, u.reentry_open) && mt5.accounts && heldOpenByPosition(u.key, mt5.accounts, mt5.links, marksNow)));
      if (!signal.aborted) await useEnteredTradesStore.getState().writeStatus(writable);
    };
    void run();
    return () => controller.abort();
  }, [accountId, offsetSec, openKey, slot, tabOpen]);
}
