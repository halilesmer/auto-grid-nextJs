'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useSettingsStore, useBotRuntimeStore } from '@/store';
import { Loader2, Layers3 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import ConfirmModal from '@/components/ConfirmModal';
import { LegacySetupOrdersDialog } from '@/components/LegacySetupOrdersDialog';
import { useT } from '@/i18n';

import { useSymbolDetails } from '@/hooks/useSymbolDetails';
import { useZoneDirtyTracking } from '@/hooks/useZoneDirtyTracking';
import { useSetupEditState } from '@/hooks/useSetupEditState';
import { useZoneActions } from '@/hooks/useZoneActions';
import { useZoneFieldHandlers } from '@/hooks/useZoneFieldHandlers';
import { groupBySymbol } from '@/lib/symbolSetups';
import { AddSymbolDialog } from '@/components/zone/AddSymbolDialog';
import { SymbolCard, ZoneCard } from '@/components/zone';
import type { ZoneSettings } from '@/store/types';
import { settingsLoadedFor } from '@/store/useSettingsStore';

const EMPTY_ZONES: ZoneSettings[] = [];

interface ZoneSettingsPanelProps {
  selectedAccount: string | null;
  isRunning: boolean;
  liveData: ReturnType<typeof useBotRuntimeStore.getState>['liveData'];
  isGlobalDirty?: boolean;
  /** Steht im Kopf (z. B. „Tüm Ayarları Kaydet“). */
  saveAction?: ReactNode;
  /** „Sembol Ekle“-Dialog: Zustand und Auslöser liegen in der Steuerleiste (UI-09), der Dialog hier. */
  addSymbolOpen: boolean;
  onAddSymbolClose: () => void;
  /** Tek bir bölge kaydedilince çağrılır (global dirty referansını günceller). */
  onZoneSaved?: (zone: ZoneSettings) => void;
}

export default function ZoneSettingsPanel({
  selectedAccount,
  isRunning,
  liveData,
  isGlobalDirty,
  saveAction,
  addSymbolOpen,
  onAddSymbolClose,
  onZoneSaved,
}: ZoneSettingsPanelProps) {
  const t = useT();
  const settings = useSettingsStore((s) => s.settings);
  const loaded = useSettingsStore((s) => settingsLoadedFor(s, selectedAccount));
  const loadError = useSettingsStore((s) => (s.load?.status === 'failed' && s.load.accountId === selectedAccount ? s.load.message : null));
  const retryLoad = useSettingsStore((s) => s.retryLoad);
  const conflict = useSettingsStore((s) => s.conflict !== null && s.conflict === selectedAccount);
  const reloadSettings = useSettingsStore((s) => s.reloadSettings);
  const setZones = useSettingsStore((s) => s.setZones);
  const isLoadingSymbols = useSettingsStore((s) => s.isLoadingSymbols);
  const availableSymbols = useSettingsStore((s) => s.availableSymbols);
  const engineOrder = useSettingsStore((s) => s.engineOrder);
  const updateLiveData = useBotRuntimeStore((s) => s.updateLiveData);
  // Bleibt nach dem Schließen stehen, damit Titel und Text beim Ausblenden nicht umspringen
  const [deleteTarget, setDeleteTarget] = useState<{ zoneId: string; symbol: string; isLastSetup: boolean } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState('');

  // Sabit boş dizi: her render'da yeni [] üretmek dirty-tracking efektini döngüye sokuyordu
  const zones = settings?.ZONES ?? EMPTY_ZONES;
  const groups = useMemo(() => groupBySymbol(zones), [zones]);

  const symbolDetails = useSymbolDetails(selectedAccount);
  const { modified, ready, original, revertedZone, setOriginalZones } = useZoneDirtyTracking(zones, isGlobalDirty, selectedAccount);
  // Setup başına düzenleme hâli (ZON-22): sayfa açılınca hepsi özet; değişmiş ya da yeni setup açık kalır (1108-A6.3)
  const edit = useSetupEditState(selectedAccount);

  const handleZoneSaved = useCallback(
    (zone: ZoneSettings) => {
      const saved = { ...zone };
      edit.close(zone.id);
      setOriginalZones((prev) =>
        prev.some((z) => z.id === saved.id) ? prev.map((z) => (z.id === saved.id ? saved : z)) : [...prev, saved]
      );
      onZoneSaved?.(zone);
    },
    [setOriginalZones, onZoneSaved, edit]
  );

  const { toggleActive, restartZone, saveZone, savingZoneId, addSetup, deleteZone, renameSymbol, updateZone } = useZoneActions(
    selectedAccount,
    setZones,
    handleZoneSaved
  );
  const { handleChange, handleBlur, syncZonePrecision, validateSymbol } = useZoneFieldHandlers(symbolDetails);

  // „Vazgeç“ (1108-A6.1, A7.2): Setup auf den gespeicherten Stand zurück und schließen; nie gespeichert → löschen
  const cancelEdit = (zone: ZoneSettings) => {
    const reverted = revertedZone(zone);
    if (reverted) {
      // Symbolwechsel gilt für alle Setups des Symbols (Symbolkarte): die Geschwister gehen mit zurück, sonst teilt sich die Karte
      setZones((prev) =>
        prev.map((z) => {
          if (z.id === zone.id) return reverted;
          const orig = original(z.id);
          return orig && z.symbol === zone.symbol && orig.symbol === reverted.symbol && z.symbol !== orig.symbol ? { ...z, symbol: orig.symbol } : z;
        })
      );
    } else deleteZone(zone.id);
    edit.close(zone.id);
  };

  // Letztes Setup seines Symbols: Löschen nimmt auch das Symbol aus der Liste
  const askDelete = (zone: ZoneSettings) => {
    const isLastSetup = zones.filter((z) => z.symbol === zone.symbol).length === 1;
    setDeleteTarget({ zoneId: zone.id, symbol: zone.symbol, isLastSetup });
    setDeleteOpen(true);
  };

  const handleRemoveZoneConfirmed = () => {
    if (!deleteTarget) return;
    deleteZone(deleteTarget.zoneId);
    setDeleteOpen(false);
  };

  if (!selectedAccount) return null;

  const mt5Connected = liveData.mt5_connected;
  const disableActionButtons = isRunning && !mt5Connected;
  const isGlobalRunning = mt5Connected && isRunning;

  // Show loading state while symbols (or the settings of this account) are being fetched
  const loadingSymbols = isLoadingSymbols && availableSymbols.length === 0;
  if (loadingSymbols || (!loaded && !loadError)) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-5 animate-spin text-primary" />
          <span className="ml-3 text-sm text-muted-foreground">{t(loadingSymbols ? 'zone.panel.loadingSymbols' : 'zone.load.loading')}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Dar ekranda (375 px) butonlar başlığın altına iner; ml-auto onları sağda tutar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
            <Layers3 size={16} />
          </div>
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
              {t('zone.panel.title')}
              <Badge tone="neutral" data-testid="symbol-count" hint={t('zone.panel.count.hint')}>{groups.length}</Badge>
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('zone.panel.subtitle')}</p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {saveAction}
        </div>
      </div>

      {(error || liveData.last_error) && (
        <Alert
          tone="danger"
          title={liveData.last_error ? t('zone.panel.terminalError') : undefined}
          onDismiss={() => {
            setError('');
            if (liveData.last_error)
              updateLiveData({ last_error: null });
          }}
        >
          {error || liveData.last_error}
        </Alert>
      )}

      {/* SET-08: kayıt reddedildi, sunucudaki ayarlar bu sayfanın yüklediğinden farklı */}
      {conflict && (
        <div data-testid="settings-conflict">
          <Alert tone="warning" title={t('settings.conflict')}>
            <p>{t('settings.conflict.text')}</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={reloadSettings} hint={t('settings.conflict.reload.hint')}>
              {t('settings.conflict.reload')}
            </Button>
          </Alert>
        </div>
      )}

      {/* Yüklenemedi (SET-07): „henüz sembol yok“ yerine hata ve yeniden deneme */}
      {!loaded && loadError && (
        <div data-testid="settings-load-error">
          <Alert tone="danger" title={t('zone.load.failed')}>
            <p>{loadError}</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={retryLoad} hint={t('zone.load.retry.hint')}>
              {t('zone.load.retry')}
            </Button>
          </Alert>
        </div>
      )}

      {loaded && zones.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-14 text-center">
          <Layers3 size={22} className="mb-3 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">{t('zone.panel.empty.title')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('zone.panel.empty.text')}</p>
        </div>
      )}

      {groups.map((group) => (
        <SymbolCard
          key={group.zones[0].id}
          symbol={group.symbol}
          setupIds={group.zones.map((zone) => zone.id)}
          marketIndexes={group.zones
            .filter((zone) => zone.is_active !== false)
            .map((zone) => engineOrder.indexOf(zone.id))
            .filter((index) => index >= 0)}
          liveData={liveData}
          isGlobalRunning={isGlobalRunning}
          symbolDetails={symbolDetails}
          validateSymbol={validateSymbol}
          disableAddSetup={disableActionButtons}
          onAddSetup={() => addSetup(group.symbol)}
          onRenameSymbol={(symbol) => renameSymbol(group.symbol, symbol)}
        >
          {group.zones.map((zone, setupIndex) => {
            const isNew = !original(zone.id);
            const isModified = modified(zone);
            return (
            <ZoneCard
              key={zone.id}
              zone={zone}
              title={t('zone.setup.title', { n: setupIndex + 1 })}
              modified={isModified}
              editing={edit.isEditing(zone.id, ready && isGlobalDirty !== false && isModified)}
              isNew={ready && isNew}
              onEdit={edit.open}
              onCancel={() => cancelEdit(zone)}
              disableButtons={disableActionButtons}
              onUpdate={updateZone}
              onToggleActive={toggleActive}
              onRestart={restartZone}
              onDelete={() => askDelete(zone)}
              onSave={saveZone}
              saving={savingZoneId === zone.id}
              zoneIndex={engineOrder.indexOf(zone.id)}
              liveData={liveData}
              isRunning={isRunning}
              symbolDetails={symbolDetails}
              handleChange={handleChange}
              handleBlur={handleBlur}
              syncZonePrecision={syncZonePrecision}
            />
            );
          })}
        </SymbolCard>
      ))}

      <AddSymbolDialog
        open={addSymbolOpen}
        onClose={onAddSymbolClose}
        existingSymbols={groups.map((group) => group.symbol)}
        symbolDetails={symbolDetails}
        validateSymbol={validateSymbol}
        onAdd={addSetup}
      />

      <LegacySetupOrdersDialog accountId={selectedAccount} />

      <ConfirmModal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleRemoveZoneConfirmed}
        title={deleteTarget?.isLastSetup ? t('zone.delete.last.title') : t('zone.delete.title')}
        message={
          deleteTarget?.isLastSetup
            ? t('zone.delete.last.message', { symbol: deleteTarget.symbol || '—' })
            : t('zone.delete.message')
        }
        confirmHint={deleteTarget?.isLastSetup ? t('zone.delete.last.confirm.hint') : t('zone.delete.confirm.hint')}
        variant="danger"
      />
    </div>
  );
}