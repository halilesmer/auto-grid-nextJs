import { distanceUnitOf, migrateFractalDistance } from '@/lib/symbolDistance';
import { create } from 'zustand';
import { t } from '@/i18n';
import { apiUrl, getWorkerHeaders } from '@/lib/api';
import { queueSettingsWrite } from '@/lib/settingsWriteQueue';
import { engineOrderAfterSave, settingsToWorker } from '@/lib/symbolSetups';
import { normalizeZoneLots } from '@/utils/zoneHelpers';
import { GlobalSettings, ZoneSettings, SymbolDetail } from './types';
import { symbolDetailOf } from '@/lib/symbolName';

interface SettingsState {
  settings: GlobalSettings | null;
  /** Konto, für das `settings` geladen wurde (useAccountSettings); null = keins/unklar. */
  loadedAccount: string | null;
  /** SET-08: `settings`'in worker'daki sürümü; null = yüklenmedi ya da sürüm vermeyen eski worker. */
  revision: string | null;
  /** Her başarılı yüklemede artar: kuyrukta bekleyen kayıt, arada yeniden yüklenen sayfanın sürümünü kullanmasın ve değiştirmesin. */
  loadCount: number;
  /** SET-08: kaydı „ayarlar başka yerde değişti“ diye reddedilen hesap. */
  conflict: string | null;
  /** Ayar yüklemesi sürüyor ya da başarısız; `null` = istek yok. "Yüklendi" bilgisi `loadedAccount`'tadır. */
  load: { accountId: string; status: 'loading' } | { accountId: string; status: 'failed'; message: string } | null;
  /** „Yeniden dene“: artınca `useAccountSettings` yeniden ister. */
  loadRequest: number;
  /**
   * Zonen-ids von `loadedAccount` in Engine-Reihenfolge (Stand der letzten Ladung oder Speicherung).
   * `zone_states`, `zone_market_*` und ui-state-Befehle zählen nach diesem Platz, nicht nach `ZONES`.
   */
  engineOrder: string[];
  /**
   * Worker'da en az bir kez görülen bölgeler (son yüklemeden beri): yüklenen ya da kaydedilen. `engineOrder`'dan farkı: başka
   * yerde silinen bölge burada kalır, kart kaydı onu „yeni“ sayıp geri koymaz (ZON-11).
   */
  serverIds: string[];
  availableSymbols: string[];
  symbolDetails: Record<string, SymbolDetail>;
  isLoadingSymbols: boolean;
  /** Worker sembolleri MT5'ten alamadıysa hata metni (liste boş) */
  symbolsError: string | null;
  /** 1219-A1.2: Konto, zu dem availableSymbols/symbolDetails gehören (null = keine Liste) */
  symbolsAccount: string | null;

  setSettings: (settings: GlobalSettings | null) => void;
  startLoad: (accountId: string) => void;
  failLoad: (accountId: string, message: string) => void;
  retryLoad: () => void;
  /** Çakışmadan sonra: sayfadaki (kaydedilmemiş) ayarları bırakıp sunucudakini yükler. */
  reloadSettings: () => void;
  /** Vom Worker geladene Einstellungen eines Kontos (setzt auch loadedAccount). */
  setLoadedSettings: (accountId: string, settings: GlobalSettings, revision?: string | null) => void;
  /**
   * Kayıt cevabındaki sürümü yalnız sayfa kayıttan önceki sürümdeyse benimser (SET-08): bayat sayfanın tek bölge kaydı
   * sürümü ilerletseydi sonraki tam kayıt başkasının değişikliğini geri alırdı. `loadCount` yazma kuyruğa girmeden
   * alınır: arada yeniden yüklenen sayfa yazılanı görmemiş olabilir (yükleme kuyruğu beklemez), sürümü de almaz.
   */
  adoptRevision: (accountId: string, loadCount: number, saved: { previous_revision?: unknown; revision?: unknown } | null | undefined) => void;
  /** Nach erfolgreichem Speichern: Engine-Reihenfolge aus den gesendeten Zonen (nur für `loadedAccount`). */
  applySavedOrder: (accountId: string, zones: ZoneSettings[]) => void;
  /** Tek bölge kaydından sonra worker'ın bildirdiği motor sırası (yalnız `loadedAccount` için). */
  setEngineOrder: (accountId: string, zoneIds: string[]) => void;
  /** Kayıt, sunucudaki hâl değiştiği için reddedildi: uyarı yalnız `loadedAccount` için görünür (SET-08). */
  markConflict: (accountId: string) => void;
  setGlobalSettings: (globals: Partial<Pick<GlobalSettings, 'ORDER_TYPE' | 'SYMBOL' | 'LOOP_INTERVAL_SECONDS'>>) => void;
  setZones: (zones: ZoneSettings[] | ((prev: ZoneSettings[]) => ZoneSettings[])) => void;
  /** Speichert alle Einstellungen; liefert den tatsächlich gesendeten Stand (Lots ggf. auf das Symbol-Minimum angehoben). */
  mergeAndSaveSettings: (selectedAccount: string) => Promise<GlobalSettings | null>;
  getSymbolDetail: (symbol: string) => SymbolDetail | undefined;
  setSymbolsAccount: (accountId: string | null) => void;
  setAvailableSymbols: (symbols: string[]) => void;
  setSymbolDetails: (details: Record<string, SymbolDetail>) => void;
  setLoadingSymbols: (loading: boolean) => void;
  setSymbolsError: (error: string | null) => void;
  resetSettings: () => void;
}

