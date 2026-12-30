'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { telegramApi, type Guests } from '@/services/telegramApi';

/** Wie oft die Registerkarte bei offener Einladung fragt, ob jemand angenommen hat */
export const TELEGRAM_GUEST_POLL_MS = 5000;

export type GuestsStatus = 'loading' | 'ready' | 'failed' | 'unsupported';

/**
 * Die eingeladenen Empfänger (FRM-96, 1229-A3). Liest beim Öffnen der Registerkarte und, solange eine Einladung offen ist und die Seite sichtbar
 * ist, alle 5 s. `unsupported`: ein Worker ohne diese Wege (404). `seq` zählt die gestarteten Abfragen: eine Antwort mit `dataSeq > n` wurde nach
 * dem Stand n gestellt, eine ältere überschreibt nie eine neuere.
 */
export function useTelegramGuests() {
  const [state, setState] = useState<{ data: Guests | null; status: GuestsStatus; dataSeq: number }>({ data: null, status: 'loading', dataSeq: 0 });
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const data = await telegramApi.guests();
      if (mine === seq.current) setState({ data, status: 'ready', dataSeq: mine });
    } catch (err) {
      if (mine !== seq.current) return;
      if (axios.isAxiosError(err) && err.response?.status === 404) setState({ data: null, status: 'unsupported', dataSeq: mine });
      // ein gelesener Stand bleibt stehen, wenn eine spätere Abfrage ausfällt
      else setState((s) => (s.data ? s : { data: null, status: 'failed', dataSeq: mine }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // auch bei offenem Einladungsfeld fragen: scheiterte das Lesen nach dem Anlegen, kennt der Stand die Einladung noch nicht
  const [watching, watch] = useState(false);
  const pending = watching || (state.data?.invites.length ?? 0) > 0;
  useEffect(() => {
    if (!pending) return;
    const ask = () => {
      if (!document.hidden) void refresh();
    };
    const timer = setInterval(ask, TELEGRAM_GUEST_POLL_MS);
    document.addEventListener('visibilitychange', ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [pending, refresh]);

  /** Stand der zuletzt gestarteten Abfrage */
  const mark = useCallback(() => seq.current, []);
  /** Eine gelungene Änderung sofort zeigen, auch wenn das Lesen danach ausfällt; ältere laufende Antworten gelten nicht mehr */
  const apply = useCallback((change: (data: Guests) => Guests) => {
    seq.current += 1;
    setState((s) => (s.data ? { ...s, data: change(s.data) } : s));
  }, []);
  return { ...state, refresh, mark, apply, watch };
}
