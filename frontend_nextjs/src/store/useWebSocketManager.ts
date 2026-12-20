'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { useBotRuntimeStore } from './useBotRuntimeStore';
import { useLogsStore } from './useLogsStore';
import { useAccountStore } from './useAccountStore';
import { Metrics, LiveData } from './types';
import { toWsUrl } from '@/lib/connectionCode';
import { backoffDelayMs, shouldReportWsError } from '@/lib/wsBackoff';
import { getConnection } from './useConnectionStore';
import { t } from '@/i18n';
import { handleAlarmSocketMessage } from '@/lib/formation/alarmFeed';
import { useAlarmFeedStore } from './useAlarmFeedStore';

type WSMessage =
  | { type: 'METRICS'; payload: Partial<Metrics> }
  | { type: 'LIVE_DATA'; payload: Partial<LiveData> }
  | { type: 'LOG'; payload: { logType: 'robot' | 'mt5'; line: string } }
  // FRM-84: Meldungen des Formationsalarms vom Worker (nur an die Verbindungen des Benutzers, dem das Konto gehört)
  | { type: 'formation_alarm' | 'formation_alarm_clear'; payload: unknown };

function buildWsUrl(accountId: string | null): string | null {
  const { baseUrl, apiKey } = getConnection();
  // Tarayıcılar WebSocket'e başlık ekleyemez → anahtar sorgu parametresiyle gider (toWsUrl).
  // account_id: worker seçili hesabın metriklerini gönderir (hesap değişince yeniden bağlanılır)
  return baseUrl ? toWsUrl(baseUrl, apiKey, accountId) : null;
}

/**
 * `selectedAccount`: akışın hesabı; değişince soket yeniden açılır.
 */
