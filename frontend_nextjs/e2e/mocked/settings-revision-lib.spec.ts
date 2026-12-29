/**
 * SET-08 · Yükleme, kuyrukta bekleyen bir yazmanın önüne geçerse sayfa o yazmanın sürümünü benimsemez:
 * yazdığı şey sayfada yoktur. Store mantığı, tarayıcısız.
 */
import { expect, test } from '@playwright/test';
import type { InternalAxiosRequestConfig } from 'axios';
import { createJSONStorage } from 'zustand/middleware';
import { axiosInstance } from '../../src/lib/api';
import { zoneApi } from '../../src/services/zoneApi';
import { useConnectionStore } from '../../src/store/useConnectionStore';
import { useSettingsStore } from '../../src/store/useSettingsStore';
import type { GlobalSettings, ZoneSettings } from '../../src/store/types';

const ACCOUNT = '1001';
const settings = () => ({ ZONES: [{ id: 'a', symbol: 'AAA' } as ZoneSettings] }) as GlobalSettings;
const memory = new Map<string, string>();
useConnectionStore.persist?.setOptions({
  storage: createJSONStorage(() => ({
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  })),
});
const originalAdapter = axiosInstance.defaults.adapter;
test.afterAll(() => {
  axiosInstance.defaults.adapter = originalAdapter;
});

const writes = {
  'tek bölge kaydı': () => zoneApi.saveZone(ACCOUNT, settings().ZONES[0]),
  'listesiz kayıt': () => zoneApi.saveSettings(ACCOUNT, { LOOP_INTERVAL_SECONDS: 3 }),
};

for (const [name, write] of Object.entries(writes)) {
  test(`${name}: arada yeniden yüklenen sayfa cevaptaki sürümü benimsemez`, { tag: '@SET-08' }, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    axiosInstance.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      await gate;
      return { data: { previous_revision: 'r1', revision: 'r2', zone_ids: ['a'] }, status: 200, statusText: 'OK', headers: {}, config };
    };
    useConnectionStore.setState({ baseUrl: 'http://fake.invalid', apiKey: '' });
    useSettingsStore.getState().resetSettings();
    useSettingsStore.getState().setLoadedSettings(ACCOUNT, settings(), 'r1');

    const sent = write();
    // GET, yazmadan önce worker'a ulaştı: içerik ve sürüm yazmadan öncekidir
    useSettingsStore.getState().setLoadedSettings(ACCOUNT, settings(), 'r1');
    release();
    await sent;

    expect(useSettingsStore.getState().revision).toBe('r1');
  });
}
