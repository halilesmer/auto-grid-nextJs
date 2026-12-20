'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAlarmAccount } from '@/hooks/useAlarmAccount';
import { isAbortError } from '@/lib/apiError';
import { catchUp, feedRuntime } from '@/lib/formation/alarmFeed';
import { useAlarmFeedStore } from '@/store/useAlarmFeedStore';
import { useAuthStore } from '@/store/useAuthStore';

const LOCK_NAME = 'grid-formation-alarm-notify';
/** Ohne WebSocket fragt der Browser so oft nach neuen Meldungen */
const POLL_MS = 60_000;

/**
 * Meldungen des Formationsalarms (FRM-84, plan 1219-A1 Phase 4), ohne Oberfläche. Im Layout, damit sie auf jeder Seite läuft.
 * Der Worker vergleicht und merkt; hier kommen die Meldungen an: live über den WebSocket (`useWebSocketManager`), beim Öffnen als Karte
 * „seit dem letzten Öffnen“ und, solange keine Verbindung steht, durch Abfrage in Abständen. Systemmeldung und Ton löst nur der Tab aus,
 * der den Web Lock hält; die anderen Tabs zeigen die Karte.
 */
export default function FormationAlarmFeed() {
  const router = useRouter();
  const meId = useAuthStore((s) => s.me?.id ?? null);
  const resolved = useAlarmAccount();
  const accountId = resolved.state === 'ok' ? resolved.accountId : null;
  const wsConnected = useAlarmFeedStore((s) => s.wsConnected);
  const opened = useRef<string | null>(null);

  useEffect(() => {
    feedRuntime.navigate = (url) => router.push(url);
  }, [router]);

  // Ein Tab hält den Lock; bis dahin (oder ohne Web-Lock-Unterstützung) gilt: dieser Tab löst Systemmeldung und Ton aus, wenn er allein ist
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.locks) {
      feedRuntime.holder = true;
      return () => {
        feedRuntime.holder = false;
      };
    }
    const controller = new AbortController();
    navigator.locks
      .request(LOCK_NAME, { signal: controller.signal }, () => {
        feedRuntime.holder = true;
        return new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve()));
      })
      .catch((err) => {
        if (!isAbortError(err)) console.error('Formation alarm lock failed', err);
      });
    return () => {
      controller.abort();
      feedRuntime.holder = false;
    };
  }, []);

  // Beim Öffnen: die Einträge nach dem zuletzt gesehenen als Karte „seit dem letzten Öffnen“ (1219-A1.12)
  useEffect(() => {
    if (!meId || !accountId || opened.current === `${meId}|${accountId}`) return;
    opened.current = `${meId}|${accountId}`;
    void catchUp(accountId, true);
  }, [meId, accountId]);

  // Verbindung wieder da: was in der Zwischenzeit kam, nachholen. Ohne Verbindung: in Abständen abfragen
  const dropped = useRef(false);
  const everConnected = useRef(false);
  useEffect(() => {
    if (!meId || !accountId) return;
    // Nur eine wiedergekehrte Verbindung holt nach; die erste Verbindung nach dem Öffnen deckt die Abfrage beim Öffnen ab
    if (wsConnected && dropped.current) {
      dropped.current = false;
      void catchUp(accountId, false);
    }
    if (wsConnected) everConnected.current = true;
    else if (everConnected.current) dropped.current = true;
    if (wsConnected) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') void catchUp(accountId, false);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [meId, accountId, wsConnected]);

  return null;
}
