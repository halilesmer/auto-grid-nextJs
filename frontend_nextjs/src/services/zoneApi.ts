import { t } from '@/i18n';
import { axiosInstance } from '@/lib/api';
import { queueSettingsWrite } from '@/lib/settingsWriteQueue';
import { settingsFromWorker, settingsToWorker } from '@/lib/symbolSetups';
import { useSettingsStore } from '@/store/useSettingsStore';
import type { GlobalSettings, ZoneSettings } from '@/store/types';

/** Worker'ın tek bölge ucu yok: arayüz (Vercel) VPS'ten önce güncellendi. */
export const WORKER_OUTDATED = 'WORKER_OUTDATED';

/**
 * Tek bölge kaydı (ZON-11). Eski worker'da bütün listeyi yazan yola geri dönülmez: art arda iki kayıt
 * birbirini yine geri alırdı.
 */
async function updateZone(accountId: string, change: { id: string; zone?: ZoneSettings; is_active?: boolean }) {
  let res;
  const { loadCount } = useSettingsStore.getState();
  // Sunucudan yüklenen ya da daha önce kaydedilen bölge „mevcut“tur; başka hesap yüklüyse bilinmez, alan gönderilmez
  const existing = () => {
    const { loadedAccount, serverIds } = useSettingsStore.getState();
    return loadedAccount === accountId ? serverIds.includes(change.id) : undefined;
  };
  const existingAtClick = existing();
  try {
    res = await queueSettingsWrite(accountId, async () => {
      const answer = await axiosInstance.post(`/settings/${accountId}/zone`, change.zone
        // Kuyrukta bekleyen ilk kayıt bölgeyi bu arada eklemiş olabilir
        ? { ...change, existing: existingAtClick || existing() }
        : change);
      useSettingsStore.getState().adoptRevision(accountId, loadCount, answer.data);
      return answer;
    });
  } catch (err) {
    const response = (err as { response?: { status?: number; data?: { detail?: unknown } } }).response;
    // FastAPI'nin tanımadığı yol için cevabı; hesap ya da bölge bulunamadı cevaplarının metni başkadır
    if (response?.status === 404 && response.data?.detail === 'Not Found') throw new Error(WORKER_OUTDATED);
    // Bölge başka yerde silindi (409): hiçbir şey yazılmadı, sayfa bayat (SET-08 uyarısı)
    if (response?.status === 409 && /^ZONE_MISSING\b/.test(String(response.data?.detail))) {
      useSettingsStore.getState().markConflict(accountId);
      throw new Error(t('settings.conflict.text'));
    }
    throw err;
  }
  // Worker sembole göre gruplar: motor sırası kayıtla değişebilir
  useSettingsStore.getState().setEngineOrder(accountId, res.data.zone_ids);
}

export const zoneApi = {
  async getSettings(accountId: string): Promise<GlobalSettings> {
    const res = await axiosInstance.get(`/settings/${accountId}`);
    return settingsFromWorker(res.data?.settings || {});
  },

  /** Bölge listesi içermeyen ayarlar içindir: liste gönderen kayıt sürüm ister (SET-08, mergeAndSaveSettings). */
  async saveSettings(accountId: string, settings: Partial<Omit<GlobalSettings, 'ZONES'>>) {
    const { loadCount } = useSettingsStore.getState();
    const res = await queueSettingsWrite(accountId, async () => {
      const answer = await axiosInstance.post(`/settings/${accountId}`, { settings: settingsToWorker(settings) });
      useSettingsStore.getState().adoptRevision(accountId, loadCount, answer.data);
      return answer;
    });
    return res.data;
  },

  /**
   * Tek bir bölgeyi kaydeder: worker listeyi kendisi okur, aynı id'li bölgeyi değiştirir; hiç kaydedilmemiş
   * bölgeyi sona ekler, başka yerde silinmiş olanı eklemez (409, `existing`). Diğer bölgelere ve ayarlara dokunulmaz.
   */
  async saveZone(accountId: string, zone: ZoneSettings) {
    await updateZone(accountId, { id: zone.id, zone });
  },

  /** Semboller + (liste boşsa) worker'ın MT5 hata metni */
  async getSymbols(accountId: string) {
    const res = await axiosInstance.get(`/symbols/${accountId}`);
    return {
      symbols: res.data?.symbols || res.data || {},
      error: typeof res.data?.error === 'string' ? (res.data.error as string) : null,
    };
  },

  /** `remoteSettings` yalnız bölgenin motor sırası içindir; kayıt tek bölgeyi gönderir. */
  async toggleZoneActive(accountId: string, zoneId: string, newActive: boolean, remoteSettings: GlobalSettings) {
    const remoteZones: ZoneSettings[] = remoteSettings.ZONES || [];
    const zoneIdx = remoteZones.findIndex((z) => z.id === zoneId);

    if (zoneIdx < 0) {
      throw new Error('ZONE_NOT_SAVED');
    }

    // Befehl vor dem Speichern, an den heutigen Platz (GET-Reihenfolge = Reihenfolge der ui_state-Datei).
    // Gruppiert das Speichern eine alte Datei mit gemischten Symbolen um, zieht der Worker (Bot gestoppt)
    // oder der Bot beim nächsten Einlesen (ENG-27) die Datei mit um. Ein Befehl an den neuen Platz nach
    // dem Speichern läse der laufende Bot beim Umziehen als alten Platz und schöbe ihn auf eine andere Zone.
    const postState = (state: 'START' | 'PAUSE') =>
      axiosInstance.post(`/ui-state/${accountId}`, { settings: { states: { [zoneIdx]: state } } });
    await postState(newActive ? 'START' : 'PAUSE');

    try {
      await updateZone(accountId, { id: zoneId, is_active: newActive });
    } catch (err) {
      // is_active blieb, wie es war: den Motorzustand wieder dazu passend setzen
      await postState(newActive ? 'PAUSE' : 'START').catch((revertErr: unknown) =>
        console.error('Motorzustand nach gescheitertem Speichern nicht zurückgesetzt', revertErr)
      );
      throw err;
    }
  },

  /**
   * Sadece motorun bölge durumunu değiştirir (is_active'e dokunmaz), ör. otomatik
   * temizlenen (AUTO_CLEAR) bölgeyi yeniden başlatmak için. Motor kayıtlı sıraya göre çalışır.
   */
  async setZoneState(accountId: string, zoneId: string, state: 'START' | 'PAUSE'): Promise<number> {
    const remoteSettings = await zoneApi.getSettings(accountId);
    const zoneIdx = (remoteSettings.ZONES || []).findIndex((z) => z.id === zoneId);
    if (zoneIdx < 0) {
      throw new Error('ZONE_NOT_SAVED');
    }
    await axiosInstance.post(`/ui-state/${accountId}`, {
      settings: { states: { [zoneIdx]: state } },
    });
    return zoneIdx;
  },

  /** Yalnızca bu setup'ların robot log satırları ("[Z:<id>]" etiketli), dosya sırasıyla. */
  async getSymbolLogs(accountId: string, zoneIds: string[], lines = 100): Promise<string[]> {
    // Worker zone_id'yi tekrarlanan parametre olarak okur (?zone_id=a&zone_id=b); axios dizi
    // parametresini "zone_id[]=" yazacağı için URLSearchParams olduğu gibi gönderilir
    const params = new URLSearchParams({ log_type: 'robot', lines: String(lines) });
    for (const zoneId of zoneIds) params.append('zone_id', zoneId);
    const res = await axiosInstance.get(`/logs/${accountId}`, { params });
    return res.data?.robot_log || [];
  },
};
