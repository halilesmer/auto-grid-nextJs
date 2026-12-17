'use client';

import { useEffect } from 'react';
import { useEnteredMt5Store } from '@/store/useEnteredMt5Store';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useEnteredTradesStore } from '@/store/useEnteredTradesStore';

export const POSITIONS_POLL_MS = 30_000;

/**
 * FRM-79 (1216-A9.7 = C): Sayfa açıkken worker'dan elle MT5 pozisyonlarını ve emirlerini okur (30 sn'de bir, pencere odağa gelince de) ve her değişimde
 * (yeni okuma, yeni tarama sonucu, yeni işaret, yeni eşik) eşleştirir. Arka planda okuma yok (1216-A9.7.2: bildirim işiyle gelir).
 */
export function useEnteredPositions() {
  useEffect(() => {
    const controller = new AbortController();
    const poll = () => {
      if (document.visibilityState === 'visible') void useEnteredMt5Store.getState().poll(controller.signal);
    };
    poll();
    const timer = setInterval(poll, POSITIONS_POLL_MS);
    window.addEventListener('focus', poll);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', poll);
    };
  }, []);

  const accounts = useEnteredMt5Store((s) => s.accounts);
  const hits = useEnteredMt5Store((s) => s.hits);
  const marks = useEnteredTradesStore((s) => s.marks);
  const ratio = useEnteredPrefsStore((s) => s.ratio);
  useEffect(() => {
    if (accounts !== null && marks !== null) void useEnteredMt5Store.getState().reconcile();
  }, [accounts, hits, marks, ratio]);
}
