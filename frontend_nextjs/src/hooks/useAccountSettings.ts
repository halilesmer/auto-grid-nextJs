'use client';

import { useEffect } from 'react';
import { t } from '@/i18n';
import { axiosInstance } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/apiError';
import { settingsFromWorker } from '@/lib/symbolSetups';
import { useSettingsStore } from '@/store';
import { settingsLoadedFor } from '@/store/useSettingsStore';

/**
 * Lädt die Einstellungen (Zonen) eines Kontos in useSettingsStore.
 *
 * - `always`: bei jedem Kontowechsel bzw. Einhängen neu laden (Dashboard, wie bisher).
 * - `ifMissing`: nur laden, wenn noch nicht die Einstellungen dieses Kontos im Store liegen
 *   (Analyse-Seite: ungespeicherte Zonen-Änderungen bleiben erhalten).
 *
 * Eine verspätete Antwort für ein anderes Konto wird verworfen. Laden und Scheitern stehen im Store
 * (`load`); `retryLoad()` fragt erneut. Rückgabe: Fehlertext, wenn das Laden für dieses Konto gescheitert ist (sonst null).
 */
export function useAccountSettings(accountId: string | null, mode: 'always' | 'ifMissing' = 'always'): string | null {
  const loadRequest = useSettingsStore((s) => s.loadRequest);
  // `ifMissing` yüklü bölgelerle yeniden istemez: başka sayfanın başarısız yeniden yüklemesi burada hata sayılmaz
  const failure = useSettingsStore((s) =>
    s.load?.status === 'failed' && s.load.accountId === accountId && !(mode === 'ifMissing' && settingsLoadedFor(s, accountId)) ? s.load.message : null);

  useEffect(() => {
    if (!accountId) return;
    const store = useSettingsStore.getState();
    if (mode === 'ifMissing' && store.loadedAccount === accountId && store.settings) return;
    if (store.loadedAccount !== accountId) store.setSettings(null);
    store.startLoad(accountId);
    let stale = false;
    axiosInstance
      // Yanıtsız worker'da istek asılı kalır ve „yeniden dene“ hiç görünmezdi
      .get(`/settings/${accountId}`, { timeout: 30_000 })
      .then((res) => {
        if (stale) return;
        useSettingsStore.getState().setLoadedSettings(accountId, settingsFromWorker(res.data.settings || res.data), res.data.revision ?? null);
      })
      .catch(async (err) => {
        console.error('Failed to fetch settings', err);
        const message = await getApiErrorMessage(err, t('analysis.zone.failed'));
        if (!stale) useSettingsStore.getState().failLoad(accountId, message);
      });
    return () => {
      stale = true;
    };
  }, [accountId, mode, loadRequest]);

  return failure;
}
