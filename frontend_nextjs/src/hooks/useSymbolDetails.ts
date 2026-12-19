'use client';

import { useEffect } from 'react';
import { useBotRuntimeStore, useSettingsStore } from '@/store';
import { zoneApi } from '@/services/zoneApi';
import type { SymbolDetail } from '@/store/types';

/**
 * Seçili hesabın sembollerini bir kez çeker ve global store'a yazar.
 * - Hesap değişince eski hesabın sembolleri temizlenir ve yeniden çekilir.
 * - 1219-A1.2: Hesabın listesi store'da durur (symbolsAccount); liste zaten varsa istek gitmez ve liste silinmez.
 *   Aynı hesap için sürmekte olan istek bütün örneklerce paylaşılır (hesap başına tek istek).
 *   İstek bileşene değil modüle bağlıdır: bir örnek unmount olunca istek iptal edilmez.
 * - İlk çekimde liste boş geldiyse (MT5 kapalıydı), MT5 bağlanınca tekrar denenir.
 *
 * Not: isLoadingSymbols / availableSymbols bilerek bağımlılık listesinde DEĞİL.
 * Efekt kendi set ettiği loading state'i yüzünden yeniden çalışıp kendi isteğini
 * iptal ediyordu (sonsuz "Semboller yükleniyor...").
 */
const inFlight = new Map<string, Promise<void>>();

/** Hesabın listesini çeker ve store'a yazar; aynı hesap için sürmekte olan isteği paylaşır. */
function fetchSymbolsOnce(account: string): Promise<void> {
  const running = inFlight.get(account);
  if (running) return running;

  const settings = useSettingsStore;
  const stillCurrent = () => settings.getState().symbolsAccount === account;
  settings.getState().setLoadingSymbols(true);

  const promise = zoneApi
    .getSymbols(account)
    .then(({ symbols: rawSymbols, error }) => {
      if (!stillCurrent()) return;
      let symsData = rawSymbols;

      if (typeof symsData === 'string') {
        try {
          symsData = JSON.parse(symsData);
        } catch {
          symsData = {};
        }
      }

      const syms: SymbolDetail[] = Array.isArray(symsData)
        ? symsData.map((s) => (typeof s === 'string' ? { name: s } : s))
        : Object.entries(symsData).map(([key, val]) => {
            const detail = (typeof val === 'object' ? val : {}) as Omit<SymbolDetail, 'name'>;
            return { name: key, ...detail } as SymbolDetail;
          });

      const details: Record<string, SymbolDetail> = {};
      syms.forEach((s) => {
        if (s.name) details[s.name.toUpperCase()] = s;
      });
      const st = settings.getState();
      st.setAvailableSymbols(syms.map((s) => s.name));
      st.setSymbolDetails(details);
      st.setSymbolsError(syms.length === 0 ? error : null);
    })
    .catch((err) => {
      if (!stillCurrent()) return;
      console.error('Sembol detayları çekilemedi', err);
      settings.getState().setSymbolsError(null);
    })
    .finally(() => {
      inFlight.delete(account);
      if (stillCurrent()) settings.getState().setLoadingSymbols(false);
    });
  inFlight.set(account, promise);
  return promise;
}

export function useSymbolDetails(selectedAccount: string | null): Record<string, SymbolDetail> {
  const symbolDetails = useSettingsStore((s) => s.symbolDetails);
  const mt5Connected = useBotRuntimeStore((s) => s.liveData.mt5_connected);

  useEffect(() => {
    if (!selectedAccount) return;

    const st = useSettingsStore.getState();
    if (st.symbolsAccount === selectedAccount && st.availableSymbols.length > 0) return;

    if (st.symbolsAccount !== selectedAccount) {
      // Önceki hesabın sembolleri yeni hesapta "Geçersiz Sembol" hatasına yol açmasın
      st.setSymbolsAccount(selectedAccount);
      st.setAvailableSymbols([]);
      st.setSymbolDetails({});
      st.setSymbolsError(null);
    }
    void fetchSymbolsOnce(selectedAccount);
  }, [selectedAccount, mt5Connected]);

  return symbolDetails;
}
