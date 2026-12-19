'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import axios from 'axios';
import { toast } from '@/components/ui/animated-toast';
import { t } from '@/i18n';
import { getApiErrorMessage, isAbortError } from '@/lib/apiError';
import { formationUrl } from '@/lib/formation/alarmNotify';
import { telegramApi } from '@/services/telegramApi';

/** Nur ganze Zahlen: der Wert geht in einen Pfad der Anfrage */
const ENTRY_ID = /^\d{1,12}$/;

/**
 * `/chart?alarm=<Nr.>` (FRM-83, Plan 1219-A1.5): der Link der Telegram-Schaltfläche. Liest den Verlaufseintrag beim Worker und öffnet Konto, Produkt,
 * Formation und Zeiteinheit wie ein Klick auf den Verlauf (`formationUrl`). Ein fehlender Eintrag (vom Verlauf entfernt, anderer Benutzer) gibt
 * einen freundlichen Hinweis; die Seite bleibt dann beim Chart ohne `alarm`.
 */
export function useAlarmLink() {
  const router = useRouter();
  const raw = useSearchParams().get('alarm');
  useEffect(() => {
    if (raw === null) return;
    const controller = new AbortController();
    const done = (url = '/chart') => router.replace(url);
    if (!ENTRY_ID.test(raw)) {
      toast.warning(t('formation.alarmLink.notFound'));
      done();
      return;
    }
    telegramApi
      .entry(Number(raw), controller.signal)
      .then((entry) => done(formationUrl(entry.account_id, entry)))
      .catch(async (err: unknown) => {
        if (isAbortError(err)) return;
        if (axios.isAxiosError(err) && err.response?.status === 404) toast.warning(t('formation.alarmLink.notFound'));
        else toast.error(await getApiErrorMessage(err, t('formation.alarmLink.failed')));
        done();
      });
    return () => controller.abort();
  }, [raw, router]);
}
