import type { ZoneSettings, SymbolDetail, LiveData } from '@/store/types';
import type { InvalidStep, SymbolConfig } from '@/utils/zoneHelpers';

export type FieldUpdateFn = (field: string, value: unknown) => void;

export type HandleChangeFn = (
  field: string,
  value: string | number | boolean,
  zone: ZoneSettings,
  symbolConfig: SymbolConfig,
  update: FieldUpdateFn
) => void;

export type HandleBlurFn = (
  field: string,
  value: number | undefined,
  step: number,
  precision: number,
  update: FieldUpdateFn,
  symbolConfig?: SymbolConfig
) => void;

export type SyncZonePrecisionFn = (
  zone: ZoneSettings,
  symbolConfig: SymbolConfig,
  update: FieldUpdateFn
) => void;

export interface ZoneHeaderProps {
  zone: ZoneSettings;
  /** Kopfzeile der Setup-Karte, z. B. „Setup 2“ (das Symbol steht im Kopf der Symbolkarte) */
  title: string;
  isActive: boolean;
  isGlobalRunning: boolean;
  modified: boolean;
  disableButtons: boolean;
  /** Motorun bu bölge için durumu (liveData.zone_states), ör. "AUTO_CLEAR" */
  engineState?: string;
  remotePaused?: boolean;
  onToggleActive: (zoneId: string, currentActive: boolean) => void;
  onRestart: (zoneId: string) => void;
  onDelete: () => void;
  onSave: () => void;
  saving: boolean;
  /** Düzenleme hâli (ZON-22): açıksa "Vazgeç" + "Kaydet", değilse "Güncelle" */
  editing: boolean;
  /** Hiç kaydedilmemiş setup: "Vazgeç" onu siler */
  isNew: boolean;
  onEdit: () => void;
  onCancel: () => void;
  /** 640 px altında "Vazgeç"/"Kaydet" başlıkta değil, formun altındaki footer'da durur */
  actionsInFooter: boolean;
}

export interface ZoneBasicFieldsProps {
  zone: ZoneSettings;
  update: FieldUpdateFn;
  symbolConfig: SymbolConfig;
  handleChange: HandleChangeFn;
  handleBlur: HandleBlurFn;
}

export interface ZoneGridFieldsProps {
  zone: ZoneSettings;
  update: FieldUpdateFn;
  symbolConfig: SymbolConfig;
  isBoth: boolean;
  sync: boolean;
  handleChange: HandleChangeFn;
  handleBlur: HandleBlurFn;
  /** Schalter „Abstand nach Verlust“: rechnet die vorhandenen Abstände in die andere Einheit um (ZoneCard) */
  onStepByLoss: (on: boolean) => void;
  /** Symbol ohne Punktwert: die Einheit lässt sich nicht wechseln (1228-A8.4) */
  stepByLossBlocked?: boolean;
  /** ENG-36: Schritt, der nicht gespeichert werden darf */
  stepError?: InvalidStep;
}

export interface ZoneSellFieldsProps {
  stepError?: InvalidStep;
  zone: ZoneSettings;
  update: FieldUpdateFn;
  symbolConfig: SymbolConfig;
  handleChange: HandleChangeFn;
  handleBlur: HandleBlurFn;
}

export interface ZoneBreakoutFieldsProps {
  zone: ZoneSettings;
  update: FieldUpdateFn;
  symbolConfig: SymbolConfig;
  isBoth: boolean;
  sync: boolean;
  handleChange: HandleChangeFn;
  handleBlur: HandleBlurFn;
}

export interface ZoneFractalFieldsProps {
  zone: ZoneSettings;
  update: FieldUpdateFn;
  symbolConfig: SymbolConfig;
  isBoth: boolean;
  sync: boolean;
  handleChange: HandleChangeFn;
  handleBlur: HandleBlurFn;
}

export interface ZoneExitFieldsProps {
  zone: ZoneSettings;
  update: FieldUpdateFn;
}

export interface ZoneCardProps {
  zone: ZoneSettings;
  /** Kopfzeile, z. B. „Setup 2“ */
  title: string;
  modified: boolean;
  disableButtons: boolean;
  onUpdate: (zoneId: string, field: string, value: unknown) => void;
  onToggleActive: (zoneId: string, currentActive: boolean) => Promise<void>;
  onRestart: (zoneId: string) => Promise<void>;
  onDelete: () => void;
  /** Sadece bu bölgeyi kaydeder */
  onSave: (zoneId: string) => Promise<void>;
  saving: boolean;
  /** Düzenleme hâli (ZON-22): form açık; kapalıyken özet çipleri gösterilir */
  editing: boolean;
  /** Hiç kaydedilmemiş setup */
  isNew: boolean;
  onEdit: (zoneId: string) => void;
  /** "Vazgeç": setup'ı kaydedilmiş hâline döndürür ve kapatır; yeni setup'ta siler */
  onCancel: (zoneId: string) => void;
  /** Engine-Platz der Zone (zuletzt gespeicherte Reihenfolge, engineOrder); -1 = noch nicht gespeichert */
  zoneIndex: number;
  liveData: LiveData;
  isRunning: boolean;
  symbolDetails: Record<string, SymbolDetail>;
  handleChange: HandleChangeFn;
  handleBlur: HandleBlurFn;
  syncZonePrecision: SyncZonePrecisionFn;
}