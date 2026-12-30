'use client';

import { distanceUnitOf, migrateFractalDistance } from '@/lib/symbolDistance';
import { useCallback, useState } from 'react';
import { useBotRuntimeStore, useSettingsStore } from '@/store';
import { settingsLoadedFor } from '@/store/useSettingsStore';
import { WORKER_OUTDATED, zoneApi } from '@/services/zoneApi';
import { getApiErrorMessage } from '@/lib/apiError';
import { insertSetup } from '@/lib/symbolSetups';
import { toast } from '@/components/ui/animated-toast';
import { defaultZone, getSymbolConfig, invalidSteps, normalizeZoneLots } from '@/utils/zoneHelpers';
import { invalidStepMessage } from '@/utils/invalidStepMessage';
import type { ZoneSettings } from '@/store/types';
import { t } from '@/i18n';
import { sameSymbol, symbolDetailOf } from '@/lib/symbolName';

export interface UseZoneActionsReturn {
  toggleActive: (zoneId: string, currentActive: boolean) => Promise<void>;
  restartZone: (zoneId: string) => Promise<void>;
  saveZone: (zoneId: string) => Promise<void>;
  savingZoneId: string | null;
  /** Neues Setup für dieses Symbol (hinter dessen letztes Setup; neues Symbol ans Ende). */
  addSetup: (symbol: string) => void;
  /** Setup löschen; war es das letzte seines Symbols, verschwindet das Symbol. */
  deleteZone: (zoneId: string) => void;
  /** Symbol aller Setups dieses Symbols ändern (Symbolkarte). */
  renameSymbol: (from: string, to: string) => void;
  updateZone: (zoneId: string, field: string, value: unknown) => void;
}