export function useWebSocketManager(
  selectedAccount: string | null,
): {
  isConnected: boolean;
  connect: () => void;
  disconnect: () => void;
} {
  const wsRef = useRef<WebSocket | null>(null);
  const retryCountRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const connectRef = useRef<() => void>(() => {});
  const [isConnected, setIsConnected] = useState(false);
  const wantsStream = Boolean(selectedAccount);

  // Stable refs to store actions (avoid selector reference changes)
  const updateMetricsRef = useRef(useBotRuntimeStore.getState().updateMetrics);
  const setWsErrorRef = useRef(useBotRuntimeStore.getState().setWsError);
  const incrementWsRetriesRef = useRef(useBotRuntimeStore.getState().incrementWsRetries);
  const resetWsRetriesRef = useRef(useBotRuntimeStore.getState().resetWsRetries);

  const appendRobotLogRef = useRef(useLogsStore.getState().appendRobotLog);
  const appendMt5LogRef = useRef(useLogsStore.getState().appendMt5Log);

  // Keep refs updated without triggering re-renders
  useEffect(() => {
    updateMetricsRef.current = useBotRuntimeStore.getState().updateMetrics;
    setWsErrorRef.current = useBotRuntimeStore.getState().setWsError;
    incrementWsRetriesRef.current = useBotRuntimeStore.getState().incrementWsRetries;
    resetWsRetriesRef.current = useBotRuntimeStore.getState().resetWsRetries;
    appendRobotLogRef.current = useLogsStore.getState().appendRobotLog;
    appendMt5LogRef.current = useLogsStore.getState().appendMt5Log;
  });

  // Stable handleMessage using refs - never changes
  const handleMessage = useCallback((event: MessageEvent) => {
    try {
      const data: WSMessage = JSON.parse(event.data);

      switch (data.type) {
        case 'METRICS': {
          // Worker her soketin kendi hesabını gönderir (?account_id=). Eski worker hep ilk hesabı
          // yayınlıyordu: başka hesap seçiliyken onun metriklerini gösterme. Hesap seçili değilse
          // (/chart), account_id yoksa veya worker hesabı bilmiyorsa ("default") kabul.
          const streamAccount = data.payload.account_id;
          const selected = useAccountStore.getState().selectedAccount;
          const foreign =
            streamAccount != null && streamAccount !== 'default' && selected && String(streamAccount) !== String(selected);
          if (foreign) break;
          updateMetricsRef.current(data.payload);
          break;
        }
        case 'LIVE_DATA':
          // Sunucu bunu yalnızca API sürecinde MT5 verisi yokken ({mt5_connected:false})
          // gönderir; bot sürecinin durumu değildir. liveData'ya yazmak çalışan botu
          // "Durduruldu" gösteriyordu. Bot durumu log polling'den (useDashboard) gelir.
          break;
        case 'formation_alarm':
        case 'formation_alarm_clear':
          handleAlarmSocketMessage(data.type, data.payload);
          break;
        case 'LOG':
          if (data.payload.logType === 'robot') {
            appendRobotLogRef.current(data.payload.line);
          } else {
            appendMt5LogRef.current(data.payload.line);
          }
          break;
      }
    } catch {
      // Ignore parse errors
    }
  }, []);

  const scheduleReconnect = useCallback(() => {
    // Denemeler HİÇ bitmez (1202-A12.1.7); yalnız belirli sayıdan sonra wsError yazılır
    if (shouldReportWsError(retryCountRef.current)) {
      setWsErrorRef.current(t('ws.failed'));
    }

    const delay = backoffDelayMs(retryCountRef.current);
    retryCountRef.current += 1;
    incrementWsRetriesRef.current();

    reconnectTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        connectRef.current();
      }
    }, delay);
  }, []);

  const connect = useCallback(() => {
    const state = wsRef.current?.readyState;
    if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;
    if (!wantsStream) return;
    const url = buildWsUrl(selectedAccount);
    if (!url) return; // Worker henüz bağlanmadı (ConnectionGate zaten sayfayı göstermez)

    const ws = new WebSocket(url);
    wsRef.current = ws;

    // Eski soketin gecikmiş olayları yeni soketi bozmasın: yalnız wsRef'teki soket işlenir.
    // (retryNow, soket CLOSING iken yenisini açabilir; eskisinin onclose'u sonra gelir.)
    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      retryCountRef.current = 0;
      resetWsRetriesRef.current();
      setWsErrorRef.current(null);
      setIsConnected(true);
    };

    ws.onmessage = (event) => {
      if (wsRef.current !== ws) return;
      handleMessage(event);
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      setIsConnected(false);
      if (isMountedRef.current) {
        scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose will handle reconnection
    };
  }, [selectedAccount, wantsStream, handleMessage, scheduleReconnect]);

  // Keep connectRef updated for use in scheduleReconnect (avoids circular dependency)
  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const disconnect = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      // Eski soketin onclose'u yeniden bağlanma zamanlamasın (çift soket oluşuyordu)
      const ws = wsRef.current;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.close();
      wsRef.current = null;
    }
    retryCountRef.current = 0;
    resetWsRetriesRef.current();
    setIsConnected(false);
  }, []);

  // FRM-84: Steht die Verbindung, kommen die Meldungen sofort; sonst fragt der Browser den Verlauf in Abständen ab (FormationAlarmFeed)
  useEffect(() => {
    useAlarmFeedStore.getState().setWsConnected(isConnected);
    return () => useAlarmFeedStore.getState().setWsConnected(false);
  }, [isConnected]);

  // Test ve hata ayıklama için: soketin durumu <html data-ws-connected="true|false"> olarak görünür
  useEffect(() => {
    document.documentElement.dataset.wsConnected = String(isConnected);
    // Hook kalkınca (soketsiz bir sayfa) eski değer yanıltmasın
    return () => {
      delete document.documentElement.dataset.wsConnected;
    };
  }, [isConnected]);

  // Sekme yeniden görünür olunca ya da tarayıcı yeniden çevrimiçi olunca beklemeden dene (1202-A12.1.7).
  // Bekleyen zamanlayıcı iptal edilir; deneme başarısız olursa onclose normal bekleme ile sürdürür.
  useEffect(() => {
    if (!wantsStream) return;
    const retryNow = () => {
      if (document.visibilityState === 'hidden') return;
      const state = wsRef.current?.readyState;
      if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      connectRef.current();
    };
    document.addEventListener('visibilitychange', retryNow);
    window.addEventListener('online', retryNow);
    return () => {
      document.removeEventListener('visibilitychange', retryNow);
      window.removeEventListener('online', retryNow);
    };
  }, [wantsStream]);

  // Hesap değişince eski soket kapanır (cleanup) ve yeni hesabın URL'siyle yenisi açılır
  useEffect(() => {
    isMountedRef.current = true;

    let deferredDisconnect: ReturnType<typeof setTimeout> | null = null;
    if (wantsStream) {
      connect();
    } else {
      // Wrap in setTimeout to avoid synchronous setState in effect
      deferredDisconnect = setTimeout(() => disconnect(), 0);
    }

    return () => {
      // Hesap sayfa yüklenir yüklenmez seçilirse (Analiz sayfası ?account=) bu efekt hemen yeniden
      // çalışıp akışı açar; önceki turun gecikmeli disconnect'i onu yeniden bağlanmadan kapatırdı
      if (deferredDisconnect) clearTimeout(deferredDisconnect);
      isMountedRef.current = false;
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAccount, wantsStream]);

  return {
    isConnected,
    connect,
    disconnect,
  };
}