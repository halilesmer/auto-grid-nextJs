import { distanceUnitOf, migrateFractalDistance } from '@/lib/symbolDistance';
import { create } from 'zustand';
import { t } from '@/i18n';
import { apiUrl, getWorkerHeaders } from '@/lib/api';
import { engineOrderAfterSave, settingsToWorker } from '@/lib/symbolSetups';
import { normalizeZoneLots } from '@/utils/zoneHelpers';
import { GlobalSettings, ZoneSettings, SymbolDetail } from './types';

interface SettingsState {
  settings: GlobalSettings | null;
  /** Konto, für das `settings` geladen wurde (useAccountSettings); null = keins/unklar. */
  loadedAccount: string | null;
  /** Ayar yüklemesi sürüyor ya da başarısız; `null` = istek yok. "Yüklendi" bilgisi `loadedAccount`'tadır. */
  load: { accountId: string; status: 'loading' } | { accountId: string; status: 'failed'; message: string } | null;
  /** „Yeniden dene“: artınca `useAccountSettings` yeniden ister. */
  loadRequest: number;
  /**
   * Zonen-ids von `loadedAccount` in Engine-Reihenfolge (Stand der letzten Ladung oder Speicherung).
   * `zone_states`, `zone_market_*` und ui-state-Befehle zählen nach diesem Platz, nicht nach `ZONES`.
   */
  engineOrder: string[];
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
  /** Vom Worker geladene Einstellungen eines Kontos (setzt auch loadedAccount). */
  setLoadedSettings: (accountId: string, settings: GlobalSettings) => void;
  /** Nach erfolgreichem Speichern: Engine-Reihenfolge aus den gesendeten Zonen (nur für `loadedAccount`). */
  applySavedOrder: (accountId: string, zones: ZoneSettings[]) => void;
  /** Tek bölge kaydından sonra worker'ın bildirdiği motor sırası (yalnız `loadedAccount` için). */
  setEngineOrder: (accountId: string, zoneIds: string[]) => void;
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
  load: null,
  engineOrder: [],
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

  setSettings: (settings) => {
    if (!settings) {
      set({ settings: null, loadedAccount: null, load: null, engineOrder: [] });
      return;
    }
    set({ settings: sanitizeNumbers(settings) as GlobalSettings });
  },

  startLoad: (accountId) => set({ load: { accountId, status: 'loading' } }),

  failLoad: (accountId, message) => set({ load: { accountId, status: 'failed', message } }),

  retryLoad: () => set((state) => ({ loadRequest: state.loadRequest + 1 })),

  setLoadedSettings: (accountId, settings) => {
    get().setSettings(settings);
    // GET liefert die Zonen sortiert nach Engine-Platz (settingsFromWorker)
    set({ loadedAccount: accountId, load: null, engineOrder: (settings.ZONES ?? []).map((z) => z.id) });
  },

  applySavedOrder: (accountId, zones) => {
    if (get().loadedAccount !== accountId) return;
    set({ engineOrder: engineOrderAfterSave(zones) });
  },

  setEngineOrder: (accountId, zoneIds) => {
    if (get().loadedAccount !== accountId) return;
    set({ engineOrder: zoneIds });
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
    const zones = current.ZONES?.map((z) => migrateFractalDistance(normalizeZoneLots(z, symbolDetails), distanceUnitOf(symbolDetails[z.symbol.toUpperCase()]).size));
    const fixed = !!zones && zones.some((z, i) => z !== current.ZONES[i]);
    const settings = fixed ? { ...current, ZONES: zones } : current;
    if (fixed) set({ settings });

    const res = await fetch(apiUrl(`/settings/${selectedAccount}`), {
      method: 'POST',
      headers: {
        ...getWorkerHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ settings: settingsToWorker(settings) }),
    });
    if (!res.ok) {
      // Worker-Meldung (detail) durchreichen; ohne lesbaren Body bleibt die allgemeine Meldung
      const body = await res.json().catch(() => null);
      const detail = (body as { detail?: unknown } | null)?.detail;
      throw new Error(typeof detail === 'string' && detail ? detail : t('settings.saveFailed'));
    }
    if (settings.ZONES) get().applySavedOrder(selectedAccount, settings.ZONES);
    return settings;
  },

  getSymbolDetail: (symbol) => {
    const details = get().symbolDetails;
    return details[symbol.toUpperCase()];
  },

  setSymbolsAccount: (accountId) => set({ symbolsAccount: accountId }),

  setAvailableSymbols: (symbols) => set({ availableSymbols: symbols }),

  setSymbolDetails: (details) => set({ symbolDetails: details }),

  setLoadingSymbols: (loading) => set({ isLoadingSymbols: loading }),

  setSymbolsError: (error) => set({ symbolsError: error }),

  resetSettings: () => set(initialState),
}));