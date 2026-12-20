'use client';

import { useEffect, useState } from 'react';
import { useTelegramStore } from '@/store/useTelegramStore';

/** Wie oft die Registerkarte beim wartenden Code fragt, ob der Chat gebunden ist */
export const TELEGRAM_POLL_MS = 3000;

export type TelegramView = 'loading' | 'failed' | 'off' | 'unlinked' | 'lost' | 'waiting' | 'linked';

/**
 * Die Telegram-Bindung für die Registerkarte (FRM-83). Fragt beim Öffnen einmal und, solange ein Code wartet und die Registerkarte offen ist,
 * alle 3 s; ein abgelaufener Code wird nicht mehr abgefragt. Die Restzeit zählt dieses Gerät (`expires_in` der Antwort), keine Uhr des Servers.
 */
export function useTelegramLink() {
  const store = useTelegramStore();
  const { info, failed, link } = store;
  const [now, setNow] = useState(() => Date.now());
  const waiting = link !== null && info?.linked !== true;
  const remainingSec = link ? Math.min(link.ttlSec, Math.max(0, Math.ceil((link.expiresAtMs - now) / 1000))) : 0;
  const expired = waiting && remainingSec <= 0;

  const { refresh } = store;
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!waiting) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [waiting]);
  useEffect(() => {
    if (!waiting || expired) return;
    const poll = setInterval(() => void refresh(), TELEGRAM_POLL_MS);
    return () => clearInterval(poll);
  }, [waiting, expired, refresh]);

  let view: TelegramView;
  if (info === null) view = failed ? 'failed' : 'loading';
  else if (info.state === 'not_configured') view = 'off';
  else if (info.linked) view = 'linked';
  else if (waiting) view = 'waiting';
  else view = info.blocked ? 'lost' : 'unlinked';
  return { ...store, view, remainingSec, expired };
}