const initialState = {
  settings: null,
  loadedAccount: null,
  revision: null,
  conflict: null,
  load: null,
  engineOrder: [],
  serverIds: [],
  availableSymbols: [],
  symbolDetails: {},
  isLoadingSymbols: false,
  symbolsError: null,
  symbolsAccount: null,
};

function sanitizeNumbers(val: unknown): unknown {
  if (typeof val === 'number') {
    return Number(Math.round(val * 1e8) / 1e8);
  }
  if (Array.isArray(val)) {
    return val.map(sanitizeNumbers);
  }
  if (val && typeof val === 'object') {
    const cleanObj: Record<string, unknown> = {};
    for (const k of Object.keys(val)) {
      cleanObj[k] = sanitizeNumbers((val as Record<string, unknown>)[k]);
    }
    return cleanObj;
  }
  return val;
}

/**
 * Kayıt kapısı (SET-07): yalnız bu hesabın ayarları başarıyla yüklendiyse true. Worker'a ayar yazan her yol bunu sorar;
 * yüklenmemiş bir store'dan yapılan kayıt, hesabın kayıtlı bölgelerinin yerine geçerdi.
 */
export function settingsLoadedFor(state: Pick<SettingsState, 'loadedAccount' | 'settings'>, accountId: string | null): boolean {
  return !!accountId && state.loadedAccount === accountId && state.settings !== null;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...initialState,
  loadRequest: 0,
  loadCount: 0,

  setSettings: (settings) => {
    if (!settings) {
      set({ settings: null, loadedAccount: null, revision: null, conflict: null, load: null, engineOrder: [], serverIds: [] });
      return;
    }
    set({ settings: sanitizeNumbers(settings) as GlobalSettings });
  },

  startLoad: (accountId) => set({ load: { accountId, status: 'loading' } }),

  failLoad: (accountId, message) => set({ load: { accountId, status: 'failed', message } }),

  retryLoad: () => set((state) => ({ loadRequest: state.loadRequest + 1 })),

  reloadSettings: () => {
    get().setSettings(null);
    get().retryLoad();
  },

  setLoadedSettings: (accountId, settings, revision = null) => {
    get().setSettings(settings);
    // GET liefert die Zonen sortiert nach Engine-Platz (settingsFromWorker)
    const ids = (settings.ZONES ?? []).map((z) => z.id);
    set((state) => ({
      loadedAccount: accountId, revision, conflict: null, loadCount: state.loadCount + 1, load: null,
      engineOrder: ids, serverIds: ids,
    }));
  },

  adoptRevision: (accountId, loadCount, saved) => {
    const { loadedAccount, revision, ...now } = get();
    if (loadedAccount !== accountId || now.loadCount !== loadCount || revision === null) return;
    if (typeof saved?.revision === 'string' && saved.previous_revision === revision) set({ revision: saved.revision });
  },

  applySavedOrder: (accountId, zones) => {
    get().setEngineOrder(accountId, engineOrderAfterSave(zones));
  },

  setEngineOrder: (accountId, zoneIds) => {
    if (get().loadedAccount !== accountId) return;
    set((state) => ({ engineOrder: zoneIds, serverIds: [...new Set([...state.serverIds, ...zoneIds])] }));
  },

  markConflict: (accountId) => {
    if (get().loadedAccount === accountId) set({ conflict: accountId });
  },

  // Yüklenmeden ayar nesnesi kurulmaz: bölgesiz bir nesne sonraki kayıtta kayıtlı bölgeleri silerdi (SET-07)
  setGlobalSettings: (globals) =>
    set((state) => (state.settings ? { settings: { ...state.settings, ...globals } } : {})),

  setZones: (zonesOrUpdater) =>
    set((state) => {
      if (!state.settings) return {};
      const ZONES = typeof zonesOrUpdater === 'function' ? zonesOrUpdater(state.settings.ZONES ?? []) : zonesOrUpdater;
      return { settings: { ...state.settings, ZONES } };
    }),

  mergeAndSaveSettings: async (selectedAccount: string) => {
    const { settings: current, symbolDetails } = get();
    if (!selectedAccount) return null;
    // Hata, sessiz `null` değil: çağıran „kaydedildi“ göstermesin
    if (!current || !settingsLoadedFor(get(), selectedAccount)) throw new Error(t('settings.notLoaded'));

    // Nie einen Lot ≤ 0 oder unter dem Symbol-Minimum speichern (auch UI-Stand angleichen)
    const zones = current.ZONES?.map((z) => migrateFractalDistance(normalizeZoneLots(z, symbolDetails), distanceUnitOf(symbolDetailOf(symbolDetails, z.symbol)).size));
    const fixed = !!zones && zones.some((z, i) => z !== current.ZONES[i]);
    const settings = fixed ? { ...current, ZONES: zones } : current;
    if (fixed) set({ settings });

    const { revision: revisionAtClick, loadCount } = get();
    return queueSettingsWrite(selectedAccount, async () => {
      // Kendi önceki kaydımız sürümü ilerletmiş olabilir; arada yeniden yükleme ya da hesap değişimi olduysa tıklandığı andaki kalır
      const now = get();
      const revision = now.loadedAccount === selectedAccount && now.loadCount === loadCount ? now.revision : revisionAtClick;
      const res = await fetch(apiUrl(`/settings/${selectedAccount}`), {
        method: 'POST',
        headers: {
          ...getWorkerHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ settings: settingsToWorker(settings), ...(revision === null ? {} : { revision }) }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        // Worker-Meldung (detail) durchreichen; ohne lesbaren Body bleibt die allgemeine Meldung
        const detail = (body as { detail?: unknown } | null)?.detail;
        // 409: başka yerde değişti · 428: sayfa sürüm göndermedi (worker sayfa açıkken güncellendi). İkisinde de çare yeniden yüklemek
        if (typeof detail === 'string' && /^(SETTINGS_CHANGED|UI_OUTDATED)\b/.test(detail)) {
          get().markConflict(selectedAccount);
          throw new Error(t('settings.conflict.text'));
        }
        throw new Error(typeof detail === 'string' && detail ? detail : t('settings.saveFailed'));
      }
      get().adoptRevision(selectedAccount, loadCount, body);
      if (settings.ZONES) get().applySavedOrder(selectedAccount, settings.ZONES);
      return settings;
    });
  },

  getSymbolDetail: (symbol) => {
    return symbolDetailOf(get().symbolDetails, symbol);
  },

  setSymbolsAccount: (accountId) => set({ symbolsAccount: accountId }),

  setAvailableSymbols: (symbols) => set({ availableSymbols: symbols }),

  setSymbolDetails: (details) => set({ symbolDetails: details }),

  setLoadingSymbols: (loading) => set({ isLoadingSymbols: loading }),

  setSymbolsError: (error) => set({ symbolsError: error }),

  resetSettings: () => set(initialState),
}));