export function useZoneActions(
  selectedAccount: string | null,
  setZones: (zones: ZoneSettings[] | ((prev: ZoneSettings[]) => ZoneSettings[])) => void,
  onZoneSaved?: (zone: ZoneSettings) => void
): UseZoneActionsReturn {
  const settings = useSettingsStore((s) => s.settings);
  const symbolDetails = useSettingsStore((s) => s.symbolDetails);
  const [savingZoneId, setSavingZoneId] = useState<string | null>(null);

  const updateZone = useCallback(
    (zoneId: string, field: string, value: unknown) => {
      setZones((prevZones) =>
        prevZones.map((z) => (z.id === zoneId ? { ...z, [field]: value } : z))
      );
    },
    [setZones]
  );

  const addSetup = useCallback(
    (symbol: string) => {
      // Start-Lot = kleinster Lot des Symbols beim Broker (nicht fest 0.01)
      const minLot = getSymbolConfig(symbol, symbolDetails).volMin;
      const zone = { ...defaultZone(), symbol, lot_size: minLot, sell_lot_size: minLot };
      setZones((prevZones) => insertSetup(prevZones, zone));
    },
    [setZones, symbolDetails]
  );

  const deleteZone = useCallback(
    (zoneId: string) => {
      setZones((prevZones) => prevZones.filter((z) => z.id !== zoneId));
    },
    [setZones]
  );

  const renameSymbol = useCallback(
    (from: string, to: string) => {
      setZones((prevZones) => {
        // Hat das Symbol schon eine Karte, gilt deren Schreibweise (der Worker gruppiert nach dem gespeicherten Namen)
        const symbol = prevZones.find((z) => z.symbol !== from && sameSymbol(z.symbol, to, symbolDetails))?.symbol ?? to;
        return prevZones.map((z) => (z.symbol === from ? { ...z, symbol } : z));
      });
    },
    [setZones, symbolDetails]
  );

  const getSymbolError = useCallback(
    (zoneSymbol: string): string | null => {
      if (!zoneSymbol.trim()) return t('zone.alert.noSymbol');
      if (Object.keys(symbolDetails).length > 0 && !symbolDetailOf(symbolDetails, zoneSymbol)) {
        return t('zone.alert.unsupportedSymbol');
      }
      return null;
    },
    [symbolDetails]
  );

  // Sadece bu bölgeyi kaydeder; diğer bölgelerin kaydedilmemiş değişiklikleri "Tüm Ayarları Kaydet" için kalır
  const saveZone = useCallback(
    async (zoneId: string) => {
      if (!settingsLoadedFor(useSettingsStore.getState(), selectedAccount) || !selectedAccount) return;
      const stored = useSettingsStore.getState().settings?.ZONES?.find((z) => z.id === zoneId);
      if (!stored) return;

      const symbolError = getSymbolError(stored.symbol || '');
      if (symbolError) {
        alert(symbolError);
        return;
      }

      // ENG-36: ein ungültiger Grid-Schritt wird nicht gespeichert
      const [badStep] = invalidSteps(stored, useSettingsStore.getState().symbolDetails);
      if (badStep) {
        const siblings = (useSettingsStore.getState().settings?.ZONES ?? []).filter((z) => z.symbol === stored.symbol);
        alert(invalidStepMessage({ ...badStep, zone: stored, setup: siblings.indexOf(stored) + 1 }));
        return;
      }

      // Nie einen Lot ≤ 0 oder unter dem Symbol-Minimum speichern (auch UI-Stand angleichen)
      const details = useSettingsStore.getState().symbolDetails;
      const zone = migrateFractalDistance(normalizeZoneLots(stored, details), distanceUnitOf(symbolDetailOf(details, stored.symbol)).size);
      if (zone !== stored) setZones((prevZones) => prevZones.map((z) => (z.id === zoneId ? zone : z)));

      setSavingZoneId(zoneId);
      try {
        await zoneApi.saveZone(selectedAccount, zone);
        // Hesap değiştiyse bu setup yeni hesabın "kaydedilmiş" referansına girmez (bulgu 49)
        if (settingsLoadedFor(useSettingsStore.getState(), selectedAccount)) onZoneSaved?.(zone);
        toast.success(t('zone.saved.text', { symbol: zone.symbol }), { title: t('common.saved') });
      } catch (err: unknown) {
        const message =
          (err as Error).message === WORKER_OUTDATED
            ? t('zone.alert.workerOutdated')
            : await getApiErrorMessage(err, t('zone.saveFailed'));
        toast.error(message, { title: 'Hata' });
      } finally {
        setSavingZoneId(null);
      }
    },
    [selectedAccount, getSymbolError, onZoneSaved, setZones]
  );

  const toggleActive = useCallback(
    async (zoneId: string, currentActive: boolean) => {
      const newActive = !currentActive;
      if (selectedAccount && !settingsLoadedFor(useSettingsStore.getState(), selectedAccount)) return;

      const symbolError = getSymbolError(settings?.ZONES?.find((z) => z.id === zoneId)?.symbol || '');
      if (symbolError) {
        alert(symbolError);
        return;
      }

      setZones((prevZones) =>
        prevZones.map((z) => (z.id === zoneId ? { ...z, is_active: newActive } : z))
      );

      if (!selectedAccount) return;

      try {
        const remoteSettings = await zoneApi.getSettings(selectedAccount);
        await zoneApi.toggleZoneActive(selectedAccount, zoneId, newActive, remoteSettings);
      } catch (err: unknown) {
        const error = err as { message?: string };
        if (error.message === 'ZONE_NOT_SAVED') {
          alert(t('zone.alert.notSaved'));
        } else if (error.message === WORKER_OUTDATED) {
          alert(t('zone.alert.workerOutdated'));
        } else {
          console.error('Bölge güncellenemedi', err);
          alert(t('zone.alert.toggleFailed'));
        }
        setZones((prevZones) =>
          prevZones.map((z) => (z.id === zoneId ? { ...z, is_active: currentActive } : z))
        );
      }
    },
    [setZones, selectedAccount, settings, getSymbolError]
  );

  // Otomatik temizlenen (AUTO_CLEAR) veya motorun duraklattığı bölgeyi yeniden başlatır
  const restartZone = useCallback(
    async (zoneId: string) => {
      if (!selectedAccount) return;
      try {
        const zoneIdx = await zoneApi.setZoneState(selectedAccount, zoneId, 'START');
        // Uyarı hemen kalksın; bir sonraki log polling'i motorun gerçek durumunu getirir
        const { liveData, updateLiveData } = useBotRuntimeStore.getState();
        updateLiveData({ zone_states: { ...(liveData.zone_states ?? {}), [String(zoneIdx)]: 'START' } });
      } catch (err: unknown) {
        const error = err as { message?: string };
        if (error.message === 'ZONE_NOT_SAVED') {
          alert(t('zone.alert.notSaved'));
        } else {
          console.error('Bölge yeniden başlatılamadı', err);
          alert(t('zone.alert.restartFailed'));
        }
      }
    },
    [selectedAccount]
  );

  return { toggleActive, restartZone, saveZone, savingZoneId, addSetup, deleteZone, renameSymbol, updateZone };
}